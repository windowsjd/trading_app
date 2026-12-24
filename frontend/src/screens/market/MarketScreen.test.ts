import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createRequire } from 'node:module';

function read(sourcePath: string) {
  return readFileSync(path.join(process.cwd(), 'src', sourcePath), 'utf8');
}

const marketScreen = read('screens/market/MarketScreen.tsx');
// The search is inline (2026-12-17): its field and its results live in the Market screen.
const marketSearch = marketScreen + read('screens/market/MarketSearchField.tsx');
const marketApi = read('features/market/api.ts');
const marketRow = read('features/market/MarketAssetRow.tsx');
const viewStates = read('models/enums/viewState.ts');

describe('MarketScreen partial-price warning policy', () => {
  it('keeps API price errors without rendering the main-market warning', () => {
    assert.match(marketApi, /priceErrors\?: AssetPriceErrorDto\[\]/u);
    assert.doesNotMatch(marketScreen, /hasPriceErrors/u);
    assert.doesNotMatch(marketScreen, /market_partial_price_unavailable/u);
    assert.doesNotMatch(
      marketScreen,
      /일부 종목 시세를 아직 불러오지 못했습니다\./u,
    );
    assert.doesNotMatch(viewStates, /market_partial_price_unavailable/u);
  });

  it('continues to render every API item through the existing price policy', () => {
    // The list shows the market's rows, or the search's while a text is typed.
    assert.match(marketScreen, /const listed = searching \? searchItems : items;/u);
    assert.match(marketScreen, /data=\{futuresMarket \? \[\] : rows\}/u);
    assert.match(marketScreen, /renderItem=\{\(\{ item, index \}\) =>/u);
    assert.match(marketScreen, /<MarketAssetRow/u);
    assert.match(marketRow, /getAssetPriceText\(displayItem\)/u);
  });

  it('keeps the realtime reconnect warning', () => {
    assert.match(marketScreen, /\{isAdmin && showReconnectBanner \? \(/u);
    assert.match(
      marketScreen,
      /실시간 연결이 불안정합니다\. 마지막 수신 가격을 표시하고\s+있습니다\./u,
    );
    assert.match(marketScreen, /style=\{styles\.inlineWarning\}/u);
  });

  it('keeps normal pagination and does not add an account-mode warning branch', () => {
    // One list pages whichever query it shows: the market's, or the search's.
    assert.match(marketScreen, /const pagedQuery = searching \? searchQuery : marketQuery;/u);
    assert.match(marketScreen, /pagedQuery\.hasNextPage/u);
    assert.match(marketScreen, /pagedQuery\.fetchNextPage\(\)/u);
    assert.doesNotMatch(marketScreen, /selectedAccount\?\.mode\s*===/u);
  });

  it('search results carry their own price errors to their rows, like the market list', () => {
    assert.match(marketSearch, /const shownPages = searching \? searchQuery\.data\?\.pages : marketQuery\.data\?\.pages;/u);
    assert.match(marketSearch, /priceError=\{priceErrorsByAssetId\.get\(item\.id\)\}/u);
  });
});

it('uses the shared socket for market and search session transitions without per-client REST polling', () => {
  assert.match(marketScreen, /useMarketTickers/u);
  assert.match(marketSearch, /useMarketTickers/u);
  const detailChart = read('screens/asset/AssetChartScreen.tsx');
  assert.match(detailChart, /applyTickerMarketState/u);
  assert.match(detailChart, /latestTicker: ticker/u);
  // A member is never polled here: the only re-read is guest browsing's (no
  // socket), and guestRefetchInterval is false for members (guestBrowsing.test).
  for (const source of [marketScreen, marketSearch, detailChart]) {
    const polls = source.match(/refetchInterval\b[^\n]*/gu) ?? [];
    assert.equal(polls.length > 0, true);
    for (const poll of polls) assert.match(poll, /^refetchInterval: guestRefetchInterval\(/u, poll);
  }
});

describe('MarketScreen market switching', () => {
  const require = createRequire(import.meta.url);
  const { interactionHarness, React, act } = require('../../../test/interactionTestHarness.cjs');
  const row = (assetType: string, id: string) => ({ id, assetType });
  const ready = (assetType: string) => ({ data: { pages: [{ assets: [row(assetType, `${assetType}-1`), row(assetType, `${assetType}-2`)] }] }, isLoading: false, isError: false });

  function marketHarness() {
    const h = interactionHarness();
    h.native.SafeAreaView = 'SafeAreaView';
    // Renders the header, then the rows or the empty/loading/error slot.
    h.native.FlatList = (props: any) => React.createElement('FlatList', { testID: props.testID }, props.ListHeaderComponent,
      props.data.length ? props.data.map((item: any, index: number) => React.createElement(React.Fragment, { key: props.keyExtractor(item) }, props.renderItem({ item, index }))) : props.ListEmptyComponent);
    const results: Record<string, any> = {};
    const searchResults: Record<string, any> = {};
    const searches: any[] = [];
    h.native.TextInput = 'TextInput';
    const dismissed: number[] = [];
    h.native.Keyboard = { dismiss: () => dismissed.push(1) };
    const keys: string[] = [], refetches: string[] = [], subscribed: string[][] = [];
    const Screen = h.load('src/screens/market/MarketScreen.tsx', {
      '@react-navigation/native': { useIsFocused: () => true },
      './FuturesMarketList': { FuturesMarketControls: 'FuturesMarketControls', FuturesMarketRows: 'FuturesMarketRows', useFuturesMarket: () => ({}), __esModule: true },
      // The search's own query (useMarketAssetSearch): each text/scope answers from `searchResults`.
      '../../features/market/useMarketAssetSearch': { useMarketAssetSearch: (options: any) => {
        searches.push(options);
        const result = searchResults[`${options.scope}:${options.searchText}`] ?? { data: undefined, isLoading: options.enabled, isError: false };
        const items = result.data?.pages.flatMap((page: any) => page.assets) ?? [];
        return { searchQuery: { isFetching: false, refetch: async () => { refetches.push(`search:${options.searchText}`); }, ...result },
          items, hasPriceErrors: false, trimmedSearchText: options.searchText.trim(), refreshSort: { current: false } };
      } },
      '@tanstack/react-query': {
        useQueryClient: () => ({}),
        useQuery: () => ({ data: undefined, isLoading: false, isError: false, refetch: async () => {} }),
        useInfiniteQuery: (options: any) => {
          const assetType = options.queryKey[2];
          keys.push(assetType);
          // A market never fetched before is pending; each key owns its result.
          return { isFetching: false, refetch: async () => { refetches.push(assetType); }, ...(results[assetType] ?? { data: undefined, isLoading: true, isError: false }) };
        },
      },
      '../../features/market/api': { getAssets: async () => {} },
      '../../features/market/MarketSortControl': { default: 'SortControl', __esModule: true },
      '../../features/market/MarketAssetRow': { MarketAssetRow: 'AssetRow' },
      '../../features/market/marketPresentation': {
        getMarketSessionLabel: () => '',
        getMarketSessionDisplay: () => ({ label: '정규장 · 거래 중', tone: 'open', color: '#0f0014' }),
      },
      '../../features/market/useMarketTickers': { useMarketTickers: ({ assetIds }: any) => {
        subscribed.push(assetIds);
        return { tickersByAssetId: new Map(), staleAssetIds: new Set() };
      } },
      '../../features/auth/useAdminDiagnostics': { useAdminDiagnostics: () => false },
      '../../constants/env': { buildWsUrl: () => null },
      ...Object.fromEntries(['ErrorState', 'EmptyState', 'AdminDiagnosticPanel'].map(name => ['../../components/states/' + name, { default: name, __esModule: true }])),
    }).default;
    let rerender: () => void = () => {};
    function Fixture() {
      const [, setTick] = React.useState(0);
      rerender = () => setTick((tick: number) => tick + 1);
      const navigation = React.useMemo(() => ({ navigate() {}, setParams() {} }), []);
      return React.createElement(Screen, { navigation, route: { params: {} } });
    }
    results.domestic_stock = ready('domestic_stock');
    const renderer = h.render(React.createElement(Fixture));
    const find = (predicate: (n: any) => boolean) => renderer.root.findAll(predicate);
    return {
      h, results, keys, refetches, subscribed, renderer, searchResults, searches, dismissed,
      // Types into the inline field, then waits out the pause that sends the search.
      type: async (text: string) => {
        act(() => find((n: any) => n.type === 'TextInput' && n.props.testID === 'market-search-input')[0].props.onChangeText(text));
        await act(async () => { await new Promise((done) => setTimeout(done, 260)); });
      },
      field: () => find((n: any) => n.type === 'TextInput' && n.props.testID === 'market-search-input')[0],
      refresh: () => act(() => rerender()),
      tab: (id: string) => act(() => find((n: any) => n.type === 'Pressable' && n.props.testID === id)[0].props.onPress()),
      selected: (id: string) => find((n: any) => n.type === 'Pressable' && n.props.testID === id)[0].props.accessibilityState.selected,
      has: (id: string) => find((n: any) => typeof n.type === 'string' && n.props.testID === id).length > 0,
      rows: () => find((n: any) => n.type === 'AssetRow').map((n: any) => n.props.item.id),
      lasts: () => find((n: any) => n.type === 'AssetRow').map((n: any) => n.props.last),
      errors: () => find((n: any) => n.type === 'ErrorState'),
      slides: () => h.animations.filter((a: any) => a.type === 'spring').map((a: any) => a.options.toValue),
    };
  }

  it('a first visit keeps the market tabs mounted and slides, showing only the new market\'s loading state', (t) => {
    const m = marketHarness();
    t.after(() => act(() => m.renderer.unmount()));
    assert.deepEqual(m.rows(), ['domestic_stock-1', 'domestic_stock-2']);
    m.tab('market-tab-us');
    assert.equal(m.keys.at(-1), 'us_stock');
    assert.equal(m.has('market-tabs'), true, 'the segment is not replaced by a full-page loader');
    assert.deepEqual(m.slides(), [1], 'the pill slides on a first visit (a remount would land without motion)');
    assert.equal(m.selected('market-tab-us'), true);
    assert.equal(m.has('market-list-loading'), true);
    assert.deepEqual(m.rows(), [], 'the previous market\'s rows are never shown under the new tab');
    assert.deepEqual(m.subscribed.at(-1), [], 'live prices are released with the rows');
    m.results.us_stock = ready('us_stock');
    m.refresh();
    assert.equal(m.has('market-list-loading'), false);
    assert.deepEqual(m.rows(), ['us_stock-1', 'us_stock-2']);
    assert.deepEqual(m.subscribed.at(-1), ['us_stock-1', 'us_stock-2']);
    assert.deepEqual(m.slides(), [1], 'data arrival does not move the pill again');
  });

  it('선물 rows sit below the open header, where Spot rows are; the header and its pills stay mounted', (t) => {
    const m = marketHarness();
    t.after(() => act(() => m.renderer.unmount()));
    m.tab('market-tab-crypto');
    m.tab('crypto-product-futures');
    assert.deepEqual(m.slides(), [2, 1], 'the product pill slides: nothing above it was remounted');
    const all = (type: string, root = m.renderer.root) => root.findAll((n: any) => n.type === type);
    // The list header: the view around the market tabs and the list's own controls.
    const card = m.renderer.root.findAll((n: any) => typeof n.type === 'string' && n.props.testID === 'market-list-header')[0];
    assert.equal(card.findAll((n: any) => n.props.testID === 'market-tabs').length > 0, true);
    assert.equal(all('FuturesMarketControls', card).length, 1, 'search and sort stay in the header, like Spot');
    assert.equal(all('FuturesMarketRows', card).length, 0, 'the rows are not inside the header');
    assert.equal(all('FuturesMarketRows').length, 1);
    const header = card.parent;
    assert.deepEqual(header.children.map((n: any) => n === card ? 'card' : n.type), ['card', 'FuturesMarketRows'],
      'rows follow the header at the list content width');
    m.tab('crypto-product-spot');
    assert.deepEqual(m.slides(), [2, 1, 0]);
    assert.equal(all('FuturesMarketRows').length + all('FuturesMarketControls').length, 0);
  });

  it('rapid switches end on the last market; a late answer never replaces it and errors retry in place', (t) => {
    const m = marketHarness();
    t.after(() => act(() => m.renderer.unmount()));
    m.tab('market-tab-us');
    m.tab('market-tab-crypto');
    assert.deepEqual(m.slides(), [1, 2]);
    assert.equal(m.keys.at(-1), 'crypto');
    assert.equal(m.has('crypto-product'), true);
    m.results.us_stock = ready('us_stock');
    m.refresh();
    assert.deepEqual(m.rows(), [], 'a late answer for an earlier tab is not shown');
    assert.equal(m.has('market-list-loading'), true);
    m.results.crypto = { data: undefined, isLoading: false, isError: true, error: new Error('fixture') };
    m.refresh();
    assert.equal(m.errors().length, 1);
    assert.equal(m.errors()[0].props.title, '종목 목록을 불러오지 못했습니다.');
    assert.equal(m.has('market-tabs') && m.has('crypto-product'), true, 'selection stays usable beside the error');
    act(() => m.errors()[0].props.onRetry());
    assert.deepEqual(m.refetches, ['crypto']);
    m.tab('market-tab-domestic');
    assert.deepEqual(m.slides(), [1, 2, 0]);
    assert.deepEqual(m.rows(), ['domestic_stock-1', 'domestic_stock-2'], 'a cached market shows at once');
    assert.equal(m.errors().length, 0);
  });

  it('the list is open on the screen canvas: no card around the header or the search field, no hairline under the last row', (t) => {
    const { semantic } = require('../../theme/tokens.ts');
    const m = marketHarness();
    t.after(() => act(() => m.renderer.unmount()));
    const { flatten } = m.h.native.StyleSheet;
    const host = (id: string) => m.renderer.root.findAll((n: any) => typeof n.type === 'string' && n.props.testID === id)[0];
    assert.equal(flatten(m.renderer.root.findAll((n: any) => n.type === 'SafeAreaView')[0].props.style).backgroundColor, semantic.screen);
    const header = flatten(host('market-list-header').props.style);
    assert.deepEqual(['backgroundColor', 'borderRadius', 'borderWidth', 'padding', 'paddingHorizontal', 'shadowOpacity', 'elevation']
      .filter((key) => header[key] !== undefined), [], 'the header draws no box of its own');
    // The field is typed in place, at the entry's former size and look.
    const field = m.field();
    const frame = flatten(m.renderer.root.findAll((n: any) => n.type === 'View' && n.children.includes(field))[0].props.style);
    assert.deepEqual([frame.borderRadius, frame.borderColor, frame.backgroundColor, frame.minHeight], [12, semantic.border, semantic.input, 44]);
    assert.deepEqual([field.props.accessibilityLabel, field.props.placeholder], ['종목 검색', '종목명 또는 심볼 검색']);
    // Each row is an open MarketAssetRow; only the last one drops its hairline.
    assert.deepEqual(m.rows(), ['domestic_stock-1', 'domestic_stock-2']);
    assert.deepEqual(m.lasts(), [false, true]);
  });
  const found = (assetType: string, ...ids: string[]) => ({ data: { pages: [{ assets: ids.map((id) => row(assetType, id)) }] }, isLoading: false, isError: false });
  const press = (m: any, id: string) => act(() => m.renderer.root.findAll((n: any) => n.type === 'Pressable' && n.props.testID === id)[0].props.onPress());

  it('inline search: the server searches the current market after a pause, its results take the list\'s place, and 지우기 brings the list back', async (t) => {
    const m = marketHarness();
    t.after(() => act(() => m.renderer.unmount()));
    m.searchResults['domestic_stock:삼성'] = found('domestic_stock', 'kr-005930');
    act(() => m.field().props.onChangeText('삼성'));
    // Typing: the list area says a search is coming; nothing is sent mid-word.
    assert.deepEqual([m.has('market-search-loading'), m.searches.at(-1).enabled, m.rows().length], [true, false, 0]);
    await m.type('삼성');
    const sent = m.searches.at(-1);
    assert.deepEqual([sent.scope, sent.searchText, sent.enabled, sent.keepResultsWhileTyping, sent.sort], ['domestic_stock', '삼성', true, true, 'turnover_desc']);
    assert.deepEqual(m.rows(), ['kr-005930']);
    assert.deepEqual(m.lasts(), [true]);
    assert.deepEqual(m.subscribed.at(-1), ['kr-005930'], 'live prices follow the rows on screen');
    assert.deepEqual([m.field().props.value, m.has('market-tabs'), m.has('market-search-scope'), m.has('market-session-summary')], ['삼성', true, true, false]);
    press(m, 'market-search-clear');
    assert.deepEqual([m.field().props.value, m.rows()], ['', ['domestic_stock-1', 'domestic_stock-2']], 'the market list returns at once');
    assert.deepEqual(m.subscribed.at(-1), ['domestic_stock-1', 'domestic_stock-2']);
    assert.equal(m.has('market-search-clear'), false);
  });

  it('inline search: 전체 시장 widens the scope; no results and failures stay under the field with its text', async (t) => {
    const m = marketHarness();
    t.after(() => act(() => m.renderer.unmount()));
    m.searchResults['domestic_stock:zzz'] = found('domestic_stock');
    await m.type('zzz');
    assert.deepEqual([m.renderer.root.findAll((n: any) => n.type === 'EmptyState').length, m.field().props.value], [1, 'zzz']);
    assert.equal(m.selected('market-search-scope-market'), true);
    press(m, 'market-search-scope-all');
    assert.deepEqual([m.searches.at(-1).scope, m.selected('market-search-scope-all'), m.has('market-search-loading')], ['all', true, true]);
    m.searchResults['all:zzz'] = { data: undefined, isLoading: false, isError: true, error: new Error('down') };
    m.refresh();
    assert.deepEqual([m.errors().length, m.field().props.value, m.has('market-tabs')], [1, 'zzz', true], 'the error never replaces the field');
    m.errors()[0].props.onRetry();
    assert.equal(m.refetches.at(-1), 'search:zzz');
    m.searchResults['all:zzz'] = found('us_stock', 'us-ZZZ');
    m.refresh();
    assert.deepEqual(m.rows(), ['us-ZZZ']);
  });

  it('inline search: a result\'s detail opens over a lowered keyboard; 선물 keeps its own field and the spot search waits for 현물', async (t) => {
    const m = marketHarness();
    t.after(() => act(() => m.renderer.unmount()));
    m.searchResults['domestic_stock:삼성'] = found('domestic_stock', 'kr-005930');
    await m.type('삼성');
    act(() => m.renderer.root.findAll((n: any) => n.type === 'AssetRow')[0].props.onPress('kr-005930'));
    assert.equal(m.dismissed.length, 1);
    m.tab('market-tab-crypto');
    m.tab('crypto-product-futures');
    assert.deepEqual([m.field() === undefined, m.renderer.root.findAll((n: any) => n.type === 'FuturesMarketControls').length], [true, 1]);
    m.tab('crypto-product-spot');
    assert.equal(m.field().props.value, '삼성', 'the text is kept');
    await m.type('삼성');
    assert.equal(m.searches.at(-1).scope, 'crypto', 'the search follows the market on screen');
  });

  it('colors market-session-summary text according to operating status without adding extra badges', (t) => {
    const { semantic } = require('../../theme/tokens.ts');
    const m = marketHarness();
    t.after(() => act(() => m.renderer.unmount()));
    const summary = m.renderer.root.findAll((n: any) => typeof n.type === 'string' && n.props.testID === 'market-session-summary')[0];
    assert.equal(summary !== undefined, true);
    const flat = (style: any): Record<string, any> =>
      Array.isArray(style) ? Object.assign({}, ...style.map(flat)) : style || {};
    assert.equal(summary.props.children, '정규장 · 거래 중');
    assert.equal(flat(summary.props.style).color, semantic.success);
  });
});
