import { semantic } from '../../theme/tokens';
import { useAppearance, type AppearancePreference } from '../../theme/appearance';
import type { FinancialColorPreference } from '../../theme/financialColors';
import React from 'react';
import { ScrollView, Text, StyleSheet, Platform, View, useWindowDimensions } from '../../theme/native';
import Svg, { Path } from 'react-native-svg';
import { getScreenContentStyle } from '../../theme/screenLayout';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { MyStackParamList } from '../../app/navigation/types';
import { TEST_IDS } from '../../constants/testIds';
import { isAdminRole } from '../../features/admin/adminRole';
import { useLogout } from '../../features/auth/useLogout';
import { ACCOUNT_INTEGRITY_TITLE } from '../../features/tradingAccount/accountIntegrityGate';
import ActionPressable from '../../components/common/ActionPressable';
import RowChevron from '../../components/common/RowChevron';
import LogoutButton from '../../components/common/LogoutButton';
import SectionSkeleton from '../../components/states/SectionSkeleton';
import ErrorState from '../../components/states/ErrorState';
import { usePendingFriendRequestCount } from '../../features/friends/usePendingFriendRequests';
import { MyProfileOverview, useMyProfileSummary } from './MyScreen';

type MenuRoute = 'Friends' | 'Record' | 'Notices' | 'Inquiry' | 'Settings';

const menus: readonly { route: MenuRoute; title: string; iconPath: string }[] = [
  {
    route: 'Friends',
    title: '친구',
    iconPath: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M22 21v-2a4 4 0 0 0-3-3.87 M16 3.13a4 4 0 0 1 0 7.75',
  },
  {
    route: 'Record',
    title: '전적',
    iconPath: 'M8 5H5v16h14V5h-3 M8 3h8v4H8z M8 11h8 M8 15h5',
  },
  {
    route: 'Notices',
    title: '공지사항',
    iconPath: 'M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9 M13.73 21a2 2 0 0 1-3.46 0',
  },
  {
    route: 'Inquiry',
    title: '문의하기',
    iconPath: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z M8 9h8 M8 13h5',
  },
  {
    route: 'Settings',
    title: '설정',
    iconPath: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
  },
];

const ADMIN_ICON_PATH = 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z';
// One red for both appearances: at least 3:1 against the light (#fcfcfd) and
// dark (#15171c) screen the open rows sit on.
const NEW_REQUEST_DOT = '#F04452';

const APPEARANCE_LABEL: Record<AppearancePreference, string> = {
  light: '라이트',
  dark: '다크',
  system: '시스템',
};

const FINANCIAL_LABEL: Record<FinancialColorPreference, string> = {
  red_blue: '빨강/파랑',
  green_red: '초록/빨강',
};

export default function OverallScreen({
  navigation,
}: NativeStackScreenProps<MyStackParamList, 'Overall'>) {
  const { colors, preference, financialPreference } = useAppearance();
  const { width, fontScale } = useWindowDimensions();
  const stackedMeta = width / fontScale < 300;
  const pendingFriendCount = usePendingFriendRequestCount();
  const profile = useMyProfileSummary();
  const onLogout = useLogout();
  const settingsMeta = `${APPEARANCE_LABEL[preference]} · ${FINANCIAL_LABEL[financialPreference]}`;

  if (profile.integrityFailure) {
    return (
      <View style={styles.screen} testID={TEST_IDS.tradingAccount.integrityError}>
        <ErrorState
          error={profile.integrityFailure.error}
          title={ACCOUNT_INTEGRITY_TITLE}
          message={profile.integrityFailure.message}
          onRetry={profile.integrityFailure.retry}
        />
      </View>
    );
  }

  return (
    <ScrollView
      testID={TEST_IDS.my.screen}
      refreshControl={profile.refresh.refreshControl}
      style={styles.screen}
      contentContainerStyle={styles.content}
    >
      {profile.me ? (
        <MyProfileOverview
          me={profile.me}
          ranking={profile.ranking}
          modeLabel={profile.modeLabel}
          seasonCount={profile.seasonCount}
          badgeCount={profile.badgeCount}
          showsSeasonUi={profile.showsSeasonUi}
          rankingError={profile.rankingQuery.isError ? profile.rankingQuery.error : undefined}
          onOpenRecords={() => navigation.navigate('Record')}
          onOpenBadges={() => navigation.navigate('Badges')}
        />
      ) : profile.meQuery.isError ? (
        <ErrorState
          error={profile.meQuery.error}
          title="내 정보를 불러오지 못했습니다."
          message="잠시 후 다시 시도해주세요."
          onRetry={() => {
            void profile.meQuery.refetch();
            void profile.recordsQuery.refetch();
            void profile.badgesQuery.refetch();
            if (profile.showsSeasonUi) void profile.rankingQuery.refetch();
          }}
        />
      ) : (
        <SectionSkeleton lines={3} />
      )}

      <View style={styles.menuList}>
        {menus.map((menu) => {
          const hasFriendRequests = menu.route === 'Friends' && pendingFriendCount > 0;
          const meta =
            menu.route === 'Friends'
              ? hasFriendRequests
                ? `요청 ${pendingFriendCount}건`
                : null
              : menu.route === 'Record'
                ? profile.seasonCount !== null
                  ? `${profile.seasonCount}개 시즌`
                  : null
                : menu.route === 'Settings'
                  ? settingsMeta
                  : null;
          return (
            <ActionPressable
              key={menu.route}
              testID={`overall-${menu.route}`}
              accessibilityRole="button"
              accessibilityLabel={
                hasFriendRequests
                  ? `${menu.title}, 받은 친구 요청 ${pendingFriendCount}건`
                  : meta
                    ? `${menu.title}, ${meta}`
                    : undefined
              }
              style={styles.row}
              onPress={() => navigation.navigate(menu.route)}
            >
              <View style={styles.leading}>
                <Svg
                  width={20}
                  height={20}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke={colors.secondary}
                  strokeWidth={1.8}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  accessible={false}
                  focusable={false}
                  aria-hidden
                >
                  <Path d={menu.iconPath} />
                </Svg>
                <View style={styles.labelGroup}>
                  <Text style={styles.label}>{menu.title}</Text>
                  {stackedMeta && meta ? (
                    <View style={styles.stackedMetaRow}>
                      {hasFriendRequests ? (
                        <View
                          testID="overall-Friends-request-dot"
                          style={styles.dot}
                          pointerEvents="none"
                          accessibilityElementsHidden
                          importantForAccessibility="no-hide-descendants"
                        />
                      ) : null}
                      <Text
                        testID={`overall-${menu.route}-meta`}
                        style={[styles.meta, styles.metaStacked, hasFriendRequests && styles.metaAlert]}
                      >
                        {meta}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </View>
              <View style={styles.trailing}>
                {!stackedMeta && hasFriendRequests ? (
                  <View
                    testID="overall-Friends-request-dot"
                    style={styles.dot}
                    pointerEvents="none"
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                  />
                ) : null}
                {!stackedMeta && meta ? (
                  <Text
                    testID={`overall-${menu.route}-meta`}
                    style={[styles.meta, hasFriendRequests && styles.metaAlert]}
                  >
                    {meta}
                  </Text>
                ) : null}
                <RowChevron />
              </View>
            </ActionPressable>
          );
        })}

        {profile.me && isAdminRole(profile.me.role) ? (
          <ActionPressable
            testID={TEST_IDS.my.adminConsoleMenu}
            accessibilityRole="button"
            style={styles.row}
            onPress={() => navigation.navigate('AdminConsole')}
          >
            <View style={styles.leading}>
              <Svg
                width={20}
                height={20}
                viewBox="0 0 24 24"
                fill="none"
                stroke={colors.secondary}
                strokeWidth={1.8}
                strokeLinecap="round"
                strokeLinejoin="round"
                accessible={false}
                focusable={false}
                aria-hidden
              >
                <Path d={ADMIN_ICON_PATH} />
              </Svg>
              <Text style={styles.label}>관리자 전용 콘솔</Text>
            </View>
            <View style={styles.trailing}>
              <Text style={styles.meta}>관리자</Text>
              <RowChevron />
            </View>
          </ActionPressable>
        ) : null}
      </View>

      <View style={styles.logoutSlot}>
        <LogoutButton testID={TEST_IDS.my.logoutMenu} onPress={onLogout} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: semantic.screen },
  content: { ...getScreenContentStyle(Platform.OS), paddingHorizontal: 16, paddingTop: 14, paddingBottom: 24, gap: 18 },
  menuList: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: semantic.border },
  row: {
    minHeight: 56,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: semantic.border,
  },
  leading: { flexDirection: 'row', alignItems: 'center', gap: 12, flexGrow: 1, flexShrink: 1, minWidth: 0 },
  labelGroup: { flexShrink: 1, minWidth: 0, gap: 2 },
  label: { fontSize: 16, lineHeight: 22, fontWeight: '600', color: semantic.text, flexShrink: 1 },
  stackedMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap', minWidth: 0 },
  trailing: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 6, flexShrink: 1, minWidth: 0 },
  meta: { fontSize: 13, lineHeight: 18, color: semantic.muted, fontVariant: ['tabular-nums'], textAlign: 'right', flexShrink: 1 },
  metaStacked: { textAlign: 'left' },
  metaAlert: { color: NEW_REQUEST_DOT, fontWeight: '600' },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: NEW_REQUEST_DOT,
  },
  logoutSlot: { paddingTop: 4 },
});
