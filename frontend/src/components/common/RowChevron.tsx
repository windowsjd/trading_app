import React from 'react';
import { View } from '../../theme/native';
import { semantic } from '../../theme/tokens';

/**
 * The › at the end of a row that opens another screen: two strokes of a
 * rotated square, so it does not depend on a font or an icon set. The row owns
 * touch and accessibility.
 */
export default function RowChevron({ testID }: { testID?: string }) {
  return (
    <View testID={testID} accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      pointerEvents="none" style={CHEVRON} />
  );
}

const CHEVRON = {
  width: 9, height: 9, flexShrink: 0, marginRight: 4,
  borderTopWidth: 1.75, borderRightWidth: 1.75, borderColor: semantic.muted,
  transform: [{ rotate: '45deg' }],
} as const;
