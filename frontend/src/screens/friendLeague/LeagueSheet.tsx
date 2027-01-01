import React from 'react';
import { ScrollView, Text, useWindowDimensions, View } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import { useAppearance } from '../../theme/appearance';
import ActionPressable from '../../components/common/ActionPressable';
import InlineBottomSheet from '../../components/common/InlineBottomSheet';
import { SheetPortal } from '../../components/common/ScreenSheetHost';
import LeagueIcon from './LeagueIcon';

/** A sheet's title with its ✕. */
export function SheetHeader({ title, large = false, dismissible = true, testID, onClose }: {
  title: string; large?: boolean; dismissible?: boolean; testID: string; onClose: () => void;
}) {
  const { colors } = useAppearance();
  return (
    <View style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 4 }}>
      <Text accessibilityRole="header" style={{ flex: 1, minWidth: 0, fontSize: large ? 20 : 18, lineHeight: large ? 28 : 26, fontWeight: '700' }}>{title}</Text>
      <ActionPressable testID={`${testID}-close`} accessibilityRole="button" accessibilityLabel="닫기" disabled={!dismissible} onPress={onClose}
        style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', opacity: dismissible ? 1 : 0.4 }}>
        <LeagueIcon name="close" size={22} strokeWidth={2.2} color={colors.text} />
      </ActionPressable>
    </View>
  );
}

/** A bottom sheet of the league screens: a title with ✕, and content that scrolls when it is taller than the sheet. */
export default function LeagueSheet({ visible, onClose, title, note, dismissible = true, large = false, testID, footer, children }: {
  visible: boolean; onClose: () => void; title: string; note?: string; dismissible?: boolean; testID: string;
  /** The sheet is a question or a step of its own (06, 23), not a list of choices. */
  large?: boolean;
  /** Stays under the scrolling content (the sheet's one action). */
  footer?: React.ReactNode; children: React.ReactNode;
}) {
  const { height } = useWindowDimensions();
  return (
    <SheetPortal>
      <InlineBottomSheet testID={testID} visible={visible} onClose={onClose} dismissible={dismissible}>
        <SheetHeader testID={testID} title={title} large={large} dismissible={dismissible} onClose={onClose} />
        {note ? <Text style={{ paddingHorizontal: 4, marginTop: -4, fontSize: 14, lineHeight: 20, color: semantic.secondary }}>{note}</Text> : null}
        <ScrollView style={{ flexShrink: 1, maxHeight: Math.round(height * 0.72) }} contentContainerStyle={{ paddingHorizontal: 4, paddingBottom: 4 }}>{children}</ScrollView>
        {footer}
      </InlineBottomSheet>
    </SheetPortal>
  );
}
