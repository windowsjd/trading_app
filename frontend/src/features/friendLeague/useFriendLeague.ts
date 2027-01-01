import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { getMe, type MeDto } from '../me/api';
import { getLeagueAccounts, getLeagueHome, getLeagueOverview, getLeagues } from './api';

/** The server refreshes standings every five minutes; a screen looks again when it is shown after this long. */
export const LEAGUE_STALE_MS = 30_000;
/** While a league stays on screen. The socket's `updated` event usually comes first. */
export const LEAGUE_POLL_MS = 150_000;

/** The signed-in member: every league key is theirs, whichever account is selected. */
export function useLeagueViewer(enabled = true) {
  const query = useQuery<MeDto>({ queryKey: QUERY_KEYS.me, queryFn: getMe, staleTime: 60_000, enabled });
  const { refetch } = query;
  const retry = useCallback(() => { void refetch(); }, [refetch]);
  return { me: query.data ?? null, userId: query.data?.id ?? null, failed: !query.data && query.isError, error: query.error, retry };
}

export function useLeagueList(userId: string | null) {
  return useQuery({
    queryKey: QUERY_KEYS.friendLeague.list(userId ?? ''),
    queryFn: ({ signal }) => getLeagues(signal),
    enabled: !!userId,
    staleTime: LEAGUE_STALE_MS,
  });
}

/** The leagues this account is competing in now; undefined until they are known, and when they cannot be read. */
export function useAccountLeagues(accountId: string, enabled: boolean) {
  const { userId } = useLeagueViewer(enabled);
  const { data } = useLeagueList(enabled ? userId : null);
  return useMemo(() => data?.leagues.filter((league) => league.tradingAccountId === accountId && league.status === 'active'), [accountId, data]);
}

export function useLeagueOverview(userId: string | null, leagueId: string | null, visible: boolean) {
  return useQuery({
    queryKey: QUERY_KEYS.friendLeague.overview(userId ?? '', leagueId ?? ''),
    queryFn: ({ signal }) => getLeagueOverview(leagueId ?? '', signal),
    enabled: !!userId && !!leagueId,
    staleTime: LEAGUE_STALE_MS,
    refetchInterval: visible ? LEAGUE_POLL_MS : false,
  });
}

export function useLeagueAccounts(userId: string | null) {
  return useQuery({
    queryKey: QUERY_KEYS.friendLeague.accounts(userId ?? ''),
    queryFn: ({ signal }) => getLeagueAccounts(signal),
    enabled: !!userId,
    staleTime: 0,
  });
}

export function useLeagueHome(enabled: boolean) {
  const { userId } = useLeagueViewer(enabled);
  return useQuery({
    queryKey: QUERY_KEYS.friendLeague.home(userId ?? ''),
    queryFn: ({ signal }) => getLeagueHome(signal),
    enabled: enabled && !!userId,
    staleTime: LEAGUE_STALE_MS,
  });
}

/** After joining, leaving or restarting: the lists, the home card and that league are read again. */
export function refreshLeagues(client: QueryClient, userId: string | null, leagueId?: string) {
  if (!userId) return;
  void client.invalidateQueries({ queryKey: QUERY_KEYS.friendLeague.list(userId) });
  void client.invalidateQueries({ queryKey: QUERY_KEYS.friendLeague.home(userId) });
  if (leagueId) void client.invalidateQueries({ queryKey: QUERY_KEYS.friendLeague.league(userId, leagueId) });
}

export function useRefreshLeagues(userId: string | null) {
  const client = useQueryClient();
  return useCallback((leagueId?: string) => refreshLeagues(client, userId, leagueId), [client, userId]);
}
