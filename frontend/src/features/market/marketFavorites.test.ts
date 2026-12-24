import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { afterEach, it, type TestContext } from 'node:test';
import type { GetAssetsParams } from './api.ts';

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require('@tanstack/react-query');
const { interactionHarness, React, act } = require('../../../test/interactionTestHarness.cjs');
const { futuresHarness } = require('../../../test/futuresHarness.cjs');
const { load } = require('../../../test/ledgerTestHarness.cjs');
const guestState = require(resolve('src/features/auth/guestBrowsing.ts'));
const session = require(resolve('src/services/api/sessionOwnership.ts'));

afterEach(() => guestState.setGuestBrowsing(false));

type Held = { release: () => void; fail: (error?: Error) => void };

/**
 * A server of 45 KRX stocks in two sorts, 20 a page, that knows whose request
 * it answers: `member` is the signed-in one, each with favorites of their own.
 */
function server() {
  const universe = Array.from({ length: 45 }, (_, index) => ({
    id: `kr-${index}`, assetType: 'domestic_stock', symbol: String(100000 + index), name: `Stock ${index}`, market: 'KRX',
    priceCurrency: 'KRW', settlementCurrency: 'KRW', isActive: true, marketStatus: 'open', tradable: true, price: null,
  }));
  const s = {
    member: 'A',
    favorites: { A: { asset: new Set<string>(), futures: new Set<string>() }, B: { asset: new Set<string>(), futures: new Set<string>() } } as
      Record<string, Record<'asset' | 'futures', Set<string>>>,
    lists: [] as GetAssetsParams[], reads: 0, writes: [] as string[],
    /** Answers wait here instead of returning. `lost`: the write is applied, its answer is not. */
    hold: false, held: [] as Held[], failReads: false,
    marketApi: {} as Record<string, unknown>, favoritesApi: {} as Record<string, unknown>,
  };
  s.marketApi = {
    getAssets: async (params: GetAssetsParams) => {
      s.lists.push(params);
      const starred = s.favorites[s.member].asset;
      let rows = params.assetType === 'domestic_stock' || params.assetType === undefined ? universe : [];
      if (params.search) rows = rows.filter((row) => `${row.symbol} ${row.name}`.toLowerCase().includes(params.search!.toLowerCase()));
      if (params.favoritesOnly) rows = rows.filter((row) => starred.has(row.id));
      const ordered = params.sortOrder === 'asc' ? [...rows].reverse() : rows;
      const offset = params.offset ?? 0, limit = params.limit ?? 20;
      const assets = ordered.slice(offset, offset + limit);
      return { assets, priceErrors: [], sortSnapshot: 'order-1', pagination: {
        offset, limit, returned: assets.length, total: ordered.length, nextOffset: offset + limit < ordered.length ? offset + limit : null } };
    },
  };
  s.favoritesApi = {
    getMarketFavorites: async () => {
      s.reads += 1;
      if (s.failReads) throw new Error('offline');
      const mine = s.favorites[s.member];
      return { assetIds: [...mine.asset], futuresInstrumentIds: [...mine.futures] };
    },
    setMarketFavorite: async (kind: 'asset' | 'futures', id: string, on: boolean) => {
      s.writes.push(`${on ? 'PUT' : 'DELETE'} ${kind}/${id}`);
      const mine = s.favorites[s.member][kind];
      if (s.hold) await new Promise<void>((release, reject) => { s.held.push({ release, fail: (error = new Error('timeout')) => reject(error) }); });
      if (on) mine.add(id); else mine.delete(id);
    },
  };
  return s;
}

function market(t: TestContext, s = server()) {
  const h: any = interactionHarness();
  h.dimensions = { width: 360, height: 800, fontScale: 1 };
  const alerts: unknown[][] = [];
  Object.assign(h.native, { SafeAreaView: 'SafeAreaView', TextInput: 'TextInput', Keyboard: { dismiss() {} }, Alert: { alert: (...args: unknown[]) => { alerts.push(args); } } });
  h.native.FlatList = (props: any) => React.createElement('FlatList', props, props.ListHeaderComponent,
    props.data.length ? props.data.map((item: any, index: number) => React.createElement(React.Fragment, { key: item.id }, props.renderItem({ item, index }))) : props.ListEmptyComponent);
  const subscribed: string[][] = [];
  const Screen = h.load('src/screens/market/MarketScreen.tsx', {
    '@react-navigation/native': { useIsFocused: () => true },
    './FuturesMarketList': { FuturesMarketControls: 'FuturesMarketControls', FuturesMarketRows: 'FuturesMarketRows', useFuturesMarket: () => ({}), __esModule: true },
    '../../components/guest/GuestSignInSheet': { default: 'GuestSignInSheet', __esModule: true },
    '../../features/market/useMarketTickers': { useMarketTickers: ({ assetIds }: { assetIds: string[] }) => {
      subscribed.push(assetIds);
      return { tickersByAssetId: new Map(), staleAssetIds: new Set() };
    } },
    '../../features/market/useHeldAssetIds': { useHeldSpotAssetIds: () => ({ ids: new Set(), enabled: false, refetch: async () => {} }) },
    '../../features/auth/useAdminDiagnostics': { useAdminDiagnostics: () => false },
    '../../constants/env': { buildWsUrl: () => null },
    ...Object.fromEntries(['ErrorState', 'EmptyState', 'AdminDiagnosticPanel'].map((name) => ['../../components/states/' + name, { default: name, __esModule: true }])),
    '../../features/market/api': s.marketApi,
    '../../features/market/favoritesApi': s.favoritesApi,
    './favoritesApi': s.favoritesApi,
    '../../features/market/useMarketAssetSearch': load(resolve('src/features/market/useMarketAssetSearch.ts'), { './api': s.marketApi }),
  }).default;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const navigated: unknown[][] = [];
  const navigation = { navigate: (...args: unknown[]) => { navigated.push(args); }, setParams() {} };
  const screen = () => React.createElement(QueryClientProvider, { client }, React.createElement(Screen, { navigation, route: { params: {} } }));
  let renderer = h.render(screen());
  t.after(() => { act(() => renderer.unmount()); client.clear(); });
  const flush = async (ms = 25) => { await act(async () => { await new Promise((done) => setTimeout(done, ms)); }); };
  const pressable = (id: string) => renderer.root.findAll((n: any) => n.type === 'Pressable' && n.props.testID === id)[0];
  const list = () => renderer.root.findAll((n: any) => n.type === 'FlatList')[0];
  const press = (id: string) => act(() => pressable(id).props.onPress({ nativeEvent: {} }));
  return {
    s, client, alerts, navigated, subscribed, flush, press,
    star: (id: string) => {
      const node = pressable(`market-favorite-${id}`);
      return node ? (node.props.accessibilityState.busy ? 'unknown' : node.props.accessibilityState.selected ? 'on' : 'off') : 'none';
    },
    rows: () => list().props.data.map((row: { id: string }) => row.id),
    more: async () => { act(() => list().props.onEndReached()); await flush(); },
    empty: () => renderer.root.findAll((n: any) => n.type === 'EmptyState').map((n: any) => n.props.title),
    loading: () => renderer.root.findAll((n: any) => typeof n.type === 'string' && n.props.testID === 'market-list-loading').length > 0,
    signIn: () => renderer.root.findAll((n: any) => n.type === 'GuestSignInSheet').map((n: any) => n.props.visible),
    summary: () => renderer.root.findAll((n: any) => n.type === 'Text' && n.props.testID === 'market-session-summary')[0]?.props.children,
    type: async (text: string) => {
      act(() => renderer.root.findAll((n: any) => n.type === 'TextInput')[0].props.onChangeText(text));
      await flush(210); await flush();
    },
    dropdown: (sort: string) => { press('market-sort-dropdown'); press(`market-sort-${sort}`); },
    restart: () => { act(() => renderer.unmount()); renderer = h.render(screen()); },
    release: async (index = 0) => { s.held[index].release(); await flush(); },
  };
}

it('a star beside each name toggles on the server without opening the detail', async (t) => {
  const m = market(t);
  assert.deepEqual([m.rows().length, m.star('kr-0')], [0, 'none']);
  await m.flush();
  assert.equal(m.star('kr-0'), 'off');
  m.press('market-favorite-kr-0');
  assert.equal(m.star('kr-0'), 'on', 'shown at once');
  await m.flush();
  assert.deepEqual([m.s.writes, [...m.s.favorites.A.asset], m.star('kr-0'), m.star('kr-1')], [['PUT asset/kr-0'], ['kr-0'], 'on', 'off']);
  assert.deepEqual(m.navigated, []);
  m.press('market-item-kr-0');
  assert.deepEqual(m.navigated, [['AssetDetail', { assetId: 'kr-0' }]], 'the row still opens it');
  m.press('market-favorite-kr-0');
  await m.flush();
  assert.deepEqual([m.s.writes.at(-1), m.star('kr-0')], ['DELETE asset/kr-0', 'off']);
  assert.equal(m.alerts.length, 0);
});

it('the filter asks the server for the favorites of the whole market, whatever page they are on, with the sort and its pages', async (t) => {
  const m = market(t);
  // 24 favorites; most are on pages of the full list that were never loaded.
  for (let index = 21; index < 45; index += 1) m.s.favorites.A.asset.add(`kr-${index}`);
  await m.flush();
  assert.equal(m.rows().length, 20);
  assert.equal(m.rows().some((id: string) => m.s.favorites.A.asset.has(id)), false, 'none of them is on the loaded page');
  m.press('market-favorites-filter');
  await m.flush();
  assert.deepEqual([m.rows()[0], m.rows().length], ['kr-21', 20]);
  await m.more();
  const all = m.rows();
  assert.deepEqual([all.length, new Set(all).size, all.at(-1)], [24, 24, 'kr-44'], 'every favorite once');
  const pages = m.s.lists.filter((params) => params.favoritesOnly);
  assert.deepEqual(pages.map((params) => [params.offset, params.sortSnapshot, params.sortBy, params.sortOrder]),
    [[0, undefined, 'turnover', 'desc'], [20, 'order-1', 'turnover', 'desc']]);
  assert.deepEqual(m.subscribed.at(-1), all, 'live prices follow the rows on screen');

  m.press('market-sort-asc');
  await m.flush();
  assert.deepEqual([m.rows()[0], m.s.lists.at(-1)?.favoritesOnly, m.s.lists.at(-1)?.sortOrder], ['kr-44', true, 'asc']);
  m.dropdown('changeRate');
  await m.flush();
  assert.deepEqual([m.s.lists.at(-1)?.sortBy, m.s.lists.at(-1)?.sortOrder, m.s.lists.at(-1)?.favoritesOnly], ['changeRate', 'asc', true]);

  m.press('market-favorites-filter');
  await m.flush();
  assert.deepEqual([m.rows().length, m.rows()[0], m.s.lists.at(-1)?.favoritesOnly], [20, 'kr-44', undefined], 'the whole market again, in the chosen sort');
});

it('a star taken off under the filter leaves the list at once; without the last one the list is simply empty', async (t) => {
  const m = market(t);
  for (let index = 0; index < 22; index += 1) m.s.favorites.A.asset.add(`kr-${index}`);
  await m.flush();
  m.press('market-favorites-filter');
  await m.flush();
  m.press('market-favorite-kr-3');
  assert.equal(m.rows().includes('kr-3'), false);
  await m.flush();
  // The server's page moved up by one: nothing is skipped on the next page.
  assert.deepEqual([m.rows().length, m.rows().at(-1)], [20, 'kr-20']);
  await m.more();
  assert.deepEqual([m.rows().length, m.rows().at(-1)], [21, 'kr-21']);

  m.s.favorites.A.asset = new Set(['kr-7']);
  await act(async () => { await m.client.refetchQueries(); });
  await m.flush();
  assert.deepEqual(m.rows(), ['kr-7']);
  m.press('market-favorite-kr-7');
  assert.deepEqual([m.rows(), m.empty(), m.loading()], [[], ['즐겨찾기한 종목이 없습니다.'], false]);
  await m.flush();
  assert.deepEqual([m.rows(), m.empty()], [[], ['즐겨찾기한 종목이 없습니다.']]);
  // The market's own status stays, read from one of its rows (and kept live on the socket).
  assert.deepEqual([m.summary(), m.subscribed.at(-1)], ['정규장 · 거래 중', ['kr-0']]);
  m.press('market-favorites-filter');
  await m.flush();
  assert.equal(m.rows().length, 20);
});

it('a favorite added in the full list is in the filtered list opened before it', async (t) => {
  const m = market(t);
  m.s.favorites.A.asset.add('kr-1');
  await m.flush();
  m.press('market-favorites-filter');
  await m.flush();
  assert.deepEqual(m.rows(), ['kr-1']);
  m.press('market-favorites-filter');
  await m.flush();
  m.press('market-favorite-kr-5');
  // Pressed before the server answered: the answer still brings it in.
  m.press('market-favorites-filter');
  await m.flush(); await m.flush();
  assert.deepEqual(m.rows(), ['kr-1', 'kr-5']);
});

it('search, scope and filter work together, Korean names included', async (t) => {
  const m = market(t);
  ['kr-2', 'kr-12', 'kr-40'].forEach((id) => m.s.favorites.A.asset.add(id));
  await m.flush();
  m.press('market-favorites-filter');
  await m.flush();
  await m.type('Stock 1');
  assert.deepEqual(m.rows(), ['kr-12'], 'kr-1, kr-10… match the text but are not favorites');
  const sent = m.s.lists.at(-1);
  assert.deepEqual([sent?.search, sent?.assetType, sent?.favoritesOnly], ['Stock 1', 'domestic_stock', true]);
  m.press('market-search-scope-all');
  await m.flush();
  assert.deepEqual([m.s.lists.at(-1)?.assetType, m.s.lists.at(-1)?.favoritesOnly], [undefined, true]);
  await m.type('zzz');
  assert.deepEqual(m.empty(), ['즐겨찾기한 종목 중 검색 결과가 없습니다.']);
  // A Korean name is looked up in the listed stocks: under the filter only among the favorites.
  await m.type('삼성');
  assert.equal(m.s.lists.filter((params) => params.limit === 100).every((params) => params.favoritesOnly === true), true);
  assert.equal(m.s.lists.some((params) => params.limit === 100), true);
  m.press('market-favorites-filter');
  await m.type('Stock 1');
  assert.equal(m.rows().length > 1, true);
});

it('rapid taps keep one request in flight and the server ends on the last tap', async (t) => {
  const m = market(t);
  await m.flush();
  m.s.hold = true;
  m.press('market-favorite-kr-0');
  m.press('market-favorite-kr-0');
  m.press('market-favorite-kr-0');
  m.press('market-favorite-kr-0');
  assert.deepEqual([m.star('kr-0'), m.s.writes], ['off', ['PUT asset/kr-0']]);
  await m.flush();
  await m.release(0);
  // The answer to the first tap is not what is wanted any more: one more request says so.
  assert.deepEqual([m.star('kr-0'), m.s.writes], ['off', ['PUT asset/kr-0', 'DELETE asset/kr-0']]);
  await m.release(1);
  assert.deepEqual([m.star('kr-0'), m.s.favorites.A.asset.size, m.s.writes.length], ['off', 0, 2]);
  // Ending where the first request pointed needs no other one.
  m.press('market-favorite-kr-1'); m.press('market-favorite-kr-1'); m.press('market-favorite-kr-1');
  await m.flush();
  await m.release(2);
  assert.deepEqual([m.star('kr-1'), [...m.s.favorites.A.asset], m.s.writes.length], ['on', ['kr-1'], 3]);
});

it('a failed tap goes back to what the server holds, with one message, and can be tried again', async (t) => {
  const s = server();
  s.favorites.A.asset.add('kr-1');
  const m = market(t, s);
  await m.flush();
  m.s.hold = true;
  m.press('market-favorite-kr-0');
  m.press('market-favorite-kr-1');
  m.press('market-favorite-kr-2');
  await m.flush();
  assert.deepEqual([m.star('kr-0'), m.star('kr-1'), m.star('kr-2')], ['on', 'off', 'on']);
  m.s.held.forEach((held) => held.fail());
  // The third was applied although its answer never came.
  s.favorites.A.asset.add('kr-2');
  await m.flush(); await m.flush();
  assert.deepEqual([m.star('kr-0'), m.star('kr-1'), m.star('kr-2')], ['off', 'on', 'on'], 'the stars are the server’s own state');
  assert.deepEqual([m.alerts.length, m.alerts[0]?.[1]], [1, '즐겨찾기를 저장하지 못했습니다. 잠시 후 다시 시도해주세요.']);
  m.s.hold = false;
  m.press('market-favorite-kr-0');
  await m.flush();
  assert.deepEqual([m.star('kr-0'), m.s.favorites.A.asset.has('kr-0')], ['on', true]);
});

it('stars not read yet are never drawn as "not a favorite", and a tap reads them instead of guessing', async (t) => {
  const s = server();
  s.failReads = true;
  s.favorites.A.asset.add('kr-0');
  const m = market(t, s);
  await m.flush();
  assert.equal(m.star('kr-0'), 'unknown');
  m.press('market-favorite-kr-0');
  await m.flush();
  assert.deepEqual([m.s.writes, m.alerts.length, m.star('kr-0')], [[], 1, 'unknown']);
  s.failReads = false;
  m.press('market-favorite-kr-0');
  await m.flush();
  assert.deepEqual([m.s.writes, m.star('kr-0')], [[], 'on']);
});

it('a restart and a new sign-in show the member\'s own favorites; the previous member\'s are gone with the session', async (t) => {
  const m = market(t);
  m.s.favorites.B.asset.add('kr-9');
  await m.flush();
  m.press('market-favorite-kr-0');
  await m.flush();
  m.client.clear(); m.restart();
  await m.flush();
  assert.equal(m.star('kr-0'), 'on', 'kept by the server, not by the device');

  // Member A's answer is still on its way when member B signs in (session.ts clears the cache).
  m.s.hold = true;
  m.press('market-favorite-kr-3');
  await m.flush();
  session.startSessionInstall(session.getSessionGeneration());
  m.s.member = 'B';
  m.client.clear(); m.restart();
  assert.notEqual(m.star('kr-0'), 'on');
  await m.flush();
  await m.release(0);
  assert.deepEqual(['kr-0', 'kr-3', 'kr-9'].map(m.star), ['off', 'off', 'on']);
  assert.equal(m.alerts.length, 0);
  m.press('market-favorites-filter');
  await m.flush();
  assert.deepEqual(m.rows(), ['kr-9']);
});

it('a tap still being sent when its session ends is not drawn over the next member\'s favorites', async (t) => {
  const m = market(t);
  await m.flush();
  m.s.hold = true;
  m.press('market-favorite-kr-3');
  await m.flush();
  assert.equal(m.star('kr-3'), 'on');
  // The same mounted screen, with the next member's answers.
  session.startSessionInstall(session.getSessionGeneration());
  m.s.member = 'B';
  act(() => { void m.client.resetQueries(); });
  await m.flush();
  await m.release(0);
  assert.deepEqual([m.star('kr-3'), m.s.writes, m.alerts.length], ['off', ['PUT asset/kr-3'], 0]);
});

it('a guest reads no favorites: a star or the filter asks to sign in and sends nothing', async (t) => {
  guestState.setGuestBrowsing(true);
  const m = market(t);
  await m.flush();
  assert.deepEqual([m.star('kr-0'), m.signIn(), m.s.reads], ['off', [false], 0]);
  m.press('market-favorite-kr-0');
  assert.deepEqual([m.star('kr-0'), m.signIn(), m.s.writes], ['off', [true], []]);
  m.press('market-favorites-filter');
  await m.flush();
  assert.deepEqual([m.rows().length, m.s.reads, m.s.lists.some((params) => params.favoritesOnly)], [20, 0, false]);
});

it('선물 stars are the contracts\' own: apart from the same coin\'s spot, kept across an account switch, filtered with the search and sort', async (t) => {
  const s = server();
  s.favorites.A.asset.add('asset-btc');
  const contracts = (base: any) => ['btc', 'eth', 'sol'].map((id, index) => ({ ...base, id,
    underlying: { ...base.underlying, assetId: `asset-${id}`, symbol: `${id.toUpperCase()}USDT`, name: id.toUpperCase() },
    marketStats: { state: 'available', priceChangePercent: '1', quoteVolume: String(100 - index), windowOpenTime: '2026-10-13T03:00:00.000Z', windowCloseTime: '2026-10-14T03:00:00.000Z', receivedAt: new Date().toISOString() } }));
  const h = futuresHarness({ screen: 'market', favoritesApi: s.favoritesApi });
  h.catalogInstruments = contracts;
  await h.start(); t.after(h.close);
  const rows = () => h.renderer.root.findAll((node: any) => typeof node.type === 'string' && /^futures-market-(?!list$)/.test(node.props.testID ?? ''))
    .map((node: any) => node.props.testID.replace('futures-market-', ''));
  const star = (id: string) => h.node(`market-favorite-${id}`).props.accessibilityState.selected;
  assert.deepEqual([rows(), star('btc')], [['btc', 'eth', 'sol'], false], 'the spot favorite does not star the contract');
  await h.press('market-favorites-filter');
  assert.equal(h.node('futures-list-empty').props.children.startsWith('즐겨찾기한 선물 상품이 없습니다.'), true);
  await h.press('market-favorites-filter');
  await h.press('market-favorite-btc');
  await h.press('market-favorite-sol');
  assert.deepEqual([s.writes, h.navigation.length], [['PUT futures/btc', 'PUT futures/sol'], 0]);
  assert.deepEqual([[...s.favorites.A.asset], [...s.favorites.A.futures]], [['asset-btc'], ['btc', 'sol']]);
  await h.press('market-favorites-filter');
  assert.deepEqual(rows(), ['btc', 'sol']);
  await h.press('market-sort-asc');
  await h.update();
  assert.deepEqual(rows(), ['sol', 'btc']);
  await h.input('선물 상품 검색', 'so');
  assert.deepEqual(rows(), ['sol']);
  await h.input('선물 상품 검색', '');
  // Another trading account of the same member: the same stars.
  h.accountId = 'B';
  await h.update();
  assert.deepEqual([rows(), star('sol')], [['sol', 'btc'], true]);
  await h.press('market-favorite-sol');
  await h.press('market-favorite-btc');
  assert.deepEqual([rows(), s.favorites.A.futures.size, s.favorites.A.asset.size], [[], 0, 1]);
});

it('the transport: one idempotent route per product, nothing accepted but the state asked for', async () => {
  const calls: string[] = [];
  let answer: unknown = { favorited: true };
  const reply = (method: string) => async (path: string) => { calls.push(`${method} ${path}`); return { data: { data: answer } }; };
  const api = load(resolve('src/features/market/favoritesApi.ts'), { '../../services/api/client': { apiClient: { get: reply('GET'), put: reply('PUT'), delete: reply('DELETE') } } });
  await api.setMarketFavorite('asset', 'a/1', true);
  await assert.rejects(api.setMarketFavorite('asset', 'a', false));
  answer = { favorited: false };
  await api.setMarketFavorite('futures', 'f', false);
  answer = { assetIds: ['a'], futuresInstrumentIds: ['f'] };
  assert.deepEqual(await api.getMarketFavorites(), answer);
  answer = { assetIds: ['a'] };
  await assert.rejects(api.getMarketFavorites());
  assert.deepEqual(calls, ['PUT /market-favorites/assets/a%2F1', 'DELETE /market-favorites/assets/a', 'DELETE /market-favorites/futures/f',
    'GET /market-favorites', 'GET /market-favorites']);
});
