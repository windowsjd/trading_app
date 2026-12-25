import React from 'react';
import { Text, View } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import { useRootNavigation } from '../../app/navigation/navigationHooks';
import { ENTRY_REQUIRED_TEXT } from '../../features/generalSeason/rules';
import ActionPressable from '../common/ActionPressable';

/** Why a new trade, transfer or exchange waits, with the way to 새 시즌 참여. Shown only while the choice is open. */
export default function SeasonEntryNotice() {
  const navigation = useRootNavigation();
  return (
    <View testID="season-entry-notice" style={styles.notice}>
      <Text accessibilityLiveRegion="polite" style={styles.text}>{ENTRY_REQUIRED_TEXT}</Text>
      <ActionPressable testID="season-entry-notice-open" accessibilityRole="button" onPress={() => navigation.navigate('GeneralSeasonEntry')}
        style={styles.action}>
        <Text style={styles.actionText}>참여 방법 선택하기</Text>
      </ActionPressable>
    </View>
  );
}

// Plain objects: the trading screens' harnesses load this with minimal react-native mocks.
const styles = {
  notice: { gap: 2, minWidth: 0 },
  text: { fontSize: 13, lineHeight: 19, color: semantic.warning },
  action: { minHeight: 44, alignSelf: 'flex-start' as const, justifyContent: 'center' as const },
  actionText: { fontSize: 14, lineHeight: 20, fontWeight: '600' as const, color: semantic.secondaryActionForeground },
};
