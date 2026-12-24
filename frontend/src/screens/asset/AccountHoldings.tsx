import { useTradingGuideFacts } from '../../features/quest/useTradingGuideFacts';
import QuestTarget from '../../features/quest/QuestTarget';
import { questGuideTarget } from '../../features/quest/questGuideBridge';
import { semantic } from '../../theme/tokens';
import { financial } from '../../theme/financialColors';
import React, { useState } from 'react';
import { Text, View, useWindowDimensions, type View as ViewType } from '../../theme/native';
import { useQuery } from '@tanstack/react-query';
import {
  getTradingAccountPositions,
  type TradingAccountDto,
} from '../../features/tradingAccount/api';
import { getAccountHoldings } from '../../features/tradingAccount/holdings';
import { orderHoldingsByPurchase } from '../../features/tradingAccount/holdingsOrder';
import { usdKrwRefetchDelay } from '../../features/tradingAccount/homePortfolio';
import { getIntegrityErrorMessage } from '../../features/tradingAccount/integrityErrors';
import PositionAssetRow from '../../components/tradingAccount/PositionAssetRow';
import type { PositionItemDto } from '../../features/position/api';
import { getPositionAssetDisplay } from '../../features/position/assetDisplay';
import { getCurrentFxRate } from '../../features/wallet/api';
import { QUERY_KEYS } from '../../constants/queryKeys';
import ActionPressable from '../../components/common/ActionPressable';
import InlineEmptyState from '../../components/states/InlineEmptyState';
import SectionSkeleton from '../../components/states/SectionSkeleton';
import AdminDiagnosticPanel from '../../components/states/AdminDiagnosticPanel';
import TpSlButton from '../../features/conditional/tpsl/TpSlButton';
import TpSlSheet, { type TpSlTarget } from '../../features/conditional/tpsl/TpSlSheet';
import { getConditionalSellOrders } from '../../features/conditional/conditionalSellApi';
import { getOpenConditionalSellOrders } from '../../features/conditional/conditionalSellLists';
import { TP_SL_TITLE, tpSlCountSummary } from '../../features/conditional/tpSlModel';
import { formatMoneyDecimal, formatQuantityDecimal } from '../../utils/format';
import { useOrderTones } from '../order/orderTones';
import { FIT_SLACK, fitFontSize } from '../order/stockOrderSummary';

const USD_KRW = { baseCurrency: 'USD', quoteCurrency: 'KRW', refresh: false } as const;

type Props = {
  accountId: string | null;
  account: TradingAccountDto | null;
  assetId: string;
  isFocused: boolean;
  /** A holding of another asset switches the order to it (same account, 주문 tab). */
  onSelectAsset?: (assetId: string) => void;
};

/**
 * The order screen's 보유 tab (2026-12-24): this asset's holding pinned at the
 * top — its quantity, average cost, value and PnL with 익절/손절 설정 — then
 * the account's other holdings as open rows by purchase amount
 * (averageCost × quantity, holdingsOrder). Without a usable USD/KRW rate the
 * KRW and USD holdings are listed apart instead of compared.
 */
export default function AccountHoldings({
  accountId,
  assetId,
  isFocused,
  onSelectAsset,
}: Props) {
  const tones = useOrderTones();
  const query = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.holdings(accountId ?? ''),
    queryFn: () =>
      getAccountHoldings(accountId ?? '', getTradingAccountPositions),
    enabled: !!accountId && isFocused,
    refetchInterval: isFocused ? 4000 : false,
  });
  // No previous-account placeholder; the envelope check also protects display
  // if a caller ever seeds the wrong account into this cache entry.
  const data =
    query.data?.tradingAccountId === accountId ? query.data : undefined;
  const integrityMessage = query.isError
    ? getIntegrityErrorMessage(query.error)
    : null;
  const positions = data?.positions ?? [];
  const ownPosition = positions.find((position) => position.assetId === assetId) ?? null;
  const others = positions.filter((position) => position.assetId !== assetId);
  // A rate is read only when the other holdings mix KRW and USD.
  const mixedCurrencies = new Set(others.map((position) => position.currencyCode)).size > 1;
  const fxQuery = useQuery({
    queryKey: QUERY_KEYS.wallet.fxRate(USD_KRW),
    queryFn: () => getCurrentFxRate(USD_KRW.baseCurrency, USD_KRW.quoteCurrency, USD_KRW.refresh),
    enabled: isFocused && mixedCurrencies,
    refetchInterval: (fx) => (isFocused && mixedCurrencies ? usdKrwRefetchDelay(fx.state.data?.validUntil, Date.now()) : false),
  });
  const order = orderHoldingsByPurchase(others, fxQuery.isError ? null : fxQuery.data, Date.now());
  useTradingGuideFacts({ screen: 'holdings', accountId: accountId ?? '', assetId, holdingsVisible: isFocused && !query.isError && !!ownPosition && ownPosition.valuation.state !== 'unavailable' }, isFocused);
  // Live independent 익절/손절 per holding (the count beside each button).
  const tpSlQuery = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.conditionalSell.open(accountId ?? '', 'protection'),
    queryFn: ({ signal }) => getOpenConditionalSellOrders(accountId ?? '', 'protection', getConditionalSellOrders, signal),
    enabled: !!accountId && isFocused && positions.some(isTpSlCandidate),
    // US-only holdings: one read learns the server's markets; keep polling
    // only while some holding can carry 익절/손절.
    refetchInterval: (tpSl) => isFocused && (!tpSl.state.data
      || positions.some((position) => isTpSlMarket(position, tpSl.state.data?.capabilities.markets ?? null)))
      ? 4000 : false,
  });
  const tpSlRows = !tpSlQuery.isError && tpSlQuery.data?.tradingAccountId === accountId ? tpSlQuery.data.conditionalOrders : null;
  const tpSlMarkets = !tpSlQuery.isError && tpSlQuery.data?.tradingAccountId === accountId ? tpSlQuery.data.capabilities.markets : null;
  const [tpSlTarget, setTpSlTarget] = useState<TpSlTarget | null>(null);
  const tpSlSummary = (target: string) => tpSlRows
    ? tpSlCountSummary(tpSlRows.filter(row => row.assetId === target && (row.state === 'watching' || row.state === 'triggered')))
    : null;
  const openTpSl = (position: PositionItemDto) => accountId && isTpSlMarket(position, tpSlMarkets)
    ? () => setTpSlTarget({ type: 'spot_holding', accountId, assetId: position.assetId })
    : undefined;
  const ownTpSl = ownPosition ? openTpSl(ownPosition) : undefined;
  const row = (position: PositionItemDto, last: boolean) => (
    <HoldingRow key={`${accountId}:${position.assetId}`} position={position} last={last}
      tpSlSummary={tpSlSummary(position.assetId)} onTpSl={openTpSl(position)}
      onSelect={onSelectAsset ? () => onSelectAsset(position.assetId) : undefined} />
  );

  return (
    <View style={styles.section} testID="account-holdings">
      {!accountId ? (
        <InlineEmptyState
          title="계정이 없습니다."
          message="계정을 개설하면 보유 현황을 볼 수 있습니다."
        />
      ) : query.isError ? (
        <>
          <InlineEmptyState
            title={
              integrityMessage
                ? '보유 내역을 안전하게 표시할 수 없습니다.'
                : '보유 종목을 불러오지 못했습니다.'
            }
            message={integrityMessage ?? '잠시 후 다시 시도해주세요.'}
          />
          <ActionPressable
            testID="holdings-retry"
            accessibilityRole="button"
            style={[styles.retry, { backgroundColor: tones.chip }]}
            onPress={() => void query.refetch()}
          >
            <Text style={styles.retryText}>보유 종목 다시 시도</Text>
          </ActionPressable>
          <AdminDiagnosticPanel error={query.error} />
        </>
      ) : !data ? (
        <SectionSkeleton lines={4} />
      ) : (
        <>
          <CurrentHolding position={ownPosition} figuresRef={isFocused ? questGuideTarget('asset-holdings') : undefined}
            tpSl={ownTpSl ? (
              <TpSlButton testID={`holding-${assetId}-tp-sl`} label={TP_SL_TITLE} summary={tpSlSummary(assetId)} onPress={ownTpSl} />
            ) : null}
            guideTarget={isFocused} />
          <View style={[styles.othersHeader, { borderTopColor: tones.divider }]}>
            <Text style={styles.title} testID="holdings-count">{`다른 보유 종목 ${others.length}`}</Text>
            {others.length > 1 ? <Text style={styles.caption}>매입금액 순</Text> : null}
          </View>
          {others.length === 0 ? (
            <Text testID="holdings-empty" style={styles.empty}>다른 보유 종목이 없어요.</Text>
          ) : order.kind === 'compared' ? (
            <View testID="holdings-list">{order.positions.map((position, index) => row(position, index === order.positions.length - 1))}</View>
          ) : order.kind === 'byCurrency' ? (
            <>
              {/* No usable USD/KRW rate: KRW and USD are not compared. */}
              <Text testID="holdings-fx-note" style={styles.caption}>환율을 확인할 수 없어 원화와 달러 보유를 나눠 보여 드려요.</Text>
              {order.groups.map((group) => (
                <View key={group.currency} testID={`holdings-group-${group.currency}`}>
                  <Text style={styles.groupTitle}>{group.currency === 'KRW' ? '원화' : group.currency === 'USD' ? '달러' : group.currency}</Text>
                  {group.positions.map((position, index) => row(position, index === group.positions.length - 1))}
                </View>
              ))}
            </>
          ) : null}
        </>
      )}
      <TpSlSheet target={isFocused && tpSlTarget?.accountId === accountId ? tpSlTarget : null} onClose={() => setTpSlTarget(null)} />
    </View>
  );
}

/** Holdings whose market may offer independent 익절/손절 (the list read). */
function isTpSlCandidate(position: Pick<PositionItemDto, 'assetType'>) {
  return position.assetType === 'domestic_stock' || position.assetType === 'crypto' || position.assetType === 'us_stock';
}

/**
 * Independent 익절/손절: KRX stocks and crypto Spot; US stocks only while
 * the server lists US (Tiingo prices, 2026-10-17), never on a guess.
 */
function isTpSlMarket(position: Pick<PositionItemDto, 'assetType'>, markets: readonly string[] | null) {
  if (position.assetType === 'domestic_stock' || position.assetType === 'crypto') return true;
  return position.assetType === 'us_stock' && !!markets?.includes('US');
}

function quantityUnit(position: PositionItemDto) {
  if (position.assetType !== 'crypto') return '주';
  return position.market === 'BINANCE' ? position.symbol.replace(/USDT$/u, '') : position.symbol;
}

/**
 * 현재 종목: this order's asset as the account holds it now, or that it is
 * not held. The figures are the beginner guide's 'asset-holdings' target.
 */
function CurrentHolding({ position, figuresRef, tpSl, guideTarget }: {
  position: PositionItemDto | null;
  figuresRef?: React.Ref<ViewType>;
  tpSl: React.ReactNode;
  guideTarget: boolean;
}) {
  const tones = useOrderTones();
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const display = position ? getPositionAssetDisplay(position) : null;
  const unit = position ? quantityUnit(position) : '';
  // 평가금액 shrinks to the row (long KRW figures at large fonts), never cut.
  const valueSize = display ? fitFontSize(display.value, Math.floor(width * FIT_SLACK), fontScale, 13, 18) : 18;
  return (
    <View style={styles.current} testID="order-holding-summary">
      <Text style={styles.caption}>현재 종목</Text>
      {!position || !display ? (
        <Text testID="order-holding-empty" style={styles.empty}>이 종목을 보유하고 있지 않아요.</Text>
      ) : (
        <>
          <View ref={figuresRef} collapsable={false} style={styles.figures} testID="order-holding-figures">
            <View style={styles.headline} onLayout={(event) => {
              const next = Math.floor(event.nativeEvent.layout.width);
              setWidth((previous) => (previous === next ? previous : next));
            }}>
              <View style={styles.identity}>
                <Text testID="order-holding-name" style={styles.name}>{display.name}</Text>
                {display.englishName ? <Text style={styles.caption}>{display.englishName}</Text> : null}
              </View>
              <View style={styles.valueBox}>
                <Text style={styles.caption}>평가금액</Text>
                <Text testID="order-holding-value" style={[styles.value, { fontSize: valueSize, lineHeight: Math.ceil(valueSize * 1.34) }]}>{display.value}</Text>
                {display.krwValue ? <Text testID="order-holding-krw-value" style={styles.caption}>{display.krwValue}</Text> : null}
              </View>
            </View>
            <View style={[styles.metrics, { borderTopColor: tones.divider }]}>
              <Metric testID="order-holding-quantity" label="보유 수량"
                lines={[`${formatQuantityDecimal(position.quantity)}${unit === '주' ? '주' : ` ${unit}`}`]} />
              <Metric testID="order-holding-average" label="평균단가" lines={[formatMoneyDecimal(position.averageCost, position.currencyCode)]} />
              <Metric testID="order-holding-pnl" label="평가손익" lines={[display.pnl, display.returnRate]}
                lineTestIDs={['order-holding-pnl-value', 'order-holding-return']} tone={display.direction} />
            </View>
            {display.notice ? <Text testID="order-holding-notice" style={styles.notice}>{display.notice}</Text> : null}
          </View>
          {tpSl && guideTarget ? <QuestTarget id="asset-protection">{tpSl}</QuestTarget> : tpSl}
        </>
      )}
    </View>
  );
}

/** A label over its figure(s); a figure too long for the column shrinks, never breaks between digits. */
function Metric({ testID, label, lines, lineTestIDs, tone = 'neutral' }: {
  testID: string;
  label: string;
  lines: string[];
  lineTestIDs?: string[];
  tone?: 'rise' | 'fall' | 'neutral';
}) {
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const fontSize = Math.min(...lines.map((line) => fitFontSize(line, width, fontScale, 11, 14)));
  return (
    <View testID={testID} style={[styles.metric, { minWidth: 88 * fontScale }]} onLayout={(event) => {
      const next = Math.floor(event.nativeEvent.layout.width);
      setWidth((previous) => (previous === next ? previous : next));
    }}>
      <Text style={styles.caption}>{label}</Text>
      {lines.map((line, index) => (
        <Text key={index} testID={lineTestIDs?.[index] ?? (index === 0 ? `${testID}-value` : undefined)}
          style={[styles.metricValue, { fontSize }, index > 0 && styles.metricSub, TONE[tone]]}>{line}</Text>
      ))}
    </View>
  );
}

/**
 * One other holding: an open row that switches the order to it, and its
 * 익절/손절 설정 under it.
 */
function HoldingRow({ position, last, tpSlSummary, onTpSl, onSelect }: {
  position: PositionItemDto;
  last: boolean;
  tpSlSummary: string | null;
  onTpSl?: () => void;
  onSelect?: () => void;
}) {
  const tones = useOrderTones();
  return (
    <View style={[styles.row, !last && { borderBottomWidth: 1, borderBottomColor: tones.divider }]} testID={`holding-${position.assetId}`}>
      <PositionAssetRow enclosed position={position} testID={`spot-card-${position.assetId}`} onPress={onSelect}
        accessibilityHint={onSelect ? '이 종목의 주문 화면으로 전환합니다' : undefined} />
      {onTpSl ? <TpSlButton testID={`holding-${position.assetId}-tp-sl`} label={TP_SL_TITLE} summary={tpSlSummary} onPress={onTpSl} /> : null}
    </View>
  );
}

const TONE = {
  rise: { color: financial.rise },
  fall: { color: financial.fall },
  neutral: { color: semantic.text },
} as const;

// RN types want a mutable array; the style object below is `as const`.
const TABULAR_NUMS: Array<'tabular-nums'> = ['tabular-nums'];

// Plain objects: loaded by harnesses with minimal native mocks.
const styles = {
  section: { gap: 12, minWidth: 0 },
  current: { gap: 10, minWidth: 0 },
  figures: { gap: 12, minWidth: 0 },
  headline: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', columnGap: 12, rowGap: 6, minWidth: 0 },
  identity: { flexGrow: 1, flexShrink: 1, flexBasis: 140, minWidth: 0, gap: 2 },
  name: { fontSize: 18, lineHeight: 24, fontWeight: '700', color: semantic.text },
  valueBox: { flexShrink: 1, minWidth: 0, marginLeft: 'auto', alignItems: 'flex-end', gap: 2 },
  value: { fontSize: 18, lineHeight: 24, fontWeight: '700', color: semantic.text, fontVariant: TABULAR_NUMS, textAlign: 'right', maxWidth: '100%' },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 10, paddingTop: 12, borderTopWidth: 1, minWidth: 0 },
  metric: { flexGrow: 1, flexShrink: 1, flexBasis: 0, gap: 2 },
  metricValue: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: semantic.text, fontVariant: TABULAR_NUMS },
  metricSub: { fontWeight: '500' },
  othersHeader: {
    flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between',
    columnGap: 8, rowGap: 2, paddingTop: 16, marginTop: 8, borderTopWidth: 1,
  },
  title: { fontSize: 16, lineHeight: 22, fontWeight: '700', color: semantic.text },
  groupTitle: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: semantic.secondary, paddingTop: 8 },
  caption: { fontSize: 12, lineHeight: 17, color: semantic.muted },
  empty: { fontSize: 13, lineHeight: 19, color: semantic.secondary, paddingVertical: 8 },
  notice: { fontSize: 12, lineHeight: 17, color: semantic.warning },
  row: { paddingVertical: 10, gap: 8, minWidth: 0 },
  retry: { alignSelf: 'flex-start', minHeight: 40, paddingHorizontal: 12, justifyContent: 'center', borderRadius: 8 },
  retryText: { fontSize: 13, fontWeight: '600', color: semantic.text },
} as const;
