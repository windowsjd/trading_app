import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { TEST_IDS } from '../../constants/testIds.ts';

const require = createRequire(import.meta.url);
const { interactionHarness, React, act } = require('../../../test/interactionTestHarness.cjs');
const { QueryClient, QueryClientProvider } = require('@tanstack/react-query');
// The module instance the screens load natively: flipping it here is guest browsing.
const guestState = require(resolve('src/features/auth/guestBrowsing.ts'));

const unauthorized = () => Object.assign(new Error('401'), { isAxiosError: true, response: { status: 401, data: { error: { code: 'UNAUTHORIZED' } } } });
const flush = async () => { await act(async () => { await new Promise((done) => setTimeout(done, 30)); }); };
const signInMocks = {
  '../../components/guest/GuestSignIn': { GuestSignInPanel: 'GuestSignInPanel', GuestSignInActions: 'GuestSignInActions' },
};

afterEach(() => guestState.setGuestBrowsing(false));
// The list harness, shared with the search tests below.
const marketHarnessFor: { search: (result: Record<string, unknown>, searchResult?: Record<string, unknown>) => any } = { search: () => { throw new Error('unset'); } };

describe('Market list in guest browsing', () => {
  function marketHarness(result: Record<string, unknown>, searchResult: Record<string, unknown> = {}) {
    const h: any = interactionHarness();
    h.native.SafeAreaView = 'SafeAreaView';
    h.native.TextInput = 'TextInput';
    h.native.FlatList = (props: any) => React.createElement('FlatList', { testID: props.testID }, props.ListHeaderComponent,
      props.data.length ? props.data.map((item: any) => React.createElement(React.Fragment, { key: props.keyExtractor(item) }, props.renderItem({ item }))) : props.ListEmptyComponent);
    h.tickers = [];
    h.futures = [];
    h.queries = [];
    const Screen = h.load('src/screens/market/MarketScreen.tsx', {
      '@react-navigation/native': { useIsFocused: () => true },
      ...signInMocks,
      './FuturesMarketList': {
        FuturesMarketControls: 'FuturesMarketControls', FuturesMarketRows: 'FuturesMarketRows', __esModule: true,
        useFuturesMarket: (options: unknown) => { h.futures.push(options); return {}; },
      },
      // The inline search's own query (2026-12-17).
      '../../features/market/useMarketAssetSearch': { useMarketAssetSearch: (options: any) => ({
        searchQuery: { isFetching: false, refetch: async () => {}, isLoading: false, data: undefined, ...(options.enabled ? searchResult : {}) },
        items: [], hasPriceErrors: false, trimmedSearchText: options.searchText.trim(), refreshSort: { current: false },
      }) },
      '@tanstack/react-query': {
        useQueryClient: () => ({}),
        useQuery: () => ({ data: undefined, isLoading: false, isError: false }),
        useInfiniteQuery: (options: any) => {
          h.queries.push(options);
          return { isFetching: false, refetch: async () => {}, isLoading: false, data: undefined, ...result };
        },
      },
      '../../features/market/api': { getAssets: async () => {} },
      '../../features/market/MarketSortControl': { default: 'SortControl', __esModule: true },
      '../../features/market/MarketAssetRow': { MarketAssetRow: 'AssetRow' },
      '../../features/market/marketPresentation': {
        getMarketSessionLabel: () => '',
        getMarketSessionDisplay: () => ({ label: '', tone: 'unknown', color: '#0f0005' }),
      },
      '../../features/market/useMarketTickers': { useMarketTickers: (options: any) => {
        h.tickers.push(options.enabled);
        return { tickersByAssetId: new Map(), staleAssetIds: new Set() };
      } },
      '../../features/auth/useAdminDiagnostics': { useAdminDiagnostics: () => false },
      '../../constants/env': { buildWsUrl: () => 'ws://fixture/api/v1/ws' },
      ...Object.fromEntries(['ErrorState', 'EmptyState', 'AdminDiagnosticPanel'].map((name) => ['../../components/states/' + name, { default: name, __esModule: true }])),
    }).default;
    const navigation: any = { navigate() {}, setParams() {} };
    h.navigation = navigation;
    h.renderer = h.render(React.createElement(Screen, { navigation: { navigate: (...args: unknown[]) => navigation.navigate(...args), setParams: () => {} }, route: { params: {} } }));
    h.all = (type: string) => h.renderer.root.findAll((n: any) => n.type === type);
    h.tab = (id: string) => act(() => h.renderer.root.findAll((n: any) => n.type === 'Pressable' && n.props.testID === id)[0].props.onPress());
    // Types into the inline search field and waits out its pause.
    h.search = async (text: string) => {
      act(() => h.renderer.root.findAll((n: any) => n.type === 'TextInput' && n.props.testID === TEST_IDS.market.searchInput)[0].props.onChangeText(text));
      await act(async () => { await new Promise((done) => setTimeout(done, 260)); });
    };
    return h;
  }
  marketHarnessFor.search = marketHarness;

  it('a market the server keeps from guests shows a sign-in panel, never the error state', (t) => {
    guestState.setGuestBrowsing(true);
    const h = marketHarness({ isError: true, error: unauthorized() });
    t.after(() => act(() => h.renderer.unmount()));
    const panels = h.all('GuestSignInPanel');
    assert.equal(panels.length, 1);
    assert.equal(panels[0].props.title, '로그인하면 국내주식 시세를 확인할 수 있습니다.');
    assert.equal(h.all('ErrorState').length, 0);
    assert.deepEqual(h.tickers.filter(Boolean), [], 'a guest never opens the realtime socket');
    // The 401 is final: the list query does not retry it.
    assert.equal(h.queries.at(-1).retry(0, unauthorized()), false);
  });

  it("선물 is the contracts' market data for a guest: the list, its controls, and a detail without an account", (t) => {
    guestState.setGuestBrowsing(true);
    const h = marketHarness({ data: { pages: [{ assets: [] }] } });
    const navigated: unknown[][] = [];
    t.after(() => act(() => h.renderer.unmount()));
    h.tab('market-tab-crypto');
    h.tab('crypto-product-futures');
    assert.equal(h.all('FuturesMarketRows').length, 1);
    assert.equal(h.all('FuturesMarketControls').length, 1);
    assert.equal(h.futures.at(-1).active, true, 'the contract list is read');
    // A row opens the contract's detail with no account to bind.
    h.navigation.navigate = (...args: unknown[]) => navigated.push(args);
    h.futures.at(-1).onSelect(null, 'fut-btc');
    assert.deepEqual(navigated, [['FuturesDetail', { instrumentId: 'fut-btc' }]]);
  });

  it('a guest list re-reads itself only while in front, and stops after a sign-in 401', (t) => {
    guestState.setGuestBrowsing(true);
    const h = marketHarness({ data: { pages: [{ assets: [] }] } });
    t.after(() => act(() => h.renderer.unmount()));
    const options = h.queries.at(-1);
    assert.equal(options.enabled, true);
    assert.equal(typeof options.refetchInterval, 'function');
    assert.equal(options.refetchInterval({ state: { error: null } }), guestState.GUEST_LIST_REFRESH_MS);
    assert.equal(options.refetchInterval({ state: { error: unauthorized() } }), false, 'nothing to refresh');
  });

  it("members keep the error state, the socket and the account's futures list", (t) => {
    const h = marketHarness({ isError: true, error: unauthorized() });
    t.after(() => act(() => h.renderer.unmount()));
    assert.equal(h.all('ErrorState').length, 1);
    assert.equal(h.all('GuestSignInPanel').length, 0);
    assert.equal(h.queries.at(-1).retry, undefined, 'the default retry policy is untouched');
    assert.equal(h.queries.at(-1).refetchInterval, undefined, 'a member is never polled (the socket)');
    h.tab('market-tab-crypto');
    h.tab('crypto-product-futures');
    assert.equal(h.all('FuturesMarketRows').length, 1);
    assert.equal(h.futures.at(-1).active, true);
  });
});

describe('Futures market list in guest browsing', () => {
  const instrument = (id: string, symbol: string, quoteVolume: string) => ({
    id, isActive: true, productType: 'synthetic_perpetual', settlementCurrency: 'USD',
    underlying: { assetId: `asset-${id}`, symbol, name: symbol, market: 'BINANCE', displayPriceDecimals: 2 },
    referencePrice: '100.00000000', referencePriceEvidence: { effectiveAt: new Date().toISOString(), capturedAt: new Date().toISOString() },
    markPrice: '100.00000000', markState: 'fresh',
    marketStats: { state: 'available', priceChangePercent: '1.5', quoteVolume, windowOpenTime: 'x', windowCloseTime: 'y', receivedAt: 'z' },
  });

  function futuresHarness(market: () => Promise<unknown>) {
    const h: any = interactionHarness();
    h.native.TextInput = 'TextInput';
    h.reads = [] as string[];
    h.selected = [] as unknown[][];
    const module = h.load('src/screens/market/FuturesMarketList.tsx', {
      ...signInMocks,
      '@react-navigation/native': { useIsFocused: () => true },
      '../../features/tradingAccount/TradingAccountContext': { useTradingAccount: () => ({ selectedAccountId: null }) },
      '../../features/futures/api': {
        getFuturesInstruments: async () => { h.reads.push('account'); throw new Error('account read'); },
        getFuturesMarketInstruments: async () => { h.reads.push('market'); return market(); },
        isAccountFuturesInstruments: (read: object) => 'tradingAccountId' in read,
      },
      '../../features/market/MarketSortControl': { default: 'SortControl', __esModule: true },
      '../../features/market/MarketAssetRow': { default: 'AssetRow', __esModule: true },
      '../../components/states/ErrorState': { default: 'ErrorState', __esModule: true },
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    // The list's query options, as passed (its poll).
    const observe = client.getQueryCache().subscribe((event: any) => { if (event?.query?.options) h.options = event.query.options; });
    function Probe() {
      const favorites = { guest: guestState.isGuestBrowsing(), assetIds: null, futuresIds: null, isError: false, toggleFutures() {} };
      const market = module.useFuturesMarket({ active: true, sort: 'turnover_desc', favorites, favoritesOnly: false, onSelect: (...args: unknown[]) => h.selected.push(args) });
      h.market = market;
      return React.createElement(React.Fragment, null,
        React.createElement(module.FuturesMarketControls, { market, sort: 'turnover_desc', onSortChange() {}, favoritesOnly: false, onToggleFavoritesOnly() {} }),
        React.createElement(module.FuturesMarketRows, { market }));
    }
    h.renderer = h.render(React.createElement(QueryClientProvider, { client }, React.createElement(Probe)));
    h.close = () => { observe(); act(() => h.renderer.unmount()); client.clear(); };
    h.all = (type: string) => h.renderer.root.findAll((n: any) => n.type === type);
    return h;
  }

  it('lists the contracts from the market-data route with no account, and opens one without an account', async (t) => {
    guestState.setGuestBrowsing(true);
    const h = futuresHarness(async () => ({ evaluatedAt: new Date().toISOString(), clientRequestedAt: Date.now(),
      instruments: [instrument('fut-eth', 'ETHUSDT', '200'), instrument('fut-btc', 'BTCUSDT', '900')] }));
    t.after(h.close);
    await flush();
    assert.deepEqual(h.reads, ['market'], 'never the account route');
    assert.equal(h.market.state, 'ready');
    assert.deepEqual(h.all('AssetRow').map((row: any) => row.props.testID), ['futures-market-fut-btc', 'futures-market-fut-eth']);
    // No capabilities in market data: no trading-restriction notice.
    assert.equal(JSON.stringify(h.renderer.toJSON()).includes('신규 선물 거래가 제한'), false);
    act(() => h.market.press('fut-btc'));
    assert.deepEqual(h.selected, [[null, 'fut-btc']]);
  });

  it('a 401 is a sign-in panel; any other failure stays the error state', async (t) => {
    guestState.setGuestBrowsing(true);
    const refused = futuresHarness(async () => { throw unauthorized(); });
    t.after(refused.close);
    await flush();
    assert.equal(refused.market.state, 'signIn');
    assert.equal(refused.all('GuestSignInPanel').length, 1);
    assert.equal(refused.all('ErrorState').length, 0);

    assert.deepEqual(refused.reads, ['market'], 'a 401 is final: no retry');
    assert.equal(refused.options.refetchInterval({ state: { error: unauthorized() } }), false, 'and no more polling');

    const failed = futuresHarness(async () => { throw Object.assign(new Error('503'), { isAxiosError: true, response: { status: 503 } }); });
    t.after(failed.close);
    // One retry for a blip (React Query's 1 s delay), then the error state.
    await act(async () => { await new Promise((done) => setTimeout(done, 1300)); });
    assert.deepEqual(failed.reads, ['market', 'market']);
    assert.equal(failed.market.state, 'error');
    assert.equal(failed.all('ErrorState').length, 1);
    assert.equal(failed.all('GuestSignInPanel').length, 0);
  });
});

describe('Market search in guest browsing', () => {
  // The Market screen's inline search (2026-12-17), over an empty market list.
  const searchHarness = (searchQuery: Record<string, unknown>) => marketHarnessFor.search({ data: { pages: [{ assets: [] }] } }, { isError: true, ...searchQuery });

  it('keeps the search field and shows a sign-in panel for a refused market', async (t) => {
    guestState.setGuestBrowsing(true);
    const h = searchHarness({ error: unauthorized() });
    t.after(() => act(() => h.renderer.unmount()));
    await h.search('ab');
    assert.equal(h.all('ErrorState').length, 0);
    assert.equal(h.all('TextInput').length, 1, 'the field is not replaced');
    assert.equal(h.all('TextInput')[0].props.value, 'ab');
    const panels = h.all('GuestSignInPanel');
    assert.deepEqual(panels.map((panel: any) => panel.props.title), ['로그인하면 이 시장의 종목을 검색할 수 있습니다.']);
    assert.deepEqual(h.tickers.filter(Boolean), []);
  });

  it('a member sees the error under the field, which keeps its text', async (t) => {
    const h = searchHarness({ error: unauthorized() });
    t.after(() => act(() => h.renderer.unmount()));
    await h.search('ab');
    assert.equal(h.all('ErrorState').length, 1);
    assert.equal(h.all('GuestSignInPanel').length, 0);
    assert.deepEqual(h.all('TextInput').map((field: any) => field.props.value), ['ab']);
  });

  it('Korean-name matches skip a market the server keeps from guests instead of failing the search', async (t) => {
    guestState.setGuestBrowsing(true);
    const h: any = interactionHarness();
    const reads: any[] = [];
    const btc = { id: 'btc', symbol: 'BTC', name: 'Bitcoin', market: 'BINANCE', assetType: 'crypto' };
    const api = { getAssets: async (params: any) => {
      reads.push(params);
      // The server: crypto is guest-readable, stock lists are not.
      if (params.assetType === 'us_stock' || params.assetType === 'domestic_stock') throw unauthorized();
      return { assets: [btc], pagination: { offset: 0, limit: 20, total: 1, returned: 1, nextOffset: null }, priceErrors: [] };
    } };
    const { useMarketAssetSearch } = h.load('src/features/market/useMarketAssetSearch.ts', { './api': api });
    let result: any;
    function Probe() {
      result = useMarketAssetSearch({ scope: 'all', searchText: '애플', sort: 'turnover_desc', enabled: true });
      return result.searchQuery.isError ? 'error' : null;
    }
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const renderer = h.render(React.createElement(QueryClientProvider, { client }, React.createElement(Probe)));
    t.after(() => { act(() => renderer.unmount()); client.clear(); });
    await flush();
    assert.equal(result.searchQuery.isError, false);
    assert.deepEqual(result.items.map((item: any) => item.id), ['btc']);
    assert.equal(reads.some((params) => params.assetType === 'us_stock'), true, 'the Korean-name list was asked for');
  });
});

describe('asset detail in guest browsing', () => {
  const { inlineTradingHarness } = require('../../../test/inlineTradingHarness.cjs');

  it('매수하기/매도하기 open the sign-in sheet; no order screen, quote or account read', async (t) => {
    guestState.setGuestBrowsing(true);
    const h = inlineTradingHarness();
    h.accountId = null;
    h.Screen = h.Detail;
    await h.mount();
    t.after(h.close);
    const requestsBefore = h.requests.length;

    assert.equal(h.node('asset-sign-in') === undefined, true, 'closed until pressed');
    assert.equal(JSON.stringify(h.renderer.toJSON()).includes('계정이 없습니다.'), false);
    for (const id of [TEST_IDS.assetDetail.openBuyOrder, TEST_IDS.assetDetail.openSellOrder]) {
      assert.equal(h.node(id).props.state, 'enabled', id);
      await h.press(id);
      assert.equal(h.node('asset-sign-in') !== undefined, true, id);
      assert.equal(JSON.stringify(h.renderer.toJSON()).includes('매수·매도 주문은 로그인한 뒤 나의 가상투자 계정으로 할 수 있습니다.'), true);
      await h.press('asset-sign-in-close');
      await h.flush();
    }
    assert.deepEqual(h.navigation.filter((args: unknown[]) => args[0] === 'Order'), []);
    assert.equal(h.requests.length, requestsBefore, 'no order or account request');
  });

  it('a member without an account keeps the disabled buttons and their notice', async (t) => {
    const h = inlineTradingHarness();
    h.accountId = null;
    h.Screen = h.Detail;
    await h.mount();
    t.after(h.close);
    assert.equal(JSON.stringify(h.renderer.toJSON()).includes('계정이 없습니다.'), true);
    // The harness draws CTAButton as a host: its `state` is the contract.
    assert.equal(h.node(TEST_IDS.assetDetail.openBuyOrder).props.state, 'disabled');
    assert.equal(h.node(TEST_IDS.assetDetail.openSellOrder).props.state, 'disabled');
    assert.equal(h.node('asset-sign-in') === undefined, true);
  });
});
