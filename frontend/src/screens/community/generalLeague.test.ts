import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { it, type TestContext } from 'node:test';

const require = createRequire(import.meta.url);
const { interactionHarness, React, act } = require('../../../test/interactionTestHarness.cjs');
const { generalSeasonModule, INACTIVE } = require('../../../test/generalSeasonMock.cjs');

/** The 커뮤니티 tab's root: the feed, or — while a general season runs — 리그 (랭킹 | 커뮤니티). */
function root(t: TestContext, state: string, params?: Record<string, unknown>) {
  const h = interactionHarness();
  const Screen = h.load('src/screens/community/CommunityScreen.tsx', {
    '../../features/generalSeason/useGeneralSeason': generalSeasonModule({ ...INACTIVE, state }),
    '../ranking/GeneralRankingScreen': { __esModule: true, default: 'GeneralRanking' },
    './CommunityFeedView': { __esModule: true, default: 'Feed' },
  }).default;
  const renderer = h.render(React.createElement(Screen, { route: { params }, navigation: {} }));
  t.after(() => act(() => renderer.unmount()));
  return ['GeneralRanking', 'Feed'].filter((type) => renderer.root.findAllByType(type).length > 0)
    .map((type) => `${type}:${renderer.root.findByType(type).props.testID ?? ''}`).join(',');
}

it('is the community feed alone unless a general season runs', (t) => {
  for (const state of ['inactive', 'upcoming']) {
    assert.equal(root(t, state), 'Feed:');
    assert.equal(root(t, state, { section: 'ranking' }), 'Feed:', 'an old link to the ranking still lands on the feed');
  }
});

it('opens on the ranking during a season, and mounts only the shown section', (t) => {
  for (const state of ['active', 'settling']) {
    assert.equal(root(t, state), 'GeneralRanking:');
    assert.equal(root(t, state, { section: 'ranking' }), 'GeneralRanking:');
    assert.equal(root(t, state, { section: 'community', sort: 'hot' }), 'Feed:league-community');
  }
});
