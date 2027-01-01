import {
  Prisma,
  type FriendLeagueSystemEvent,
} from '../generated/prisma/client';
import { isEntityId } from '../community/community-text';
import { leagueError } from './league.errors';
import {
  comparableRate,
  kstDateColumn,
  kstMidnight,
  rankByReturn,
} from './league.policy';

/**
 * Database steps shared by the league services
 * (docs/friend-league-contract.md §12). Lock order, everywhere:
 *   users -> trading_accounts -> friend_leagues -> rounds -> members/entries
 *   -> friend_league_chats
 * Two things turn that around and are kept from waiting in a circle: a new
 * round refers to its members' accounts (`startNextRound` gives way), and an
 * account deletion holds the member's leagues before their accounts.
 */

type Tx = Prisma.TransactionClient;

export const LEAGUE_SELECT = {
  id: true,
  name: true,
  status: true,
  ownerUserId: true,
  currentRoundNo: true,
  idleRoundCount: true,
} satisfies Prisma.FriendLeagueSelect;
export type LeagueRow = Prisma.FriendLeagueGetPayload<{
  select: typeof LEAGUE_SELECT;
}>;

/** The caller's own active membership. Everyone else gets the same 404 as for
 * a league that does not exist. */
export async function requireMember(
  client: Pick<Tx, 'friendLeagueMember'>,
  userId: string,
  leagueId: string,
) {
  const member = isEntityId(leagueId)
    ? await client.friendLeagueMember.findFirst({
        where: { leagueId, userId, status: 'active' },
        include: {
          league: {
            select: {
              id: true,
              name: true,
              status: true,
              ownerUserId: true,
              currentRoundNo: true,
            },
          },
        },
      })
    : null;
  if (!member) throw leagueError('FRIEND_LEAGUE_NOT_FOUND');
  return member;
}

/** Serializes this member's own joins and invitations (the 3-league limit,
 * the code tries) and an account deletion. */
export async function lockUser(tx: Tx, userId: string): Promise<void> {
  const [user] = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "users"
    WHERE "id" = ${userId} AND "status" = 'active' FOR NO KEY UPDATE`;
  if (!user) throw leagueError('UNAUTHORIZED');
}

/**
 * Serializes everything that changes the league. NO KEY UPDATE: a message or a
 * report only refers to the league and must not wait for it, because its
 * sender may already hold the chat row that comes last here.
 */
export async function lockLeague(
  tx: Tx,
  leagueId: string,
): Promise<LeagueRow | null> {
  const locked = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "friend_leagues"
    WHERE "id" = ${leagueId} FOR NO KEY UPDATE`;
  return locked.length === 0
    ? null
    : tx.friendLeague.findUnique({
        where: { id: leagueId },
        select: LEAGUE_SELECT,
      });
}

/** Keeps the league's members as they are until the transaction ends, without
 * holding up another member who does the same. */
export async function holdLeague(tx: Tx, leagueId: string): Promise<void> {
  await tx.$queryRaw`
    SELECT "id" FROM "friend_leagues" WHERE "id" = ${leagueId} FOR SHARE`;
}

/**
 * Whoever leaves or is removed takes their invitations with them: their link,
 * code and direct invites end now, so nobody outside the league lets others
 * in. Under the league lock.
 */
export async function endInvitations(
  tx: Tx,
  leagueId: string,
  userId: string,
  now: Date,
): Promise<void> {
  // An end lies after its start, whatever two servers' clocks say.
  await tx.$executeRaw`
    UPDATE "friend_league_invite_links"
    SET "expires_at" = GREATEST(${now}, "created_at" + interval '1 millisecond')
    WHERE "league_id" = ${leagueId} AND "created_by_user_id" = ${userId}
      AND "expires_at" > ${now}`;
  await tx.$executeRaw`
    UPDATE "friend_league_invites"
    SET "expires_at" = GREATEST(${now}, "created_at" + interval '1 millisecond')
    WHERE "league_id" = ${leagueId} AND "inviter_user_id" = ${userId}
      AND "status" = 'pending' AND "expires_at" > ${now}`;
}

export const ROUND_SELECT = {
  id: true,
  leagueId: true,
  roundNo: true,
  status: true,
  startAt: true,
  endAt: true,
  rankingCapturedAt: true,
  dailyRecordedOn: true,
  announcedLeaderEntryId: true,
  candidateLeaderEntryId: true,
  candidateLeaderCount: true,
  rankedCount: true,
} satisfies Prisma.FriendLeagueRoundSelect;
export type RoundRow = Prisma.FriendLeagueRoundGetPayload<{
  select: typeof ROUND_SELECT;
}>;

/** The league's round that takes trades now, locked. */
export async function lockRunningRound(
  tx: Tx,
  leagueId: string,
): Promise<RoundRow | null> {
  const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "friend_league_rounds"
    WHERE "league_id" = ${leagueId} AND "status" = 'running' FOR UPDATE`;
  return locked
    ? tx.friendLeagueRound.findUnique({
        where: { id: locked.id },
        select: ROUND_SELECT,
      })
    : null;
}

export async function lockRound(
  tx: Tx,
  roundId: string,
): Promise<RoundRow | null> {
  await tx.$queryRaw`
    SELECT "id" FROM "friend_league_rounds"
    WHERE "id" = ${roundId} FOR UPDATE`;
  return tx.friendLeagueRound.findUnique({
    where: { id: roundId },
    select: ROUND_SELECT,
  });
}

export async function lockEntries(tx: Tx, roundId: string) {
  await tx.$queryRaw`
    SELECT "id" FROM "friend_league_entries"
    WHERE "round_id" = ${roundId} ORDER BY "id" FOR UPDATE`;
  return tx.friendLeagueEntry.findMany({
    where: { roundId },
    orderBy: { id: 'asc' },
  });
}

/**
 * Marks the first fill of entries that have none: an executed Spot buy or
 * sell, or a Futures execution, from the member's own start until `until`.
 * `since` bounds the scan when earlier fills were already looked at.
 */
export async function markFirstTrades(
  client: Pick<Tx, '$executeRaw'>,
  input: { roundIds: string[]; since: Date | null; until: Date },
): Promise<number> {
  if (input.roundIds.length === 0) return 0;
  // Two shapes on purpose: a short window is read once from the time indexes;
  // a whole round is read account by account.
  if (input.since)
    return client.$executeRaw`
      UPDATE "friend_league_entries" e
      SET "first_traded_at" = t.at, "updated_at" = CURRENT_TIMESTAMP
      FROM (
        SELECT c."id", min(f.at) AS at
        FROM (
          SELECT "trading_account_id", "executed_at" AS at FROM "orders"
          WHERE "status" = 'executed' AND "executed_at" >= ${input.since}
            AND "executed_at" < ${input.until}
          UNION ALL
          SELECT "trading_account_id", "executed_at" FROM "futures_executions"
          WHERE "executed_at" >= ${input.since}
            AND "executed_at" < ${input.until}
        ) f
        JOIN "friend_league_entries" c
          ON c."trading_account_id" = f."trading_account_id"
          AND f.at >= c."started_at"
        WHERE c."round_id" = ANY(${input.roundIds}::text[])
          AND c."first_traded_at" IS NULL AND c."left_at" IS NULL
        GROUP BY c."id"
      ) t
      WHERE e."id" = t."id" AND e."first_traded_at" IS NULL
    `;
  return client.$executeRaw`
    UPDATE "friend_league_entries" e
    SET "first_traded_at" = t.at, "updated_at" = CURRENT_TIMESTAMP
    FROM (
      SELECT c."id", LEAST(
        (SELECT min(o."executed_at") FROM "orders" o
          WHERE o."trading_account_id" = c."trading_account_id"
            AND o."status" = 'executed'
            AND o."executed_at" >= c."started_at"
            AND o."executed_at" < ${input.until}),
        (SELECT min(x."executed_at") FROM "futures_executions" x
          WHERE x."trading_account_id" = c."trading_account_id"
            AND x."executed_at" >= c."started_at"
            AND x."executed_at" < ${input.until})) AS at
      FROM "friend_league_entries" c
      WHERE c."round_id" = ANY(${input.roundIds}::text[])
        AND c."first_traded_at" IS NULL AND c."left_at" IS NULL
    ) t
    WHERE e."id" = t."id" AND t.at IS NOT NULL
      AND e."first_traded_at" IS NULL
  `;
}

/** Whether the account has any fill in [from, until). */
export async function hasFillBetween(
  client: Pick<Tx, '$queryRaw'>,
  tradingAccountId: string,
  from: Date,
  until: Date,
): Promise<boolean> {
  const [row] = await client.$queryRaw<Array<{ found: boolean }>>`
    SELECT EXISTS (
      SELECT 1 FROM "orders" WHERE "trading_account_id" = ${tradingAccountId}
        AND "status" = 'executed' AND "executed_at" >= ${from}
        AND "executed_at" < ${until}
    ) OR EXISTS (
      SELECT 1 FROM "futures_executions"
      WHERE "trading_account_id" = ${tradingAccountId}
        AND "executed_at" >= ${from} AND "executed_at" < ${until}
    ) AS "found"`;
  return row?.found === true;
}

export type EntryValueUpdate = {
  id: string;
  baseIndex: Prisma.Decimal | null;
  lastIndex: Prisma.Decimal;
  epochSequence: number;
  returnRate: Prisma.Decimal | null;
  valuedAt: Date;
};

/** Stores new values of open entries; rows whose value did not move are not
 * rewritten. */
export async function writeEntryValues(
  tx: Pick<Tx, '$executeRaw'>,
  rows: readonly EntryValueUpdate[],
): Promise<void> {
  if (rows.length === 0) return;
  await tx.$executeRaw`
    UPDATE "friend_league_entries" e SET
      "base_index" = v.base, "last_index" = v.last,
      "epoch_sequence" = v.epoch, "return_rate" = v.rate,
      "valued_at" = v.at, "updated_at" = CURRENT_TIMESTAMP
    FROM unnest(
      ${rows.map((row) => row.id)}::text[],
      ${rows.map((row) => row.baseIndex?.toFixed(18) ?? null)}::numeric[],
      ${rows.map((row) => row.lastIndex.toFixed(18))}::numeric[],
      ${rows.map((row) => row.epochSequence)}::int[],
      ${rows.map((row) => row.returnRate?.toFixed(8) ?? null)}::numeric[],
      ${rows.map((row) => row.valuedAt.toISOString())}::timestamp[]
    ) AS v(id, base, last, epoch, rate, at)
    WHERE e."id" = v.id AND e."closing_at" IS NULL
      AND (e."base_index", e."last_index", e."epoch_sequence", e."return_rate")
        IS DISTINCT FROM (v.base, v.last, v.epoch, v.rate)
  `;
}

type RankableEntry = {
  id: string;
  firstTradedAt: Date | null;
  returnRate: Prisma.Decimal | null;
  currentRank: number | null;
};

/** Members with at least one fill and a value, best first. */
export function rankedEntries<T extends RankableEntry>(
  entries: readonly T[],
): Array<{ entry: T & { returnRate: Prisma.Decimal }; rank: number }> {
  return rankByReturn(
    entries.filter(
      (entry): entry is T & { returnRate: Prisma.Decimal } =>
        entry.firstTradedAt !== null && entry.returnRate !== null,
    ),
  );
}

/** Stores the ranks of a round; members not in `ranked` have none. */
export async function writeRanks(
  tx: Pick<Tx, '$executeRaw'>,
  roundId: string,
  ranked: ReadonlyArray<{ entry: { id: string }; rank: number }>,
): Promise<void> {
  await tx.$executeRaw`
    UPDATE "friend_league_entries" e
    SET "current_rank" = v.rank, "updated_at" = CURRENT_TIMESTAMP
    FROM (
      SELECT s."id", r.rank FROM "friend_league_entries" s
      LEFT JOIN unnest(
        ${ranked.map((row) => row.entry.id)}::text[],
        ${ranked.map((row) => row.rank)}::int[]
      ) AS r(id, rank) ON r.id = s."id"
      WHERE s."round_id" = ${roundId}
    ) v
    WHERE e."id" = v."id" AND e."current_rank" IS DISTINCT FROM v.rank
  `;
}

/**
 * Stores the standings of one KST day. Only members who had traded by the end
 * of that day are in it, ranked among themselves.
 */
export async function writeDailyRecords(
  tx: Tx,
  input: {
    roundId: string;
    /** Any instant of the day the record belongs to. */
    day: Date;
    capturedAt: Date;
    entries: readonly RankableEntry[];
  },
): Promise<Map<string, number>> {
  const dayEnd = kstMidnight(input.day, 1);
  const ranked = rankedEntries(
    input.entries.filter(
      (entry) => entry.firstTradedAt !== null && entry.firstTradedAt < dayEnd,
    ),
  );
  const recordDate = kstDateColumn(input.day);
  if (ranked.length > 0)
    await tx.friendLeagueDailyRecord.createMany({
      data: ranked.map(({ entry, rank }) => ({
        entryId: entry.id,
        recordDate,
        roundId: input.roundId,
        rank,
        rankedCount: ranked.length,
        returnRate: entry.returnRate,
        capturedAt: input.capturedAt,
      })),
      skipDuplicates: true,
    });
  return new Map(ranked.map(({ entry, rank }) => [entry.id, rank]));
}

/**
 * Erases one member's performance from a running round (removed by the owner,
 * or a deleted account): everyone else is ranked again as if it had never been
 * there, today and on every stored day.
 */
export async function eraseEntry(
  tx: Tx,
  roundId: string,
  entryId: string,
): Promise<void> {
  // Its daily records go with it (ON DELETE CASCADE).
  await tx.friendLeagueEntry.delete({
    where: { id: entryId },
    select: { id: true },
  });
  await tx.$executeRaw`
    UPDATE "friend_league_daily_records" d
    SET "rank" = v.rank, "ranked_count" = v.total
    FROM (
      SELECT "entry_id", "record_date",
        rank() OVER (PARTITION BY "record_date"
          ORDER BY round("return_rate", 2) DESC)::int AS rank,
        count(*) OVER (PARTITION BY "record_date")::int AS total
      FROM "friend_league_daily_records" WHERE "round_id" = ${roundId}
    ) v
    WHERE d."entry_id" = v."entry_id" AND d."record_date" = v."record_date"
      AND (d."rank", d."ranked_count") IS DISTINCT FROM (v.rank, v.total)
  `;
  await tx.$executeRaw`
    UPDATE "friend_league_entries" e
    SET "previous_day_rank" = d."rank", "updated_at" = CURRENT_TIMESTAMP
    FROM "friend_league_daily_records" d
    WHERE e."round_id" = ${roundId} AND d."entry_id" = e."id"
      AND d."record_date" = (
        SELECT max("record_date") FROM "friend_league_daily_records"
        WHERE "round_id" = ${roundId})
      AND e."previous_day_rank" IS DISTINCT FROM d."rank"
  `;
  // A leader who is gone was overtaken by nobody: the next one is the first.
  await tx.friendLeagueRound.updateMany({
    where: { id: roundId, announcedLeaderEntryId: entryId },
    data: { announcedLeaderEntryId: null },
  });
  await tx.friendLeagueRound.updateMany({
    where: { id: roundId, candidateLeaderEntryId: entryId },
    data: { candidateLeaderEntryId: null, candidateLeaderCount: 0 },
  });
  await rerank(tx, roundId);
}

/** Ranks a round again from its stored returns. */
export async function rerank(tx: Tx, roundId: string): Promise<void> {
  const ranked = rankedEntries(
    await tx.friendLeagueEntry.findMany({
      where: { roundId },
      select: {
        id: true,
        firstTradedAt: true,
        returnRate: true,
        currentRank: true,
      },
    }),
  );
  await writeRanks(tx, roundId, ranked);
  await tx.friendLeagueRound.update({
    where: { id: roundId },
    data: { rankedCount: ranked.length },
    select: { id: true },
  });
}

export type SystemLine = {
  event: FriendLeagueSystemEvent;
  subjectUserId?: string | null;
  objectUserId?: string | null;
  data?: Prisma.InputJsonObject;
};

/**
 * Appends system lines to the league's chat and returns the last number. Takes
 * the chat row lock: call it last in a transaction.
 */
export async function appendSystemLines(
  tx: Tx,
  leagueId: string,
  lines: readonly SystemLine[],
  at: Date,
): Promise<number | null> {
  if (lines.length === 0) return null;
  const chat = await tx.friendLeagueChat.update({
    where: { leagueId },
    data: { lastSeq: { increment: lines.length }, lastMessageAt: at },
    select: { lastSeq: true },
  });
  await tx.friendLeagueMessage.createMany({
    data: lines.map((line, index) => ({
      leagueId,
      seq: chat.lastSeq - lines.length + 1 + index,
      kind: 'system' as const,
      systemEvent: line.event,
      subjectUserId: line.subjectUserId ?? null,
      objectUserId: line.objectUserId ?? null,
      ...(line.data ? { systemData: line.data } : {}),
      createdAt: at,
    })),
  });
  return chat.lastSeq;
}

/**
 * Ends a membership whose performance was already dealt with: the earliest
 * joined member takes over from an owner, and the last one closes the league.
 * Under the locks of the league and of its running round.
 */
export async function depart(
  tx: Tx,
  league: LeagueRow,
  userId: string,
  runningRoundId: string | null,
  now: Date,
): Promise<{ closed: boolean; seq: number | null }> {
  await tx.friendLeagueMember.update({
    where: { leagueId_userId: { leagueId: league.id, userId } },
    data: { status: 'left', leftAt: now },
    select: { id: true },
  });
  await endInvitations(tx, league.id, userId, now);
  const next = await tx.friendLeagueMember.findFirst({
    where: { leagueId: league.id, status: 'active' },
    orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
    select: { userId: true },
  });
  if (!next) {
    if (runningRoundId)
      await tx.friendLeagueRound.update({
        where: { id: runningRoundId },
        data: { status: 'canceled' },
        select: { id: true },
      });
    await tx.friendLeague.update({
      where: { id: league.id },
      data: {
        status: 'closed',
        ownerUserId: null,
        pausedAt: null,
        closedAt: now,
      },
      select: { id: true },
    });
    return { closed: true, seq: null };
  }
  const lines: SystemLine[] = [{ event: 'left', subjectUserId: userId }];
  if (league.ownerUserId === userId) {
    await tx.friendLeague.update({
      where: { id: league.id },
      data: { ownerUserId: next.userId },
      select: { id: true },
    });
    lines.push({ event: 'owner_changed', subjectUserId: next.userId });
  }
  return {
    closed: false,
    seq: await appendSystemLines(tx, league.id, lines, now),
  };
}

/** Returns that read as equal to the member never count as being overtaken. */
export function isAbove(
  a: { returnRate: Prisma.Decimal },
  b: { returnRate: Prisma.Decimal },
): boolean {
  return comparableRate(a.returnRate).gt(comparableRate(b.returnRate));
}
