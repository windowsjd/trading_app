import React from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import ActionPressable from '../../components/common/ActionPressable';
import OrderNumberInput, { orderInputStyle } from '../order/OrderNumberInput';
import OrderStepperField from '../order/OrderStepperField';
import QuantityRatioSlider from '../order/QuantityRatioSlider';
import { RATIO_CHIP_GAP, RATIO_CHIP_GRID_SLOT, orderChipStyle, useOrderTones, useRatioChipGrid } from '../order/orderTones';

const RATIOS = [0.25, 0.5, 0.75, 1] as const;
const FORM_ID = 'futures-amount';

/**
 * The USD order amount (the position's notional, leverage applied) with what
 * it means in contracts, the 0–100% slider and quick ratios over the base the
 * screen gives (collateral capacity for entries, the position for a reduce),
 * and the 주문가능 line. The screen owns the amount, the ratio and their rules.
 *
 * `variant="order"` (the trade form, 2026-12-24): − / + step the amount by
 * 10 USD (orderStepper) and the quick ratios are one row of chips — no slider
 * and no 주문가능 line (the sticky footer shows 가용 증거금). The 포지션 종료
 * sheet keeps the slider.
 */
export default function FuturesAmountField({ testID = FORM_ID, label, amount, onChange, editable, estimate, ratioLabel, ratio, activeRatio,
  ratioDisabled, ratioReason, onRatio, available, availableTarget, amountTarget, ratioTarget, onInputFocus, onInputBlur, variant = 'slider' }: {
  /** The trade form's ids by default; another field (the 포지션 종료 sheet's) names its own. */
  testID?: string;
  label: string;
  amount: string;
  onChange: (amount: string) => void;
  editable: boolean;
  /** Short lines under the input: 예상 수량, 증거금, 수수료. */
  estimate: string[];
  ratioLabel: string;
  ratio: number;
  /** The quick ratio the amount was written from, while it still matches. */
  activeRatio: number | null;
  ratioDisabled: boolean;
  ratioReason: string | null;
  onRatio: (ratio: number) => void;
  /** The 주문가능 line (the slider variant). */
  available?: string;
  variant?: 'slider' | 'order';
  /** The beginner guide's 선물 지갑 준비 step points at the 주문가능 line. */
  availableTarget?: React.Ref<View>;
  /**
   * The guide's entry step points at the amount input and at the ratio slider
   * with its quick ratios, each on its own (2026-11-11): together they can be
   * taller than a small screen with large text, where one block left the
   * guide's card no place but over the amount input itself.
   */
  amountTarget?: React.Ref<View>;
  ratioTarget?: React.Ref<View>;
  onInputFocus?: (input: View | null) => void;
  onInputBlur?: () => void;
}) {
  const { fontScale } = useWindowDimensions();
  const chipGrid = useRatioChipGrid(fontScale, 13);
  const tones = useOrderTones();
  const own = testID !== FORM_ID;
  const ids = {
    quick: (value: number) => `${own ? testID : 'futures'}-ratio-${Math.round(value * 100)}`,
    reason: own ? `${testID}-ratio-reason` : 'futures-ratio-reason',
    available: own ? `${testID}-available` : 'futures-available-collateral',
  };
  if (variant === 'order') {
    const off = !editable || ratioDisabled;
    return (
      <View style={styles.stack} testID={`${testID}-field`}>
        <View ref={amountTarget} collapsable={false} style={styles.group}>
          <Text style={styles.label}>{label}</Text>
          <OrderStepperField
            unit="usd"
            subject={label.replace(/\s*\(USD\)$/u, '')}
            disabled={!editable}
            accessibilityLabel={label}
            testID={testID}
            value={amount}
            onChangeText={onChange}
            editable={editable}
            keyboardType="decimal-pad"
            placeholder="USD 금액"
            style={styles.input}
            onFieldFocus={onInputFocus}
            onBlur={onInputBlur}
          />
        </View>
        {estimate.length ? (
          <View style={styles.estimate} testID={`${testID}-estimate`}>
            {estimate.map((line) => <Text key={line} style={styles.helper}>{line}</Text>)}
          </View>
        ) : null}
        <View ref={ratioTarget} collapsable={false} style={styles.chipGroup}>
          <View style={[styles.chips, chipGrid.grid && styles.chipsGrid]} accessibilityLabel={ratioLabel} onLayout={chipGrid.onLayout}>
            {RATIOS.map((value) => {
              const text = `${Math.round(value * 100)}%`;
              const selected = activeRatio === value;
              return (
                <ActionPressable
                  key={value}
                  testID={ids.quick(value)}
                  accessibilityRole="button"
                  accessibilityLabel={`${ratioLabel} ${text}`}
                  aria-pressed={selected}
                  accessibilityState={{ disabled: off, selected }}
                  disabled={off}
                  hitSlop={{ top: 4, bottom: 4 }}
                  onPress={() => onRatio(value)}
                  style={[styles.chip, chipGrid.grid && RATIO_CHIP_GRID_SLOT, orderChipStyle(tones, selected), off && styles.ratioPending]}
                >
                  <Text style={[styles.chipText, selected && { color: tones.accent }]}>{text}</Text>
                </ActionPressable>
              );
            })}
          </View>
          {ratioReason ? <Text style={styles.helper} testID={ids.reason} accessibilityLiveRegion="polite">{ratioReason}</Text> : null}
        </View>
      </View>
    );
  }
  return (
    <View style={styles.stack} testID={`${testID}-field`}>
      <View ref={amountTarget} collapsable={false} style={styles.group}>
        <Text style={styles.label}>{label}</Text>
        <OrderNumberInput
          accessibilityLabel={label}
          testID={testID}
          value={amount}
          onChangeText={onChange}
          editable={editable}
          keyboardType="decimal-pad"
          placeholder="USD 금액"
          style={styles.input}
          onFieldFocus={onInputFocus}
          onBlur={onInputBlur}
        />
      </View>
      {estimate.length ? (
        <View style={styles.estimate} testID={`${testID}-estimate`}>
          {estimate.map((line) => <Text key={line} style={styles.helper}>{line}</Text>)}
        </View>
      ) : null}
      <View ref={ratioTarget} collapsable={false} style={styles.ratioTarget}>
      <View style={styles.group}>
        <View style={styles.ratioLabel}>
          <Text style={styles.label}>{ratioLabel}</Text>
          {/* Room for 100% so digit changes cannot move the track during a drag. */}
          <Text testID={`${testID}-ratio`} style={[styles.label, styles.ratioValue, { flexBasis: 36 * fontScale }]}>
            {Math.round(ratio * 100)}%
          </Text>
        </View>
        <QuantityRatioSlider
          testID={`${testID}-slider`}
          accessibilityLabel={ratioLabel}
          value={ratio}
          disabled={!editable || ratioDisabled}
          disabledReason={ratioReason ?? undefined}
          onChange={onRatio}
        />
      </View>
      <View style={styles.ratios}>
        {RATIOS.map((value) => {
          const text = `${Math.round(value * 100)}%`;
          const selected = activeRatio === value;
          return (
            <ActionPressable
              key={value}
              testID={ids.quick(value)}
              accessibilityRole="button"
              accessibilityLabel={`${ratioLabel} ${text}`}
              aria-pressed={selected}
              accessibilityState={{ disabled: !editable || ratioDisabled, selected }}
              disabled={!editable || ratioDisabled}
              hitSlop={{ top: 6, bottom: 6 }}
              onPress={() => onRatio(value)}
              style={[styles.ratioButton, { flexBasis: 34 * fontScale }, selected && styles.ratioSelected, (!editable || ratioDisabled) && styles.ratioPending]}
            >
              <Text style={[styles.ratioText, selected && styles.ratioTextSelected]}>{text}</Text>
            </ActionPressable>
          );
        })}
      </View>
      {ratioReason ? <Text style={styles.helper} testID={ids.reason} accessibilityLiveRegion="polite">{ratioReason}</Text> : null}
      </View>
      <View ref={availableTarget} collapsable={false} style={styles.group}>
        <Text style={styles.helper} testID={ids.available}>{available ?? ''}</Text>
      </View>
    </View>
  );
}

// The spot order form's ratio controls (OrderPanel), for one familiar look.
const styles = StyleSheet.create({
  stack: { gap: 12, minWidth: 0 },
  // The ratio controls as one target, laid out as they were in the stack.
  ratioTarget: { gap: 12, minWidth: 0 },
  group: { gap: 4, minWidth: 0 },
  label: { fontSize: 12, color: semantic.muted },
  helper: { fontSize: 12, lineHeight: 18, color: semantic.secondary, flexShrink: 1 },
  input: { ...orderInputStyle },
  estimate: { gap: 2, minWidth: 0 },
  ratioLabel: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 4, justifyContent: 'space-between' },
  ratioValue: { flexShrink: 1, fontVariant: ['tabular-nums'], textAlign: 'right' },
  ratios: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 3, rowGap: 12, paddingVertical: 6 },
  ratioButton: {
    backgroundColor: semantic.raised,
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    minHeight: 32,
    borderWidth: 1,
    borderColor: semantic.border,
    borderRadius: 6,
    paddingVertical: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ratioText: { fontSize: 11, fontWeight: '600', color: semantic.text },
  ratioTextSelected: { color: semantic.onAccent },
  ratioSelected: { backgroundColor: semantic.selected, borderColor: semantic.selected },
  ratioPending: { opacity: 0.4 },
  // The order variant: one row of four equal chips.
  chipGroup: { gap: 6, minWidth: 0 },
  chips: { flexDirection: 'row', gap: RATIO_CHIP_GAP, minWidth: 0 },
  chipsGrid: { flexWrap: 'wrap' },
  chip: { flex: 1, minWidth: 0, minHeight: 36, paddingVertical: 6, alignItems: 'center', justifyContent: 'center' },
  chipText: { fontSize: 13, fontWeight: '600', color: semantic.text, fontVariant: ['tabular-nums'] },
});
