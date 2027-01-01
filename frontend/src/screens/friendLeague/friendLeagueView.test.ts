import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it, type TestContext } from 'node:test';

const require = createRequire(import.meta.url);
const { friendLeagueHarness, overview, item, list, row, points, coded, GRAPH, LEAGUE, React, act } = require('../../../test/friendLeagueHarness.cjs');

/** 리그 › 친구 리그 (01, 02, 03) over the fixture server. */
async function view(t: TestContext, options: Record<string, unknown> = {}, leagueId?: string) {
  const h = friendLeagueHarness(options);
  t.after(h.close);
  h.selected = leagueId;
  h.selections = [];
  const View = h.load('src/screens/friendLeague/FriendLeagueView.tsx').default;
  await h.start(() => React.createElement(View, { leagueId: h.selected, onSelect: (id: string) => { h.selections.push(id); h.selected = id; } }));
  await h.flush();
  return h;
}

describe('01: one league', () => {
  it('says where I stand, draws the lines and lists everyone with movement, account and owner', async (t) => {
    const h = await view(t);
    assert.equal(h.text('league-headline'), '1위 민수까지1.3%p 남았어요');
    assert.equal(h.text('league-subtitle'), '2주 리그 · 1월 10일 일요일 마감, 5일 남음');
    assert.deepEqual(h.ids(/^league-standing-/), ['minsu', 'me', 'jihoon', 'king', 'sua'].map((id) => `league-standing-${id}`));
    assert.equal(h.label('league-standing-me'), '2위, 나, mic, 한 계단 하락, +4.3%');
    assert.equal(h.label('league-standing-minsu'), '1위, 민수, 한 계단 상승, +5.6%');
    assert.match(h.text('league-standing-jihoon'), /초보모드/u);
    assert.match(h.text('league-standing-sua'), /아직 거래 없음/u);
    // The graph says the same in words.
    assert.match(h.label('league-graph'), /민수.*\+5\.6%.*\+4\.3%/u);
    assert.equal(h.has('league-past-rounds'), false);
  });

  it('never shows an amount of money: only rates reach this screen', async (t) => {
    const h = await view(t);
    assert.doesNotMatch(h.text(), /원|\$|총자산|보유/u);
  });

  it('▾ lists my leagues; picking another one tells the route and the server remembers it', async (t) => {
    const other = { ...LEAGUE, leagueId: 'league-2', name: '회사 동기' };
    const h = await view(t, { answers: {
      'GET /friend-leagues': list([item(), item({ leagueId: 'league-2', name: '회사 동기', memberCount: 12, daysLeft: 0, rank: null })]),
      'GET /friend-leagues/league-2': overview({ league: other }),
      'POST /friend-leagues/league-2/viewed': { viewed: true },
    } });
    await h.press('league-name');
    assert.match(h.text('league-switch-league-1'), /5명 · 5일 남음, 2위/u);
    assert.match(h.text('league-switch-league-2'), /12명 · 오늘 마감$/u);
    assert.deepEqual([h.node('league-switch-league-1').props['aria-checked'], h.node('league-switch-league-2').props['aria-checked']], [true, false]);
    await h.press('league-switch-league-2'); await h.update();
    assert.deepEqual(h.selections, ['league-2']);
    assert.match(h.text('league-name'), /회사 동기/u);
    assert.equal(h.has('league-switcher'), false);
    assert.equal(h.sent('POST', '/friend-leagues/league-2/viewed').length >= 1, true);
    assert.equal(h.sent('POST', '/friend-leagues/league-1/viewed').length, 0, 'the first of the list is the one last viewed');
  });

  it('at three leagues neither 만들기 nor 코드 입력 is offered, and the sheet says why', async (t) => {
    const three = ['league-1', 'league-2', 'league-3'].map((leagueId) => item({ leagueId, name: leagueId }));
    const h = await view(t, { answers: { 'GET /friend-leagues': list(three) } });
    await h.press('league-name');
    assert.deepEqual(['league-switcher-create', 'league-switcher-join'].map(h.disabled), [true, true]);
    assert.match(h.text('league-switcher'), /한 번에 3개까지/u);
    const one = await view(t);
    await one.press('league-name'); await one.press('league-switcher-create');
    assert.deepEqual(one.navigation, [['FriendLeague', { screen: 'LeagueCreate' }]]);
  });

  it('a league that ended under me is looked up again, and the next one opens', async (t) => {
    let left = false;
    const h = await view(t, { answers: {
      'GET /friend-leagues': () => (left ? list([item({ leagueId: 'league-2', name: '회사 동기' })]) : list([item(), item({ leagueId: 'league-2', name: '회사 동기' })])),
      'GET /friend-leagues/league-1': () => { left = true; return coded(404, 'FRIEND_LEAGUE_NOT_FOUND'); },
      'GET /friend-leagues/league-2': overview({ league: { ...LEAGUE, leagueId: 'league-2', name: '회사 동기' } }),
    } }, 'league-1');
    await h.flush();
    assert.match(h.text('league-name'), /회사 동기/u);
  });

  it('a failed read offers to try again and the other leagues stay reachable', async (t) => {
    let fail = true;
    const h = await view(t, { answers: {
      'GET /friend-leagues': list([item(), item({ leagueId: 'league-2', name: '회사 동기' })]),
      'GET /friend-leagues/league-1': () => (fail ? new Error('Network Error') : overview()),
    } });
    assert.match(h.text(), /리그를 불러오지 못했어요/u);
    assert.equal(h.has('league-error-switch'), true);
    fail = false;
    const retry = h.renderer.root.findAll((node: any) => typeof node.type === 'string' && typeof node.props.onPress === 'function' && node.props.testID !== 'league-error-switch')[0];
    await act(async () => retry.props.onPress()); await h.flush();
    assert.equal(h.has('league-main'), true);
  });
});

describe('01: around the rounds', () => {
  const resting = (isOwner: boolean, status = 'paused') => overview({ league: { ...LEAGUE, status, isOwner }, round: null, headline: null, standings: [], graph: null, hasPastRounds: true });

  it('two rounds without a trade: everyone reads that it rests, the owner can start again', async (t) => {
    const member = await view(t, { answers: { 'GET /friend-leagues/league-1': resting(false) } });
    assert.match(member.text('league-headline'), /쉬고 있어요/u);
    assert.match(member.text('league-paused'), /방장이 다시 시작하면/u);
    assert.equal(member.has('league-restart'), false);
    let state = resting(true);
    const owner = await view(t, { answers: {
      'GET /friend-leagues/league-1': () => state,
      'POST /friend-leagues/league-1/restart': () => { state = overview({ league: { ...LEAGUE, isOwner: true } }); return { restarted: true }; },
    } });
    await owner.press('league-restart'); await owner.flush();
    assert.equal(owner.sent('POST', '/friend-leagues/league-1/restart').length, 1);
    assert.equal(owner.has('league-standings'), true, 'the new round is on screen');
  });

  it('between two rounds it says the next one is being made, and past results open their list', async (t) => {
    const h = await view(t, { answers: { 'GET /friend-leagues/league-1': resting(false, 'active') } });
    assert.match(h.text('league-headline'), /준비하고 있어요/u);
    await h.press('league-past-rounds');
    assert.deepEqual(h.navigation, [['FriendLeague', { screen: 'LeagueRounds', params: { leagueId: 'league-1' } }]]);
  });
});

describe('02: more than ten members', () => {
  const crowd = Array.from({ length: 37 }, (_, index) => (index === 11 ? row('me', 12, '18.70', { nickname: 'mic', isMe: true })
    : row(`m${index + 1}`, index + 1, (30 - index).toFixed(2))));
  const graph = { ...GRAPH, series: ['m1', 'm11', 'me', 'm13'].map((entryId, index) => ({ entryId, points: points(0, index + 1) })) };
  const large = overview({ league: { ...LEAGUE, memberCount: 37 }, large: true, standings: crowd, graph,
    headline: { kind: 'chasing', target: 'above', rank: 12, nickname: 'm11', gap: '1.3' } });

  it('its list has a fixed height, opens on my row and jumps to both ends', async (t) => {
    const h = friendLeagueHarness({ answers: { 'GET /friend-leagues/league-1': large } });
    t.after(h.close);
    const scrolls: number[] = [];
    // The list's own ref: what the native scroll view would be told.
    h.ui.native.ScrollView = ({ ref, children, ...props }: any) => {
      React.useImperativeHandle(ref, () => ({ scrollTo: ({ y }: { y: number }) => scrolls.push(Math.round(y)) }));
      return React.createElement('ScrollView', props, children);
    };
    const View = h.load('src/screens/friendLeague/FriendLeagueView.tsx').default;
    await h.start(() => React.createElement(View, { onSelect() {} }));
    await h.flush();
    assert.equal(h.text('league-subtitle').startsWith('37명 중 12위'), true, h.text('league-subtitle'));
    assert.match(h.text('league-headline'), /바로 위 m11/u);
    assert.equal(h.ids(/^league-standing-/).length, 37);
    const box = h.node('league-standings-list');
    assert.deepEqual([box.props.nestedScrollEnabled, box.props.bounces], [true, false]);
    await act(async () => {
      h.node('league-standing-me').props.onLayout({ nativeEvent: { layout: { y: 11 * 54, height: 54 } } });
      box.props.onContentSizeChange(390, 37 * 54);
    });
    const shown = scrolls.at(-1)!;
    assert.equal(shown <= 11 * 54 && shown + 378 >= 12 * 54, true, `my row is inside the box (${shown})`);
    await h.press('league-jump-bottom'); assert.equal(scrolls.at(-1), 37 * 54 - 378);
    await h.press('league-jump-top'); assert.equal(scrolls.at(-1), 0);
    assert.equal(h.has('league-all'), false);
  });
});

describe('03: no league', () => {
  it('explains the league and opens 04 and 05; results of leagues I left stay reachable', async (t) => {
    const h = await view(t, { answers: { 'GET /friend-leagues': list([], { hasFormerResults: true }) } });
    assert.match(h.text('league-empty'), /친구랑 2주 동안/u);
    for (const id of ['league-empty-create', 'league-empty-join', 'league-empty-results']) await h.press(id);
    assert.deepEqual(h.navigation, [['FriendLeague', { screen: 'LeagueCreate' }], ['FriendLeague', { screen: 'LeagueJoin' }],
      ['FriendLeague', { screen: 'LeagueRounds', params: { leagueId: undefined } }]]);
    const fresh = await view(t, { answers: { 'GET /friend-leagues': list([]) } });
    assert.equal(fresh.has('league-empty-results'), false);
  });

  it('is never shown for a list that could not be read', async (t) => {
    const h = await view(t, { answers: { 'GET /friend-leagues': new Error('Network Error') } });
    assert.equal(h.has('league-empty'), false);
    assert.match(h.text(), /리그를 불러오지 못했어요/u);
  });
});

it('the same leagues whichever account is selected', async (t) => {
  for (const mode of ['general', 'beginner', 'season']) {
    const h = await view(t, { mode });
    assert.match(h.text('league-name'), /주식 처음방/u, mode);
    assert.equal(h.requests.every((request: any) => request.path.startsWith('/friend-leagues')), true, mode);
  }
});
