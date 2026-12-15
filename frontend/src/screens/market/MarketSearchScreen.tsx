import { usePullToRefresh } from '../../hooks/usePullToRefresh';
import { useHeaderHeight } from '@react-navigation/elements';
import { useIsFocused } from '@react-navigation/native';
import MarketSortControl from '../../features/market/MarketSortControl';
import type { MarketSort } from '../../features/market/marketSort';
import {
  MARKET_SEARCH_SCOPES,
  useMarketAssetSearch,
  type MarketSearchScope,
} from '../../features/market/useMarketAssetSearch';
import { semantic } from '../../theme/tokens';
import { getScreenContentStyle } from '../../theme/screenLayout';
import { buildWsUrl } from '../../constants/env';
import { useMarketTickers } from '../../features/market/useMarketTickers';
import MarketAssetRow from '../../features/market/MarketAssetRow';
import React, { useCallback, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  TextInput,
  FlatList,
  KeyboardAvoidingView,
  Platform,
} from '../../theme/native';
import ActionPressable from '../../components/common/ActionPressable';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { MarketStackParamList } from '../../app/navigation/types';
import { TEST_IDS } from '../../constants/testIds';
import ErrorState from '../../components/states/ErrorState';
import { GUEST_LIST_REFRESH_MS, guestRefetchInterval, isGuestBrowsing, isGuestSignInRequired } from '../../features/auth/guestBrowsing';
import { GuestSignInPanel } from '../../components/guest/GuestSignIn';
import EmptyState from '../../components/states/EmptyState';
import AdminDiagnosticPanel from '../../components/states/AdminDiagnosticPanel';
import WhaleLoader from '../../components/states/WhaleLoader';

type Props = NativeStackScreenProps<MarketStackParamList, 'MarketSearch'>;

export default function MarketSearchScreen({ navigation, route }: Props) {
  const [sort, setSort] = useState<MarketSort>(route.params?.sort ?? 'turnover_desc');
  const wsUrl = useMemo(() => buildWsUrl('/api/v1/ws'), []);
  const [assetType, setAssetType] = useState<MarketSearchScope>('all');
  const [searchText, setSearchText] = useState('');
  const headerHeight = useHeaderHeight();
  // Guest browsing (no socket): the focused results re-read themselves, and a
  // return to them re-reads stale ones.
  const guest = isGuestBrowsing();
  const focused = useIsFocused();
  // Search screen policy: no request until there is a search text.
  const { searchQuery, items, hasPriceErrors, trimmedSearchText, refreshSort } =
    useMarketAssetSearch({
      scope: assetType,
      searchText,
      sort,
      enabled: searchText.trim().length > 0 && (!guest || focused),
      refetchInterval: guestRefetchInterval(focused, GUEST_LIST_REFRESH_MS),
    });

  const refresh = usePullToRefresh([{ ...searchQuery, enabled: trimmedSearchText.length > 0 }],
    () => { refreshSort.current = true; },
    () => { refreshSort.current = false; });

  const assetIds = useMemo(() => items.map((item) => item.id), [items]);
  const { tickersByAssetId, staleAssetIds } = useMarketTickers({
    assetIds,
    wsUrl: wsUrl ?? '',
    // Guest browsing has no realtime socket: REST results only.
    enabled: !!wsUrl && !guest,
    // Under the detail opened from a result: subscribed, not re-rendered.
    visible: focused,
  });

  const openAsset = useCallback((assetId: string) => {
    if (route.params?.returnToAsset) navigation.popTo('AssetDetail', { assetId });
    else navigation.navigate('AssetDetail', { assetId });
  }, [navigation, route.params?.returnToAsset]);

  const viewState = useMemo(() => {
    if (!trimmedSearchText) return 'market_search_idle';
    if (searchQuery.isLoading) return 'market_search_loading';
    // A guest searching markets not served to signed-out visitors: a sign-in
    // panel under the field, never a failure that replaces it.
    if (searchQuery.isError && !searchQuery.data) {
      return isGuestSignInRequired(searchQuery.error) ? 'market_search_sign_in' : 'market_search_error';
    }
    if (!items.length) return 'market_search_empty';
    return 'market_search_ready';
  }, [
    trimmedSearchText,
    searchQuery.isLoading,
    searchQuery.isError,
    searchQuery.error,
    searchQuery.data,
    items.length,
  ]);

  if (viewState === 'market_search_error') {
    return (
      <ErrorState
        title="검색 결과를 불러오지 못했습니다."
        message="잠시 후 다시 시도해주세요."
        onRetry={() => { void searchQuery.refetch(); }}
        diagnosticError={searchQuery.error}
      />
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      {/* Results stay reachable above the keyboard: Android draws edge to
          edge, so the keyboard covers the list instead of resizing it. */}
      <KeyboardAvoidingView style={styles.container} behavior="padding" keyboardVerticalOffset={headerHeight}>
      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        onEndReached={() => {
          if (searchQuery.hasNextPage && !searchQuery.isFetching && !searchQuery.isError) {
            void searchQuery.fetchNextPage();
          }
        }}
        onEndReachedThreshold={0.4}
        refreshControl={refresh.refreshControl}
        ListHeaderComponent={
          <View style={styles.header}>
            <TextInput
              testID={TEST_IDS.market.searchInput}
              style={styles.searchInput}
              value={searchText}
              onChangeText={setSearchText}
              placeholder="종목명 또는 심볼 검색"
              autoCapitalize="characters"
            />

            <View style={styles.scopeRow}>
              {MARKET_SEARCH_SCOPES.map((scope) => {
                const active = scope.key === assetType;
                return (
                  <ActionPressable
                    key={scope.key}
                    // Announced like the order screen's same chips: a market choice and whether it is chosen.
                    accessibilityRole="button"
                    accessibilityLabel={`${scope.label} 시장`}
                    accessibilityState={{ selected: active }}
                    aria-selected={active}
                    style={[styles.scopeChip, active && styles.scopeChipActive]}
                    onPress={() => setAssetType(scope.key)}
                  >
                    <Text
                      style={
                        active
                          ? styles.scopeChipTextActive
                          : styles.scopeChipText
                      }
                    >
                      {scope.label}
                    </Text>
                  </ActionPressable>
                );
              })}
            </View>

            <View style={{ alignItems: 'flex-end' }}>
              <MarketSortControl value={sort} onChange={setSort} />
            </View>

            {hasPriceErrors ? (
              <View style={styles.inlineWarning}>
                <Text style={styles.inlineWarningText}>
                  일부 검색 결과의 시세를 아직 불러오지 못했습니다.
                </Text>
                {searchQuery.data?.pages.flatMap((page) => page.priceErrors ?? [])
                  .map((error, index) => (
                    <AdminDiagnosticPanel
                      key={index}
                      diagnostic={error.diagnostic}
                    />
                  ))}
              </View>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          viewState === 'market_search_idle' ? (
            <EmptyState
              title="검색어를 입력해주세요."
              message="종목명 또는 심볼로 검색할 수 있습니다."
            />
          ) : viewState === 'market_search_sign_in' ? (
            <GuestSignInPanel testID="market-search-sign-in" title="로그인하면 이 시장의 종목을 검색할 수 있습니다." />
          ) : viewState === 'market_search_loading' ? (
            // Drawn under the search field, never instead of it: replacing the
            // screen unmounted the field (and closed the keyboard) on every
            // keystroke that started a new search.
            <View testID="market-search-loading" style={styles.loading}>
              <WhaleLoader size={40} />
              <Text style={styles.loadingText}>검색 결과를 불러오는 중입니다.</Text>
            </View>
          ) : (
            <EmptyState
              title="검색 결과가 없습니다."
              message="다른 종목명 또는 심볼로 다시 검색해주세요."
            />
          )
        }
        renderItem={({ item, index }) => (
          <MarketAssetRow item={item} ticker={tickersByAssetId.get(item.id)}
            isStale={staleAssetIds.has(item.id)} onPress={openAsset} last={index === items.length - 1} />
        )}
        ListFooterComponent={
          searchQuery.isFetchNextPageError ? (
            <ActionPressable accessibilityRole="button" onPress={() => void searchQuery.refetch()} style={{ minHeight: 48, justifyContent: 'center' }}>
              <Text>목록을 새로고침해 계속 보기</Text>
            </ActionPressable>
          ) : searchQuery.isFetchingNextPage ? (
            <View style={styles.footerLoader}>
              <WhaleLoader size={28} />
            </View>
          ) : null
        }
      />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: semantic.screen },
  loading: { alignItems: 'center', paddingVertical: 32, gap: 12 },
  loadingText: { fontSize: 14, color: semantic.secondary, textAlign: 'center' },
  content: { ...getScreenContentStyle(Platform.OS), padding: 16, paddingBottom: 24 },
  // Open, like the market list's header: on the canvas, no card around it.
  header: { gap: 12, marginBottom: 4 },
  // The pill the market list's 종목 검색 entry opens.
  searchInput: {
    minHeight: 48,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: semantic.border,
    borderRadius: 9999,
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: semantic.input,
    fontSize: 16,
  },
  scopeRow: { flexDirection: 'row', gap: 8,
    ...(Platform.OS === 'web' ? { flexWrap: 'wrap' } as const : {}) },
  scopeChip: {
    borderWidth: 1,
    borderColor: semantic.border,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: semantic.raised,
  },
  scopeChipActive: {
    backgroundColor: semantic.selected,
    borderColor: semantic.selected,
  },
  scopeChipText: { color: semantic.text, fontWeight: '600' },
  scopeChipTextActive: { color: semantic.onAccent, fontWeight: '600' },
  inlineWarning: {
    borderWidth: 1,
    borderColor: semantic.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: semantic.warningSurface,
  },
  inlineWarningText: { fontSize: 13, color: semantic.warning },
  footerLoader: { paddingVertical: 16 },
});
