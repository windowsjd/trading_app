import React, { useState } from 'react';
import ActionPressable from '../../components/common/ActionPressable';
import { TEST_IDS } from '../../constants/testIds';
import { Platform, StyleSheet, Text, TextInput, View, type TextStyle } from '../../theme/native';
import { semantic } from '../../theme/tokens';

/**
 * The Market tab's search field (2026-12-17): typed in place, in the spot
 * where the search page's entry used to be and at its size, so nothing below
 * it moves when the keyboard opens. 지우기 empties it (the market list
 * returns) and keeps the keyboard up for the next search. The frame shows
 * focus (web draws no square outline clipped inside its rounded corners).
 */
export default function MarketSearchField({ value, onChangeText }: { value: string; onChangeText: (text: string) => void }) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={[styles.field, focused && styles.focused]}>
      <TextInput
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        testID={TEST_IDS.market.searchInput}
        style={[styles.input, webFocus]}
        value={value}
        onChangeText={onChangeText}
        accessibilityLabel="종목 검색"
        accessibilityHint="종목명이나 심볼을 입력하면 아래 목록에 검색 결과가 표시됩니다."
        placeholder="종목명 또는 심볼 검색"
        placeholderTextColor={semantic.secondary}
        autoCapitalize="characters"
        autoCorrect={false}
        returnKeyType="search"
      />
      {value ? (
        <ActionPressable testID="market-search-clear" accessibilityRole="button" accessibilityLabel="검색어 지우기"
          onPress={() => onChangeText('')} style={styles.clear}>
          <Text style={styles.clearText}>지우기</Text>
        </ActionPressable>
      ) : null}
    </View>
  );
}

// Web only: the browser's own focus ring (outline-style auto ignores a zero width)
// would draw a square inside the rounded frame, which shows focus instead.
const webFocus = Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as TextStyle) : null;

const styles = StyleSheet.create({
  field: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: semantic.border,
    borderRadius: 12,
    backgroundColor: semantic.input,
    overflow: 'hidden',
  },
  focused: { borderColor: semantic.secondaryActionForeground },
  input: { flex: 1, minWidth: 0, minHeight: 44, paddingHorizontal: 16, paddingVertical: 10, fontSize: 16 },
  clear: { minHeight: 44, minWidth: 56, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' },
  clearText: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: semantic.secondary },
});
