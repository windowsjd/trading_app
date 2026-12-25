import React from 'react';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { CommunityStackParamList, RankingScreenProps } from '../../app/navigation/types';
import { useGeneralSeason } from '../../features/generalSeason/useGeneralSeason';
import GeneralRankingScreen from '../ranking/GeneralRankingScreen';
import CommunityFeedView from './CommunityFeedView';

/**
 * The 커뮤니티 tab's root (초보·일반 모드). While a general season runs, the
 * general account's tab is 리그: the season's ranking first, the feed as its
 * second section, as season mode's LeagueScreen. Only the shown section is
 * mounted; its queries keep their cache.
 */
export default function CommunityScreen({ route, navigation }: NativeStackScreenProps<CommunityStackParamList, 'Community'>) {
  const { league } = useGeneralSeason();
  if (!league) return <CommunityFeedView request={route.params} />;
  return route.params?.section === 'community'
    ? <CommunityFeedView request={route.params} testID="league-community" />
    // The ranking only opens 유저 시즌 요약 and MY › 친구, which both 리그 stacks have under the same names.
    : <GeneralRankingScreen navigation={navigation as unknown as RankingScreenProps['navigation']} />;
}
