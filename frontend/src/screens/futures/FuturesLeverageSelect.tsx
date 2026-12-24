import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import ActionPressable from '../../components/common/ActionPressable';
import CTAButton from '../../components/common/CTAButton';
import InlineBottomSheet from '../../components/common/InlineBottomSheet';
import { SheetPortal } from '../../components/common/ScreenSheetHost';
import ErrorNotice from '../../components/states/ErrorNotice';
import QuestTarget from '../../features/quest/QuestTarget';
import { questGuideTarget } from '../../features/quest/questGuideBridge';
import { FUTURES_LEVERAGE_PRESETS, isFuturesLeverage } from '../../features/futures/orderSizing';
import type { MarginMode } from '../../features/futures/api';
import OrderNumberInput, { orderInputStyle } from '../order/OrderNumberInput';
import QuantityRatioSlider from '../order/QuantityRatioSlider';
import { orderChipStyle, useOrderTones } from '../order/orderTones';
import FuturesMarginModeField from './FuturesMarginModeField';

export type FuturesLeverageSheet = 'list' | 'custom' | null;

/**
 * 증거금 모드 and 레버리지 for the entry in one place (2026-12-24): a compact
 * trigger (`격리 · 10x ▾`) opens a single bottom sheet with the margin mode
 * switch (its ⓘ explains 격리/교차) over the quick preset chips and the
 * direct 1–100 integer/slider controls. The margin mode applies as it is
 * switched, as before; presets, stepper, input and slider edit one leverage
 * draft that 설정하기 applies (no extra confirmation). Closing without
 * applying keeps the previous leverage. A held position's fixed margin mode is
 * said in the sheet and under the trigger by the screen.
 */
export default function FuturesLeverageSelect({
  leverage,
  onChange,
  marginMode,
  onMarginModeChange,
  onTriggerLabelWidth,
  marginNotice = null,
  disabled,
  busy = false,
  blockedReason = null,
  error = null,
  uncertainLeverage = null,
  onDraftChange,
  sheet,
  onSheetChange,
}: {
  leverage: number;
  onChange: (leverage: number) => void;
  disabled: boolean;
  /** True while a live position leverage change request is in flight. */
  busy?: boolean;
  /** Reason a held position's leverage cannot currently be changed (null when allowed). */
  blockedReason?: string | null;
  /** Last server refusal or uncertain-result error from applying a leverage change. */
  error?: { cause: unknown; message: string } | null;
  /** When set, the last request for this leverage had an uncertain result and retries with the same key. */
  uncertainLeverage?: number | null;
  /** Called whenever the user edits the draft inside the sheet (clears stale errors). */
  onDraftChange?: (draftLeverage: number | null) => void;
  sheet: FuturesLeverageSheet;
  onSheetChange: (sheet: FuturesLeverageSheet) => void;
  /** The entry's margin mode, switched in the same sheet. */
  marginMode: MarginMode;
  onMarginModeChange: (mode: MarginMode) => void;
  /** The trigger label's one-line width in the device's own font: whether it fits beside 주문방식. */
  onTriggerLabelWidth: (width: number) => void;
  /** Why the chosen mode cannot add to the held position (shown in the sheet). */
  marginNotice?: string | null;
}) {
  const open = sheet !== null;
  const tones = useOrderTones();
  const modeLabel = marginMode === 'cross' ? '교차' : '격리';
  return (
    <View style={styles.group}>
      <ActionPressable
        testID="futures-leverage-select"
        accessibilityRole="button"
        accessibilityLabel={`증거금 ${modeLabel}, 레버리지 ${leverage}배`}
        accessibilityHint="증거금 모드와 레버리지 설정 시트를 엽니다"
        accessibilityState={{ disabled: disabled || busy, expanded: open }}
        disabled={disabled || busy}
        onPress={() => onSheetChange('list')}
        style={[styles.field, orderChipStyle(tones, false), (disabled || busy) && styles.disabled]}
      >
        {/* Never an ellipsis: a cut `10…` would misstate the leverage. Too wide, it wraps at its spaces. */}
        <Text style={styles.fieldValue}>
          <Text testID="futures-margin-value">{modeLabel}</Text>
          <Text style={styles.separator}>{' · '}</Text>
          <Text testID="futures-leverage-value">{leverage}x</Text>
        </Text>
        <Text style={styles.chevron} accessible={false}>▾</Text>
      </ActionPressable>
      {/* Laid out on one line, never drawn or spoken (as OrderSideSegment measures its names). */}
      <View testID="futures-trigger-measure" pointerEvents="none" accessible={false} accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants" aria-hidden style={styles.measureClip}>
        <View style={styles.measureRow}>
          <Text style={styles.fieldValue} onLayout={(event) => onTriggerLabelWidth(event.nativeEvent.layout.width)}>
            {modeLabel}<Text style={styles.separator}>{' · '}</Text>{leverage}x
          </Text>
        </View>
      </View>
      <SheetPortal>
        <InlineBottomSheet
          testID="futures-leverage-sheet"
          title="증거금 · 레버리지"
          floating
          visible={open}
          dismissible={!busy}
          onClose={() => { if (!busy) onSheetChange(null); }}
        >
          <ScrollView testID="futures-leverage-list" ref={questGuideTarget('futures-leverage-viewport')} style={styles.scroll} bounces={false}>
            <View style={styles.marginBlock} testID="futures-margin-block">
              <Text style={styles.customTitle}>증거금 모드</Text>
              <FuturesMarginModeField value={marginMode} onChange={onMarginModeChange} disabled={disabled || busy} />
              {marginNotice ? (
                <Text testID="futures-margin-sheet-notice" accessibilityLiveRegion="polite" style={styles.error}>{marginNotice}</Text>
              ) : null}
            </View>
            <View style={[styles.divider, styles.blockGap]} />
            {/* Every opening (also one during the closing motion) starts a fresh draft. */}
            <LeverageSheetBody
              key={open ? 'open' : 'closed'}
              current={leverage}
              busy={busy}
              blockedReason={blockedReason}
              error={error}
              uncertainLeverage={uncertainLeverage}
              onSelectPreset={() => {
                if (sheet === 'list') onSheetChange('custom');
              }}
              onDraftChange={onDraftChange}
              onApply={onChange}
            />
          </ScrollView>
        </InlineBottomSheet>
      </SheetPortal>
    </View>
  );
}

/** Starts from the current leverage; presets and direct controls share one draft applied on 설정하기. */
function LeverageSheetBody({
  current,
  busy,
  blockedReason,
  error,
  uncertainLeverage,
  onSelectPreset,
  onDraftChange,
  onApply,
}: {
  current: number;
  busy: boolean;
  blockedReason: string | null;
  error: { cause: unknown; message: string } | null;
  uncertainLeverage: number | null;
  onSelectPreset: () => void;
  onDraftChange?: (draftLeverage: number | null) => void;
  onApply: (leverage: number) => void;
}) {
  const { fontScale } = useWindowDimensions();
  // Let the grid wrap before a large 100x label reaches the edge of the sheet.
  const presetSlot = { ...styles.presetSlot, minWidth: Math.max(64, 36 * fontScale + 18) };
  const [draft, setDraft] = useState(String(uncertainLeverage ?? current));
  const value = /^\d{1,3}$/u.test(draft) ? Number(draft) : NaN;
  const valid = isFuturesLeverage(value);
  const changing = valid && value !== current;
  const blocked = changing && !!blockedReason;
  const retryUncertain = valid && uncertainLeverage !== null && value === uncertainLeverage;
  const updateDraft = (raw: string, preset = false) => {
    if (busy) return;
    setDraft(raw);
    const parsed = /^\d{1,3}$/u.test(raw) ? Number(raw) : NaN;
    onDraftChange?.(isFuturesLeverage(parsed) ? parsed : null);
    if (preset) onSelectPreset();
  };
  const set = (next: number, preset = false) =>
    updateDraft(String(Math.min(100, Math.max(1, next))), preset);

  return (
    <View style={styles.sheetBody}>
      <Text style={styles.customTitle}>레버리지</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="레버리지 프리셋" style={styles.presetGrid}>
        {FUTURES_LEVERAGE_PRESETS.map((preset) => {
          const selected = valid && preset === value;
          const chip = (
            <ActionPressable
              key={preset}
              testID={`futures-leverage-option-${preset}`}
              accessibilityRole="radio"
              accessibilityLabel={`${preset}배`}
              accessibilityState={{ selected, checked: selected, disabled: busy }}
              aria-selected={selected}
              disabled={busy}
              onPress={() => set(preset, true)}
              style={[styles.presetChip, selected && styles.presetChipSelected, busy && styles.disabled]}
            >
              <Text style={[styles.presetText, selected && styles.presetTextSelected]}>{preset}x</Text>
            </ActionPressable>
          );
          // The beginner futures practice suggests a low 2x.
          return preset === 2
            ? <QuestTarget key={preset} id="futures-leverage-suggested" style={presetSlot}>{chip}</QuestTarget>
            : <View key={preset} style={presetSlot}>{chip}</View>;
        })}
      </View>
      <View style={styles.divider} />
      <View style={styles.custom} testID="futures-leverage-custom-body">
        <View style={styles.customHeader}>
          <Text style={styles.customTitle}>직접 설정</Text>
          <Text style={styles.helper}>현재 {current}x · 1~100배 정수</Text>
        </View>
        <View style={styles.stepper}>
          <StepButton testID="futures-leverage-decrease" label="레버리지 1배 줄이기" glyph="−" disabled={busy || !valid || value <= 1} onPress={() => set(value - 1)} />
          <View style={styles.inputGroup}>
            <OrderNumberInput
              testID="futures-leverage-input"
              accessibilityLabel="레버리지 배수"
              value={draft}
              onChangeText={(next) => updateDraft(next)}
              editable={!busy}
              keyboardType="number-pad"
              maxLength={3}
              style={[styles.input, styles.inputCentered]}
            />
          </View>
          <Text style={styles.unit} accessible={false}>x</Text>
          <StepButton testID="futures-leverage-increase" label="레버리지 1배 늘리기" glyph="+" disabled={busy || !valid || value >= 100} onPress={() => set(value + 1)} />
        </View>
        <QuantityRatioSlider
          testID="futures-leverage-slider"
          accessibilityLabel="레버리지 배수"
          steps={99}
          valueText={(step) => `${step + 1}배`}
          stepLabel="1배"
          value={valid ? (value - 1) / 99 : 0}
          disabled={busy}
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
        {blocked && blockedReason ? (
          <Text testID="futures-leverage-blocked" accessibilityLiveRegion="polite" style={styles.error}>
            {blockedReason}
          </Text>
        ) : null}
        {error ? (
          <ErrorNotice testID="futures-leverage-submit-error" error={error.cause} message={error.message} style={styles.error} />
        ) : null}
        <CTAButton
          testID="futures-leverage-apply"
          label={retryUncertain ? '변경 결과 다시 확인' : '설정하기'}
          state={busy ? 'loading' : valid && !blocked ? 'enabled' : 'disabled'}
          onPress={() => { if (!busy && valid && !blocked) onApply(value); }}
        />
      </View>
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
  // The trigger: an order chip (radius 8) like the 주문 유형 field beside it.
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 4,
    minHeight: 44,
    paddingHorizontal: 8,
    paddingVertical: 6,
    minWidth: 0,
  },
  disabled: { opacity: 0.5 },
  fieldValue: { flexShrink: 1, fontSize: 14, lineHeight: 20, fontWeight: '700', color: semantic.text, fontVariant: ['tabular-nums'] },
  separator: { fontWeight: '400', color: semantic.muted },
  measureClip: { position: 'absolute', left: 0, top: 0, width: 0, height: 0, overflow: 'hidden' },
  measureRow: { position: 'absolute', left: 0, top: 0, width: 2000, flexDirection: 'row', alignItems: 'flex-start' },
  marginBlock: { gap: 8, minWidth: 0, paddingBottom: 14 },
  blockGap: { marginBottom: 14 },
  chevron: { flexShrink: 0, fontSize: 12, lineHeight: 16, fontWeight: '600', color: semantic.secondary },
  sheetBody: { flexShrink: 1, gap: 14, minHeight: 0, paddingBottom: 4 },
  scroll: { flexGrow: 0, flexShrink: 1 },
  presetGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  presetSlot: { flexBasis: '22%', flexGrow: 1 },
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
  helper: { flexShrink: 1, fontSize: 12, lineHeight: 18, color: semantic.secondary },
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
