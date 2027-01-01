import React from 'react';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { CommunityStackParamList, RankingScreenProps } from '../../app/navigation/types';
import { openLeagueSection } from '../../app/navigation/leagueSections';
import { useLeagueSections } from '../../app/navigation/useLeagueSections';
import FriendLeagueView from '../friendLeague/FriendLeagueView';
import GeneralRankingScreen from '../ranking/GeneralRankingScreen';
import CommunityFeedView from './CommunityFeedView';

/**
 * 리그's root in 초보·일반 모드 (season mode's is LeagueScreen): the general
 * season's ranking, the member's friend leagues — the same ones whichever
 * account is selected — and the community feed. Only the shown section is
 * mounted; its queries keep their cache.
 */
export default function CommunityScreen({ route, navigation }: NativeStackScreenProps<CommunityStackParamList, 'Community'>) {
  const section = openLeagueSection(route.params?.section, useLeagueSections());
  if (section === 'community') return <CommunityFeedView request={route.params} testID="league-community" />;
  if (section === 'friendLeague') {
    return <FriendLeagueView leagueId={route.params?.leagueId} invite={route.params?.invite}
      onSelect={(leagueId, invite) => navigation.setParams({ section, leagueId, invite })} />;
  }
  // The ranking only opens 유저 시즌 요약 and MY › 전적, which both 리그 stacks have under the same names.
  return <GeneralRankingScreen navigation={navigation as unknown as RankingScreenProps['navigation']} />;
}
