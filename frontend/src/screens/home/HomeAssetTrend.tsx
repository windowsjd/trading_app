import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from '../../theme/native';
import { primaryGradient, semantic } from '../../theme/tokens';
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
 * The disclosure (a pill right under the total assets) and its content are
 * adjacent in both account modes. A season account's tier name shares the
 * disclosure's row (`trailing`), centered on the same line under the emblem
 * above it. Collapsed by default: the daily history is read only once it is
 * opened. Open, the chart sits on the canvas with no box of its own, under a
 * row of period pills.
 */
export default function HomeAssetTrend({
  expanded, onToggle, range, onRangeChange, equity, loading, failed, error, general, trailing,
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
                  hitSlop={{ top: 4, bottom: 4 }}
                  style={[styles.period, period === range && styles.selected]}
                >
                  <Text style={[styles.periodText, period === range && styles.selectedText]}>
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
              총 자산에는 최초 지급금과 광고 보상 등 외부 자금이 포함됩니다. 수익률은 이 누적 투자원금 대비로 계산됩니다.
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { minWidth: 0 },
  // A pill at the hero's left edge.
  toggle: { minHeight: 36, flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', justifyContent: 'center',
    paddingHorizontal: 14, borderRadius: 9999, backgroundColor: semantic.secondaryActionSurface },
  // Reversed so a wrapping row (narrow screens, large text) keeps the trailing
  // tier name under the emblem and moves the disclosure to the next line.
  toggleRow: { flexDirection: 'row-reverse', flexWrap: 'wrap', alignItems: 'center', columnGap: 12, minWidth: 0 },
  toggleLead: { marginRight: 'auto', alignSelf: 'auto', flexShrink: 1 },
  toggleText: { flexShrink: 1, fontSize: 13, lineHeight: 20, color: semantic.secondaryActionForeground, fontWeight: '600' },
  // Open on the canvas: no surface, border or inset of its own.
  card: { paddingTop: 16, gap: 12, minWidth: 0 },
  header: { gap: 10, minWidth: 0 },
  heading: { fontSize: 15, lineHeight: 22, fontWeight: '700', color: semantic.text },
  ranges: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, minWidth: 0 },
  // Pills, 36 tall with a 44 touch row (hitSlop); the chosen one is the brand blue.
  period: { minHeight: 36, minWidth: 52, paddingHorizontal: 12, justifyContent: 'center', alignItems: 'center',
    borderRadius: 9999, backgroundColor: semantic.raised },
  selected: { backgroundColor: primaryGradient.colors[0] },
  periodText: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: semantic.secondary, fontVariant: ['tabular-nums'] },
  selectedText: { color: primaryGradient.foreground, fontWeight: '700' },
  note: { fontSize: 12, lineHeight: 18, color: semantic.secondary },
  failure: { borderRadius: 12, padding: 14, backgroundColor: semantic.raised, gap: 6 },
  failureTitle: { fontSize: 15, fontWeight: '700', lineHeight: 21 },
  failureMessage: { fontSize: 14, color: semantic.secondary, lineHeight: 20 },
});
