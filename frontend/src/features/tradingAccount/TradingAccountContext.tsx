import React, {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PropsWithChildren,
} from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { QUERY_KEYS } from '../../constants/queryKeys';
import { getMe } from '../me/api';
import {
  getTradingAccounts,
  type TradingAccountDto,
  type TradingAccountsDto,
} from './api';
import {
  isSwitchableAccount,
  selectTradingAccountId,
  sortAccountsForDisplay,
  type AccountSelectionReason,
} from './accountSelection';
import {
  getTradingAccountCapabilities,
  nextCapabilityBoundary,
  type TradingAccountCapabilities,
} from './capabilities';
import {
  clearSelectedAccountId,
  readSelectedAccountId,
  writeSelectedAccountId,
} from './selectionStorage';
import {
  TradingAccountContext,
  useOptionalTradingAccount,
} from './tradingAccountContextRef';

export { useOptionalTradingAccount };

/**
 * THE single source of truth for "which trading account is this screen about"
 * (작업 9 §B-1 · §B-2).
 *
 * One small context on top of the react-query cache the app already uses. No
 * new global state library, no store, no reducer: the owned-account list is
 * server state and lives in react-query like every other server read, and the
 * only genuinely client-side fact — the chosen id — is one `useState` plus one
 * AsyncStorage entry.
 *
 * WHAT THIS CONTEXT DELIBERATELY DOES NOT DO
 * ------------------------------------------
 * It never merges, copies, or aggregates data across accounts. Switching is a
 * change of subject, not a combination: a season account and a general account
 * have separate wallets, positions, orders, funding, and return-rate meanings,
 * and any screen that added them together would be inventing a number that
 * exists nowhere in the ledger.
 *
 * It also never creates anything. Selecting an account issues reads only —
 * entering general mode is an explicit POST the user makes elsewhere, and a GET
 * must not conjure an account, a wallet, or a funding grant as a side effect of
 * someone opening a screen.
 */

export type TradingAccountContextValue = {
  historyOnly?: boolean;
  accounts: TradingAccountDto[];
  selectedAccountId: string | null;
  selectedAccount: TradingAccountDto | null;
  capabilities: TradingAccountCapabilities | null;
  selectionReason: AccountSelectionReason;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  isEmpty: boolean;
  /**
   * Why no account could be resolved after loading: the user (`me`) or the
   * account list read failed with nothing cached. Null while either is known.
   */
  accountReadError: unknown;
  /** Reads `me` again when it is missing, then the account list. */
  retryAccountRead: () => void;
  selectAccount: (accountId: string) => void;
  /**
   * Refetches the owned-account list and RESOLVES WITH IT, so a flow that just
   * created an account (season join, general open) can find the new account in
   * the same list the provider now renders from — no second read, no window in
   * which the two disagree.
   */
  refetchAccounts: () => Promise<{ data?: TradingAccountsDto }>;
  /**
   * Called when a request for the selected account came back "not mine":
   * refetch the owned list and let the selection policy land somewhere valid.
   */
  handleSelectedAccountMissing: () => Promise<void>;
};

/**
 * Account context instance lives in `tradingAccountContextRef.ts` so read-only
 * hooks (e.g. market row held indicators) can read it without importing
 * AsyncStorage-backed storage helpers.
 */

export function TradingAccountProvider({ children }: PropsWithChildren) {
  const [capabilityRevision, setCapabilityRevision] = useState(0);
  const queryClient = useQueryClient();
  // Session clear removes the observed /me Query object, then login seeds a
  // new one. QueryObserver does not notify its consumer on cache removal.
  // Follow that identity change so this long-lived provider reattaches, even
  // when no other state update happens between clear and seed. Data updates
  // still use useQuery; no session data or credentials are retained here.
  const readMeQueryIdentity = useCallback(
    () => queryClient.getQueryCache().find({ queryKey: QUERY_KEYS.me, exact: true }), [queryClient],
  );
  useSyncExternalStore(
    useCallback((notify) => queryClient.getQueryCache().subscribe(event => {
      if ((event.type === 'added' || event.type === 'removed') &&
          event.query.queryKey.length === 1 && event.query.queryKey[0] === 'me') notify();
    }), [queryClient]),
    readMeQueryIdentity,
    readMeQueryIdentity,
  );
  const [storedAccountId, setStoredAccountId] = useState<string | null>(null);
  const [storedLoadedForUserId, setStoredLoadedForUserId] = useState<
    string | null
  >(null);
  const [explicitAccountId, setExplicitAccountId] = useState<string | null>(
    null,
  );

  const meQuery = useQuery({
    queryKey: QUERY_KEYS.me,
    queryFn: getMe,
    staleTime: 60_000,
  });
  const userId = meQuery.data?.id ?? null;

  const accountsQuery = useQuery({
    // Keyed by user (작업 11 §3.1): two users on one device never read one
    // another's owned-account list, independently of clear-on-logout timing.
    queryKey: QUERY_KEYS.tradingAccount.list(userId ?? 'anonymous'),
    queryFn: getTradingAccounts,
    enabled: !!userId,
    staleTime: 30_000,
    refetchInterval: (query) => query.state.data?.accounts.some((account) => account.mode === 'season' && (account.season?.seasonStatus === 'active' || account.season?.seasonStatus === 'ended')) ? 30_000 : false,
  });

  const accounts = useMemo(
    () => sortAccountsForDisplay(accountsQuery.data?.accounts ?? []),
    [accountsQuery.data],
  );

  // The persisted choice is loaded once per user. When the user changes, the
  // in-memory selection is dropped FIRST so no render can hand the new user the
  // previous user's accountId (작업 9 §B-2).
  useEffect(() => {
    let cancelled = false;

    if (!userId) {
      setStoredAccountId(null);
      setExplicitAccountId(null);
      setStoredLoadedForUserId(null);
      return;
    }

    if (storedLoadedForUserId === userId) {
      return;
    }

    setExplicitAccountId(null);
    setStoredAccountId(null);

    void readSelectedAccountId(userId).then((value) => {
      if (cancelled) return;
      setStoredAccountId(value);
      setStoredLoadedForUserId(userId);
    });

    return () => {
      cancelled = true;
    };
  }, [userId, storedLoadedForUserId]);

  const selection = useMemo(
    () =>
      selectTradingAccountId(accounts, explicitAccountId ?? storedAccountId),
    [accounts, explicitAccountId, storedAccountId],
  );

  const selectedAccount = useMemo(
    () =>
      accounts.find((account) => account.id === selection.accountId) ?? null,
    [accounts, selection.accountId],
  );
  // The account list can be warm before AsyncStorage resolves on session
  // restore. Treat that preference read as loading so consumers never render
  // the policy fallback account for a frame before the user's choice arrives.
  const selectionIsLoading =
    !!userId && storedLoadedForUserId !== userId;

  const selectAccount = useCallback(
    (accountId: string) => {
      // Switching subjects: cancel the OUTGOING account's in-flight queries so
      // a slow response cannot resolve after the switch and repaint the new
      // account's screen with the old account's numbers (작업 9 §B-4).
      const previousId = selection.accountId;
      if (previousId && previousId !== accountId) {
        void queryClient.cancelQueries({
          queryKey: ['tradingAccount'],
          predicate: (query) => query.queryKey.includes(previousId),
        });
      }

      setExplicitAccountId(accountId);
      if (userId) {
        void writeSelectedAccountId(userId, accountId);
      }
    },
    [queryClient, selection.accountId, userId],
  );

  const previousAccounts = useRef<{ userId: string; ids: string[] } | null>(null);
  useEffect(() => {
    if (!userId || !accountsQuery.data) return;
    const previous = previousAccounts.current;
    previousAccounts.current = { userId, ids: accounts.map((account) => account.id) };
    if (previous?.userId !== userId) return;
    const removed = previous.ids.filter((id) => !accounts.some((account) => account.id === id));
    if (!removed.length) return;
    for (const id of removed) {
      void queryClient.cancelQueries({ queryKey: ['tradingAccount'], predicate: (query) => query.queryKey.includes(id) });
      queryClient.removeQueries({ queryKey: ['tradingAccount'], predicate: (query) => query.queryKey.includes(id) });
    }
    for (const key of [['season'], ['ranking'], ['record']]) void queryClient.resetQueries({ queryKey: key });
    if (removed.includes(explicitAccountId ?? storedAccountId ?? '')) {
      setExplicitAccountId(null);
      setStoredAccountId(null);
      void clearSelectedAccountId(userId);
    }
  }, [accounts, accountsQuery.data, userId, explicitAccountId, storedAccountId, queryClient]);

  const retryAccountRead = useCallback(() => {
    // Without `me` the account list is disabled: it follows once the user is known.
    if (!meQuery.data) void meQuery.refetch();
    else void accountsQuery.refetch();
  }, [accountsQuery, meQuery]);

  const handleSelectedAccountMissing = useCallback(async () => {
    if (userId) {
      await clearSelectedAccountId(userId);
    }
    setExplicitAccountId(null);
    setStoredAccountId(null);
    await accountsQuery.refetch();
  }, [accountsQuery, userId]);

  useEffect(() => {
    const now = Date.now();
    const boundary = nextCapabilityBoundary(selectedAccount, now);
    if (boundary === null) return;
    const timer = setTimeout(
      () => {
        setCapabilityRevision((revision) => revision + 1);
        const cutoff = selectedAccount?.season?.tradingCutoffAt;
        if (cutoff && Date.now() >= Date.parse(cutoff)) {
          for (const key of [['season'], ['ranking'], ['record']]) {
            void queryClient.cancelQueries({ queryKey: key });
            void queryClient.resetQueries({ queryKey: key });
          }
          void handleSelectedAccountMissing();
        }
      },
      Math.min(boundary - now, 2_147_483_647),
    );
    return () => clearTimeout(timer);
  }, [selectedAccount, capabilityRevision, queryClient, handleSelectedAccountMissing]);

  const capabilityNow = Date.now();
  const value = useMemo<TradingAccountContextValue>(
    () => ({
      accounts,
      selectedAccountId: selection.accountId,
      selectedAccount,
      capabilities: getTradingAccountCapabilities(
        selectedAccount,
        capabilityNow,
      ),
      selectionReason: selection.reason,
      isLoading:
        meQuery.isLoading || accountsQuery.isLoading || selectionIsLoading,
      isError: accountsQuery.isError,
      error: accountsQuery.error,
      isEmpty:
        !accountsQuery.isLoading &&
        !selectionIsLoading &&
        selection.accountId === null,
      accountReadError: accountsQuery.isError ? accountsQuery.error
        : meQuery.isError && !meQuery.data ? meQuery.error : null,
      retryAccountRead,
      selectAccount,
      refetchAccounts: accountsQuery.refetch,
      handleSelectedAccountMissing,
    }),
    [
      accounts,
      capabilityNow,
      selection.accountId,
      selection.reason,
      selectedAccount,
      meQuery.isLoading,
      accountsQuery.isLoading,
      selectionIsLoading,
      accountsQuery.isError,
      accountsQuery.error,
      accountsQuery.refetch,
      meQuery.isError,
      meQuery.data,
      meQuery.error,
      retryAccountRead,
      selectAccount,
      handleSelectedAccountMissing,
    ],
  );

  return (
    <TradingAccountContext.Provider value={value}>
      {children}
    </TradingAccountContext.Provider>
  );
}

export function useTradingAccount(): TradingAccountContextValue {
  const value = useContext(TradingAccountContext);

  if (!value) {
    throw new Error(
      'useTradingAccount must be used inside a TradingAccountProvider.',
    );
  }

  return value;
}

/**
 * Everything that must be forgotten when the session ends (작업 9 §B-2).
 *
 * The account list and every account-scoped financial entry are REMOVED, not
 * merely invalidated: an invalidated entry is still readable from the cache
 * while its refetch is in flight, so the next user's first frame could render
 * the previous user's balances. Removal has no such window.
 */
export async function clearTradingAccountSession(
  queryClient: {
    removeQueries: (filters: { queryKey: readonly unknown[] }) => void;
  },
  userId?: string | null,
) {
  queryClient.removeQueries({ queryKey: QUERY_KEYS.tradingAccount.all });
  queryClient.removeQueries({ queryKey: QUERY_KEYS.me });

  if (userId) {
    await clearSelectedAccountId(userId);
  }
}

/** Route-local historical subject: never changes or persists the operating account. */
export function HistoricalAccountProvider({ accountId, children }: PropsWithChildren<{ accountId: string }>) {
  const current = useTradingAccount();
  const account = current.accounts.find(item => item.id === accountId && item.mode === 'season' && !isSwitchableAccount(item)) ?? null;
  const capabilities = getTradingAccountCapabilities(account);
  return <TradingAccountContext.Provider value={{ ...current, historyOnly: true, selectedAccountId: account?.id ?? null,
    selectedAccount: account, capabilities: capabilities ? { ...capabilities, canTrade: false, canQuote: false, canCancelOrder: false, canExchange: false, canClaimAdReward: false } : null, isEmpty: !account }}>
    {children}
  </TradingAccountContext.Provider>;
}
