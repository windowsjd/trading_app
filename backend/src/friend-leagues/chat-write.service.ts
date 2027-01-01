import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ProfileImageStorageService } from '../auth/profile-image-storage.service';
import { communityError } from '../community/community-errors';
import { CommunityPhotoCleanupService } from '../community/community-photo-cleanup.service';
import {
  type CommunityPhoto,
  type CommunityUploadedFile,
  validateCommunityPhotos,
} from '../community/community-photo.validation';
import { transactionNow } from '../community/community-read.service';
import {
  containsBlockedLink,
  isClientRequestId,
  isEntityId,
  parseCommunityText,
} from '../community/community-text';
import { assertCommunityWriteAllowed } from '../community/community-write.service';
import { CompletedTradesService } from '../completed-trades/completed-trades.service';
import { parseTradeKey } from '../completed-trades/trade-result';
import {
  Prisma,
  type FriendLeagueMessageKind,
} from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  CHAT_BODY_MAX,
  CHAT_PHOTO_CACHE_CONTROL,
  CHAT_PHOTO_KEY_PREFIX,
} from './chat.policy';
import { LeagueChatReadService } from './chat-read.service';
import { chatTradeOf } from './chat-trade';
import {
  type ChatMessageView,
  MESSAGE_SELECT,
  type MessageRow,
} from './chat.views';
import { LeagueEventsService } from './league-events.service';
import { leagueError } from './league.errors';
import { requireMember } from './league-store';

type Tx = Prisma.TransactionClient;

export type ChatMessageInput = {
  kind: Exclude<FriendLeagueMessageKind, 'system'>;
  clientRequestId: string;
  body: string | null;
  trade?: { key: string; data: Prisma.InputJsonObject };
};

const PAYLOAD_MAX_LENGTH = 16 * 1024;

export function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

/** Trimmed text of 1-500 characters without a link. The room follows the
 * community rules its members accepted, which name links. */
export function parseChatBody(value: unknown): string {
  const body = parseCommunityText(value, CHAT_BODY_MAX);
  if (body === null) throw leagueError('INVALID_FRIEND_LEAGUE_MESSAGE');
  if (containsBlockedLink(body))
    throw communityError('COMMUNITY_LINK_NOT_ALLOWED');
  return body;
}

export function parseChatRequestId(value: unknown): string {
  if (!isClientRequestId(value))
    throw leagueError('INVALID_FRIEND_LEAGUE_MESSAGE');
  return value;
}

/**
 * Writes of the league chat (docs/friend-league-contract.md §8). There is no
 * limit on how often a member writes; the same request id is always one
 * message. A send holds the writer's users row and membership FOR SHARE, so it
 * never slips past a sanction, an account deletion, a removal or a leave, and
 * takes the room's number last (lock order: users -> members -> chats).
 */
@Injectable()
export class LeagueChatWriteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly chat: LeagueChatReadService,
    private readonly events: LeagueEventsService,
    private readonly cleanups: CommunityPhotoCleanupService,
    private readonly storage: ProfileImageStorageService,
    private readonly trades: CompletedTradesService,
  ) {}

  async sendText(
    userId: string,
    leagueId: string,
    input: Record<string, unknown>,
  ) {
    return this.send(userId, leagueId, {
      kind: 'text',
      clientRequestId: parseChatRequestId(input.clientRequestId),
      body: parseChatBody(input.body),
    });
  }

  /**
   * A trade of the account the member competes with, once per room. The app
   * only says which one: what the room sees is read here from the fills.
   */
  async sendTrade(
    userId: string,
    leagueId: string,
    input: Record<string, unknown>,
  ) {
    const clientRequestId = parseChatRequestId(input.clientRequestId);
    const body = input.body == null ? null : parseChatBody(input.body);
    const key = parseTradeKey(input.tradeKey);
    if (!key) throw leagueError('INVALID_FRIEND_LEAGUE_MESSAGE');
    const { tradingAccountId } = await requireMember(
      this.prisma,
      userId,
      leagueId,
    );
    const result = await this.trades.read(tradingAccountId, key);
    const trade = result && chatTradeOf(result, tradingAccountId);
    if (!trade) throw leagueError('FRIEND_LEAGUE_TRADE_NOT_SHAREABLE');
    return this.send(userId, leagueId, {
      kind: 'trade',
      clientRequestId,
      body,
      trade,
    });
  }

  /** 1-4 photos in one message, stored like community photos. */
  async sendPhotos(
    userId: string,
    leagueId: string,
    payload: unknown,
    files: CommunityUploadedFile[] | undefined,
  ) {
    let raw: unknown = null;
    if (typeof payload === 'string' && payload.length <= PAYLOAD_MAX_LENGTH)
      try {
        raw = JSON.parse(payload);
      } catch {
        raw = null;
      }
    const clientRequestId = parseChatRequestId(
      (raw as Record<string, unknown> | null)?.clientRequestId,
    );
    const photos = validateCommunityPhotos(files);
    if (photos.length === 0) throw leagueError('INVALID_FRIEND_LEAGUE_MESSAGE');
    const input = { kind: 'photo' as const, clientRequestId, body: null };

    await requireMember(this.prisma, userId, leagueId);
    const replay = await this.replay(userId, leagueId, input, photos);
    if (replay) return replay;
    // Before any storage write; repeated under the locks below.
    await this.prisma.$transaction(async (tx) =>
      assertCommunityWriteAllowed(tx, userId, await transactionNow(tx)),
    );
    if (!this.storage.isConfigured())
      throw communityError('COMMUNITY_PHOTO_STORAGE_UNAVAILABLE');
    const keys = photos.map(
      () => `${CHAT_PHOTO_KEY_PREFIX}${randomUUID()}.jpg`,
    );
    await this.cleanups.reserveUploads(userId, keys);
    const uploads = await Promise.allSettled(
      photos.map((photo, index) =>
        this.storage.upload(keys[index], photo.bytes, CHAT_PHOTO_CACHE_CONTROL),
      ),
    );
    if (uploads.some((upload) => upload.status === 'rejected')) {
      await this.cleanups.processNow(keys);
      throw communityError('COMMUNITY_PHOTO_UPLOAD_FAILED');
    }
    try {
      return await this.send(userId, leagueId, input, photos, keys);
    } catch (error) {
      // Nothing refers to these objects: they go with their leases.
      await this.cleanups.processNow(keys);
      throw error;
    }
  }

  /**
   * One message in one transaction, then the word to every open room. A
   * repeated request id answers with the message it already made.
   */
  async send(
    userId: string,
    leagueId: string,
    input: ChatMessageInput,
    photos: CommunityPhoto[] = [],
    keys: string[] = [],
  ): Promise<{ message: ChatMessageView; replayed: boolean }> {
    if (!isEntityId(leagueId)) throw leagueError('FRIEND_LEAGUE_NOT_FOUND');
    let message: ChatMessageView;
    try {
      message = await this.prisma.$transaction(async (tx) => {
        const [user] = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "users"
          WHERE "id" = ${userId} AND "status" = 'active' FOR SHARE`;
        if (!user) throw leagueError('UNAUTHORIZED');
        const now = await transactionNow(tx);
        const [member] = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "friend_league_members"
          WHERE "league_id" = ${leagueId} AND "user_id" = ${userId}
            AND "status" = 'active' FOR SHARE`;
        if (!member) throw leagueError('FRIEND_LEAGUE_NOT_FOUND');
        await assertCommunityWriteAllowed(tx, userId, now);
        if (!(await this.cleanups.claimUploads(tx, userId, keys)))
          throw communityError('COMMUNITY_PHOTO_UPLOAD_FAILED');
        const { lastSeq } = await tx.friendLeagueChat.update({
          where: { leagueId },
          data: { lastSeq: { increment: 1 }, lastMessageAt: now },
          select: { lastSeq: true },
        });
        const row = await tx.friendLeagueMessage.create({
          data: {
            leagueId,
            seq: lastSeq,
            kind: input.kind,
            senderUserId: userId,
            clientRequestId: input.clientRequestId,
            body: input.body,
            ...(input.trade
              ? { tradeKey: input.trade.key, tradeData: input.trade.data }
              : {}),
            createdAt: now,
            photos: {
              create: photos.map((photo, position) => ({
                position,
                objectKey: keys[position],
                width: photo.width,
                height: photo.height,
                byteSize: photo.byteSize,
                sha256: photo.sha256,
              })),
            },
          },
          select: MESSAGE_SELECT,
        });
        return this.chat.one(tx, row, userId);
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const replay = await this.replay(userId, leagueId, input, photos);
      // Not this request again, so what is there already is the trade.
      if (!replay)
        throw input.trade
          ? leagueError('FRIEND_LEAGUE_TRADE_ALREADY_SHARED')
          : error;
      if (keys.length > 0) await this.cleanups.processNow(keys);
      return replay;
    }
    this.events.publish({ type: 'message', leagueId, seq: message.seq });
    return { message, replayed: false };
  }

  private async replay(
    userId: string,
    leagueId: string,
    input: ChatMessageInput,
    photos: CommunityPhoto[],
  ): Promise<{ message: ChatMessageView; replayed: boolean } | null> {
    const { clientRequestId } = input;
    const existing = await this.prisma.friendLeagueMessage.findUnique({
      where: {
        senderUserId_clientRequestId: { senderUserId: userId, clientRequestId },
      },
      select: {
        ...MESSAGE_SELECT,
        tradeKey: true,
        photos: {
          orderBy: { position: 'asc' },
          select: { objectKey: true, width: true, height: true, sha256: true },
        },
      },
    });
    if (!existing) return null;
    // The content of a deleted message is gone: its request id still names it.
    const same =
      existing.leagueId === leagueId &&
      existing.kind === input.kind &&
      (existing.deletedAt !== null ||
        (existing.body === input.body &&
          existing.tradeKey === (input.trade?.key ?? null) &&
          existing.photos.length === photos.length &&
          existing.photos.every(
            (photo, index) => photo.sha256 === photos[index].sha256,
          )));
    if (!same) throw leagueError('FRIEND_LEAGUE_IDEMPOTENCY_CONFLICT');
    return {
      message: await this.chat.one(this.prisma, existing as MessageRow, userId),
      replayed: true,
    };
  }

  /** The member's own message: its place stays, its content is gone at once.
   * Photos under an open report are kept until it is settled. */
  async removeOwn(userId: string, leagueId: string, messageId: string) {
    const keys = await this.prisma.$transaction(async (tx) => {
      await requireMember(tx, userId, leagueId);
      const [row] = isEntityId(messageId)
        ? await tx.$queryRaw<Array<{ deleted: boolean }>>`
            SELECT "deleted_at" IS NOT NULL AS "deleted"
            FROM "friend_league_messages"
            WHERE "id" = ${messageId} AND "league_id" = ${leagueId}
              AND "sender_user_id" = ${userId} FOR UPDATE`
        : [];
      if (!row) throw leagueError('FRIEND_LEAGUE_MESSAGE_NOT_FOUND');
      if (row.deleted) return null;
      return this.eraseMessage(tx, messageId, 'author');
    });
    if (keys === null) return;
    this.events.publish({ type: 'message_deleted', leagueId, messageId });
    await this.cleanups.processNow(keys);
  }

  /** The message row is locked by the caller. Returns the photo objects that
   * nothing needs any more. */
  async eraseMessage(
    tx: Tx,
    messageId: string,
    by: 'author' | 'operator',
  ): Promise<string[]> {
    const now = await transactionNow(tx);
    await tx.friendLeagueMessage.update({
      where: { id: messageId },
      data: {
        body: null,
        tradeKey: null,
        tradeData: Prisma.DbNull,
        deletedAt: now,
        deletionKind: by,
      },
      select: { id: true },
    });
    const open = await tx.friendLeagueReport.findFirst({
      where: { messageId, resolvedAt: null },
      select: { id: true },
    });
    return open ? [] : this.releasePhotos(tx, [messageId], now);
  }

  /** Photo rows of these messages go, their objects are queued for removal. */
  async releasePhotos(
    tx: Tx,
    messageIds: string[],
    now: Date,
  ): Promise<string[]> {
    const photos = await tx.friendLeagueMessagePhoto.findMany({
      where: { messageId: { in: messageIds } },
      select: { objectKey: true },
    });
    const keys = photos.map((photo) => photo.objectKey);
    if (keys.length === 0) return [];
    await tx.friendLeagueMessagePhoto.deleteMany({
      where: { messageId: { in: messageIds } },
    });
    await this.cleanups.enqueue(tx, keys, now);
    return keys;
  }

  /** The member has seen everything up to `seq`. */
  async markRead(userId: string, leagueId: string, seq: unknown) {
    if (!Number.isSafeInteger(seq) || (seq as number) < 0)
      throw leagueError('INVALID_FRIEND_LEAGUE_REQUEST');
    const member = await requireMember(this.prisma, userId, leagueId);
    if ((seq as number) <= member.lastReadSeq)
      return { lastReadSeq: member.lastReadSeq };
    const { lastSeq } = await this.prisma.friendLeagueChat.findUniqueOrThrow({
      where: { leagueId },
      select: { lastSeq: true },
    });
    const lastReadSeq = Math.min(seq as number, lastSeq);
    // Two devices may race: the mark only ever moves forward.
    await this.prisma.friendLeagueMember.updateMany({
      where: {
        id: member.id,
        status: 'active',
        lastReadSeq: { lt: lastReadSeq },
      },
      data: { lastReadSeq },
    });
    return { lastReadSeq: Math.max(lastReadSeq, member.lastReadSeq) };
  }

  /** This league's own switches; what is not named stays as it is. */
  async setNotifications(
    userId: string,
    leagueId: string,
    input: Record<string, unknown>,
  ) {
    const { messages, rank } = input;
    if (
      (messages === undefined && rank === undefined) ||
      [messages, rank].some(
        (value) => value !== undefined && typeof value !== 'boolean',
      )
    )
      throw leagueError('INVALID_FRIEND_LEAGUE_REQUEST');
    const member = await requireMember(this.prisma, userId, leagueId);
    await this.prisma.friendLeagueMember.updateMany({
      where: { id: member.id, status: 'active' },
      data: {
        ...(messages === undefined
          ? {}
          : { notifyMessages: messages as boolean }),
        ...(rank === undefined ? {} : { notifyRank: rank as boolean }),
      },
    });
  }
}
