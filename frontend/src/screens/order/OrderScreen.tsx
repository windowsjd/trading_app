import { questGuideTarget, registerQuestGuideReveal } from '../../features/quest/questGuideBridge';
import { useQuestGuide } from '../../features/quest/QuestGuideProvider';
import QuestLimitReview from '../../features/quest/QuestLimitReview';
import { semantic } from '../../theme/tokens';
import { useAdminDiagnostics } from '../../features/auth/useAdminDiagnostics';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  ScrollView,
  Text,
  View,
  type LayoutChangeEvent,
} from '../../theme/native';
import { SafeAreaView, useSafeAreaInsets } from '../../theme/safeArea';
import { useIsFocused } from '@react-navigation/native';
import { useQuery } from '@tanstack/react-query';
import type { OrderScreenProps } from '../../app/navigation/types';
import { useRootNavigation } from '../../app/navigation/navigationHooks';
import { getAssetDetail } from '../../features/asset/api';
import { useAssetTicker } from '../../features/asset/useAssetTicker';
import { applyTickerMarketState } from '../../features/asset/assetTickerPolicy';
import { selectDisplayPrice } from '../../features/asset/displayPricePolicy';
import {
  getStockMarketStatus,
  getTradingPair,
} from '../../features/asset/tradingHeader';
import { supportsLiveOrderBook } from '../../features/asset/assetOrderBookPolicy';
import { useAssetOrderBook } from '../../features/asset/useAssetOrderBook';
import AssetOrderLadder from '../../features/asset/AssetOrderLadder';
import type { AssetOrderBook } from '../../features/asset/orderBook';
import { useAssetEstimatedQuote } from '../../features/asset/useAssetEstimatedQuote';
import AssetEstimatedQuoteCard from '../../features/asset/AssetEstimatedQuoteCard';
import {
  isTrialPriceSource,
  TRIAL_ORDER_NOTICE,
} from '../../features/asset/trialDataSource';
import { getLastSessionCloseLabel } from '../../features/asset/lastSessionClose';
import { getExtendedHoursPriceLabel } from '../../features/asset/extendedHours';
import { useTradingAccount } from '../../features/tradingAccount/TradingAccountContext';
import AccountHoldings from '../asset/AccountHoldings';
import PendingOrders from '../asset/PendingOrders';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { TEST_IDS } from '../../constants/testIds';
import { buildWsUrl } from '../../constants/env';
import {
  formatAssetPrice,
  formatKrw,
  formatPercent,
  getAssetNameDisplay,
  getUnavailablePriceText,
} from '../../utils/format';
import FullPageLoading from '../../components/states/FullPageLoading';
import ErrorState from '../../components/states/ErrorState';
import InlineEmptyState from '../../components/states/InlineEmptyState';
import AdminDiagnosticPanel from '../../components/states/AdminDiagnosticPanel';
import OrderPanel from './OrderPanel';
import OrderAssetSheet from './OrderAssetSheet';
import { FooterInsetSpacer, OrderAsideProvider, OrderAsideSlot, useOrderAsideFilled, useOrderPriceFill } from './OrderAside';
import {
  ChartToolIcon, HeaderTool, OrderBookToolIcon, TradingFooter, TradingHeader, TradingStatusFrame, TradingTabs, revealOutside,
  useCompactTradingChrome,
} from './TradingFrame';
import type { OrderSide } from './OrderSideSegment';
import { useFocusedInputScroll } from '../../hooks/useFocusedInputScroll';
import { safeRuntimeCode } from '../../services/ws/runtimeDiagnostics';

export default function OrderScreen(props: OrderScreenProps) {
  const { assetId, accountId, side } = props.route.params;
  const { navigation } = props;
  const [assetSheetOpen, setAssetSheetOpen] = useState(false);
  // The side the user is on now, so an asset change keeps the direction.
  const sideRef = useRef<OrderSide>(side ?? 'buy');
  const entryAssetId = useRef(assetId).current;
  useEffect(() => {
    sideRef.current = side ?? 'buy';
  }, [assetId, accountId, side]);
  const selectAsset = (nextAssetId: string) => {
    setAssetSheetOpen(false);
    if (nextAssetId === assetId) return;
    // Only the asset (and the current side) change. accountId stays the
    // route's bound account, and the new key remounts every order input,
    // quote and pending callback for the new asset.
    navigation.setParams({ assetId: nextAssetId, side: sideRef.current });
  };
  return (
    <>
      <OrderTradingScreen
        key={`${assetId}:${accountId}:${side}`}
        {...props}
        onOpenAssetSheet={() => setAssetSheetOpen(true)}
        // The stack's own detail page is the entry asset's; after an in-place
        // change, return to the detail of the asset being traded instead
        // (merged: a detail opened from another tab still returns there).
        onReturnToAsset={() => {
          if (assetId === entryAssetId) navigation.goBack();
          else navigation.popTo('AssetDetail', { assetId }, { merge: true });
        }}
        onSideChange={(next) => {
          sideRef.current = next;
        }}
        onSelectAsset={selectAsset}
      />
      <OrderAssetSheet
        visible={assetSheetOpen}
        onClose={() => setAssetSheetOpen(false)}
        onSelect={selectAsset}
      />
    </>
  );
}

export type OrderTab = 'order' | 'holdings' | 'pending';

const ORDER_TABS = [
  { key: 'order', label: '주문', testID: 'order-tab-order', target: 'order-tab-order' },
  { key: 'holdings', label: '보유', testID: 'order-tab-holdings', target: 'order-tab-holdings' },
  { key: 'pending', label: '대기', testID: 'order-tab-pending', target: 'order-tab-pending' },
] as const;

/**
 * The stock / crypto Spot order screen (2026-12-24): a fixed header (back, the
 * asset and its price), the 주문 · 보유 · 대기 tabs and, on 주문, the sticky
 * order footer. Stocks order in one full-width column; crypto Spot keeps its
 * live order book at the left (38:62), which the header's 호가 toggle hides
 * (the subscription ends with it). Switching tabs or folding the book keeps
 * every input, quote and request of the form: the form stays mounted, hidden.
 */
export function OrderTradingScreen({
  route,
  navigation,
  onOpenAssetSheet,
  onSideChange,
  onReturnToAsset,
  onSelectAsset,
}: OrderScreenProps & {
  onOpenAssetSheet?: () => void;
  onSideChange?: (side: OrderSide) => void;
  onReturnToAsset?: () => void;
  /** A holding row switches this order in place (same account, fresh inputs). */
  onSelectAsset?: (assetId: string) => void;
}) {
  const { assetId, accountId, side } = route.params;
  const rootNavigation = useRootNavigation();
  const isFocused = useIsFocused();
  const isAdmin = useAdminDiagnostics();
  const insets = useSafeAreaInsets();
  const inputScroll = useFocusedInputScroll();
  // The 보유 / 대기 lists scroll on their own (each tab keeps its place).
  const listScroll = useFocusedInputScroll();
  const [tab, setTab] = useState<OrderTab>('order');
  // A list tab mounts on its first visit and stays (hidden) afterwards.
  const [visited, setVisited] = useState<ReadonlySet<OrderTab>>(() => new Set(['order']));
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const chromeRef = useRef<View>(null);
  // Small phones and large fonts with the keyboard up: the price line and the
  // footer's figures step aside for the field being typed.
  const chrome = useCompactTradingChrome();
  const footerRef = useRef<View>(null);
  const { revealView } = inputScroll;
  const revealList = listScroll.revealView;
  useEffect(() => {
    // The guide's spotlight scrolls the open tab's list; the fixed header,
    // tabs and footer never move, so their targets are not scrolled to.
    registerQuestGuideReveal('order', (node) => revealOutside(node, [chromeRef, footerRef],
      (target) => (tabRef.current === 'order' ? revealView : revealList)(target, 'start')));
    return () => registerQuestGuideReveal('order', null);
  }, [revealView, revealList]);
  const selectTab = (next: OrderTab) => {
    setTab(next);
    setVisited((previous) => (previous.has(next) ? previous : new Set([...previous, next])));
  };
  const [showKrw, setShowKrw] = useState(false);
  // Crypto Spot's order book: shown by default, folded from the header.
  const [bookOpen, setBookOpen] = useState(true);
  const wsUrl = useMemo(() => buildWsUrl('/api/v1/ws'), []);
  const { accounts } = useTradingAccount();
  const account = accounts.find((item) => item.id === accountId) ?? null;
  const guide = useQuestGuide();
  const reviewOrderId = guide?.active?.quest === 'limitBuy' && guide.active.accountId === accountId && guide.active.assetId === assetId
    ? guide.active.orderId : undefined;
  const detailQuery = useQuery({
    queryKey: QUERY_KEYS.asset.detail(assetId),
    queryFn: () => getAssetDetail(assetId),
  });
  const { latestTicker, connectionState, showReconnectBanner, isStale, runtime: tickerRuntime } =
    useAssetTicker({
      assetId,
      wsUrl: wsUrl ?? '',
      enabled: isFocused && !!wsUrl,
    });
  const liveOrderBookEnabled = supportsLiveOrderBook(detailQuery.data?.asset);
  // Subscribed only while drawn: this screen in front, the 주문 tab, the book open.
  const bookShown = liveOrderBookEnabled && bookOpen && tab === 'order';
  const { latestOrderBook, statusMessage, runtime: orderBookRuntime } = useAssetOrderBook({
    assetId,
    wsUrl: wsUrl ?? '',
    enabled: bookShown && isFocused,
  });
  // US equities may have a provider's ESTIMATED best bid/ask (separate from
  // the order-book ladder). The server decides support; unsupported assets
  // answer UNSUPPORTED_ASSET and nothing is rendered.
  const estimatedQuoteEnabled =
    detailQuery.data?.asset.assetType === 'us_stock' &&
    detailQuery.data.asset.isActive;
  const {
    latestEstimate,
    supported: estimateSupported,
    statusMessage: estimateStatus,
    runtime: estimateRuntime,
  } = useAssetEstimatedQuote({
    assetId,
    wsUrl: wsUrl ?? '',
    // Drawn in the 주문 form only: off on 보유/대기, as the order book is.
    enabled: estimatedQuoteEnabled && isFocused && tab === 'order',
  });
  const goBack = () => {
    if (navigation.canGoBack?.() === false) navigation.navigate('Market');
    else navigation.goBack();
  };
  if (detailQuery.isLoading)
    return (
      <TradingStatusFrame onBack={goBack} title="주문">
        <FullPageLoading message="종목 정보를 불러오는 중입니다." />
      </TradingStatusFrame>
    );
  if (detailQuery.isError || !detailQuery.data)
    return (
      <TradingStatusFrame onBack={goBack} title="주문">
        <ErrorState
          title="종목 정보를 불러오지 못했습니다."
          message="잠시 후 다시 시도해주세요."
          onRetry={() => void detailQuery.refetch()}
          diagnosticError={detailQuery.error}
        />
      </TradingStatusFrame>
    );
  const ticker = latestTicker?.assetId === assetId ? latestTicker : null;
  const asset = applyTickerMarketState(detailQuery.data.asset, ticker);
  const displayPrice = selectDisplayPrice({
    latestTicker: ticker,
    assetType: asset.assetType,
    marketStatus: asset.marketStatus,
    restPrice: asset.price,
    assetPriceCurrency: asset.priceCurrency,
    assetDisplayPriceDecimals: asset.displayPriceDecimals,
  });
  const krwAvailable =
    displayPrice.priceKrwState === 'available' &&
    displayPrice.priceKrw !== null;
  const converted = showKrw && asset.priceCurrency !== 'KRW';
  // A closed US market's last confirmed close is labeled 종가 (no date), not 현재가;
  // a pre-market/after-hours price is labeled with its session.
  const lastCloseLabel =
    displayPrice.priceLocal === null
      ? null
      : (getLastSessionCloseLabel(displayPrice) ??
        getExtendedHoursPriceLabel(displayPrice, asset.extendedHoursSession));
  const priceText = converted
    ? krwAvailable
      ? `₩${formatKrw(displayPrice.priceKrw)}`
      : '환산 불가'
    : displayPrice.priceLocal !== null
      ? formatAssetPrice(
          displayPrice.priceLocal,
          displayPrice.priceCurrency,
          displayPrice.displayPriceDecimals,
        )
      : getUnavailablePriceText(asset);
  const changeRate = formatPercent(displayPrice.changeRate);
  const pair = getTradingPair(asset);
  const stock = asset.assetType === 'domestic_stock' || asset.assetType === 'us_stock';
  const name = stock ? getAssetNameDisplay(asset).primary : pair;
  const changeDirection = Number(displayPrice.changeRate) > 0 ? 'up' : Number(displayPrice.changeRate) < 0 ? 'down' : null;
  const changeText = changeRate === '-'
    ? '-'
    : `${Number(displayPrice.changeRate) > 0 ? '+' : ''}${changeRate}%`;
  const priceDiagnostic = displayPrice.priceLocal === null || (converted && !krwAvailable) ? (
    <AdminDiagnosticPanel
      diagnostic={
        displayPrice.basis === 'realtime' ||
        displayPrice.basis === 'snapshot'
          ? undefined
          : detailQuery.data.priceErrors?.find(
              (error) => error.assetId === assetId && error.diagnostic,
            )?.diagnostic
      }
      runtime={
        displayPrice.basis === 'realtime' ||
        displayPrice.basis === 'snapshot'
          ? {
              assetId,
              ...tickerRuntime,
              connectionState,
              tickerPriceAvailable: ticker?.priceLocal != null,
              tickerReason: safeRuntimeCode(ticker?.reason) ?? 'not_observed',
              priceKrwState: displayPrice.priceKrwState,
              priceKrwReason: safeRuntimeCode(displayPrice.priceKrwReason) ?? 'not_observed',
              priceCapturedAt: displayPrice.priceCapturedAt,
            }
          : null
      }
    />
  ) : null;
  // The book's middle row: the same price as the header, never the book's own.
  const currentPrice = (
    <View style={styles.currentPrice} testID="asset-current-price">
      <Text style={styles.currentLabel}>
        {lastCloseLabel ?? '현재가'} {converted ? 'KRW' : asset.priceCurrency}
      </Text>
      <Text style={styles.currentValue} selectable>
        {priceText}
      </Text>
    </View>
  );
  const orderPanel = account ? (
    <OrderPanel
      key={`${assetId}:${accountId}:${side}`}
      assetId={assetId}
      accountId={accountId}
      initialSide={side}
      enabled={isFocused}
      guideTab={tab}
      showAssetPriceDiagnostic={false}
      onInputFocus={inputScroll.onInputFocus}
      onInputBlur={inputScroll.onInputBlur}
      onSideChange={onSideChange}
      onReturnToAsset={onReturnToAsset ?? goBack}
    />
  ) : (
    <InlineEmptyState
      title="계정이 없습니다."
      message="계정을 개설하면 주문할 수 있습니다."
    />
  );
  const tools = (
    <>
      {asset.priceCurrency !== 'KRW' ? (
        <HeaderTool
          testID="asset-krw-toggle"
          accessibilityLabel="현재가 KRW 환산 표시"
          selected={showKrw}
          disabled={!krwAvailable && !showKrw}
          onPress={() => setShowKrw((value) => !value)}
        >
          <Text style={[styles.toolText, showKrw && styles.toolTextActive]}>KRW</Text>
        </HeaderTool>
      ) : null}
      <HeaderTool testID="asset-open-chart" accessibilityLabel="전체화면 차트 열기"
        onPress={() => rootNavigation.navigate('AssetChart', { assetId })}>
        <ChartToolIcon />
      </HeaderTool>
      {liveOrderBookEnabled ? (
        <HeaderTool testID="asset-order-book-toggle" accessibilityLabel={bookOpen ? '호가 접기' : '호가 펼치기'}
          expanded={bookOpen} disabled={tab !== 'order'} onPress={() => setBookOpen((open) => !open)}>
          <OrderBookToolIcon open={bookOpen} />
        </HeaderTool>
      ) : null}
    </>
  );
  const listPadding = { paddingBottom: insets.bottom + 32 };
  return (
    <OrderAsideProvider>
    <SafeAreaView edges={['left', 'right']} style={styles.container}>
      <View ref={chromeRef} collapsable={false} onLayout={chrome.onTopLayout}>
        <TradingHeader
          compact={chrome.compact}
          onBack={goBack}
          name={name}
          nameTestID="asset-change-pair"
          nameAccessibilityLabel={`종목 변경, ${name}`}
          nameAccessibilityHint="종목 검색 창을 엽니다"
          onNamePress={onOpenAssetSheet}
          caption={
            <View style={styles.caption} testID="asset-pair-header">
              <Text style={styles.captionText}>{stock ? asset.symbol : getAssetNameDisplay(asset).primary}</Text>
              {stock ? (
                <Text testID="asset-market-status" style={styles.marketBadge}>
                  {getStockMarketStatus(asset.marketStatus, asset.extendedHoursSession)}
                </Text>
              ) : null}
            </View>
          }
          price={priceText}
          priceTestID="order-price"
          priceLabel={`${lastCloseLabel ?? '현재가'} · ${converted ? 'KRW' : asset.priceCurrency}`}
          change={{
            // Stocks keep the ▲/▼ before the signed rate (stock card A-2);
            // crypto keeps the plain signed rate, as beside its order book.
            text: changeText === '-' || !stock ? changeText
              : `${changeDirection === 'up' ? '▲ ' : changeDirection === 'down' ? '▼ ' : ''}${changeText}`,
            direction: changeDirection,
            testID: 'order-change-rate',
            accessibilityLabel: changeText === '-' ? '전일대비 정보 없음'
              : `전일대비 ${changeDirection === 'up' ? '상승 ' : changeDirection === 'down' ? '하락 ' : ''}${changeText}`,
          }}
          tools={tools}
        >
          {isTrialPriceSource(displayPrice.priceSource) ? (
            <Text testID="asset-trial-price-notice" style={styles.trialNotice}>
              {TRIAL_ORDER_NOTICE}
            </Text>
          ) : null}
          {priceDiagnostic}
          {isAdmin && showReconnectBanner ? (
            <Text testID={TEST_IDS.assetDetail.reconnectBanner} style={styles.bannerText}>
              실시간 연결 복구 중 · 마지막 시세
            </Text>
          ) : null}
          {isAdmin && showReconnectBanner ? <AdminDiagnosticPanel runtime={tickerRuntime} /> : null}
          {isAdmin && isStale ? (
            <Text style={styles.bannerText}>
              실시간 시세 최신성이 낮습니다. 서버 견적에서 최종 확인됩니다.
            </Text>
          ) : null}
          {isAdmin && isStale ? <AdminDiagnosticPanel runtime={tickerRuntime} /> : null}
        </TradingHeader>
        <TradingTabs testID="order-tabs" value={tab} onChange={selectTab}
          tabs={ORDER_TABS.map((item) => ({ ...item, targetRef: isFocused ? questGuideTarget(item.target) : undefined }))} />
      </View>
      {/* Android draws edge to edge, so the keyboard no longer resizes the
          window (adjustResize): pad for it on both platforms. The header is
          inside this screen (no stack header), so no offset. */}
      <KeyboardAvoidingView style={styles.container} keyboardVerticalOffset={0} behavior="padding">
        <View ref={questGuideTarget('order-viewport')} collapsable={false} style={styles.body}>
          <View style={[styles.pane, tab !== 'order' && styles.hidden]} testID="order-tab-order-body">
            <ScrollView
              ref={inputScroll.scrollRef}
              style={styles.scroll}
              onLayout={inputScroll.revealFocusedInput}
              onContentSizeChange={inputScroll.revealFocusedInput}
              onScroll={inputScroll.onScroll}
              scrollEventThrottle={16}
              testID={TEST_IDS.order.screen}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="none"
              contentContainerStyle={styles.content}
            >
              {reviewOrderId && account ? (
                <QuestLimitReview key={`${accountId}:${reviewOrderId}`} accountId={accountId} orderId={reviewOrderId}
                  focused={isFocused && tab === 'order'} />
              ) : null}
              {estimateSupported ? (
                <AssetEstimatedQuoteCard
                  estimate={latestEstimate?.assetId === assetId ? latestEstimate : null}
                  statusMessage={estimateStatus}
                />
              ) : null}
              {isAdmin && estimateSupported && estimateStatus ? (
                <AdminDiagnosticPanel runtime={estimateRuntime} />
              ) : null}
              {/* Crypto: the book left (38%), the form right (62%); folded, the
                  form takes the whole width at once. Stocks: one column. */}
              <View style={styles.tradingRow} testID="asset-trading-columns">
                {bookShown ? (
                  <View style={styles.bookColumn} testID="asset-price-column">
                    <OrderBookColumn assetId={assetId} book={latestOrderBook} statusMessage={statusMessage} currentPrice={currentPrice} />
                    {isAdmin && statusMessage ? (
                      <AdminDiagnosticPanel runtime={orderBookRuntime} />
                    ) : null}
                  </View>
                ) : null}
                <View style={[styles.orderColumn, bookShown && styles.orderBesideBook]} testID="asset-order-column">
                  {orderPanel}
                </View>
              </View>
              <FooterInsetSpacer />
            </ScrollView>
          </View>
          {visited.has('holdings') ? (
            <View style={[styles.pane, tab !== 'holdings' && styles.hidden]} testID="order-tab-holdings-body">
              <ScrollView ref={tab === 'holdings' ? listScroll.scrollRef : undefined} style={styles.scroll} onScroll={listScroll.onScroll}
                scrollEventThrottle={16} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.list, listPadding]}>
                <AccountHoldings
                  isFocused={isFocused && tab === 'holdings'}
                  key={accountId}
                  accountId={accountId}
                  account={account}
                  assetId={assetId}
                  onSelectAsset={onSelectAsset}
                />
              </ScrollView>
            </View>
          ) : null}
          {visited.has('pending') ? (
            <View style={[styles.pane, tab !== 'pending' && styles.hidden]} testID="order-tab-pending-body">
              <ScrollView ref={tab === 'pending' ? listScroll.scrollRef : undefined} style={styles.scroll} onScroll={listScroll.onScroll}
                scrollEventThrottle={16} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.list, listPadding]}>
                {account ? (
                  <PendingOrders key={accountId} accountId={accountId} scope="spot" isFocused={isFocused && tab === 'pending'}
                    seasonUi={account.mode === 'season'} />
                ) : (
                  <InlineEmptyState title="계정이 없습니다." message="계정을 개설하면 대기 주문을 볼 수 있습니다." />
                )}
              </ScrollView>
            </View>
          ) : null}
        </View>
        {tab === 'order' ? <OrderFooter footerRef={footerRef} compact={chrome.compact} onLayout={chrome.onFooterLayout} /> : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
    </OrderAsideProvider>
  );
}

/**
 * The crypto book with its price fill: a tapped row goes to the form's current
 * price field, only while the book shown is this asset's and live (a stale,
 * reconnecting or failed stream offers no rows to tap).
 */
function OrderBookColumn({ assetId, book, statusMessage, currentPrice }: {
  assetId: string;
  book: AssetOrderBook | null;
  statusMessage: string | null;
  currentPrice: React.ReactNode;
}) {
  const target = useOrderPriceFill();
  const own = book?.assetId === assetId ? book : null;
  const fillable = !!target && !!own && statusMessage === null;
  return (
    <AssetOrderLadder
      book={own}
      statusMessage={statusMessage}
      currentPrice={currentPrice}
      onSelectPrice={fillable ? target.fill : undefined}
      selectLabel={target?.label}
    />
  );
}

/** The sticky footer: drawn when the form fills it (not while it loads or fails). */
function OrderFooter({ footerRef, compact, onLayout }: {
  footerRef: React.RefObject<View | null>;
  compact: boolean;
  onLayout: (event: LayoutChangeEvent) => void;
}) {
  const filled = useOrderAsideFilled('footer');
  return filled ? (
    <TradingFooter footerRef={footerRef} testID="order-footer" compact={compact} onLayout={onLayout}>
      <OrderAsideSlot name="footer" />
    </TradingFooter>
  ) : null;
}

// Plain objects: the order harnesses load this with minimal native mocks.
const styles = {
  container: { flex: 1, backgroundColor: semantic.surface },
  body: { flex: 1 },
  pane: { flex: 1 },
  hidden: { display: 'none' },
  scroll: { flex: 1 },
  content: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 24, gap: 12 },
  list: { paddingHorizontal: 16, paddingTop: 12, gap: 12 },
  caption: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 6, rowGap: 2, minWidth: 0 },
  captionText: { flexShrink: 1, fontSize: 12, lineHeight: 17, color: semantic.muted },
  marketBadge: {
    fontSize: 11,
    lineHeight: 15,
    color: semantic.secondary,
    paddingHorizontal: 6,
    paddingVertical: 1,
    backgroundColor: semantic.raised,
    borderRadius: 4,
    overflow: 'hidden',
  },
  toolText: { fontSize: 11, fontWeight: '700', color: semantic.secondary },
  toolTextActive: { color: semantic.text },
  tradingRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, minWidth: 0 },
  bookColumn: { flex: 38, minWidth: 0, overflow: 'hidden' },
  orderColumn: { flex: 1, minWidth: 0 },
  orderBesideBook: { flex: 62 },
  currentPrice: { paddingVertical: 12, gap: 2, minWidth: 0 },
  currentLabel: { fontSize: 11, color: semantic.muted },
  currentValue: { fontSize: 16, fontWeight: '700', fontVariant: ['tabular-nums'] as 'tabular-nums'[], color: semantic.text },
  bannerText: { fontSize: 12, color: semantic.warning },
  trialNotice: { fontSize: 11, color: semantic.warning },
} as const;
