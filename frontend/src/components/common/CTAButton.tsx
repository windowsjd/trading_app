import { secondaryButton } from '../../theme/controlStyles';
import { logoutGradient, primaryGradient, semantic } from '../../theme/tokens';
import React from 'react';
import {
  Text,
  StyleSheet,
  View,
  ViewStyle,
} from '../../theme/native';
import ActionPressable from './ActionPressable';
import WhaleLoader from '../states/WhaleLoader';
import type { RippleTone } from './pressFeedback';

type CTAState = 'enabled' | 'disabled' | 'loading' | 'blocked';

interface CTAButtonProps {
  label: string;
  leadingIcon?: React.ReactNode;
  state?: CTAState;
  onPress?: () => void;
  style?: ViewStyle;
  testID?: string;
  /** History entry uses secondary; back and recovery actions keep neutral. */
  variant?: 'primary' | 'secondary' | 'neutral' | 'logout';
  /** Trade-executing commands pass `subtle`. */
  ripple?: RippleTone;
  /** What pressing does, read after the label (e.g. the expected order total). */
  accessibilityHint?: string;
  /** The one action of a full screen (새 시즌 참여): 54 high with a 17pt label. */
  large?: boolean;
}

export default function CTAButton({
  label,
  leadingIcon,
  state = 'enabled',
  onPress,
  style,
  testID,
  variant = 'primary',
  ripple,
  accessibilityHint,
  large = false,
}: CTAButtonProps) {
  const disabled = state === 'disabled' || state === 'loading' || state === 'blocked';

  return (
    <ActionPressable
      feedback="button"
      primary={variant === 'primary' && style?.backgroundColor === undefined}
      gradient={variant === 'logout' ? logoutGradient : undefined}
      ripple={ripple}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled, busy: state === 'loading' }}
      style={[
        styles.button,
        variant === 'logout' && styles.logout,
        variant === 'secondary' && secondaryButton,
        variant === 'neutral' && styles.neutral,
        state === 'blocked' && styles.blocked,
        state === 'disabled' && styles.disabled,
        large && styles.large,
        style,
      ]}
      onPress={onPress}
      disabled={disabled}
    >
      {state === 'loading' ? (
        // Same line height as the label, so the button keeps its size.
        <View style={styles.loading}>
          <WhaleLoader size={21} tone={variant === 'secondary' ? 'brand' : 'onAction'} accessibilityLabel={`${label} 처리 중`} />
        </View>
      ) : leadingIcon ? (
        <View style={styles.labelGroup}>
          <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.icon}>{leadingIcon}</View>
          <Text style={[styles.text, styles.iconLabel, variant === 'secondary' && styles.secondaryText, large && styles.largeText]}>{label}</Text>
        </View>
      ) : (
        <Text style={variant === 'secondary' || large
          ? [styles.text, variant === 'secondary' && styles.secondaryText, large && styles.largeText] : styles.text}>{label}</Text>
      )}
    </ActionPressable>
  );
}

const styles = StyleSheet.create({
  labelGroup: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, maxWidth: '100%' },
  icon: { flexShrink: 0 },
  loading: { minHeight: 21, alignItems: 'center', justifyContent: 'center' },
  iconLabel: { flexShrink: 1 },
  button: {
    backgroundColor: semantic.selected,
    // A full pill; a label that wraps keeps the same end curves.
    borderRadius: 9999,
    paddingVertical: 15,
    // Horizontal padding so a long Korean label does not run into the pill's
    // curved ends, and no numberOfLines so it wraps instead of being cut
    // (작업 10 §B-8). Unchanged at 16: a wrapped label keeps the width it had.
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: {
    opacity: 0.45,
  },
  large: { minHeight: 54 },
  largeText: { fontSize: 17, lineHeight: 24 },
  logout: { backgroundColor: logoutGradient.colors[0] },
  neutral: { borderRadius: 12 },
  secondaryText: { color: semantic.text },
  blocked: {
    opacity: 0.45,
  },
  text: {
    color: primaryGradient.foreground,
    fontWeight: '700',
    textAlign: 'center',
    lineHeight: 21,
  },
});
