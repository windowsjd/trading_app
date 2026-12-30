import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { AppState } from '../../theme/native';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { isCurrentSession } from '../../services/api/sessionOwnership';
import type { MeDto } from '../me/api';
import type { RankingsResponseDto } from '../ranking/api';
import { useTradingAccount } from '../tradingAccount/TradingAccountContext';
import { invalidateAfterAccountReset } from '../tradingAccount/invalidation';
import { getGeneralSeasonCurrent, getGeneralSeasonResults, type GeneralSeasonCurrentDto } from './api';
import {
  generalRankingSyncAction,
  generalSeasonChange,
  generalSeasonPollMs,
  isGeneralLeagueOpen,
  isGeneralRankingBehindCurrent,
  isSeasonEntryRequired,
  mergeGeneralRankingIntoCurrent,
  pickFresherGeneralSeasonCurrent,
} from './rules';

export const GENERAL_SEASON_STALE_MS = 30_000;

/**
 * The selected GENERAL account's season (2026-12-25). A season or beginner
 * account asks nothing and gets nothing, so the modes never mix. Every
 * screen reads this one cache entry; GeneralSeasonSync keeps it current.
 */
export function useGeneralSeason(pollMs?: (current: GeneralSeasonCurrentDto | undefined) => number | false) {
  const client = useQueryClient();
  const { selectedAccount } = useTradingAccount();
  const accountId = selectedAccount?.mode === 'general' ? selectedAccount.id : null;
  const query = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.generalSeason.current(accountId ?? ''),
    queryFn: async ({ signal }) => {
      const incoming = await getGeneralSeasonCurrent(signal);
      if (!accountId) return incoming;
      const cached = client.getQueryData<GeneralSeasonCurrentDto>(
        QUERY_KEYS.tradingAccount.generalSeason.current(accountId),
      );
      return pickFresherGeneralSeasonCurrent(cached, incoming);
    },
    enabled: !!accountId,
    staleTime: GENERAL_SEASON_STALE_MS,
    refetchInterval: pollMs ? (read) => pollMs(read.state.data) : false,
  });
  const current = accountId ? (query.data ?? null) : null;
  return { accountId, query, current, league: isGeneralLeagueOpen(current) };
}

/**
 * Reflects a fresher `/general-seasons/ranking` (`scope=all`, unpinned)
 * publication back into the general account's `/current` cache so Home does
 * not stay on an earlier rank/tier after visiting the Ranking tab. Only runs
 * for the same session, account and season; never loops on equal snapshots.
 */
export function syncCurrentFromGeneralRanking(
  client: QueryClient,
  accountId: string,
  ranking: RankingsResponseDto,
  sessionGeneration: number,
) {
  if (!accountId || !isCurrentSession(sessionGeneration)) return;
  const currentKey = QUERY_KEYS.tradingAccount.generalSeason.current(accountId);
  const cachedCurrent = client.getQueryData<GeneralSeasonCurrentDto>(currentKey);
  const action = generalRankingSyncAction(cachedCurrent, ranking);
  if (action === 'none') return;
  if (action === 'sync_and_refresh') {
    client.setQueryData<GeneralSeasonCurrentDto>(currentKey, (previous) =>
      previous ? mergeGeneralRankingIntoCurrent(previous, ranking) : previous,
    );
  }
  void client.invalidateQueries({ queryKey: currentKey, exact: true });
}

/**
 * Whether this account still has to choose how to start the running season,
 * from what the app already read — a trading screen starts no read of its
 * own. The server decides again on every command.
 */
export function useSeasonEntryRequired(accountId: string | null | undefined): boolean {
  const { data } = useQuery<GeneralSeasonCurrentDto>({
    queryKey: QUERY_KEYS.tradingAccount.generalSeason.current(accountId ?? ''),
    enabled: false,
  });
  return !!accountId && isSeasonEntryRequired(data);
}

/** While a season of mine is being settled, its result is looked for this often by the screens that list results. */
const RESULTS_POLL_MS = 60_000;

/**
 * My finished general seasons: one read, one cache entry per member for every
 * place that lists them. It follows itself only while a season is being
 * settled; otherwise GeneralSeasonSync refreshes it.
 */
export function useGeneralSeasonResults() {
  const userId = useQuery<MeDto>({ queryKey: QUERY_KEYS.me, enabled: false }).data?.id ?? '';
  return useQuery({
    queryKey: QUERY_KEYS.tradingAccount.generalSeason.results(userId),
    queryFn: ({ signal }) => getGeneralSeasonResults(signal),
    enabled: !!userId,
    staleTime: 60_000,
    refetchInterval: (read) => (read.state.data?.settling.length && AppState.currentState !== 'background' ? RESULTS_POLL_MS : false),
  });
}

/**
 * Keeps the general season current while the app runs, once, inside MainTabs:
 * a season that starts, ends or settles, a rank that was still being prepared
 * and a reset the server made all reach the open screens without a restart
 * or a new sign-in. Reads stop in the background; coming back — or a read
 * that works again after failing — refreshes what may have been missed.
 */
export default function GeneralSeasonSync() {
  const client = useQueryClient();
  const [appActive, setAppActive] = useState(() => AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
  const { accountId, query, current } = useGeneralSeason((data) => (appActive ? generalSeasonPollMs(data, Date.now()) : false));
  const { refetch, isError } = query;

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      setAppActive(state === 'active');
      if (state !== 'active') return;
      if (accountId) void refetch({ cancelRefetch: false });
      // Whichever account is selected: only a screen showing the results reads them now.
      void client.invalidateQueries({ queryKey: QUERY_KEYS.tradingAccount.generalSeason.resultsAll });
    });
    return () => subscription.remove();
  }, [accountId, client, refetch]);

  const last = useRef<{ accountId: string; current: GeneralSeasonCurrentDto } | null>(null);
  const failed = useRef(false);
  useEffect(() => {
    if (!accountId) return;
    if (isError) failed.current = true;
    if (!current || isError) return;
    const change = generalSeasonChange(last.current?.accountId === accountId ? last.current.current : null, current);
    const recovered = failed.current;
    failed.current = false;
    last.current = { accountId, current };
    if (change.assets) void invalidateAfterAccountReset(client, accountId);
    if (change.season || recovered) {
      void client.invalidateQueries({ queryKey: QUERY_KEYS.tradingAccount.generalSeason.rankingAll(accountId) });
      void client.invalidateQueries({ queryKey: QUERY_KEYS.tradingAccount.generalSeason.qualificationAll(accountId) });
      void client.invalidateQueries({ queryKey: QUERY_KEYS.tradingAccount.generalSeason.resultsAll });
    } else if (change.ranking) {
      const season = current.season;
      const publicationKey = season
        ? QUERY_KEYS.tradingAccount.generalSeason.ranking(accountId, {
            scope: 'all',
            seasonId: season.id,
            rankType: season.status === 'settled' ? 'final' : 'daily',
            limit: 3,
            offset: 0,
          })
        : null;
      const cachedPublication = publicationKey
        ? client.getQueryData<RankingsResponseDto>(publicationKey)
        : undefined;
      if (!cachedPublication || isGeneralRankingBehindCurrent(cachedPublication, current)) {
        void client.invalidateQueries({
          queryKey: QUERY_KEYS.tradingAccount.generalSeason.rankingAll(accountId),
          refetchType: 'none',
        });
      }
    }
  }, [accountId, client, current, isError]);

  return null;
}
