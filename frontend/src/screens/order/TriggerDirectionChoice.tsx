import React from 'react';
import { Text, View } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import ActionPressable from '../../components/common/ActionPressable';
import type { TriggerCondition } from '../../features/conditional/autoDirection';
import { orderChipStyle, useOrderTones } from './orderTones';

const LABEL: Record<TriggerCondition, string> = { at_or_above: '이상 도달', at_or_below: '이하 도달' };
const CONDITIONS = ['at_or_above', 'at_or_below'] as const;

/**
 * 이상 도달 / 이하 도달 as two equal chips in one row (2026-12-24).
 *
 * - Chosen (a stock market closed, 2026-10-18): radio buttons with nothing
 *   preselected — an off-session watch never assumes a direction, and the one
 *   chosen is sent (and kept by the server) as is.
 * - `readOnly` (in session, and always for crypto): the direction the watch
 *   price decides against the current price, shown on the same chips; they are
 *   not buttons, so it cannot be changed by hand.
 */
export default function TriggerDirectionChoice({
  testID,
  value,
  disabled = false,
  readOnly = false,
  onChange,
}: {
  /** Prefix of `-at_or_above` / `-at_or_below`. */
  testID: string;
  value: TriggerCondition | null;
  disabled?: boolean;
  readOnly?: boolean;
  onChange?: (condition: TriggerCondition) => void;
}) {
  const tones = useOrderTones();
  if (readOnly) {
    return (
      <View testID={testID} accessible accessibilityLabel={value ? `감시 방향 ${LABEL[value]}, 현재가 기준 자동 결정` : '감시 방향, 감시가격을 입력하면 현재가 기준으로 정해져요'}
        style={styles.row}>
        {CONDITIONS.map((condition) => {
          const selected = value === condition;
          return (
            <View key={condition} testID={`${testID}-${condition}`} accessibilityState={{ selected }}
              style={[styles.option, orderChipStyle(tones, selected)]}>
              <Text style={[styles.text, selected ? { color: tones.accent } : styles.idleText]}>{LABEL[condition]}</Text>
            </View>
          );
        })}
      </View>
    );
  }
  return (
    <View testID={testID} accessibilityRole="radiogroup" accessibilityLabel="감시 방향" style={styles.row}>
      {CONDITIONS.map((condition) => {
        const selected = value === condition;
        return (
          <ActionPressable
            key={condition}
            testID={`${testID}-${condition}`}
            accessibilityRole="radio"
            accessibilityLabel={`감시 방향 ${LABEL[condition]}`}
            accessibilityState={{ checked: selected, disabled }}
            aria-checked={selected}
            aria-disabled={disabled}
            disabled={disabled}
            onPress={() => onChange?.(condition)}
            style={[styles.option, orderChipStyle(tones, selected), disabled && styles.disabled]}
          >
            <Text style={[styles.text, selected && { color: tones.accent }]}>{LABEL[condition]}</Text>
          </ActionPressable>
        );
      })}
    </View>
  );
}

// Plain objects: loaded by harnesses with minimal native mocks.
const styles = {
  row: { flexDirection: 'row', gap: 6, minWidth: 0 },
  option: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
    minHeight: 44,
    paddingHorizontal: 6,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: { opacity: 0.4 },
  text: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: semantic.text, textAlign: 'center' },
  idleText: { color: semantic.muted },
} as const;
