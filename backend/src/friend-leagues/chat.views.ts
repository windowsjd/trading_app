import type {
  FriendLeagueMessageKind,
  FriendLeagueSystemEvent,
  Prisma,
} from '../generated/prisma/client';
import { DELETED_LEAGUE_MEMBER_NAME } from './league.policy';

/**
 * What one member sees of the league chat (docs/friend-league-contract.md §8).
 * Built per reader: a blocked sender's message keeps its place and loses its
 * content and its author. No user id leaves the server — a sender is named by
 * the id of their membership.
 */
export const MESSAGE_SELECT = {
  id: true,
  leagueId: true,
  seq: true,
  kind: true,
  body: true,
  senderUserId: true,
  clientRequestId: true,
  systemEvent: true,
  systemData: true,
  tradeData: true,
  createdAt: true,
  deletedAt: true,
  sender: { select: { nickname: true, profileImageUrl: true } },
  subject: { select: { nickname: true } },
  object: { select: { nickname: true } },
  photos: {
    orderBy: { position: 'asc' },
    select: { objectKey: true, width: true, height: true },
  },
} satisfies Prisma.FriendLeagueMessageSelect;
export type MessageRow = Prisma.FriendLeagueMessageGetPayload<{
  select: typeof MESSAGE_SELECT;
}>;

/** A shared trade as the room sees it: what was sold and its return. Never an
 * amount, a price or a quantity. */
export type ChatTrade = {
  market: 'spot' | 'futures';
  /** The listing, which the app knows by its Korean name. */
  asset: { market: string; symbol: string; name: string };
  /** 매도, 일부 매도, 롱 종료 … */
  action: string;
  /** Percent, two places. */
  returnRate: string;
};

/** Lines about the round, not about a member. */
const ABOUT_NOBODY: ReadonlySet<FriendLeagueSystemEvent> = new Set([
  'round_started',
  'round_ended',
  'paused',
]);

export type ChatSystemView = {
  event: FriendLeagueSystemEvent;
  /** Whom the line is about, and who was overtaken. */
  subject: string | null;
  object: string | null;
  /** The last day of a round that started or ended. */
  endDate: string | null;
};

export type ChatMessageView = {
  messageId: string;
  seq: number;
  kind: FriendLeagueMessageKind;
  sentAt: string;
  state: 'shown' | 'deleted' | 'blocked';
  /** null: a system line, or a sender the reader blocked. */
  sender: {
    memberId: string | null;
    nickname: string;
    profileImageUrl: string | null;
    isMe: boolean;
  } | null;
  /** Only on the reader's own messages: which of its sends this one is. */
  clientRequestId: string | null;
  body: string | null;
  photos: Array<{ url: string; width: number; height: number }>;
  trade: ChatTrade | null;
  system: ChatSystemView | null;
};

export type ChatReader = {
  userId: string;
  blocked: ReadonlySet<string>;
};

export type ChatViewContext = {
  /** user id -> membership id, in this league. */
  memberIds: ReadonlyMap<string, string>;
  /** null while photo storage is not configured: photos are then omitted. */
  photoUrl: (objectKey: string) => string | null;
};

const text = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null;

export function parseChatTrade(value: unknown): ChatTrade | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const { market } = row;
  const listing = (row.asset ?? {}) as Record<string, unknown>;
  const asset = {
    market: text(listing.market),
    symbol: text(listing.symbol),
    name: text(listing.name),
  };
  const [action, returnRate] = [text(row.action), text(row.returnRate)];
  return (market === 'spot' || market === 'futures') &&
    asset.market &&
    asset.symbol &&
    asset.name &&
    action &&
    returnRate
    ? { market, asset: asset as ChatTrade['asset'], action, returnRate }
    : null;
}

export function chatMessageView(
  row: MessageRow,
  reader: ChatReader,
  context: ChatViewContext,
): ChatMessageView {
  const base = {
    messageId: row.id,
    seq: row.seq,
    kind: row.kind,
    sentAt: row.createdAt.toISOString(),
    sender: null,
    clientRequestId: null,
    body: null,
    photos: [],
    trade: null,
    system: null,
  };
  if (row.kind === 'system')
    return {
      ...base,
      state: 'shown',
      system: {
        event: row.systemEvent!,
        subject: ABOUT_NOBODY.has(row.systemEvent!)
          ? null
          : (row.subject?.nickname ?? DELETED_LEAGUE_MEMBER_NAME),
        object: row.object?.nickname ?? null,
        endDate: text(
          (row.systemData as Record<string, unknown> | null)?.endDate,
        ),
      },
    };
  if (row.senderUserId && reader.blocked.has(row.senderUserId))
    return { ...base, state: 'blocked' };
  const isMe = row.senderUserId === reader.userId;
  const sent = {
    ...base,
    sender: {
      memberId: row.senderUserId
        ? (context.memberIds.get(row.senderUserId) ?? null)
        : null,
      nickname: row.sender?.nickname ?? DELETED_LEAGUE_MEMBER_NAME,
      profileImageUrl: row.sender?.profileImageUrl ?? null,
      isMe,
    },
    clientRequestId: isMe ? row.clientRequestId : null,
  };
  if (row.deletedAt || !row.senderUserId) return { ...sent, state: 'deleted' };
  return {
    ...sent,
    state: 'shown',
    body: row.body,
    photos: row.photos.flatMap(({ objectKey, width, height }) => {
      const url = context.photoUrl(objectKey);
      return url ? [{ url, width, height }] : [];
    }),
    trade: row.kind === 'trade' ? parseChatTrade(row.tradeData) : null,
  };
}
