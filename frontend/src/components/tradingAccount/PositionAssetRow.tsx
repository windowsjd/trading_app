import React from 'react';
import AdminDiagnosticPanel from '../states/AdminDiagnosticPanel';
import { View, Text, StyleSheet, useWindowDimensions, type StyleProp, type ViewStyle } from '../../theme/native';
import ActionPressable from '../common/ActionPressable';
import { semantic } from '../../theme/tokens';
import { financial } from '../../theme/financialColors';
import { getPositionAssetDisplay, type SpotHoldingDisplay } from '../../features/position/assetDisplay';
import AssetLogo from '../../features/market/AssetLogo';

type Props = {
  position: SpotHoldingDisplay; onPress?: () => void; testID?: string; style?: StyleProp<ViewStyle>; accessibilityHint?: string;
  /** Inside a caller's own box (asset detail, portfolio, a friend's summary): no divider, the box's own spacing. */
  enclosed?: boolean;
  /** The final row of an open list: no divider under it (the next section draws its own). */
  last?: boolean;
};

export default function PositionAssetRow({ position, onPress, testID, style, accessibilityHint, enclosed = false, last = false }: Props) {
  const display = getPositionAssetDisplay(position);
  const { width, fontScale } = useWindowDimensions();
  const stacked = width / fontScale < 300;
  const content = <>
    <View style={[styles.columns, stacked && styles.stacked]}>
      {/* The market list's logo, beside the same name it shows. */}
      <View style={styles.leading}>
        <AssetLogo testID={testID ? `${testID}-logo` : undefined} assetType={position.assetType} market={position.market}
          symbol={position.symbol} name={display.name} />
        <View style={styles.identity}>
          <Text testID={testID ? `${testID}-name` : undefined} style={styles.name}>{display.name}</Text>
          {display.englishName ? (
            <Text testID={testID ? `${testID}-english-name` : undefined} style={styles.quantity}>{display.englishName}</Text>
          ) : null}
          <Text testID={testID ? `${testID}-quantity` : undefined} style={styles.quantity}>{display.quantity}</Text>
        </View>
      </View>
      <View testID={testID ? `${testID}-values` : undefined} style={[styles.values, stacked && styles.stackedValues]}>
        <Text testID={testID ? `${testID}-value` : undefined} style={styles.value}>{display.value}</Text>
        <Text testID={testID ? `${testID}-return` : undefined}
          accessibilityLabel={`평가손익 ${display.pnl}, 수익률 ${display.returnRate}`}
          style={[styles.returnRate, directionStyles[display.direction]]}>{display.performance}</Text>
        {display.krwValue ? (
          <Text testID={testID ? `${testID}-krw-value` : undefined} style={styles.krwValue}>{display.krwValue}</Text>
        ) : null}
      </View>
    </View>
    {display.notice ? <Text testID={testID ? `${testID}-notice` : undefined} style={styles.notice}>{display.notice}</Text> : null}
  </>;
  return (
    <>
      {onPress ? <ActionPressable testID={testID} style={[styles.row, enclosed && styles.enclosed, last && styles.last, style]} onPress={onPress} accessibilityRole="button" accessibilityHint={accessibilityHint}>{content}</ActionPressable>
        : <View testID={testID} style={[styles.row, enclosed && styles.enclosed, last && styles.last, style]}>{content}</View>}
      {position.valuation.state === 'stale_cache' && position.valuation.diagnostic ? <AdminDiagnosticPanel diagnostic={position.valuation.diagnostic} /> : null}
    </>
  );
}

const directionStyles = StyleSheet.create({
  rise: { color: financial.rise },
  fall: { color: financial.fall },
  neutral: { color: semantic.secondary },
});
const styles = StyleSheet.create({
  // An open row: no box, a hairline under it.
  row: { minWidth: 0, paddingVertical: 14, gap: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: semantic.border },
  enclosed: { paddingVertical: 6, borderBottomWidth: 0 },
  last: { borderBottomWidth: 0 },
  columns: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, minWidth: 0 },
  leading: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 0 },
  identity: { flex: 1, minWidth: 0, gap: 2 },
  name: { minWidth: 0, fontSize: 16, lineHeight: 22, fontWeight: '600' },
  quantity: { minWidth: 0, fontSize: 12, lineHeight: 18, color: semantic.secondary },
  // Wrap full financial values, then stack the columns at large font scales.
  values: { minWidth: 0, maxWidth: '60%', flexShrink: 1, alignItems: 'stretch', gap: 2 },
  stacked: { flexDirection: 'column', alignItems: 'stretch', gap: 6 },
  stackedValues: { maxWidth: '100%', width: '100%' },
  value: { minWidth: 0, textAlign: 'right', fontSize: 16, lineHeight: 22, fontWeight: '700', fontVariant: ['tabular-nums'] },
  returnRate: { minWidth: 0, textAlign: 'right', fontSize: 14, lineHeight: 21, fontVariant: ['tabular-nums'] },
  krwValue: { minWidth: 0, textAlign: 'right', fontSize: 12, lineHeight: 17, color: semantic.muted, fontVariant: ['tabular-nums'] },
  notice: { fontSize: 12, lineHeight: 18, color: semantic.warning, textAlign: 'right' },
});
