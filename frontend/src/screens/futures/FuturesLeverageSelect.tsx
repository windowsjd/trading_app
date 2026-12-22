import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import ActionPressable from '../../components/common/ActionPressable';
import CTAButton from '../../components/common/CTAButton';
import InlineBottomSheet from '../../components/common/InlineBottomSheet';
import { SheetPortal } from '../../components/common/ScreenSheetHost';
import QuestTarget from '../../features/quest/QuestTarget';
import { questGuideTarget } from '../../features/quest/questGuideBridge';
import { FUTURES_LEVERAGE_PRESETS, isFuturesLeverage } from '../../features/futures/orderSizing';
import OrderNumberInput, { orderInputStyle } from '../order/OrderNumberInput';
import QuantityRatioSlider from '../order/QuantityRatioSlider';

export type FuturesLeverageSheet = 'list' | 'custom' | null;

/**
 * 레버리지 for the entry: a compact chip (`10x ▾`) that opens a single bottom
 * sheet combining quick preset chips and direct 1–100 integer/slider controls.
 * Tapping a preset applies immediately; direct edits apply on 설정하기.
 * Closing without applying keeps the previous leverage.
 */
export default function FuturesLeverageSelect({ leverage, onChange, disabled, sheet, onSheetChange }: {
  leverage: number;
  onChange: (leverage: number) => void;
  disabled: boolean;
  sheet: FuturesLeverageSheet;
  onSheetChange: (sheet: FuturesLeverageSheet) => void;
}) {
  const open = sheet !== null;
  const choose = (value: number) => {
    onSheetChange(null);
    onChange(value);
  };
  return (
    <View style={styles.group}>
      <ActionPressable
        testID="futures-leverage-select"
        accessibilityRole="button"
        accessibilityLabel={`레버리지 ${leverage}배`}
        accessibilityHint="레버리지 설정 시트를 엽니다"
        accessibilityState={{ disabled, expanded: open }}
        disabled={disabled}
        onPress={() => onSheetChange('list')}
        style={[styles.field, disabled && styles.disabled]}
      >
        <Text testID="futures-leverage-value" style={styles.fieldValue} numberOfLines={1}>{leverage}x</Text>
        <Text style={styles.chevron} accessible={false}>▾</Text>
      </ActionPressable>
      <SheetPortal>
        <InlineBottomSheet testID="futures-leverage-sheet" title="레버리지" floating visible={open} onClose={() => onSheetChange(null)}>
          <ScrollView testID="futures-leverage-list" ref={questGuideTarget('futures-leverage-viewport')} style={styles.scroll} bounces={false}>
            <View style={styles.sheetBody}>
              <View accessibilityRole="radiogroup" accessibilityLabel="레버리지 프리셋" style={styles.presetGrid}>
                {FUTURES_LEVERAGE_PRESETS.map((value) => {
                  const selected = value === leverage;
                  const chip = (
                    <ActionPressable
                      key={value}
                      testID={`futures-leverage-option-${value}`}
                      accessibilityRole="radio"
                      accessibilityLabel={`${value}배`}
                      accessibilityState={{ selected, checked: selected }}
                      aria-selected={selected}
                      onPress={() => choose(value)}
                      style={[styles.presetChip, selected && styles.presetChipSelected]}
                    >
                      <Text style={[styles.presetText, selected && styles.presetTextSelected]}>{value}x</Text>
                    </ActionPressable>
                  );
                  // The beginner futures practice suggests a low 2x.
                  return value === 2
                    ? <QuestTarget key={value} id="futures-leverage-suggested" style={styles.presetSlot}>{chip}</QuestTarget>
                    : <View key={value} style={styles.presetSlot}>{chip}</View>;
                })}
              </View>
              <View style={styles.divider} />
              {/* Every opening (also one during the closing motion) starts a fresh draft. */}
              <CustomLeverage key={open ? 'open' : 'closed'} current={leverage} onApply={choose} />
            </View>
          </ScrollView>
        </InlineBottomSheet>
      </SheetPortal>
    </View>
  );
}

/** Starts from the current leverage; only 설정하기 applies the draft. */
function CustomLeverage({ current, onApply }: { current: number; onApply: (leverage: number) => void }) {
  const [draft, setDraft] = useState(String(current));
  const value = /^\d{1,3}$/u.test(draft) ? Number(draft) : NaN;
  const valid = isFuturesLeverage(value);
  const set = (next: number) => setDraft(String(Math.min(100, Math.max(1, next))));
  return (
    <View style={styles.custom} testID="futures-leverage-custom-body">
      <View style={styles.customHeader}>
        <Text style={styles.customTitle}>직접 설정</Text>
        <Text style={styles.helper}>현재 {current}x · 1~100배 정수</Text>
      </View>
      <View style={styles.stepper}>
        <StepButton testID="futures-leverage-decrease" label="레버리지 1배 줄이기" glyph="−" disabled={!valid || value <= 1} onPress={() => set(value - 1)} />
        <View style={styles.inputGroup}>
          <OrderNumberInput
            testID="futures-leverage-input"
            accessibilityLabel="레버리지 배수"
            value={draft}
            onChangeText={setDraft}
            keyboardType="number-pad"
            maxLength={3}
            style={[styles.input, styles.inputCentered]}
          />
        </View>
        <Text style={styles.unit} accessible={false}>x</Text>
        <StepButton testID="futures-leverage-increase" label="레버리지 1배 늘리기" glyph="+" disabled={!valid || value >= 100} onPress={() => set(value + 1)} />
      </View>
      <QuantityRatioSlider
        testID="futures-leverage-slider"
        accessibilityLabel="레버리지 배수"
        steps={99}
        valueText={(step) => `${step + 1}배`}
        stepLabel="1배"
        value={valid ? (value - 1) / 99 : 0}
        disabled={false}
        onChange={(ratio) => set(Math.round(ratio * 99) + 1)}
      />
      <View style={styles.scale} accessible={false} importantForAccessibility="no-hide-descendants">
        <Text style={styles.scaleText}>1x</Text>
        <Text style={styles.scaleText}>100x</Text>
      </View>
      {!valid ? (
        <Text testID="futures-leverage-error" accessibilityLiveRegion="polite" style={styles.error}>
          레버리지는 1~100 사이의 정수로 입력해주세요.
        </Text>
      ) : null}
      <CTAButton testID="futures-leverage-apply" label="설정하기" state={valid ? 'enabled' : 'disabled'} onPress={() => { if (valid) onApply(value); }} />
    </View>
  );
}

function StepButton({ testID, label, glyph, disabled, onPress }: {
  testID: string; label: string; glyph: string; disabled: boolean; onPress: () => void;
}) {
  return (
    <ActionPressable testID={testID} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }}
      disabled={disabled} onPress={onPress} style={[styles.step, disabled && styles.disabled]}>
      <Text style={styles.stepText}>{glyph}</Text>
    </ActionPressable>
  );
}

const styles = StyleSheet.create({
  group: { minWidth: 0 },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 4,
    minHeight: 40,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: semantic.border,
    backgroundColor: semantic.raised,
    minWidth: 0,
  },
  disabled: { opacity: 0.5 },
  fieldValue: { flexShrink: 1, fontSize: 14, lineHeight: 20, fontWeight: '700', color: semantic.text, fontVariant: ['tabular-nums'] },
  chevron: { flexShrink: 0, fontSize: 12, lineHeight: 16, fontWeight: '600', color: semantic.secondary },
  sheetBody: { flexShrink: 1, gap: 14, minHeight: 0, paddingBottom: 4 },
  scroll: { flexGrow: 0, flexShrink: 1 },
  presetGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  presetSlot: { flexBasis: '22%', flexGrow: 1, minWidth: 64 },
  presetChip: {
    minHeight: 44,
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: semantic.border,
    backgroundColor: semantic.raised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  presetChipSelected: {
    borderColor: semantic.selected,
    backgroundColor: semantic.surface,
  },
  presetText: { fontSize: 15, lineHeight: 20, fontWeight: '600', color: semantic.text, fontVariant: ['tabular-nums'] },
  presetTextSelected: { fontWeight: '800', color: semantic.info },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: semantic.border },
  custom: { gap: 12, paddingBottom: 4, minWidth: 0 },
  customHeader: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 },
  customTitle: { fontSize: 14, lineHeight: 20, fontWeight: '700', color: semantic.text },
  helper: { fontSize: 12, lineHeight: 18, color: semantic.secondary },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 0 },
  inputGroup: { flex: 1, minWidth: 0 },
  input: { ...orderInputStyle },
  inputCentered: { textAlign: 'center', fontWeight: '700' },
  unit: { fontSize: 16, fontWeight: '700', color: semantic.secondary },
  step: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: semantic.raised, borderWidth: 1, borderColor: semantic.border },
  stepText: { fontSize: 22, lineHeight: 26, fontWeight: '700', color: semantic.text },
  scale: { flexDirection: 'row', justifyContent: 'space-between', marginTop: -6 },
  scaleText: { fontSize: 11, color: semantic.muted, fontVariant: ['tabular-nums'] },
  error: { fontSize: 12, lineHeight: 18, color: semantic.error },
});
