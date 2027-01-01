import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it, type TestContext } from 'node:test';

const require = createRequire(import.meta.url);
const { friendLeagueHarness, chatRoom, message, systemLine, sender, MINE, CARD, LEAGUE, bootstrap, overview, picked, coded, React, act } = require('../../../test/friendLeagueHarness.cjs');

const ROOM = 'GET /friend-leagues/league-1/messages';
const SEND = 'POST /friend-leagues/league-1/messages';
const held = () => { let release: (value?: unknown) => void = () => {}; const gate = new Promise((done) => { release = done; }); return { gate, release }; };

/** 07 over a room the fixture server keeps. */
async function open(t: TestContext, { room = chatRoom([message(1), message(2)]), answers = {}, params = {}, ...options }: Record<string, any> = {}) {
  const h = friendLeagueHarness({ ...options, answers: { ...room.answers(), ...answers } });
  t.after(h.close);
  h.room = room;
  h.params = params;
  const Screen = h.load('src/screens/friendLeague/LeagueChatScreen.tsx').default;
  await h.start(() => React.createElement(Screen, { navigation: h.navigator, route: { params: { leagueId: 'league-1', ...h.params } } }));
  await h.flush();
  h.longPress = async (id: string) => { await act(async () => { h.node(id).props.onLongPress(); }); await h.flush(); };
  h.scrollTo = async (y: number) => { await act(async () => { h.node('league-chat-list').props.onScroll({ nativeEvent: { contentOffset: { y } } }); }); };
  /** The rows from the first line down (the list itself is upside down). */
  h.lines = () => h.ids(/^chat-(message-|outgoing-(sending|failed))/u).reverse();
  h.say = async (text: string) => { await h.type('league-chat-input', text); await h.press('league-chat-send'); };
  return h;
}

describe('07 채팅방', () => {
  it('shows who said what, my own messages, a shared trade, photos and lines about the league', async (t) => {
    const h = await open(t, { room: chatRoom([
      message(1, { sender: sender('서연'), body: '다들 뭐 들고 있어?' }),
      message(2, { kind: 'photo', body: null, photos: [{ url: 'https://cdn.example.com/league-images/a.jpg', width: 1200, height: 780 }] }),
      systemLine(3, 'leader_changed', { subject: '민수', object: 'mic' }),
      message(4, { sender: MINE, body: '아직 5일 남았어' }),
      message(5, { sender: MINE, kind: 'trade', body: null, trade: { market: 'spot', asset: { market: 'KRX', symbol: '005930', name: 'Samsung Electronics' }, action: '매도', returnRate: '2.40' } }),
      message(6, { state: 'deleted', body: null }), message(7, { state: 'blocked', sender: null, body: null }),
    ]) });
    assert.equal(h.text('league-chat').startsWith('주식 처음방5명'), true);
    assert.deepEqual(h.lines(), [1, 2, 4, 5, 6, 7].map((seq) => `chat-message-m${seq}`));
    assert.match(h.text(), /민수가 mic를 제치고 1위가 됐어요/u);
    assert.match(h.text(), /내 매매 공유삼성전자 매도\+2\.4%/u);
    assert.match(h.text('chat-message-m6'), /삭제된 메시지예요\./u);
    assert.equal(h.text('chat-message-m7'), '차단한 멤버의 메시지');
    assert.match(h.label('chat-message-m1'), /^서연, 다들 뭐 들고 있어\?, 12:01/u);
    // The trade says its rate and no amount.
    assert.doesNotMatch(h.text('chat-message-m5'), /원|\$|주(?!식)/u);
    await h.press('league-chat-menu');
    assert.deepEqual(h.stack.at(-1), ['LeagueChatMenu', { leagueId: 'league-1' }]);
  });

  it('what was on screen is read once, and not while the room is behind another screen', async (t) => {
    const h = await open(t);
    const read = () => h.sent('POST', '/friend-leagues/league-1/read').map((request: any) => request.body.seq);
    assert.deepEqual(read(), [2]);
    h.focused = false; await h.update();
    await h.emit('league-1', h.room.frame(h.room.add({ body: '새 이야기' })));
    assert.deepEqual([h.rooms(), read()], [[], [2]], 'a hidden room listens to nothing and reads nothing');
    h.focused = true; await h.update(); await h.flush();
    assert.equal(h.has('chat-message-m3'), true, 'back on screen it catches up');
    assert.deepEqual(h.rooms(), ['league-1']);
  });

  it('a new line about who is here brings the header along, also when the socket’s word was missed', async (t) => {
    t.mock.method(Math, 'random', () => 0);
    const room = chatRoom([systemLine(1, 'joined', { subject: '민수' }), message(2)]);
    const h = await open(t, { room });
    const looked = () => h.sent('GET', '/friend-leagues/league-1').length;
    const first = looked();
    assert.equal(h.text('league-chat').startsWith('주식 처음방5명'), true);
    // Someone joins while the room is behind another screen: nothing is listened to there.
    h.focused = false; await h.update();
    h.answers['GET /friend-leagues/league-1'] = overview({ league: { ...LEAGUE, memberCount: 6 } });
    room.messages.push(systemLine(3, 'joined', { subject: '하나' }));
    assert.equal(looked(), first);
    h.focused = true; await h.update(); await h.flush(); await h.flush();
    assert.equal(h.text('league-chat').startsWith('주식 처음방6명'), true);
    assert.equal(looked(), first + 1);
    // Words do not: only a line about the league does.
    await h.emit('league-1', room.frame(room.add({ body: '어서 와' })));
    await h.flush();
    assert.equal(looked(), first + 1);
  });

  it('my message appears at once, is sent once, and becomes the room’s own', async (t) => {
    const { gate, release } = held();
    const room = chatRoom([message(1)]);
    const h = await open(t, { room, answers: { [SEND]: async (request: any) => { await gate; return room.text(request); } } });
    await h.say('  나도 할래  ');
    assert.equal(h.node('league-chat-input').props.value, '');
    assert.deepEqual(h.lines(), ['chat-message-m1', 'chat-outgoing-sending']);
    assert.match(h.text('chat-outgoing-sending'), /보내는 중나도 할래/u);
    assert.deepEqual(h.scrolls, [{ offset: 0, animated: false }]);
    // The socket is faster than the answer: still one message.
    release(); await h.flush();
    await h.emit('league-1', room.frame(room.messages.at(-1)));
    assert.deepEqual(h.lines(), ['chat-message-m1', 'chat-message-m2']);
    const [{ body }] = h.sent('POST', '/friend-leagues/league-1/messages');
    assert.equal(body.body, '나도 할래');
    assert.match(body.clientRequestId, /^[A-Za-z0-9_-]{8,100}$/u);
  });

  it('a failed message stays, is sent again under the same id, or is thrown away', async (t) => {
    const room = chatRoom([message(1)]);
    const h = await open(t, { room, answers: { [SEND]: new Error('Network Error') } });
    await h.say('첫째'); await h.say('둘째');
    assert.deepEqual(h.lines(), ['chat-message-m1', 'chat-outgoing-failed', 'chat-outgoing-failed']);
    h.answers[SEND] = room.text;
    // The rows are drawn from the last one up: 둘째 goes, 첫째 is sent again.
    await h.press('chat-outgoing-discard');
    await h.press('chat-outgoing-retry');
    assert.deepEqual([h.lines(), room.messages.at(-1).body], [['chat-message-m1', 'chat-message-m2'], '첫째']);
    const sent = h.sent('POST', '/friend-leagues/league-1/messages').map((request: any) => request.body);
    assert.deepEqual(sent.map((body: any) => body.body), ['첫째', '둘째', '첫째']);
    assert.equal(sent[0].clientRequestId === sent[2].clientRequestId, true);
    assert.equal(sent[0].clientRequestId === sent[1].clientRequestId, false);
  });

  it('an answer that got lost leaves one message in the room, not two', async (t) => {
    const room = chatRoom([message(1)]);
    let lost = true;
    const h = await open(t, { room, answers: { [SEND]: (request: any) => { const answer = room.text(request); if (lost) { lost = false; return new Error('Network Error'); } return answer; } } });
    await h.say('도착했을까');
    assert.equal(h.has('chat-outgoing-failed'), true);
    // The room brings it over the socket: the failed copy goes.
    await h.emit('league-1', room.frame(room.messages.at(-1)));
    assert.deepEqual(h.lines(), ['chat-message-m1', 'chat-message-m2']);
    assert.equal(room.messages.length, 2);
  });

  it('messages sent quickly arrive in their order', async (t) => {
    const { gate, release } = held();
    const room = chatRoom([message(1)]);
    let first = true;
    const h = await open(t, { room, answers: { [SEND]: async (request: any) => { if (first) { first = false; await gate; } return room.text(request); } } });
    await h.say('하나'); await h.say('둘');
    assert.equal(h.sent('POST', '/friend-leagues/league-1/messages').length, 1, 'the second waits for the first');
    release(); await h.flush();
    assert.deepEqual(room.messages.slice(1).map((one: any) => one.body), ['하나', '둘']);
  });

  it('the first message asks to agree to the community’s rules, then goes out', async (t) => {
    const room = chatRoom([message(1)]);
    const h = await open(t, { room, answers: { 'GET /community/bootstrap': bootstrap({ rulesAccepted: false }) } });
    await h.say('안녕하세요');
    assert.equal(h.sent('POST', '/friend-leagues/league-1/messages').length, 0);
    assert.equal(h.node('league-chat-input').props.value, '안녕하세요', 'nothing is lost while the rules are open');
    const agree = h.ids(/rules/u);
    assert.equal(agree.length > 0, true);
    h.answers['POST /community/rules/consent'] = { rulesVersion: 'v1', acceptedAt: '2027-01-05T00:00:00.000Z' };
    h.answers['GET /community/bootstrap'] = bootstrap();
    await h.press('community-rules-accept'); await h.flush();
    assert.deepEqual([room.messages.at(-1).body, h.node('league-chat-input').props.value], ['안녕하세요', '']);
  });

  it('a restricted member reads but does not write', async (t) => {
    const h = await open(t, { answers: { 'GET /community/bootstrap': bootstrap({ activeSanction: { reason: 'ABUSE', until: null } }) } });
    assert.deepEqual([h.has('league-chat-restricted'), h.has('league-chat-input'), h.has('league-chat-photo'), h.has('chat-message-m1')], [true, false, false, true]);
  });

  it('a link is refused before it is sent; more than 500 characters are too', async (t) => {
    const h = await open(t);
    await h.say('https://open.kakao.com/o/abcdef 들어와');
    assert.match(h.text('league-chat-notice'), /링크/u);
    await h.type('league-chat-input', '가'.repeat(501));
    assert.match(h.text('league-chat-notice'), /500자/u);
    await h.press('league-chat-send');
    assert.equal(h.sent('POST', '/friend-leagues/league-1/messages').length, 0);
    await h.type('league-chat-input', '가'.repeat(500));
    assert.equal(h.has('league-chat-notice'), false);
  });

  it('what a server that refuses says stays with the message', async (t) => {
    const h = await open(t, { answers: { [SEND]: coded(400, 'COMMUNITY_LINK_NOT_ALLOWED') } });
    await h.say('주소는 example 점 com');
    assert.equal(h.has('chat-outgoing-failed'), true);
    assert.equal(h.has('chat-outgoing-discard'), true);
  });
});

describe('07: keeping up', () => {
  it('a new message from the socket appears; a gap is read over HTTP', async (t) => {
    const h = await open(t);
    await h.emit('league-1', { type: 'subscribed', lastSeq: 2 });
    await h.emit('league-1', h.room.frame(h.room.add({ body: '바로 온 말' })));
    assert.match(h.text('chat-message-m3'), /바로 온 말/u);
    assert.equal(h.sent('GET', '/friend-leagues/league-1/messages').length, 1, 'nothing more was asked');
    h.room.add({ body: '놓친 말' });
    await h.emit('league-1', h.room.frame(h.room.add({ body: '그다음 말' })));
    assert.deepEqual(h.lines(), [1, 2, 3, 4, 5].map((seq) => `chat-message-m${seq}`));
    assert.equal(h.sent('GET', '/friend-leagues/league-1/messages').at(-1).params.after, '3');
  });

  it('subscribing late catches up on what came before; a sync reads the room again', async (t) => {
    const h = await open(t);
    h.room.add({ body: '사이에 온 말' });
    await h.emit('league-1', { type: 'subscribed', lastSeq: 3 });
    assert.equal(h.has('chat-message-m3'), true);
    h.room.messages[0] = { ...h.room.messages[0], state: 'deleted', body: null };
    await h.emit('league-1', { type: 'friend_league_sync' });
    assert.match(h.text('chat-message-m1'), /삭제된 메시지예요/u);
  });

  it('a message deleted by someone turns into its line; losing the membership closes the room', async (t) => {
    const h = await open(t);
    await h.emit('league-1', { type: 'friend_league_message_deleted', messageId: 'm1' });
    assert.match(h.text('chat-message-m1'), /삭제된 메시지예요/u);
    await h.emit('league-1', { type: 'unsubscribed', reason: 'not_member' });
    assert.deepEqual([h.has('league-chat-list'), h.has('league-chat-input'), h.has('league-chat-menu')], [false, false, false]);
    assert.match(h.text(), /이 리그의 채팅을 볼 수 없어요/u);
  });

  it('someone who is not a member sees no message at all', async (t) => {
    const h = await open(t, { answers: { [ROOM]: coded(404, 'FRIEND_LEAGUE_NOT_FOUND'), 'GET /friend-leagues/league-1': coded(404, 'FRIEND_LEAGUE_NOT_FOUND') } });
    assert.match(h.text(), /이 리그의 채팅을 볼 수 없어요/u);
    assert.equal(h.ids(/^chat-message/u).length, 0);
  });

  it('reading above, a new message waits behind 새 메시지; my own always leads down', async (t) => {
    const h = await open(t);
    await h.scrollTo(400);
    await h.emit('league-1', h.room.frame(h.room.add({ body: '아래에 온 말' })));
    assert.deepEqual([h.has('league-chat-new'), h.scrolls.length], [true, 0]);
    await h.press('league-chat-new');
    assert.deepEqual([h.has('league-chat-new'), h.scrolls.at(-1)], [false, { offset: 0, animated: true }]);
    await h.scrollTo(400);
    await h.say('내 말');
    assert.deepEqual([h.has('league-chat-new'), h.scrolls.length], [false, 2]);
    // At the bottom nothing has to be announced.
    await h.scrollTo(0);
    await h.emit('league-1', h.room.frame(h.room.add({ body: '또 온 말' })));
    assert.equal(h.has('league-chat-new'), false);
  });

  it('older messages come a page at a time; a failed page can be asked for again', async (t) => {
    const room = chatRoom(Array.from({ length: 45 }, (_, index) => message(index + 1)));
    const h = await open(t, { room });
    assert.deepEqual([h.lines().length, h.lines()[0]], [30, 'chat-message-m16']);
    h.answers[ROOM] = new Error('Network Error');
    await act(async () => { h.node('league-chat-list').props.onEndReached(); }); await h.flush();
    assert.equal(h.has('league-chat-older-retry'), true);
    h.answers[ROOM] = room.answers()[ROOM];
    await h.press('league-chat-older-retry');
    assert.deepEqual([h.lines().length, h.lines()[0], h.has('league-chat-older-retry')], [45, 'chat-message-m1', false]);
    assert.equal(h.sent('GET', '/friend-leagues/league-1/messages').at(-1).params.before, '16');
    const asked = h.sent('GET', '/friend-leagues/league-1/messages').length;
    await act(async () => { h.node('league-chat-list').props.onEndReached(); }); await h.flush();
    assert.equal(h.sent('GET', '/friend-leagues/league-1/messages').length, asked, 'the first message was reached');
  });
});

describe('07: one message', () => {
  it('a long press copies anyone’s words and deletes only my own, after asking', async (t) => {
    const room = chatRoom([message(1, { body: '남의 말' }), message(2, { sender: MINE, body: '내 말' })]);
    const h = await open(t, { room, answers: { 'DELETE /friend-leagues/league-1/messages/m2': { messageId: 'm2' } } });
    await h.longPress('chat-message-m1');
    assert.deepEqual([h.has('league-message-copy'), h.has('league-message-delete')], [true, false]);
    await h.press('league-message-copy');
    assert.deepEqual([h.copied, h.has('league-message-sheet')], [['남의 말'], false]);
    await h.longPress('chat-message-m2');
    await h.press('league-message-delete');
    assert.equal(h.sent('DELETE', '/friend-leagues/league-1/messages/m2').length, 0, 'asked first');
    await h.press('league-message-delete-confirm');
    assert.equal(h.sent('DELETE', '/friend-leagues/league-1/messages/m2').length, 1);
    assert.match(h.text('chat-message-m2'), /삭제된 메시지예요/u);
    assert.equal(h.has('league-message-delete-cancel'), false);
  });

  it('a deletion that failed keeps the message and says so', async (t) => {
    const h = await open(t, { room: chatRoom([message(1, { sender: MINE, body: '내 말' })]), answers: { 'DELETE /friend-leagues/league-1/messages/m1': new Error('Network Error') } });
    await h.longPress('chat-message-m1');
    await h.press('league-message-delete'); await h.press('league-message-delete-confirm');
    assert.equal(h.has('league-message-delete-error'), true);
    assert.match(h.text('chat-message-m1'), /내 말/u);
  });

  it('someone else’s message can be reported, with what it said', async (t) => {
    const h = await open(t);
    await h.longPress('chat-message-m1');
    assert.deepEqual(h.ids(/^league-message-(?!sheet)/u), ['league-message-copy', 'league-message-report', 'league-message-block']);
    await h.press('league-message-report');
    const [screen, { leagueId, target }] = h.stack.at(-1);
    assert.deepEqual([screen, leagueId, target.kind, target.message.messageId, h.has('league-message-sheet')], ['LeagueReport', 'league-1', 'message', 'm1', false]);
  });

  it('차단하기 asks first, then the room is read again with their words hidden', async (t) => {
    const room = chatRoom([message(1, { body: '남의 말' }), message(2, { sender: MINE, body: '내 말' })]);
    const h = await open(t, { room });
    await h.longPress('chat-message-m1');
    await h.press('league-message-block');
    assert.match(h.text('league-block'), /민수님을 차단할까요\?/u);
    assert.match(h.text('league-block'), /상대에게는 알리지 않아요/u);
    assert.equal(h.sent('POST', '/blocks').length, 0);
    h.answers['POST /blocks'] = () => {
      Object.assign(room.messages[0], { state: 'blocked', sender: null, body: null });
      return { block: { blockId: 'b1', kind: 'member', nickname: '민수', profileImageUrl: null, blockedOn: '2027-01-05' } };
    };
    await h.press('league-block-confirm');
    assert.deepEqual(h.sent('POST', '/blocks').map((request: any) => request.body), [{ leagueId: 'league-1', memberId: 'member-민수' }]);
    assert.deepEqual([h.text('chat-message-m1'), h.has('league-block')], ['차단한 멤버의 메시지', false]);
    assert.match(h.text('chat-message-m2'), /내 말/u);
  });

  it('a photo or trade whose sender’s account is gone has no menu; their words can be copied', async (t) => {
    const gone = sender('탈퇴한 회원', { memberId: null });
    const h = await open(t, { room: chatRoom([
      message(1, { kind: 'trade', body: null, sender: gone, trade: { market: 'spot', asset: { market: 'KRX', symbol: '005930', name: 'Samsung Electronics' }, action: '매도', returnRate: '2.40' } }), message(2, { sender: gone, body: '남은 말' })]) });
    assert.equal(h.node('chat-message-m1').props.onLongPress === undefined, true);
    assert.doesNotMatch(h.label('chat-message-m1'), /길게 눌러/u);
    await h.longPress('chat-message-m2');
    assert.deepEqual(h.ids(/^league-message-(?!sheet)/u), ['league-message-copy']);
  });

  it('+ opens the gallery for at most four photos and shows them before sending', async (t) => {
    const h = await open(t);
    h.gallery = [[], [picked(1), picked(2)]];
    await h.press('league-chat-photo');
    assert.deepEqual([h.picks, h.stack.length], [[4], 0], 'closing the gallery opens nothing');
    await h.press('league-chat-photo');
    const [screen, { leagueId, photos }] = h.stack.at(-1);
    assert.deepEqual([screen, leagueId, photos.length], ['LeaguePhotoSend', 'league-1', 2]);
    assert.equal(h.sent('POST', '/friend-leagues/league-1/messages/photos').length, 0);
  });

  it('words from another screen wait in the input', async (t) => {
    const h = await open(t, { params: { draft: '민수 우승 축하해!' } });
    assert.equal(h.node('league-chat-input').props.value, '민수 우승 축하해!');
    assert.equal(h.sent('POST', '/friend-leagues/league-1/messages').length, 0);
  });

  it('brought to a room that is already open they fill an empty input, and never replace what is being written', async (t) => {
    const h = await open(t);
    const words = () => h.node('league-chat-input').props.value;
    h.params = { draft: '민수 우승 축하해!' }; await h.update();
    assert.equal(words(), '민수 우승 축하해!');
    await h.type('league-chat-input', ''); await h.update();
    assert.equal(words(), '', 'cleared words do not come back');
    await h.type('league-chat-input', '쓰던 말');
    h.params = { draft: '지훈 우승 축하해!' }; await h.update();
    assert.equal(words(), '쓰던 말');
  });
});

describe('01·02: the chat card', () => {
  const chat = { ...CARD, messages: [message(1, { sender: MINE, kind: 'trade', body: null, trade: { market: 'spot', asset: { market: 'KRX', symbol: '005930', name: 'Samsung Electronics' }, action: '매도', returnRate: '2.40' } }), message(2, { sender: sender('도현'), body: '뭐부터 해야 돼?' })], unread: 1, lastSeq: 2 };
  async function card(t: TestContext, { room = chatRoom([message(1), message(2)]), answers = {}, chat: patch = {}, ...options }: Record<string, any> = {}) {
    const h = friendLeagueHarness({ ...options, answers: { ...room.answers(), 'GET /friend-leagues/league-1': overview({ chat: { ...chat, ...patch } }), ...answers } });
    t.after(h.close);
    h.room = room; h.selections = [];
    const View = h.load('src/screens/friendLeague/FriendLeagueView.tsx').default;
    await h.start(() => React.createElement(View, { leagueId: h.selected, onSelect: (id: string) => { h.selections.push(id); h.selected = id; } }));
    await h.flush();
    return h;
  }

  it('says how many are unread and the last two messages, and opens the room', async (t) => {
    const h = await card(t);
    assert.equal(h.text('league-chat-unread'), '1');
    assert.match(h.text('league-chat-last-m1'), /^나\s+삼성전자 매도 \+2\.4% 공유12:01$/u);
    assert.match(h.text('league-chat-last-m2'), /^도현\s+뭐부터 해야 돼\?/u);
    assert.match(h.label('league-chat-open'), /읽지 않은 메시지 1개/u);
    assert.equal(h.has('league-chat-muted'), false);
    await h.press('league-chat-open');
    assert.deepEqual(h.navigation.at(-1), ['FriendLeague', { screen: 'LeagueChat', params: { leagueId: 'league-1' } }]);
  });

  it('more than 99 is 99+, silence is named, and an empty room invites', async (t) => {
    const h = await card(t, { chat: { messages: [], unread: 100, notifyMessages: false } });
    assert.deepEqual([h.text('league-chat-unread'), h.has('league-chat-muted'), h.has('league-chat-empty')], ['99+', true, true]);
  });

  it('new messages count up while the league is on screen, my own do not', async (t) => {
    const h = await card(t);
    assert.deepEqual(h.rooms(), ['league-1']);
    await h.emit('league-1', h.room.frame(h.room.add({ sender: sender('서연'), body: '왔어' })));
    assert.deepEqual([h.text('league-chat-unread'), h.has('league-chat-last-m3'), h.has('league-chat-last-m1')], ['2', true, false]);
    await h.emit('league-1', h.room.frame(h.room.add({ sender: MINE, body: '응' })));
    assert.equal(h.text('league-chat-unread'), '2');
    h.focused = false; await h.update();
    assert.deepEqual(h.rooms(), []);
  });

  it('sends from the card itself, under the same rules, and keeps the league chosen while writing', async (t) => {
    const h = await card(t);
    assert.equal(h.sent('GET', '/community/bootstrap').length, 0, 'the rules are read once someone writes');
    await act(async () => { h.node('league-chat-input').props.onFocus(); }); await h.flush();
    assert.deepEqual(h.selections, ['league-1']);
    await h.type('league-chat-input', '여기서 바로');
    await h.press('league-chat-send');
    assert.deepEqual([h.room.messages.at(-1).body, h.node('league-chat-input').props.value], ['여기서 바로', '']);
    assert.match(h.text('league-chat-last-m3'), /^나\s+여기서 바로/u);
    h.answers[SEND] = new Error('Network Error');
    await h.type('league-chat-input', '안 가는 말'); await h.press('league-chat-send');
    assert.match(h.text('league-chat-failed'), /1개를 보내지 못했어요/u);
    await h.press('league-chat-failed');
    assert.equal(h.navigation.at(-1)[1].screen, 'LeagueChat');
  });

  it('a league that rests still has its chat', async (t) => {
    const h = await card(t, { answers: { 'GET /friend-leagues/league-1': overview({ league: { ...LEAGUE, status: 'paused' }, round: null, graph: null, headline: null, standings: [], chat }) } });
    assert.deepEqual([h.has('league-paused'), h.has('league-chat-open'), h.has('league-chat-input')], [true, true, true]);
  });
});
