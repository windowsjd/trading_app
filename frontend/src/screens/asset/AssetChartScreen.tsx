import { questGuideTarget, registerQuestGuideReveal } from '../../features/quest/questGuideBridge';
import { usePullToRefresh } from '../../hooks/usePullToRefresh';
import { financial } from '../../theme/financialColors';
import { semantic } from '../../theme/tokens';
import { useAdminDiagnostics } from '../../features/auth/useAdminDiagnostics';
import { GUEST_CANDLE_REFRESH_MS, GUEST_DETAIL_REFRESH_MS, guestRefetchInterval, isGuestBrowsing, retryGuestRead } from '../../features/auth/guestBrowsing';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useFocusedInputScroll } from '../../hooks/useFocusedInputScroll';
import { ScrollView, StyleSheet, Text, View } from '../../theme/native';
import { SafeAreaProvider, SafeAreaView, initialWindowMetrics } from '../../theme/safeArea';
import { useIsFocused } from '@react-navigation/native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../app/navigation/types';
import {
  DEFAULT_ASSET_CHART_TIMEFRAME,
  getAssetCandles,
  getAssetDetail,
  resolveAssetChartTimeframe,
  type AssetCandlesDto,
  type AssetChartTimeframe,
} from '../../features/asset/api';
import { useAssetCandle } from '../../features/asset/useAssetCandle';
import { useTradingAccount } from '../../features/tradingAccount/TradingAccountContext';
import { useSpotChartPriceLines } from './useSpotChartPriceLines';
import {
  isTrialPriceSource,
  trialCandleNotice,
  TRIAL_PRICE_NOTICE,
} from '../../features/asset/trialDataSource';
import { getLastSessionCloseNotice } from '../../features/asset/lastSessionClose';
import { getExtendedHoursNotice } from '../../features/asset/extendedHours';
import { useAssetTicker } from '../../features/asset/useAssetTicker';
import { applyTickerMarketState } from '../../features/asset/assetTickerPolicy';
import { selectDisplayPrice, wonChartDisplay } from '../../features/asset/displayPricePolicy';
import { mergeAssetCandleSnapshot, type AssetCandleSnapshotMessage } from '../../features/asset/liveCandle';
import { describeCandleError } from '../../features/asset/candleErrors';
import { safeRuntimeCode } from '../../services/ws/runtimeDiagnostics';
import {
  getStockMarketStatus,
  getTradingPair,
} from '../../features/asset/tradingHeader';
import {
  formatAssetPrice,
  formatKrw,
  formatPercent,
  getAssetNameSubline,
  getAssetNameDisplay,
  getUnavailablePriceText,
} from '../../utils/format';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { TEST_IDS } from '../../constants/testIds';
import { buildWsUrl } from '../../constants/env';
import { CandlestickChart } from '../../components/charts';
import ChartTimeframeSelector from '../../components/charts/ChartTimeframeSelector';
import ChartLoading from '../../components/charts/ChartLoading';
import ActionPressable from '../../components/common/ActionPressable';
import DisclosureTriangle from '../../components/common/DisclosureTriangle';
import InlineEmptyState from '../../components/states/InlineEmptyState';
import AdminDiagnosticPanel from '../../components/states/AdminDiagnosticPanel';

type Props = NativeStackScreenProps<RootStackParamList, 'AssetChart'>;
export default function AssetChartScreen(props: Props) {
  return <AssetChartContent key={props.route.params.assetId} {...props} />;
}

export function AssetChartContent({ route, navigation }: Props) {
  return (
    <AssetMarketChart
      assetId={route.params.assetId}
      onBack={() => navigation.goBack()}
    />
  );
}

type AssetMarketChartProps = {
  assetId: string;
  variant?: 'fullscreen' | 'detail';
  onBack?: () => void;
  onChangePair?: () => void;
  onRefreshExtra?: () => Promise<unknown>;
  footerContent?: React.ReactNode | ((input: ReturnType<typeof useFocusedInputScroll>) => React.ReactNode);
};

export function AssetMarketChart({
  assetId,
  variant = 'fullscreen',
  onBack,
  onChangePair,
  onRefreshExtra,
  footerContent,
}: AssetMarketChartProps) {
  const inputScroll = useFocusedInputScroll();
  const { revealView } = inputScroll;
  React.useEffect(() => { registerQuestGuideReveal('asset', node => revealView(node, 'start')); return () => registerQuestGuideReveal('asset', null); }, [revealView]);
  const isFocused = useIsFocused();
  const isAdmin = useAdminDiagnostics();
  // Guest browsing: REST detail and candles only; the realtime socket needs a
  // session, so while in front they re-read themselves instead.
  const guest = isGuestBrowsing();
  const guestRead = (ms: number) => (guest ? { retry: retryGuestRead, refetchInterval: guestRefetchInterval(isFocused, ms) } : {});
  const wsUrl = useMemo(() => buildWsUrl('/api/v1/ws'), []);
  const [selectedTimeframe, setSelectedTimeframe] =
    useState<AssetChartTimeframe>(DEFAULT_ASSET_CHART_TIMEFRAME);
  const [chartHeight, setChartHeight] = useState(0);
  const [displayCurrency, setDisplayCurrency] = useState<'USD' | 'KRW'>('USD');
  const detailQuery = useQuery({
    queryKey: QUERY_KEYS.asset.detail(assetId),
    queryFn: () => getAssetDetail(assetId),
    enabled: isFocused,
    ...guestRead(GUEST_DETAIL_REFRESH_MS),
  });
  // The selected tab's request window depends on the market (KRX session
  // windows, the long-range 4h window); it waits for the asset type instead
  // of caching a wrong window, and falls back to the tab's own window if the
  // detail cannot load.
  const requestTimeframe =
    resolveAssetChartTimeframe(
      selectedTimeframe,
      detailQuery.data?.asset?.assetType,
    ) ?? (detailQuery.isError ? selectedTimeframe : null);
  const chartWindow = requestTimeframe ?? selectedTimeframe;
  const candlesKey = QUERY_KEYS.asset.candles(assetId, {
    range: chartWindow.range,
    interval: chartWindow.interval,
    limit: chartWindow.limit,
  });
  const candlesQuery = useQuery({
    queryKey: candlesKey,
    queryFn: () =>
      getAssetCandles(assetId, {
        range: chartWindow.range,
        interval: chartWindow.interval,
        limit: chartWindow.limit,
      }),
    enabled: isFocused && requestTimeframe !== null,
    ...guestRead(GUEST_CANDLE_REFRESH_MS),
  });
  const refresh = usePullToRefresh([
    { ...detailQuery, enabled: isFocused && variant === 'detail' },
    { ...candlesQuery, enabled: isFocused && variant === 'detail' },
    ...(onRefreshExtra
      ? [{ isFetching: false, refetch: onRefreshExtra, enabled: isFocused && variant === 'detail' }]
      : []),
  ]);

  const { latestTicker, showReconnectBanner, isStale: isTickerStale, runtime: tickerRuntime } = useAssetTicker({
    assetId,
    wsUrl: wsUrl ?? '',
    enabled: isFocused && !!wsUrl && !guest,
  });
  const {
    latestCandle,
    isStale: isCandleStale,
    resyncVersion: candleResyncVersion,
    liveEnabled: candleLiveEnabled,
    runtime: candleRuntime,
  } = useAssetCandle({
    assetId,
    interval: selectedTimeframe.interval,
    wsUrl: wsUrl ?? '',
    enabled: isFocused && !!wsUrl && !guest,
  });
  // The selected account's own prices on the chart; never a guest's, never
  // while the selection is still changing.
  const { selectedAccountId, selectedAccount } = useTradingAccount();
  const priceLines = useSpotChartPriceLines({
    accountId: !guest && selectedAccount?.id === selectedAccountId ? selectedAccountId : null,
    assetId,
    currencyCode: detailQuery.data?.asset?.priceCurrency,
    focused: isFocused,
  });
  const refetchCandles = candlesQuery.refetch;
  useEffect(() => {
    if (isFocused && candleResyncVersion > 0) void refetchCandles();
  }, [isFocused, candleResyncVersion, refetchCandles]);
  const ticker = latestTicker?.assetId === assetId ? latestTicker : null;
  const asset = detailQuery.data?.asset
    ? applyTickerMarketState(detailQuery.data.asset, ticker)
    : null;
  const displayPrice = selectDisplayPrice({
    latestTicker: ticker,
    restPrice: asset?.price,
    assetType: asset?.assetType,
    marketStatus: asset?.marketStatus,
    assetPriceCurrency: asset?.priceCurrency,
    assetDisplayPriceDecimals: asset?.displayPriceDecimals,
  });
  // Never overlay a previous asset/interval for the render before hook cleanup.
  const liveCandle = !isCandleStale &&
    latestCandle?.assetId === assetId &&
    latestCandle.interval === selectedTimeframe.interval
    ? latestCandle
    : null;
  // The baseline is read once and the socket carries only the bucket in
  // progress, so a bucket that finished while the chart stayed open fell back
  // to its partial values from the read (or vanished) at every rollover
  // (2026-11-06). When the next bucket starts, the finished one's last live
  // state joins the cached baseline, unless the baseline was read again since
  // (the server's values win); the next read replaces it all.
  const queryClient = useQueryClient();
  const lastLive = useRef<{ candle: AssetCandleSnapshotMessage; seenAt: number } | null>(null);
  const baselineReadAt = useRef(candlesQuery.dataUpdatedAt);
  baselineReadAt.current = candlesQuery.dataUpdatedAt;
  const candlesKeyRef = useRef(candlesKey);
  candlesKeyRef.current = candlesKey;
  const chartLimit = chartWindow.limit;
  useEffect(() => {
    if (!liveCandle) return;
    const previous = lastLive.current;
    lastLive.current = { candle: liveCandle, seenAt: Date.now() };
    if (!previous || previous.candle.candle.time === liveCandle.candle.time
      || previous.candle.assetId !== liveCandle.assetId || previous.candle.interval !== liveCandle.interval
      || previous.seenAt < baselineReadAt.current) return;
    queryClient.setQueryData<AssetCandlesDto>(candlesKeyRef.current, (data) => data?.interval === previous.candle.interval
      ? { ...data, candles: mergeAssetCandleSnapshot(data, previous.candle, chartLimit) } : data);
  }, [chartLimit, liveCandle, queryClient]);
  // Once per new baseline or live candle, not on every render (a pan, a ticker).
  const chartCandles = useMemo(
    () => mergeAssetCandleSnapshot(candlesQuery.data, liveCandle, chartLimit),
    [candlesQuery.data, chartLimit, liveCandle],
  );
  const detailView = variant === 'detail';
  const changeRate = formatPercent(displayPrice.changeRate);
  const usdAsset = displayPrice.priceCurrency === 'USD';
  const krwAvailable = displayPrice.priceKrwState === 'available' && displayPrice.priceKrw !== null;
  const usdPrice = formatAssetPrice(displayPrice.priceLocal, displayPrice.priceCurrency, displayPrice.displayPriceDecimals);
  const krwPrice = krwAvailable ? `${formatKrw(displayPrice.priceKrw)}원` : '원 환산 불가';
  const useKrw = usdAsset && krwAvailable && displayCurrency === 'KRW';
  // The chart shows the header's currency: won at the header price's own rate.
  const chartWon = useKrw ? wonChartDisplay(displayPrice) : null;
  const lastCloseNotice =
    displayPrice.priceLocal === null ? null : getLastSessionCloseNotice(displayPrice);
  // US pre-market/after-hours: what the shown price is and when it was seen.
  const extendedHoursNotice =
    displayPrice.priceLocal === null ? null : getExtendedHoursNotice(displayPrice, asset?.extendedHoursSession);
  const chartBody = (
    <>
      {detailView ? (
        <View style={styles.detailHeader}>
          <View style={styles.assetNameRow}>
            {/* The order screen's asset picker (every market), open at once; no ▼ without one. */}
            <ActionPressable testID="asset-name-selector" style={styles.nameSelector}
              accessibilityRole="button"
              accessibilityLabel={`종목 변경, 현재 ${asset ? getAssetNameDisplay(asset).primary : '종목'}`}
              disabled={!onChangePair}
              accessibilityState={{ disabled: !onChangePair }}
              onPress={onChangePair}>
              <Text testID="asset-detail-name" style={styles.assetName}>
                {asset ? getAssetNameDisplay(asset).primary : '종목'}
              </Text>
              {onChangePair ? <DisclosureTriangle direction="down" /> : null}
            </ActionPressable>
            {asset ? <Text testID="asset-settlement-currency" style={styles.settlementBadge}>
              {asset.settlementCurrency}
            </Text> : null}
          </View>
          {/* A US listing shown by its Korean name keeps its English name and symbol. */}
          {asset && getAssetNameSubline(getAssetNameDisplay(asset)) ? (
            <Text testID="asset-detail-english-name" style={styles.englishName}>
              {getAssetNameSubline(getAssetNameDisplay(asset))}
            </Text>
          ) : null}
          <View ref={questGuideTarget('asset-price')} collapsable={false} style={styles.detailPriceRow}>
            <View style={styles.detailPriceStack}>
              <Text testID="asset-detail-primary-price" style={styles.detailPrice} selectable>
                {displayPrice.priceLocal === null && asset
                  ? getUnavailablePriceText(asset)
                  : useKrw ? krwPrice : usdPrice}
              </Text>
              {usdAsset ? (
                <Text testID="asset-detail-secondary-price" style={styles.secondaryPrice} selectable>
                  {useKrw ? usdPrice : krwPrice}
                </Text>
              ) : (
                // Reserve the optional conversion line before currency data
                // arrives; keep the chart anchored for KRW and USD alike.
                <Text style={styles.secondaryPrice} accessible={false}
                  accessibilityElementsHidden importantForAccessibility="no-hide-descendants">{' '}</Text>
              )}
            </View>
            {usdAsset ? (
              <View style={styles.currencyToggle} accessibilityRole="radiogroup">
                <ActionPressable testID="asset-currency-usd" accessibilityRole="radio"
                  accessibilityState={{ selected: !useKrw }}
                  style={[styles.currencyOption, !useKrw && styles.currencySelected]}
                  onPress={() => setDisplayCurrency('USD')}>
                  <Text style={[styles.currencyText, !useKrw && styles.currencySelectedText]}>$</Text>
                </ActionPressable>
                <ActionPressable testID="asset-currency-krw" accessibilityRole="radio"
                  accessibilityState={{ selected: useKrw, disabled: !krwAvailable }}
                  disabled={!krwAvailable}
                  style={[styles.currencyOption, useKrw && styles.currencySelected]}
                  onPress={() => setDisplayCurrency('KRW')}>
                  <Text style={[styles.currencyText, useKrw && styles.currencySelectedText]}>원</Text>
                </ActionPressable>
              </View>
            ) : null}
          </View>
          <View style={styles.marketInfo}>
            {asset && (asset.assetType === 'domestic_stock' || asset.assetType === 'us_stock') ? (
              <Text testID="asset-market-status" style={styles.marketBadge}>
                {getStockMarketStatus(asset.marketStatus, asset.extendedHoursSession)}
              </Text>
            ) : null}
            <Text testID="asset-change-rate" style={[styles.changeRate,
              Number(displayPrice.changeRate) > 0 ? styles.up : Number(displayPrice.changeRate) < 0 ? styles.down : null]}>
              {changeRate === '-' ? '전일대비 -'
                : `전일대비 ${Number(displayPrice.changeRate) > 0 ? '+' : ''}${changeRate}%`}
            </Text>
          </View>
          {isAdmin && usdAsset && !krwAvailable ? (
            <AdminDiagnosticPanel runtime={{ assetId, priceBasis: displayPrice.basis,
              priceKrwState: displayPrice.priceKrwState,
              priceKrwReason: safeRuntimeCode(displayPrice.priceKrwReason) ?? 'not_observed' }} />
          ) : null}
        </View>
      ) : (
        <View style={styles.header}>
          <ActionPressable testID="asset-chart-back" accessibilityRole="button"
            accessibilityLabel="차트 뒤로가기" style={styles.back} onPress={onBack}>
            <Text style={styles.backText}>←</Text>
          </ActionPressable>
          <View style={styles.heading}>
            <Text style={styles.title}>{asset ? getTradingPair(asset) : '차트'}</Text>
            <Text style={styles.price} selectable>{usdPrice}</Text>
          </View>
        </View>
      )}
      {!detailView ? (
        <View style={styles.toolbar}>
          <ChartTimeframeSelector
            selectedTimeframe={selectedTimeframe}
            onSelect={setSelectedTimeframe}
          />
        </View>
      ) : null}
      {detailQuery.isError && !detailQuery.data ? (
        <ActionPressable
          style={styles.retry}
          accessibilityRole="button"
          accessibilityLabel="종목 정보 다시 시도"
          onPress={() => void detailQuery.refetch()}
        >
          <Text style={styles.notice}>
            종목 정보를 불러오지 못했습니다. 다시 시도
          </Text>
        </ActionPressable>
      ) : null}
      {detailQuery.isError && !detailQuery.data ? (
        <AdminDiagnosticPanel error={detailQuery.error} />
      ) : null}
      {isAdmin && candleLiveEnabled && isCandleStale ? (
        <Text style={styles.notice}>
          실시간 캔들 지연 · 최근 조회 데이터 표시
        </Text>
      ) : null}
      {isAdmin && candleLiveEnabled && isCandleStale ? (
        <AdminDiagnosticPanel
          runtime={{ ...candleRuntime, candleBaselineFetching: candlesQuery.isFetching,
            candleBaselineError: candlesQuery.isError, candleBaselineDataUpdatedAt: candlesQuery.dataUpdatedAt }}
        />
      ) : null}
      {isAdmin && (showReconnectBanner || isTickerStale) ? (
        <AdminDiagnosticPanel runtime={tickerRuntime} />
      ) : null}
      {candleLiveEnabled && latestCandle?.delayed ? (
        <Text style={styles.notice}>
          미국 캔들은 KIS 지연 체결 피드를 사용합니다.
        </Text>
      ) : null}
      {isTrialPriceSource(displayPrice.priceSource) ? (
        <Text testID="asset-trial-price-notice" style={styles.notice}>
          {TRIAL_PRICE_NOTICE}
        </Text>
      ) : null}
      {lastCloseNotice ? (
        <Text testID="asset-last-close-notice" style={styles.notice}>
          {lastCloseNotice}
        </Text>
      ) : null}
      {extendedHoursNotice ? (
        <Text testID="asset-extended-hours-notice" style={styles.notice}>
          {extendedHoursNotice}
        </Text>
      ) : null}
      {trialCandleNotice(candlesQuery.data?.source) ? (
        <Text testID="asset-trial-candle-notice" style={styles.notice}>
          {trialCandleNotice(candlesQuery.data?.source)}
        </Text>
      ) : null}
      <View
        style={[styles.chart, detailView && styles.detailChart]}
        onLayout={(event) =>
          setChartHeight(Math.floor(event.nativeEvent.layout.height))
        }
      >
        {/* No candles yet for THIS request (first read, another 봉 시간 or a
            retry): the whale, never another interval's candles. A cached
            interval draws at once and refreshes behind the chart. */}
        {candlesQuery.isPending || requestTimeframe === null ? (
          <ChartLoading />
        ) : candlesQuery.isError && !candlesQuery.data ? (
          <ScrollView contentContainerStyle={styles.error}>
            <InlineEmptyState
              title={describeCandleError(candlesQuery.error).title}
              message={describeCandleError(candlesQuery.error).message}
            />
            <AdminDiagnosticPanel error={candlesQuery.error} />
            <ActionPressable
              testID={TEST_IDS.assetDetail.chartRetry}
              accessibilityRole="button"
              accessibilityLabel="차트 다시 시도"
              style={styles.retry}
              onPress={() => void candlesQuery.refetch()}
            >
              <Text>차트 다시 시도</Text>
            </ActionPressable>
          </ScrollView>
        ) : chartCandles.length ? (
          <CandlestickChart
            candles={chartCandles}
            height={chartHeight > 0 ? chartHeight : undefined}
            currencyCode={chartWon ? 'KRW' : displayPrice.priceCurrency}
            displayPriceDecimals={chartWon ? chartWon.displayPriceDecimals : displayPrice.displayPriceDecimals}
            displayRate={chartWon?.rate}
            currentPrice={
              displayPrice.isRealtime ? displayPrice.priceLocal : null
            }
            viewportResetKey={`${assetId}:${selectedTimeframe.interval}`}
            priceLines={priceLines}
          />
        ) : (
          <InlineEmptyState message="표시할 차트 데이터가 없습니다." />
        )}
      </View>
      {detailView ? (
        <View style={styles.toolbar}>
          <ChartTimeframeSelector
            selectedTimeframe={selectedTimeframe}
            onSelect={setSelectedTimeframe}
          />
        </View>
      ) : null}
    </>
  );
  return detailView ? (
    <ScrollView ref={inputScroll.scrollRef} onScroll={inputScroll.onScroll} scrollEventThrottle={16} onLayout={inputScroll.revealFocusedInput} onContentSizeChange={inputScroll.revealFocusedInput} keyboardShouldPersistTaps="handled" refreshControl={refresh.refreshControl} style={styles.screen} contentContainerStyle={styles.detailContent}
      nestedScrollEnabled testID={TEST_IDS.assetDetail.screen}>
      {chartBody}
      {typeof footerContent === 'function' ? footerContent(inputScroll) : footerContent}
    </ScrollView>
  ) : (
    // A full-screen modal sits outside the app's safe-area provider view. On
    // iOS a bare SafeAreaView then reads its own insets once, when it reaches
    // the window before the presentation is laid out, and nothing updates it:
    // the back button could stay under the status bar. Its own provider
    // follows the modal's real safe area (Android measures the same).
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <SafeAreaView style={styles.screen} testID="asset-chart-screen">
        {chartBody}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
const styles = StyleSheet.create({
  screen: { flex: 1, minHeight: 0, backgroundColor: semantic.screen },
  detailContent: {
    margin: 8, borderRadius: 14,
    backgroundColor: semantic.surface, flexGrow: 1 },
  detailHeader: {
    backgroundColor: semantic.surface, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 12, gap: 6 },
  assetNameRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, rowGap: 4 },
  settlementBadge: { fontSize: 11, fontWeight: '700', color: semantic.secondary, backgroundColor: semantic.raised, overflow: 'hidden', borderRadius: 6, paddingHorizontal: 7, paddingVertical: 4 },
  assetName: { minWidth: 0, fontSize: 28, fontWeight: '800', color: semantic.text, flexShrink: 1 },
  englishName: { minWidth: 0, fontSize: 13, lineHeight: 19, color: semantic.secondary },
  nameSelector: { flexDirection: 'row', alignItems: 'center', gap: 6,
    minHeight: 44, minWidth: 0, maxWidth: '100%', flexShrink: 1 },
  detailPriceRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center',
    gap: 10, paddingTop: 8 },
  detailPriceStack: { flex: 1, minWidth: 0, gap: 2 },
  secondaryPrice: { fontSize: 14, color: semantic.muted, flexShrink: 1 },
  currencyToggle: { flexDirection: 'row', flexShrink: 0, borderRadius: 10,
    backgroundColor: semantic.raised, padding: 3, gap: 2 },
  currencyOption: { minWidth: 44, minHeight: 44, borderRadius: 8,
    alignItems: 'center', justifyContent: 'center' },
  currencySelected: { backgroundColor: semantic.surface },
  currencyText: { fontSize: 15, fontWeight: '700', color: semantic.muted },
  currencySelectedText: { color: semantic.text },
  marketInfo: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, paddingTop: 6 },
  detailPrice: {
    fontSize: 34,
    fontWeight: '700',
    color: semantic.text,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  marketBadge: {
    alignSelf: 'flex-start',
    fontSize: 11,
    color: semantic.muted,
    paddingHorizontal: 8,
    paddingVertical: 4,
    backgroundColor: semantic.raised,
    borderRadius: 5,
  },
  changeRate: { fontSize: 13, color: semantic.muted, flexShrink: 1 },
  up: { color: financial.rise },
  down: { color: financial.fall },
  header: {
    backgroundColor: semantic.surface,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 8,
    paddingVertical: 8,
  },
  back: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backText: { fontSize: 26, color: semantic.text },
  heading: { flex: 1, minWidth: 0, gap: 4 },
  title: { fontSize: 18, fontWeight: '700', color: semantic.text, flexShrink: 1 },
  price: { fontSize: 15, color: semantic.secondary },
  toolbar: {
    backgroundColor: semantic.surface, paddingHorizontal: 12, paddingBottom: 8 },
  chart: {
    backgroundColor: semantic.surface, flex: 1, minHeight: 0 },
  detailChart: { minHeight: 260 },
  notice: {
    paddingHorizontal: 12,
    paddingBottom: 8,
    fontSize: 12,
    color: semantic.warning,
  },
  error: { padding: 16, gap: 12 },
  retry: {
    backgroundColor: semantic.raised,
    alignSelf: 'flex-start',
    padding: 12,
    borderWidth: 1,
    borderColor: semantic.border,
    borderRadius: 8,
  },
});
