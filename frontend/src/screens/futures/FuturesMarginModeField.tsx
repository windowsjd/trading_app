import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from '../../theme/native';
import Svg, { Path } from 'react-native-svg';
import { semantic } from '../../theme/tokens';
import { useAppearance } from '../../theme/appearance';
import ActionPressable from '../../components/common/ActionPressable';
import SegmentedControl from '../../components/common/SegmentedControl';
import InlineBottomSheet from '../../components/common/InlineBottomSheet';
import { SheetPortal } from '../../components/common/ScreenSheetHost';
import type { MarginMode } from '../../features/futures/api';

const MARGIN_LABEL: Record<MarginMode, string> = { isolated: '격리(Isolated)', cross: '교차(Cross)' };

/**
 * 증거금 모드 for the entry (an open position keeps its own for its lifetime;
 * the screen says so). The small ⓘ beside the title opens a short
 * help sheet on 격리 and 교차; the form itself carries no explanation text.
 * The switch and the server's margin policies are unchanged.
 */
export default function FuturesMarginModeField({ value, onChange, disabled }: {
  value: MarginMode;
  onChange: (mode: MarginMode) => void;
  disabled: boolean;
}) {
  const { colors } = useAppearance();
  const [help, setHelp] = useState(false);
  return (
    <View style={styles.group}>
      <View style={styles.row}>
        <View style={styles.segmentWrap}>
          <SegmentedControl testID="futures-margin-mode" accessibilityLabel="증거금 모드" compact value={value} onChange={onChange}
            options={(['isolated', 'cross'] as const).map((mode) => ({
              key: mode, label: mode === 'isolated' ? '격리' : '교차', accessibilityLabel: MARGIN_LABEL[mode],
              testID: `futures-margin-${mode}`, disabled,
            }))} />
        </View>
        <ActionPressable
          testID="futures-margin-info"
          accessibilityRole="button"
          accessibilityLabel="증거금 모드 설명"
          accessibilityHint="격리와 교차의 차이를 엽니다"
          // A 24pt mark with a 44pt target.
          hitSlop={10}
          onPress={() => setHelp(true)}
          style={styles.info}
        >
          <Svg width={15} height={15} viewBox="0 0 24 24" aria-hidden>
            <Path d="M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM12 11v6M12 7.5v.5" fill="none" stroke={colors.secondary}
              strokeWidth={2} strokeLinecap="round" />
          </Svg>
        </ActionPressable>
      </View>
      <SheetPortal>
        <InlineBottomSheet testID="futures-margin-info-sheet" title="증거금 모드" floating visible={help} onClose={() => setHelp(false)}>
          <ScrollView style={styles.scroll} bounces={false}>
            <View style={styles.help} testID="futures-margin-info-body">
              <View style={styles.term}>
                <Text accessibilityRole="header" style={styles.termTitle}>격리 (Isolated)</Text>
                <Text style={styles.termText}>
                  이 포지션에 사용할 증거금을 따로 정해두는 방식입니다. 다른 교차 포지션과 담보를 공유하지 않습니다.
                </Text>
              </View>
              <View style={styles.term}>
                <Text accessibilityRole="header" style={styles.termTitle}>교차 (Cross)</Text>
                <Text style={styles.termText}>
                  여러 교차 포지션이 선물 지갑의 담보를 함께 사용하는 방식입니다. 한 포지션의 손익이 다른 교차 포지션에도 영향을 줄 수 있습니다.
                </Text>
              </View>
            </View>
          </ScrollView>
        </InlineBottomSheet>
      </SheetPortal>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { minWidth: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 4, minWidth: 0 },
  segmentWrap: { flex: 1, minWidth: 0 },
  info: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  scroll: { flexGrow: 0, flexShrink: 1 },
  help: { gap: 16, paddingHorizontal: 4, paddingBottom: 8 },
  term: { gap: 4 },
  termTitle: { fontSize: 15, lineHeight: 22, fontWeight: '700', color: semantic.text },
  termText: { fontSize: 14, lineHeight: 21, color: semantic.secondary },
});
