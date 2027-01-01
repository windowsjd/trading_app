import { count, flag, list, oneOf, orNull, record, text, time, toRate } from '../../services/api/responseReaders.ts';
import { getAssetNameDisplay } from '../../utils/format.ts';
import { withParticle } from './korean.ts';
import { dayText, kstDay, rateText, weekdayText } from './rules.ts';

/**
 * The league chat as the app keeps it (backend/docs/friend-league-contract.md
 * §8). Messages carry the room's running number: `lastSeq` is how far this
 * log is complete, so whatever is missing is read with `?after=lastSeq`.
 */
export const CHAT_BODY_MAX = 500;
export const CHAT_MAX_PHOTOS = 4;

export type ChatPhoto = { url: string; width: number; height: number };
/** The server sends the listing; its name is the one the app shows everywhere (`tradeName`). */
export type ChatTrade = { market: 'spot' | 'futures'; asset: { market: string; symbol: string; name: string }; action: string; returnRate: string };
export type ChatSystemEvent = (typeof SYSTEM_EVENTS)[number] | 'unknown';
export type ChatSystem = { event: ChatSystemEvent; subject: string | null; object: string | null; endDate: string | null };
export type ChatSender = { memberId: string | null; nickname: string; profileImageUrl: string | null; isMe: boolean };
export type ChatMessage = {
  messageId: string;
  seq: number;
  kind: 'text' | 'photo' | 'trade' | 'system';
  sentAt: string;
  /** `blocked`: sent by someone I blocked; only its place is left. */
  state: 'shown' | 'deleted' | 'blocked';
  sender: ChatSender | null;
  /** On my own messages: which of this phone's sends it is. */
  clientRequestId: string | null;
  body: string | null;
  photos: ChatPhoto[];
  trade: ChatTrade | null;
  system: ChatSystem | null;
};
export type ChatPage = { messages: ChatMessage[]; hasMore: boolean; lastSeq: number; lastReadSeq: number };
export type ChatMediaPage = { messages: ChatMessage[]; hasMore: boolean };
/** The chat card of the league screen. */
export type ChatCard = {
  messages: ChatMessage[]; unread: number; lastSeq: number; notifyMessages: boolean; notifyRank: boolean;
};

const SYSTEM_EVENTS = ['joined', 'left', 'removed', 'owner_changed', 'leader_changed', 'round_started', 'round_ended', 'paused'] as const;

export function toChatTrade(value: unknown): ChatTrade {
  const trade = record(value);
  const asset = record(trade.asset);
  return {
    market: oneOf(trade.market, ['spot', 'futures']), asset: { market: text(asset.market), symbol: text(asset.symbol), name: text(asset.name) },
    action: text(trade.action), returnRate: toRate(trade.returnRate),
  };
}

export function toChatMessage(value: unknown): ChatMessage {
  const row = record(value);
  return {
    messageId: text(row.messageId), seq: count(row.seq), kind: oneOf(row.kind, ['text', 'photo', 'trade', 'system']), sentAt: time(row.sentAt),
    state: oneOf(row.state, ['shown', 'deleted', 'blocked']),
    sender: orNull(row.sender, (item) => {
      const sender = record(item);
      return { memberId: orNull(sender.memberId, text), nickname: text(sender.nickname), profileImageUrl: orNull(sender.profileImageUrl, text), isMe: flag(sender.isMe) };
    }),
    clientRequestId: orNull(row.clientRequestId, text), body: orNull(row.body, text),
    photos: list(row.photos, (item) => { const photo = record(item); return { url: text(photo.url), width: count(photo.width), height: count(photo.height) }; }),
    trade: orNull(row.trade, toChatTrade),
    system: orNull(row.system, (item) => {
      const system = record(item);
      // A line this app version does not know stays readable: it is skipped, not an error.
      const event = SYSTEM_EVENTS.find((known) => known === system.event) ?? 'unknown';
      return { event, subject: orNull(system.subject, text), object: orNull(system.object, text), endDate: orNull(system.endDate, text) };
    }),
  };
}

export function toChatPage(value: unknown): ChatPage {
  const data = record(value);
  return { messages: list(data.messages, toChatMessage), hasMore: flag(data.hasMore), lastSeq: count(data.lastSeq), lastReadSeq: count(data.lastReadSeq) };
}
export function toChatMedia(value: unknown): ChatMediaPage {
  const data = record(value);
  return { messages: list(data.messages, toChatMessage), hasMore: flag(data.hasMore) };
}
export function toChatCard(value: unknown): ChatCard {
  const data = record(value);
  return {
    messages: list(data.messages, toChatMessage), unread: count(data.unread), lastSeq: count(data.lastSeq),
    notifyMessages: flag(data.notifyMessages), notifyRank: flag(data.notifyRank),
  };
}

// ---------------------------------------------------------------- the socket's messages

export type ChannelEvent =
  | { kind: 'subscribed'; lastSeq: number | null }
  | { kind: 'messages'; after: number; upTo: number; messages: ChatMessage[] }
  | { kind: 'deleted'; messageId: string }
  /** Something may have been missed: read again over HTTP. */
  | { kind: 'sync' }
  /** Standings, members or the round changed. */
  | { kind: 'updated' }
  /** Not (or no longer) a member. */
  | { kind: 'gone' };

/** One frame of the `friend_league` channel; a frame that cannot be read asks for the HTTP answer instead. */
export function toChannelEvent(payload: Record<string, unknown>): ChannelEvent | null {
  try {
    switch (payload.type) {
      case 'subscribed': return { kind: 'subscribed', lastSeq: orNull(payload.lastSeq, count) };
      case 'friend_league_messages':
        return { kind: 'messages', after: count(payload.after), upTo: count(payload.upTo), messages: list(payload.messages, toChatMessage) };
      case 'friend_league_message_deleted': return { kind: 'deleted', messageId: text(payload.messageId) };
      case 'friend_league_sync': return { kind: 'sync' };
      case 'friend_league_updated': return { kind: 'updated' };
      case 'unsubscribed': return payload.reason === 'not_member' ? { kind: 'gone' } : null;
      case 'subscription_error': return payload.code === 'FRIEND_LEAGUE_NOT_FOUND' ? { kind: 'gone' } : null;
      default: return null;
    }
  } catch {
    return { kind: 'sync' };
  }
}

// ---------------------------------------------------------------- the log

export type ChatLog = ChatPage;

/** Adds what is new by number; `lastSeq` moves on only as far as nothing is missing. */
export function withMessages(log: ChatLog, added: readonly ChatMessage[], range?: { after: number; upTo: number }): ChatLog {
  const known = new Set(log.messages.map((message) => message.seq));
  const fresh = added.filter((message) => !known.has(message.seq));
  const messages = fresh.length ? [...log.messages, ...fresh].sort((a, b) => a.seq - b.seq) : log.messages;
  let { lastSeq } = log;
  if (range && range.after <= lastSeq) lastSeq = Math.max(lastSeq, range.upTo);
  for (const message of messages) if (message.seq === lastSeq + 1) lastSeq = message.seq;
  return fresh.length || lastSeq !== log.lastSeq ? { ...log, messages, lastSeq } : log;
}

/** The page before the first message shown. */
export function withOlder(log: ChatLog, page: ChatPage): ChatLog {
  const first = log.messages[0]?.seq ?? Infinity;
  return { ...log, messages: [...page.messages.filter((message) => message.seq < first), ...log.messages], hasMore: page.hasMore };
}

/** What follows `log.lastSeq`, read over HTTP. */
export function withNewer(log: ChatLog, page: ChatPage): ChatLog {
  const upTo = page.hasMore ? page.messages.at(-1)?.seq ?? log.lastSeq : page.lastSeq;
  return withMessages(log, page.messages, { after: log.lastSeq, upTo });
}

/** Deleted by its author or an operator: only the line "삭제된 메시지예요." is left. */
export function withDeleted(log: ChatLog, messageId: string): ChatLog {
  if (!log.messages.some((message) => message.messageId === messageId && message.state === 'shown')) return log;
  return { ...log, messages: log.messages.map((message) => (message.messageId === messageId && message.state === 'shown'
    ? { ...message, state: 'deleted', body: null, photos: [], trade: null } : message)) };
}

const readable = (message: ChatMessage) => message.kind !== 'system' && message.state === 'shown';

/** The league screen's card after new messages; null: something is missing, read the league again. */
export function withCardMessages(card: ChatCard, added: { after: number; upTo: number; messages: readonly ChatMessage[] }): ChatCard | null {
  if (added.after > card.lastSeq) return null;
  const fresh = added.messages.filter((message) => message.seq > card.lastSeq);
  const shown = fresh.filter(readable);
  return {
    ...card, lastSeq: Math.max(card.lastSeq, added.upTo), messages: [...card.messages, ...shown].slice(-2),
    unread: card.unread + shown.filter((message) => !message.sender?.isMe).length,
  };
}

/** The card as the open room leaves it: everything read. */
export function cardOf(card: ChatCard, log: ChatLog): ChatCard {
  return { ...card, messages: log.messages.filter(readable).slice(-2), unread: 0, lastSeq: log.lastSeq };
}

// ---------------------------------------------------------------- my messages on their way

export type OutgoingPhoto = { uri: string; name: string; type: 'image/jpeg'; width: number; height: number };
export type Outgoing = {
  clientRequestId: string;
  body: string | null;
  photos: OutgoingPhoto[];
  /** When 보내기 was pressed. */
  at: number;
  state: 'sending' | 'failed';
  error: unknown;
};

/** Without those the room already has (an answer that never came back, seen through the socket). */
export function stillOutgoing(outgoing: readonly Outgoing[], log: ChatLog | undefined): readonly Outgoing[] {
  if (!log || !outgoing.length) return outgoing;
  const arrived = new Set(log.messages.map((message) => message.clientRequestId));
  return outgoing.some((item) => arrived.has(item.clientRequestId)) ? outgoing.filter((item) => !arrived.has(item.clientRequestId)) : outgoing;
}

/** Characters as the server counts them, after the trimming it does. */
export const chatLength = (value: string) => [...value.trim()].length;

// ---------------------------------------------------------------- lines on the screen

/** 14:21 in Korea. */
export const clockText = (at: string | number) => new Date((typeof at === 'number' ? at : Date.parse(at)) + 9 * 3_600_000).toISOString().slice(11, 16);
/** 1월 5일 화요일; with the year when it is another one. */
export function chatDay(day: string, today: string): string {
  return `${day.slice(0, 4) === today.slice(0, 4) ? '' : `${day.slice(0, 4)}년 `}${dayText(day)} ${weekdayText(day)}`;
}

/** What a line about the league says; null: nothing this version can say. */
export function systemText({ event, subject, object, endDate }: ChatSystem): string | null {
  const who = subject ?? '';
  switch (event) {
    case 'joined': return `${who}님이 참가했어요.`;
    case 'left': return `${who}님이 나갔어요.`;
    case 'removed': return `방장이 ${who}님을 내보냈어요.`;
    case 'owner_changed': return `${who}님이 새 방장이 됐어요.`;
    case 'leader_changed': return object ? `${withParticle(who, '가')} ${withParticle(object, '를')} 제치고 1위가 됐어요` : `${withParticle(who, '가')} 1위가 됐어요`;
    case 'round_started': return `새 리그가 시작됐어요.${endDate ? ` ${dayText(endDate)}까지 겨뤄요.` : ''}`;
    case 'round_ended': return '이번 리그가 끝났어요.';
    case 'paused': return '두 번 연속 거래한 사람이 없어서 리그를 멈췄어요.';
    default: return null;
  }
}

/** 삼성전자 매도, BTCUSDT 롱 종료. */
export const tradeTitle = ({ market, asset, action }: ChatTrade) => `${market === 'futures' ? asset.symbol : getAssetNameDisplay(asset).primary} ${action}`;
/** 삼성전자 매도 +2.4%. */
export const tradeText = (trade: ChatTrade) => `${tradeTitle(trade)} ${rateText(trade.returnRate)}`;

/** One message in a word or two (the card, a screen reader). */
export function messageSummary(message: Pick<ChatMessage, 'state' | 'kind' | 'body' | 'photos' | 'trade'>): string {
  if (message.state === 'deleted') return '삭제된 메시지예요.';
  if (message.state === 'blocked') return '차단한 멤버의 메시지';
  if (message.trade) return `${tradeText(message.trade)} 공유`;
  if (message.body) return message.body;
  return message.photos.length > 1 ? `사진 ${message.photos.length}장` : '사진';
}

export type ChatRow =
  | { kind: 'day'; key: string; label: string }
  | { kind: 'system'; key: string; text: string }
  /** `first`: opens a run of one member's messages (picture and name). `clock`: closes a minute. */
  | { kind: 'message'; key: string; message: ChatMessage; first: boolean; clock: string | null }
  | { kind: 'outgoing'; key: string; item: Outgoing; first: boolean };

const RUN_MS = 5 * 60_000;
const senderKey = (message: ChatMessage) => (message.state === 'blocked' ? 'blocked'
  : message.sender?.isMe ? 'me' : `${message.sender?.memberId ?? ''}|${message.sender?.nickname ?? ''}`);

/** The room from its first line to the last, my unsent messages at the end. */
export function chatRows(log: ChatLog | undefined, outgoing: readonly Outgoing[], now: number): ChatRow[] {
  const rows: ChatRow[] = [];
  const messages = log?.messages ?? [];
  const today = kstDay(now);
  let day = '';
  let previous: ChatMessage | null = null;
  messages.forEach((message, index) => {
    const at = Date.parse(message.sentAt);
    const messageDay = kstDay(at);
    if (messageDay !== day) {
      day = messageDay;
      previous = null;
      rows.push({ kind: 'day', key: `day-${day}`, label: chatDay(day, today) });
    }
    if (message.system) {
      const line = systemText(message.system);
      if (line) { rows.push({ kind: 'system', key: message.messageId, text: line }); previous = null; }
      return;
    }
    const run = previous !== null && senderKey(previous) === senderKey(message) && at - Date.parse(previous.sentAt) < RUN_MS;
    const next = messages[index + 1];
    const clock = clockText(at);
    const sameMinute = !!next && !next.system && senderKey(next) === senderKey(message) && clockText(next.sentAt) === clock
      && kstDay(Date.parse(next.sentAt)) === messageDay;
    rows.push({ kind: 'message', key: message.messageId, message, first: !run, clock: sameMinute ? null : clock });
    previous = message;
  });
  outgoing.forEach((item, index) => rows.push({ kind: 'outgoing', key: `out-${item.clientRequestId}`, item, first: index === 0 && !previous?.sender?.isMe }));
  return rows;
}

/** The whole message for a screen reader. */
export function messageSpoken(message: ChatMessage): string {
  const who = message.state === 'blocked' ? null : message.sender?.isMe ? '나' : message.sender?.nickname;
  return [who, messageSummary(message), clockText(message.sentAt)].filter(Boolean).join(', ');
}

/** Sizes of a message's photos in a block `width` wide: one keeps its shape within limits, more share a grid. */
export function photoTiles(photos: readonly { width: number; height: number }[], width: number, gap = 3): Array<{ width: number; height: number }> {
  if (photos.length === 1) {
    const [{ width: w, height: h }] = photos;
    const ratio = w > 0 && h > 0 ? h / w : 0.65;
    return [{ width, height: Math.round(width * Math.min(1.35, Math.max(0.5, ratio))) }];
  }
  const half = (width - gap) / 2;
  // Three: the first one takes the whole row.
  return photos.map((_, index) => (photos.length === 3 && index === 0 ? { width, height: Math.round(width * 0.56) } : { width: half, height: half }));
}

export type MediaRow =
  | { kind: 'day'; key: string; label: string }
  | { kind: 'photos'; key: string; photos: Array<{ message: ChatMessage; index: number }> }
  | { kind: 'trade'; key: string; who: string; mine: boolean; trade: ChatTrade };

/** 사진과 공유한 매매, the newest first: under each day its photos in rows of `columns`, a trade on its own. */
export function mediaRows(messages: readonly ChatMessage[], columns: number, now: number): MediaRow[] {
  const rows: MediaRow[] = [];
  const today = kstDay(now);
  let day = '';
  for (const message of messages) {
    if (message.state !== 'shown') continue;
    const messageDay = kstDay(Date.parse(message.sentAt));
    if (messageDay !== day) { day = messageDay; rows.push({ kind: 'day', key: `day-${day}`, label: chatDay(day, today) }); }
    if (message.trade) {
      rows.push({ kind: 'trade', key: message.messageId, who: message.sender?.isMe ? '나' : message.sender?.nickname ?? '', mine: !!message.sender?.isMe, trade: message.trade });
      continue;
    }
    message.photos.forEach((_, index) => {
      const last = rows.at(-1);
      if (last?.kind === 'photos' && last.photos.length < columns) last.photos.push({ message, index });
      else rows.push({ kind: 'photos', key: `${message.messageId}-${index}`, photos: [{ message, index }] });
    });
  }
  return rows;
}
