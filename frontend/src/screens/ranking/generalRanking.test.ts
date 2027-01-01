import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it, type TestContext } from 'node:test';
import { availableRankings } from '../../features/ranking/fixtures.ts';
import { QUERY_KEYS } from '../../constants/queryKeys.ts';

const require = createRequire(import.meta.url);
const { generalSeasonHarness, sheetMocks, active, coded, INACTIVE, RANKED, SEASON_1, React, act } = require('../../../test/generalSeasonHarness.cjs');

/**
 * 리그 › 랭킹 of a general account: the ranking screen over
 * `/general-seasons/ranking`. Any other read throws in the fixture server.
 */
const PATH = '/general-seasons/ranking';
const QUALIFICATION = '/general-seasons/qualification';
/** A season without a rule; the notice has nothing to say. */
const NO_RULE = { state: 'not_applicable', season: SEASON_1, basis: null, qualified: null, criteria: null, reason: 'FINAL_RANKING_QUALIFICATION_NOT_REQUIRED' };
const SHORT = { state: 'available', season: SEASON_1, basis: 'provisional', asOf: '2027-01-05T03:00:00.000Z',
  criteria: { rule: 'investment', minTradedInstrumentCount: 3, minInvestmentRatio: '0.0500', minInvestmentKrw: '750000.00000000', minTurnoverRatio: null, minRecognizedTurnoverKrw: null },
  tradedInstrumentCount: 1, remainingTradedInstrumentCount: 2, tradedInstrumentRequirementMet: false,
  recognizedTurnoverKrw: null, remainingRecognizedTurnoverKrw: null, turnoverRequirementMet: null, qualified: false };
const CAPTURED = '2027-01-05T03:00:00.000Z';
const row = (rank: number) => ({ ...availableRankings.rankings[0], rank, seasonParticipantId: `entry-${rank}`, userId: `user-${rank}`,
  nickname: `trader-${rank}`, profileImageUrl: null, provisionalTier: rank === 1 ? 'master' : 'gold', finalTier: null, returnRate: `${20 - rank}.5`, capturedAt: CAPTURED });
const ranking = (request: { params: Record<string, string> }, patch: Record<string, unknown> = {}) => {
  const everyone = Array.from({ length: 5 }, (_, index) => row(index + 1));
  const list = everyone;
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
  h.answers[`GET ${QUALIFICATION}`] = options.qualification ?? NO_RULE;
  const Screen = h.load('src/screens/ranking/GeneralRankingScreen.tsx', {
    '../../components/common/InlineBottomSheet': sheetMocks['../../components/common/InlineBottomSheet'],
    '../../components/common/ScreenSheetHost': sheetMocks['../../components/common/ScreenSheetHost'],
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
    assert.deepEqual(h.paths(), ['/general-seasons/current', QUALIFICATION, PATH]);
    assert.deepEqual(h.sent('GET', QUALIFICATION).map((request: any) => request.params), [{ seasonId: 'gs-1' }]);
    assert.equal(h.client.getQueryState(QUERY_KEYS.tradingAccount.generalSeason.qualification('general-account', 'gs-1'))?.status, 'success');
    assert.equal(h.client.getQueryState(QUERY_KEYS.ranking.qualification('gs-1')) === undefined, true, 'never season mode’s entry');
    assert.equal(h.sent('GET', PATH).every((request: any) => request.params.seasonId === 'gs-1'), true);
    const cached = h.client.getQueryCache().getAll().map((entry: any) => entry.queryKey as unknown[]);
    const prefix = QUERY_KEYS.tradingAccount.generalSeason.rankingAll('general-account').join('/');
    const rankings = cached.filter((key: unknown[]) => key.includes('ranking')).map((key: unknown[]) => key.slice(0, 4).join('/'));
    assert.equal(rankings.length >= 2 && rankings.every((key: string) => key === prefix), true, 'no season-mode ranking entry');
    assert.equal(h.insightSeason === undefined, true, '순위 안내 is season mode’s');
  });

  it('draws my card, the podium and the rows with the 시즌 수익률, and no join or reward text', async (t) => {
    const h = await screen(t);
    const text = h.text();
    for (const rank of [1, 2, 3, 4, 5]) assert.equal(h.has(`ranking-item-user-${rank}`), true, String(rank));
    assert.match(text, /시즌 수익률/u);
    assert.match(text, /16,500,000원/u);
    assert.doesNotMatch(text, /참가|보상|상품|상금|수령|신청|자격|초기자본/u);
    await h.press('ranking-item-user-2');
    assert.deepEqual(h.navigated, [['UserSeasonSummary', { userId: 'user-2', general: true }]]);
  });

  it('TOP10 stays on the same published set; friends are ranked in 친구 리그, not here', async (t) => {
    const h = await screen(t);
    assert.equal(h.has('ranking-tab-friends'), false);
    await h.press('ranking-tab-top10');
    const top = h.sent('GET', PATH).at(-1).params;
    assert.deepEqual([top.scope, top.seasonId, top.capturedAt], ['top10', 'gs-1', CAPTURED]);
    assert.deepEqual(h.paths(), ['/general-seasons/current', QUALIFICATION, PATH]);
  });

  it('최종 랭킹 참가 기준: season mode’s notice in the same place, with a general season’s notes', async (t) => {
    const h = await screen(t, { qualification: SHORT, width: 320, fontScale: 2 });
    const hosts = h.renderer.root.findAll((node: any) => typeof node.type === 'string' && typeof node.props.testID === 'string').map((node: any) => node.props.testID);
    const at = (id: string) => hosts.indexOf(id);
    assert.equal(at('ranking-item-user-4') > at('ranking-tabs') && at('ranking-tabs') > at('ranking-qualification-notice') && at('ranking-qualification-notice') > -1, true);
    assert.equal(h.text('ranking-qualification-text'), '최종 랭킹 참가 기준을 아직 충족하지 못했습니다.');
    assert.equal(h.node('ranking-qualification-text').props.numberOfLines === undefined, true, 'wraps whole, never cut');
    await h.press('ranking-qualification-notice');
    assert.equal(h.node('ranking-qualification-sheet').props.title, '최종 랭킹 참가 기준');
    assert.deepEqual(['required', 'current', 'remaining'].map((part) => h.text(`ranking-qualification-instruments-${part}`)), ['3개', '1개', '2개']);
    const body = h.text('ranking-qualification-body');
    for (const part of ['시작 자산의 5%(750,000원)', '이어가기로 가져온 종목은', '초기화한 뒤의 투자만', '최종 순위와 티어를 받습니다.'])
      assert.equal(body.includes(part), true, part);
    assert.doesNotMatch(body, /보상|거래대금/u);
    assert.equal(h.has('ranking-item-user-3'), true, 'everyone’s provisional rank stays');
  });

  it('a failed criteria read shows no notice and leaves the ranking alone', async (t) => {
    const h = await screen(t, { qualification: new Error('Network Error') });
    assert.deepEqual([h.has('ranking-qualification-notice'), h.has('ranking-item-user-1')], [false, true]);
  });

  it('settled below the criteria: 내 순위 names it; nobody qualified: the list says so', async (t) => {
    const settled = { ...SEASON_1, status: 'settled' };
    const h = await screen(t, {}, (request: any) => ranking(request, { season: { ...availableRankings.season, ...settled }, rankType: 'final',
      myRanking: { state: 'unavailable', reason: 'FINAL_RANKING_NOT_QUALIFIED', message: '-' } }));
    assert.equal(h.text('ranking-my-unavailable'), '최종 랭킹 자격 미충족');
    const none = await screen(t, {}, (request: any) => ranking(request, { state: 'unavailable', reason: 'NO_QUALIFIED_PARTICIPANTS', message: '-', rankings: [], rankType: 'final',
      season: { ...availableRankings.season, ...settled }, myRanking: { state: 'unavailable', reason: 'NO_QUALIFIED_PARTICIPANTS', message: '-' } }));
    assert.match(none.text(), /최종 랭킹 참가 기준을 충족한 참가자가 없습니다\./u);
    assert.equal(none.has('ranking-item-user-1'), false);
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

describe('일반시즌 홈·랭킹 동기화 및 집계 시각 UI (시나리오 1~10)', () => {
  const T1 = '2026-12-25T13:35:00.000Z'; // 2026-12-25 22:35 KST
  const T2 = '2026-12-25T13:40:00.000Z'; // 2026-12-25 22:40 KST
  const T3 = '2026-12-25T13:45:00.000Z'; // 2026-12-25 22:45 KST

  function snapshotRanking(
    request: { params: Record<string, string> },
    { capturedAt, myRank, myTier, myReturn = '0.00000000', myTotal = '10001751.00000000', total = 10, leader = 'leader-1' }: {
      capturedAt: string | null; myRank: number; myTier: string; myReturn?: string; myTotal?: string; total?: number; leader?: string;
    },
  ) {
    const rows = Array.from({ length: Math.min(total, 5) }, (_, index) => ({
      ...row(index + 1),
      seasonParticipantId: index + 1 === myRank ? 'entry-me' : `entry-${index + 1}-${capturedAt}`,
      userId: index + 1 === myRank ? 'user-1' : `user-${index + 1}`,
      nickname: index === 0 ? leader : index + 1 === myRank ? 'mic' : `trader-${index + 1}`,
      provisionalTier: index + 1 === myRank ? myTier : 'gold',
      returnRate: index + 1 === myRank ? myReturn : '10.00000000',
      totalAssetKrw: index + 1 === myRank ? myTotal : '11000000.00000000',
      capturedAt: capturedAt ?? T1,
    }));
    return {
      ...structuredClone(availableRankings),
      rankType: 'daily',
      capturedAt,
      season: { ...availableRankings.season, ...SEASON_1 },
      rankings: rows.slice(0, Number(request.params.limit || 50)),
      pagination: { limit: Number(request.params.limit || 50), offset: 0, total, returned: Math.min(rows.length, Number(request.params.limit || 50)), nextOffset: null },
      myRanking: {
        ...availableRankings.myRanking,
        state: 'available',
        seasonParticipantId: 'entry-me',
        rank: myRank,
        provisionalTier: myTier,
        finalTier: null,
        returnRate: myReturn,
        totalAssetKrw: myTotal,
        capturedAt,
      },
    };
  }

  async function mountPaired(t: TestContext, initialCurrent: unknown, rankingAnswer: unknown, extraOptions: Record<string, unknown> = {}) {
    const h = generalSeasonHarness({ current: initialCurrent, ...extraOptions });
    t.after(h.close);
    h.answers[`GET ${PATH}`] = rankingAnswer;
    h.answers[`GET ${QUALIFICATION}`] = NO_RULE;
    const syncModule = h.load('src/features/generalSeason/useGeneralSeason.ts', { './api': h.api });
    const Sync = syncModule.default;
    const HomeGeneralSeason = h.load('src/screens/home/HomeGeneralSeason.tsx').default;
    const HomeAccountContext = h.load('src/screens/home/HomeAccountContext.tsx', {
      '../../features/generalSeason/useGeneralSeason': syncModule,
      '../../components/tradingAccount/AccountSwitcher': { __esModule: true, default: () => null, HomeAccountNotices: () => null },
      '../../components/states/SectionSkeleton': { __esModule: true, default: 'Skeleton' },
      '../../components/states/InlineEmptyState': { __esModule: true, default: 'Empty' },
    });
    const GeneralRanking = h.load('src/screens/ranking/GeneralRankingScreen.tsx', {
      '../../features/generalSeason/useGeneralSeason': syncModule,
      '../../components/common/InlineBottomSheet': sheetMocks['../../components/common/InlineBottomSheet'],
      '../../components/common/ScreenSheetHost': sheetMocks['../../components/common/ScreenSheetHost'],
      '../../features/season/api': { getCurrentSeason: async () => ({}) },
      '../../features/ranking/useRankingInsights': { useRankingInsights: () => [] },
    }).default;
    h.showRanking = extraOptions.showRanking ?? true;
    const HomeProbe = () => {
      const ctx = HomeAccountContext.useHomeAccountContext(h.account);
      return React.createElement(React.Fragment, null,
        React.createElement(HomeAccountContext.HomeTierName, { context: ctx }),
        React.createElement(HomeGeneralSeason, { current: ctx.general.current, onOpenRanking() {}, onOpenEntry() {} }));
    };
    await h.start(() => React.createElement(React.Fragment, null,
      React.createElement(Sync),
      React.createElement(HomeProbe),
      h.showRanking ? React.createElement(GeneralRanking, { navigation: { navigate() {} } }) : null));
    await h.flush();
    return h;
  }

  it('시나리오 1·6: 랭킹 탭에서 최신 순위·티어(3위 Platinum)를 수신하면 홈도 즉시 일치하며 집계 시각만 카드에 표시된다', async (t) => {
    const currentT1 = active({ me: { ...RANKED, entryId: 'entry-me', rank: 2, participantCount: 10, tier: 'diamond', returnRate: '0.00000000', totalAssetKrw: '10000392.00000000', rankingCapturedAt: T1 } });
    const currentT2 = active({ me: { ...RANKED, entryId: 'entry-me', rank: 3, participantCount: 10, tier: 'platinum', returnRate: '0.00000000', totalAssetKrw: '10001751.00000000', rankingCapturedAt: T2 } });
    const h = await mountPaired(t, currentT1, (req: any) => snapshotRanking(req, { capturedAt: T2, myRank: 3, myTier: 'platinum' }), { showRanking: false });
    // Initially on Home: 2위 / 10명, Diamond.
    assert.equal(h.text('home-general-season-rank'), '2위 / 10명');
    assert.equal(h.text('home-tier'), 'Diamond');
    // Server now serves T2 on both endpoints; user switches to Ranking tab.
    h.current = currentT2;
    h.showRanking = true;
    await h.update();
    // Ranking card shows 3위, Platinum, 10,001,751원, and KST 집계 기준 under 총자산 (not repeated on rows).
    assert.equal(h.text('ranking-my-rank'), '#3');
    assert.equal(h.text('ranking-my-tier'), 'Platinum');
    assert.equal(h.text('ranking-my-total'), '10,001,751원');
    assert.match(h.text('ranking-my-captured-at'), /22:40 집계 기준$/u);
    assert.match(h.label('ranking-my-figures'), /10,001,751원.*22:40 집계 기준/u);
    assert.equal(h.text('ranking-item-user-1').includes('집계 기준'), false, 'never repeated per list row');
    // Home is immediately synchronized to 3위 / 10명, Platinum without manual refresh.
    assert.equal(h.text('home-general-season-rank'), '3위 / 10명');
    assert.equal(h.text('home-tier'), 'Platinum');
  });

  it('시나리오 2·5: 홈이 최신 집계(T2)를 먼저 받으면 비활성 랭킹 탭은 백그라운드 호출 없이 대기하다 진입 시 시상대·목록까지 함께 갱신하고, 동일 집계 반복 전환 시 재조회하지 않는다', async (t) => {
    const currentT1 = active({ me: { ...RANKED, entryId: 'entry-me', rank: 3, participantCount: 10, tier: 'platinum', rankingCapturedAt: T1 } });
    const currentT2 = active({ me: { ...RANKED, entryId: 'entry-me', rank: 2, participantCount: 10, tier: 'diamond', rankingCapturedAt: T2 } });
    let snap = { capturedAt: T1, myRank: 3, myTier: 'platinum', leader: 'leader-t1' };
    const h = await mountPaired(t, currentT1, (req: any) => snapshotRanking(req, snap));
    assert.equal(h.text('ranking-my-rank'), '#3');
    assert.equal(h.text('ranking-my-tier'), 'Platinum');
    assert.match(h.text(), /leader-t1/u);

    // User switches away to Home; Home/GeneralSeasonSync receives T2.
    h.focused = false;
    await h.update();
    const rankingReadsBefore = h.sent('GET', PATH).length;
    snap = { capturedAt: T2, myRank: 2, myTier: 'diamond', leader: 'leader-t2' };
    h.current = currentT2;
    await h.client.refetchQueries({ queryKey: QUERY_KEYS.tradingAccount.generalSeason.current('general-account') });
    await h.flush();
    assert.equal(h.text('home-general-season-rank'), '2위 / 10명');
    assert.equal(h.text('home-tier'), 'Diamond');
    assert.equal(h.sent('GET', PATH).length, rankingReadsBefore, 'no background ranking fetch while unfocused');

    // User switches back to Ranking tab → immediately refetches T2, updating card, podium and rows together.
    h.focused = true;
    await h.update();
    assert.equal(h.text('ranking-my-rank'), '#2');
    assert.equal(h.text('ranking-my-tier'), 'Diamond');
    assert.match(h.text(), /leader-t2/u);
    assert.equal(h.text().includes('leader-t1'), false, 'no mixing of T1 list with T2 card');

    // Scenario 5: Switching tabs repeatedly on the same T2 snapshot sends zero extra requests.
    const readsAtT2 = h.sent('GET', PATH).length;
    const currentReadsAtT2 = h.sent('GET', '/general-seasons/current').length;
    for (let i = 0; i < 3; i += 1) {
      h.focused = false; await h.update();
      h.focused = true; await h.update();
    }
    assert.equal(h.sent('GET', PATH).length, readsAtT2);
    assert.equal(h.sent('GET', '/general-seasons/current').length, currentReadsAtT2);
  });

  it('시나리오 3: 순위는 동일해도 참가자 수·티어·수익률이 바뀌면 홈과 랭킹이 일관되게 갱신된다', async (t) => {
    const currentT1 = active({ me: { ...RANKED, entryId: 'entry-me', rank: 3, participantCount: 10, tier: 'platinum', returnRate: '0.00000000', rankingCapturedAt: T1 } });
    const currentT2 = active({ me: { ...RANKED, entryId: 'entry-me', rank: 3, participantCount: 11, tier: 'diamond', returnRate: '1.25000000', rankingCapturedAt: T2 } });
    const h = await mountPaired(t, currentT1, (req: any) => snapshotRanking(req, { capturedAt: T2, myRank: 3, myTier: 'diamond', myReturn: '1.25000000', total: 11 }), { showRanking: false });
    h.current = currentT2;
    h.showRanking = true;
    await h.update();
    assert.equal(h.text('home-general-season-rank'), '3위 / 11명');
    assert.equal(h.text('home-tier'), 'Diamond');
    assert.equal(h.text('home-general-season-rate'), '시즌 수익률 +1.25%');
    assert.equal(h.text('ranking-my-rank'), '#3');
    assert.equal(h.text('ranking-my-tier'), 'Diamond');
    assert.equal(h.text('ranking-my-return'), '+1.25%');
  });

  it('시나리오 4: 먼저 시작된 과거 랭킹 응답(T1)이 최신 응답(T2) 뒤에 도착해도 되돌아가지 않는다', async (t) => {
    let releaseSlow!: (value: unknown) => void;
    let calls = 0;
    const h = generalSeasonHarness({ current: active({ me: { ...RANKED, entryId: 'entry-me', rank: 3, tier: 'platinum', rankingCapturedAt: T2 } }) });
    t.after(h.close);
    h.answers[`GET ${QUALIFICATION}`] = NO_RULE;
    h.answers[`GET ${PATH}`] = (req: any) => {
      if (!req.params.capturedAt) {
        calls += 1;
        if (calls === 1) return new Promise((resolve) => { releaseSlow = resolve; });
        return snapshotRanking(req, { capturedAt: T2, myRank: 3, myTier: 'platinum' });
      }
      return snapshotRanking(req, { capturedAt: req.params.capturedAt, myRank: 3, myTier: 'platinum' });
    };
    const syncModule = h.load('src/features/generalSeason/useGeneralSeason.ts', { './api': h.api });
    const GeneralRanking = h.load('src/screens/ranking/GeneralRankingScreen.tsx', {
      '../../features/generalSeason/useGeneralSeason': syncModule,
      '../../components/common/InlineBottomSheet': sheetMocks['../../components/common/InlineBottomSheet'],
      '../../components/common/ScreenSheetHost': sheetMocks['../../components/common/ScreenSheetHost'],
      '../../features/season/api': { getCurrentSeason: async () => ({}) },
      '../../features/ranking/useRankingInsights': { useRankingInsights: () => [] },
    }).default;
    await h.start(() => React.createElement(GeneralRanking, { navigation: { navigate() {} } }));
    const pubKey = QUERY_KEYS.tradingAccount.generalSeason.ranking('general-account', { scope: 'all', seasonId: 'gs-1', rankType: 'daily', limit: 3, offset: 0 });
    // Newer T2 lands in cache before slow T1 finishes.
    h.client.setQueryData(pubKey, snapshotRanking({ params: { limit: '3' } }, { capturedAt: T2, myRank: 3, myTier: 'platinum' }));
    await act(async () => { releaseSlow(snapshotRanking({ params: { limit: '3' } }, { capturedAt: T1, myRank: 2, myTier: 'diamond' })); });
    await h.flush();
    assert.equal(h.client.getQueryData(pubKey).capturedAt, T2);
    assert.equal(h.text('ranking-my-rank'), '#3');
    assert.equal(h.text('ranking-my-tier'), 'Platinum');
  });

  it('시나리오 7: 다른 기기에서 계정 초기화 후 새 집계(+1ms republish)를 받으면 자산 무효화와 새 순위가 함께 반영된다', async (t) => {
    const tReset = '2026-12-25T13:35:00.001Z';
    const currentBefore = active({ me: { ...RANKED, entryId: 'entry-me', rank: 2, participantCount: 10, tier: 'diamond', baselineAt: '2026-12-25T12:00:00.000Z', rankingCapturedAt: T1 } });
    const currentAfterReset = active({ me: { ...RANKED, entryId: 'entry-me', rank: 5, participantCount: 10, tier: 'silver', returnRate: '0.00000000', totalAssetKrw: '10000000.00000000', baselineKrw: '10000000.00000000', baselineAt: '2026-12-25T13:36:00.000Z', baselineReason: 'season_reset', rankingCapturedAt: tReset } });
    const h = await mountPaired(t, currentBefore, (req: any) => snapshotRanking(req, { capturedAt: tReset, myRank: 5, myTier: 'silver', myTotal: '10000000.00000000' }), { showRanking: false });
    h.invalidations.length = 0;
    h.current = currentAfterReset;
    h.showRanking = true;
    await h.update();
    assert.equal(h.text('home-general-season-rank'), '5위 / 10명');
    assert.equal(h.text('home-tier'), 'Silver');
    assert.equal(h.invalidations.includes(QUERY_KEYS.tradingAccount.portfolioAll('general-account').join('/')), true);
    assert.equal(h.invalidations.includes(QUERY_KEYS.tradingAccount.walletsAll('general-account').join('/')), true);
  });

  it('시나리오 9: 동기화 중 일시적 랭킹 조회 실패 시 기존 최신 데이터를 유지하고 무한 재시도하지 않으며 복구 후 갱신한다', async (t) => {
    const currentT2 = active({ me: { ...RANKED, entryId: 'entry-me', rank: 3, tier: 'platinum', rankingCapturedAt: T2 } });
    const currentT3 = active({ me: { ...RANKED, entryId: 'entry-me', rank: 1, tier: 'master', rankingCapturedAt: T3 } });
    let mode: 't2' | 'fail' | 't3' = 't2';
    const h = await mountPaired(t, currentT2, (req: any) => {
      if (mode === 'fail') throw new Error('Network Error');
      return mode === 't3'
        ? snapshotRanking(req, { capturedAt: T3, myRank: 1, myTier: 'master' })
        : snapshotRanking(req, { capturedAt: T2, myRank: 3, myTier: 'platinum' });
    });
    assert.equal(h.text('ranking-my-rank'), '#3');
    // Home moves to T3 while ranking endpoint temporarily fails.
    mode = 'fail';
    const beforeFail = h.sent('GET', PATH).length;
    h.current = currentT3;
    await h.client.refetchQueries({ queryKey: QUERY_KEYS.tradingAccount.generalSeason.current('general-account') });
    await h.flush();
    assert.equal(h.sent('GET', PATH).length, beforeFail + 1, 'exactly one bounded retry, no infinite loop');
    assert.equal(h.text('ranking-my-rank'), '#3', 'last valid T2 standing stays visible during failure');
    // Network recovers and user re-enters the tab → fetches T3 cleanly.
    mode = 't3';
    h.focused = false; await h.update();
    h.focused = true; await h.update();
    assert.equal(h.text('ranking-my-rank'), '#1');
    assert.equal(h.text('ranking-my-tier'), 'Whale');
  });

  it('시나리오 10: 집계 시각은 진행 중인 일반시즌에만 표시되며 누락·최종·특별시즌에서는 숨기고 모든 티어·테마·큰 글자에서 잘리지 않는다', async (t) => {
    // Missing capturedAt on active general season → never invents a fallback time.
    const missing = await screen(t, {}, (req: any) => snapshotRanking(req, { capturedAt: null, myRank: 3, myTier: 'gold' }));
    assert.equal(missing.has('ranking-my-captured-at'), false);

    // Settled (final) general season → hides 집계 기준 and keeps 최종 랭킹 확정.
    const settled = await screen(t, { current: active({ season: { ...SEASON_1, status: 'settled' } }) }, (req: any) => ({
      ...snapshotRanking(req, { capturedAt: T2, myRank: 3, myTier: 'gold' }),
      season: { ...availableRankings.season, ...SEASON_1, status: 'settled' },
      rankType: 'final',
      myRanking: { ...snapshotRanking(req, { capturedAt: T2, myRank: 3, myTier: 'gold' }).myRanking, provisionalTier: null, finalTier: 'gold' },
    }));
    assert.equal(settled.has('ranking-my-captured-at'), false);
    assert.equal(settled.text('ranking-my-settled'), '최종 랭킹 확정');

    // Special season (RankingScreen) → never displays 집계 기준.
    const special = generalSeasonHarness({ mode: 'season' });
    t.after(special.close);
    special.answers['GET /ranking'] = (req: any) => snapshotRanking(req, { capturedAt: T2, myRank: 3, myTier: 'gold' });
    special.answers['GET /ranking/qualification'] = NO_RULE;
    const SpecialScreen = special.load('src/screens/ranking/RankingScreen.tsx', {
      '../../components/common/InlineBottomSheet': sheetMocks['../../components/common/InlineBottomSheet'],
      '../../components/common/ScreenSheetHost': sheetMocks['../../components/common/ScreenSheetHost'],
      '../../features/season/api': { getCurrentSeason: async () => ({ ...SEASON_1, joined: true }) },
      '../../features/ranking/useRankingInsights': { useRankingInsights: () => [] },
    }).default;
    await special.start(() => React.createElement(SpecialScreen, { navigation: { navigate() {} } }));
    assert.equal(special.has('ranking-my-rank'), true);
    assert.equal(special.has('ranking-my-captured-at'), false, 'special season keeps existing UI');

    // All 6 tiers + plain card in light/dark mode at 320px & fontScale 2: wraps cleanly with subordinate emphasis.
    for (const tier of ['bronze', 'silver', 'gold', 'platinum', 'diamond', 'master', null] as const) {
      for (const mode of ['light', 'dark'] as const) {
        const h = generalSeasonHarness({ width: 320, fontScale: 2 });
        t.after(h.close);
        const StandingCard = h.load('src/screens/ranking/StandingCard.tsx', {
          '../../theme/appearance': { useAppearance: () => ({ mode }) },
        }).default;
        await h.start(() => React.createElement(StandingCard, {
          testIDPrefix: 'ranking-my',
          tier,
          rankLabel: '내 순위',
          rank: 3,
          figures: { returnRate: '0', totalAssetKrw: '10001751.00000000' },
          figureLabels: { rate: '시즌 수익률', total: '총자산' },
          figuresFootnote: '12월 25일 22:40 집계 기준',
        }));
        const foot = h.node('ranking-my-captured-at');
        assert.equal(foot !== undefined, true, `${String(tier)}/${mode}`);
        assert.equal(foot.props.numberOfLines === undefined, true, `${String(tier)}/${mode} wraps whole`);
        assert.equal(h.text('ranking-my-captured-at'), '12월 25일 22:40 집계 기준');
        const flat = Object.assign({}, ...[foot.props.style].flat(Infinity).filter(Boolean));
        assert.equal(flat.fontSize < 16, true, `${String(tier)}/${mode} subordinate size`);
        if (tier !== null) {
          assert.equal(typeof flat.color, 'string', `${String(tier)}/${mode} keeps tier foreground`);
          assert.equal(flat.opacity < 1, true, `${String(tier)}/${mode} softer than primary figures`);
        }
      }
    }
  });
});
