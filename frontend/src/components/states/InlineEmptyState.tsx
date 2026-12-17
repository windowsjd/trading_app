import { semantic } from '../../theme/tokens';
import React from 'react';
import { View, Text, StyleSheet } from '../../theme/native';

export default function InlineEmptyState({
  title = '데이터가 없습니다.',
  message,
  testID,
  plain = false,
}: {
  title?: string;
  /** Omitted for a self-explanatory title (e.g. 보유 중인 종목이 없습니다.). */
  message?: string;
  testID?: string;
  /** In an open section: one quiet line where the rows would be, with no box or divider of its own. */
  plain?: boolean;
}) {
  return (
    <View style={plain ? styles.plain : styles.box} testID={testID}>
      <Text style={plain ? styles.plainTitle : styles.title}>{title}</Text>
      {message !== undefined ? <Text style={styles.message}>{message}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderWidth: 1,
    borderColor: semantic.border,
    borderRadius: 12,
    padding: 14,
    backgroundColor: semantic.raised,
    gap: 6,
  },
  plain: { paddingVertical: 14, gap: 4 },
  // Section notices carry full sentences; they wrap rather than clip.
  title: { fontSize: 15, fontWeight: '700', lineHeight: 21 },
  plainTitle: { fontSize: 15, fontWeight: '500', lineHeight: 21, color: semantic.secondary },
  message: { fontSize: 14, color: semantic.secondary, lineHeight: 20 },
});
