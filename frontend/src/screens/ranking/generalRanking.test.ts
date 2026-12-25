import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it, type TestContext } from 'node:test';
import { availableRankings } from '../../features/ranking/fixtures.ts';
import { QUERY_KEYS } from '../../constants/queryKeys.ts';

const require = createRequire(import.meta.url);
const { generalSeasonHarness, active, coded, INACTIVE, RANKED, SEASON_1, React } = require('../../../test/generalSeasonHarness.cjs');

/**
 * 리그 › 랭킹 of a general account: the ranking screen over
 * `/general-seasons/ranking`. Any other read throws in the fixture server.
 */
const PATH = '/general-seasons/ranking';
const CAPTURED = '2027-01-05T03:00:00.000Z';
const row = (rank: number) => ({ ...availableRankings.rankings[0], rank, seasonParticipantId: `entry-${rank}`, userId: `user-${rank}`,
  nickname: `trader-${rank}`, profileImageUrl: null, provisionalTier: rank === 1 ? 'master' : 'gold', finalTier: null, returnRate: `${20 - rank}.5`, capturedAt: CAPTURED });
const ranking = (request: { params: Record<string, string> }, patch: Record<string, unknown> = {}) => {
  const everyone = Array.from({ length: 5 }, (_, index) => row(index + 1));
  const list = request.params.scope === 'friends' ? everyone.slice(0, 2) : everyone;
  return { ...structuredClone(availableRankings), rankType: 'daily', capturedAt: CAPTURED, season: { ...availableRankings.season, ...SEASON_1 },
    rankings: list.slice(0, Number(request.params.limit)),
    pagination: { limit: Number(request.params.limit), offset: 0, total: list.length, returned: list.length, nextOffset: null },
    myRanking: { ...availableRankings.myRanking, rank: 3, seasonParticipantId: 'entry-3', returnRate: '17.5', totalAssetKrw: '16500000.00000000', provisionalTier: 'gold', capturedAt: CAPTURED },
    ...patch };
};

async function screen(t: TestContext, options: Record<string, unknown> = {}, answer: unknown = ranking) {
  const h = generalSeasonHarness(options);
  t.after(h.close);
  h.answers[`GET ${PATH}`] = answer;
  const Screen = h.load('src/screens/ranking/GeneralRankingScreen.tsx', {
    // Season mode's own reads: a general season must never make one.
    '../../features/season/api': { getCurrentSeason: async () => { h.requests.push({ method: 'GET', path: '/seasons/current', params: {} }); return {}; } },
    '../../features/ranking/useRankingInsights': { useRankingInsights: (input: any) => { h.insightSeason = input.season; return []; } },
  }).default;
  h.navigated = [];
  await h.start(() => React.createElement(Screen, { navigation: { navigate: (...args: unknown[]) => h.navigated.push(args) } }));
  await h.flush();
  h.paths = () => [...new Set(h.requests.map((request: any) => request.path))].sort();
  return h;
}

describe('일반모드 시즌 랭킹', () => {
  it('reads only the general season’s endpoints, under its own cache keys', async (t) => {
    const h = await screen(t);
    assert.deepEqual(h.paths(), ['/general-seasons/current', PATH]);
    assert.equal(h.sent('GET', PATH).every((request: any) => request.params.seasonId === 'gs-1'), true);
    const cached = h.client.getQueryCache().getAll().map((entry: any) => entry.queryKey as unknown[]);
    const prefix = QUERY_KEYS.tradingAccount.generalSeason.rankingAll('general-account').join('/');
    const rankings = cached.filter((key: unknown[]) => key.includes('ranking')).map((key: unknown[]) => key.slice(0, 4).join('/'));
    assert.equal(rankings.length >= 2 && rankings.every((key: string) => key === prefix), true, 'no season-mode ranking entry');
    assert.equal(h.insightSeason === undefined, true, '순위 안내 is season mode’s');
  });

  it('draws my card, the podium and the rows with the 시즌 수익률, and no join, reward or qualification text', async (t) => {
    const h = await screen(t);
    const text = h.text();
    for (const rank of [1, 2, 3, 4, 5]) assert.equal(h.has(`ranking-item-user-${rank}`), true, String(rank));
    assert.match(text, /시즌 수익률/u);
    assert.match(text, /16,500,000원/u);
    assert.doesNotMatch(text, /참가|보상|상품|상금|수령|신청|자격|초기자본/u);
    await h.press('ranking-item-user-2');
    assert.deepEqual(h.navigated, [['UserSeasonSummary', { userId: 'user-2', general: true }]]);
  });

  it('친구 and TOP10 stay on the same published set', async (t) => {
    const h = await screen(t);
    await h.press('ranking-tab-friends');
    const friends = h.sent('GET', PATH).at(-1).params;
    assert.deepEqual([friends.scope, friends.seasonId, friends.capturedAt], ['friends', 'gs-1', CAPTURED]);
    assert.deepEqual(h.paths(), ['/general-seasons/current', PATH]);
  });

  it('while the season settles nothing is shown as a rank', async (t) => {
    const h = await screen(t, { current: active({ state: 'settling', season: { ...SEASON_1, status: 'ended' }, reset: null,
      me: { ...RANKED, state: 'preparing', reason: 'SEASON_SETTLING', rank: null, tier: null, returnRate: null } }) },
    (request: any) => ranking(request, { state: 'unavailable', reason: 'SEASON_SETTLING', message: '-', rankings: [], myRanking: { state: 'unavailable', reason: 'SEASON_SETTLING', message: '-' } }));
    assert.equal(h.has('ranking-item-user-1'), false);
    assert.match(h.text(), /시즌 결과를 집계하고 있습니다\./u);
    assert.doesNotMatch(h.text(), /최종 랭킹 확정|#\d/u);
  });

  it('an account that is not ranked sees why on its own card', async (t) => {
    const h = await screen(t, { current: active({ me: { ...RANKED, state: 'unranked', reason: 'BASELINE_NOT_POSITIVE', rank: null, tier: null, returnRate: null } }) },
      (request: any) => ranking(request, { myRanking: { state: 'unavailable', reason: 'BASELINE_NOT_POSITIVE', message: '-' } }));
    assert.match(h.text(), /시작 자산이 0원 이하라 순위에서 빠졌어요/u);
    assert.equal(h.has('ranking-item-user-1'), true, 'the others are still ranked');
  });

  it('a set replaced between pages is read again from the top instead of failing', async (t) => {
    let refused = 0;
    const h = await screen(t, {}, (request: any) => {
      if (request.params.capturedAt && refused === 0) { refused += 1; throw coded(409, 'RANKING_SNAPSHOT_CHANGED'); }
      return ranking(request);
    });
    await h.flush(20);
    assert.equal(refused, 1);
    assert.equal(h.has('ranking-item-user-1'), true);
  });

  it('without a season the screen asks for no ranking', async (t) => {
    const h = await screen(t, { current: INACTIVE });
    assert.deepEqual(h.paths(), ['/general-seasons/current']);
    assert.equal(h.has('ranking-item-user-1'), false);
  });

  it('a failed season read can be retried from the screen', async (t) => {
    const h = await screen(t, { current: new Error('Network Error') });
    assert.equal(h.sent('GET', PATH).length, 0);
    assert.match(h.text(), /다시 시도/u);
  });
});

describe('유저 시즌 요약 from a general season row', () => {
  const summary = { state: 'available', user: { id: 'user-2', nickname: 'trader-2', profileImageUrl: null },
    season: { ...SEASON_1, rank: 2, provisionalTier: 'gold', finalTier: null, percentile: '40', returnRate: '18.5', totalAssetKrw: '11850000.00000000', maxDrawdown: '0', totalFillCount: 4 },
    portfolioAccess: 'unavailable', portfolio: null };
  const relation = { userId: 'user-2', relationship: 'none', requestId: null };
  async function open(t: TestContext) {
    const h = generalSeasonHarness();
    t.after(h.close);
    h.answers['GET /general-seasons/users/user-2/summary'] = summary;
    h.answers['GET /friends/relationships/user-2'] = relation;
    const Screen = h.load('src/screens/ranking/UserSeasonSummaryScreen.tsx', {
      '@react-navigation/native': { useIsFocused: () => true, useFocusEffect() {}, NavigationContext: React.createContext(undefined) },
      '../../features/friends/api': h.ui.load('src/features/friends/api.ts', { '../../services/api/client': h.transport }),
      '../../features/friends/cache': h.ui.load('src/features/friends/cache.ts'),
      '../../features/tradingAccount/tradingAccountContextRef': { useOptionalTradingAccount: () => ({ selectedAccountId: 'general-account' }) },
    }).default;
    await h.start(() => React.createElement(Screen, { route: { params: { userId: 'user-2', general: true } }, navigation: { navigate() {} } }));
    return h;
  }
  it('reads the general season’s summary and never offers the holdings', async (t) => {
    const h = await open(t);
    assert.equal(h.sent('GET', '/general-seasons/users/user-2/summary').length, 1);
    assert.equal(h.requests.some((request: any) => /season-summary|portfolio/u.test(request.path)), false);
    assert.match(h.text('user-summary-card'), /trader-2/u);
    assert.match(h.text('user-summary-card'), /시즌 수익률/u);
    assert.doesNotMatch(h.text(), /보유 종목|포트폴리오/u);
  });
});
