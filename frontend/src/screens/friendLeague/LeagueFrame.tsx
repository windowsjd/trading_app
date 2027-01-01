import React from 'react';
import { useNavigation } from '@react-navigation/native';
import { Text, View } from '../../theme/native';
import { SafeAreaView } from '../../theme/safeArea';
import { semantic } from '../../theme/tokens';
import { useAppearance } from '../../theme/appearance';
import ActionPressable from '../../components/common/ActionPressable';
import LeagueIcon from './LeagueIcon';

/**
 * A 친구 리그 screen over the tabs: its own 56-high header, drawn inside the
 * screen so that its sheets cover the header too (LeagueNavigator). `close`
 * shows ✕ at the right instead of the back arrow; `plain`: a small title
 * without a line under it, over a page that begins with its own big one.
 */
export default function LeagueFrame({ title, note, close = false, plain = false, right, onBack, testID, children }: {
  title: string; note?: string; close?: boolean; plain?: boolean; right?: React.ReactNode; onBack?: () => void; testID: string; children: React.ReactNode;
}) {
  const navigation = useNavigation();
  const { colors } = useAppearance();
  const leave = onBack ?? (() => { if (navigation.canGoBack()) navigation.goBack(); });
  const button = (
    <ActionPressable testID={`${testID}-${close ? 'close' : 'back'}`} accessibilityRole="button" accessibilityLabel={close ? '닫기' : '뒤로'}
      onPress={leave} style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' }}>
      <LeagueIcon name={close ? 'close' : 'back'} size={close ? 22 : 24} strokeWidth={2.2} color={colors.text} />
    </ActionPressable>
  );
  return (
    // Every edge but the bottom: a screen's own footer (or its scrolled end) keeps that one.
    <SafeAreaView testID={testID} edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: semantic.screen }}>
      <View style={{ minHeight: 56, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6, borderBottomWidth: plain ? 0 : 1, borderBottomColor: semantic.border }}>
        {close ? null : button}
        <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'baseline', gap: 8, paddingLeft: close ? 14 : 0 }}>
          <Text accessibilityRole="header" numberOfLines={1} maxFontSizeMultiplier={1.6}
            style={{ fontSize: plain ? 15 : 17, lineHeight: 24, fontWeight: '700', flexShrink: 1 }}>{title}</Text>
          {note ? <Text maxFontSizeMultiplier={1.6} style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', color: semantic.secondary }}>{note}</Text> : null}
        </View>
        {right}
        {close ? button : null}
      </View>
      {children}
    </SafeAreaView>
  );
}
