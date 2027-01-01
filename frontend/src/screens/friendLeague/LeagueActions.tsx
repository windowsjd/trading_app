import React, { useRef } from 'react';
import { Text, View } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import { useAppearance } from '../../theme/appearance';
import ActionPressable from '../../components/common/ActionPressable';
import CTAButton from '../../components/common/CTAButton';
import InlineBottomSheet from '../../components/common/InlineBottomSheet';
import { SheetPortal } from '../../components/common/ScreenSheetHost';
import ErrorNotice from '../../components/states/ErrorNotice';
import WhaleLoader from '../../components/states/WhaleLoader';
import { LEAGUE_COLORS } from './leagueColors';
import LeagueIcon, { type LeagueIconName } from './LeagueIcon';

/** What a sheet is about, kept while it slides away after its owner let go of it. */
export function useLast<T>(value: T | null): T | null {
  const last = useRef(value);
  if (value !== null) last.current = value;
  return value ?? last.current;
}

export type LeagueAction = { key: string; icon: LeagueIconName; label: string; note?: string; danger?: boolean; onPress: () => void };

/** What can be done with a member or a message: one row each, with what it does (10). */
export function ActionRows({ actions, testID }: { actions: readonly LeagueAction[]; testID: string }) {
  const { colors } = useAppearance();
  return (
    <View>
      {actions.map((action) => (
        <ActionPressable key={action.key} testID={`${testID}-${action.key}`} accessibilityRole="button" onPress={action.onPress}
          accessibilityLabel={action.note ? `${action.label}, ${action.note}` : action.label}
          style={{ minHeight: action.note ? 62 : 54, borderRadius: 12, marginHorizontal: -8, paddingHorizontal: 8, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <LeagueIcon name={action.icon} size={22} color={action.danger ? colors.error : colors.text} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ fontSize: 16, lineHeight: 23, fontWeight: '700', color: action.danger ? semantic.error : semantic.text }}>{action.label}</Text>
            {action.note ? <Text style={{ fontSize: 13, lineHeight: 19, color: semantic.secondary }}>{action.note}</Text> : null}
          </View>
        </ActionPressable>
      ))}
    </View>
  );
}

/** One more question before something that cannot be undone (11): 취소 and the action side by side. */
export function LeagueConfirm({ visible, title, message, confirmLabel, danger = true, busy = false, error, onConfirm, onClose, testID }: {
  visible: boolean; title: string; message: string; confirmLabel: string; danger?: boolean; busy?: boolean; error?: unknown;
  onConfirm: () => void; onClose: () => void; testID: string;
}) {
  const { mode } = useAppearance();
  const press = () => { if (!busy) onConfirm(); };
  return (
    <SheetPortal>
      <InlineBottomSheet testID={testID} visible={visible} onClose={onClose} dismissible={!busy}>
        <View style={{ paddingHorizontal: 4 }}>
          <Text accessibilityRole="header" style={{ marginTop: 6, fontSize: 20, lineHeight: 30, fontWeight: '700' }}>{title}</Text>
          <Text style={{ marginTop: 6, fontSize: 15, lineHeight: 24, color: semantic.secondary }}>{message}</Text>
        </View>
        {error ? <ErrorNotice testID={`${testID}-error`} error={error} style={{ paddingHorizontal: 4, fontSize: 13, lineHeight: 19, color: semantic.warning }} /> : null}
        <View style={{ marginTop: 10, paddingHorizontal: 4, flexDirection: 'row', gap: 8 }}>
          <CTAButton testID={`${testID}-cancel`} variant="secondary" label="취소" state={busy ? 'disabled' : 'enabled'} onPress={onClose}
            style={{ flex: 1, borderRadius: 12, borderWidth: 1, borderColor: LEAGUE_COLORS[mode].ahead, backgroundColor: semantic.surface }} />
          {danger ? (
            <ActionPressable testID={`${testID}-confirm`} feedback="button" accessibilityRole="button" accessibilityLabel={confirmLabel}
              accessibilityState={{ busy, disabled: busy }} aria-busy={busy} disabled={busy} onPress={press}
              style={{ flex: 1, minHeight: 52, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: semantic.alert }}>
              {busy ? <WhaleLoader size={22} tone="onAction" /> : <Text style={{ fontSize: 16, lineHeight: 22, fontWeight: '700', color: semantic.onAlert }}>{confirmLabel}</Text>}
            </ActionPressable>
          ) : <CTAButton testID={`${testID}-confirm`} label={confirmLabel} state={busy ? 'loading' : 'enabled'} onPress={press} style={{ flex: 1, borderRadius: 12 }} />}
        </View>
      </InlineBottomSheet>
    </SheetPortal>
  );
}
