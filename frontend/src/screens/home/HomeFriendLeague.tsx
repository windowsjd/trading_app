import React, { useEffect } from 'react';
import Svg, { Path } from 'react-native-svg';
import { useIsFocused } from '@react-navigation/native';
import { Text, useWindowDimensions, View } from '../../theme/native';
import { brandAccent, semantic } from '../../theme/tokens';
import { useAppearance } from '../../theme/appearance';
import { friendLeagueTab } from '../../app/navigation/friendLeagueEntry';
import { useRootNavigation } from '../../app/navigation/navigationHooks';
import ActionPressable from '../../components/common/ActionPressable';
import RowChevron from '../../components/common/RowChevron';
import type { LeagueHomeDto } from '../../features/friendLeague/dto';
import { sparklines } from '../../features/friendLeague/graphLayout';
import { daysLeftText, homeCardTitle } from '../../features/friendLeague/rules';
import { LEAGUE_STALE_MS, useLeagueHome } from '../../features/friendLeague/useFriendLeague';

const SPARK = { width: 72, height: 40, inset: 4 } as const;
/** Narrower than this at the reader's text size, the sentence needs the lines' place. */
const SPARK_ROOM = 230;

/** The card's read, owned by the home screen for its pull to refresh. */
export function useHomeFriendLeague() {
  const focused = useIsFocused();
  const query = useLeagueHome(true);
  const { dataUpdatedAt, refetch } = query;
  useEffect(() => {
    if (focused && dataUpdatedAt && Date.now() - dataUpdatedAt > LEAGUE_STALE_MS) void refetch({ cancelRefetch: false });
    // Only on arriving: Home does not poll it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focused]);
  return { data: query.data, refreshQuery: { isFetching: query.isFetching, refetch: query.refetch } };
}

/**
 * 친구 리그 on the general and beginner home (22): an unopened result first,
 * else the league last looked at, else the invitation to start one. A read
 * that has not answered (or failed) draws nothing: Home never waits for it.
 */
export default function HomeFriendLeague({ data }: { data: LeagueHomeDto | undefined }) {
  const navigation = useRootNavigation();
  const { mode, colors } = useAppearance();
  const { width, fontScale } = useWindowDimensions();
  if (!data) return null;
  const { result, league } = data;
  const [note, title, target] = result ? ['친구 리그', `${result.leagueName} 결과가 나왔어요`, result.leagueId]
    : league ? [league.daysLeft === null ? league.name : `${league.name}\u00a0· ${daysLeftText(league.daysLeft)}`, homeCardTitle(league.headline, league.status), league.leagueId]
      : ['친구 리그', '친구랑 2주 동안 겨뤄보기', undefined];
  const [mine, rival] = result || !league || width / Math.max(1, fontScale) < SPARK_ROOM ? [null, null] : sparklines([league.points, league.rivalPoints], SPARK.width, SPARK.height, SPARK.inset);
  return (
    <ActionPressable testID="home-friend-league" accessibilityRole="button" accessibilityLabel={`${note}, ${title}`}
      onPress={() => navigation.navigate('MainTabs', friendLeagueTab(false, { leagueId: target }))}
      style={{ minHeight: 74, borderRadius: 16, borderWidth: 1, borderColor: semantic.border, backgroundColor: semantic.surface, paddingVertical: 14, paddingHorizontal: 16,
        flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text testID="home-friend-league-note" style={{ fontSize: 13, lineHeight: 19, color: semantic.secondary }}>{note}</Text>
        <Text testID="home-friend-league-title" style={{ fontSize: 16, lineHeight: 24, fontWeight: '700' }}>{title}</Text>
      </View>
      {mine ? (
        <View testID="home-friend-league-lines" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden style={{ flexShrink: 0 }}>
          <Svg width={SPARK.width} height={SPARK.height} viewBox={`0 0 ${SPARK.width} ${SPARK.height}`} fill="none" focusable={false}>
            {rival ? <Path d={rival} stroke={colors.text} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /> : null}
            <Path d={mine} stroke={brandAccent[mode].ink} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
          </Svg>
        </View>
      ) : null}
      <RowChevron />
    </ActionPressable>
  );
}
