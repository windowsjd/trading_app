import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from '../../theme/native';
import { filterChip, secondaryButton } from '../../theme/controlStyles';
import { semantic } from '../../theme/tokens';
import { LineChart } from '../../components/charts';
import DisclosureTriangle from '../../components/common/DisclosureTriangle';
import ActionPressable from '../../components/common/ActionPressable';
import ErrorNotice from '../../components/states/ErrorNotice';
import SectionSkeleton from '../../components/states/SectionSkeleton';
import type { TradingAccountEquityDto } from '../../features/tradingAccount/api';
import { formatKrwDecimal } from '../../utils/format';

export const HOME_EQUITY_RANGES = ['7d', '30d', '90d', '180d', '360d'] as const;
export type HomeEquityRange = typeof HOME_EQUITY_RANGES[number];

/**
 * The disclosure under the total assets and its content are
 * adjacent in both account modes. A season account's tier name shares the
 * disclosure's row (`trailing`), centered on the same line under the emblem
 * above it. Collapsed by default: the daily history is read only once it is
 * opened. Open, the chart sits on the canvas with no box of its own, under a
 * row of period filters.
 */
export default function HomeAssetTrend({
  expanded, onToggle, range, onRangeChange, equity, loading, failed, error, general, adsClosed = false, trailing,
}: {
  expanded: boolean;
  onToggle: () => void;
  range: HomeEquityRange;
  onRangeChange: (range: HomeEquityRange) => void;
  equity: TradingAccountEquityDto | undefined;
  loading: boolean;
  failed: boolean;
  error?: unknown;
  general: boolean;
  /** The general seasons ended the ad top-up: the note no longer offers it as a source of money. */
  adsClosed?: boolean;
  trailing?: React.ReactNode;
}) {
  const points = useMemo(() => equity?.points.map((point) => ({
    x: point.snapshotDate,
    label: point.snapshotDate,
    y: point.totalAssetKrw,
  })) ?? [], [equity]);
  const toggle = (
    <ActionPressable
      testID="home-trend-toggle"
      accessibilityRole="button"
      accessibilityLabel="자산추이 보기"
      accessibilityState={{ expanded }}
      aria-expanded={expanded}
      onPress={onToggle}
      // 36 visible, 44 to touch.
      hitSlop={{ top: 4, bottom: 4 }}
      feedback="button"
      style={[styles.toggle, !!trailing && styles.toggleLead]}
    >
      <Text style={styles.toggleText}>자산추이 보기</Text>
      <DisclosureTriangle testID="home-trend-disclosure" direction={expanded ? 'up' : 'down'} color={semantic.secondaryActionForeground} />
    </ActionPressable>
  );
  return (
    <View style={styles.container}>
      {trailing ? <View style={styles.toggleRow}>{trailing}{toggle}</View> : toggle}
      {expanded ? (
        <View testID="home-trend-chart" style={styles.card}>
          <View style={styles.header}>
            <Text accessibilityRole="header" style={styles.heading}>자산 추이</Text>
            <View style={styles.ranges}>
              {HOME_EQUITY_RANGES.map((period) => (
                <ActionPressable
                  key={period}
                  testID={`home-trend-range-${period}`}
                  accessibilityRole="button"
                  accessibilityLabel={`최근 ${period.slice(0, -1)}일`}
                  accessibilityState={{ selected: period === range }}
                  aria-selected={period === range}
                  onPress={() => onRangeChange(period)}
                  style={styles.period}
                  underlay={<View pointerEvents="none" style={[styles.periodSurface, period === range && filterChip.selected]} />}
                  feedbackStyle={styles.periodSurface}
                >
                  <Text style={[styles.periodText, period === range && filterChip.selectedText]}>
                    {period.toUpperCase()}
                  </Text>
                </ActionPressable>
              ))}
            </View>
          </View>
          {failed ? <View style={styles.failure}>
            <Text style={styles.failureTitle}>데이터가 없습니다.</Text>
            <ErrorNotice error={error} message="자산 추이를 불러오지 못했습니다." style={styles.failureMessage} />
          </View> : null}
          {loading ? <SectionSkeleton lines={4} /> : failed && !equity ? null : (
            <LineChart
              key={range}
              points={points}
              height={216}
              xScale="time"
              selectionDisplay="tooltip"
              pointValueFormatter={(point) => `${formatKrwDecimal(point.y)}원`}
              emptyMessage="표시할 일별 자산 기록이 없습니다."
            />
          )}
          {general ? (
            <Text style={styles.note}>
              {adsClosed ? '수익률은 누적 투자원금 대비로 계산됩니다. 시즌 수익률은 시즌 시작 자산 대비로 따로 계산됩니다.'
                : '총 자산에는 최초 지급금과 광고 보상 등 외부 자금이 포함됩니다. 수익률은 이 누적 투자원금 대비로 계산됩니다.'}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { minWidth: 0 },
  toggle: { ...secondaryButton, backgroundColor: semantic.secondaryActionSurface, minHeight: 36, flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', justifyContent: 'center',
    paddingHorizontal: 14 },
  // Reversed so a wrapping row (narrow screens, large text) keeps the trailing
  // tier name under the emblem and moves the disclosure to the next line.
  toggleRow: { flexDirection: 'row-reverse', flexWrap: 'wrap', alignItems: 'center', columnGap: 12, minWidth: 0 },
  toggleLead: { marginRight: 'auto', alignSelf: 'auto', flexShrink: 1 },
  toggleText: { flexShrink: 1, fontSize: 13, lineHeight: 20, color: semantic.secondaryActionForeground, fontWeight: '600' },
  // Open on the canvas: no surface, border or inset of its own.
  card: { paddingTop: 16, gap: 12, minWidth: 0 },
  header: { gap: 10, minWidth: 0 },
  heading: { fontSize: 15, lineHeight: 22, fontWeight: '700', color: semantic.text },
  ranges: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 6, minWidth: 0 },
  // A 3dp inset on each side keeps the 6dp visual gap tappable. Each row
  // owns its full height so hit areas stay separate when large text wraps.
  period: { minWidth: 52, minHeight: 44, paddingHorizontal: 12, paddingVertical: 4,
    alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
  periodSurface: { position: 'absolute', left: 3, right: 3, top: 0, bottom: 0, borderRadius: 8,
    backgroundColor: semantic.raised, borderWidth: 1, borderColor: 'transparent' },
  periodText: { color: semantic.secondary, fontWeight: '600', fontSize: 13, lineHeight: 18, fontVariant: ['tabular-nums'] },
  note: { fontSize: 12, lineHeight: 18, color: semantic.secondary },
  failure: { borderRadius: 12, padding: 14, backgroundColor: semantic.raised, gap: 6 },
  failureTitle: { fontSize: 15, fontWeight: '700', lineHeight: 21 },
  failureMessage: { fontSize: 14, color: semantic.secondary, lineHeight: 20 },
});
