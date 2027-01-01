import { Injectable } from '@nestjs/common';
import { blockUser } from '../blocks/user-block.service';
import { holdUsers } from '../blocks/user-pair';
import { communityError } from '../community/community-errors';
import { transactionNow } from '../community/community-read.service';
import { isEntityId, parseOptionalNote } from '../community/community-text';
import {
  COMMUNITY_NOTE_MAX,
  COMMUNITY_RATE_LIMITS,
  isCommunityReason,
} from '../community/community.policy';
import type {
  CommunityModerationReason,
  FriendLeagueReportTarget,
  Prisma,
} from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { chatCutoff } from './chat.policy';
import { type ChatTrade, parseChatTrade } from './chat.views';
import { isUniqueViolation } from './chat-write.service';
import { leagueError } from './league.errors';
import { requireMember } from './league-store';

type Tx = Prisma.TransactionClient;

/** A report about a person shows this many of their latest messages. */
const MEMBER_REPORT_MESSAGES = 5;

/**
 * What the target showed when it was reported, stored with the report: the
 * message itself may be deleted by its author a moment later. Once the report
 * is settled, messages past their 60 days leave this copy as well
 * (league-retention.service.ts), so the list may be empty.
 */
export type LeagueReportEvidence = {
  leagueName: string;
  nickname: string;
  messages: Array<{
    sentAt: string;
    body: string | null;
    photos: Array<{ objectKey: string; width: number; height: number }>;
    trade: ChatTrade | null;
  }>;
};

const EVIDENCE_SELECT = {
  id: true,
  kind: true,
  body: true,
  tradeData: true,
  createdAt: true,
  photos: {
    orderBy: { position: 'asc' },
    select: { objectKey: true, width: true, height: true },
  },
} satisfies Prisma.FriendLeagueMessageSelect;

const evidenceOf = (
  row: Prisma.FriendLeagueMessageGetPayload<{ select: typeof EVIDENCE_SELECT }>,
  photos = true,
): LeagueReportEvidence['messages'][number] => ({
  sentAt: row.createdAt.toISOString(),
  body: row.body,
  photos: photos ? row.photos : [],
  trade: parseChatTrade(row.tradeData),
});

type Input = {
  messageId: string | null;
  memberId: string | null;
  reason: CommunityModerationReason;
  note: string | null;
  block: boolean;
};

export function parseLeagueReport(input: Record<string, unknown>): Input {
  const { messageId, memberId, reason, block } = input;
  const note = parseOptionalNote(input.note, COMMUNITY_NOTE_MAX);
  const [message, member] = [messageId ?? null, memberId ?? null];
  if (
    (message === null) === (member === null) ||
    !isEntityId(message ?? member) ||
    !isCommunityReason(reason) ||
    !note.ok ||
    (block !== undefined && typeof block !== 'boolean')
  )
    throw leagueError('INVALID_FRIEND_LEAGUE_REPORT');
  return {
    messageId: message as string | null,
    memberId: member as string | null,
    reason,
    note: note.note,
    block: block === true,
  };
}

/**
 * Reports from a league chat or its member list
 * (docs/friend-league-contract.md §11). Any member may report, also one who
 * never accepted the writing rules or is restricted themselves. The message
 * row is locked while its content is copied, so an author deleting it at the
 * same moment leaves the evidence, and an open report keeps its photos.
 */
@Injectable()
export class LeagueReportService {
  constructor(private readonly prisma: PrismaService) {}

  async report(
    userId: string,
    leagueId: string,
    body: Record<string, unknown>,
  ) {
    const input = parseLeagueReport(body);
    try {
      return await this.file(userId, leagueId, input);
    } catch (error) {
      // The same report twice at once: the other one is there now.
      if (!isUniqueViolation(error)) throw error;
      return this.file(userId, leagueId, input);
    }
  }

  private file(userId: string, leagueId: string, input: Input) {
    return this.prisma.$transaction(async (tx) => {
      const member = await requireMember(tx, userId, leagueId);
      const found = input.messageId
        ? await this.message(tx, member, input.messageId)
        : await this.member(tx, member, input.memberId!);
      if (found.userId === userId)
        throw leagueError('FRIEND_LEAGUE_SELF_REPORT');
      const existing = await tx.friendLeagueReport.findFirst({
        where: {
          leagueId,
          reporterUserId: userId,
          ...(input.messageId
            ? { messageId: input.messageId }
            : {
                target: 'member',
                reportedUserId: found.userId,
                resolvedAt: null,
              }),
        },
        select: { id: true },
      });
      if (!existing) {
        const now = await transactionNow(tx);
        const limit = COMMUNITY_RATE_LIMITS.report;
        const recent = await tx.friendLeagueReport.count({
          where: {
            reporterUserId: userId,
            createdAt: { gte: new Date(now.getTime() - limit.windowMs) },
          },
        });
        if (recent >= limit.count)
          throw communityError('COMMUNITY_RATE_LIMITED');
        await tx.friendLeagueReport.create({
          data: {
            leagueId,
            reporterUserId: userId,
            reportedUserId: found.userId,
            target: found.target,
            messageId: input.messageId,
            reason: input.reason,
            note: input.note,
            evidence: found.evidence,
            createdAt: now,
          },
          select: { id: true },
        });
      }
      if (input.block) await blockUser(tx, userId, found.userId, 'member');
      return { replayed: existing !== null, blocked: input.block };
    });
  }

  private async message(
    tx: Tx,
    reader: Awaited<ReturnType<typeof requireMember>>,
    messageId: string,
  ) {
    const found = await tx.friendLeagueMessage.findFirst({
      where: { id: messageId, leagueId: reader.leagueId },
      select: { senderUserId: true },
    });
    // Accounts before messages, as everywhere (league-store.ts).
    if (
      !found?.senderUserId ||
      !(await holdUsers(tx, [reader.userId, found.senderUserId]))
    )
      throw leagueError('FRIEND_LEAGUE_MESSAGE_NOT_FOUND');
    const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "friend_league_messages"
      WHERE "id" = ${messageId} AND "league_id" = ${reader.leagueId}
        AND "seq" > ${reader.visibleAfterSeq} AND "kind" <> 'system'
        AND "deleted_at" IS NULL AND "sender_user_id" IS NOT NULL
      FOR SHARE`;
    if (!locked) throw leagueError('FRIEND_LEAGUE_MESSAGE_NOT_FOUND');
    const row = await tx.friendLeagueMessage.findUniqueOrThrow({
      where: { id: messageId },
      select: {
        ...EVIDENCE_SELECT,
        senderUserId: true,
        sender: { select: { nickname: true } },
      },
    });
    return {
      userId: row.senderUserId!,
      target: (row.kind === 'text'
        ? 'message'
        : row.kind) as FriendLeagueReportTarget,
      evidence: {
        leagueName: reader.league.name,
        nickname: row.sender!.nickname,
        messages: [evidenceOf(row)],
      } satisfies LeagueReportEvidence,
    };
  }

  private async member(
    tx: Tx,
    reader: Awaited<ReturnType<typeof requireMember>>,
    memberId: string,
  ) {
    const member = await tx.friendLeagueMember.findFirst({
      where: { id: memberId, leagueId: reader.leagueId },
      select: { userId: true, user: { select: { nickname: true } } },
    });
    if (!member || !(await holdUsers(tx, [reader.userId, member.userId])))
      throw leagueError('FRIEND_LEAGUE_MEMBER_NOT_FOUND');
    // Only what the reporter can read as well. Photos stay out: nothing would
    // keep their files.
    const rows = await tx.friendLeagueMessage.findMany({
      where: {
        leagueId: reader.leagueId,
        senderUserId: member.userId,
        deletedAt: null,
        createdAt: { gte: chatCutoff(new Date()) },
        seq: { gt: reader.visibleAfterSeq },
      },
      orderBy: { seq: 'desc' },
      take: MEMBER_REPORT_MESSAGES,
      select: EVIDENCE_SELECT,
    });
    return {
      userId: member.userId,
      target: 'member' as const,
      evidence: {
        leagueName: reader.league.name,
        nickname: member.user.nickname,
        messages: rows.reverse().map((row) => evidenceOf(row, false)),
      } satisfies LeagueReportEvidence,
    };
  }
}
