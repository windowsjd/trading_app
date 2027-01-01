import type { Prisma, PushNotificationType } from '../generated/prisma/client';
import { notifiesMessages } from '../friend-leagues/chat.policy';
import {
  LEAGUE_DIRECT_INVITE_MS,
  LEAGUE_SMALL_SIZE,
} from '../friend-leagues/league.limits';
import type { Overtake } from '../friend-leagues/league-standings.service';
import { blockedMembersByReader } from '../blocks/user-block.reader';
import type { PrismaService } from '../prisma/prisma.service';
import {
  friendLeagueInviteCopy,
  friendLeagueMessageCopy,
  friendLeagueRankCopy,
  friendLeagueRemovedCopy,
  friendLeagueResultCopy,
  type PushCopy,
  type PushData,
} from './push-copy';
import {
  expiry,
  insertPushCandidates,
  type Keyset,
  keysetWhere,
  page,
  type PushCandidate,
  type ScanArgs,
  SOURCE_PAGE_SIZE,
  type SourcePage,
} from './push-sources';

/**
 * Pushes of friend leagues (docs/friend-league-contract.md §10). Invites,
 * results and removals are read like every other source. New messages and
 * rank changes are grouped, so they are remembered on the membership row:
 * one statement picks the members to tell and marks them told.
 */

export const LEAGUE_MESSAGE_GROUP_MS = 3 * 60_000;
export const LEAGUE_RANK_GROUP_MS = 3 * 3_600_000;
/** An open chat marks a new message read before it is this old. */
const MESSAGE_SETTLE_MS = 5_000;
/** Older messages are not announced after the worker was stopped. */
const MESSAGE_CATCH_UP_MS = 30 * 60_000;
const MESSAGE_COUNT_MAX = 99;
const MEMBERS_PER_TICK = 2_000;
/** At midnight many rounds end together; each has up to 50 members. */
const ROUNDS_PER_PAGE = 40;

const KST_OFFSET_MS = 9 * 3_600_000;
const HOUR_MS = 3_600_000;

/** 22:00-08:00 KST: a rank change is not worth a sound at night. */
export function isLeagueQuietHour(at: Date): boolean {
  const hour = new Date(at.getTime() + KST_OFFSET_MS).getUTCHours();
  return hour >= 22 || hour < 8;
}

function candidate(
  type: PushNotificationType,
  userId: string,
  sourceKey: string,
  copy: PushCopy,
  eventAt: Date,
  ids: Pick<PushData, 'leagueId' | 'roundId' | 'inviteId'>,
): PushCandidate {
  return {
    userId,
    type,
    sourceKey,
    tradingAccountId: null,
    copy,
    data: { v: 1, type, uid: userId, ...ids },
    eventAt,
    expiresAt: expiry(type, eventAt),
  };
}

/**
 * One push per member and room for everything new: at once after they have
 * read the last one, otherwise at most every three minutes, with the number
 * of messages still unread. Only members who would really get it — a device,
 * both switches on — are marked, so turning a switch on later still works.
 */
export async function announceLeagueMessages(
  prisma: PrismaService,
  now: Date,
): Promise<number> {
  const ago = (ms: number) => new Date(now.getTime() - ms);
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET LOCAL statement_timeout = '3s'`;
      const told = await tx.$queryRaw<
        Array<{
          userId: string;
          leagueId: string;
          leagueName: string;
          unread: number;
          newest: number;
          sender: string | null;
          sentAt: Date;
        }>
      >`
        WITH rooms AS (
          SELECT c."league_id", c."last_seq", l."name",
            (SELECT count(*) FROM "friend_league_members" a
             WHERE a."league_id" = c."league_id" AND a."status" = 'active') AS "members"
          FROM "friend_league_chats" c
          JOIN "friend_leagues" l ON l."id" = c."league_id"
          WHERE c."last_message_at" >= ${ago(MESSAGE_CATCH_UP_MS)}
        ), waiting AS (
          SELECT m."id", r."league_id", r."name", unread."count", unread."newest"
          FROM rooms r
          JOIN "friend_league_members" m
            ON m."league_id" = r."league_id" AND m."status" = 'active'
            AND COALESCE(m."notify_messages", r."members" <= ${LEAGUE_SMALL_SIZE})
            AND GREATEST(m."last_read_seq", m."message_push_seq") < r."last_seq"
            AND (m."message_push_at" IS NULL
              OR m."message_push_at" <= ${ago(LEAGUE_MESSAGE_GROUP_MS)}
              OR m."last_read_seq" >= m."message_push_seq")
            AND EXISTS (SELECT 1 FROM "push_devices" d WHERE d."user_id" = m."user_id")
            AND NOT EXISTS (
              SELECT 1 FROM "notification_preferences" p
              WHERE p."user_id" = m."user_id"
                AND NOT (p."all_enabled" AND p."friend_league"))
          CROSS JOIN LATERAL (
            SELECT count(*)::int AS "count", max(s."seq") AS "newest"
            FROM (
              SELECT x."seq" FROM "friend_league_messages" x
              WHERE x."league_id" = m."league_id"
                AND x."seq" > GREATEST(m."last_read_seq", m."visible_after_seq")
                AND x."kind" <> 'system' AND x."deleted_at" IS NULL
                AND x."sender_user_id" <> m."user_id"
                AND x."created_at" <= ${ago(MESSAGE_SETTLE_MS)}
                AND NOT EXISTS (
                  SELECT 1 FROM "user_blocks" b
                  WHERE b."blocker_user_id" = m."user_id"
                    AND b."blocked_user_id" = x."sender_user_id"
                    AND b."kind" = 'member')
              ORDER BY x."seq" DESC LIMIT ${MESSAGE_COUNT_MAX + 1}
            ) s
          ) unread
          WHERE unread."newest" > m."message_push_seq"
          LIMIT ${MEMBERS_PER_TICK}
        ), claimed AS (
          SELECT m."id" FROM "friend_league_members" m
          WHERE m."id" IN (SELECT "id" FROM waiting)
          FOR NO KEY UPDATE SKIP LOCKED
        ), told AS (
          UPDATE "friend_league_members" m
          SET "message_push_at" = ${now}, "message_push_seq" = w."newest"
          FROM waiting w JOIN claimed c ON c."id" = w."id"
          WHERE m."id" = w."id"
          RETURNING m."user_id", w."league_id", w."name", w."count", w."newest"
        )
        SELECT t."user_id" AS "userId", t."league_id" AS "leagueId",
          t."name" AS "leagueName", t."count" AS "unread", t."newest",
          u."nickname" AS "sender", x."created_at" AS "sentAt"
        FROM told t
        JOIN "friend_league_messages" x
          ON x."league_id" = t."league_id" AND x."seq" = t."newest"
        LEFT JOIN "users" u ON u."id" = x."sender_user_id"`;
      return insertPushCandidates(
        tx,
        told.map((row) =>
          candidate(
            'friend_league_message',
            row.userId,
            `league_message:${row.leagueId}:${row.newest}`,
            friendLeagueMessageCopy({
              leagueName: row.leagueName,
              count: Math.min(row.unread, MESSAGE_COUNT_MAX),
              more: row.unread > MESSAGE_COUNT_MAX,
              sender: row.sender,
            }),
            row.sentAt,
            { leagueId: row.leagueId },
          ),
        ),
        now,
      );
    },
    { maxWait: 2_000, timeout: 10_000 },
  );
}

/** At most one push per member and league in three hours, none at night. */
export async function announceLeagueOvertakes(
  prisma: PrismaService,
  overtakes: readonly Overtake[],
  now: Date,
): Promise<number> {
  if (overtakes.length === 0 || isLeagueQuietHour(now)) return 0;
  return prisma.$transaction(
    async (tx) => {
      const told = await tx.$queryRaw<
        Array<{ leagueId: string; userId: string }>
      >`
        UPDATE "friend_league_members" m SET "rank_push_at" = ${now}
        WHERE m."id" IN (
          SELECT x."id" FROM "friend_league_members" x
          JOIN unnest(
            ${overtakes.map((row) => row.leagueId)}::text[],
            ${overtakes.map((row) => row.userId)}::text[]
          ) AS o("league_id", "user_id")
            ON o."league_id" = x."league_id" AND o."user_id" = x."user_id"
          WHERE x."status" = 'active' AND x."notify_rank"
            AND (x."rank_push_at" IS NULL
              OR x."rank_push_at" <= ${new Date(now.getTime() - LEAGUE_RANK_GROUP_MS)})
            AND EXISTS (SELECT 1 FROM "push_devices" d WHERE d."user_id" = x."user_id")
            AND NOT EXISTS (
              SELECT 1 FROM "notification_preferences" p
              WHERE p."user_id" = x."user_id"
                AND NOT (p."all_enabled" AND p."friend_league"))
          FOR NO KEY UPDATE OF x SKIP LOCKED
        )
        RETURNING m."league_id" AS "leagueId", m."user_id" AS "userId"`;
      const keys = new Set(told.map((row) => `${row.leagueId}|${row.userId}`));
      const due = overtakes.filter((row) =>
        keys.has(`${row.leagueId}|${row.userId}`),
      );
      const rivals = [...new Set(due.flatMap((row) => row.overtakenByUserIds))];
      const [users, blocked] = await Promise.all([
        tx.user.findMany({
          where: { id: { in: rivals } },
          select: { id: true, nickname: true },
        }),
        blockedMembersByReader(
          tx,
          due.map((row) => row.userId),
          rivals,
        ),
      ]);
      const names = new Map(users.map((user) => [user.id, user.nickname]));
      return insertPushCandidates(
        tx,
        due.map((row) => {
          const named = row.overtakenByUserIds.flatMap((id) =>
            blocked.get(row.userId)?.has(id) ? [] : (names.get(id) ?? []),
          );
          return candidate(
            'friend_league_rank',
            row.userId,
            `league_rank:${row.leagueId}:${now.getTime()}`,
            friendLeagueRankCopy({
              leagueName: row.leagueName,
              rank: row.rank,
              overtakenBy: named,
              unnamed: row.overtakenByUserIds.length - named.length,
            }),
            now,
            { leagueId: row.leagueId },
          );
        }),
        now,
      );
    },
    { maxWait: 2_000, timeout: 10_000 },
  );
}

const shift = (args: ScanArgs, ms: number): ScanArgs => {
  const moved = (at: Date) => new Date(at.getTime() + ms);
  return {
    now: args.now,
    window: { from: moved(args.window.from), to: moved(args.window.to) },
    after: args.after && { at: moved(args.after.at), id: args.after.id },
  };
};

/** Direct invites waiting for an answer. Their one time column is the end,
 * a fixed week after they were (last) sent. */
export async function readLeagueInvites(
  prisma: PrismaService,
  args: ScanArgs,
): Promise<SourcePage> {
  const rows = await prisma.friendLeagueInvite.findMany({
    where: {
      status: 'pending',
      AND: keysetWhere('expiresAt', 'id', shift(args, LEAGUE_DIRECT_INVITE_MS)),
    } as Prisma.FriendLeagueInviteWhereInput,
    orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }],
    take: SOURCE_PAGE_SIZE,
    select: {
      id: true,
      leagueId: true,
      inviterUserId: true,
      inviteeUserId: true,
      expiresAt: true,
      league: { select: { name: true, status: true } },
      inviter: { select: { nickname: true, status: true } },
      invitee: { select: { status: true } },
    },
  });
  const blocked = await blockedMembersByReader(
    prisma,
    rows.map((row) => row.inviteeUserId),
    rows.map((row) => row.inviterUserId),
  );
  const sentAt = (row: { expiresAt: Date }) =>
    new Date(row.expiresAt.getTime() - LEAGUE_DIRECT_INVITE_MS);
  return page(
    rows,
    SOURCE_PAGE_SIZE,
    (row): Keyset => ({ at: sentAt(row), id: row.id }),
    rows
      .filter(
        (row) =>
          row.league.status !== 'closed' &&
          row.inviter.status === 'active' &&
          row.invitee.status === 'active' &&
          !blocked.get(row.inviteeUserId)?.has(row.inviterUserId),
      )
      .map((row) =>
        candidate(
          'friend_league_invite',
          row.inviteeUserId,
          `league_invite:${row.id}:${row.expiresAt.getTime()}`,
          friendLeagueInviteCopy({
            leagueName: row.league.name,
            inviter: row.inviter.nickname,
          }),
          sentAt(row),
          { leagueId: row.leagueId, inviteId: row.id },
        ),
      ),
    args.now,
  );
}

/** Finished rounds, to everyone who took part to the end. */
export async function readLeagueResults(
  prisma: PrismaService,
  args: ScanArgs,
): Promise<SourcePage> {
  const rows = await prisma.friendLeagueRound.findMany({
    where: {
      status: 'finalized',
      // Indexed; a round is finalized within the hour after its end.
      endAt: { gte: new Date(args.window.from.getTime() - 24 * HOUR_MS) },
      AND: keysetWhere('finalizedAt', 'id', args),
    } as Prisma.FriendLeagueRoundWhereInput,
    orderBy: [{ finalizedAt: 'asc' }, { id: 'asc' }],
    take: ROUNDS_PER_PAGE,
    select: {
      id: true,
      leagueId: true,
      finalizedAt: true,
      league: {
        select: {
          name: true,
          members: { where: { status: 'active' }, select: { userId: true } },
        },
      },
      entries: { where: { leftAt: null }, select: { userId: true } },
    },
  });
  return page(
    rows,
    ROUNDS_PER_PAGE,
    (row): Keyset => ({ at: row.finalizedAt!, id: row.id }),
    rows.flatMap((row) => {
      const members = new Set(row.league.members.map((m) => m.userId));
      return row.entries.flatMap(({ userId }) =>
        userId && members.has(userId)
          ? candidate(
              'friend_league_result',
              userId,
              `league_result:${row.id}`,
              friendLeagueResultCopy({ leagueName: row.league.name }),
              row.finalizedAt!,
              { leagueId: row.leagueId, roundId: row.id },
            )
          : [],
      );
    }),
    args.now,
  );
}

/** Members an owner removed; the chat's own line is the record of it. */
export async function readLeagueRemovals(
  prisma: PrismaService,
  args: ScanArgs,
): Promise<SourcePage> {
  const rows = await prisma.friendLeagueMessage.findMany({
    where: {
      systemEvent: 'removed',
      AND: keysetWhere('createdAt', 'id', args),
    } as Prisma.FriendLeagueMessageWhereInput,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: SOURCE_PAGE_SIZE,
    select: {
      id: true,
      leagueId: true,
      subjectUserId: true,
      createdAt: true,
      league: { select: { name: true } },
    },
  });
  return page(
    rows,
    SOURCE_PAGE_SIZE,
    (row): Keyset => ({ at: row.createdAt, id: row.id }),
    rows.flatMap((row) =>
      row.subjectUserId
        ? candidate(
            'friend_league_removed',
            row.subjectUserId,
            `league_removed:${row.id}`,
            friendLeagueRemovedCopy({ leagueName: row.league.name }),
            row.createdAt,
            { leagueId: row.leagueId },
          )
        : [],
    ),
    args.now,
  );
}

type ClaimedLeagueRow = {
  id: string;
  userId: string;
  type: PushNotificationType;
  sourceKey: string;
  data: Record<string, unknown>;
};

/** Read again right before the send: whoever left, read the message, turned
 * the switch off or answered the invite in between is not disturbed. */
export async function invalidLeagueSources(
  prisma: PrismaService,
  claimed: readonly ClaimedLeagueRow[],
  now: Date,
): Promise<string[]> {
  const rows = claimed.filter((row) => row.type.startsWith('friend_league_'));
  if (rows.length === 0) return [];
  const inviteIds = rows.flatMap((row) =>
    row.type === 'friend_league_invite' ? [String(row.data.inviteId)] : [],
  );
  const leagueIds = [...new Set(rows.map((row) => String(row.data.leagueId)))];
  const [members, invites, sizes] = await Promise.all([
    prisma.friendLeagueMember.findMany({
      where: {
        leagueId: { in: leagueIds },
        userId: { in: [...new Set(rows.map((row) => row.userId))] },
      },
      select: {
        leagueId: true,
        userId: true,
        status: true,
        lastReadSeq: true,
        notifyMessages: true,
        notifyRank: true,
      },
    }),
    prisma.friendLeagueInvite.findMany({
      where: {
        id: { in: inviteIds },
        status: 'pending',
        expiresAt: { gt: now },
      },
      select: { id: true, inviteeUserId: true },
    }),
    prisma.friendLeagueMember.groupBy({
      by: ['leagueId'],
      where: { leagueId: { in: leagueIds }, status: 'active' },
      _count: true,
    }),
  ]);
  const memberOf = new Map(
    members.map((row) => [`${row.leagueId}|${row.userId}`, row]),
  );
  const pending = new Map(invites.map((row) => [row.id, row.inviteeUserId]));
  const sizeOf = new Map(sizes.map((row) => [row.leagueId, row._count]));
  const valid = (row: ClaimedLeagueRow): boolean => {
    const leagueId = String(row.data.leagueId);
    if (row.type === 'friend_league_invite')
      return pending.get(String(row.data.inviteId)) === row.userId;
    const member = memberOf.get(`${leagueId}|${row.userId}`);
    if (row.type === 'friend_league_removed')
      return member?.status === 'kicked';
    if (member?.status !== 'active') return false;
    if (row.type === 'friend_league_rank') return member.notifyRank;
    if (row.type === 'friend_league_message')
      return (
        notifiesMessages(member.notifyMessages, sizeOf.get(leagueId) ?? 0) &&
        member.lastReadSeq < Number(row.sourceKey.split(':')[2])
      );
    return true;
  };
  return rows.filter((row) => !valid(row)).map((row) => row.id);
}
