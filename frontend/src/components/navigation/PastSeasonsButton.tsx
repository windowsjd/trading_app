import React from 'react';
import { Platform, Text } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import ActionPressable from '../common/ActionPressable';

/** 지난 시즌, at the right of the general season's ranking header: my settled general seasons. */
export default function PastSeasonsButton({ onPress }: { onPress: () => void }) {
  return (
    <ActionPressable testID="league-past-seasons" accessibilityRole="button" accessibilityLabel="지난 시즌 결과" onPress={onPress}
      style={{ minHeight: 44, justifyContent: 'center', ...(Platform.OS === 'web' ? { paddingRight: 16 } : {}) }}>
      {/* A lower cap than the 랭킹 | 커뮤니티 tabs beside it: both must fit 320dp at large text. */}
      <Text maxFontSizeMultiplier={1.3}
        style={{ fontSize: 14, lineHeight: 20, fontWeight: '600', color: semantic.secondary }}>지난 시즌</Text>
    </ActionPressable>
  );
}
