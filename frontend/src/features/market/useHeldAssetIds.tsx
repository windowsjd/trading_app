import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { isGuestBrowsing } from '../auth/guestBrowsing';
import { useOptionalTradingAccount } from '../tradingAccount/tradingAccountContextRef';
import type { FuturesPositions } from '../futures/api';

const EMPTY_IDS: ReadonlySet<string> = new Set();

/**
 * Returns the active account's currently held spot asset IDs for displaying
 * the '보유중' indicator on market list rows. Keeps MarketScreen's list/search
 * queries decoupled from account mode, and stays inert in guest browsing or
 * when no account is bound.
 */
export function useHeldSpotAssetIds(enabled = true): ReadonlySet<string> {
  const guest = isGuestBrowsing();
  const account = useOptionalTradingAccount();
  const accountId =
    !guest &&
    account &&
    account.selectedAccountId &&
    account.selectedAccount?.id === account.selectedAccountId
      ? account.selectedAccountId
      : null;

  const query = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.holdings(accountId ?? ''),
    queryFn: async () => {
      const [{ getTradingAccountPositions }, { getAccountHoldings }] = await Promise.all([
        import('../tradingAccount/api'),
        import('../tradingAccount/holdings'),
      ]);
      return getAccountHoldings(accountId ?? '', getTradingAccountPositions);
    },
    enabled: enabled && !!accountId,
    staleTime: 30_000,
    retry: false,
  });

  return useMemo(() => {
    if (!accountId || query.data?.tradingAccountId !== accountId) return EMPTY_IDS;
    const ids = new Set<string>();
    for (const position of query.data.positions) {
      if (Number(position.quantity) > 0) ids.add(position.assetId);
    }
    return ids.size > 0 ? ids : EMPTY_IDS;
  }, [accountId, query.data]);
}

/**
 * Returns the active account's currently open futures instrument IDs for
 * displaying the '보유중' indicator on futures market rows.
 */
export function useHeldFuturesInstrumentIds(
  accountId: string | null,
  enabled = true,
  fetchPositions?: (accountId: string | null, signal?: AbortSignal) => Promise<FuturesPositions>,
): ReadonlySet<string> {
  const guest = isGuestBrowsing();
  const activeId = !guest && accountId ? accountId : null;

  const query = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.futures.positions(activeId ?? ''),
    queryFn: ({ signal }) => (fetchPositions ? fetchPositions(activeId, signal) : Promise.reject(new Error('unavailable'))),
    enabled: enabled && !!activeId && typeof fetchPositions === 'function',
    staleTime: 10_000,
    retry: false,
  });

  return useMemo(() => {
    if (!activeId || query.isError || query.data?.tradingAccountId !== activeId) return EMPTY_IDS;
    const ids = new Set<string>();
    for (const position of query.data.positions) {
      if (Number(position.quantity) > 0) ids.add(position.instrumentId);
    }
    return ids.size > 0 ? ids : EMPTY_IDS;
  }, [activeId, query.data, query.isError]);
}
