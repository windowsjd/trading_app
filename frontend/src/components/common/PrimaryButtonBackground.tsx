import React from 'react';
import { StyleSheet, View, type ViewStyle } from '../../theme/native';
import { primaryGradient, type ActionGradient } from '../../theme/tokens';

/**
 * A decoration only: one flat fill in the action's first color (the brand
 * blue; the session red for logout). The two-stop gradient is no longer drawn;
 * the `gradient` token still names the action's colors.
 */
export default function PrimaryButtonBackground({ shape, gradient = primaryGradient }: { shape: ViewStyle; gradient?: ActionGradient }) {
  return (
    <View
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.clip, shape, { backgroundColor: gradient.colors[0] }]}
    />
  );
}

const styles = StyleSheet.create({
  clip: { ...StyleSheet.absoluteFillObject, overflow: 'hidden' },
});
