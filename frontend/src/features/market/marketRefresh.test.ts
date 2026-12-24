import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { it } from 'node:test';
import type { GetAssetsParams } from './api.ts';
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require('@tanstack/react-query');
const {
  interactionHarness,
  React,
  act,
} = require('../../../test/interactionTestHarness.cjs');

// The market list, and the same screen's inline search (2026-12-17).
for (const screen of ['MarketScreen', 'MarketScreen search'] as const) {
  it(`${screen} refreshes the first page and carries the new token through real infinite Query`, async () => {
    const h = interactionHarness('android');
    Object.assign(h.native, {
      SafeAreaView: 'SafeAreaView',
      FlatList: 'FlatList',
      TextInput: 'TextInput',
    });
    h.native.FlatList = (props: { ListHeaderComponent?: unknown }) =>
      React.createElement('FlatList', props, props.ListHeaderComponent);
    const requests: GetAssetsParams[] = [];
    let token = 'initial-order';
    const marketApi = {
      getAssets: async (params: GetAssetsParams) => {
        requests.push(params);
        if (params.sortRefresh) token = 'refreshed-order';
        const offset = params.offset ?? 0;
        return {
          assets: [{ id: `${token}-${offset}` }],
          priceErrors: [],
          sortSnapshot: token,
          pagination: {
            offset,
            limit: 20,
            returned: 20,
            total: 60,
            nextOffset: offset < 40 ? offset + 20 : null,
          },
        };
      },
    };
    const Screen = h.load('src/screens/market/MarketScreen.tsx', {
      '@react-navigation/native': { useIsFocused: () => true },
      '@react-navigation/elements': { useHeaderHeight: () => 56 },
      './FuturesMarketList': { FuturesMarketControls: 'FuturesMarketControls', FuturesMarketRows: 'FuturesMarketRows', useFuturesMarket: () => ({}), __esModule: true },
      '../../features/market/MarketSortControl': {
        __esModule: true,
        default: 'SortControl',
      },
      '../../features/market/MarketAssetRow': {
        __esModule: true,
        default: 'AssetRow',
        MarketAssetRow: 'AssetRow',
      },
      '../../features/auth/useAdminDiagnostics': {
        useAdminDiagnostics: () => false,
      },
      '../../features/market/useMarketTickers': {
        useMarketTickers: () => ({
          tickersByAssetId: {},
          staleAssetIds: new Set(),
          showReconnectBanner: false,
        }),
      },
      '../../constants/env': { buildWsUrl: () => undefined },
      ...Object.fromEntries(
        [
          'FullPageLoading',
          'ErrorState',
          'EmptyState',
          'AdminDiagnosticPanel',
        ].map((name) => [
          '../../components/states/' + name,
          { __esModule: true, default: name },
        ]),
      ),
      '../../features/market/api': marketApi,
      // Both screens share the real search/list hook over the same fixture API.
      '../../features/market/useMarketAssetSearch': h.load(
        'src/features/market/useMarketAssetSearch.ts',
        { './api': marketApi },
      ),
    }).default;
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
    const renderer = h.render(
      React.createElement(
        QueryClientProvider,
        { client },
        React.createElement(Screen, {
          navigation: { navigate() {} },
          route: { params: {} },
        }),
      ),
    );
    const flush = async () => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 25));
      });
    };
    const list = () => renderer.root.findByType('FlatList');
    try {
      await flush();
      if (screen === 'MarketScreen search') {
        act(() =>
          renderer.root
            .findByProps({ testID: 'market-search-input' })
            .props.onChangeText('SAM'),
        );
        // The search is sent once typing pauses; the market list's own first page came before it.
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 210)); });
        await flush();
        assert.deepEqual(requests.map((params) => params.search), [undefined, 'SAM']);
        requests.shift();
      }
      act(() => list().props.onEndReached());
      await flush();
      assert.equal(requests[1].sortSnapshot, 'initial-order');
      act(() => { void list().props.refreshControl.props.onRefresh(); });
      await flush();
      assert.equal(requests[2].sortRefresh, true);
      assert.equal(requests[2].offset, 0);
      assert.equal(requests[2].sortSnapshot, undefined);
      assert.equal(requests[3].sortSnapshot, 'refreshed-order');
      assert.equal(requests[3].sortRefresh, false);
      assert.deepEqual(
        list().props.data.map((item: { id: string }) => item.id),
        ['refreshed-order-0', 'refreshed-order-20'],
      );
      act(() => list().props.onEndReached());
      await flush();
      assert.equal(requests[4].sortRefresh, false);
      assert.equal(requests[4].sortSnapshot, 'refreshed-order');
    } finally {
      act(() => renderer.unmount());
      client.clear();
    }
  });
}

it('serializes an explicit fresh request through the existing Assets API', async () => {
  const { load } = require('../../../test/ledgerTestHarness.cjs');
  let path = '';
  const api = load(require.resolve('./api.ts'), {
    '../../services/api/client': {
      apiClient: {
        get: async (url: string) => {
          path = url;
          return {
            data: { data: { assets: [], pagination: { nextOffset: null } } },
          };
        },
      },
    },
  });
  await api.getAssets({ sortBy: 'turnover', sortRefresh: true, offset: 0 });
  assert.equal(
    new URL(path, 'https://fixture.invalid').searchParams.get('sortRefresh'),
    'true',
  );
});

it('Market consumes repeated Home category intents and preserves subsequent manual tab choices', async () => {
  const h = interactionHarness();
  h.native.SafeAreaView = 'SafeAreaView';
  h.native.TextInput = 'TextInput';
  let dismissed = 0;
  h.native.Keyboard = { dismiss: () => { dismissed += 1; } };
  h.native.FlatList = props => React.createElement('FlatList', props, props.ListHeaderComponent);
  const categories: string[] = [];
  const Screen = h.load('src/screens/market/MarketScreen.tsx', {
    '@react-navigation/native': { useIsFocused: () => true },
    './FuturesMarketList': { FuturesMarketControls: 'FuturesMarketControls', FuturesMarketRows: 'FuturesMarketRows', useFuturesMarket: () => ({}), __esModule: true },
    '@tanstack/react-query': {
      useQueryClient: () => ({}),
      useQuery: () => ({ data: undefined, isLoading: false, isError: false }),
      useInfiniteQuery: options => {
        categories.push(options.queryKey[2]);
        return { data: { pages: [] }, isLoading: false, isFetching: false, refetch: async () => {} };
      },
    },
    '../../features/market/api': { getAssets: async () => {} },
    '../../features/market/useMarketAssetSearch': { useMarketAssetSearch: () => ({
      searchQuery: { isFetching: false, isLoading: false, data: undefined, refetch: async () => {} },
      items: [], hasPriceErrors: false, trimmedSearchText: '', refreshSort: { current: false },
    }) },
    '../../features/market/MarketSortControl': { default: 'SortControl', __esModule: true },
    '../../features/market/MarketAssetRow': { MarketAssetRow: 'AssetRow' },
    '../../features/market/useMarketTickers': { useMarketTickers: () => ({ tickersByAssetId: new Map(), staleAssetIds: new Set() }) },
    '../../features/auth/useAdminDiagnostics': { useAdminDiagnostics: () => false },
    '../../constants/env': { buildWsUrl: () => null },
    ...Object.fromEntries(['FullPageLoading', 'ErrorState', 'EmptyState', 'AdminDiagnosticPanel'].map(name => ['../../components/states/' + name, { default: name, __esModule: true }])),
  }).default;
  let navigateCategory;
  let params;
  function Fixture() {
    const [routeParams, setRouteParams] = React.useState({ assetType: 'us_stock' });
    params = routeParams;
    navigateCategory = assetType => setRouteParams({ assetType });
    const navigation = React.useMemo(() => ({ navigate() {}, setParams: change => setRouteParams(previous => ({ ...previous, ...change })) }), []);
    return React.createElement(Screen, { navigation, route: { params: routeParams } });
  }
  const renderer = h.render(React.createElement(Fixture));
  try {
    assert.equal(categories.at(-1), 'us_stock'); assert.equal(params.assetType, undefined);
    const tab = id => renderer.root.findAllByType('Pressable').find(n => n.props.testID === id);
    act(() => tab('market-tab-crypto').props.onPress());
    assert.equal(categories.at(-1), 'crypto');
    act(() => navigateCategory('us_stock'));
    assert.equal(categories.at(-1), 'us_stock'); assert.equal(params.assetType, undefined);
    act(() => tab('market-tab-domestic').props.onPress());
    assert.equal(categories.at(-1), 'domestic_stock');
    // A category intent shows that market's list: a search typed before is cleared, its keyboard lowered.
    const field = () => renderer.root.findAll(n => n.type === 'TextInput' && n.props.testID === 'market-search-input')[0];
    act(() => field().props.onChangeText('삼성'));
    const before = dismissed;
    act(() => navigateCategory('crypto'));
    assert.deepEqual([field().props.value, categories.at(-1), dismissed - before], ['', 'crypto', 1]);
  } finally { act(() => renderer.unmount()); }
});
