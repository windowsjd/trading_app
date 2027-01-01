import React, { useCallback, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { RankingScreenProps } from '../../app/navigation/types';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { getGeneralSeasonRankings } from '../../features/generalSeason/api';
import { pickFresherGeneralRanking, standingNote } from '../../features/generalSeason/rules';
import { syncCurrentFromGeneralRanking, useGeneralSeason } from '../../features/generalSeason/useGeneralSeason';
import type { GetRankingsParams, RankingsResponseDto } from '../../features/ranking/api';
import { getSessionGeneration } from '../../services/api/sessionOwnership';
import { RankingView, type RankingSource } from './RankingScreen';

/**
 * 리그 › 랭킹 of a GENERAL account (2026-12-25): the ranking screen over the
 * general season's own leaderboard. Every general account takes part, so
 * there is no join step; the season's rate is the 시즌 수익률.
 */
export default function GeneralRankingScreen({ navigation }: Pick<RankingScreenProps, 'navigation'>) {
  const queryClient = useQueryClient();
  const { accountId, query, current, league } = useGeneralSeason();
  // Between seasons `season` may already be the next one: only a running (or settling) season has a ranking.
  const season = league ? current?.season ?? null : null;
  const seasonId = season?.id;
  const status = season?.status;
  const { refetch } = query;
  const data = useMemo(
    () => (seasonId && status ? { id: seasonId, status, joined: true } : undefined),
    [seasonId, status],
  );
  const read = useCallback(async (params: GetRankingsParams): Promise<RankingsResponseDto> => {
    const requestGeneration = getSessionGeneration();
    const incoming = await getGeneralSeasonRankings(params);
    if (!accountId || params.capturedAt || params.scope !== 'all') return incoming;
    const key = QUERY_KEYS.tradingAccount.generalSeason.ranking(accountId, params);
    const cached = queryClient.getQueryData<RankingsResponseDto>(key);
    const fresh = pickFresherGeneralRanking(cached, incoming);
    syncCurrentFromGeneralRanking(queryClient, accountId, fresh, requestGeneration);
    return fresh;
  }, [accountId, queryClient]);
  const source: RankingSource = {
    generalAccountId: accountId ?? '',
    generalCurrent: current,
    seasonQuery: {
      data,
      isLoading: query.isLoading,
      isFetching: query.isFetching,
      isError: query.isError && !data,
      error: query.error,
      refetch: () => refetch(),
    },
    seasonNotConfigured: !!current && !season,
    read,
    myNote: standingNote(current?.me),
  };
  return <RankingView navigation={navigation} source={source} />;
}
