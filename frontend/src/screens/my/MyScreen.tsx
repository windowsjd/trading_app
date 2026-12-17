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
import MyProfileEditor from './MyProfileEditor';
import { useQuery } from '@tanstack/react-query';

import type { MyScreenProps } from '../../app/navigation/types';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { TEST_IDS } from '../../constants/testIds';

import { getMe } from '../../features/me/api';
import { isAdminRole } from '../../features/admin/adminRole';
import { useLogout } from '../../features/auth/useLogout';
import { getRankings, getRankingTier } from '../../features/ranking/api';
import { getHomeTierName } from '../home/tierPresentation';
import { getMySeasonRecords } from '../../features/record/api';
import { useTradingAccount } from '../../features/tradingAccount/TradingAccountContext';
import {
  ACCOUNT_INTEGRITY_TITLE,
  findAccountIntegrityFailure,
} from '../../features/tradingAccount/accountIntegrityGate';

import FullPageLoading from '../../components/states/FullPageLoading';
import ErrorState from '../../components/states/ErrorState';
import AdminDiagnosticPanel from '../../components/states/AdminDiagnosticPanel';

type Props = MyScreenProps;

export default function MyScreen({ navigation }: Props) {
  /**
   * Rank and tier are SEASON facts (작업 10 §A-12). A user whose selected
   * account is their general account has neither, and the season dashboard
   * request is about current-season participation they do not have — so it is
   * not issued, and the two rows are not rendered as "-", which would read as
   * "you are unranked" rather than "this does not apply".
   */
  const { selectedAccount, isLoading: accountsLoading } = useTradingAccount();
  const seasonId = selectedAccount?.season?.seasonId ?? null;
  const showsSeasonUi = selectedAccount?.mode === 'season' && !!seasonId;
  const rankType =
    selectedAccount?.season?.seasonStatus === 'settled' ? 'final' : 'daily';

  const meQuery = useQuery({
    queryKey: QUERY_KEYS.me,
    queryFn: getMe,
  });

  /**
   * The rank shown here belongs to the SELECTED account's season, named
   * explicitly (작업 11 §10.1). The season dashboard would have answered for
   * whichever season is current, which is a different season as soon as the
   * user selects a past one — and a rank under the wrong season is worse than
   * no rank.
   */
  const rankingQuery = useQuery({
    queryKey: QUERY_KEYS.ranking.list({
      scope: 'all',
      seasonId,
      rankType,
      limit: 1,
      offset: 0,
    }),
    queryFn: () =>
      getRankings({
        scope: 'all',
        seasonId,
        rankType,
        limit: 1,
        offset: 0,
      }),
    enabled: !accountsLoading && showsSeasonUi,
  });

  const recordsQuery = useQuery({
    queryKey: QUERY_KEYS.record.seasons({ limit: 20, offset: 0 }),
    queryFn: () => getMySeasonRecords({ limit: 20, offset: 0 }),
  });
  const refresh = usePullToRefresh([
    meQuery,
    recordsQuery,
    { ...rankingQuery, enabled: !accountsLoading && showsSeasonUi },
  ]);

  const viewState = useMemo(() => {
    if (
      accountsLoading ||
      meQuery.isLoading ||
      (showsSeasonUi && rankingQuery.isLoading) ||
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
    showsSeasonUi,
    meQuery.isLoading,
    rankingQuery.isLoading,
    recordsQuery.isLoading,
    meQuery.data,
    recordsQuery.data,
  ]);

  // One shared implementation (작업 10 §B-12): it clears the WHOLE query cache,
  // not just the account-scoped keys, so no legacy financial entry survives
  // into the next user's session.
  const onLogout = useLogout();

  if (viewState === 'my_loading') {
    return <FullPageLoading message="내 정보를 불러오는 중입니다." />;
  }

  /**
   * A structural fault behind the rank must not become "-" (작업 12 §3).
   *
   * Rank and tier render as "-" whenever `myRanking` is absent, and that is
   * correct for a user who has not been ranked yet. It is badly wrong for
   * SEASON_RANKING_SCOPE_MISMATCH, which means the ranking row the server found
   * belongs to a different account than the one it was asked about.
   */
  const integrityFailure = findAccountIntegrityFailure([
    {
      section: '순위',
      isError: rankingQuery.isError,
      error: rankingQuery.error,
      retry: () => void rankingQuery.refetch(),
    },
    {
      section: '시즌 기록',
      isError: recordsQuery.isError,
      error: recordsQuery.error,
      retry: () => void recordsQuery.refetch(),
    },
  ]);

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

  if (viewState === 'my_error' || !meQuery.data || !recordsQuery.data) {
    return (
      <ErrorState error={meQuery.isError ? meQuery.error : recordsQuery.error}
        title="내 정보를 불러오지 못했습니다."
        message="잠시 후 다시 시도해주세요."
        onRetry={() => {
          void meQuery.refetch();
          if (showsSeasonUi) void rankingQuery.refetch();
          void recordsQuery.refetch();
        }}
      >
        {meQuery.isError && recordsQuery.isError ? <AdminDiagnosticPanel error={recordsQuery.error} /> : null}
        {showsSeasonUi && rankingQuery.isError ? <AdminDiagnosticPanel error={rankingQuery.error} /> : null}
      </ErrorState>
    );
  }

  const me = meQuery.data;
  const myRanking = rankingQuery.data?.myRanking.state === 'available'
    ? rankingQuery.data.myRanking
    : null;
  const ranking = showsSeasonUi
    ? {
        rank:
          myRanking ? String(myRanking.rank) : '-',
        // The ranking API's code (master) under its shown name (Whale), as on 내 순위.
        tier: getHomeTierName(getRankingTier(myRanking, rankType)) ?? '-',
      }
    : null;
  const seasonCount = recordsQuery.data.pagination.total;

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView refreshControl={refresh.refreshControl} testID={TEST_IDS.my.screen} contentContainerStyle={styles.content}>
        <View style={styles.profile}>
          <View style={styles.identity}>
            <ProfileAvatar profileImageUrl={me.profileImageUrl} size={64} testID="my-profile-avatar" />
            <Text style={styles.title}>{me.nickname}</Text>
          </View>
          {/* Photo and nickname editing under the avatar and nickname they change. */}
          <MyProfileEditor key={me.id} me={me} />
          <Text style={styles.helper}>이메일 {me.email}</Text>
          {ranking ? (
            <>
              <Text style={styles.helper}>현재 등급 {ranking.tier}</Text>
              <Text style={styles.helper}>
                현재 순위 {ranking.rank === '-' ? '-' : `#${ranking.rank}`}
              </Text>
            </>
          ) : (
            <Text style={styles.helper}>
              일반 투자 계정에는 시즌 등급과 순위가 없습니다.
            </Text>
          )}
          <Text style={styles.helper}>참여 시즌 수 {seasonCount}</Text>
          {showsSeasonUi && rankingQuery.isError ? <AdminDiagnosticPanel error={rankingQuery.error} /> : null}
        </View>

        <View style={styles.menu}>
          <ActionPressable
            testID={TEST_IDS.my.badgeMenu}
            accessibilityRole="button"
            style={styles.menuRow}
            onPress={() => navigation.navigate('Badges')}
          >
            <Text style={styles.menuText}>내 뱃지</Text>
            <RowChevron />
          </ActionPressable>

          {/* Admins only, from this successful /me read; a failed or unknown role
              shows nothing. The server re-checks the role on every request. */}
          {isAdminRole(me.role) ? (
            <ActionPressable
              testID={TEST_IDS.my.adminConsoleMenu}
              accessibilityRole="button"
              style={styles.menuRow}
              onPress={() => navigation.navigate('AdminConsole')}
            >
              <Text style={styles.menuText}>관리자 전용 콘솔</Text>
              <RowChevron />
            </ActionPressable>
          ) : null}
        </View>

        {/* The session action stands apart from the rows that open screens. */}
        <LogoutButton testID={TEST_IDS.my.logoutMenu} onPress={onLogout} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: semantic.screen },
  content: { ...getScreenContentStyle(Platform.OS), padding: 16, gap: 24 },
  // The profile sits on the screen; the menu under it is a list of open rows.
  profile: { gap: 10, minWidth: 0 },
  menu: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: semantic.border },
  // A long nickname or email wraps rather than running off the card.
  identity: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  title: { flex: 1, minWidth: 0, fontSize: 22, fontWeight: '700', lineHeight: 30 },
  helper: { fontSize: 14, color: semantic.secondary, lineHeight: 21 },
  menuRow: {
    minHeight: 56,
    paddingVertical: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: semantic.border,
  },
  menuText: { flexShrink: 1, minWidth: 0, fontSize: 16, lineHeight: 24, fontWeight: '600' },
});
