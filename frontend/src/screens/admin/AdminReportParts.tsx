import React, { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AppState, StyleSheet, Text, View } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { getApiErrorInfo } from '../../services/api/errorMapper';
import type { MeDto } from '../../features/me/api';
import { isAdminRole } from '../../features/admin/adminRole';
import { REPORT_STATE_LABEL, REPORT_TARGET_LABEL, type AdminReportTargetState, type AdminReportTargetType } from '../../features/admin/reportAdminApi';

/** What a report screen reads with: its cache belongs to `userId`; a refused read goes to `onReadError`. */
export type ReportAccess = { userId: string; onReadError: (error: unknown) => void };

/**
 * Both report screens show their content through this: only to a confirmed
 * administrator, and only until the server refuses a read (403: the role was
 * taken away). Then every report on the device goes — the screen under this
 * one too, whose own next read is refused the same way.
 */
export function AdminReportGate({ children }: { children: (access: ReportAccess) => React.ReactNode }) {
  const queryClient = useQueryClient();
  const me = useQuery<MeDto>({ queryKey: QUERY_KEYS.me, enabled: false }).data;
  const userId = me && isAdminRole(me.role) ? me.id : null;
  const [denied, setDenied] = useState(false);
  const onReadError = useCallback((error: unknown) => { if (getApiErrorInfo(error).status === 403) setDenied(true); }, []);
  const closed = !userId || denied;
  useEffect(() => {
    if (!closed) return;
    void queryClient.resetQueries({ queryKey: QUERY_KEYS.adminReports.all });
    if (denied) void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.me });
  }, [closed, denied, queryClient]);
  if (closed) {
    return (
      <Text testID="admin-reports-blocked" accessibilityLiveRegion="polite" style={styles.blocked}>
        관리자 권한이 확인된 계정에서만 이용할 수 있습니다.
      </Text>
    );
  }
  return <React.Fragment key={userId}>{children({ userId, onReadError })}</React.Fragment>;
}

/**
 * How a report is read: a refused or missing one is not asked for again (only
 * a lost connection or a server fault gets the app's one retry, so a 403 closes
 * the screen at once), and no report outlives its screen in the cache.
 */
export const REPORT_READ_OPTIONS = {
  gcTime: 0,
  retry: (failures: number, error: unknown) => {
    const status = getApiErrorInfo(error).status ?? 0;
    return failures < 1 && !(status >= 400 && status < 500);
  },
};

type ReportNavigation = { isFocused: () => boolean; addListener: (type: 'focus', listener: () => void) => () => void };
type ReportRead = { error: unknown; refetch: (options?: { cancelRefetch?: boolean }) => Promise<unknown> };

/**
 * The server decides again whether this account may read reports each time the
 * screen comes back in front, and when the app returns from the background to
 * it (not after iOS's momentary `inactive`). The read itself is that check: a
 * 403 closes the screens, any other failure keeps what was already read.
 */
export function useReportRevalidation(navigation: ReportNavigation, { error, refetch }: ReportRead, onReadError: ReportAccess['onReadError']) {
  // Before the next paint, so a refused read never shows its old content again.
  useLayoutEffect(() => onReadError(error), [error, onReadError]);
  // The first focus joins the read the mount started.
  useEffect(() => navigation.addListener('focus', () => { void refetch({ cancelRefetch: false }); }), [navigation, refetch]);
  useEffect(() => {
    let left = AppState.currentState === 'background';
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') left = true;
      if (state !== 'active' || !left) return;
      left = false;
      // A screen under another one is read when it is focused again.
      if (navigation.isFocused()) void refetch();
    });
    return () => subscription.remove();
  }, [navigation, refetch]);
}

/** 게시글/댓글 and 정상/삭제/숨김, as the notice list's chips. */
export function ReportChips({ type, state, testID }: { type?: AdminReportTargetType; state: AdminReportTargetState; testID?: string }) {
  return (
    <View style={styles.chips}>
      {type ? <Text style={[styles.chip, styles.chipType]}>{REPORT_TARGET_LABEL[type]}</Text> : null}
      <Text testID={testID} style={[styles.chip, state === 'active' ? styles.chipIdle : styles.chipGone]}>{REPORT_STATE_LABEL[state]}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  blocked: { padding: 24, fontSize: 15, lineHeight: 22, color: semantic.secondary },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, overflow: 'hidden', fontSize: 12, lineHeight: 18, fontWeight: '700' },
  chipType: { backgroundColor: semantic.secondaryActionSurface, color: semantic.secondaryActionForeground },
  chipIdle: { backgroundColor: semantic.raised, color: semantic.text },
  chipGone: { backgroundColor: semantic.errorSurface, color: semantic.error },
});
