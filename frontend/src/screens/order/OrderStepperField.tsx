import React from 'react';
import { Text, View, type TextInputProps } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import ActionPressable from '../../components/common/ActionPressable';
import OrderNumberInput from './OrderNumberInput';
import { useOrderTones } from './orderTones';
import { orderStepAvailability, orderStepLabel, stepOrderValue, type OrderStepUnit } from '../../features/order/orderStepper';

/**
 * An order's size field with − / + beside it (2026-12-24): the input stays the
 * main way to enter a size; a step types the next value in the field's unit
 * (orderStepper) through the same `onChangeText` as typing, so the form's
 * validation, preview and submit see a typed value. `subject` names the field
 * for the spoken buttons (e.g. `수량`, `매수 금액`).
 */
export default function OrderStepperField({ unit, quantityUnit, subject, disabled = false, testID, value, onChangeText, fieldUnit, ...input }: TextInputProps & {
  unit: OrderStepUnit;
  /** A crypto quantity's asset unit for the spoken step (e.g. BTC). */
  quantityUnit?: string;
  subject: string;
  disabled?: boolean;
  testID: string;
  value: string;
  onChangeText: (value: string) => void;
  onFieldFocus?: (input: View | null) => void;
  /** A unit shown inside the field's right edge (e.g. 주). */
  fieldUnit?: string;
}) {
  const tones = useOrderTones();
  const can = orderStepAvailability(value, unit);
  const step = orderStepLabel(value, unit, quantityUnit);
  const press = (direction: 1 | -1) => {
    const next = stepOrderValue(value, unit, direction);
    if (next !== null && !disabled) onChangeText(next);
  };
  const button = (direction: 1 | -1) => {
    const off = disabled || !(direction > 0 ? can.increase : can.decrease);
    return (
      <ActionPressable
        testID={`${testID}-${direction > 0 ? 'increase' : 'decrease'}`}
        accessibilityRole="button"
        accessibilityLabel={`${subject} ${step ?? ''} ${direction > 0 ? '늘리기' : '줄이기'}`.replace(/\s+/gu, ' ')}
        accessibilityState={{ disabled: off }}
        aria-disabled={off}
        disabled={off}
        onPress={() => press(direction)}
        style={[styles.step, { backgroundColor: tones.chip }, off && styles.off]}
      >
        <Text style={styles.sign} accessible={false}>{direction > 0 ? '+' : '−'}</Text>
      </ActionPressable>
    );
  };
  return (
    <View style={styles.row} testID={`${testID}-stepper`}>
      {button(-1)}
      <View style={styles.field}>
        <OrderNumberInput {...input} testID={testID} value={value} onChangeText={onChangeText} editable={input.editable ?? !disabled} unit={fieldUnit} />
      </View>
      {button(1)}
    </View>
  );
}

// Plain objects: loaded by harnesses with minimal native mocks.
const styles = {
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, minWidth: 0 },
  field: { flex: 1, minWidth: 0 },
  step: { width: 44, minHeight: 54, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  off: { opacity: 0.4 },
  sign: { fontSize: 22, lineHeight: 26, fontWeight: '500', color: semantic.text },
} as const;
