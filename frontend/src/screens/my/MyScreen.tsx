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

import { getMe, type MeDto } from '../../features/me/api';
import { isAdminRole } from '../../features/admin/adminRole';
import { useLogout } from '../../features/auth/useLogout';
import { getRankings, getRankingTier } from '../../features/ranking/api';
import { getHomeTierName } from '../home/tierPresentation';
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

/**
 * Account-scoped profile, current-season tier/rank, participated season count,
 * and earned badge count shared by the unified MY hub (`OverallScreen`) and
 * the compatibility `My` route (`MyScreen`).
 */
export function useMyProfileSummary() {
  const { selectedAccount, isLoading: accountsLoading } = useTradingAccount();
  const seasonId = selectedAccount?.season?.seasonId ?? null;
  const showsSeasonUi = selectedAccount?.mode === 'season' && !!seasonId;
  const rankType =
    selectedAccount?.season?.seasonStatus === 'settled' ? 'final' : 'daily';

  const meQuery = useQuery({
    queryKey: QUERY_KEYS.me,
    queryFn: getMe,
  });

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

  // Shared with MyBadgesScreen so MY's badge count covers every settled season page.
  const { query: badgesQuery, badgeCount } = useMySeasonBadges();

  const refresh = usePullToRefresh([
    meQuery,
    recordsQuery,
    badgesQuery,
    { ...rankingQuery, enabled: !accountsLoading && showsSeasonUi },
  ]);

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
    {
      section: '뱃지',
      isError: badgesQuery.isError,
      error: badgesQuery.error,
      retry: () => void badgesQuery.refetch(),
    },
  ]);

  const myRanking =
    rankingQuery.data?.myRanking.state === 'available'
      ? rankingQuery.data.myRanking
      : null;
  const ranking = showsSeasonUi
    ? {
        rank: myRanking ? String(myRanking.rank) : '-',
        tier: getHomeTierName(getRankingTier(myRanking, rankType)) ?? '-',
      }
    : null;
  const seasonCount = recordsQuery.data?.pagination.total ?? null;
  const modeLabel =
    selectedAccount?.mode === 'beginner'
      ? '초보모드'
      : selectedAccount?.mode === 'season'
        ? '시즌모드'
        : '일반모드';

  return {
    accountsLoading,
    showsSeasonUi,
    modeLabel,
    meQuery,
    rankingQuery,
    recordsQuery,
    badgesQuery,
    refresh,
    integrityFailure,
    me: meQuery.data ?? null,
    ranking,
    seasonCount,
    badgeCount,
  };
}

type MyProfileOverviewProps = {
  me: MeDto;
  ranking: { rank: string; tier: string } | null;
  modeLabel: string;
  seasonCount: number | null;
  badgeCount: number | null;
  showsSeasonUi: boolean;
  rankingError?: unknown;
  onOpenRecords?: () => void;
  onOpenBadges: () => void;
};

function renderMyProfileOverview({
  me,
  ranking,
  modeLabel,
  seasonCount,
  badgeCount,
  showsSeasonUi,
  rankingError,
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
        <View testID="my-quick-tier" style={styles.quickCard}>
          <Text style={styles.quickLabel}>{ranking ? '현재 티어' : '투자 모드'}</Text>
          <Text testID="my-quick-tier-value" style={styles.quickValue}>
            {ranking ? ranking.tier : modeLabel}
          </Text>
          <Text testID="my-quick-tier-sub" style={styles.quickSub}>
            {ranking ? (ranking.rank === '-' ? '현재 순위 -' : `현재 순위 #${ranking.rank}`) : '시즌 미참여'}
          </Text>
        </View>
        {onOpenRecords ? (
          <ActionPressable
            testID="my-quick-seasons"
            accessibilityRole="button"
            accessibilityLabel={seasonCount === null ? '참여 시즌 수, 전적 보기' : `참여 시즌 수 ${seasonCount}개, 전적 보기`}
            style={styles.quickCard}
            onPress={onOpenRecords}
          >
            <Text style={styles.quickLabel}>참여 시즌 수</Text>
            <Text testID="my-quick-seasons-value" style={styles.quickValue}>
              {seasonCount === null ? '-' : `${seasonCount}개`}
            </Text>
            <Text style={styles.quickSub}>전적 보기</Text>
          </ActionPressable>
        ) : (
          <View testID="my-quick-seasons" style={styles.quickCard}>
            <Text style={styles.quickLabel}>참여 시즌 수</Text>
            <Text testID="my-quick-seasons-value" style={styles.quickValue}>
              {seasonCount === null ? '-' : `${seasonCount}개`}
            </Text>
            <Text style={styles.quickSub}>누적 참여</Text>
          </View>
        )}
        <ActionPressable
          testID={TEST_IDS.my.badgeMenu}
          accessibilityRole="button"
          accessibilityLabel={badgeCount === null ? '내 뱃지' : `내 뱃지 ${badgeCount}개`}
          style={styles.quickCard}
          onPress={onOpenBadges}
        >
          <Text style={styles.quickLabel}>내 뱃지</Text>
          <Text testID="my-quick-badges-value" style={styles.quickValue}>
            {badgeCount === null ? '-' : `${badgeCount}개`}
          </Text>
          <Text style={styles.quickSub}>보유 뱃지 ›</Text>
        </ActionPressable>
      </View>
      {showsSeasonUi && rankingError ? <AdminDiagnosticPanel error={rankingError} /> : null}
    </View>
  );
}

/**
 * Top MY hub identity header + 3-column quick summary cards (tier/mode,
 * participated season count, and 내 뱃지 shortcut).
 */
export function MyProfileOverview(props: MyProfileOverviewProps) {
  return renderMyProfileOverview(props);
}

export default function MyScreen({ navigation }: Props) {
  const summary = useMyProfileSummary();
  const {
    accountsLoading,
    showsSeasonUi,
    modeLabel,
    meQuery,
    rankingQuery,
    recordsQuery,
    badgesQuery,
    refresh,
    integrityFailure,
    me,
    ranking,
    seasonCount,
    badgeCount,
  } = summary;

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
          if (showsSeasonUi) void rankingQuery.refetch();
          void recordsQuery.refetch();
          void badgesQuery.refetch();
        }}
      >
        {meQuery.isError && recordsQuery.isError ? <AdminDiagnosticPanel error={recordsQuery.error} /> : null}
        {showsSeasonUi && rankingQuery.isError ? <AdminDiagnosticPanel error={rankingQuery.error} /> : null}
      </ErrorState>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView refreshControl={refresh.refreshControl} testID={TEST_IDS.my.screen} contentContainerStyle={styles.content}>
        {renderMyProfileOverview({
          me,
          ranking,
          modeLabel,
          seasonCount,
          badgeCount,
          showsSeasonUi,
          rankingError: rankingQuery.isError ? rankingQuery.error : undefined,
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
