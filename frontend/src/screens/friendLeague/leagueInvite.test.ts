import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it, type TestContext } from 'node:test';

const require = createRequire(import.meta.url);
const { friendLeagueHarness, overview, item, list, friend, coded, INVITE_LINK, LEAGUE, React, act } = require('../../../test/friendLeagueHarness.cjs');

const LINK = 'POST /friend-leagues/league-1/invite-link';
const FRIENDS = 'GET /friend-leagues/league-1/friends';
const INVITE = 'POST /friend-leagues/league-1/invites';

/** 리그 › 친구 리그 with the route's own params, as LeagueScreen and CommunityScreen keep them. */
async function view(t: TestContext, options: Record<string, any> = {}, route: { leagueId?: string; invite?: boolean } = {}) {
  const h = friendLeagueHarness({ ...options, answers: { [LINK]: INVITE_LINK, [FRIENDS]: { friends: [] }, ...options.answers } });
  t.after(h.close);
  h.route = route;
  const View = h.load('src/screens/friendLeague/FriendLeagueView.tsx').default;
  await h.start(() => React.createElement(View, { ...h.route, onSelect: (leagueId: string, invite?: boolean) => { h.route = { leagueId, invite }; } }));
  await h.flush();
  h.openInvite = async () => { await h.press('league-invite'); await h.update(); await h.flush(); };
  return h;
}

describe('06 친구 초대', () => {
  it('opens from the league’s title row with my link’s words, the code and how long they run', async (t) => {
    const h = await view(t);
    assert.equal(h.has('league-invite-sheet'), false);
    assert.equal(h.sent('POST', '/friend-leagues/league-1/invite-link').length, 0, 'no link is made before it is asked for');
    await h.openInvite();
    assert.deepEqual(h.route, { leagueId: 'league-1', invite: true });
    assert.match(h.text('league-invite-sheet'), /친구 초대주식 처음방 · 5명 참가 중, 최대 50명/u);
    assert.equal(h.text('league-invite-text'), "mic님이 '주식 처음방'에 초대했어요. 2주 동안 수익률로 겨뤄봐요!(초대 링크)앱이 없다면 설치한 뒤 이 링크를 다시 눌러주세요.");
    assert.equal(h.text('league-invite-code'), 'K7M2PQ');
    assert.equal(h.label('league-invite-code'), 'K 7 M 2 P Q', 'read out letter by letter');
    assert.equal(h.text('league-invite-life'), '링크와 코드는 24시간 동안 쓸 수 있어요.');
    await h.press('league-invite-sheet-close'); await h.update();
    assert.deepEqual(h.route, { leagueId: 'league-1', invite: undefined });
    assert.equal(h.has('league-invite-sheet'), false);
  });

  it('sends the words with the real address to whichever app is chosen; closing that sheet is no error', async (t) => {
    const h = await view(t, {}, { leagueId: 'league-1', invite: true });
    await h.press('league-invite-send'); await h.flush();
    assert.deepEqual(h.shared, [['친구 초대',
      `mic님이 '주식 처음방'에 초대했어요. 2주 동안 수익률로 겨뤄봐요!\n${INVITE_LINK.url}\n앱이 없다면 설치한 뒤 이 링크를 다시 눌러주세요.`]]);
    assert.equal(h.has('league-invite-unshared'), false);
    h.shareFails = true;
    await h.press('league-invite-send'); await h.flush();
    assert.match(h.text('league-invite-unshared'), /아래 코드를 알려주세요/u);
    h.shareFails = false;
    await h.press('league-invite-send'); await h.flush();
    assert.equal(h.has('league-invite-unshared'), false);
  });

  it('the code is copied by itself, and the button says so for a moment', async (t) => {
    const h = await view(t, {}, { leagueId: 'league-1', invite: true });
    await h.press('league-invite-copy');
    assert.deepEqual(h.copied, ['K7M2PQ']);
    assert.equal(h.text('league-invite-copy'), '복사했어요');
  });

  it('a pair used again says how much of its 24 hours is left', async (t) => {
    const words = async (expiresInSeconds: number) => {
      const h = await view(t, { answers: { [LINK]: { ...INVITE_LINK, expiresInSeconds } } }, { leagueId: 'league-1', invite: true });
      return h.text('league-invite-life');
    };
    assert.equal(await words(20 * 3600 + 59 * 60), '링크와 코드는 20시간 뒤에 끝나요.');
    assert.equal(await words(3600), '링크와 코드는 1시간 뒤에 끝나요.');
    assert.equal(await words(59), '링크와 코드는 1분 뒤에 끝나요.');
  });

  it('app friends are asked one by one; each row says what became of it', async (t) => {
    const states: Record<string, string> = { 'user-서연': 'invited', 'user-민재': 'member' };
    const h = await view(t, { answers: {
      [FRIENDS]: { friends: [friend('서연'), friend('민재'), friend('도윤', 'invited'), friend('태오', 'removed')] },
      [INVITE]: ({ body }: { body: { userId: string } }) => ({ userId: body.userId, state: states[body.userId] }),
    } }, { leagueId: 'league-1', invite: true });
    const button = (name: string) => [h.text(`league-friend-invite-user-${name}`), h.disabled(`league-friend-invite-user-${name}`)];
    assert.deepEqual(['서연', '민재', '도윤', '태오'].map(button), [['초대', false], ['초대', false], ['초대함', true], ['내보낸 멤버', true]]);
    await h.press('league-friend-invite-user-서연'); await h.flush();
    // They joined with the link meanwhile: nothing is left to accept.
    await h.press('league-friend-invite-user-민재'); await h.flush();
    assert.deepEqual(h.sent('POST', '/friend-leagues/league-1/invites').map((request: any) => request.body), [{ userId: 'user-서연' }, { userId: 'user-민재' }]);
    assert.deepEqual(['서연', '민재'].map(button), [['초대함', true], ['참가 중', true]]);
    assert.equal(h.label('league-friend-invite-user-도윤'), '도윤 초대함');
  });

  it('a refusal stays with its friend and can be tried again', async (t) => {
    let refuse = true;
    const h = await view(t, { answers: {
      [FRIENDS]: { friends: [friend('서연'), friend('민재')] },
      [INVITE]: ({ body }: { body: { userId: string } }) => (refuse ? coded(409, 'FRIEND_LEAGUE_FULL') : { userId: body.userId, state: 'invited' }),
    } }, { leagueId: 'league-1', invite: true });
    await h.press('league-friend-invite-user-서연'); await h.flush();
    assert.deepEqual(['서연', '민재'].map((name) => h.has(`league-friend-error-user-${name}`)), [true, false]);
    refuse = false;
    await h.press('league-friend-invite-user-서연'); await h.flush();
    assert.equal(h.has('league-friend-error-user-서연'), false);
    assert.equal(h.text('league-friend-invite-user-서연'), '초대함');
  });

  it('many friends: five at first, so the code stays in reach, then more on demand', async (t) => {
    const friends = Array.from({ length: 40 }, (_, index) => friend(`친구${index}`));
    const h = await view(t, { answers: { [FRIENDS]: { friends } } }, { leagueId: 'league-1', invite: true });
    const rows = () => h.ids(/^league-friend-user-/).length;
    assert.equal(rows(), 5);
    assert.equal(h.text('league-invite-friends-more'), '친구 35명 더 보기');
    await h.press('league-invite-friends-more');
    assert.equal(rows(), 35);
    await h.press('league-invite-friends-more');
    assert.deepEqual([rows(), h.has('league-invite-friends-more')], [40, false]);
  });

  it('without app friends it says so; a list that fails leaves the link usable, and the other way round', async (t) => {
    const none = await view(t, {}, { leagueId: 'league-1', invite: true });
    assert.match(none.text('league-invite-friends'), /초대할 수 있는 앱 친구가 없어요/u);
    let fail = true;
    const half = await view(t, { answers: { [FRIENDS]: () => (fail ? new Error('Network Error') : { friends: [friend('서연')] }) } }, { leagueId: 'league-1', invite: true });
    assert.equal(half.has('league-invite-friends-error'), true);
    assert.equal(half.disabled('league-invite-send'), false);
    fail = false;
    await half.press('league-invite-friends-error-retry'); await half.flush();
    assert.equal(half.has('league-friend-user-서연'), true);
    let down = true;
    const link = await view(t, { answers: { [LINK]: () => (down ? new Error('Network Error') : INVITE_LINK), [FRIENDS]: { friends: [friend('서연')] } } }, { leagueId: 'league-1', invite: true });
    assert.deepEqual([link.has('league-invite-link-error'), link.disabled('league-invite-send'), link.disabled('league-invite-copy'), link.has('league-friend-user-서연')], [true, true, true, true]);
    down = false;
    await link.press('league-invite-link-error-retry'); await link.flush();
    assert.deepEqual([link.has('league-invite-link-error'), link.disabled('league-invite-send'), link.text('league-invite-code')], [false, false, 'K7M2PQ']);
  });

  it('a full league makes no link and asks nobody', async (t) => {
    const h = await view(t, { answers: { 'GET /friend-leagues/league-1': overview({ league: { ...LEAGUE, memberCount: 50 } }) } }, { leagueId: 'league-1', invite: true });
    assert.match(h.text('league-invite-full'), /정원이 가득 찼어요/u);
    assert.deepEqual([h.has('league-invite-send'), h.sent('POST', '/friend-leagues/league-1/invite-link').length, h.sent('GET', '/friend-leagues/league-1/friends').length], [false, 0, 0]);
  });

  it('right after a league is made it opens over that league, once the list knows it', async (t) => {
    const made = { ...LEAGUE, leagueId: 'league-9', name: '새 리그', memberCount: 1, isOwner: true };
    let known = false;
    const h = await view(t, { answers: {
      'GET /friend-leagues': () => list(known ? [item({ leagueId: 'league-9', name: '새 리그' }), item()] : [item()]),
      'GET /friend-leagues/league-9': overview({ league: made }),
      'POST /friend-leagues/league-9/invite-link': INVITE_LINK, 'GET /friend-leagues/league-9/friends': { friends: [] },
    } }, { leagueId: 'league-9', invite: true });
    assert.equal(h.has('league-invite-sheet'), false, 'never over another league');
    known = true;
    await act(async () => { await h.client.invalidateQueries(); }); await h.flush();
    assert.match(h.text('league-invite-sheet'), /새 리그 · 1명 참가 중/u);
    assert.equal(h.sent('POST', '/friend-leagues/league-1/invite-link').length, 0);
  });
});

describe('an app friend’s invitation', () => {
  const invites = [{ inviteId: 'invite-1', leagueName: '회사 동기', inviterNickname: '민수' }, { inviteId: 'invite-2', leagueName: '코인방', inviterNickname: '지훈' }];

  it('waits at the very top of 친구 리그, with a league or without one, and opens its question', async (t) => {
    for (const leagues of [[item()], []]) {
      const h = await view(t, { answers: { 'GET /friend-leagues': list(leagues, { invites }) } });
      assert.equal(h.text('league-invite-invite-1'), "민수님이 '회사 동기'에 초대했어요");
      const order = h.ids(/^league-(invite-invite-1|invite-invite-2|name|empty-create)$/);
      assert.deepEqual(order.slice(0, 2), ['league-invite-invite-1', 'league-invite-invite-2']);
      await h.press('league-invite-invite-2');
      assert.deepEqual(h.navigation, [['FriendLeague', { screen: 'LeagueJoin', params: { inviteId: 'invite-2' } }]]);
    }
  });

  it('nothing is drawn for no invitation', async (t) => {
    const h = await view(t);
    assert.deepEqual(h.ids(/^league-invite-/), []);
  });
});
