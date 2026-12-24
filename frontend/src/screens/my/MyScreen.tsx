import { usePullToRefresh } from '../../hooks/usePullToRefresh';
import { semantic } from '../../theme/tokens';
import React, { useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  Platform,
} from '../../theme/native';
import { getScreenContentStyle } from '../../theme/screenLayout';
import ProfileAvatar from '../../components/common/ProfileAvatar';
import ActionPressable from '../../components/common/ActionPressable';
import RowChevron from '../../components/common/RowChevron';
import LogoutButton from '../../components/common/LogoutButton';
import AccountSwitcher from '../../components/tradingAccount/AccountSwitcher';
import MyProfileEditor from './MyProfileEditor';
import { useQuery } from '@tanstack/react-query';

import type { MyScreenProps } from '../../app/navigation/types';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { TEST_IDS } from '../../constants/testIds';

import { getMe, type MeDto } from '../../features/me/api';
import { isAdminRole } from '../../features/admin/adminRole';
import { useLogout } from '../../features/auth/useLogout';
import { getMySeasonRecords } from '../../features/record/api';
import { useMySeasonBadges } from './useMySeasonBadges';
import { useTradingAccount } from '../../features/tradingAccount/TradingAccountContext';
import {
  ACCOUNT_INTEGRITY_TITLE,
  findAccountIntegrityFailure,
} from '../../features/tradingAccount/accountIntegrityGate';

import FullPageLoading from '../../components/states/FullPageLoading';
import ErrorState from '../../components/states/ErrorState';
import AdminDiagnosticPanel from '../../components/states/AdminDiagnosticPanel';

type Props = MyScreenProps;

const MODE_LABEL = { beginner: '초보모드', season: '시즌모드', general: '일반모드' } as const;

/**
 * Profile, the selected account's mode, participated season count, and earned
 * badge count shared by the unified MY hub (`OverallScreen`) and the
 * compatibility `My` route (`MyScreen`). Tier and rank are Home's and 랭킹's.
 */
export function useMyProfileSummary() {
  const { selectedAccount, isLoading: accountsLoading } = useTradingAccount();

  const meQuery = useQuery({
    queryKey: QUERY_KEYS.me,
    queryFn: getMe,
  });

  const recordsQuery = useQuery({
    queryKey: QUERY_KEYS.record.seasons({ limit: 20, offset: 0 }),
    queryFn: () => getMySeasonRecords({ limit: 20, offset: 0 }),
  });

  // Shared with MyBadgesScreen so MY's badge count covers every settled season page.
  const { query: badgesQuery, badgeCount } = useMySeasonBadges();

  const refresh = usePullToRefresh([
    meQuery,
    recordsQuery,
    badgesQuery,
  ]);

  const integrityFailure = findAccountIntegrityFailure([
    {
      section: '시즌 기록',
      isError: recordsQuery.isError,
      error: recordsQuery.error,
      retry: () => void recordsQuery.refetch(),
    },
    {
      section: '뱃지',
      isError: badgesQuery.isError,
      error: badgesQuery.error,
      retry: () => void badgesQuery.refetch(),
    },
  ]);

  const seasonCount = recordsQuery.data?.pagination.total ?? null;
  // No account chosen is no mode, never a stand-in one.
  const modeLabel = selectedAccount ? MODE_LABEL[selectedAccount.mode] : null;

  return {
    accountsLoading,
    modeLabel,
    meQuery,
    recordsQuery,
    badgesQuery,
    refresh,
    integrityFailure,
    me: meQuery.data ?? null,
    seasonCount,
    badgeCount,
  };
}

type MyProfileOverviewProps = {
  me: MeDto;
  /** null: no account is selected. */
  modeLabel: string | null;
  seasonCount: number | null;
  badgeCount: number | null;
  onOpenRecords: () => void;
  onOpenBadges: () => void;
};

/** One of the three boxes: what it is, its value, and where its press goes (one › for all three). */
function renderQuickCard({ testID, valueTestID, label, value, action, accessibilityLabel, onPress }: {
  testID: string; valueTestID: string; label: string; value: string; action: string; accessibilityLabel: string;
  onPress: (() => void) | undefined;
}) {
  return (
    <ActionPressable testID={testID} accessibilityRole="button" accessibilityLabel={accessibilityLabel}
      disabled={!onPress} style={styles.quickCard} onPress={onPress}>
      <Text style={styles.quickLabel}>{label}</Text>
      <Text testID={valueTestID} style={styles.quickValue}>{value}</Text>
      <Text testID={`${testID}-action`} style={styles.quickSub}>{`${action} ›`}</Text>
    </ActionPressable>
  );
}

function renderMyProfileOverview({
  me,
  modeLabel,
  seasonCount,
  badgeCount,
  onOpenRecords,
  onOpenBadges,
}: MyProfileOverviewProps) {
  return (
    <View testID="my-profile-overview" style={styles.profile}>
      <View style={styles.identity}>
        <ProfileAvatar profileImageUrl={me.profileImageUrl} size={60} testID="my-profile-avatar" />
        <View style={styles.identityText}>
          <Text style={styles.title}>{me.nickname}</Text>
          <Text style={styles.helper}>{me.email}</Text>
        </View>
      </View>
      {/* Photo and nickname editing under the avatar and nickname they change. */}
      <MyProfileEditor key={me.id} me={me} />
      <View testID="my-quick-cards" style={styles.quickCards}>
        {/* Home's own account sheet and switching rules, opened from this box. */}
        <AccountSwitcher trigger={(onPress) => renderQuickCard({
          testID: 'my-quick-mode', valueTestID: 'my-quick-mode-value', label: '투자 모드', value: modeLabel ?? '-', action: '계정변경',
          accessibilityLabel: modeLabel ? `투자 모드 ${modeLabel}, 계정변경` : '투자 모드, 계정변경', onPress,
        })} />
        {renderQuickCard({
          testID: 'my-quick-seasons', valueTestID: 'my-quick-seasons-value', label: '참여 시즌 수',
          value: seasonCount === null ? '-' : `${seasonCount}개`, action: '전적 보기',
          accessibilityLabel: seasonCount === null ? '참여 시즌 수, 전적 보기' : `참여 시즌 수 ${seasonCount}개, 전적 보기`,
          onPress: onOpenRecords,
        })}
        {renderQuickCard({
          testID: TEST_IDS.my.badgeMenu, valueTestID: 'my-quick-badges-value', label: '내 뱃지',
          value: badgeCount === null ? '-' : `${badgeCount}개`, action: '보유 뱃지',
          accessibilityLabel: badgeCount === null ? '내 뱃지, 보유 뱃지 보기' : `내 뱃지 ${badgeCount}개, 보유 뱃지 보기`,
          onPress: onOpenBadges,
        })}
      </View>
    </View>
  );
}

/**
 * Top MY hub identity header + 3-column quick summary cards (the selected
 * account's mode with 계정변경, participated season count, 내 뱃지).
 */
export function MyProfileOverview(props: MyProfileOverviewProps) {
  return renderMyProfileOverview(props);
}

export default function MyScreen({ navigation }: Props) {
  const summary = useMyProfileSummary();
  const {
    accountsLoading,
    modeLabel,
    meQuery,
    recordsQuery,
    badgesQuery,
    refresh,
    integrityFailure,
    me,
    seasonCount,
    badgeCount,
  } = summary;

  const viewState = useMemo(() => {
    if (
      accountsLoading ||
      meQuery.isLoading ||
      recordsQuery.isLoading
    ) {
      return 'my_loading';
    }
    if (!meQuery.data || !recordsQuery.data) {
      return 'my_error';
    }
    return 'my_ready';
  }, [
    accountsLoading,
    meQuery.isLoading,
    recordsQuery.isLoading,
    meQuery.data,
    recordsQuery.data,
  ]);

  const onLogout = useLogout();

  if (viewState === 'my_loading') {
    return <FullPageLoading message="내 정보를 불러오는 중입니다." />;
  }

  if (integrityFailure) {
    return (
      <View
        style={styles.container}
        testID={TEST_IDS.tradingAccount.integrityError}
      >
        <ErrorState error={integrityFailure.error}
          title={ACCOUNT_INTEGRITY_TITLE}
          message={integrityFailure.message}
          onRetry={integrityFailure.retry}
        />
      </View>
    );
  }

  if (viewState === 'my_error' || !me || !recordsQuery.data) {
    return (
      <ErrorState error={meQuery.isError ? meQuery.error : recordsQuery.error}
        title="내 정보를 불러오지 못했습니다."
        message="잠시 후 다시 시도해주세요."
        onRetry={() => {
          void meQuery.refetch();
          void recordsQuery.refetch();
          void badgesQuery.refetch();
        }}
      >
        {meQuery.isError && recordsQuery.isError ? <AdminDiagnosticPanel error={recordsQuery.error} /> : null}
      </ErrorState>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView refreshControl={refresh.refreshControl} testID={TEST_IDS.my.screen} contentContainerStyle={styles.content}>
        {renderMyProfileOverview({
          me,
          modeLabel,
          seasonCount,
          badgeCount,
          onOpenRecords: () => navigation.navigate('Record'),
          onOpenBadges: () => navigation.navigate('Badges'),
        })}

        {isAdminRole(me.role) ? (
          <View style={styles.menu}>
            <ActionPressable
              testID={TEST_IDS.my.adminConsoleMenu}
              accessibilityRole="button"
              style={styles.menuRow}
              onPress={() => navigation.navigate('AdminConsole')}
            >
              <Text style={styles.menuText}>관리자 전용 콘솔</Text>
              <RowChevron />
            </ActionPressable>
          </View>
        ) : null}

        <LogoutButton testID={TEST_IDS.my.logoutMenu} onPress={onLogout} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: semantic.screen },
  content: { ...getScreenContentStyle(Platform.OS), padding: 16, gap: 20 },
  profile: { gap: 12, minWidth: 0 },
  identity: { flexDirection: 'row', alignItems: 'center', gap: 12, minWidth: 0 },
  identityText: { flex: 1, minWidth: 0, gap: 2 },
  title: { fontSize: 20, fontWeight: '700', lineHeight: 28, color: semantic.text },
  helper: { fontSize: 13, lineHeight: 19, color: semantic.secondary },
  quickCards: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, minWidth: 0 },
  quickCard: {
    flex: 1,
    flexBasis: 84,
    minWidth: 0,
    paddingHorizontal: 10,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: semantic.border,
    backgroundColor: semantic.surface,
    gap: 2,
  },
  quickLabel: { fontSize: 11, lineHeight: 16, color: semantic.muted, fontWeight: '600' },
  quickValue: { fontSize: 16, lineHeight: 22, fontWeight: '700', color: semantic.text, fontVariant: ['tabular-nums'] },
  quickSub: { fontSize: 11, lineHeight: 16, color: semantic.secondary },
  menu: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: semantic.border },
  menuRow: {
    minHeight: 56,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: semantic.border,
  },
  menuText: { flexShrink: 1, minWidth: 0, fontSize: 16, lineHeight: 24, fontWeight: '600' },
});
