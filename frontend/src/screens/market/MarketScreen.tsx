import { useQuestGuide } from '../../features/quest/QuestGuideProvider';
import { useTradingGuideFacts } from '../../features/quest/useTradingGuideFacts';
import { questGuideTarget } from '../../features/quest/questGuideBridge';
import { FuturesMarketControls, FuturesMarketRows, useFuturesMarket } from './FuturesMarketList';
import { usePullToRefresh } from '../../hooks/usePullToRefresh';
import MarketSortControl from '../../features/market/MarketSortControl';
import { marketSortParams, nextMarketPage, type MarketSort } from '../../features/market/marketSort';
import { semantic } from '../../theme/tokens';
import { getHeaderScreenContentStyle, SCREEN_SECTION_GAP } from '../../theme/screenLayout';
import { SafeAreaView } from '../../theme/safeArea';
import { getMarketSessionLabel } from '../../features/market/marketPresentation';
import { useAdminDiagnostics } from '../../features/auth/useAdminDiagnostics';
import { GUEST_LIST_REFRESH_MS, guestRefetchInterval, isGuestBrowsing, isGuestSignInRequired, retryGuestRead } from '../../features/auth/guestBrowsing';
import { GuestSignInPanel } from '../../components/guest/GuestSignIn';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  Platform,
} from '../../theme/native';
import ActionPressable from '../../components/common/ActionPressable';
import SegmentedControl from '../../components/common/SegmentedControl';
import { useInfiniteQuery } from '@tanstack/react-query';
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
import { useMarketTickers } from '../../features/market/useMarketTickers';

import ErrorState from '../../components/states/ErrorState';
import EmptyState from '../../components/states/EmptyState';
import AdminDiagnosticPanel from '../../components/states/AdminDiagnosticPanel';
import WhaleLoader from '../../components/states/WhaleLoader';

type Props = MarketScreenProps;

const TABS: Array<{ key: AssetType; label: string }> = [
  { key: 'domestic_stock', label: '국내 주식' },
  { key: 'us_stock', label: '미국 주식' },
  { key: 'crypto', label: '암호화폐' },
];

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
  // Consume each explicit navigation intent. Clearing it also lets a later
  // visit request the same category after the user has changed tabs manually.
  useEffect(() => {
    if (route?.params?.assetType) {
      setSelectedTab(route.params.assetType);
      setCryptoProduct('spot');
      navigation.setParams({ assetType: undefined });
    }
  }, [route?.params?.assetType, navigation]);
  const [sort, setSort] = useState<MarketSort>('turnover_desc');
  const futuresMarket = selectedTab === 'crypto' && cryptoProduct === 'futures';
  // Pull-to-refresh on the 선물 list refetches and re-ranks it (Spot's sortRefresh).
  const [futuresRefresh, setFuturesRefresh] = useState(0);
  useTradingGuideFacts({ screen: 'market', accountId: guide?.active?.accountId ?? '', assetType: selectedTab });
  const sortParams = marketSortParams(sort);
  const refreshSort = useRef(false);
  const wsUrl = useMemo(() => buildWsUrl('/api/v1/ws'), []);

  const marketQuery = useInfiniteQuery({
    queryKey: QUERY_KEYS.market.assets({
      ...sortParams,
      assetType: selectedTab,
      withPrice: true,
      limit: 20,
      offset: 0,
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
      }),
    getNextPageParam: nextMarketPage,
    initialPageParam: { offset: 0 },
    enabled: !futuresMarket && (!guest || focused),
    ...(guest ? { retry: retryGuestRead, refetchInterval: guestRefetchInterval(focused, GUEST_LIST_REFRESH_MS) } : {}),
  });

  const refresh = usePullToRefresh([marketQuery],
    () => { refreshSort.current = true; if (futuresMarket) setFuturesRefresh((value) => value + 1); },
    () => { refreshSort.current = false; });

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

  const assetIds = useMemo(() => items.map((item) => item.id), [items]);
  const priceErrorsByAssetId = useMemo(
    () => new Map(
      marketQuery.data?.pages
        .flatMap((page) => page.priceErrors ?? [])
        .map((error) => [error.assetId, error] as const) ?? [],
    ),
    [marketQuery.data],
  );

  // Live overlay: the currently loaded rows subscribe on the app's shared
  // socket. Changing tab releases the previous tab's rows; loading another page
  // only adds the new ids. Under a pushed detail or behind another tab the
  // list stays subscribed but stops re-rendering (its newest prices show on return).
  const { tickersByAssetId, showReconnectBanner, staleAssetIds, subscriptionErrorAssetIds, runtime: tickerRuntime } =
    useMarketTickers({
      assetIds,
      wsUrl: wsUrl ?? '',
      enabled: !!wsUrl && !futuresMarket && !guest,
      visible: focused,
      diagnostics: isAdmin,
    });

  const openAsset = useCallback(
    (assetId: string) => navigation.navigate('AssetDetail', { assetId }),
    [navigation],
  );
  const openFutures = useCallback(
    // Like a spot row: the contract's detail (chart, 매수하기/매도하기) before its
    // order screen. A guest opens its market data only (no account to bind).
    (accountId: string | null, instrumentId: string) =>
      navigation.navigate('FuturesDetail', accountId ? { accountId, instrumentId } : { instrumentId }),
    [navigation],
  );
  const futures = useFuturesMarket({ active: futuresMarket, sort, refreshVersion: futuresRefresh, onSelect: openFutures });

  const viewState = useMemo(() => {
    if (marketQuery.isLoading) return 'market_loading';
    if (marketQuery.isError && !marketQuery.data) return 'market_error';
    if (!items.length) return 'market_empty';
    return 'market_ready';
  }, [marketQuery.isLoading, marketQuery.isError, marketQuery.data, items.length]);

  // The market/product segments stay mounted while a market loads or fails, so
  // a first visit slides like a cached one. The list shows only the selected
  // market's own state: no other market's rows are ever kept on screen.
  return (
    <SafeAreaView edges={['left', 'right']} style={styles.container}>
      <View ref={questGuideTarget('market-viewport')} collapsable={false} style={{ flex: 1 }}>
      <View ref={questGuideTarget('market-assets')} collapsable={false} style={{ flex: 1 }}><FlatList
        testID={TEST_IDS.market.screen}
        data={futuresMarket ? [] : items}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.content}
        onEndReached={() => {
          if (!futuresMarket && marketQuery.hasNextPage && !marketQuery.isFetching && !marketQuery.isError) {
            void marketQuery.fetchNextPage();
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
            {futuresMarket ? <FuturesMarketControls market={futures} sort={sort} onSortChange={setSort} /> : <>
            <ActionPressable
              accessibilityRole="button"
              accessibilityLabel="종목 검색"
              accessibilityHint="종목명이나 심볼로 검색하는 화면을 엽니다."
              style={styles.searchEntry}
              onPress={() => navigation.navigate('MarketSearch', { sort })}
            >
              <Text style={styles.searchEntryText}>종목명 또는 심볼 검색</Text>
            </ActionPressable>

            <View style={styles.toolbar}>
              <Text testID="market-session-summary" style={styles.sessionSummary}>
                {getMarketSessionLabel(selectedTab, items, tickersByAssetId)}
              </Text>
              <MarketSortControl value={sort} onChange={setSort} />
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
        ListEmptyComponent={futuresMarket ? null : viewState === 'market_loading' ? (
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
            onPress={openAsset}
            last={index === items.length - 1}
          />
        )}
        ListFooterComponent={
          futuresMarket ? null : marketQuery.isFetchNextPageError ? (
            <ActionPressable accessibilityRole="button" onPress={() => void marketQuery.refetch()} style={{ minHeight: 48, justifyContent: 'center' }}>
              <Text>목록을 새로고침해 계속 보기</Text>
            </ActionPressable>
          ) : marketQuery.isFetchingNextPage ? (
            <View style={styles.footerLoader}>
              <WhaleLoader size={28} />
            </View>
          ) : null
        }
      />
    </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: semantic.screen },
  // FlatList rows keep their existing spacing; the header owns section gaps.
  content: { ...getHeaderScreenContentStyle(Platform.OS), gap: 0 },
  // Open: on the screen canvas at the rows' gutter, no fill or corner.
  headerSection: { gap: SCREEN_SECTION_GAP, marginBottom: 4 },
  // A pill like the segments above it; the hairline keeps it on the light canvas.
  searchEntry: {
    minHeight: 44,
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: semantic.border,
    borderRadius: 9999,
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: semantic.raised,
  },
  searchEntryText: {
    color: semantic.secondary,
    fontSize: 16,
  },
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
  sessionSummary: { flexGrow: 1, flexShrink: 1, minWidth: 0, fontSize: 12, lineHeight: 18, color: semantic.secondary },
  footerLoader: { paddingVertical: 16 },
  listLoading: { alignItems: 'center', padding: 24, gap: 14 },
  listLoadingText: { fontSize: 14, color: semantic.secondary, textAlign: 'center' },
});
