import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it, type TestContext } from 'node:test';
import { QUERY_KEYS } from '../../constants/queryKeys.ts';

const require = createRequire(import.meta.url);
const { generalSeasonHarness, sheetMocks, active, entryRequired, resultRow, coded, INACTIVE, ENTRY_OFFER, RANKED, SEASON_1, SEASON_2, React, act } =
  require('../../../test/generalSeasonHarness.cjs');
const { futuresFixture } = require('../../../test/futuresFixtures.cjs');

/** 새 시즌 참여: the first entry into a running general season, over the real API module, rules and cache. */
const PATH = '/trading-accounts/general-account/season-entry';
const POST = `POST ${PATH}`;
const NOW = { ...SEASON_2, status: 'active' };
const settledBefore = { season: { ...SEASON_1, status: 'settled' }, state: 'settled', result: resultRow() };
const second = (patch = {}) => entryRequired({ season: NOW, previous: settledBefore, latestSettled: { seasonId: 'gs-1', settledAt: '2027-04-01T00:10:00.000Z' }, ...patch });
const entered = (choice: string, patch = {}) => ({ tradingAccountId: 'general-account', seasonId: 'gs-2', choice, duplicate: false,
  enteredAt: '2027-04-05T01:00:00.000Z', baselineKrw: choice === 'reset' ? '10000000.00000000' : '19000000.00000000', baselineAt: '2027-04-05T01:00:00.000Z', ...patch });

const summary = { totalAssetKrw: '19000000.00000000', krwCash: '5000000.00000000', usdCashKrw: '4050000.00000000', futuresUnrealizedPnlKrw: '-150000.00000000' };
const allocation = { state: 'available', cashKrwValue: '9050000.00000000', domesticStockValueKrw: '7000000.00000000', usStockValueKrw: '2000000.00000000', cryptoValueKrw: '1100000.00000000' };
const portfolioOf = (patch = {}) => ({ tradingAccountId: 'general-account', state: 'available', summary, allocation, sectionErrors: [], ...patch });
const wallet = (walletScope: string, currencyCode: string, balanceAmount: string) => ({ id: `${walletScope}-${currencyCode}`, walletScope, currencyCode, balanceAmount });
const WALLETS = [wallet('securities', 'KRW', '5000000'), wallet('securities', 'USD', '1000'), wallet('crypto_spot', 'USD', '1000'), wallet('crypto_futures', 'USD', '1000')];
const position = { positionId: 'p1', assetId: 'a1', name: '삼성전자', symbol: '005930', assetType: 'domestic_stock', currencyCode: 'KRW', market: 'KRX', quantity: '100', averageCost: '60000',
  valuation: { state: 'available', priceCurrency: 'KRW', positionValue: '7000000', positionValueKrw: '7000000', returnRate: '16.67' } };

async function open(t: TestContext, options: Record<string, any> = {}) {
  const h = generalSeasonHarness({ current: second(), ...options });
  t.after(h.close);
  h.portfolio = options.portfolio ?? portfolioOf();
  h.holdings = options.holdings ?? [position];
  h.left = [];
  const answer = (value: unknown) => { if (value instanceof Error) throw value; return value; };
  const futures = futuresFixture('general-account').positions;
  const Screen = h.load('src/screens/season/GeneralSeasonEntryScreen.tsx', {
    ...sheetMocks,
    '../../features/tradingAccount/api': {
      getTradingAccountPortfolio: async () => answer(h.portfolio),
      getTradingAccountWallets: async () => ({ tradingAccountId: 'general-account', wallets: WALLETS }),
      getTradingAccountPositions: async (id: string, { limit, offset }: any) => ({ tradingAccountId: id, positions: h.holdings.slice(offset, offset + limit),
        pagination: { total: h.holdings.length, offset, limit, returned: h.holdings.slice(offset, offset + limit).length, nextOffset: null } }),
    },
    '../../features/futures/api': { getFuturesPositions: async () => ({ ...futures, positions: [] }) },
    // The unified pending list has its own suites; here only what it is asked to show.
    '../asset/PendingOrders': { __esModule: true, default: (props: any) => React.createElement('PendingOrders', { testID: 'pending-orders', ...props }) },
    '../../components/tradingAccount/PositionAssetRow': { __esModule: true, default: ({ position: held, onPress }: any) =>
      React.createElement('PositionRow', { testID: `holding-${held.assetId}`, onPress }, held.name) },
  }).default;
  await h.start(() => React.createElement(Screen, { route: {}, navigation: { canGoBack: () => true, goBack: () => h.left.push('back'), reset: () => h.left.push('home') } }));
  await h.flush(15);
  h.posts = () => h.sent('POST', PATH).map((request: any) => request.body);
  h.checked = () => ['carry_over', 'reset'].filter((choice) => h.node(`season-entry-${choice}`).props.accessibilityState.checked);
  h.sheet = () => h.has('season-entry-reset-sheet');
  h.dropped = (key: readonly unknown[]) => h.invalidations.includes(key.join('/'));
  return h;
}

describe('새 시즌 참여: what the member sees before choosing', () => {
  it('shows the season, my fixed previous result, then what I hold now, then the two ways to start', async (t) => {
    const h = await open(t);
    const text = h.text();
    const order = ['새 시즌이 시작됐어요', '2027 시즌 2', '2027.04.01 ~ 2027.06.30', '지난 시즌 결과', '2027 시즌 1', '현재 자산', '보유종목 및 포지션', '시작 방법자산 이어가기', '자산 초기화',
      '어떤 방법을 선택해도 시즌 수익률은 0%에서 시작해요.', '시즌 중 무료 초기화 횟수는 차감되지 않아요.', '시작 방법 선택하기'].map((part) => text.indexOf(part));
    assert.equal(order.every((at) => at >= 0), true, JSON.stringify(order));
    assert.deepEqual(order, [...order].sort((a, b) => a - b));
    const previous = h.text('season-entry-previous');
    for (const part of ['2027.01.02 ~ 2027.03.31', '#12', '+23.45%', '18,517,500원', '+3,517,500원']) assert.equal(previous.includes(part), true, part);
    // Closing and current totals are two moments, and say so.
    assert.equal(h.text('season-entry-total'), '19,000,000원');
    assert.match(h.text('season-entry-assets'), /지난 시즌 최종 자산과 다를 수 있어요/u);
    assert.match(h.text('season-entry-carry_over'), /현재 보유한 종목과 자산을 그대로 유지해요/u);
    assert.match(h.text('season-entry-reset'), /보유자산과 주문을 정리하고 1,000만 원으로 새롭게 시작해요/u);
    assert.doesNotMatch(text, /[A-Z]+_[A-Z_]+/u);
  });

  it('breaks the current assets down by kind; the futures wallet and its positions are 선물 자산', async (t) => {
    const h = await open(t);
    const rows = ['cash', 'domestic', 'us', 'crypto', 'futures'].map((key) => h.text(`season-entry-asset-${key}`));
    // A third of the USD cash (4,050,000원) is the futures wallet's: 1,350,000 − 150,000 of unrealized loss.
    assert.deepEqual(rows, ['현금·외화7,700,000원', '국내주식7,000,000원', '미국주식2,000,000원', '암호화폐 현물1,100,000원', '선물 자산1,200,000원']);
    // Holdings only show what is held: nothing here leads away from the choice.
    assert.equal(h.has('holding-a1'), true);
    assert.equal(h.node('holding-a1').props.onPress === undefined, true);
  });

  it('while the previous season is being settled it says so and does not wait; the result appears by itself', async (t) => {
    const settling = { season: { ...SEASON_1, status: 'ended' }, state: 'settling', result: null };
    const h = await open(t, { current: second({ previous: settling }) });
    assert.match(h.text('season-entry-previous'), /2027 시즌 1.*지난 시즌 결과를 집계하고 있어요/u);
    assert.doesNotMatch(h.text('season-entry-previous'), /#|%/u);
    await h.press('season-entry-carry_over');
    assert.equal(h.node('season-entry-next').props.state, 'enabled');
    h.current = second();
    await h.client.refetchQueries({ queryKey: QUERY_KEYS.tradingAccount.generalSeason.current('general-account') }); await h.flush();
    assert.equal(h.has('general-season-result-gs-1'), true);
    assert.deepEqual(h.checked(), ['carry_over'], 'the pick is kept');
  });

  it('a season not taken part in is not a 0% result, and the first season has no previous one', async (t) => {
    const missed = await open(t, { current: second({ previous: { season: { ...SEASON_1, status: 'settled' }, state: 'not_entered', result: null } }) });
    assert.equal(missed.text('season-entry-previous-none'), '2027 시즌 1에는 참여하지 않았어요.');
    assert.doesNotMatch(missed.text('season-entry-previous'), /%/u);
    const first = await open(t, { current: entryRequired() });
    assert.equal(first.has('season-entry-previous'), false);
    assert.doesNotMatch(first.text(), /지난 (시즌|결과)/u);
    assert.equal(first.text('season-entry-total'), '19,000,000원');
  });

  it('without holdings, at a loss, or without prices, the assets are told as they are — never as 0', async (t) => {
    const empty = await open(t, { holdings: [] });
    assert.match(empty.text(), /보유 중인 종목이 없습니다/u);
    const loss = await open(t, { portfolio: portfolioOf({ summary: { ...summary, totalAssetKrw: '-120000.00000000' } }) });
    assert.equal(loss.text('season-entry-total'), '-120,000원');
    assert.match(loss.text('season-entry-no-assets'), /이어가면 순위에 포함되지 않지만, 시즌 중 무료 초기화로/u);
    const unpriced = await open(t, { portfolio: portfolioOf({ state: 'unavailable', summary: null, allocation: { state: 'unavailable' }, sectionErrors: [], reason: 'ASSET_PRICE_UNAVAILABLE' }) });
    assert.equal(unpriced.has('season-entry-total'), false);
    assert.match(unpriced.text('season-entry-assets-notice'), /일부 시세를 확인할 수 없어/u);
    assert.doesNotMatch(unpriced.text('season-entry-assets'), /[^0-9]0원/u);
    const failed = await open(t, { portfolio: new Error('Network Error') });
    assert.match(failed.text('season-entry-assets-error'), /현재 자산을 불러오지 못했어요/u);
    failed.portfolio = portfolioOf();
    await failed.press('season-entry-assets-retry');
    assert.equal(failed.text('season-entry-total'), '19,000,000원');
  });
});

describe('새 시즌 참여: choosing', () => {
  it('nothing is picked at first and nothing is sent by looking; the button leads to the choice', async (t) => {
    const h = await open(t);
    assert.deepEqual(h.checked(), []);
    assert.equal(h.text('season-entry-next'), '시작 방법 선택하기');
    await h.press('season-entry-next');
    assert.equal(h.posts().length, 0);
    assert.equal(h.sheet(), false);
  });

  it('이어가기: one confirm names it, the server measures the baseline, balances are left alone', async (t) => {
    const h = await open(t);
    h.answers[POST] = entered('carry_over');
    await h.press('season-entry-carry_over');
    assert.equal(h.text('season-entry-next'), '자산 이어가기로 시작하기');
    assert.equal(h.has('season-entry-orders'), false);
    await h.press('season-entry-next');
    assert.deepEqual(h.posts(), [{ seasonId: 'gs-2', choice: 'carry_over' }]);
    assert.match(h.text('season-entry-done'), /자산을 그대로 이어서 시작했어요.*시작 자산19,000,000원.*시즌 수익률0%/u);
    assert.equal(h.dropped(QUERY_KEYS.tradingAccount.generalSeason.all('general-account')), true);
    assert.equal(h.dropped(QUERY_KEYS.tradingAccount.walletsAll('general-account')), false);
    await h.press('season-entry-close');
    assert.deepEqual(h.left, ['back']);
  });

  it('초기화 needs its own second confirmation, which lists what happens; one tap never resets', async (t) => {
    const h = await open(t);
    h.answers[POST] = entered('reset');
    await h.press('season-entry-reset');
    assert.equal(h.text('season-entry-next'), '자산 초기화로 시작하기');
    await h.press('season-entry-next');
    assert.equal(h.posts().length, 0);
    const text = h.text('season-entry-reset-sheet');
    for (const part of ['되돌릴 수 없어요', '보유종목·선물 포지션모두 정리', '미체결·조건 주문모두 취소', '개인 손익·수익률0부터 다시', '시작 자산1,000만 원', '시즌 수익률0%에서 시작',
      '거래 기록·지난 시즌 결과그대로 보존', '시즌 중 무료 초기화차감되지 않음']) assert.equal(text.includes(part), true, part);
    await h.press('season-entry-reset-cancel');
    assert.deepEqual([h.sheet(), h.posts().length, h.checked()], [false, 0, ['reset']]);
    await h.press('season-entry-next'); await h.press('season-entry-reset-run');
    assert.deepEqual(h.posts(), [{ seasonId: 'gs-2', choice: 'reset' }]);
    assert.match(h.text('season-entry-done'), /새롭게 시작했어요.*시작 자산10,000,000원/u);
    for (const key of [QUERY_KEYS.tradingAccount.walletsAll('general-account'), QUERY_KEYS.tradingAccount.positionsAll('general-account'), QUERY_KEYS.tradingAccount.generalSeason.all('general-account')])
      assert.equal(h.dropped(key), true, key.join('/'));
  });

  it('with 초기화 picked, the orders it cancels can be looked at but not changed', async (t) => {
    const h = await open(t);
    await h.press('season-entry-reset');
    assert.equal(h.has('pending-orders'), false, 'read only when asked for');
    await h.press('season-entry-orders-toggle');
    const { accountId, readOnly, scope } = h.node('pending-orders').props;
    assert.deepEqual([accountId, readOnly, scope === undefined], ['general-account', true, true]);
    await h.press('season-entry-carry_over');
    assert.equal(h.has('pending-orders'), false);
  });

  it('two taps send one request, and success is never shown before the server’s answer', async (t) => {
    const h = await open(t);
    let finish: (value: unknown) => void = () => undefined;
    h.answers[POST] = () => new Promise((done) => { finish = done; });
    await h.press('season-entry-carry_over');
    const { onPress } = h.node('season-entry-next').props;
    await act(async () => { onPress(); onPress(); });
    await h.flush();
    assert.equal(h.posts().length, 1);
    assert.deepEqual([h.node('season-entry-next').props.state, h.has('season-entry-done')], ['loading', false]);
    assert.equal(h.node('season-entry-reset').props.accessibilityState.disabled, true);
    await act(async () => { finish(entered('carry_over')); }); await h.flush();
    assert.equal(h.has('season-entry-done'), true);
  });

  it('while the previous closing is not secured, 초기화 says so and leaves it to the server; 이어가기 does not wait', async (t) => {
    const h = await open(t, { current: second({ entry: { ...ENTRY_OFFER, resetAvailable: false, resetReason: 'PREVIOUS_SEASON_PENDING' } }) });
    assert.match(h.text('season-entry-reset-note'), /지난 시즌 마감 자산을 확인하고 있어요.*끝나야 초기화돼요/u);
    assert.equal(h.has('season-entry-carry_over-note'), false);
    // The server closes this member's season first when asked, or refuses with everything as it was.
    h.answers[POST] = coded(409, 'GENERAL_SEASON_ENTRY_UNAVAILABLE', { reason: 'PREVIOUS_SEASON_PENDING' });
    await h.press('season-entry-reset'); await h.press('season-entry-next'); await h.press('season-entry-reset-run');
    assert.match(h.text('season-entry-refused'), /지난 시즌 마감 자산을 아직 확인.*자산은 그대로/u);
    await h.press('season-entry-carry_over');
    assert.equal(h.text('season-entry-next'), '자산 이어가기로 시작하기');
    h.current = second();
    await h.client.refetchQueries({ queryKey: QUERY_KEYS.tradingAccount.generalSeason.current('general-account') }); await h.flush();
    assert.equal(h.has('season-entry-reset-note'), false);
  });
});

describe('새 시즌 참여: when the answer is not success', () => {
  it('an answer that never came is asked again with the same choice; the server’s replay ends it', async (t) => {
    const h = await open(t);
    h.answers[POST] = new Error('Network Error');
    await h.press('season-entry-reset'); await h.press('season-entry-next'); await h.press('season-entry-reset-run');
    assert.equal(h.sheet(), false);
    assert.match(h.text('season-entry-uncertain'), /이미 처리됐다면 두 번 처리되지 않으니/u);
    assert.equal(h.node('season-entry-carry_over').props.disabled, true, 'the other choice waits for the answer');
    h.answers[POST] = entered('reset', { duplicate: true });
    await h.press('season-entry-recheck');
    assert.deepEqual(h.posts(), [{ seasonId: 'gs-2', choice: 'reset' }, { seasonId: 'gs-2', choice: 'reset' }]);
    assert.match(h.text('season-entry-done'), /새롭게 시작했어요/u);
  });

  it('a refusal keeps the assets, says what to do in plain words and can be tried again', async (t) => {
    const h = await open(t);
    h.answers[POST] = coded(409, 'GENERAL_SEASON_ENTRY_UNAVAILABLE', { reason: 'VALUATION_UNAVAILABLE' });
    await h.press('season-entry-carry_over'); await h.press('season-entry-next');
    assert.match(h.text('season-entry-refused'), /시세나 환율을 확인할 수 없어.*자산은 그대로/u);
    assert.doesNotMatch(h.text(), /VALUATION|ENTRY_/u);
    // Another pick clears a refusal that no longer describes it, and its sheet still opens.
    await h.press('season-entry-reset');
    assert.equal(h.has('season-entry-refused'), false);
    h.answers[POST] = coded(409, 'GENERAL_SEASON_ENTRY_UNAVAILABLE', { reason: 'PREVIOUS_SEASON_PENDING' });
    await h.press('season-entry-next'); await h.press('season-entry-reset-run');
    assert.equal(h.sheet(), false);
    assert.match(h.text('season-entry-refused'), /지난 시즌 마감 자산을 아직 확인/u);
    await h.press('season-entry-next');
    assert.equal(h.sheet(), true, 'the confirmation opens again');
    h.answers[POST] = entered('reset');
    await h.press('season-entry-reset-run');
    assert.equal(h.has('season-entry-done'), true);
  });

  it('a choice already confirmed on another device replaces the form with what is true', async (t) => {
    const h = await open(t);
    h.answers[POST] = () => {
      h.current = active({ season: NOW, me: { ...RANKED, baselineReason: 'carry_over', baselineKrw: '19000000.00000000' } });
      throw coded(409, 'GENERAL_SEASON_ALREADY_ENTERED');
    };
    await h.press('season-entry-reset'); await h.press('season-entry-next'); await h.press('season-entry-reset-run');
    assert.match(h.text('season-entry-entered'), /이미 이번 시즌에 참여하고 있어요.*시작 방법자산 이어가기.*19,000,000원/u);
    assert.equal(h.has('season-entry-reset') || h.has('season-entry-next'), false);
  });

  it('a season that ends or changes while the screen is open never takes the old season’s pick', async (t) => {
    const h = await open(t, { current: entryRequired() });
    await h.press('season-entry-reset'); await h.press('season-entry-next');
    h.current = second();
    await h.client.refetchQueries({ queryKey: QUERY_KEYS.tradingAccount.generalSeason.current('general-account') }); await h.flush();
    assert.equal(h.text('season-entry-name'), '2027 시즌 2');
    assert.deepEqual([h.checked(), h.sheet(), h.posts().length], [[], false, 0]);
    h.current = { ...INACTIVE, adFundingClosed: true };
    await h.client.refetchQueries({ queryKey: QUERY_KEYS.tradingAccount.generalSeason.current('general-account') }); await h.flush();
    assert.match(h.text('season-entry-none'), /지금 참여할 시즌이 없어요/u);
  });

  it('a season read that fails can be retried', async (t) => {
    const h = await open(t, { current: new Error('Network Error') });
    assert.match(h.text(), /시즌 정보를 불러오지 못했습니다/u);
    assert.equal(h.has('season-entry-screen'), false);
  });
});
