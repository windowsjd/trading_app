import { semantic } from '../../theme/tokens';
import React from 'react';
import { SafeAreaView, View, Text, StyleSheet } from '../../theme/native';
import ActionPressable from '../common/ActionPressable';

interface EmptyStateProps {
  title?: string;
  /** Omitted when the title says it all. */
  message?: string;
  actionLabel?: string;
  onAction?: () => void;
}

export default function EmptyState({
  title = '표시할 데이터가 없습니다.',
  message,
  actionLabel,
  onAction,
}: EmptyStateProps) {
  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.center}>
        <Text style={styles.title}>{title}</Text>
        {message !== undefined ? <Text style={styles.message}>{message}</Text> : null}

        {actionLabel && onAction ? (
          <ActionPressable style={styles.button} onPress={onAction}>
            <Text style={styles.buttonText}>{actionLabel}</Text>
          </ActionPressable>
        ) : null}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: semantic.screen },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
    marginBottom: 8,
    textAlign: 'center',
  },
  message: {
    fontSize: 14,
    color: semantic.secondary,
    lineHeight: 20,
    textAlign: 'center',
  },
  button: {
    marginTop: 16,
    borderWidth: 1,
    borderColor: semantic.selected,
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 18,
    alignItems: 'center',
  },
  buttonText: {
    color: semantic.text,
    fontWeight: '700',
  },
});