import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { ProfileImageStorageService } from '../auth/profile-image-storage.service';
import {
  blockedMemberIds,
  blockedMembersByReader,
} from '../blocks/user-block.reader';
import { PrismaService } from '../prisma/prisma.service';
import {
  CHAT_CARD_MESSAGES,
  CHAT_PAGE_DEFAULT,
  CHAT_PAGE_MAX,
  CHAT_UNREAD_MAX,
  chatCutoff,
  notifiesMessages,
} from './chat.policy';
import {
  chatMessageView,
  type ChatMessageView,
  type ChatReader,
  MESSAGE_SELECT,
  type MessageRow,
} from './chat.views';
import { leagueError } from './league.errors';
import { requireMember } from './league-store';

type Tx = Prisma.TransactionClient;

/** What a membership row says about reading its chat. */
type ChatMember = {
  leagueId: string;
  userId: string;
  visibleAfterSeq: number;
  lastReadSeq: number;
  notifyMessages: boolean | null;
  notifyRank: boolean;
};

export type ChatPage = {
  /** Oldest first. */
  messages: ChatMessageView[];
  /** More in the direction that was asked for. */
  hasMore: boolean;
  lastSeq: number;
  lastReadSeq: number;
};

function whole(value: string | undefined, max: number): number | undefined {
  if (value === undefined || value === '') return undefined;
  const parsed = /^\d{1,10}$/u.test(value) ? Number(value) : Number.NaN;
  if (!(parsed >= 0 && parsed <= max))
    throw leagueError('INVALID_FRIEND_LEAGUE_REQUEST');
  return parsed;
}
const MAX_SEQ = 2_147_483_647;

/** Not a message whose sender deleted their account: it is only kept for an
 * open report, and showing its place would tell that there is one. */
const IN_ROOM = {
  OR: [{ kind: 'system' }, { senderUserId: { not: null } }],
} satisfies Prisma.FriendLeagueMessageWhereInput;

/**
 * Reads of the league chat (docs/friend-league-contract.md §8). Messages from
 * before the member's latest join and older than the retention are never
 * returned. A socket gets the same views as HTTP, built from the same rows.
 */
@Injectable()
export class LeagueChatReadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: ProfileImageStorageService,
  ) {}

  private snapshot<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(fn, {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
  }

  /** The newest messages, those before `before`, or those after `after`. */
  async page(
    userId: string,
    leagueId: string,
    query: { before?: string; after?: string; limit?: string },
  ): Promise<ChatPage> {
    const [before, after] = [
      whole(query.before, MAX_SEQ),
      whole(query.after, MAX_SEQ),
    ];
    const limit = whole(query.limit, CHAT_PAGE_MAX) ?? CHAT_PAGE_DEFAULT;
    if ((before !== undefined && after !== undefined) || limit === 0)
      throw leagueError('INVALID_FRIEND_LEAGUE_REQUEST');
    return this.snapshot(async (tx) => {
      const member = await requireMember(tx, userId, leagueId);
      const { lastSeq } = await tx.friendLeagueChat.findUniqueOrThrow({
        where: { leagueId },
        select: { lastSeq: true },
      });
      const forward = after !== undefined;
      const rows = await tx.friendLeagueMessage.findMany({
        where: {
          ...IN_ROOM,
          leagueId,
          createdAt: { gte: chatCutoff(new Date()) },
          seq: {
            gt: Math.max(member.visibleAfterSeq, after ?? 0),
            ...(before === undefined ? {} : { lt: before }),
          },
        },
        orderBy: { seq: forward ? 'asc' : 'desc' },
        take: limit + 1,
        select: MESSAGE_SELECT,
      });
      const shown = rows.slice(0, limit);
      if (!forward) shown.reverse();
      return {
        messages: await this.views(tx, leagueId, shown, userId),
        hasMore: rows.length > limit,
        lastSeq,
        lastReadSeq: member.lastReadSeq,
      };
    });
  }

  /** 사진과 공유한 매매: newest first, without blocked senders. */
  async media(
    userId: string,
    leagueId: string,
    query: { before?: string; limit?: string },
  ) {
    const before = whole(query.before, MAX_SEQ);
    const limit = whole(query.limit, CHAT_PAGE_MAX) || CHAT_PAGE_DEFAULT;
    return this.snapshot(async (tx) => {
      const member = await requireMember(tx, userId, leagueId);
      const blocked = await blockedMemberIds(tx, userId);
      const rows = await tx.friendLeagueMessage.findMany({
        where: {
          leagueId,
          kind: { in: ['photo', 'trade'] },
          deletedAt: null,
          senderUserId: { not: null, notIn: [...blocked] },
          createdAt: { gte: chatCutoff(new Date()) },
          seq: {
            gt: member.visibleAfterSeq,
            ...(before === undefined ? {} : { lt: before }),
          },
        },
        orderBy: { seq: 'desc' },
        take: limit + 1,
        select: MESSAGE_SELECT,
      });
      return {
        messages: await this.views(tx, leagueId, rows.slice(0, limit), userId),
        hasMore: rows.length > limit,
      };
    });
  }

  /** The chat card of the league's own screen. */
  async card(tx: Tx, member: ChatMember, memberCount: number) {
    const { leagueId, userId } = member;
    const cutoff = chatCutoff(new Date());
    const blocked = await blockedMemberIds(tx, userId);
    const newest = await tx.friendLeagueMessage.findMany({
      where: {
        leagueId,
        kind: { not: 'system' },
        deletedAt: null,
        senderUserId: { not: null, notIn: [...blocked] },
        createdAt: { gte: cutoff },
        seq: { gt: member.visibleAfterSeq },
      },
      orderBy: { seq: 'desc' },
      take: CHAT_CARD_MESSAGES,
      select: MESSAGE_SELECT,
    });
    const chat = await tx.friendLeagueChat.findUnique({
      where: { leagueId },
      select: { lastSeq: true },
    });
    // Nothing newer than what was read: no need to count.
    const readUpTo = Math.max(member.lastReadSeq, member.visibleAfterSeq);
    const unread =
      (chat?.lastSeq ?? 0) > readUpTo
        ? await tx.friendLeagueMessage.findMany({
            where: {
              leagueId,
              kind: { not: 'system' },
              deletedAt: null,
              senderUserId: { not: null, notIn: [...blocked, userId] },
              createdAt: { gte: cutoff },
              seq: { gt: readUpTo },
            },
            take: CHAT_UNREAD_MAX,
            select: { id: true },
          })
        : [];
    return {
      messages: await this.views(tx, leagueId, newest.reverse(), userId),
      unread: unread.length,
      lastSeq: chat?.lastSeq ?? 0,
      notifyMessages: notifiesMessages(member.notifyMessages, memberCount),
      notifyRank: member.notifyRank,
    };
  }

  /** One message as its own sender sees it. */
  async one(tx: Tx, row: MessageRow, userId: string): Promise<ChatMessageView> {
    const [view] = await this.views(tx, row.leagueId, [row], userId);
    return view;
  }

  /**
   * New messages for the open sockets of one league: every reader's own view,
   * and nothing for someone who is not a member at this moment.
   */
  async forReaders(
    leagueId: string,
    userIds: readonly string[],
    range: { after: number; upTo: number; limit: number },
  ): Promise<{
    readers: Map<string, ChatMessageView[]>;
    /** There were more than `limit`: read them over HTTP. */
    truncated: boolean;
  }> {
    const [members, rows] = await Promise.all([
      this.prisma.friendLeagueMember.findMany({
        where: {
          leagueId,
          status: 'active',
          userId: { in: [...userIds] },
          user: { status: 'active' },
        },
        select: { userId: true, visibleAfterSeq: true },
      }),
      this.prisma.friendLeagueMessage.findMany({
        where: {
          ...IN_ROOM,
          leagueId,
          seq: { gt: range.after, lte: range.upTo },
        },
        orderBy: { seq: 'asc' },
        take: range.limit + 1,
        select: MESSAGE_SELECT,
      }),
    ]);
    const readers = members.map((member) => member.userId);
    const [memberIds, blocked] = await Promise.all([
      this.memberIds(this.prisma, leagueId, rows),
      blockedMembersByReader(this.prisma, readers, sendersOf(rows)),
    ]);
    const context = { memberIds, photoUrl: this.photoUrl };
    return {
      truncated: rows.length > range.limit,
      readers: new Map(
        members.map(({ userId, visibleAfterSeq }) => [
          userId,
          rows
            .slice(0, range.limit)
            .filter((row) => row.seq > visibleAfterSeq)
            .map((row) =>
              chatMessageView(
                row,
                { userId, blocked: blocked.get(userId) ?? new Set() },
                context,
              ),
            ),
        ]),
      ),
    };
  }

  private async views(
    tx: Tx,
    leagueId: string,
    rows: readonly MessageRow[],
    userId: string,
  ): Promise<ChatMessageView[]> {
    if (rows.length === 0) return [];
    const reader: ChatReader = {
      userId,
      blocked: await blockedMemberIds(tx, userId),
    };
    const memberIds = await this.memberIds(tx, leagueId, rows);
    return rows.map((row) =>
      chatMessageView(row, reader, { memberIds, photoUrl: this.photoUrl }),
    );
  }

  private async memberIds(
    client: Pick<Tx, 'friendLeagueMember'>,
    leagueId: string,
    rows: readonly MessageRow[],
  ): Promise<Map<string, string>> {
    const senders = sendersOf(rows);
    if (senders.length === 0) return new Map();
    const members = await client.friendLeagueMember.findMany({
      where: { leagueId, userId: { in: senders } },
      select: { id: true, userId: true },
    });
    return new Map(members.map((member) => [member.userId, member.id]));
  }

  private photoUrl = (objectKey: string): string | null =>
    this.storage.isConfigured() ? this.storage.publicUrl(objectKey) : null;
}

const sendersOf = (rows: readonly MessageRow[]) => [
  ...new Set(rows.flatMap((row) => row.senderUserId ?? [])),
];
