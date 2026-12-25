import React, { useMemo } from 'react';
import type { RankingScreenProps } from '../../app/navigation/types';
import { getGeneralSeasonRankings } from '../../features/generalSeason/api';
import { standingNote } from '../../features/generalSeason/rules';
import { useGeneralSeason } from '../../features/generalSeason/useGeneralSeason';
import { RankingView, type RankingSource } from './RankingScreen';

/**
 * 리그 › 랭킹 of a GENERAL account (2026-12-25): the ranking screen over the
 * general season's own leaderboard. Every general account takes part, so
 * there is no join step; the season's rate is the 시즌 수익률.
 */
export default function GeneralRankingScreen({ navigation }: Pick<RankingScreenProps, 'navigation'>) {
  const { accountId, query, current } = useGeneralSeason();
  const season = current?.season ?? null;
  const seasonId = season?.id;
  const status = season?.status;
  const { refetch } = query;
  const data = useMemo(
    () => (seasonId && status ? { id: seasonId, status, joined: true } : undefined),
    [seasonId, status],
  );
  const source: RankingSource = {
    generalAccountId: accountId ?? '',
    seasonQuery: {
      data,
      isLoading: query.isLoading,
      isFetching: query.isFetching,
      isError: query.isError && !data,
      error: query.error,
      refetch: () => refetch(),
    },
    seasonNotConfigured: !!current && !season,
    read: getGeneralSeasonRankings,
    myNote: standingNote(current?.me),
  };
  return <RankingView navigation={navigation} source={source} />;
}
