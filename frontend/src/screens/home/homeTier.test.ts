import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { it } from 'node:test';
import { semantic } from '../../theme/tokens.ts';
import { getHomeTier } from './tierPresentation.ts';
const require = createRequire(import.meta.url);
const { interactionHarness, React, act, flatten } = require('../../../test/interactionTestHarness.cjs');

function setup() {
  const h = interactionHarness();
  const rankingApi = h.load('src/features/ranking/api.ts', { '../../services/api/client': { apiClient: {} } });
  const module = h.load('src/screens/home/HomeAccountContext.tsx', {
    '../../features/ranking/api': rankingApi,
    '../../features/me/api': { getMe() {} },
    // The mode title moved to Home's header (2026-11-07); the box keeps the account notices.
    '../../components/tradingAccount/AccountSwitcher': { __esModule: true, default: ({ children, ...props }) => React.createElement('AccountSwitcher', props, children),
      HomeAccountNotices: () => React.createElement('AccountNotices') },
    '../../components/states/SectionSkeleton': { __esModule: true, default: 'Skeleton' },
    '../../components/states/InlineEmptyState': { __esModule: true, default: 'Empty' },
    './AdminDiagnosticPanel': { __esModule: true, default: () => null },
  });
  // The account box draws the tier itself: a compact badge beside the nickname (2026-12-12).
  const Card = module.default;
  const context = {
    hasSeason: true, seasonId: 'selected-season', rankType: 'daily',
    meQuery: { data: { nickname: 'mycroft', profileImageUrl: null } },
    rankingQuery: { isLoading: false, isError: false, data: { state: 'available', myRanking: { state: 'available', rank: 12, provisionalTier: 'gold', finalTier: 'diamond' } } },
  };
  const tree = () => React.createElement(Card, { context });
  const renderer = h.render(tree());
  const node = id => renderer.root.findAll(n => typeof n.type === 'string' && n.props.testID === id)[0];
  // Home's profile row (the account box under the header): avatar, nickname, tier badge and notices.
  const box = () => renderer.root.findAll(n => n.type === 'View' && n.props.testID === 'home-account-context')[0];
  /** How many host nodes with this testID the account box holds. */
  const inBox = id => box().findAll(n => typeof n.type === 'string' && n.props.testID === id).length;
  return { h, module, context, renderer, node, box, inBox, update: () => act(() => renderer.update(tree())), close: () => act(() => renderer.unmount()) };
}

/** The nearest host (string-typed) ancestor. */
const hostParent = (node: any) => {
  let parent = node.parent;
  while (parent && typeof parent.type !== 'string') parent = parent.parent;
  return parent;
};

for (const [canonical, name, id] of [
  ['bronze', 'Bronze', 'bronze'], ['silver', 'Silver', 'silver'], ['gold', 'Gold', 'gold'],
  ['platinum', 'Platinum', 'platinum'], ['diamond', 'Diamond', 'diamond'], ['master', 'Whale', 'whale'],
]) it(`${canonical} selects its complete provided emblem and Home presentation in both appearances`, t => {
  for (const mode of ['light', 'dark'] as const) assert.equal(getHomeTier(canonical, mode)?.name, name);
  const h = setup(); t.after(h.close);
  h.context.rankingQuery.data.myRanking.provisionalTier = canonical; h.update();
  assert.equal(h.node('home-tier').props.children, name);
  assert.ok(h.node(`home-emblem-${id}`));
  assert.ok(h.node('home-tier-image').props.source.uri.endsWith(`/${id}.png`));
  assert.equal(h.node('home-tier-image').props.resizeMode, 'contain');
  // The rank lives on the Ranking tab, not in Home's account box.
  assert.equal(h.node('home-rank') === undefined, true);
  assert.equal(h.node('home-whale-subject') === undefined, true);
  assert.equal(h.node('home-whale-wave') === undefined, true);
  // The emblem and its name are one badge inside the account box, beside the nickname; no tier art behind them.
  assert.equal(h.inBox(`home-emblem-${id}`), 1);
  assert.equal(h.inBox('home-tier'), 1);
  const badge = h.node('home-tier-badge');
  assert.equal(badge.findAll((n: any) => typeof n.type === 'string' && n.props.testID === `home-emblem-${id}`).length, 1);
  assert.equal(badge.findAll((n: any) => typeof n.type === 'string' && n.props.testID === 'home-tier').length, 1);
  assert.equal(h.node(`home-tier-background-${id}-light`) === undefined, true);
  assert.equal(h.node(`home-tier-background-${id}-dark`) === undefined, true);
  // The box no longer draws the account switcher (its title and change chip are the header's) but keeps the notices.
  assert.equal(h.renderer.root.findAllByType('AccountSwitcher').length, 0);
  assert.equal(h.box().findAllByType('AccountNotices').length, 1);
});

it('daily/final selection preserves the existing getRankingTier policy', t => {
  const h = setup(); t.after(h.close);
  assert.equal(h.node('home-tier').props.children, 'Gold');
  h.context.rankType = 'final'; h.context.rankingQuery.data.myRanking.rank = 245; h.update();
  assert.equal(h.node('home-tier').props.children, 'Diamond');
  assert.equal(h.node('home-rank') === undefined, true);
  h.context.rankingQuery.data.myRanking.finalTier = null; h.update();
  assert.equal(h.node('home-tier').props.children, '티어 미정', 'final never falls back to provisional');
  h.context.rankType = 'daily'; h.context.rankingQuery.data.myRanking.provisionalTier = null;
  h.context.rankingQuery.data.myRanking.finalTier = 'silver'; h.update();
  assert.equal(h.node('home-tier').props.children, 'Silver', 'retain the existing daily helper fallback');
});

for (const state of ['loading', 'error', 'null', 'unknown', 'response-unavailable', 'my-unavailable', 'not-joined', 'missing-season', 'missing-response']) {
  it(`${state} uses neutral visuals, including errors retaining cached data`, t => {
    const h = setup(); t.after(h.close);
    const q = h.context.rankingQuery;
    if (state === 'loading') q.isLoading = true;
    if (state === 'error') q.isError = true;
    if (state === 'null') { q.data.myRanking.provisionalTier = null; q.data.myRanking.finalTier = null; }
    if (state === 'unknown') q.data.myRanking.provisionalTier = 'grandmaster';
    if (state === 'response-unavailable') q.data.state = 'unavailable';
    if (state === 'my-unavailable') q.data.myRanking.state = 'unavailable';
    if (state === 'not-joined') q.data.myRanking.state = 'not_joined';
    if (state === 'missing-season') h.context.seasonId = null;
    if (state === 'missing-response') q.data = undefined;
    h.update();
    assert.ok(h.node('home-tier-neutral'));
    assert.equal(h.node('home-tier-image') === undefined, true);
    assert.equal(h.renderer.root.findAll((n: any) => typeof n.type === 'string' && String(n.props?.testID ?? '').startsWith('home-tier-background-')).length, 0);
    if (state === 'loading') assert.equal(h.node('home-tier').props.children, '티어 확인 중');
    if (state === 'error') assert.equal(h.node('home-tier').props.children, '티어 확인 실패');
    assert.equal(h.node('home-rank') === undefined, true);
    // Only a failed read keeps a notice (with its own diagnostic) in the account box.
    assert.equal(h.box().findAll((n: any) => n.props.message === '랭킹 정보를 불러오지 못했습니다.').length > 0, state === 'error');
  });
}

it('a settled season without a final rank says so instead of 티어 미정, with no emblem', t => {
  const h = setup(); t.after(h.close);
  h.context.rankType = 'final';
  h.context.rankingQuery.data = { state: 'available', myRanking: { state: 'unavailable', reason: 'FINAL_RANKING_NOT_QUALIFIED', message: '' } } as never;
  h.update();
  assert.equal(h.node('home-tier').props.children, '최종 랭킹 자격 미충족');
  assert.ok(h.node('home-tier-neutral'));
  assert.equal(h.node('home-tier-image') === undefined, true);
  // Any other unavailable final standing keeps the old wording.
  h.context.rankingQuery.data = { state: 'available', myRanking: { state: 'unavailable', reason: 'MY_RANKING_UNAVAILABLE', message: '' } } as never;
  h.update();
  assert.equal(h.node('home-tier').props.children, '티어 미정');
  // A daily standing is never read as a final verdict.
  h.context.rankType = 'daily';
  h.context.rankingQuery.data = { state: 'available', myRanking: { state: 'unavailable', reason: 'FINAL_RANKING_NOT_QUALIFIED', message: '' } } as never;
  h.update();
  assert.equal(h.node('home-tier').props.children, '티어 미정');
});

it('unknown identifiers cannot select an inherited property or invent a tier', () => {
  for (const value of [null, undefined, '-', 'whale', 'Grandmaster', 'constructor', '__proto__', 'gold II']) assert.equal(getHomeTier(value, 'light'), null);
  assert.equal(getHomeTier('Master', 'dark')?.name, 'Whale');
});

it('general account has no tier, frame, background or rank; missing me does not remove a valid tier', t => {
  const h = setup(); t.after(h.close);
  h.context.meQuery.data = undefined; h.update();
  assert.ok(h.node('home-emblem-gold'));
  h.context.hasSeason = false; h.context.seasonId = null; h.update();
  for (const id of ['home-tier', 'home-tier-image', 'home-tier-neutral', 'home-rank', 'home-tier-badge']) assert.equal(h.node(id) === undefined, true);
  assert.equal(h.renderer.root.findAll((n: any) => typeof n.type === 'string' && String(n.props.testID ?? '').startsWith('home-emblem-')).length, 0);
  // The nickname keeps its place without the badge.
  assert.equal(h.inBox('home-nickname'), 0, 'no nickname without me');
  h.context.meQuery.data = { nickname: 'mycroft', profileImageUrl: null }; h.update();
  assert.equal(h.inBox('home-nickname'), 1);
  assert.equal(h.inBox('home-tier-badge'), 0);
});

it('the tier is a pill badge in the account box, after the nickname, and leaves all text untruncated', t => {
  const h = setup(); t.after(h.close);
  assert.equal(h.inBox('home-tier-badge'), 1);
  // One row: the nickname first, then the badge; the row wraps, so a long name moves the badge below instead of cutting either.
  const row = hostParent(h.node('home-tier-badge'));
  const order = row.findAll((n: any) => typeof n.type === 'string' && ['home-nickname', 'home-tier-badge'].includes(n.props.testID))
    .map((n: any) => n.props.testID);
  assert.deepEqual(order, ['home-nickname', 'home-tier-badge']);
  const rowStyle = flatten(row.props.style);
  assert.deepEqual([rowStyle.flexDirection, rowStyle.flexWrap, rowStyle.alignItems], ['row', 'wrap', 'center']);
  // A pill on the canvas: fully rounded, a quiet fill, no outline and no shadow.
  const pill = flatten(h.node('home-tier-badge').props.style);
  assert.deepEqual([pill.borderRadius, pill.backgroundColor, pill.borderWidth, pill.shadowOpacity, pill.elevation],
    [9999, semantic.raised, undefined, undefined, undefined]);
  assert.equal(pill.flexDirection, 'row');
  assert.equal(h.node('home-nickname').props.numberOfLines, undefined);
  assert.ok(flatten(h.node('home-nickname').props.style).fontSize > 15);
  // The tier's name wraps inside the pill at large text; it is read out with its meaning.
  assert.equal(h.node('home-tier').props.numberOfLines, undefined);
  assert.equal(h.node('home-tier').props.accessibilityLabel, '시즌 티어 Gold');
  assert.equal(flatten(h.node('home-tier').props.style).fontSize < flatten(h.node('home-nickname').props.style).fontSize, true);
});

it('the account box never prints a rank, and an invalid rank never hides the known tier', t => {
  const h = setup(); t.after(h.close);
  for (const rank of [12, null, undefined, NaN, 0, -1]) {
    h.context.rankingQuery.data.myRanking.rank = rank; h.update();
    assert.equal(h.node('home-rank') === undefined, true);
    assert.equal(h.renderer.root.findAll((n: any) => typeof n.type === 'string' && /^#/.test(String(n.props.children))).length, 0);
    assert.equal(h.node('home-tier').props.children, 'Gold');
  }
});

// The badge is one compact size on every phone and text size: the total assets below stay the largest thing on Home.
const BADGE_EMBLEM = 22;
for (const [width, fontScale] of [[430, 1], [390, 1], [360, 1.3], [359, 1], [390, 1.5], [320, 2]] as const) {
  it(`the badge's emblem is ${BADGE_EMBLEM}dp at ${width}dp / text ×${fontScale}, keeping its proportions`, t => {
    const h = setup(); t.after(h.close);
    assert.equal(h.module.HOME_TIER_BADGE_EMBLEM, BADGE_EMBLEM);
    h.h.dimensions = { ...h.h.dimensions, width, fontScale };
    h.context.rankingQuery.isError = true; h.update();
    const neutral = flatten(h.node('home-tier-neutral').props.style);
    assert.equal(neutral.width, BADGE_EMBLEM); assert.equal(neutral.height, BADGE_EMBLEM);
    h.context.rankingQuery.isError = false; h.update();
    const emblem = flatten(h.node('home-emblem-gold').props.style);
    assert.equal(Math.abs(emblem.width / emblem.height - 1) < 0.2, true, 'original aspect, never stretched to the slot');
    assert.equal(emblem.width > BADGE_EMBLEM * 0.8 && emblem.width <= BADGE_EMBLEM * 1.1, true);
    // Smaller than the avatar it follows, so it reads as a badge on the name's line.
    assert.equal(emblem.height < h.module.HOME_PROFILE_AVATAR_SIZE, true);
    h.context.rankingQuery.data.myRanking.provisionalTier = 'master'; h.update();
    const whale = flatten(h.node('home-emblem-whale').props.style);
    // Whale's silhouette is wider than tall: its height follows the slot, its width its own shape.
    assert.equal(Math.abs(whale.width / whale.height - 1) < 0.2, true);
    assert.equal(whale.height > BADGE_EMBLEM * 0.8 && whale.height <= BADGE_EMBLEM * 1.1, true);
    assert.equal(whale.width < h.module.HOME_PROFILE_AVATAR_SIZE, true);
  });
}
