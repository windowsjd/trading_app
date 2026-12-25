import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AppState } from '../../theme/native';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { useTradingAccount } from '../tradingAccount/TradingAccountContext';
import { invalidateAfterAccountReset } from '../tradingAccount/invalidation';
import { getGeneralSeasonCurrent, type GeneralSeasonCurrentDto } from './api';
import { generalSeasonChange, generalSeasonPollMs, isGeneralLeagueOpen } from './rules';

/**
 * The selected GENERAL account's season (2026-12-25). A season or beginner
 * account asks nothing and gets nothing, so the modes never mix. Every
 * screen reads this one cache entry; GeneralSeasonSync keeps it current.
 */
export function useGeneralSeason(pollMs?: (current: GeneralSeasonCurrentDto | undefined) => number | false) {
  const { selectedAccount } = useTradingAccount();
  const accountId = selectedAccount?.mode === 'general' ? selectedAccount.id : null;
  const query = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.generalSeason.current(accountId ?? ''),
    queryFn: ({ signal }) => getGeneralSeasonCurrent(signal),
    enabled: !!accountId,
    staleTime: 30_000,
    refetchInterval: pollMs ? (read) => pollMs(read.state.data) : false,
  });
  const current = accountId ? (query.data ?? null) : null;
  return { accountId, query, current, league: isGeneralLeagueOpen(current) };
}

/**
 * Keeps the general season current while the app runs, once, inside MainTabs:
 * a season that starts, ends or settles, a rank that was still being prepared
 * and a reset the server made all reach the open screens without a restart
 * or a new sign-in. Reads stop in the background; coming back reads at once.
 */
export default function GeneralSeasonSync() {
  const client = useQueryClient();
  const [appActive, setAppActive] = useState(() => AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
  const { accountId, query, current } = useGeneralSeason((data) => (appActive ? generalSeasonPollMs(data, Date.now()) : false));
  const { refetch } = query;

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      setAppActive(state === 'active');
      if (state === 'active' && accountId) void refetch({ cancelRefetch: false });
    });
    return () => subscription.remove();
  }, [accountId, refetch]);

  const last = useRef<{ accountId: string; current: GeneralSeasonCurrentDto } | null>(null);
  useEffect(() => {
    if (!accountId || !current) return;
    const change = generalSeasonChange(last.current?.accountId === accountId ? last.current.current : null, current);
    last.current = { accountId, current };
    if (change.assets) void invalidateAfterAccountReset(client, accountId);
    if (change.season) {
      void client.invalidateQueries({ queryKey: QUERY_KEYS.tradingAccount.generalSeason.rankingAll(accountId) });
      void client.invalidateQueries({ queryKey: QUERY_KEYS.tradingAccount.generalSeason.results });
    }
  }, [accountId, client, current]);

  return null;
}
