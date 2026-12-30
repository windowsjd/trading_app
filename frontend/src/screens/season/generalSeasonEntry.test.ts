import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it, type TestContext } from 'node:test';
import { QUERY_KEYS } from '../../constants/queryKeys.ts';

const require = createRequire(import.meta.url);
const { generalSeasonHarness, sheetMocks, active, entryRequired, resultRow, coded, INACTIVE, ENTRY_OFFER, RANKED, SEASON_1, SEASON_2, React, act } =
  require('../../../test/generalSeasonHarness.cjs');
const { futuresFixture } = require('../../../test/futuresFixtures.cjs');

/**
 * 새 시즌 참여: the first entry into a running general season, over the real API module, rules and cache.
 * Numbers in the names (01–11) are the screens of docs/design/season-entry.
 */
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
const wallet = (walletScope: string, currencyCode: string, balanceAmount: string, reservedAmount = '0.00000000') =>
  ({ id: `${walletScope}-${currencyCode}`, walletScope, currencyCode, balanceAmount, reservedAmount });
const WALLETS = [wallet('securities', 'KRW', '5000000'), wallet('securities', 'USD', '1000'), wallet('crypto_spot', 'USD', '1000'), wallet('crypto_futures', 'USD', '1000')];
const position = { positionId: 'p1', assetId: 'a1', name: '삼성전자', symbol: '005930', assetType: 'domestic_stock', currencyCode: 'KRW', market: 'KRX', quantity: '100', averageCost: '60000',
  valuation: { state: 'available', priceCurrency: 'KRW', positionValue: '7000000', positionValueKrw: '7000000', returnRate: '16.67' } };

/** An account as it was opened: ten million won in the KRW securities wallet, nothing anywhere else. */
const START_WALLETS = [wallet('securities', 'KRW', '10000000.00000000'), wallet('securities', 'USD', '0.00000000'), wallet('crypto_spot', 'USD', '0.00000000'), wallet('crypto_futures', 'USD', '0.00000000')];
const page = (rows: unknown[]) => ({ limit: 100, offset: 0, total: rows.length, returned: rows.length, nextOffset: null });

async function open(t: TestContext, options: Record<string, any> = {}) {
  const h = generalSeasonHarness({ current: second(), ...options });
  t.after(h.close);
  h.portfolio = options.portfolio ?? portfolioOf();
  h.holdings = options.holdings ?? [position];
  h.left = [];
  h.ui.reduced = !!options.reduced;
  const answer = (value: unknown) => { if (value instanceof Error) throw value; return value; };
  // What the account holds beyond its wallets, by source: nothing unless a test says so; an Error is a read that fails.
  const sources: Record<string, any> = options.sources ?? {};
  h.reads = [];
  const rows = (name: string) => async () => { h.reads.push(name); return answer(sources[name] ?? []) as any[]; };
  const list = (name: string, key: string) => async (id: string) => { const found = await rows(name)(); return { tradingAccountId: id, capabilities: {}, [key]: found, pagination: page(found) }; };
  const futures = futuresFixture('general-account').positions;
  const Screen = h.load('src/screens/season/GeneralSeasonEntryScreen.tsx', {
    ...sheetMocks,
    '../../features/tradingAccount/api': {
      getTradingAccountPortfolio: async () => answer(h.portfolio),
      getTradingAccountWallets: async () => ({ tradingAccountId: 'general-account', wallets: await (options.wallets instanceof Function ? options.wallets() : answer(options.wallets ?? WALLETS)) }),
      getTradingAccountPositions: async (id: string, { limit, offset }: any) => ({ tradingAccountId: id, positions: h.holdings.slice(offset, offset + limit),
        pagination: { total: h.holdings.length, offset, limit, returned: h.holdings.slice(offset, offset + limit).length, nextOffset: null } }),
      getTradingAccountOrders: list('orders', 'orders'),
    },
    '../../features/futures/api': {
      getFuturesPositions: async () => ({ ...futures, positions: await rows('futuresPositions')() }),
      getFuturesLimitOrders: list('futuresLimits', 'orders'),
      getFuturesConditionalEntries: list('futuresConditionals', 'entries'),
    },
    '../../features/futures/tpSlApi': { getFuturesTpSlSettings: list('futuresTpSl', 'settings') },
    '../../features/conditional/conditionalBuyApi': { getConditionalBuyOrders: list('conditionalBuys', 'conditionalOrders') },
    '../../features/conditional/conditionalSellApi': { getConditionalSellOrders: async (id: string, { kind }: any) => list(kind === 'condition' ? 'conditionalSells' : 'protections', 'conditionalOrders')(id) },
    '../../features/conditional/entryTpSlApi': { getAccountEntryTpSlPlans: list('entryPlans', 'plans') },
    '../../features/conditional/api': { getPendingProtections: list('oco', 'groups') },
    // The unified pending list has its own suites; here only what it is asked to show.
    '../asset/PendingOrders': { __esModule: true, default: (props: any) => React.createElement('PendingOrders', { testID: 'pending-orders', ...props }) },
    '../../components/tradingAccount/PositionAssetRow': { __esModule: true, default: ({ position: held, onPress }: any) =>
      React.createElement('PositionRow', { testID: `holding-${held.assetId}`, onPress }, held.name) },
  }).default;
  const navigation = {
    canGoBack: () => options.root !== true, goBack: () => h.left.push('back'), reset: (state: any) => h.left.push(['reset', state.routes[0].params.screen]),
    navigate: (route: string, params: any, extra: any) => h.left.push([route, params.screen, params.params.screen, extra.pop]),
    dispatch: (action: any) => h.left.push(['dispatched', action.type]),
  };
  await h.start(() => React.createElement(Screen, { route: {}, navigation }));
  await h.flush(15);
  h.posts = () => h.sent('POST', PATH).map((request: any) => request.body);
  h.checked = () => ['carry_over', 'reset'].filter((choice) => h.node(`season-entry-${choice}`).props.accessibilityState.checked);
  h.sheet = () => h.has('season-entry-reset-sheet');
  h.dropped = (key: readonly unknown[]) => h.invalidations.includes(key.join('/'));
  /** Which of the screens is up. */
  h.shown = () => ['opening', 'screen', 'start', 'intro', 'done', 'entered', 'none', 'loading'].filter((id) => h.has(`season-entry-${id}`)).join();
  h.reread = async () => { await h.client.refetchQueries({ queryKey: QUERY_KEYS.tradingAccount.generalSeason.current('general-account') }); await h.flush(); };
  /** Past the double tap a confirmation ignores just after it comes up. */
  h.settle = () => h.flush(110);
  h.confirmReset = async () => { await h.press('season-entry-reset'); await h.press('season-entry-next'); await h.settle(); await h.press('season-entry-reset-run'); };
  return h;
}
/** Past the opening, on the choice (02). */
async function choose(t: TestContext, options: Record<string, any> = {}) {
  const h = await open(t, options);
  await h.press('season-entry-next');
  assert.equal(h.shown(), 'screen');
  return h;
}
/** The first season for an account nobody has touched. */
const untouched = (patch: Record<string, any> = {}) => ({ current: entryRequired(), wallets: START_WALLETS, holdings: [], ...patch });

describe('새 시즌 참여: the opening', () => {
  it('07 shows the season and my fixed previous result, and confirms nothing', async (t) => {
    const h = await open(t);
    assert.equal(h.shown(), 'opening');
    const text = h.text();
    const order = ['2027 시즌 2', '2027.04.01 ~ 06.30', '2027 시즌 1 최종 결과', 'Gold 12위', '시즌 수익률', '+23.45%', '최종 자산', '18,517,500원', '시작 방법 선택하기'].map((part) => text.indexOf(part));
    assert.equal(order.every((at) => at >= 0), true, JSON.stringify(order));
    assert.deepEqual(order, [...order].sort((a, b) => a - b));
    assert.deepEqual([h.has('season-entry-emblem-gold'), h.has('season-entry-whale')], [true, false]);
    assert.equal(h.label('season-entry-period'), '2027년 4월 1일부터 2027년 6월 30일까지');
    assert.doesNotMatch(text, /[A-Z]+_[A-Z_]+/u);
    assert.equal(h.posts().length, 0);
    await h.press('season-entry-exit');
    assert.deepEqual([h.left, h.posts().length], [['back'], 0]);
  });

  it('07 without a rank or a tier keeps what there is: the whale, no rank line and never a 0', async (t) => {
    for (const patch of [{ rank: null }, { tier: null }, { rank: null, tier: null, returnRate: null }]) {
      const h = await open(t, { current: second({ previous: { ...settledBefore, result: resultRow(patch) } }) });
      assert.deepEqual([h.shown(), h.has('season-entry-whale'), h.has('season-entry-previous-rank'), h.has('season-entry-emblem-gold')], ['opening', true, false, false]);
      const previous = h.text('season-entry-previous');
      assert.match(previous, /2027 시즌 1 최종 결과.*최종 자산18,517,500원/u);
      assert.equal(previous.includes('시즌 수익률'), !('returnRate' in patch));
      assert.doesNotMatch(previous, /위|시즌 수익률0|수익률-/u);
    }
  });

  it('07 a previous season closed below the criteria says so where the rank would be', async (t) => {
    const h = await open(t, { current: second({ previous: { ...settledBefore, result: resultRow({ rank: null, tier: null, finalQualified: false }) } }) });
    assert.equal(h.text('season-entry-previous-rank'), '최종 랭킹 자격 미충족');
    assert.match(h.text('season-entry-previous'), /시즌 수익률\+23\.45%.*최종 자산18,517,500원/u);
  });

  it('01 without a result: the first season, a season I took no part in, and one still being settled', async (t) => {
    const first = await open(t, { current: entryRequired() });
    assert.match(first.text(), /2027 시즌 1.*새 시즌이 시작됐어요\..*시작 방법을 선택하면 순위에 포함되고,\n새로 거래할 수 있어요\./u);
    assert.doesNotMatch(first.text(), /지난 시즌/u);
    // Not taken part in is not a 0% result: it is not mentioned at all.
    const missed = await open(t, { current: second({ previous: { season: { ...SEASON_1, status: 'settled' }, state: 'not_entered', result: null } }) });
    assert.doesNotMatch(missed.text(), /지난 시즌|2027 시즌 1|%/u);
    const settling = { season: { ...SEASON_1, status: 'ended' }, state: 'settling', result: null };
    const h = await open(t, { current: second({ previous: settling }) });
    assert.equal(h.text('season-entry-previous-settling'), '지난 시즌 결과는 집계 중이에요. 지금 시작해도 결과는 그대로 남아요.');
    assert.doesNotMatch(h.text(), /#|%/u);
    // The result appears by itself, and nobody has to wait for it.
    h.current = second();
    await h.reread();
    assert.deepEqual([h.has('season-entry-previous-settling'), h.text('season-entry-previous-rank')], [false, 'Gold 12위']);
  });

  it('the result that arrives while I am choosing keeps my pick', async (t) => {
    const h = await choose(t, { current: second({ previous: { season: { ...SEASON_1, status: 'ended' }, state: 'settling', result: null } }) });
    await h.press('season-entry-carry_over');
    assert.equal(h.node('season-entry-next').props.state, 'enabled');
    h.current = second();
    await h.reread();
    assert.deepEqual([h.shown(), h.checked()], ['screen', ['carry_over']]);
  });

  it('a name of 40 characters keeps to one line', async (t) => {
    const h = await open(t, { current: entryRequired({ season: { ...SEASON_1, name: '가'.repeat(40) } }) });
    const size = h.ui.native.StyleSheet.flatten(h.node('season-entry-name').props.style).fontSize;
    assert.equal(size * 40 * 0.95 <= 342 + size && size > 0, true, String(size));
    const short = await open(t, { current: entryRequired({ season: { ...SEASON_1, name: '시즌 1' } }) });
    assert.equal(short.ui.native.StyleSheet.flatten(short.node('season-entry-name').props.style).fontSize, 72);
  });

  it('the light sways and the whale rises, and neither moves with Reduced Motion', async (t) => {
    const moving = await open(t, { current: entryRequired() });
    // A sequence, so not the loading mark's own loop.
    assert.equal(moving.ui.loops.some((loop: any) => loop.type === undefined), true);
    assert.equal(moving.ui.animations.some((run: any) => run.options.duration === 900), true);
    const still = await open(t, { current: entryRequired(), reduced: true });
    assert.deepEqual([still.ui.loops.length, still.ui.animations.length], [0, 0]);
    assert.equal(still.has('season-entry-whale'), true);
  });
});

describe('새 시즌 참여: 02 what the member sees before choosing', () => {
  it('shows the two ways to start with the assets each starts from', async (t) => {
    const h = await choose(t);
    const text = h.text();
    const order = ['시작 방법을 선택해주세요', '시즌 수익률은 둘 다 0%에서 시작해요.', '자산 이어가기', '19,000,000원', '보유종목과 주문을 그대로 유지해요.', '자산 초기화', '10,000,000원',
      '보유종목과 주문을 정리하고 시작해요. 시즌 중 무료 초기화 1회는 따로 남아요.', '보유 자산 보기'].map((part) => text.indexOf(part));
    assert.equal(order.every((at) => at >= 0), true, JSON.stringify(order));
    assert.deepEqual(order, [...order].sort((a, b) => a - b));
    assert.equal(h.text('season-entry-carry_over-amount'), '19,000,000원');
    assert.equal(h.node('season-entry-carry_over').props.accessibilityRole, 'radio');
    assert.doesNotMatch(text, /[A-Z]+_[A-Z_]+/u);
  });

  it('opened, breaks the current assets down by kind; the futures wallet and its positions are 선물 자산', async (t) => {
    const h = await choose(t);
    assert.deepEqual([h.has('season-entry-asset-cash'), h.has('holding-a1')], [false, false], 'closed at first');
    await h.press('season-entry-assets-toggle');
    await h.flush(15);
    const rows = ['cash', 'domestic', 'us', 'crypto', 'futures'].map((key) => h.text(`season-entry-asset-${key}`));
    // A third of the USD cash (4,050,000원) is the futures wallet's: 1,350,000 − 150,000 of unrealized loss.
    assert.deepEqual(rows, ['현금·외화7,700,000원', '국내주식7,000,000원', '미국주식2,000,000원', '암호화폐 현물1,100,000원', '선물 자산1,200,000원']);
    // Closing and current totals are two moments, and say so.
    assert.match(h.text('season-entry-assets'), /지난 시즌 최종 자산과 다를 수 있어요/u);
    // Holdings only show what is held: nothing here leads away from the choice.
    assert.equal(h.has('holding-a1'), true);
    assert.equal(h.node('holding-a1').props.onPress === undefined, true);
    await h.press('season-entry-assets-toggle');
    assert.equal(h.has('holding-a1'), false);
  });

  it('without holdings or at a loss, the assets are told as they are', async (t) => {
    const empty = await choose(t, { holdings: [] });
    await empty.press('season-entry-assets-toggle'); await empty.flush(15);
    assert.match(empty.text(), /보유 중인 종목이 없습니다/u);
    const loss = await choose(t, { portfolio: portfolioOf({ summary: { ...summary, totalAssetKrw: '-120000.00000000' } }) });
    assert.equal(loss.text('season-entry-carry_over-amount'), '-120,000원');
    assert.equal(loss.text('season-entry-carry_over-note'), '이어가면 순위에 포함되지 않아요. 시즌 중 무료 초기화로 다시 시작할 수 있어요.');
    await loss.press('season-entry-carry_over');
    assert.deepEqual(loss.checked(), ['carry_over'], 'said, not blocked');
  });

  it('08 without prices 이어가기 waits, never at 0 or a part of the total; 초기화 does not', async (t) => {
    const unpricedOf = (patch = {}) => portfolioOf({ state: 'unavailable', summary: null, allocation: { state: 'unavailable' }, sectionErrors: [], reason: 'ASSET_PRICE_UNAVAILABLE', ...patch });
    // A partial sum beside `unavailable` is not a total either.
    for (const portfolio of [unpricedOf(), unpricedOf({ summary }), new Error('Network Error')]) {
      const h = await choose(t, { portfolio });
      assert.equal(h.text('season-entry-carry_over-amount'), '시세 확인 불가');
      assert.match(h.text('season-entry-unpriced'), /지금은 이어갈 수 없어요\.\n자산은 그대로예요\.다시 불러오기/u);
      assert.doesNotMatch(h.text(), /[^0-9,]0원|19,000,000/u);
      await h.press('season-entry-carry_over');
      assert.deepEqual([h.node('season-entry-carry_over').props.accessibilityState.disabled, h.checked()], [true, []]);
      await h.press('season-entry-reset');
      assert.deepEqual([h.checked(), h.text('season-entry-next')], [['reset'], '자산 초기화로 시작하기']);
      h.portfolio = portfolioOf();
      await h.press('season-entry-assets-retry');
      assert.deepEqual([h.text('season-entry-carry_over-amount'), h.has('season-entry-unpriced')], ['19,000,000원', false]);
      await h.press('season-entry-carry_over');
      assert.deepEqual(h.checked(), ['carry_over']);
    }
  });

  it('08 a total that goes away takes the 이어가기 pick with it', async (t) => {
    const h = await choose(t);
    await h.press('season-entry-carry_over');
    h.portfolio = portfolioOf({ state: 'unavailable', summary: null });
    await h.client.refetchQueries({ queryKey: QUERY_KEYS.tradingAccount.portfolio('general-account') }); await h.flush();
    assert.deepEqual([h.checked(), h.text('season-entry-next')], [[], '시작 방법을 선택해주세요']);
  });
});

describe('새 시즌 참여: choosing', () => {
  it('nothing is picked at first, nothing is sent by looking, and the button cannot be pressed yet', async (t) => {
    const h = await choose(t);
    assert.deepEqual(h.checked(), []);
    assert.equal(h.text('season-entry-next'), '시작 방법을 선택해주세요');
    assert.deepEqual([h.node('season-entry-next').props.accessibilityState.disabled, h.node('season-entry-next').props.onPress === undefined], [true, true]);
    assert.equal(h.posts().length, 0);
    assert.equal(h.sheet(), false);
  });

  it('이어가기: one confirm names it, the server measures the baseline, balances are left alone', async (t) => {
    const h = await choose(t);
    h.answers[POST] = entered('carry_over', { baselineKrw: '18990000.00000000' });
    await h.press('season-entry-carry_over');
    assert.equal(h.text('season-entry-next'), '자산 이어가기로 시작하기');
    assert.equal(h.has('season-entry-orders'), false);
    await h.press('season-entry-next');
    assert.deepEqual(h.posts(), [{ seasonId: 'gs-2', choice: 'carry_over' }]);
    // The start is the server's figure, not the one that was on the card.
    assert.match(h.text('season-entry-done'), /2027 시즌 2에\n참여했어요.*시즌 수익률0\.00%.*시작 자산18,990,000원.*순위는 잠시 후부터 집계돼요\./u);
    assert.equal(h.dropped(QUERY_KEYS.tradingAccount.generalSeason.all('general-account')), true);
    assert.equal(h.dropped(QUERY_KEYS.tradingAccount.walletsAll('general-account')), false);
    await h.press('season-entry-close');
    assert.deepEqual(h.left, ['back']);
  });

  it('이어가기 at or under 0원 is confirmed without a rate, and says why there is no rank', async (t) => {
    for (const baselineKrw of ['0.00000000', '-120000.00000000']) {
      const h = await choose(t, { portfolio: portfolioOf({ summary: { ...summary, totalAssetKrw: baselineKrw } }) });
      h.answers[POST] = entered('carry_over', { baselineKrw });
      await h.press('season-entry-carry_over'); await h.press('season-entry-next');
      assert.equal(h.text('season-entry-rate'), '-');
      assert.equal(h.text('season-entry-done-note'), '순위에 포함되지 않아요. 시즌 중 무료 초기화로 다시 시작할 수 있어요.');
    }
  });

  it('05 초기화 needs its own second confirmation, which lists what happens; one tap never resets', async (t) => {
    const h = await choose(t);
    h.answers[POST] = entered('reset');
    await h.press('season-entry-reset');
    assert.equal(h.text('season-entry-next'), '자산 초기화로 시작하기');
    await h.press('season-entry-next');
    assert.equal(h.posts().length, 0);
    const text = h.text('season-entry-reset-sheet');
    for (const part of ['자산을 초기화하고\n1,000만 원으로 시작할까요?', '되돌릴 수 없어요']) assert.equal(text.includes(part), true, part);
    assert.equal(h.text('season-entry-cleared'), '정리돼요보유종목선물 포지션미체결·조건 주문개인 손익·수익률');
    assert.equal(h.text('season-entry-kept'), '남아요거래 기록지난 시즌 결과무료 초기화 1회');
    // The second tap of the press that opened it is not a confirmation.
    await h.press('season-entry-reset-run');
    assert.deepEqual([h.sheet(), h.posts().length], [true, 0]);
    await h.press('season-entry-reset-cancel');
    assert.deepEqual([h.sheet(), h.posts().length, h.checked()], [false, 0, ['reset']]);
    await h.press('season-entry-next'); await h.settle(); await h.press('season-entry-reset-run');
    assert.deepEqual(h.posts(), [{ seasonId: 'gs-2', choice: 'reset' }]);
    assert.match(h.text('season-entry-done'), /참여했어요.*시작 자산10,000,000원/u);
    for (const key of [QUERY_KEYS.tradingAccount.walletsAll('general-account'), QUERY_KEYS.tradingAccount.positionsAll('general-account'), QUERY_KEYS.tradingAccount.generalSeason.all('general-account')])
      assert.equal(h.dropped(key), true, key.join('/'));
  });

  it('05 cannot be closed while its request is out', async (t) => {
    const h = await choose(t);
    let finish: (value: unknown) => void = () => undefined;
    h.answers[POST] = () => new Promise((done) => { finish = done; });
    await h.press('season-entry-reset'); await h.press('season-entry-next');
    assert.equal(h.node('season-entry-reset-sheet').props.dismissible, true);
    await h.settle(); await h.press('season-entry-reset-run');
    assert.deepEqual([h.node('season-entry-reset-sheet').props.dismissible, h.node('season-entry-reset-cancel').props.state, h.node('season-entry-reset-run').props.state], [false, 'disabled', 'loading']);
    await act(async () => { finish(entered('reset')); }); await h.flush();
    assert.equal(h.shown(), 'done');
  });

  it('with 초기화 picked, the orders it cancels can be looked at but not changed', async (t) => {
    const h = await choose(t);
    await h.press('season-entry-reset');
    assert.equal(h.has('pending-orders'), false, 'read only when asked for');
    await h.press('season-entry-orders-toggle');
    const { accountId, readOnly, scope } = h.node('pending-orders').props;
    assert.deepEqual([accountId, readOnly, scope === undefined], ['general-account', true, true]);
    await h.press('season-entry-carry_over');
    assert.equal(h.has('pending-orders'), false);
  });

  it('two taps send one request, and success is never shown before the server’s answer', async (t) => {
    const h = await choose(t);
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
    const h = await choose(t, { current: second({ entry: { ...ENTRY_OFFER, resetAvailable: false, resetReason: 'PREVIOUS_SEASON_PENDING' } }) });
    assert.match(h.text('season-entry-reset-note'), /지난 시즌 마감 자산을 확인하고 있어요.*끝나야 초기화돼요/u);
    assert.equal(h.has('season-entry-carry_over-note'), false);
    // The server closes this member's season first when asked, or refuses with everything as it was.
    h.answers[POST] = coded(409, 'GENERAL_SEASON_ENTRY_UNAVAILABLE', { reason: 'PREVIOUS_SEASON_PENDING' });
    await h.confirmReset();
    assert.match(h.text('season-entry-refused'), /지난 시즌 마감 자산을 아직 확인.*자산은 그대로/u);
    await h.press('season-entry-carry_over');
    assert.equal(h.text('season-entry-next'), '자산 이어가기로 시작하기');
    h.current = second();
    await h.reread();
    assert.equal(h.has('season-entry-reset-note'), false);
  });
});

describe('새 시즌 참여: going back', () => {
  it('from the choice every kind of back returns to the opening; from there the screen closes', async (t) => {
    const h = await choose(t);
    await h.press('season-entry-reset');
    for (const type of ['GO_BACK', 'POP']) {
      assert.equal(await h.back(type), 'kept');
      assert.equal(h.shown(), 'opening');
      await h.press('season-entry-next');
      assert.deepEqual(h.checked(), [], 'nothing is picked again');
    }
    await h.press('season-entry-back');
    assert.deepEqual([h.shown(), await h.back(), h.left], ['opening', 'left', []]);
  });

  it('is refused while a request is out, and never leads back to the choice once it succeeded', async (t) => {
    const h = await choose(t);
    let finish: (value: unknown) => void = () => undefined;
    h.answers[POST] = () => new Promise((done) => { finish = done; });
    await h.press('season-entry-carry_over'); await h.press('season-entry-next');
    assert.deepEqual([await h.back(), h.shown(), h.node('season-entry-back').props.disabled], ['kept', 'screen', true]);
    await act(async () => { finish(entered('carry_over')); }); await h.flush();
    assert.deepEqual([h.shown(), await h.back()], ['done', 'left'], 'the navigator goes back to where it was opened from');
  });

  it('never holds up a sign-out, an account switch or a push tap', async (t) => {
    const h = await choose(t);
    for (const type of ['RESET', 'NAVIGATE']) await h.back(type);
    assert.deepEqual([h.left, h.shown()], [[['dispatched', 'RESET'], ['dispatched', 'NAVIGATE']], 'screen']);
  });

  it('opened as the only screen, it closes to Home', async (t) => {
    const h = await open(t, { root: true });
    await h.press('season-entry-exit');
    assert.deepEqual(h.left, [['reset', 'HomeTab']]);
  });
});

describe('새 시즌 참여: when the answer is not success', () => {
  it('an answer that never came is asked again with the same choice; the server’s replay ends it', async (t) => {
    const h = await choose(t);
    h.answers[POST] = new Error('Network Error');
    await h.confirmReset();
    assert.equal(h.sheet(), false);
    assert.match(h.text('season-entry-uncertain'), /이미 처리됐다면 두 번 처리되지 않으니/u);
    assert.equal(h.node('season-entry-carry_over').props.disabled, true, 'the other choice waits for the answer');
    // Neither does going back and forth free it.
    await h.back(); await h.press('season-entry-next');
    assert.deepEqual([h.checked(), h.node('season-entry-carry_over').props.disabled, h.has('season-entry-next')], [['reset'], true, false]);
    h.answers[POST] = entered('reset', { duplicate: true });
    await h.press('season-entry-recheck');
    assert.deepEqual(h.posts(), [{ seasonId: 'gs-2', choice: 'reset' }, { seasonId: 'gs-2', choice: 'reset' }]);
    assert.match(h.text('season-entry-done'), /참여했어요.*10,000,000원/u);
  });

  it('a refusal keeps the assets, says what to do in plain words and can be tried again', async (t) => {
    const h = await choose(t);
    h.answers[POST] = coded(409, 'GENERAL_SEASON_ENTRY_UNAVAILABLE', { reason: 'VALUATION_UNAVAILABLE' });
    await h.press('season-entry-carry_over'); await h.press('season-entry-next');
    assert.match(h.text('season-entry-refused'), /시세나 환율을 확인할 수 없어.*자산은 그대로/u);
    assert.doesNotMatch(h.text(), /VALUATION|ENTRY_/u);
    // Another pick clears a refusal that no longer describes it, and its sheet still opens.
    await h.press('season-entry-reset');
    assert.equal(h.has('season-entry-refused'), false);
    h.answers[POST] = coded(409, 'GENERAL_SEASON_ENTRY_UNAVAILABLE', { reason: 'PREVIOUS_SEASON_PENDING' });
    await h.press('season-entry-next'); await h.settle(); await h.press('season-entry-reset-run');
    assert.equal(h.sheet(), false);
    assert.match(h.text('season-entry-refused'), /지난 시즌 마감 자산을 아직 확인/u);
    await h.press('season-entry-next');
    assert.equal(h.sheet(), true, 'the confirmation opens again');
    h.answers[POST] = entered('reset');
    await h.settle(); await h.press('season-entry-reset-run');
    assert.equal(h.has('season-entry-done'), true);
  });

  it('a choice already confirmed on another device replaces the form with what is true', async (t) => {
    const elsewhere = async (me: Record<string, unknown>) => {
      const h = await choose(t);
      h.answers[POST] = () => {
        h.current = active({ season: NOW, me: { ...RANKED, baselineReason: 'carry_over', baselineKrw: '19000000.00000000', ...me } });
        throw coded(409, 'GENERAL_SEASON_ALREADY_ENTERED');
      };
      await h.confirmReset();
      assert.equal(h.shown(), 'entered');
      return h;
    };
    // The server's own rate, and no word of waiting for a rank that is there.
    const ranked = await elsewhere({});
    assert.match(ranked.text('season-entry-entered'), /이미 이번 시즌에 참여하고 있어요\..*시즌 수익률\+10\.00%.*시작 자산19,000,000원/u);
    assert.equal(ranked.has('season-entry-done-note'), false);
    assert.equal(ranked.has('season-entry-reset') || ranked.has('season-entry-next'), false);
    const waiting = await elsewhere({ state: 'preparing', reason: 'RANKING_PENDING', rank: null, tier: null, returnRate: null });
    assert.deepEqual([waiting.text('season-entry-rate'), waiting.text('season-entry-done-note')], ['-', '순위는 잠시 후부터 집계돼요.']);
    const unranked = await elsewhere({ state: 'unranked', reason: 'BASELINE_NOT_POSITIVE', rank: null, tier: null, returnRate: null, baselineKrw: '0.00000000' });
    assert.deepEqual([unranked.text('season-entry-rate'), unranked.text('season-entry-done-note')], ['-', '순위에 포함되지 않아요. 시즌 중 무료 초기화로 다시 시작할 수 있어요.']);
  });

  it('a season that ends or changes while the screen is open never takes the old season’s pick', async (t) => {
    const h = await choose(t, { current: entryRequired() });
    await h.press('season-entry-reset'); await h.press('season-entry-next');
    h.current = second();
    await h.reread();
    assert.deepEqual([h.shown(), h.text('season-entry-name'), h.sheet(), h.posts().length], ['opening', '2027 시즌 2', false, 0]);
    await h.press('season-entry-next');
    assert.deepEqual([h.checked(), h.sheet()], [[], false]);
    h.current = { ...INACTIVE, adFundingClosed: true };
    await h.reread();
    assert.match(h.text('season-entry-none'), /지금 참여할 시즌이 없어요\..*자산은 그대로예요\./u);
  });

  it('a season read that fails can be retried or left', async (t) => {
    const h = await open(t, { current: new Error('Network Error') });
    assert.match(h.text(), /시즌 정보를 불러오지 못했습니다/u);
    assert.equal(h.has('season-entry-screen') || h.has('season-entry-opening'), false);
    await h.press('season-entry-exit');
    assert.deepEqual(h.left, ['back']);
  });
});

describe('새 시즌 참여: an account with nothing to choose (09 → 10 → 11)', () => {
  it('goes through what it starts with, sends 이어가기 once and begins only after the server’s answer', async (t) => {
    const h = await open(t, untouched());
    assert.equal(h.shown(), 'opening');
    assert.match(h.text(), /2027 시즌 1이 진행 중이에요\.3월 31일까지 가상 투자 수익률로\n순위를 겨뤄요\.다음/u);
    await h.press('season-entry-next');
    assert.deepEqual([h.shown(), h.posts().length], ['start', 0]);
    assert.match(h.text('season-entry-start'), /1,000만 원으로\n시작해요시작 자산10,000,000원실제 돈이 아닌 가상 자산이에요\.시즌 수익률0\.00%시즌 기간3월 31일까지순위에 따라 티어가 정해져요/u);
    assert.equal(h.text('season-entry-tiers'), 'Bronze그 외Silver상위 70%Gold상위 40%Platinum상위 23%Diamond상위 11%Whale상위 4%');
    assert.match(h.text(), /시즌 중 한 번은 자산을 무료로 초기화할 수 있어요\.2027 시즌 1 참여하기/u);
    let finish: (value: unknown) => void = () => undefined;
    h.answers[POST] = () => new Promise((done) => { finish = done; });
    // 다음 tapped twice: the second one is not 참여하기.
    await h.press('season-entry-next');
    assert.equal(h.posts().length, 0);
    await h.settle();
    const { onPress } = h.node('season-entry-next').props;
    await act(async () => { onPress(); onPress(); }); await h.flush();
    assert.deepEqual(h.posts(), [{ seasonId: 'gs-1', choice: 'carry_over' }]);
    assert.deepEqual([h.shown(), h.node('season-entry-next').props.state, h.node('season-entry-back').props.disabled, await h.back(), h.shown()], ['start', 'loading', true, 'kept', 'start']);
    await act(async () => { finish(entered('carry_over', { seasonId: 'gs-1', baselineKrw: '10000000.00000000' })); }); await h.flush();
    assert.equal(h.shown(), 'intro');
    assert.match(h.text(), /2027 시즌 1 시작!순위 경쟁에 참여했어요\.첫 종목을 골라보세요\.종목 보러 가기홈으로 가기/u);
    await h.press('season-entry-market'); await h.press('season-entry-home'); await h.back();
    assert.deepEqual(h.left, [['MainTabs', 'MarketTab', 'Market', true], ['MainTabs', 'HomeTab', 'Home', true], ['MainTabs', 'HomeTab', 'Home', true]]);
  });

  it('back from 10 returns to 09, and a failure is told there as on the choice', async (t) => {
    const h = await open(t, untouched());
    await h.press('season-entry-next');
    assert.deepEqual([await h.back(), h.shown()], ['kept', 'opening']);
    await h.press('season-entry-next'); await h.settle();
    h.answers[POST] = coded(409, 'GENERAL_SEASON_ENTRY_UNAVAILABLE', { reason: 'SEASON_NOT_ACTIVE' });
    await h.press('season-entry-next');
    assert.match(h.text('season-entry-refused'), /이 시즌은 끝났거나/u);
    assert.equal(h.shown(), 'start');
    h.answers[POST] = new Error('Network Error');
    await h.press('season-entry-next');
    assert.deepEqual([h.has('season-entry-uncertain'), h.has('season-entry-next')], [true, false]);
    h.answers[POST] = entered('carry_over', { seasonId: 'gs-1', duplicate: true, baselineKrw: '10000000.00000000' });
    await h.press('season-entry-recheck');
    assert.deepEqual([h.shown(), h.posts().length], ['intro', 3]);
  });

  it('while it is being checked neither opening is shown first', async (t) => {
    let finish: (value: unknown) => void = () => undefined;
    const h = await open(t, untouched({ wallets: () => new Promise((done) => { finish = done; }) }));
    assert.deepEqual([h.shown(), h.has('season-entry-reading'), h.has('season-entry-next'), h.has('season-entry-headline')], ['opening', true, false, false]);
    assert.equal(h.text('season-entry-name'), '2027 시즌 1');
    await act(async () => { finish(START_WALLETS); }); await h.flush();
    assert.deepEqual([h.has('season-entry-reading'), h.text('season-entry-next')], [false, '다음']);
  });

  it('the last season’s result comes first, and one still being settled is told on 09 too', async (t) => {
    const settled = await open(t, untouched({ current: second() }));
    assert.deepEqual([settled.text('season-entry-next'), settled.text('season-entry-previous-rank'), settled.reads], ['시작 방법 선택하기', 'Gold 12위', []]);
    const settling = await open(t, untouched({ current: second({ previous: { season: { ...SEASON_1, status: 'ended' }, state: 'settling', result: null } }) }));
    assert.match(settling.text(), /2027 시즌 2가 진행 중이에요\./u);
    assert.equal(settling.has('season-entry-previous-settling'), true);
    const missed = await open(t, untouched({ current: second({ previous: { season: { ...SEASON_1, status: 'settled' }, state: 'not_entered', result: null } }) }));
    assert.deepEqual([missed.text('season-entry-next'), missed.has('season-entry-previous-settling')], ['다음', false]);
  });

  // Every condition and every source has its own case in untouchedAccount.test.ts.
  it('anything else in the account, or anything that cannot be read, leads to the choice', async (t) => {
    for (const patch of [{ holdings: [position] }, { sources: { entryPlans: new Error('Network Error') } }]) {
      const h = await open(t, untouched(patch));
      assert.equal(h.text('season-entry-next'), '시작 방법 선택하기');
      await h.press('season-entry-next');
      assert.equal(h.shown(), 'screen');
    }
  });

  it('11 plays once, or stands finished with Reduced Motion', async (t) => {
    const intro = async (reduced: boolean) => {
      const h = await open(t, untouched({ reduced }));
      await h.press('season-entry-next'); await h.settle();
      h.answers[POST] = entered('carry_over', { seasonId: 'gs-1' });
      const before = h.ui.animations.length;
      await h.press('season-entry-next');
      assert.equal(h.shown(), 'intro');
      return { h, runs: h.ui.animations.slice(before).filter((run: any) => run.options.duration === 1480) };
    };
    const moving = await intro(false);
    assert.deepEqual([moving.runs.length, moving.h.has('season-entry-flash')], [1, true]);
    const still = await intro(true);
    assert.deepEqual([still.runs.length, still.h.has('season-entry-flash'), still.h.has('season-entry-whale')], [0, false, true]);
    // The buttons are there from the first frame.
    assert.equal(moving.h.node('season-entry-market').props.state, 'enabled');
  });
});
