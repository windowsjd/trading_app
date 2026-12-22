import { useEffect, useMemo, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AppState } from '../../theme/native';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { isGuestBrowsing } from '../auth/guestBrowsing';
import { useOptionalTradingAccount } from '../tradingAccount/tradingAccountContextRef';
import type { FuturesPositions } from '../futures/api';

const EMPTY_IDS: ReadonlySet<string> = new Set();

export type HeldAssetIdsState = {
  ids: ReadonlySet<string>;
  enabled: boolean;
  refetch: () => Promise<unknown>;
};

/** Refreshes active held-state reads once when the app returns to foreground. */
function useRefetchOnForeground(enabled: boolean, refetch: () => Promise<unknown>) {
  const lastState = useRef<string>(AppState?.currentState ?? 'active');
  useEffect(() => {
    if (!enabled || typeof AppState?.addEventListener !== 'function') return undefined;
    lastState.current = AppState.currentState ?? 'active';
    const subscription = AppState.addEventListener('change', (nextState) => {
      const wasActive = lastState.current === 'active';
      lastState.current = nextState;
      if (!wasActive && nextState === 'active') void refetch();
    });
    return () => subscription?.remove();
  }, [enabled, refetch]);
}

/**
 * Returns the active account's currently held spot asset IDs for displaying
 * the '보유중' indicator on market list rows. Keeps MarketScreen's list/search
 * queries decoupled from account mode, stays inert in guest browsing or when
 * no account is bound, and never presents failed/stale reads as confirmed.
 */
export function useHeldSpotAssetIds(enabled = true): HeldAssetIdsState {
  const guest = isGuestBrowsing();
  const account = useOptionalTradingAccount();
  const accountId =
    !guest &&
    account &&
    account.selectedAccountId &&
    account.selectedAccount?.id === account.selectedAccountId
      ? account.selectedAccountId
      : null;
  const active = enabled && !!accountId;

  const query = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.holdings(accountId ?? ''),
    queryFn: async () => {
      const [{ getTradingAccountPositions }, { getAccountHoldings }] = await Promise.all([
        import('../tradingAccount/api'),
        import('../tradingAccount/holdings'),
      ]);
      return getAccountHoldings(accountId ?? '', getTradingAccountPositions);
    },
    enabled: active,
    staleTime: 0,
    refetchOnReconnect: true,
    retry: false,
  });

  useRefetchOnForeground(active, query.refetch);

  const ids = useMemo(() => {
    if (!accountId || query.isError || query.data?.tradingAccountId !== accountId) return EMPTY_IDS;
    const next = new Set<string>();
    for (const position of query.data.positions) {
      if (Number(position.quantity) > 0) next.add(position.assetId);
    }
    return next.size > 0 ? next : EMPTY_IDS;
  }, [accountId, query.data, query.isError]);

  return { ids, enabled: active, refetch: query.refetch };
}

/**
 * Returns the active account's currently open futures instrument IDs for
 * displaying the '보유중' indicator on futures market rows.
 */
export function useHeldFuturesInstrumentIds(
  accountId: string | null,
  enabled = true,
  fetchPositions?: (accountId: string | null, signal?: AbortSignal) => Promise<FuturesPositions>,
): HeldAssetIdsState {
  const guest = isGuestBrowsing();
  const activeId = !guest && accountId ? accountId : null;
  const active = enabled && !!activeId && typeof fetchPositions === 'function';

  const query = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.futures.positions(activeId ?? ''),
    queryFn: ({ signal }) => (fetchPositions ? fetchPositions(activeId, signal) : Promise.reject(new Error('unavailable'))),
    enabled: active,
    staleTime: 0,
    // Liquidations can arrive without a fill event or push. Only watch
    // accounts with open positions, and recover failed reads while visible.
    refetchInterval: (read) => active && (read.state.status === 'error' ||
      read.state.data?.positions.some((position) => Number(position.quantity) > 0))
      ? 30_000 : false,
    refetchOnReconnect: true,
    retry: false,
  });

  useRefetchOnForeground(active, query.refetch);

  const ids = useMemo(() => {
    if (!activeId || query.isError || query.data?.tradingAccountId !== activeId) return EMPTY_IDS;
    const next = new Set<string>();
    for (const position of query.data.positions) {
      if (Number(position.quantity) > 0) next.add(position.instrumentId);
    }
    return next.size > 0 ? next : EMPTY_IDS;
  }, [activeId, query.data, query.isError]);

  return { ids, enabled: active, refetch: query.refetch };
}
