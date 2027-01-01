import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import {
  cardOf, chatDay, chatLength, chatRows, clockText, mediaRows, messageSummary, photoTiles, stillOutgoing, systemText, toChannelEvent, toChatMessage, toChatPage,
  withCardMessages, withDeleted, withMessages, withNewer, withOlder, type ChatLog, type ChatMessage, type Outgoing,
} from './chat.ts';

const require = createRequire(import.meta.url);
const { message, systemLine, sender, MINE, CHAT_START } = require('../../../test/friendLeagueHarness.cjs') as {
  message: (seq: number, patch?: Record<string, unknown>) => ChatMessage; systemLine: (seq: number, event: string, patch?: Record<string, unknown>) => ChatMessage;
  sender: (nickname: string) => ChatMessage['sender']; MINE: ChatMessage['sender']; CHAT_START: number;
};
const NOW = CHAT_START + 3_600_000;
const log = (seqs: number[], patch: Partial<ChatLog> = {}): ChatLog => ({ messages: seqs.map((seq) => message(seq)), hasMore: false, lastSeq: seqs.at(-1) ?? 0, lastReadSeq: 0, ...patch });
const seqs = (value: ChatLog) => value.messages.map((one) => one.seq);

describe('the room’s log: every message once, and nothing missing is missed', () => {
  it('a message known already is not added again, whichever way it came', () => {
    const one = log([1, 2]);
    assert.equal(withMessages(one, [message(2)]) === one, true);
    assert.deepEqual(seqs(withMessages(one, [message(3), message(2)])), [1, 2, 3]);
    assert.equal(withMessages(one, [message(3)]).lastSeq, 3);
  });

  it('after a gap the log says how far it is complete, until the gap is filled', () => {
    const gap = withMessages(log([1, 2]), [message(5)], { after: 4, upTo: 5 });
    assert.deepEqual([seqs(gap), gap.lastSeq], [[1, 2, 5], 2]);
    const filled = withNewer(gap, { messages: [message(3), message(4), message(5)], hasMore: false, lastSeq: 5, lastReadSeq: 0 });
    assert.deepEqual([seqs(filled), filled.lastSeq], [[1, 2, 3, 4, 5], 5]);
  });

  it('numbers without a message (one the reader may not see) still count as covered', () => {
    const next = withMessages(log([1, 2]), [], { after: 2, upTo: 4 });
    assert.deepEqual([seqs(next), next.lastSeq], [[1, 2], 4]);
    // A half-read page covers only what it brought.
    const half = withNewer(log([1]), { messages: [message(3)], hasMore: true, lastSeq: 90, lastReadSeq: 0 });
    assert.equal(half.lastSeq, 3);
  });

  it('older pages go in front; a deleted message keeps its place and nothing else', () => {
    const older = withOlder(log([4, 5], { hasMore: true }), { messages: [message(2), message(3), message(4)], hasMore: false, lastSeq: 5, lastReadSeq: 0 });
    assert.deepEqual([seqs(older), older.hasMore], [[2, 3, 4, 5], false]);
    const deleted = withDeleted(older, 'm3').messages[1];
    assert.deepEqual([deleted.state, deleted.body, messageSummary(deleted)], ['deleted', null, '삭제된 메시지예요.']);
    assert.equal(withDeleted(older, 'unknown') === older, true);
  });

  it('my unsent message goes once the room has it', () => {
    const waiting = [{ clientRequestId: 'request-1' }, { clientRequestId: 'request-2' }] as Outgoing[];
    const arrived = withMessages(log([1]), [message(2, { sender: MINE, clientRequestId: 'request-1' })]);
    assert.deepEqual(stillOutgoing(waiting, arrived).map((item) => item.clientRequestId), ['request-2']);
    assert.equal(stillOutgoing(waiting, log([1])) === waiting, true);
  });
});

describe('the chat card', () => {
  const card = { messages: [message(1)], unread: 1, lastSeq: 1, notifyMessages: true, notifyRank: true };
  it('counts others’ messages, keeps the last two and skips lines about the league', () => {
    const next = withCardMessages(card, { after: 1, upTo: 4, messages: [message(2), systemLine(3, 'joined', { subject: '수아' }), message(4, { sender: MINE })] });
    assert.deepEqual([next?.unread, next?.lastSeq, next?.messages.map((one) => one.seq)], [2, 4, [2, 4]]);
    assert.equal(withCardMessages(card, { after: 5, upTo: 6, messages: [message(6)] }), null, 'a gap: the league is read again');
  });
  it('is read once the room was open', () => {
    const next = cardOf(card, log([1, 2, 3]));
    assert.deepEqual([next.unread, next.lastSeq, next.messages.map((one) => one.seq)], [0, 3, [2, 3]]);
  });
});

describe('the lines of the room', () => {
  it('opens a run with the name, closes a minute with the clock, and begins each day', () => {
    const rows = chatRows({ ...log([]), messages: [
      message(1), message(2, { sentAt: new Date(CHAT_START + 60_000 + 20_000).toISOString() }), message(3, { sender: sender('지훈') }),
      systemLine(4, 'leader_changed', { subject: '민수', object: 'mic' }), message(5, { sender: sender('지훈'), sentAt: '2027-01-06T01:00:00.000Z' }),
    ] }, [], NOW);
    assert.deepEqual(rows.map((row) => row.kind), ['day', 'message', 'message', 'message', 'system', 'day', 'message']);
    const lines = rows.flatMap((row) => (row.kind === 'message' ? [[row.first, row.clock]] : []));
    assert.deepEqual(lines, [[true, null], [false, '12:01'], [true, '12:03'], [true, '10:00']]);
    assert.deepEqual(rows.flatMap((row) => (row.kind === 'system' ? [row.text] : [])), ['민수가 mic를 제치고 1위가 됐어요']);
    assert.deepEqual(rows.flatMap((row) => (row.kind === 'day' ? [row.label] : [])), ['1월 5일 화요일', '1월 6일 수요일']);
  });

  it('a pause of five minutes shows the name again; my unsent messages come last', () => {
    const rows = chatRows(log([1, 7]), [{ clientRequestId: 'request-1', body: '안녕', photos: [], at: NOW, state: 'sending', error: null }], NOW);
    assert.deepEqual(rows.slice(1).map((row) => (row.kind === 'message' ? row.first : row.kind)), [true, true, 'outgoing']);
  });

  it('says what happened in the league; an unknown event draws nothing', () => {
    const line = (event: string, patch = {}) => systemText({ event: event as 'joined', subject: null, object: null, endDate: null, ...patch });
    assert.deepEqual([
      line('joined', { subject: '수아' }), line('left', { subject: '수아' }), line('removed', { subject: '수아' }), line('owner_changed', { subject: '민수' }),
      line('leader_changed', { subject: '서연', object: '지훈' }), line('leader_changed', { subject: '민수' }), line('round_started', { endDate: '2027-01-24' }), line('round_ended'),
    ], ['수아님이 참가했어요.', '수아님이 나갔어요.', '방장이 수아님을 내보냈어요.', '민수님이 새 방장이 됐어요.', '서연이 지훈을 제치고 1위가 됐어요', '민수가 1위가 됐어요',
      '새 리그가 시작됐어요. 1월 24일까지 겨뤄요.', '이번 리그가 끝났어요.']);
    const unknown = toChatMessage({ ...message(1), kind: 'system', sender: null, body: null, system: { event: 'something_new', subject: null, object: null, endDate: null } });
    assert.equal(chatRows({ ...log([]), messages: [unknown] }, [], NOW).filter((row) => row.kind !== 'day').length, 0);
  });

  it('times are Korean time; another year is named', () => {
    assert.equal(clockText('2027-01-05T15:30:00.000Z'), '00:30');
    assert.deepEqual([chatDay('2027-01-06', '2027-01-06'), chatDay('2026-12-31', '2027-01-06')], ['1월 6일 수요일', '2026년 12월 31일 목요일']);
    assert.equal(chatLength('  👨‍👩‍👧 안녕  '), 8, 'as the server counts: code points, trimmed');
  });

  it('photos keep their shape within limits, more of them share a grid', () => {
    assert.deepEqual(photoTiles([{ width: 1200, height: 780 }], 200), [{ width: 200, height: 130 }]);
    assert.equal(photoTiles([{ width: 100, height: 1000 }], 200)[0].height, 270);
    assert.deepEqual(photoTiles([1, 2, 3].map(() => ({ width: 1, height: 1 })), 203).map((tile) => tile.width), [203, 100, 100]);
  });

  it('사진과 공유한 매매: photos of a day in rows of three, a trade on its own', () => {
    const photo = { url: 'https://cdn.example.com/a.jpg', width: 1, height: 1 };
    const rows = mediaRows([
      message(9, { kind: 'photo', body: null, photos: [photo, photo] }), message(8, { kind: 'photo', body: null, photos: [photo, photo] }),
      message(7, { kind: 'trade', body: null, trade: { market: 'spot', asset: { market: 'KRX', symbol: '005930', name: 'Samsung Electronics' }, action: '매도', returnRate: '2.40' }, sender: MINE }), message(6, { state: 'deleted' }),
    ], 3, NOW);
    assert.deepEqual(rows.map((row) => (row.kind === 'photos' ? row.photos.length : row.kind)), ['day', 3, 1, 'trade']);
    assert.equal(messageSummary(message(7, { kind: 'trade', body: null, trade: { market: 'spot', asset: { market: 'KRX', symbol: '005930', name: 'Samsung Electronics' }, action: '매도', returnRate: '2.40' } })), '삼성전자 매도 +2.4% 공유');
  });
});

describe('what the server says', () => {
  it('reads the frames of the channel; one that cannot be read asks for the HTTP answer', () => {
    assert.deepEqual(toChannelEvent({ type: 'subscribed', lastSeq: 12 }), { kind: 'subscribed', lastSeq: 12 });
    const frame = toChannelEvent({ type: 'friend_league_messages', after: 2, upTo: 3, messages: [message(3)] });
    assert.deepEqual([frame?.kind, frame?.kind === 'messages' && frame.messages[0].seq], ['messages', 3]);
    assert.deepEqual(toChannelEvent({ type: 'friend_league_messages', after: 2, upTo: 3, messages: [{ seq: 'x' }] }), { kind: 'sync' });
    assert.deepEqual([toChannelEvent({ type: 'unsubscribed', reason: 'not_member' })?.kind, toChannelEvent({ type: 'subscription_error', code: 'FRIEND_LEAGUE_NOT_FOUND' })?.kind], ['gone', 'gone']);
    assert.deepEqual([toChannelEvent({ type: 'unsubscribed' }), toChannelEvent({ type: 'pong' })], [null, null]);
  });
  it('a page or a message without the contract’s fields is refused, never guessed', () => {
    assert.throws(() => toChatPage({ messages: [message(1)], hasMore: false, lastSeq: 1 }));
    assert.throws(() => toChatMessage({ ...message(1), state: 'hidden' }));
    assert.throws(() => toChatMessage({ ...message(1), trade: { market: 'spot', asset: { market: 'KRX', symbol: '005930', name: 'Samsung Electronics' }, action: '매도', returnRate: '12,000원' } }));
  });
});
