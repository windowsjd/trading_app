import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it, type TestContext } from 'node:test';

const require = createRequire(import.meta.url);
const { friendLeagueHarness, chatRoom, message, sender, MINE, CARD, LEAGUE, ME, account, accounts, overview, picked, coded, React, act } = require('../../../test/friendLeagueHarness.cjs');

async function screen(t: TestContext, file: string, { answers = {}, params = {}, ...options }: Record<string, any> = {}) {
  const h = friendLeagueHarness({ ...options, answers });
  t.after(h.close);
  const Screen = h.load(`src/screens/friendLeague/${file}.tsx`).default;
  await h.start(() => React.createElement(Screen, { navigation: h.navigator, route: { params: { leagueId: 'league-1', ...params } } }));
  await h.flush();
  return h;
}
const flip = async (h: any, id: string, value: boolean) => { await act(async () => { h.node(id).props.onValueChange(value); }); await h.flush(); };

describe('08 채팅방 설정', () => {
  const NOTIFY = 'PUT /friend-leagues/league-1/notifications';
  it('names the league, shows both switches as the server has them and leads to its members and shares', async (t) => {
    const h = await screen(t, 'LeagueChatMenuScreen', { answers: { 'GET /friend-leagues/league-1': overview({ chat: { ...CARD, notifyMessages: false } }) } });
    assert.equal(h.text('league-menu-summary'), '5명 · 2주 리그, 1월 10일 마감');
    assert.deepEqual([h.node('league-menu-notify-messages').props.value, h.node('league-menu-notify-rank').props.value], [false, true]);
    await h.press('league-menu-members'); await h.press('league-menu-media');
    assert.deepEqual(h.stack.map(([name]: string[]) => name), ['LeagueMembers', 'LeagueMedia']);
    assert.equal(h.has('league-menu-account'), false, 'an account that has traded stays');
  });

  it('a switch changes at once and only itself; a refusal turns it back and says so', async (t) => {
    const h = await screen(t, 'LeagueChatMenuScreen', { answers: { [NOTIFY]: { notifyMessages: false, notifyRank: true } } });
    await flip(h, 'league-menu-notify-messages', false);
    assert.deepEqual([h.node('league-menu-notify-messages').props.value, h.sent('PUT', '/friend-leagues/league-1/notifications')[0].body], [false, { messages: false }]);
    h.answers[NOTIFY] = new Error('Network Error');
    await flip(h, 'league-menu-notify-rank', false);
    assert.deepEqual([h.node('league-menu-notify-rank').props.value, h.node('league-menu-notify-messages').props.value, h.has('league-menu-notify-error')], [true, false, true]);
  });

  it('leaving is asked first, then goes back to the 리그 tab and forgets the room', async (t) => {
    const h = await screen(t, 'LeagueChatMenuScreen', { answers: { 'DELETE /friend-leagues/league-1/membership': { left: true, closed: false } } });
    h.client.setQueryData(['friendLeague', 'user-1', 'chat', 'league-1'], {});
    await h.press('league-menu-leave');
    assert.match(h.text('league-leave'), /지금 성적으로 남아요/u);
    await h.press('league-leave-cancel');
    assert.deepEqual([h.has('league-leave'), h.sent('DELETE', '/friend-leagues/league-1/membership').length], [false, 0]);
    await h.press('league-menu-leave'); await h.press('league-leave-confirm');
    assert.equal(h.sent('DELETE', '/friend-leagues/league-1/membership').length, 1);
    const [[action, route, target]] = h.stack;
    assert.deepEqual([action, route, target.screen, target.params.params.section], ['popToRoot', 'MainTabs', 'CommunityTab', 'friendLeague']);
  });

  it('신고하기 asks who it is about, never about me', async (t) => {
    const people = [{ memberId: 'member-me', nickname: 'mic', isMe: true }, { memberId: 'member-2', nickname: '민수', isMe: false }]
      .map((one) => ({ ...one, profileImageUrl: null, isOwner: false, accountMode: 'general', blockId: null }));
    const h = await screen(t, 'LeagueChatMenuScreen', { answers: { 'GET /friend-leagues/league-1/members': { isOwner: false, members: people, removed: [] } } });
    await h.press('league-menu-report');
    assert.deepEqual(h.ids(/^league-report-whom-member/u), ['league-report-whom-member-2']);
    await h.press('league-report-whom-member-2');
    const [route, { leagueId, target }] = h.stack.at(-1);
    assert.deepEqual([route, leagueId, target.kind, target.member.nickname, h.has('league-report-whom')], ['LeagueReport', 'league-1', 'member', '민수', false]);
  });

  it('the owner is told who takes over; the last member that the league ends', async (t) => {
    const owner = await screen(t, 'LeagueChatMenuScreen', { answers: { 'GET /friend-leagues/league-1': overview({ league: { ...LEAGUE, isOwner: true } }) } });
    await owner.press('league-menu-leave');
    assert.match(owner.text('league-leave'), /가장 먼저 참가한 멤버가 새 방장이 돼요/u);
    const last = await screen(t, 'LeagueChatMenuScreen', { answers: { 'GET /friend-leagues/league-1': overview({ league: { ...LEAGUE, isOwner: true, memberCount: 1 } }) } });
    await last.press('league-menu-leave');
    assert.match(last.text('league-leave'), /나가면 리그가 끝나요/u);
  });

  it('겨룰 계좌 can be changed until the first trade', async (t) => {
    const CHANGE = 'PUT /friend-leagues/league-1/account';
    const h = await screen(t, 'LeagueChatMenuScreen', { answers: {
      'GET /friend-leagues/league-1': overview({ me: { ...ME, canChangeAccount: true } }), 'GET /friend-leagues/accounts': accounts(account('general'), account('beginner')),
      [CHANGE]: coded(409, 'FRIEND_LEAGUE_ACCOUNT_LOCKED'),
    } });
    await h.press('league-menu-account');
    assert.equal(h.disabled('league-account-save'), true, 'the account it has already');
    await h.press('league-account-beginner');
    assert.match(h.text('league-account-save'), /초보모드/u);
    await h.press('league-account-save');
    assert.equal(h.has('league-account-error'), true);
    h.answers[CHANGE] = { tradingAccountId: 'beginner-account' };
    await h.press('league-account-save');
    assert.deepEqual([h.sent('PUT', '/friend-leagues/league-1/account').at(-1).body, h.has('league-account-sheet')], [{ tradingAccountId: 'beginner-account' }, false]);
  });
});

describe('10·11 멤버', () => {
  const MEMBERS = 'GET /friend-leagues/league-1/members';
  const person = (memberId: string, nickname: string, patch = {}) => ({ memberId, nickname, profileImageUrl: null, isMe: false, isOwner: false, accountMode: 'general', blockId: null, ...patch });
  const FOUR = [person('member-me', 'mic', { isMe: true, isOwner: true }), person('member-2', '민수'), person('member-3', '지훈', { accountMode: 'beginner' })];
  const answers = (patch = {}) => ({ [MEMBERS]: { isOwner: true, members: FOUR, removed: [], ...patch } });

  it('lists me first with who owns the league and each account', async (t) => {
    const h = await screen(t, 'LeagueMembersScreen', { answers: answers() });
    assert.match(h.text(), /^멤버 3명/u);
    assert.deepEqual(h.ids(/^league-member-member-/u), ['league-member-member-me', 'league-member-member-2', 'league-member-member-3']);
    assert.match(h.text('league-member-member-me'), /mic나방장일반모드 계좌/u);
    assert.match(h.text('league-member-member-3'), /지훈초보모드 계좌/u);
    assert.equal(h.has('league-member-more-member-me'), false, 'nothing to do with myself here');
    assert.equal(h.has('league-removed-open'), false);
  });

  it('removing says what is lost, happens once and reads the league again', async (t) => {
    const h = await screen(t, 'LeagueMembersScreen', { answers: { ...answers(), 'POST /friend-leagues/league-1/members/member-3/remove': { removed: true } } });
    await h.press('league-member-more-member-3');
    await h.press('league-member-action-remove');
    assert.match(h.text('league-member-confirm'), /지훈님을 내보낼까요\?이번 리그 성적이 삭제되고, 방장이 내보냈다고 모두에게 표시돼요\./u);
    assert.equal(h.sent('POST', '/friend-leagues/league-1/members/member-3/remove').length, 0);
    h.answers[MEMBERS] = { isOwner: true, members: FOUR.slice(0, 2), removed: [{ memberId: 'member-3', nickname: '지훈', profileImageUrl: null, removedOn: '2027-01-05' }] };
    await h.press('league-member-confirm-confirm');
    assert.equal(h.sent('POST', '/friend-leagues/league-1/members/member-3/remove').length, 1);
    assert.deepEqual([h.has('league-member-confirm'), h.has('league-member-member-3'), h.label('league-removed-open')], [false, false, '내보낸 사람 1명']);
    // 다시 받기 only allows an invitation again; the sheet closes with its last row.
    h.answers['POST /friend-leagues/league-1/members/member-3/allow'] = { allowed: true };
    await h.press('league-removed-open');
    assert.match(h.text('league-removed-member-3'), /지훈1월 5일에 내보냄/u);
    h.answers[MEMBERS] = { isOwner: true, members: FOUR.slice(0, 2), removed: [] };
    await h.press('league-removed-allow-member-3');
    assert.equal(h.has('league-removed-sheet'), false);
  });

  it('handing over the league is asked once; a refusal keeps the question open', async (t) => {
    const OWNER = 'POST /friend-leagues/league-1/members/member-2/owner';
    const h = await screen(t, 'LeagueMembersScreen', { answers: { ...answers(), [OWNER]: new Error('Network Error') } });
    await h.press('league-member-more-member-2');
    await h.press('league-member-action-owner');
    assert.match(h.text('league-member-confirm'), /민수님에게 방장을 넘길까요\?/u);
    await h.press('league-member-confirm-confirm');
    assert.equal(h.has('league-member-confirm-error'), true);
    h.answers[OWNER] = { ownerMemberId: 'member-2' };
    await h.press('league-member-confirm-confirm');
    assert.equal(h.has('league-member-confirm'), false);
  });

  it('a member who does not own the league cannot remove anyone, but can report and block', async (t) => {
    const h = await screen(t, 'LeagueMembersScreen', { answers: answers({ isOwner: false, members: [person('member-me', 'mic', { isMe: true }), person('member-2', '민수', { isOwner: true })] }) });
    await h.press('league-member-more-member-2');
    assert.deepEqual(h.ids(/^league-member-action-/u), ['league-member-action-report', 'league-member-action-block']);
    assert.equal(h.has('league-removed-open'), false);
    await h.press('league-member-action-report');
    const [route, { target }] = h.stack.at(-1);
    assert.deepEqual([route, target.kind, target.member.memberId, h.has('league-member-sheet')], ['LeagueReport', 'member', 'member-2', false]);
  });

  it('차단하기 is asked first and shows on the row; 차단 해제 takes it back at once', async (t) => {
    const blocked = FOUR.map((one) => (one.memberId === 'member-3' ? { ...one, blockId: 'b1' } : one));
    const h = await screen(t, 'LeagueMembersScreen', { answers: { ...answers(), 'POST /blocks': new Error('Network Error') } });
    await h.press('league-member-more-member-3'); await h.press('league-member-action-block');
    await h.press('league-block-confirm');
    assert.equal(h.has('league-block-error'), true, 'the question stays');
    h.answers['POST /blocks'] = { block: { blockId: 'b1', kind: 'member', nickname: '지훈', profileImageUrl: null, blockedOn: '2027-01-05' } };
    h.answers[MEMBERS] = { isOwner: true, members: blocked, removed: [] };
    await h.press('league-block-confirm');
    assert.deepEqual([h.has('league-block'), h.sent('POST', '/blocks').at(-1).body], [false, { leagueId: 'league-1', memberId: 'member-3' }]);
    assert.match(h.text('league-member-member-3'), /초보모드 계좌 · 차단함/u);

    await h.press('league-member-more-member-3');
    assert.equal(h.has('league-member-action-block'), false);
    h.answers['DELETE /blocks/b1'] = { blockId: 'b1' };
    h.answers[MEMBERS] = answers()[MEMBERS];
    await h.press('league-member-action-unblock');
    assert.deepEqual([h.sent('DELETE', '/blocks/b1').length, h.has('league-member-sheet')], [1, false]);
    assert.doesNotMatch(h.text('league-member-member-3'), /차단함/u);
  });
});

describe('사진과 공유한 매매', () => {
  it('shows the newest first, opens a photo, and says so when there is none', async (t) => {
    const photo = { url: 'https://cdn.example.com/league-images/a.jpg', width: 1, height: 1 };
    const h = await screen(t, 'LeagueMediaScreen', { answers: { 'GET /friend-leagues/league-1/media': { hasMore: false, messages: [
      message(8, { kind: 'photo', body: null, photos: [photo, { ...photo, url: 'https://cdn.example.com/league-images/b.jpg' }] }),
      message(3, { kind: 'trade', body: null, sender: MINE, trade: { market: 'futures', asset: { market: 'BINANCE', symbol: 'BTCUSDT', name: 'Bitcoin' }, action: '롱 종료', returnRate: '-3.10' } }),
    ] } } });
    assert.deepEqual(h.ids(/^league-media-photo/u), ['league-media-photo-m8-0', 'league-media-photo-m8-1']);
    assert.match(h.text(), /BTCUSDT 롱 종료-3\.1%/u);
    await h.press('league-media-photo-m8-1');
    assert.deepEqual([h.stack[0][0], h.stack[0][1].index, h.stack[0][1].photos.length], ['LeaguePhotos', 1, 2]);
    const empty = await screen(t, 'LeagueMediaScreen', { answers: { 'GET /friend-leagues/league-1/media': { hasMore: false, messages: [] } } });
    assert.equal(empty.has('league-media-empty'), true);
  });
});

describe('사진 크게 보기', () => {
  it('gives every photo the room under the bar and says which one is on screen', async (t) => {
    const photos = ['a', 'b'].map((name) => ({ url: `https://cdn.example.com/league-images/${name}.jpg`, width: 1200, height: 900 }));
    const h = await screen(t, 'LeaguePhotosScreen', { params: { photos, index: 1 } });
    assert.deepEqual([h.text('league-photos'), h.has('league-photos-pages')], ['2 / 2', false]);
    await act(async () => { h.node('league-photos-area').props.onLayout({ nativeEvent: { layout: { height: 700 } } }); });
    const pages = h.node('league-photos-pages').props;
    const { width, height } = h.node('league-photos-0').props.style;
    assert.deepEqual([pages.initialScrollIndex, h.ids(/^league-photos-\d/u).length, height, width > 0], [1, 2, 700, true]);
    await act(async () => { pages.onScroll({ nativeEvent: { contentOffset: { x: width * 0.4 } } }); });
    assert.equal(h.text('league-photos'), '1 / 2');
    await h.press('league-photos-close');
    assert.deepEqual(h.stack, [['back']]);
  });
});

describe('09 사진 보내기', () => {
  it('takes one out, adds up to four, and sends them as one message', async (t) => {
    const room = chatRoom([message(1, { sender: sender('민수') })]);
    const h = await screen(t, 'LeaguePhotoSendScreen', { params: { photos: [picked(1), picked(2)] }, answers: room.answers() });
    assert.equal(h.text('league-photo-submit'), '사진 2장 보내기');
    h.gallery = [[picked(3), picked(4)]];
    await h.press('league-photo-add');
    assert.deepEqual([h.picks, h.ids(/^league-photo-thumb/u).length, h.has('league-photo-add')], [[2], 4, false], 'four is the most');
    assert.equal(h.node('league-photo-preview').props.source.uri, picked(3).uri, 'the first of the new ones is shown');
    await h.press('league-photo-remove');
    assert.equal(h.text('league-photo-submit'), '사진 3장 보내기');
    h.answers['POST /friend-leagues/league-1/messages/photos'] = new Error('not sent in this test');
    await h.press('league-photo-submit');
    assert.deepEqual(h.stack.at(-1), ['popTo', 'LeagueChat', { leagueId: 'league-1' }]);
    const [{ body }] = h.sent('POST', '/friend-leagues/league-1/messages/photos');
    assert.equal(body.getAll('photos').length, 3);
    assert.match(JSON.parse(body.get('payload')).clientRequestId, /^[A-Za-z0-9_-]{8,100}$/u);
  });

  it('✕ sends nothing', async (t) => {
    const h = await screen(t, 'LeaguePhotoSendScreen', { params: { photos: [picked(1)] } });
    await h.press('league-photo-cancel');
    assert.deepEqual([h.stack, h.sent('POST', '/friend-leagues/league-1/messages/photos').length], [[['back']], 0]);
  });
});
