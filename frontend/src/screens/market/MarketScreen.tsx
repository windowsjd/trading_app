import { useQuestGuide } from '../../features/quest/QuestGuideProvider';
import { useTradingGuideFacts } from '../../features/quest/useTradingGuideFacts';
import { questGuideTarget } from '../../features/quest/questGuideBridge';
import { FuturesMarketControls, FuturesMarketRows, useFuturesMarket } from './FuturesMarketList';
import { usePullToRefresh } from '../../hooks/usePullToRefresh';
import MarketSortControl from '../../features/market/MarketSortControl';
import { FavoritesFilterButton } from '../../features/market/FavoriteStar';
import { favoriteState, useMarketFavorites } from '../../features/market/useMarketFavorites';
import { marketSortParams, nextMarketPage, type MarketSort } from '../../features/market/marketSort';
import { semantic } from '../../theme/tokens';
import { getHeaderScreenContentStyle, SCREEN_SECTION_GAP } from '../../theme/screenLayout';
import { SafeAreaView } from '../../theme/safeArea';
import { getMarketSessionDisplay } from '../../features/market/marketPresentation';
import { useAdminDiagnostics } from '../../features/auth/useAdminDiagnostics';
import { GUEST_LIST_REFRESH_MS, guestRefetchInterval, isGuestBrowsing, isGuestSignInRequired, retryGuestRead } from '../../features/auth/guestBrowsing';
import { GuestSignInPanel } from '../../components/guest/GuestSignIn';
import GuestSignInSheet from '../../components/guest/GuestSignInSheet';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  Keyboard,
  Platform,
  useWindowDimensions,
} from '../../theme/native';
import ActionPressable from '../../components/common/ActionPressable';
import { filterChip } from '../../theme/controlStyles';
import { useMarketAssetSearch } from '../../features/market/useMarketAssetSearch';
import MarketSearchField from './MarketSearchField';
import SegmentedControl from '../../components/common/SegmentedControl';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useIsFocused } from '@react-navigation/native';

import type { MarketScreenProps } from '../../app/navigation/types';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { TEST_IDS } from '../../constants/testIds';
import { buildWsUrl } from '../../constants/env';
import {
  getAssets,
  type AssetType,
  type MarketAssetItemDto,
} from '../../features/market/api';
import { MarketAssetRow } from '../../features/market/MarketAssetRow';
import { useHeldSpotAssetIds } from '../../features/market/useHeldAssetIds';
import { useMarketTickers } from '../../features/market/useMarketTickers';

import ErrorState from '../../components/states/ErrorState';
import EmptyState from '../../components/states/EmptyState';
import AdminDiagnosticPanel from '../../components/states/AdminDiagnosticPanel';
import WhaleLoader from '../../components/states/WhaleLoader';

type Props = MarketScreenProps;

const TABS: Array<{ key: AssetType; label: string }> = [
  { key: 'domestic_stock', label: '국내주식' },
  { key: 'us_stock', label: '미국주식' },
  { key: 'crypto', label: '암호화폐' },
];

/** A search is sent once typing pauses this long (each Korean jamo is a keystroke). */
export const MARKET_SEARCH_DEBOUNCE_MS = 200;

export default function MarketScreen({ navigation, route }: Props) {
  const isAdmin = useAdminDiagnostics();
  const guide = useQuestGuide();
  // Guest browsing: account-free REST reads only (no realtime socket; 선물 is
  // the contracts' market data, not an account's list); a market the server
  // does not serve to signed-out visitors shows a sign-in panel instead of an
  // error. Without the socket, the focused list re-reads itself, and a return
  // to it re-reads a stale list.
  const guest = isGuestBrowsing();
  const focused = useIsFocused();
  const [cryptoProduct, setCryptoProduct] = useState<'spot' | 'futures'>('spot');
  const [selectedTab, setSelectedTab] = useState<AssetType>(route?.params?.assetType ?? 'domestic_stock');
  // Inline search (2026-12-17): typed in the list's own header, its results
  // take the list's place, and an empty field brings the market list back.
  // It stays through a detail visit or another tab; an explicit market
  // request (Home's 마켓으로 이동, a guide) shows that market's list instead.
  const [searchText, setSearchText] = useState('');
  const [searchAll, setSearchAll] = useState(false);
  // The star filter covers every market, the search and 선물 alike, like the sort.
  const favorites = useMarketFavorites(focused);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  // Consume each explicit navigation intent. Clearing it also lets a later
  // visit request the same category after the user has changed tabs manually.
  useEffect(() => {
    if (route?.params?.assetType) {
      setSelectedTab(route.params.assetType);
      setCryptoProduct('spot');
      Keyboard.dismiss();
      setSearchText('');
      setSearchAll(false);
      setFavoritesOnly(false);
      navigation.setParams({ assetType: undefined });
    }
  }, [route?.params?.assetType, navigation]);
  const { fontScale } = useWindowDimensions();
  const [sort, setSort] = useState<MarketSort>('turnover_desc');
  const futuresMarket = selectedTab === 'crypto' && cryptoProduct === 'futures';
  const typed = searchText.trim();
  // 선물 keeps its own field and filter; the spot search waits under it.
  const searching = !futuresMarket && typed.length > 0;
  const [query, setQuery] = useState('');
  // A field left focused would keep the keyboard over a pushed detail or another tab.
  useEffect(() => { if (!focused) Keyboard.dismiss(); }, [focused]);
  useEffect(() => {
    // An emptied field returns the list at once; a new text waits for a pause.
    if (!typed) { setQuery(''); return; }
    const timer = setTimeout(() => setQuery(typed), MARKET_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  // Pull-to-refresh on the 선물 list refetches and re-ranks it (Spot's sortRefresh).
  const [futuresRefresh, setFuturesRefresh] = useState(0);
  useTradingGuideFacts({ screen: 'market', accountId: guide?.active?.accountId ?? '', assetType: selectedTab });
  const sortParams = marketSortParams(sort);
  // Part of the request, not a filter of the loaded rows: the server picks the
  // favorites out of the whole market, then sorts, pages and counts those.
  const favoritesParam = favoritesOnly ? { favoritesOnly } : {};
  const refreshSort = useRef(false);
  const wsUrl = useMemo(() => buildWsUrl('/api/v1/ws'), []);

  const marketQuery = useInfiniteQuery({
    queryKey: QUERY_KEYS.market.assets({
      ...sortParams,
      assetType: selectedTab,
      withPrice: true,
      limit: 20,
      offset: 0,
      ...favoritesParam,
    }),
    queryFn: ({ pageParam }) =>
      getAssets({
        ...sortParams,
        sortSnapshot: pageParam.sortSnapshot,
        sortRefresh: refreshSort.current && pageParam.offset === 0,
        assetType: selectedTab,
        withPrice: true,
        offset: pageParam.offset,
        limit: 20,
        ...favoritesParam,
      }),
    getNextPageParam: nextMarketPage,
    initialPageParam: { offset: 0 },
    enabled: !futuresMarket && (!guest || focused),
    ...(guest ? { retry: retryGuestRead, refetchInterval: guestRefetchInterval(focused, GUEST_LIST_REFRESH_MS) } : {}),
  });

  // The server's search over the current market (or every market): never a
  // filter of the rows loaded here. Each text, scope and sort has its own
  // cache entry, so an earlier, slower answer never replaces the current one.
  const search = useMarketAssetSearch({
    scope: searchAll ? 'all' : selectedTab,
    searchText: query,
    sort,
    enabled: searching && query.length > 0 && (!guest || focused),
    refetchInterval: guestRefetchInterval(focused, GUEST_LIST_REFRESH_MS),
    keepResultsWhileTyping: true,
    favoritesOnly,
  });
  const searchQuery = search.searchQuery;
  // Until the text pauses (or while another text's results stand in), the
  // results shown are not this text's yet.
  const searchPending = query !== typed || searchQuery.isPlaceholderData;

  const heldSpot = useHeldSpotAssetIds(focused && !futuresMarket);
  const refresh = usePullToRefresh(
    [
      ...(searching ? [{ ...searchQuery, enabled: query.length > 0 }] : [marketQuery]),
      { isFetching: false, refetch: heldSpot.refetch, enabled: heldSpot.enabled },
      { isFetching: false, refetch: favorites.refetch, enabled: !guest },
    ],
    () => {
      if (searching) search.refreshSort.current = true;
      else refreshSort.current = true;
      if (futuresMarket) setFuturesRefresh((value) => value + 1);
    },
    () => { refreshSort.current = false; search.refreshSort.current = false; });

  // REST is the baseline and stays untouched: rows receive their ticker as a
  // separate prop and merge it themselves, so one asset's tick never rebuilds
  // the other rows' data.
  const items = useMemo(() => {
    const byId = new Map<string, MarketAssetItemDto>();

    marketQuery.data?.pages.forEach((page) => {
      page.assets.forEach((item) => {
        byId.set(item.id, item);
      });
    });

    return Array.from(byId.values());
  }, [marketQuery.data]);

  const searchItems = query ? search.items : [];
  const listed = searching ? searchItems : items;
  // Under the filter a star taken off leaves at once; the server's list follows.
  const favoriteAssetIds = favorites.assetIds;
  const rows = useMemo(() => (favoritesOnly && favoriteAssetIds ? listed.filter((item) => favoriteAssetIds.has(item.id)) : listed),
    [favoritesOnly, favoriteAssetIds, listed]);
  // The market's status is told by its rows; without any favorite in this
  // market, one of its own rows is read (and subscribed) for it.
  const statusQuery = useQuery({
    queryKey: QUERY_KEYS.market.assetPreview({ assetType: selectedTab, ...sortParams, withPrice: true, limit: 1, offset: 0 }),
    queryFn: () => getAssets({ assetType: selectedTab, ...sortParams, withPrice: true, limit: 1, offset: 0 }),
    enabled: favoritesOnly && focused && !futuresMarket && !searching && !!marketQuery.data && !items.length,
  });
  const statusRows = useMemo(() => (favoritesOnly && !searching && !items.length ? statusQuery.data?.assets ?? [] : []),
    [favoritesOnly, searching, items.length, statusQuery.data]);
  const assetIds = useMemo(() => (rows.length ? rows : statusRows).map((item) => item.id), [rows, statusRows]);
  const shownPages = searching ? searchQuery.data?.pages : marketQuery.data?.pages;
  const priceErrorsByAssetId = useMemo(
    () => new Map(
      shownPages
        ?.flatMap((page) => page.priceErrors ?? [])
        .map((error) => [error.assetId, error] as const) ?? [],
    ),
    [shownPages],
  );

  // Live overlay: the rows on screen (the market's, or the search results)
  // subscribe on the app's shared socket. Changing tab or starting/clearing a
  // search releases the previous rows; loading another page only adds the new
  // ids. Under a pushed detail or behind another tab the list stays subscribed
  // but stops re-rendering (its newest prices show on return).
  const { tickersByAssetId, showReconnectBanner, staleAssetIds, subscriptionErrorAssetIds, runtime: tickerRuntime } =
    useMarketTickers({
      assetIds,
      wsUrl: wsUrl ?? '',
      enabled: !!wsUrl && !futuresMarket && !guest,
      visible: focused,
      diagnostics: isAdmin,
    });

  const openAsset = useCallback(
    (assetId: string) => {
      // The detail opens over a lowered keyboard; the search waits on return.
      Keyboard.dismiss();
      navigation.navigate('AssetDetail', { assetId });
    },
    [navigation],
  );
  const openFutures = useCallback(
    // Like a spot row: the contract's detail (chart, 매수하기/매도하기) before its
    // order screen. A guest opens its market data only (no account to bind).
    (accountId: string | null, instrumentId: string) =>
      navigation.navigate('FuturesDetail', accountId ? { accountId, instrumentId } : { instrumentId }),
    [navigation],
  );
  const futures = useFuturesMarket({ active: futuresMarket, sort, refreshVersion: futuresRefresh, onSelect: openFutures, favorites, favoritesOnly });

  const { refetch: refetchFavorites, askSignIn } = favorites;
  const toggleFavoritesOnly = useCallback(() => {
    if (guest) {
      askSignIn();
      return;
    }
    // Read again with the filtered list, so stars changed on another device match it.
    if (!favoritesOnly) void refetchFavorites({ cancelRefetch: false });
    setFavoritesOnly(!favoritesOnly);
  }, [askSignIn, favoritesOnly, guest, refetchFavorites]);

  const viewState = useMemo(() => {
    if (searching) {
      if (!query || searchQuery.isLoading) return 'search_loading';
      // Under the field, never instead of it (the field keeps its text and focus).
      if (searchQuery.isError && !searchQuery.data) {
        return isGuestSignInRequired(searchQuery.error) ? 'search_sign_in' : 'search_error';
      }
      if (!rows.length) return searchPending || searchQuery.hasNextPage ? 'search_loading' : 'search_empty';
      return 'search_ready';
    }
    if (marketQuery.isLoading) return 'market_loading';
    if (marketQuery.isError && !marketQuery.data) return 'market_error';
    if (!rows.length) return marketQuery.hasNextPage ? 'market_loading' : 'market_empty';
    return 'market_ready';
  }, [searching, query, searchQuery.isLoading, searchQuery.isError, searchQuery.data, searchQuery.error, searchQuery.hasNextPage, searchPending,
    marketQuery.isLoading, marketQuery.isError, marketQuery.data, marketQuery.hasNextPage, rows.length]);
  const pagedQuery = searching ? searchQuery : marketQuery;
  const scopeLabel = TABS.find((tab) => tab.key === selectedTab)?.label ?? '';
  const sessionDisplay = getMarketSessionDisplay(selectedTab, items.length ? items : statusRows, tickersByAssetId);

  // The market/product segments stay mounted while a market loads or fails, so
  // a first visit slides like a cached one. The list shows only the selected
  // market's own state: no other market's rows are ever kept on screen.
  return (
    <SafeAreaView edges={['left', 'right']} style={styles.container}>
      <View ref={questGuideTarget('market-viewport')} collapsable={false} style={{ flex: 1 }}>
      <View ref={questGuideTarget('market-assets')} collapsable={false} style={{ flex: 1 }}><FlatList
        testID={TEST_IDS.market.screen}
        data={futuresMarket ? [] : rows}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.content}
        // A tap on a row, chip or 지우기 acts at once with the keyboard up; a drag lowers it.
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        onEndReached={() => {
          if (!futuresMarket && pagedQuery.hasNextPage && !pagedQuery.isFetching && !pagedQuery.isError
            && !(searching && searchPending)) {
            void pagedQuery.fetchNextPage();
          }
        }}
        onEndReachedThreshold={0.4}
        refreshControl={refresh.refreshControl}
        ListHeaderComponent={
          // One open header (segments and the list's own controls) on the
          // screen canvas, no card around it; the 선물 rows sit below it at the
          // Spot rows' width.
          <View>
          {/* The quest spotlight on the list starts below this header (spot rows only). */}
          <View testID="market-list-header" ref={futuresMarket ? undefined : questGuideTarget('market-list-header')} collapsable={false} style={styles.headerSection}>
            <View ref={questGuideTarget('market-tabs')} collapsable={false}>
              <SegmentedControl testID="market-tabs" accessibilityLabel="시장 선택" value={selectedTab} onChange={setSelectedTab}
                options={TABS.map(tab => ({ key: tab.key, label: tab.label, testID: tab.key === 'domestic_stock'
                  ? TEST_IDS.market.tabDomestic : tab.key === 'us_stock' ? TEST_IDS.market.tabUs : TEST_IDS.market.tabCrypto }))} />
            </View>

            {selectedTab === 'crypto' ? (
              <SegmentedControl testID="crypto-product" accessibilityLabel="암호화폐 상품" value={cryptoProduct} onChange={setCryptoProduct}
                options={[
                  { key: 'spot', label: '현물', accessibilityLabel: '암호화폐 현물', testID: 'crypto-product-spot' },
                  { key: 'futures', label: '선물', accessibilityLabel: '암호화폐 선물', testID: 'crypto-product-futures' },
                ]} />
            ) : null}
            {futuresMarket ? <FuturesMarketControls market={futures} sort={sort} onSortChange={setSort}
              favoritesOnly={favoritesOnly} onToggleFavoritesOnly={toggleFavoritesOnly} /> : <>
            <MarketSearchField value={searchText} onChangeText={setSearchText} />

            <View style={styles.toolbar}>
              {searching ? (
                // Where to search: this market (the default) or every market.
                <View testID="market-search-scope" style={styles.scopeRow}>
                  {[{ all: false, label: scopeLabel }, { all: true, label: '전체 시장' }].map((scope) => {
                    const active = scope.all === searchAll;
                    return (
                      <ActionPressable key={scope.label} testID={scope.all ? 'market-search-scope-all' : 'market-search-scope-market'}
                        accessibilityRole="button" accessibilityLabel={`${scope.label}에서 검색`}
                        accessibilityState={{ selected: active }} aria-selected={active}
                        style={[filterChip.base, active && filterChip.selected]} onPress={() => setSearchAll(scope.all)}>
                        <Text style={active ? filterChip.selectedText : filterChip.text}>{scope.label}</Text>
                      </ActionPressable>
                    );
                  })}
                </View>
              ) : (
                <Text
                  testID="market-session-summary"
                  style={[styles.sessionSummary, { color: sessionDisplay.color, flexBasis: 72 * fontScale }]}
                >
                  {sessionDisplay.label}
                </Text>
              )}
              <View style={styles.listControls}>
                <MarketSortControl value={sort} onChange={setSort} />
                <FavoritesFilterButton on={favoritesOnly} onPress={toggleFavoritesOnly} />
              </View>
            </View>

            {/* One screen-level notice; rows never repeat a connection error. */}
            {isAdmin && showReconnectBanner ? (
              <View
                testID={TEST_IDS.market.reconnectBanner}
                style={styles.inlineWarning}
              >
                <Text style={styles.inlineWarningText}>
                  실시간 연결이 불안정합니다. 마지막 수신 가격을 표시하고
                  있습니다.
                </Text>
                <AdminDiagnosticPanel runtime={tickerRuntime} />
              </View>
            ) : null}
            {isAdmin && !showReconnectBanner && (staleAssetIds.size > 0 || subscriptionErrorAssetIds?.size > 0) ? (
              <AdminDiagnosticPanel runtime={tickerRuntime} />
            ) : null}
            </>}
          </View>
          {futuresMarket ? <FuturesMarketRows market={futures} /> : null}
          </View>
        }
        ListEmptyComponent={futuresMarket ? null : viewState === 'search_loading' ? (
          <View testID="market-search-loading" style={styles.listLoading}>
            <WhaleLoader size={40} />
            <Text style={styles.listLoadingText}>검색 결과를 불러오는 중입니다.</Text>
          </View>
        ) : viewState === 'search_sign_in' ? (
          <GuestSignInPanel testID="market-search-sign-in" title="로그인하면 이 시장의 종목을 검색할 수 있습니다." />
        ) : viewState === 'search_error' ? (
          <ErrorState
            title="검색 결과를 불러오지 못했습니다."
            message="잠시 후 다시 시도해주세요."
            onRetry={() => { void searchQuery.refetch(); }}
            diagnosticError={searchQuery.error}
          />
        ) : viewState === 'search_empty' ? (
          <EmptyState
            title={favoritesOnly ? '즐겨찾기한 종목 중 검색 결과가 없습니다.' : '검색 결과가 없습니다.'}
            message={favoritesOnly ? '오른쪽 위의 별을 다시 누르면 전체 종목에서 검색합니다.' : searchAll ? '다른 종목명 또는 심볼로 다시 검색해주세요.' : '다른 종목명이나 심볼, 또는 전체 시장에서 검색해 보세요.'}
          />
        ) : viewState === 'market_loading' ? (
          <View testID="market-list-loading" style={styles.listLoading}>
            <WhaleLoader size={56} />
            <Text style={styles.listLoadingText}>종목 목록을 불러오는 중입니다.</Text>
          </View>
        ) : viewState === 'market_error' && isGuestSignInRequired(marketQuery.error) ? (
          <GuestSignInPanel testID="market-sign-in"
            title={`로그인하면 ${TABS.find((tab) => tab.key === selectedTab)?.label ?? '이 시장의'} 시세를 확인할 수 있습니다.`} />
        ) : viewState === 'market_error' ? (
          <ErrorState
            title="종목 목록을 불러오지 못했습니다."
            message="잠시 후 다시 시도해주세요."
            onRetry={() => {
              void marketQuery.refetch();
            }}
            diagnosticError={marketQuery.error}
          />
        ) : favoritesOnly ? (
          <EmptyState
            title="즐겨찾기한 종목이 없습니다."
            message="종목 이름 옆의 별을 누르면 여기에서 모아 볼 수 있습니다."
          />
        ) : (
          <EmptyState
            title="표시할 종목이 없습니다."
            message="현재 조건에서 조회 가능한 종목이 없습니다."
          />
        )}
        renderItem={({ item, index }) => (
          <MarketAssetRow
            item={item}
            ticker={tickersByAssetId.get(item.id) ?? null}
            isStale={staleAssetIds.has(item.id)}
            priceError={priceErrorsByAssetId.get(item.id)}
            held={heldSpot.ids.has(item.id)}
            onPress={openAsset}
            last={index === rows.length - 1}
            favorite={favoriteState(favorites, favoriteAssetIds, item.id)}
            onToggleFavorite={favorites.toggleAsset}
          />
        )}
        ListFooterComponent={
          futuresMarket ? null : pagedQuery.isFetchNextPageError ? (
            <ActionPressable accessibilityRole="button" onPress={() => void pagedQuery.refetch()} style={{ minHeight: 48, justifyContent: 'center' }}>
              <Text>목록을 새로고침해 계속 보기</Text>
            </ActionPressable>
          ) : pagedQuery.isFetchingNextPage || (searching && searchPending && searchItems.length > 0) ? (
            <View style={styles.footerLoader}>
              <WhaleLoader size={28} />
            </View>
          ) : null
        }
      />
    </View>
      </View>
      {guest ? (
        <GuestSignInSheet visible={favorites.signInAsked} onClose={favorites.closeSignIn} testID="market-favorites-sign-in"
          message="로그인하면 종목을 즐겨찾기하고 모아 볼 수 있습니다." />
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: semantic.screen },
  // FlatList rows keep their existing spacing; the header owns section gaps.
  content: { ...getHeaderScreenContentStyle(Platform.OS), gap: 0 },
  // Open: on the screen canvas at the rows' gutter, no fill or corner.
  headerSection: { gap: SCREEN_SECTION_GAP, marginBottom: 4 },
  scopeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, flexGrow: 1, flexShrink: 1, minWidth: 0 },
  itemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 14,
    borderTopWidth: 1,
    borderTopColor: semantic.border,
  },
  itemSymbol: { fontSize: 16, fontWeight: '700' },
  itemPrice: { fontSize: 15, fontWeight: '600' },
  alignEnd: { alignItems: 'flex-end' },
  helper: { fontSize: 14, color: semantic.secondary },
  inlineWarning: {
    borderWidth: 1,
    borderColor: semantic.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: semantic.warningSurface,
  },
  inlineWarningText: { fontSize: 13, color: semantic.warning },
  toolbar: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', columnGap: 8, rowGap: 0 },
  // Dropdown, arrows, star: one group at the right, on its own line only when large text leaves no room.
  listControls: { flexDirection: 'row', alignItems: 'center', flexShrink: 0, marginLeft: 'auto' },
  sessionSummary: { flexGrow: 1, flexShrink: 1, minWidth: 0, fontSize: 12, lineHeight: 18, color: semantic.secondary },
  footerLoader: { paddingVertical: 16 },
  listLoading: { alignItems: 'center', padding: 24, gap: 14 },
  listLoadingText: { fontSize: 14, color: semantic.secondary, textAlign: 'center' },
});
