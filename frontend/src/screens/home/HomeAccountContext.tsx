import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { View, Text, StyleSheet } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { TEST_IDS } from '../../constants/testIds';
import type { TradingAccountDto } from '../../features/tradingAccount/api';
import { getMe } from '../../features/me/api';
import { getRankings, getRankingTier } from '../../features/ranking/api';
import { HomeAccountNotices } from '../../components/tradingAccount/AccountSwitcher';
import ProfileAvatar from '../../components/common/ProfileAvatar';
import SectionSkeleton from '../../components/states/SectionSkeleton';
import InlineEmptyState from '../../components/states/InlineEmptyState';
import ErrorNotice from '../../components/states/ErrorNotice';
import { useAppearance } from '../../theme/appearance';
import { FINAL_RANKING_NOT_QUALIFIED_LABEL } from '../../features/record/seasonFinalResult';
import { getHomeTier } from './tierPresentation';
import TierEmblem from './TierEmblem';

export function useHomeAccountContext(account: TradingAccountDto | null) {
  const season = account?.mode === 'season' ? account.season : null;
  const rankType: 'final' | 'daily' = season?.seasonStatus === 'settled' ? 'final' : 'daily';
  const meQuery = useQuery({
    queryKey: QUERY_KEYS.me, queryFn: getMe, staleTime: 60_000, enabled: !!account,
  });
  const rankingQuery = useQuery({
    queryKey: QUERY_KEYS.ranking.list({
      scope: 'all', seasonId: season?.seasonId ?? null, rankType, limit: 1, offset: 0,
    }),
    queryFn: () => getRankings({ scope: 'all', seasonId: season?.seasonId, rankType, limit: 1, offset: 0 }),
    enabled: !!season?.seasonId,
  });
  return { meQuery, rankingQuery, rankType, hasSeason: account?.mode === 'season', seasonId: season?.seasonId ?? null,
    refreshQueries: [meQuery, { ...rankingQuery, enabled: !!season?.seasonId }] };
}

export type HomeAccountContextData = ReturnType<typeof useHomeAccountContext>;

/** The season ranking row behind Home's tier (never for general/beginner). */
function readSeasonStanding(context: HomeAccountContextData, mode: 'light' | 'dark') {
  const { rankingQuery, rankType, hasSeason, seasonId } = context;
  const loading = !!seasonId && rankingQuery.isLoading;
  const myRanking = !rankingQuery.isError && !loading && seasonId &&
    rankingQuery.data?.state === 'available' && rankingQuery.data.myRanking.state === 'available'
    ? rankingQuery.data.myRanking : null;
  const tier = hasSeason ? getHomeTier(getRankingTier(myRanking, rankType), mode) : null;
  // Settlement's verdict, reported by the ranking API: no final rank or tier exists.
  const notQualified = rankType === 'final' && !rankingQuery.isError && !loading &&
    rankingQuery.data?.myRanking.state === 'unavailable' &&
    rankingQuery.data.myRanking.reason === 'FINAL_RANKING_NOT_QUALIFIED';
  const tierLabel = tier?.name ?? (loading ? '티어 확인 중' : rankingQuery.isError ? '티어 확인 실패'
    : notQualified ? FINAL_RANKING_NOT_QUALIFIED_LABEL : '티어 미정');
  return { tier, tierLabel };
}

/** Home's own profile size (2026-11-07 (3): 32 → 36dp); shared avatars keep theirs. */
export const HOME_PROFILE_AVATAR_SIZE = 36;

/**
 * The profile row under Home's header (2026-11-07): the mode or season title
 * and the change action moved to the header (AccountSwitcher homeHeader), so
 * this is the avatar and nickname on the canvas, then any account or season
 * notice and the ranking read's failure. The rank lives on the 리그 tab; a
 * season account's tier is a compact badge beside the nickname
 * (HomeTierBadge), so the total assets below stay the screen's largest thing.
 * The avatar (36dp) and nickname (18sp, wrapping) are a step larger than
 * elsewhere.
 */
export default function HomeAccountContext({ context }: { context: HomeAccountContextData }) {
  const { meQuery, rankingQuery, hasSeason } = context;
  return (
    <View style={styles.context} testID={TEST_IDS.home.accountContext}>
      {/* The badge follows the name; when the two cannot share the line it moves below, never over the name. */}
      <View style={styles.identity}>
        {meQuery.isLoading ? <View style={styles.flex}><SectionSkeleton lines={1} /></View> : meQuery.data ? (
          <View style={styles.person}>
            <ProfileAvatar profileImageUrl={meQuery.data.profileImageUrl} size={HOME_PROFILE_AVATAR_SIZE} testID="home-profile-avatar" />
            <Text testID={TEST_IDS.home.nickname} style={styles.nickname}>{meQuery.data.nickname}</Text>
          </View>
        ) : <View style={styles.flex}><InlineEmptyState message="사용자 정보를 불러오지 못했습니다." /></View>}
        <HomeTierBadge context={context} />
      </View>
      <HomeAccountNotices />
      {/* The tier still reads this ranking row; its failure keeps its own diagnostic. */}
      {hasSeason && rankingQuery.isError
        ? <ErrorNotice error={rankingQuery.error} message="랭킹 정보를 불러오지 못했습니다." style={styles.notice} /> : null}
    </View>
  );
}

/** The badge's emblem (dp, before the optical scale): one small size on every phone and text size. */
export const HOME_TIER_BADGE_EMBLEM = 22;

/**
 * The season tier as a compact badge beside the nickname: a small emblem in
 * its original proportions and the tier's name, in one pill. Without a known
 * tier the pill keeps a neutral mark and says why (확인 중, 미정, 자격 미충족).
 * Never drawn for general or beginner accounts.
 */
export function HomeTierBadge({ context }: { context: HomeAccountContextData }) {
  const { mode } = useAppearance();
  const { tier, tierLabel } = readSeasonStanding(context, mode);
  if (!context.hasSeason) return null;
  return (
    <View testID="home-tier-badge" style={styles.tier}>
      {tier ? <TierEmblem tier={tier.id} size={HOME_TIER_BADGE_EMBLEM} /> :
        <View testID="home-tier-neutral" style={styles.neutral}
          accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden>
          <Text style={styles.neutralMark}>—</Text>
        </View>}
      <Text testID={TEST_IDS.home.tier} style={styles.tierName} accessibilityLabel={`시즌 티어 ${tierLabel}`}
        accessibilityLiveRegion="polite">{tierLabel}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  // No card: one row on the canvas, 20 below the header (the content's 16 + 4).
  context: { marginTop: 4, gap: 8 },
  flex: { flex: 1, minWidth: 0 },
  identity: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 10, rowGap: 6, minWidth: 0, minHeight: HOME_PROFILE_AVATAR_SIZE },
  // Avatar and name never part: the name shrinks beside the avatar.
  person: { flexDirection: 'row', alignItems: 'center', columnGap: 10, minWidth: 0, flexShrink: 1 },
  // Wraps (never clipped) for a long nickname or a large system font.
  nickname: { flexShrink: 1, minWidth: 0, fontSize: 18, fontWeight: '700', lineHeight: 27 },
  // A pill: the emblem's slot, then the name. The name may wrap inside it at very large text.
  tier: { flexDirection: 'row', alignItems: 'center', columnGap: 6, minHeight: 30, maxWidth: '100%', flexShrink: 1,
    paddingLeft: 8, paddingRight: 12, paddingVertical: 3, borderRadius: 9999, backgroundColor: semantic.raised },
  tierName: { flexShrink: 1, minWidth: 0, fontSize: 13, lineHeight: 18, fontWeight: '700', color: semantic.text },
  neutral: { width: HOME_TIER_BADGE_EMBLEM, height: HOME_TIER_BADGE_EMBLEM, flexShrink: 0, alignItems: 'center', justifyContent: 'center' },
  neutralMark: { fontSize: 13, lineHeight: 18, color: semantic.muted },
  notice: { fontSize: 13, lineHeight: 20, color: semantic.warning },
});
