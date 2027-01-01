import type { NavigatorScreenParams } from '@react-navigation/native';

import type { MainTabParamList } from './types';

/**
 * 리그 › 친구 리그 of the account in use, on one league when given. `at`
 * changes per entry, so the same league opens again after the member moved to
 * another section; `pop` returns to the tab's own screen under an open post.
 */
export function friendLeagueTab(season: boolean, league: { leagueId?: string; invite?: boolean } = {}): NavigatorScreenParams<MainTabParamList> {
  const params = { section: 'friendLeague' as const, ...league, at: Date.now() };
  return season
    ? { screen: 'RankingTab', params: { screen: 'Ranking', params, pop: true } }
    : { screen: 'CommunityTab', params: { screen: 'Community', params, pop: true } };
}
