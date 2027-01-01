import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it, type TestContext } from 'node:test';

const require = createRequire(import.meta.url);
const { friendLeagueHarness, account, accounts, coded, pastRound, points, unseen, HEADLINE, React } = require('../../../test/friendLeagueHarness.cjs');

describe('04 리그 만들기', () => {
  async function create(t: TestContext, options: Record<string, unknown> = {}) {
    const h = friendLeagueHarness(options);
    t.after(h.close);
    h.popped = [];
    const Screen = h.load('src/screens/friendLeague/LeagueCreateScreen.tsx').default;
    const navigation = { goBack: () => h.popped.push('back'), getParent: () => ({ popTo: (...args: unknown[]) => h.popped.push(args) }) };
    await h.start(() => React.createElement(Screen, { navigation, route: { params: undefined } }));
    await h.flush();
    return h;
  }

  it('needs a name and an account, sends both once, and opens the new league', async (t) => {
    const h = await create(t, { answers: {
      'GET /friend-leagues/accounts': accounts(account('general'), account('beginner')),
      'POST /friend-leagues': { leagueId: 'league-9', created: true },
    } });
    assert.equal(h.disabled('league-create-submit'), true);
    assert.equal(h.node('league-account-general').props['aria-checked'], true, 'the account in use');
    await h.type('league-create-name', '  주식   처음방 ');
    assert.equal(h.disabled('league-create-submit'), false);
    await h.press('league-create-submit');
    const [sent] = h.sent('POST', '/friend-leagues');
    assert.deepEqual([sent.body.name, sent.body.tradingAccountId], ['주식 처음방', 'general-account']);
    assert.match(sent.body.clientRequestId, /^[A-Za-z0-9_-]{8,100}$/u);
    const [[route, target]] = h.popped;
    assert.deepEqual([route, target.screen, target.params.params.section, target.params.params.leagueId], ['MainTabs', 'CommunityTab', 'friendLeague', 'league-9']);
    assert.equal(target.params.params.invite, true, '친구 초대 opens over it');
    assert.match(h.text('league-create-period'), /^오늘부터 \d+월 \d+일까지, 2주$/u);
  });

  it('a lost answer is asked again with the same id; another name is another league', async (t) => {
    let calls = 0;
    const h = await create(t, { answers: {
      'GET /friend-leagues/accounts': accounts(account('general')),
      'POST /friend-leagues': () => { calls += 1; return new Error('Network Error'); },
    } });
    await h.type('league-create-name', '주식 처음방');
    await h.press('league-create-submit');
    assert.equal(h.has('league-create-error'), true);
    await h.press('league-create-submit');
    const ids = h.sent('POST', '/friend-leagues').map((request: any) => request.body.clientRequestId);
    assert.deepEqual([calls, ids[0] === ids[1]], [2, true]);
    await h.type('league-create-name', '회사 동기');
    assert.equal(h.has('league-create-error'), false);
    await h.press('league-create-submit');
    assert.equal(h.sent('POST', '/friend-leagues')[2].body.clientRequestId === ids[0], false);
  });

  it('an account that cannot compete says why and cannot be picked; a long name is refused before sending', async (t) => {
    const h = await create(t, { mode: 'beginner', answers: { 'GET /friend-leagues/accounts': accounts(account('general', { owned: false }), account('beginner')) } });
    assert.equal(h.disabled('league-account-general'), true);
    assert.match(h.text('league-account-general'), /일반모드를 시작하면 고를 수 있어요/u);
    assert.equal(h.node('league-account-beginner').props['aria-checked'], true);
    await h.type('league-create-name', '가'.repeat(21));
    assert.match(h.text(), /20자까지/u);
    assert.equal(h.disabled('league-create-submit'), true);
  });

  it('the server’s refusal is told in its own words', async (t) => {
    const h = await create(t, { answers: {
      'GET /friend-leagues/accounts': accounts(account('general')), 'POST /friend-leagues': coded(409, 'FRIEND_LEAGUE_LIMIT_REACHED'),
    } });
    await h.type('league-create-name', '네 번째');
    await h.press('league-create-submit');
    assert.equal(h.node('league-create-error') !== undefined, true);
    assert.equal(h.popped.length, 0);
  });
});

describe('05 초대 코드 입력 · 초대 확인', () => {
  const PREVIEW = { league: { leagueId: 'league-1', name: '주식 처음방', status: 'active', memberCount: 5 }, daysLeft: 5, inviterNickname: '민수', isMember: false, lockedTradingAccountId: null };
  const LOOKUP = 'POST /friend-leagues/join/preview';
  async function join(t: TestContext, params: Record<string, unknown> | undefined, answers: Record<string, unknown>) {
    const h = friendLeagueHarness({ answers: { 'GET /friend-leagues/accounts': accounts(account('general'), account('beginner')), [LOOKUP]: PREVIEW, ...answers } });
    t.after(h.close);
    h.popped = [];
    const Screen = h.load('src/screens/friendLeague/LeagueJoinScreen.tsx').default;
    await h.start(() => React.createElement(Screen, { navigation: { getParent: () => ({ popTo: (...args: unknown[]) => h.popped.push(args) }) }, route: { params } }));
    await h.flush();
    h.lookups = () => h.sent('POST', '/friend-leagues/join/preview').map((request: any) => request.body);
    h.opened = () => h.popped.map(([, target]: any) => target.params.params.leagueId);
    return h;
  }

  it('looks a code up when its sixth character is typed, and joins only on 참가하기', async (t) => {
    const h = await join(t, undefined, { 'POST /friend-leagues/join': { leagueId: 'league-1', joined: true } });
    await h.type('league-join-code', 'k7m2p');
    assert.deepEqual([h.lookups().length, h.disabled('league-join-submit')], [0, true]);
    // 0, O, 1, I and L are no part of a code: a mistyped one never reaches the server.
    await h.type('league-join-code', ' k7m-2pO0q9');
    assert.equal(h.node('league-join-code').props.value, 'K7M2PQ');
    await h.flush();
    assert.deepEqual(h.lookups(), [{ code: 'K7M2PQ' }]);
    assert.equal(h.text('league-join-league'), '주식 처음방민수님의 초대 · 5명 참가 중 · 5일 남음');
    assert.equal(h.sent('POST', '/friend-leagues/join').length, 0);
    await h.press('league-account-beginner');
    await h.press('league-join-submit');
    assert.deepEqual(h.sent('POST', '/friend-leagues/join').map((request: any) => request.body), [{ code: 'K7M2PQ', tradingAccountId: 'beginner-account' }]);
    assert.deepEqual(h.opened(), ['league-1']);
  });

  it('a wrong code is told under the field, once, and never offers to join', async (t) => {
    const h = await join(t, undefined, { [LOOKUP]: coded(404, 'FRIEND_LEAGUE_CODE_NOT_FOUND') });
    await h.type('league-join-code', 'AAAAAA'); await h.flush();
    assert.equal(h.has('league-join-code-error'), true);
    assert.equal(h.lookups().length, 1, 'not asked again by itself: wrong codes are counted');
    assert.deepEqual([h.has('league-join-league'), h.disabled('league-join-submit')], [false, true]);
  });

  it('a link shows the same screen without the code field; a member goes straight to the league', async (t) => {
    const h = await join(t, { token: 'link-token' }, {});
    assert.deepEqual([h.has('league-join-code'), h.has('league-join-league'), h.has('league-join-decline')], [false, true, false]);
    assert.deepEqual(h.lookups(), [{ token: 'link-token' }]);
    assert.equal(h.popped.length, 0, 'opening a link joins nothing');
    const member = await join(t, { token: 'link-token' }, { [LOOKUP]: { ...PREVIEW, isMember: true } });
    assert.deepEqual(member.opened(), ['league-1']);
    assert.equal(member.has('league-join-submit'), false);
  });

  it('an ended invitation says so and has nothing to try again', async (t) => {
    const ended = await join(t, { token: 'old' }, { [LOOKUP]: coded(410, 'FRIEND_LEAGUE_INVITE_EXPIRED') });
    assert.match(ended.text(), /초대를 열지 못했어요/u);
    assert.doesNotMatch(ended.text(), /다시 시도|주식 처음방/u);
    const full = await join(t, { token: 'full' }, { [LOOKUP]: coded(409, 'FRIEND_LEAGUE_FULL') });
    assert.match(full.text(), /다시 시도/u);
  });

  it('a direct invitation can be declined; the league is not joined', async (t) => {
    const h = await join(t, { inviteId: 'invite-1' }, { 'POST /friend-leagues/invites/invite-1/decline': { declined: true } });
    assert.deepEqual(h.lookups(), [{ inviteId: 'invite-1' }]);
    await h.press('league-join-decline');
    assert.deepEqual([h.sent('POST', '/friend-leagues/invites/invite-1/decline').length, h.sent('POST', '/friend-leagues/join').length], [1, 0]);
    assert.deepEqual(h.opened(), [undefined]);
  });

  it('coming back in the same round keeps the first account; the other one cannot be picked', async (t) => {
    const h = await join(t, { token: 'back' }, { [LOOKUP]: { ...PREVIEW, lockedTradingAccountId: 'beginner-account' } });
    assert.deepEqual([h.node('league-account-beginner').props['aria-checked'], h.disabled('league-account-general')], [true, true]);
    assert.match(h.text('league-account-general'), /처음 참가한 계좌로만/u);
  });
});

describe('지난 리그 결과', () => {
  const round = pastRound({ winners: ['민수', '지훈', '수아'] });
  async function rounds(t: TestContext, leagueId: string | undefined, answers: Record<string, unknown>) {
    const h = friendLeagueHarness({ answers });
    t.after(h.close);
    const Screen = h.load('src/screens/friendLeague/LeagueRoundsScreen.tsx').default;
    await h.start(() => React.createElement(Screen, { navigation: { goBack() {} }, route: { params: { leagueId } } }));
    await h.flush();
    return h;
  }

  it('one league: the period, who won and my place', async (t) => {
    const h = await rounds(t, 'league-1', { 'GET /friend-leagues/league-1/rounds': { leagueName: '주식 처음방', rounds: [round, { ...round, roundId: 'round-00', winners: [], myRank: null, myReturnRate: null }] } });
    assert.match(h.text('league-round-round-0'), /12월 14일 ~ 12월 27일.*민수 외 2명 우승.*4위, -1\.2%/u);
    assert.match(h.text('league-round-round-00'), /거래한 사람이 없었어요/u);
    assert.doesNotMatch(h.text('league-round-round-0'), /주식 처음방/u);
  });

  it('every league I took part in: each row names its league', async (t) => {
    const h = await rounds(t, undefined, { 'GET /friend-leagues/results': { rounds: [round] } });
    assert.match(h.text('league-round-round-0'), /주식 처음방/u);
    assert.equal(h.requests.length, 1);
  });
});

describe('홈의 친구 리그 카드 (22)', () => {
  async function card(t: TestContext, answer: unknown) {
    const h = friendLeagueHarness({ answers: { 'GET /friend-leagues/home': answer } });
    t.after(h.close);
    const { default: Card, useHomeFriendLeague } = h.load('src/screens/home/HomeFriendLeague.tsx');
    function Home() { return React.createElement(Card, { data: useHomeFriendLeague().data }); }
    await h.start(() => React.createElement(Home));
    await h.flush();
    return h;
  }
  const league = { leagueId: 'league-1', name: '주식 처음방', status: 'active', daysLeft: 5, headline: HEADLINE, points: points(0, 3, 4.3), rivalPoints: points(0, 2, 5.6) };

  it('names the league, my place and the gap, with both lines, and opens that league', async (t) => {
    const h = await card(t, { result: null, league });
    // The dot never begins a line of its own: it is tied to the name.
    assert.equal(h.text('home-friend-league-note'), '주식 처음방\u00a0· 5일 남음');
    assert.equal(h.text('home-friend-league-title'), '2위, 민수와 1.3%p 차이');
    assert.equal(h.node('home-friend-league-lines').findAll((node: any) => node.type === 'Path').length, 2);
    await h.press('home-friend-league');
    const [[, target]] = h.navigation;
    assert.deepEqual([target.screen, target.params.params.section, target.params.params.leagueId], ['CommunityTab', 'friendLeague', 'league-1']);
  });

  it('an unopened result comes first; without a league it invites; a failed read draws nothing', async (t) => {
    const result = await card(t, { result: unseen(), league });
    assert.equal(result.text('home-friend-league-title'), '주식 처음방 결과가 나왔어요');
    assert.equal(result.has('home-friend-league-lines'), false);
    const none = await card(t, { result: null, league: null });
    assert.equal(none.text('home-friend-league-title'), '친구랑 2주 동안 겨뤄보기');
    await none.press('home-friend-league');
    assert.equal(none.navigation[0][1].params.params.leagueId === undefined, true);
    const failed = await card(t, new Error('Network Error'));
    assert.equal(failed.has('home-friend-league'), false);
  });
});
