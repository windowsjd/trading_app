import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { it, type TestContext } from 'node:test';

const require = createRequire(import.meta.url);
const { interactionHarness, React, act } = require('../../../test/interactionTestHarness.cjs');
const { generalSeasonModule, INACTIVE } = require('../../../test/generalSeasonMock.cjs');

/** 리그's root in 초보·일반 모드 (CommunityScreen) and in season mode (LeagueScreen): one section mounted at a time. */
function root(t: TestContext, mode: 'general' | 'beginner' | 'season', state: string, params?: Record<string, unknown>) {
  const h = interactionHarness();
  const picked: unknown[] = [];
  const Screen = h.load(mode === 'season' ? 'src/screens/ranking/LeagueScreen.tsx' : 'src/screens/community/CommunityScreen.tsx', {
    '../../features/generalSeason/useGeneralSeason': generalSeasonModule({ ...INACTIVE, state }),
    '../../features/tradingAccount/TradingAccountContext': { useTradingAccount: () => ({ selectedAccount: { id: 'account', mode }, selectedAccountId: 'account' }) },
    '../ranking/GeneralRankingScreen': { __esModule: true, default: 'Ranking' },
    './RankingScreen': { __esModule: true, default: 'Ranking' },
    '../friendLeague/FriendLeagueView': { __esModule: true, default: 'FriendLeagues' },
    './CommunityFeedView': { __esModule: true, default: 'Feed' },
    '../community/CommunityFeedView': { __esModule: true, default: 'Feed' },
  }).default;
  const renderer = h.render(React.createElement(Screen, { route: { params }, navigation: { setParams: (value: unknown) => picked.push(value) } }));
  t.after(() => act(() => renderer.unmount()));
  const shown = ['Ranking', 'FriendLeagues', 'Feed'].filter((type) => renderer.root.findAllByType(type).length > 0)
    .map((type) => `${type}:${renderer.root.findByType(type).props.testID ?? ''}`).join(',');
  return { shown, picked, props: (type: string) => renderer.root.findByType(type).props };
}

it('opens on the friend leagues without a season, on the ranking during one; season mode always on the ranking', (t) => {
  for (const state of ['inactive', 'upcoming']) assert.equal(root(t, 'general', state).shown, 'FriendLeagues:', state);
  for (const state of ['active', 'settling']) assert.equal(root(t, 'general', state).shown, 'Ranking:', state);
  assert.equal(root(t, 'season', 'inactive').shown, 'Ranking:');
});

it('mounts only the section a link names, in every mode and season state', (t) => {
  for (const mode of ['general', 'season'] as const) {
    for (const state of ['inactive', 'active']) {
      assert.equal(root(t, mode, state, { section: 'ranking' }).shown, 'Ranking:');
      assert.equal(root(t, mode, state, { section: 'friendLeague' }).shown, 'FriendLeagues:');
      assert.equal(root(t, mode, state, { section: 'community', sort: 'hot' }).shown, 'Feed:league-community');
    }
  }
});

it('a beginner account has the friend leagues first and no ranking, not even through an old link', (t) => {
  for (const state of ['inactive', 'active']) {
    assert.equal(root(t, 'beginner', state).shown, 'FriendLeagues:');
    assert.equal(root(t, 'beginner', state, { section: 'ranking' }).shown, 'FriendLeagues:');
    assert.equal(root(t, 'beginner', state, { section: 'community' }).shown, 'Feed:league-community');
  }
});

it('a named league opens, and a picked one stays the route’s', (t) => {
  for (const mode of ['general', 'season'] as const) {
    const { props, picked } = root(t, mode, 'active', { section: 'friendLeague', leagueId: 'league-2' });
    assert.equal(props('FriendLeagues').leagueId, 'league-2');
    props('FriendLeagues').onSelect('league-3', true);
    props('FriendLeagues').onSelect('league-3');
    // 친구 초대 is open by the route as well: closing it takes it off the route.
    assert.deepEqual(picked, [{ section: 'friendLeague', leagueId: 'league-3', invite: true }, { section: 'friendLeague', leagueId: 'league-3', invite: undefined }]);
  }
});
