import React from 'react';
import { View, Text, StyleSheet, useWindowDimensions } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import { financial } from '../../theme/financialColors';
import type { FuturesHolding } from '../../features/futures/api';
import { getFuturesPositionDisplay } from '../../features/futures/positionDisplay';
import ActionPressable from '../common/ActionPressable';
import AssetLogo from '../../features/market/AssetLogo';
import FuturesDirectionBadge from './FuturesDirectionBadge';

type Props = {
  position: FuturesHolding; evaluatedAt: string; now: number; testID?: string; onPress?: () => void;
  /** Inside a caller's own box (a friend's summary): no divider, the box's own spacing. */
  enclosed?: boolean;
  /** The final row of an open list: no divider under it (the next section draws its own). */
  last?: boolean;
};
export default function FuturesPositionRow({ position, evaluatedAt, now, testID, onPress, enclosed = false, last = false }: Props) {
  const display = getFuturesPositionDisplay(position, evaluatedAt, now);
  const { width, fontScale } = useWindowDimensions();
  const stacked = width / fontScale < 300;
  const content = <>
    <View style={[styles.columns, stacked && styles.stacked]}>
      {/* The contract's underlying coin, as the market's futures list draws it. */}
      <View style={styles.leading}>
        <AssetLogo testID={`${testID}-logo`} assetType="crypto" market="BINANCE" symbol={position.symbol} name={display.name} />
        <View style={styles.identity}>
          <View style={styles.heading}>
            <FuturesDirectionBadge testID={`${testID}-direction`} direction={position.direction} />
            <Text testID={`${testID}-name`} style={styles.name}>{display.name}</Text>
          </View>
          <Text testID={`${testID}-margin`} style={styles.muted}>{display.margin}</Text>
        </View>
      </View>
      <View style={[styles.values, stacked && styles.stackedValues]}>
        <Text testID={`${testID}-notional`} accessibilityLabel={`포지션 규모 ${display.notional}`} style={styles.value}>{display.notional}</Text>
        <Text testID={`${testID}-performance`} accessibilityLabel={`미실현 손익 ${display.pnl}, 수익률 ${display.roi}`}
          style={[styles.performance, { color: display.pnlDirection === 'neutral' ? semantic.secondary : financial[display.pnlDirection] }]}>{display.performance}</Text>
      </View>
    </View>
    {display.notice ? <Text style={styles.notice}>{display.notice}</Text> : null}
  </>;
  const row = [styles.row, enclosed && styles.enclosed, last && styles.last];
  return onPress ? <ActionPressable testID={testID} accessibilityRole="button" onPress={onPress} style={row}>{content}</ActionPressable>
    : <View testID={testID} style={row}>{content}</View>;
}
const styles = StyleSheet.create({
  // The same open row as a spot holding (PositionAssetRow): the two share one list.
  row: { minWidth: 0, paddingVertical: 14, gap: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: semantic.border },
  enclosed: { paddingVertical: 8, borderBottomWidth: 0 },
  last: { borderBottomWidth: 0 },
  columns: { minWidth: 0, flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  leading: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10 },
  identity: { flex: 1, minWidth: 0, gap: 3 },
  heading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  name: { minWidth: 0, maxWidth: '100%', flexShrink: 1, fontSize: 16, lineHeight: 22, fontWeight: '600' },
  muted: { fontSize: 12, lineHeight: 18, color: semantic.secondary },
  values: { minWidth: 0, maxWidth: '60%', flexShrink: 1, gap: 2 },
  value: { minWidth: 0, textAlign: 'right', fontSize: 16, lineHeight: 22, fontWeight: '700', fontVariant: ['tabular-nums'] },
  performance: { minWidth: 0, textAlign: 'right', fontSize: 14, lineHeight: 21, fontVariant: ['tabular-nums'] },
  stacked: { flexDirection: 'column', alignItems: 'stretch', gap: 6 },
  stackedValues: { maxWidth: '100%', width: '100%' },
  notice: { fontSize: 12, lineHeight: 18, color: semantic.warning, textAlign: 'right' },
});
