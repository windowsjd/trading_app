import { financial } from '../../theme/financialColors.ts';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { TEST_IDS } from '../../constants/testIds.ts';
import { ASSET_CHART_TIMEFRAMES } from '../../features/asset/chartTimeframes.ts';

const { inlineTradingHarness, act, deferred } = createRequire(import.meta.url)(
  '../../../test/inlineTradingHarness.cjs',
);
const { questProgress } = createRequire(import.meta.url)('../../../test/questFixtures.ts');
const text = (h: any) => JSON.stringify(h.renderer.toJSON());
const chart = (h: any) => h.renderer.root.findByType('CandlestickChart').props;

const openDetail = async (h: any) => {
  h.Screen = h.Detail;
  await h.mount();
};

test('market asset opens chart-first detail with price and change; holdings live under the order screen only', async (t) => {
  const h = inlineTradingHarness();
  await openDetail(h);
  t.after(h.close);
  const screen = text(h);
  assert.match(h.node('asset-name-selector').props.accessibilityLabel, /현재 BNB/);
  assert.match(screen, /763\.79/);
  assert.match(screen, /전일대비 \+0\.33%/);
  assert.ok(h.node(TEST_IDS.assetDetail.screen));
  assert.equal(h.node('inline-order-panel') === undefined, true);
  assert.equal(h.node('asset-trading-columns') === undefined, true);
  // 2026-10-12: no duplicate holdings on the detail (they are under the order form).
  assert.equal(h.node('account-holdings') === undefined, true);
  assert.ok(chart(h).candles.length > 0);
  assert.ok(screen.indexOf('전일대비') < screen.indexOf('CandlestickChart'));
  assert.ok(screen.indexOf('CandlestickChart') < screen.indexOf('ChartTimeframeSelector'));
  assert.ok(screen.indexOf('ChartTimeframeSelector') < screen.indexOf('asset-order-actions'));
});

test('detail timeframe uses the existing query policy and isolates live candles', async (t) => {
  const h = inlineTradingHarness();
  await openDetail(h);
  t.after(h.close);
  const timeframe = ASSET_CHART_TIMEFRAMES.find((value) => value.interval === '1d')!;
  h.candlesByKey = { 'bnb:1d': [{ time: '2026-09-20T00:00:00Z', open: '800', high: '900', low: '700', close: '888', volume: '10' }] };
  await act(async () => h.renderer.root.findByType('ChartTimeframeSelector').props.onSelect(timeframe));
  assert.deepEqual(h.queries.findLast((value: any) => value.queryKey[1] === 'candles').queryKey,
    ['asset', 'candles', 'bnb', timeframe.range, timeframe.interval, timeframe.limit]);
  assert.equal(h.candleOptions.interval, '1d');
  assert.equal(chart(h).viewportResetKey, 'bnb:1d');
  assert.equal(chart(h).candles[0].close, '888');
  h.candle = { assetId: 'bnb', interval: '5m', candle: { close: '999' } };
  await h.update();
  assert.equal(chart(h).candles[0].close, '888');
});

test('pair switch does not show a previous ticker or live candle', async (t) => {
  const h = inlineTradingHarness();
  h.ticker = { assetId: 'bnb', priceLocal: '900', changeRate: '3.00' };
  await openDetail(h);
  t.after(h.close);
  assert.match(text(h), /900/);
  h.assetId = 'btc';
  h.candlesByKey = { 'btc:5m': [{ time: '2026-09-20T00:00:00Z', open: '10', high: '20', low: '5', close: '12', volume: '2' }] };
  h.candle = { assetId: 'bnb', interval: '5m', candle: { close: '999' } };
  await h.update();
  assert.match(h.node('asset-name-selector').props.accessibilityLabel, /현재 BTC/);
  assert.match(text(h), /98,765/);
  assert.doesNotMatch(text(h), /900/);
  assert.equal(chart(h).viewportResetKey, 'btc:5m');
  assert.equal(chart(h).candles[0].close, '12');
});

for (const [side, id] of [
  ['buy', TEST_IDS.assetDetail.openBuyOrder],
  ['sell', TEST_IDS.assetDetail.openSellOrder],
] as const) {
  test(`${side} CTA passes the selected account and opens the existing trading screen`, async (t) => {
    const h = inlineTradingHarness();
    await openDetail(h);
    t.after(h.close);
    await h.press(id);
    assert.deepEqual(h.navigation, [['Order', { assetId: 'bnb', accountId: 'general', side }]]);
    h.Screen = h.OrderScreen;
    h.routeAccountId = 'general';
    h.routeSide = side;
    await h.update();
    assert.ok(h.node(TEST_IDS.order.screen));
    assert.ok(h.node('asset-trading-columns'));
    // The order screen opens on 주문; the holdings are its 보유 tab (2026-12-24).
    assert.equal(h.node('order-tab-order').props.accessibilityState.selected, true);
    assert.equal(h.node(side === 'buy' ? TEST_IDS.assetDetail.buyButton : TEST_IDS.assetDetail.sellButton)
      .props.accessibilityState.selected, true);
    await h.press('order-tab-holdings');
    assert.equal(h.node('account-holdings') !== undefined, true);
  });
}

test('no selected account disables both order actions without a fallback route', async (t) => {
  const h = inlineTradingHarness();
  h.accountId = null;
  h.accounts = [];
  await openDetail(h);
  t.after(h.close);
  for (const id of [TEST_IDS.assetDetail.openBuyOrder, TEST_IDS.assetDetail.openSellOrder]) {
    assert.equal(h.node(id).props.state, 'disabled');
    await h.press(id);
  }
  assert.deepEqual(h.navigation, []);
  assert.match(text(h), /계정이 없습니다/);
});

test('an Order route keeps its account when selection changes', async (t) => {
  const h = inlineTradingHarness();
  await h.mount();
  t.after(h.close);
  h.accountId = 'season';
  await h.update();
  assert.equal(h.routeAccountId, 'general');
  assert.equal(h.node(TEST_IDS.order.quantityInput) === undefined, true);
  assert.equal(h.requests.length, 0);
  await h.press('order-tab-holdings');
  assert.equal(h.node('account-holdings') !== undefined, true);
  assert.equal(h.routeAccountId, 'general');
});

test('320px and large text keep both order actions flexible below the chart', async (t) => {
  const h = inlineTradingHarness();
  h.dimensions = { width: 320, height: 700, fontScale: 2 };
  await openDetail(h);
  t.after(h.close);
  for (const [id, color] of [[TEST_IDS.assetDetail.openBuyOrder, financial.buyAction], [TEST_IDS.assetDetail.openSellOrder, financial.sellAction]]) {
    const action = h.node(id);
    // QuestTarget shares the row's width; the nested CTA must size itself
    // vertically, including enlarged text and the beginner caption.
    assert.equal(action.parent.props.style.flex, 1);
    assert.equal(action.parent.props.style.minWidth, 0);
    assert.equal(action.props.style.flex === undefined, true);
    assert.equal(action.props.style.minWidth, 0);
    assert.equal(action.props.style.backgroundColor, color);
    assert.ok(action.props.style.minHeight >= 48);
    assert.ok(action.props.label.endsWith('하기'));
  }
  assert.equal(h.node('asset-order-actions').props.style.flexDirection, 'row');
  assert.equal(h.node(TEST_IDS.assetDetail.screen).type, 'ScrollView');
  assert.equal(h.node(TEST_IDS.assetDetail.screen).props.contentContainerStyle.flexGrow, 1);
});

test('the order bar clears the system navigation area itself (tab bar hidden here)', async (t) => {
  const h = inlineTradingHarness();
  await openDetail(h);
  t.after(h.close);
  // The harness provider reports a 34dp bottom inset (gesture bar / home indicator).
  assert.equal(h.node('asset-order-actions').props.style.paddingBottom, 8 + 34);
  const screen = h.renderer.root.findAll((n: any) => n.type === 'SafeAreaView')[0];
  assert.deepEqual(screen.props.edges, ['left', 'right'], 'the bottom inset is applied once, by the order bar');
});

test('the order bar follows the inset it is given, never a fixed gap (3-button 48dp, gesture 24dp, none)', async (t) => {
  for (const bottom of [48, 24, 0]) {
    const h = inlineTradingHarness();
    h.safeAreaInsets = { top: 24, bottom, left: 0, right: 0 };
    await openDetail(h);
    t.after(h.close);
    assert.equal(h.node('asset-order-actions').props.style.paddingBottom, 8 + bottom, `${bottom}dp inset`);
  }
});

for (const assetType of ['domestic_stock', 'us_stock', 'crypto'] as const) {
  test(`${assetType}: footer stays outside loading/error/long content and order routes follow the current account`, async (t) => {
    const h = inlineTradingHarness();
    Object.assign(h.assets.bnb, {
      assetType, name: '아주 긴 종목 이름 Example Holdings International',
      symbol: assetType === 'domestic_stock' ? '005930' : assetType === 'us_stock' ? 'AAPL' : 'BNBUSDT',
      market: assetType === 'domestic_stock' ? 'KRX' : assetType === 'us_stock' ? 'NAS' : 'BINANCE',
    });
    h.assets.bnb.price.currentPrice = '123456789.1234';
    h.safeAreaInsets = { top: 24, bottom: 48, left: 0, right: 0 };
    h.realCandles = true;
    const candles = deferred();
    h.getAssetCandles = () => candles.promise;
    await openDetail(h); t.after(h.close);
    const assertFooter = () => {
      const footer = h.node('asset-order-actions');
      const scroll = h.node(TEST_IDS.assetDetail.screen);
      // The scroll viewport and fixed bar occupy separate sibling slots.
      let scrollSlot = scroll;
      while (scrollSlot.parent && scrollSlot.parent !== footer.parent) scrollSlot = scrollSlot.parent;
      assert.equal(scrollSlot.parent === footer.parent, true);
      assert.equal(scrollSlot.props.style.flex, 1);
      assert.equal(scrollSlot === footer, false);
      assert.equal(footer.props.style.flexShrink, 0);
      assert.equal(footer.props.style.paddingBottom, 8 + h.safeAreaInsets.bottom);
      for (const id of [TEST_IDS.assetDetail.openSellOrder, TEST_IDS.assetDetail.openBuyOrder]) {
        const action = h.node(id);
        assert.equal(action !== undefined, true);
        assert.equal(action.parent.props.style.flex, 1);
        assert.equal(action.props.style.flex === undefined, true);
      }
    };
    assert.equal(h.renderer.root.findAllByType('ChartLoading').length, 1);
    assertFooter();
    await act(async () => candles.reject(new Error('candle read failed')));
    await h.flush();
    assert.equal(h.node(TEST_IDS.assetDetail.chartRetry) !== undefined, true);
    assertFooter();
    h.getAssetCandles = async () => ({ interval: '5m', candles: [
      { time: '2026-09-19T00:00:00Z', open: '760', high: '770', low: '750', close: '765', volume: '100' },
    ] });
    await h.press(TEST_IDS.assetDetail.chartRetry);
    await h.flush();
    for (const marketStatus of assetType === 'crypto' ? ['always_open'] : ['open', 'closed']) {
      h.assets.bnb.marketStatus = marketStatus;
      await h.update();
      assert.equal(chart(h).candles.length > 0, true);
      assertFooter();
      for (const [side, id] of [['sell', TEST_IDS.assetDetail.openSellOrder], ['buy', TEST_IDS.assetDetail.openBuyOrder]]) {
        await h.press(id);
        assert.deepEqual(h.navigation.at(-1), ['Order', { assetId: 'bnb', accountId: h.accountId, side }]);
      }
    }
    h.focused = false; await h.update();
    h.focused = true;
    h.accountId = 'season';
    h.safeAreaInsets.bottom = 24;
    await h.update();
    assertFooter();
    await h.press(TEST_IDS.assetDetail.openBuyOrder);
    assert.deepEqual(h.navigation.at(-1), ['Order', { assetId: 'bnb', accountId: 'season', side: 'buy' }]);
  });

  test(`${assetType}: beginner buy guard and caption keep their intrinsic height contract`, async (t) => {
    const h = inlineTradingHarness();
    h.assets.bnb.assetType = assetType;
    h.accountId = 'beginner-1';
    h.accounts = [{ id: 'beginner-1', mode: 'beginner', status: 'active' }];
    h.questProgress = questProgress(0);
    await openDetail(h); t.after(h.close);
    const buy = h.node(TEST_IDS.assetDetail.openBuyOrder);
    assert.equal(typeof buy.props.learningHint, 'string');
    assert.equal(buy.props.style.flex === undefined, true);
    await h.press(TEST_IDS.assetDetail.openBuyOrder);
    assert.equal(h.navigation.length, 0, 'locked buy cannot navigate');
    assert.equal(h.alerts.length, 1, 'the existing guard explains the lock');
    await h.press(TEST_IDS.assetDetail.openSellOrder);
    assert.deepEqual(h.navigation, [['Order', { assetId: 'bnb', accountId: 'beginner-1', side: 'sell' }]]);
  });
}

test('detail candle diagnostics stay admin only', async (t) => {
  const user = inlineTradingHarness();
  user.candleStale = true;
  await openDetail(user);
  t.after(user.close);
  assert.equal(user.node('admin-diagnostic-panel') === undefined, true);
  const admin = inlineTradingHarness();
  admin.role = 'admin';
  admin.candleStale = true;
  await openDetail(admin);
  t.after(admin.close);
  await admin.flush();
  assert.ok(admin.node('admin-diagnostic-panel'));
});

test('detail header keeps name, symbol, paired prices, change, chart and actions in order at 320px and fontScale 2', async (t) => {
  const h = inlineTradingHarness();
  h.assets.bnb.name = 'A deliberately long Bitcoin themed asset name that wraps';
  h.dimensions = { width: 320, height: 700, fontScale: 2 };
  await openDetail(h); t.after(h.close);
  const screen = text(h);
  const name = h.node('asset-detail-name');
  assert.equal(name.props.children, h.assets.bnb.name);
  assert.equal(name.props.numberOfLines, undefined);
  assert.equal(h.node('asset-change-pair') === undefined, true);
  await h.press('asset-name-selector');
  assert.equal(h.node('order-asset-sheet') !== undefined, true, 'the asset search opens as a sheet');
  assert.deepEqual(h.navigation, [], 'no full-screen search route');
  assert.match(h.node('asset-detail-primary-price').props.children, /\$763\.79/);
  assert.equal(h.node('asset-detail-secondary-price').props.children, '1,054,259원');
  assert.match(h.node('asset-change-rate').props.children, /전일대비 \+0\.33%/);
  for (const [before, after] of [
    ['asset-name-selector', 'asset-detail-name'], ['asset-detail-name', 'asset-detail-primary-price'],
    ['asset-detail-primary-price', 'asset-change-rate'], ['asset-change-rate', 'CandlestickChart'],
    ['CandlestickChart', 'ChartTimeframeSelector'], ['ChartTimeframeSelector', 'asset-order-actions'],
  ]) assert.ok(screen.indexOf(before) < screen.indexOf(after), `${before} before ${after}`);
});

const listed = (h: any, id: string) => h.node(TEST_IDS.market.item(id)) !== undefined;
const scopes = ['all', 'domestic_stock', 'us_stock', 'crypto'];
const sheetTitle = (h: any) => h.renderer.root.findAll((n: any) => n.type === 'Text' && n.props.accessibilityRole === 'header')
  .map((n: any) => [n.props.children].flat().join('')).find((title: string) => title.endsWith('종목 선택'));
// What the order screen's sheet shows (orderAssetSheet.test.ts): its title, the
// market choice on 전체, and every market's assets before any search text.
const assertOrderScreenSheet = (h: any, tag: string) => {
  assert.equal(h.node('order-asset-sheet') !== undefined, true, tag);
  assert.equal(sheetTitle(h), '종목 선택', tag);
  assert.deepEqual(scopes.map((scope) => h.node(`order-asset-scope-${scope}`) !== undefined), [true, true, true, true], tag);
  assert.equal(h.node('order-asset-scope-all').props.accessibilityState.selected, true, tag);
  assert.deepEqual([h.marketRequests[0].assetType, h.marketRequests[0].search, h.marketRequests[0].withPrice], [undefined, undefined, true], tag);
  assert.deepEqual([listed(h, 'bnb'), listed(h, 'btc'), listed(h, 'samsung')], [true, true, true], tag);
  // The order screen marks no row; neither does the detail.
  assert.equal(h.renderer.root.findAll((n: any) => typeof n.type === 'string' && n.props['aria-selected'] === true
    && String(n.props.testID ?? '').startsWith('market-item-')).length === 0, true, tag);
};

test('the name ▼ opens the order screen\'s sheet (every market, its market choice) and swaps the detail in place', async (t) => {
  const h = inlineTradingHarness();
  await openDetail(h); t.after(h.close);
  await h.press('asset-name-selector');
  await h.flush();
  assertOrderScreenSheet(h, 'crypto detail');
  assert.equal(h.node(TEST_IDS.assetDetail.screen) !== undefined, true, 'the detail stays behind the sheet');
  assert.deepEqual(h.navigation, [], 'no full-screen search route');
  // The market choice and the search are the order screen's.
  await h.press('order-asset-scope-domestic_stock'); await h.flush();
  assert.equal(h.marketRequests.at(-1).assetType, 'domestic_stock');
  assert.deepEqual([listed(h, 'samsung'), listed(h, 'bnb')], [true, false]);
  await h.press('order-asset-scope-all'); await h.flush();
  await h.input('order-asset-search-input', 'SAMSUNG'); await h.flush();
  assert.equal(h.marketRequests.at(-1).search, 'SAMSUNG');
  assert.deepEqual([listed(h, 'samsung'), listed(h, 'bnb')], [true, false]);
  await h.input('order-asset-search-input', ''); await h.flush();
  // Picking the current asset just closes the sheet.
  await h.press(TEST_IDS.market.item('bnb'));
  assert.equal(h.node('order-asset-sheet') === undefined, true);
  assert.deepEqual(h.navigation, []);
  assert.ok(h.keyboardDismissals >= 1, 'picking closes the keyboard, as on the order screen');
  // Another asset — another market too — rebuilds this detail for it, without a new screen …
  await h.press('asset-name-selector');
  await h.flush();
  await h.press(TEST_IDS.market.item('samsung'));
  assert.deepEqual(h.navigation, [['setParams', { assetId: 'samsung' }]]);
  await h.update();
  assert.equal(h.node('order-asset-sheet') === undefined, true);
  assert.match(h.node('asset-name-selector').props.accessibilityLabel, /현재 삼성전자/);
  // … whose orders are for it (same account), and whose sheet is the same sheet.
  await h.press(TEST_IDS.assetDetail.openBuyOrder);
  assert.deepEqual(h.navigation.at(-1), ['Order', { assetId: 'samsung', accountId: 'general', side: 'buy' }]);
  h.marketRequests.length = 0;
  await h.press('asset-name-selector');
  await h.flush();
  assertOrderScreenSheet(h, 'domestic detail');
});

test('the detail\'s sheet closes by its button, the backdrop or Android back and leaves the detail as it was', async (t) => {
  const h = inlineTradingHarness();
  await openDetail(h); t.after(h.close);
  const closes = [
    () => h.press('order-asset-sheet-close'),
    () => h.press('order-asset-sheet-backdrop'),
    () => act(async () => h.node('order-asset-sheet-modal').props.onRequestClose()),
  ];
  for (const close of closes) {
    await h.press('asset-name-selector'); await h.flush();
    assert.equal(h.node('order-asset-sheet') !== undefined, true);
    await close(); await h.flush();
    assert.equal(h.node('order-asset-sheet') === undefined, true);
    assert.match(h.node('asset-name-selector').props.accessibilityLabel, /현재 BNB/);
  }
  assert.deepEqual(h.navigation, []);
});

test('a domestic or US detail opens the same every-market sheet, Korean names included', async (t) => {
  for (const [assetType, korean] of [['domestic_stock', '삼성전자'], ['us_stock', '애플']]) {
    const h = inlineTradingHarness();
    h.assetId = 'samsung';
    if (assetType === 'us_stock') {
      Object.assign(h.assets.samsung, { name: 'Apple Inc.', symbol: 'AAPL', market: 'NAS', assetType: 'us_stock',
        priceCurrency: 'USD', settlementCurrency: 'USD' });
    }
    await openDetail(h); t.after(h.close);
    await h.press('asset-name-selector');
    await h.flush();
    assertOrderScreenSheet(h, assetType);
    // The shared search also reads the named stock lists for a Korean name (useMarketAssetSearch).
    await h.input('order-asset-search-input', korean); await h.flush();
    assert.equal(listed(h, 'samsung'), true, `${assetType}: ${korean}`);
    // A crypto asset is offered from a stock detail, exactly as on the order screen.
    await h.input('order-asset-search-input', ''); await h.flush();
    await h.press(TEST_IDS.market.item('btc'));
    assert.deepEqual(h.navigation, [['setParams', { assetId: 'btc' }]], assetType);
  }
});

test('the detail\'s sheet keeps the order screen\'s loading, error and empty states', async (t) => {
  const emptyState = (h: any) => h.renderer.root.findAll((n: any) => n.type === 'InlineEmptyState')[0]?.props;
  const loading = inlineTradingHarness();
  loading.marketGates = { '': deferred() };
  await openDetail(loading); t.after(loading.close);
  await loading.press('asset-name-selector'); await loading.flush();
  assert.equal(loading.node('order-asset-sheet-loading') !== undefined, true);
  assert.match(text(loading), /종목 목록을 불러오는 중입니다/);
  await act(async () => loading.marketGates[''].resolve()); await loading.flush();
  assert.equal(listed(loading, 'bnb'), true);

  const failed = inlineTradingHarness();
  failed.marketFailure = Object.assign(new Error('down'), { response: { status: 503 } });
  await openDetail(failed); t.after(failed.close);
  await failed.press('asset-name-selector'); await failed.flush();
  assert.equal(failed.node('order-asset-sheet-error') !== undefined, true);
  assert.match(text(failed), /종목 목록을 불러오지 못했습니다/);
  failed.marketFailure = null;
  await act(async () => failed.renderer.root.findAll((n: any) => n.type === 'CTAButton' && n.props.label === '다시 시도')[0].props.onPress());
  await failed.flush();
  assert.equal(listed(failed, 'bnb'), true, 'a retry lists the assets');
  assert.deepEqual([...new Set(failed.marketRequests.map((request: any) => request.assetType))], [undefined]);

  const empty = inlineTradingHarness();
  empty.marketEmpty = true;
  await openDetail(empty); t.after(empty.close);
  await empty.press('asset-name-selector'); await empty.flush();
  assert.deepEqual([emptyState(empty)?.title, emptyState(empty)?.message], ['표시할 종목이 없습니다.', '다른 시장을 선택해주세요.']);
  await empty.input('order-asset-search-input', 'ZZZ'); await empty.flush();
  assert.deepEqual([emptyState(empty)?.title, emptyState(empty)?.message], ['검색 결과가 없습니다.', '다른 종목명 또는 심볼로 다시 검색해주세요.']);
});

test('the name ▼ is available while the detail loads or after it failed, like the order screen\'s', async (t) => {
  for (const state of ['pending', 'failed'] as const) {
    const h = inlineTradingHarness();
    if (state === 'pending') h.detailPending = true;
    else h.detailFailure = Object.assign(new Error('down'), { response: { status: 503 } });
    await openDetail(h); t.after(h.close);
    const selector = h.node('asset-name-selector');
    assert.deepEqual([typeof selector.props.onPress, selector.props.disabled, selector.props.accessibilityState?.disabled],
      ['function', false, false], state);
    assert.equal(h.renderer.root.findAll((n: any) => n.type?.name === 'DisclosureTriangle').length, 1, `${state}: ▼`);
    await h.press('asset-name-selector');
    await h.flush();
    assertOrderScreenSheet(h, state);
  }
});

test('USD/KRW toggle swaps only the same display price pair', async (t) => {
  const h = inlineTradingHarness();
  h.ticker = { type: 'asset_ticker', assetId: 'bnb', priceLocal: '900', priceCurrency: 'USD',
    priceKrw: '1234567', priceKrwState: 'available', changeRate: '2.50' };
  await openDetail(h); t.after(h.close);
  const primary = () => h.node('asset-detail-primary-price').props.children;
  const secondary = () => h.node('asset-detail-secondary-price').props.children;
  assert.equal(primary(), '$900'); assert.equal(secondary(), '1,234,567원');
  await h.press('asset-currency-krw');
  assert.equal(primary(), '1,234,567원'); assert.equal(secondary(), '$900');
  assert.equal(h.node('asset-change-rate').props.children, '전일대비 +2.5%');
  assert.deepEqual(h.navigation, []);
  await h.press('asset-currency-usd'); assert.equal(primary(), '$900');
});

test('the chart follows the USD/KRW toggle at the shown price\'s own rate, over the same candles and viewport', async (t) => {
  const h = inlineTradingHarness();
  h.ticker = { type: 'asset_ticker', assetId: 'bnb', priceLocal: '900', priceCurrency: 'USD',
    priceKrw: '1234567', priceKrwState: 'available', changeRate: '2.50' };
  await openDetail(h); t.after(h.close);
  const dollars = chart(h);
  assert.deepEqual([dollars.currencyCode, dollars.displayPriceDecimals, dollars.displayRate], ['USD', 4, undefined]);
  await h.press('asset-currency-krw');
  const won = chart(h);
  // The header's won price over its dollar price: the chart's current price is the header's.
  assert.deepEqual([won.currencyCode, won.displayRate], ['KRW', 1234567 / 900]);
  assert.equal(won.displayPriceDecimals, 1, '4 dollar decimals less the rate\'s 3 digits');
  // Display only: the same candles, live price and viewport identity (no reset).
  assert.equal(JSON.stringify(won.candles) === JSON.stringify(dollars.candles), true, 'the same candle values');
  assert.deepEqual([won.currentPrice, won.viewportResetKey], [dollars.currentPrice, dollars.viewportResetKey]);
  await h.press('asset-currency-usd');
  assert.deepEqual([chart(h).currencyCode, chart(h).displayRate], ['USD', undefined]);
});

test('without an available won price the chart stays in dollars, as the header', async (t) => {
  const h = inlineTradingHarness();
  h.ticker = { type: 'asset_ticker', assetId: 'bnb', priceLocal: '900', priceCurrency: 'USD',
    priceKrw: '1234567', priceKrwState: 'available', changeRate: '2.50' };
  await openDetail(h); t.after(h.close);
  await h.press('asset-currency-krw');
  assert.equal(chart(h).currencyCode, 'KRW');
  // The next ticker's conversion failed: no older rate is kept.
  h.ticker = { ...h.ticker, priceKrw: null, priceKrwState: 'unavailable' }; await h.update();
  assert.equal(h.node('asset-detail-primary-price').props.children, '$900');
  assert.deepEqual([chart(h).currencyCode, chart(h).displayRate], ['USD', undefined]);
});

test('unavailable ticker KRW never borrows REST conversion', async (t) => {
  const h = inlineTradingHarness();
  h.ticker = { type: 'asset_ticker', assetId: 'bnb', priceLocal: '900', priceCurrency: 'USD',
    priceKrw: null, priceKrwState: 'unavailable', changeRate: '2.50' };
  await openDetail(h); t.after(h.close);
  assert.equal(h.node('asset-detail-primary-price').props.children, '$900');
  assert.equal(h.node('asset-detail-secondary-price').props.children, '원 환산 불가');
  assert.equal(h.node('asset-currency-krw').props.accessibilityState.disabled, true);
  await h.press('asset-currency-krw');
  assert.equal(h.node('asset-detail-primary-price').props.children, '$900');
  assert.doesNotMatch(text(h), /1,054,259원/);
});

test('domestic KRW stock has no invented USD conversion', async (t) => {
  const h = inlineTradingHarness(); h.assetId = 'samsung';
  await openDetail(h); t.after(h.close);
  assert.equal(h.node('asset-detail-name').props.children, '삼성전자');
  assert.equal(h.node('asset-detail-english-name').props.children, '(005930)', 'the code under the KRX listing name');
  assert.match(h.node('asset-name-selector').props.accessibilityLabel, /현재 삼성전자/);
  assert.match(h.node('asset-detail-primary-price').props.children, /70,000/);
  assert.equal(h.node('asset-currency-usd') === undefined, true);
  assert.equal(h.node('asset-currency-krw') === undefined, true);
});

test('changing assets restores USD as the default display choice', async (t) => {
  const h = inlineTradingHarness(); await openDetail(h); t.after(h.close);
  await h.press('asset-currency-krw');
  assert.equal(h.node('asset-currency-krw').props.accessibilityState.selected, true);
  h.assetId = 'btc'; await h.update();
  assert.equal(h.node('asset-currency-usd').props.accessibilityState.selected, true);
  assert.match(h.node('asset-detail-primary-price').props.children, /^\$/);
});

test('settlement badge shows USD for Binance and stays separate from the display toggle', async (t) => {
  const h = inlineTradingHarness();
  await openDetail(h); t.after(h.close);
  assert.equal(h.node('asset-settlement-currency').children.join(''), 'USD');
  assert.doesNotMatch(JSON.stringify(h.node('asset-settlement-currency').children), /USDT/);
  assert.ok(text(h).indexOf('asset-detail-name') < text(h).indexOf('asset-settlement-currency'));
  await h.press('asset-currency-krw');
  assert.equal(h.node('asset-settlement-currency').children.join(''), 'USD');
});

test('a US listing reads by its Korean name with `(English) · SYMBOL` under it at 320px and fontScale 2', async (t) => {
  const h = inlineTradingHarness();
  h.assetId = 'samsung';
  Object.assign(h.assets.samsung, { name: 'Apple Inc.', symbol: 'AAPL', market: 'NAS', assetType: 'us_stock',
    priceCurrency: 'USD', settlementCurrency: 'USD' });
  h.dimensions = { width: 320, height: 700, fontScale: 2 };
  await openDetail(h); t.after(h.close);
  assert.equal(h.node('asset-detail-name').children.join(''), '애플');
  assert.equal(h.node('asset-detail-english-name').children.join(''), '(Apple Inc.) · AAPL');
  assert.equal(h.node('asset-detail-english-name').props.numberOfLines, undefined, 'a long English name wraps, never cut');
  const screen = text(h);
  assert.ok(screen.indexOf('asset-detail-name') < screen.indexOf('asset-detail-english-name'));
  assert.ok(screen.indexOf('asset-detail-english-name') < screen.indexOf('asset-detail-primary-price'));
});

test('domestic asset shows KRW and a long name wraps beside the badge', async (t) => {
  const h = inlineTradingHarness();
  h.assetId = 'samsung';
  // A code outside the listing-name map shows the asset's own (long) name.
  h.assets.samsung.symbol = '900010';
  h.assets.samsung.name = '아주 긴 이름을 가진 국내 상장 종목 삼성전자 보통주';
  await openDetail(h); t.after(h.close);
  assert.equal(h.node('asset-settlement-currency').children.join(''), 'KRW');
  assert.equal(h.node('asset-detail-name').children.join(''), h.assets.samsung.name);
  assert.equal(h.node('asset-detail-english-name').props.children, '(900010)', 'its code below, never an English line');
  const selector = h.node('asset-name-selector');
  assert.equal(selector.props.style.maxWidth, '100%');
  assert.equal(selector.props.style.flexDirection, 'row');
  assert.equal(h.node('asset-detail-name').props.style.flexShrink, 1);
  assert.equal(h.node('asset-detail-name').props.numberOfLines, undefined);
});

test('shows a wrapping holding summary strip when held and hides it when unheld or position read fails', async (t) => {
  const held = inlineTradingHarness();
  held.dimensions = { width: 320, height: 700, fontScale: 2 };
  await openDetail(held); t.after(held.close);
  const strip = held.node('asset-detail-holding-strip');
  assert.equal(strip !== undefined, true);
  assert.match(strip.props.accessibilityLabel, /내 보유, 평단가 \$700/);
  const stripTexts = strip.findAll((node: any) => node.type === 'Text');
  assert.equal(stripTexts.every((node: any) => node.props.numberOfLines === undefined), true, 'holding figures wrap instead of clipping');

  // A failed refresh never keeps showing stale holding data as confirmed.
  held.positionState = { isError: true };
  await held.update();
  assert.equal(held.node('asset-detail-holding-strip') === undefined, true);

  const unheld = inlineTradingHarness();
  unheld.positions.general = '0';
  await openDetail(unheld); t.after(unheld.close);
  assert.equal(unheld.node('asset-detail-holding-strip') === undefined, true);
});

test('OrderSuccessBottomSheet 주문내역 보기 routes to TradeHistory with the bound accountId', async (t) => {
  const h = inlineTradingHarness();
  await h.mount(); t.after(h.close);
  await act(async () => h.success().onGoOrderHistory());
  assert.deepEqual(h.navigation.at(-1), ['TradeHistory', { accountId: 'general' }]);
});
