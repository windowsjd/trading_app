import React, { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ScrollView, Text, View } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import { financial } from '../../theme/financialColors';
import CTAButton from '../../components/common/CTAButton';
import InlineBottomSheet from '../../components/common/InlineBottomSheet';
import { SheetPortal } from '../../components/common/ScreenSheetHost';
import ErrorNotice from '../../components/states/ErrorNotice';
import WhaleLoader from '../../components/states/WhaleLoader';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { formatSharePrice } from '../../features/share/tradeShareDisplay';
import { getTradeResult, type CompletedTrade } from '../../features/tradingAccount/api';
import { formatFixedMoneyDecimal, formatFixedSignedPercent, formatKstMonthDayTime, formatQuantityDecimal, getFinancialDirection } from '../../utils/format';
import TradeShareSheet from '../history/TradeShareSheet';

/** A close the member made on this screen, once its fill is confirmed. */
export type FuturesClosed = {
  accountId: string; executionId: string; whole: boolean;
  symbol: string; direction: 'long' | 'short'; leverage: number;
};
type FuturesTrade = Extract<CompletedTrade, { kind: 'futures' }>;

/**
 * 16 선물 종료 완료: what the member's own 포지션 종료 made, read back from the
 * server for that very fill (backend docs/completed-trades-share-contract.md)
 * and never computed here: the whole position's result when it closed all of
 * it, that part's when some is left. Opens on a confirmed fill only — never
 * for a liquidation, a 손절가/익절가 or a conditional order. 공유하기 is the
 * same 수익 공유 as everywhere, in this sheet's place.
 */
export default function FuturesCloseResultSheet({ closed, onClose, onHistory }: {
  /** Open while set. */
  closed: FuturesClosed | null;
  onClose: () => void;
  /** 거래 내역 of the account this was closed in. */
  onHistory: (accountId: string) => void;
}) {
  // The last result stays drawn through the closing motion.
  const last = useRef(closed);
  if (closed) last.current = closed;
  const shown = last.current;
  const tradeKey = `execution:${shown?.executionId ?? ''}`;
  const result = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.tradeResult(shown?.accountId ?? '', tradeKey),
    queryFn: ({ signal }) => getTradeResult(shown?.accountId ?? '', tradeKey, signal),
    enabled: !!closed,
    retry: false,
    // A fill's result never changes; only a failed read is asked again.
    staleTime: Infinity,
  });
  const trade = result.data?.kind === 'futures' ? result.data : null;
  const [sharing, setSharing] = useState<string | null>(null);
  const share = closed && sharing === closed.executionId ? trade : null;
  return (
    <>
      <SheetPortal>
        <InlineBottomSheet testID="futures-closed" visible={!!closed && !share} onClose={onClose}>
          {shown ? (
            <>
              <ScrollView testID="futures-closed-scroll" style={styles.scroll} contentContainerStyle={styles.content}>
                <View style={styles.circle} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"><Text style={styles.check}>✓</Text></View>
                <Text testID="futures-closed-title" accessibilityRole="header" style={styles.title}>{shown.whole ? '포지션을 종료했어요' : '포지션 일부를 종료했어요'}</Text>
                <Text testID="futures-closed-position" style={styles.position}>{shown.symbol} 무기한 · {shown.direction === 'long' ? '롱' : '숏'} {shown.leverage}x</Text>
                {trade ? <Result trade={trade} /> : result.isError ? (
                  <View style={styles.state}>
                    <ErrorNotice testID="futures-closed-error" error={result.error} message="종료는 완료됐어요. 결과를 불러오지 못했으니 다시 시도해 주세요." style={styles.note} />
                    <CTAButton testID="futures-closed-retry" label="다시 불러오기" variant="secondary" state={result.isFetching ? 'loading' : 'enabled'} onPress={() => void result.refetch()} />
                  </View>
                ) : result.isPending ? (
                  <View style={styles.state} testID="futures-closed-loading"><WhaleLoader size={32} accessibilityLabel="종료 결과를 불러오는 중" /></View>
                ) : (
                  <Text testID="futures-closed-unknown" style={[styles.note, styles.state]}>종료는 완료됐어요. 손익은 거래 내역에서 확인해 주세요.</Text>
                )}
              </ScrollView>
              <View style={styles.actions}>
                <CTAButton testID="futures-closed-share" label="공유하기" state={trade ? 'enabled' : 'disabled'} style={styles.button} onPress={() => setSharing(shown.executionId)} />
                <View style={styles.pair}>
                  <CTAButton testID="futures-closed-history" label="거래 내역" variant="secondary" style={styles.half}
                    onPress={() => { onClose(); onHistory(shown.accountId); }} />
                  <CTAButton testID="futures-closed-done" label="확인" variant="secondary" style={styles.half} onPress={onClose} />
                </View>
              </View>
            </>
          ) : null}
        </InlineBottomSheet>
      </SheetPortal>
      {shown ? (
        <TradeShareSheet accountId={shown.accountId} trade={share} onClose={() => setSharing(null)} onSent={() => { setSharing(null); onClose(); }} />
      ) : null}
    </>
  );
}

function Result({ trade }: { trade: FuturesTrade }) {
  const direction = getFinancialDirection(trade.realizedPnl);
  const color = direction === 'neutral' ? semantic.text : financial[direction];
  const price = (value: string | null) => {
    const text = formatSharePrice(value, 'USD', trade.displayPriceDecimals);
    return text ? `$${text}` : null;
  };
  const rows: Array<[string, string | null]> = [
    ['종료 수량', trade.closedQuantity ? `${formatQuantityDecimal(trade.closedQuantity)} ${trade.symbol.replace(/USDT$/u, '')}` : null],
    ['진입가', price(trade.averageEntryPrice)],
    ['평균 청산가', price(trade.averageExitPrice)],
    ['수수료 합계', trade.feeAmount ? formatFixedMoneyDecimal(trade.feeAmount, 'USD') : null],
    ['종료 시각', formatKstMonthDayTime(trade.completedAt)],
  ];
  return (
    <>
      <Text testID="futures-closed-pnl" selectable maxFontSizeMultiplier={1.4} style={[styles.amount, { color }]}>{formatFixedMoneyDecimal(trade.realizedPnl, 'USD', true)}</Text>
      {trade.returnRate === null ? null : (
        <Text testID="futures-closed-rate" selectable style={[styles.rate, { color }]}>{formatFixedSignedPercent(trade.returnRate)}</Text>
      )}
      {!trade.partial && (trade.closeCount ?? 1) > 1 ? (
        <Text testID="futures-closed-count" style={styles.note}>{trade.closeCount}번에 나눠 종료한 결과를 모두 더했어요.</Text>
      ) : null}
      <View testID="futures-closed-rows" style={styles.box}>
        {rows.map(([label, value]) => (value === null ? null : (
          <View key={label} style={styles.row}>
            <Text style={styles.label}>{label}</Text>
            <Text selectable style={styles.value}>{value}</Text>
          </View>
        )))}
      </View>
    </>
  );
}

// Plain objects: loaded by harnesses with minimal native mocks. Long figures wrap at large text sizes.
const styles = {
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { alignItems: 'center', paddingHorizontal: 4, paddingTop: 12, paddingBottom: 12 },
  circle: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: semantic.successSurface },
  check: { fontSize: 24, lineHeight: 30, fontWeight: '700', color: semantic.success },
  title: { alignSelf: 'stretch', marginTop: 14, fontSize: 20, lineHeight: 30, fontWeight: '700', textAlign: 'center' },
  position: { alignSelf: 'stretch', fontSize: 14, lineHeight: 20, textAlign: 'center', color: semantic.secondary },
  amount: { alignSelf: 'stretch', marginTop: 14, fontSize: 36, lineHeight: 46, fontWeight: '800', textAlign: 'center', fontVariant: ['tabular-nums'] as 'tabular-nums'[] },
  rate: { alignSelf: 'stretch', fontSize: 16, lineHeight: 24, fontWeight: '700', textAlign: 'center', fontVariant: ['tabular-nums'] as 'tabular-nums'[] },
  note: { alignSelf: 'stretch', marginTop: 4, fontSize: 13, lineHeight: 20, textAlign: 'center', color: semantic.secondary },
  state: { alignSelf: 'stretch', minHeight: 120, justifyContent: 'center', gap: 12 },
  box: { alignSelf: 'stretch', marginTop: 16, paddingHorizontal: 16, paddingVertical: 8, borderWidth: 1, borderColor: semantic.border, borderRadius: 14 },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 12, paddingVertical: 7 },
  label: { fontSize: 15, lineHeight: 22, color: semantic.secondary },
  value: { flexShrink: 1, marginLeft: 'auto', fontSize: 15, lineHeight: 22, fontWeight: '500', textAlign: 'right', color: semantic.text, fontVariant: ['tabular-nums'] as 'tabular-nums'[] },
  actions: { gap: 8, paddingHorizontal: 4, paddingTop: 4 },
  button: { borderRadius: 12, minHeight: 52 },
  pair: { flexDirection: 'row', gap: 8 },
  half: { flex: 1, borderRadius: 12, minHeight: 52 },
} as const;
