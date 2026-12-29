import Decimal from 'decimal.js';
import { useQuery } from '@tanstack/react-query';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { getPendingProtections } from '../../features/conditional/api';
import { getConditionalBuyOrders } from '../../features/conditional/conditionalBuyApi';
import { getOpenConditionalBuyOrders } from '../../features/conditional/conditionalBuyLists';
import { getConditionalSellOrders } from '../../features/conditional/conditionalSellApi';
import { getOpenConditionalSellOrders } from '../../features/conditional/conditionalSellLists';
import { getAccountEntryTpSlPlans } from '../../features/conditional/entryTpSlApi';
import { getFuturesConditionalEntries, getFuturesLimitOrders, getFuturesPositions } from '../../features/futures/api';
import { getFuturesTpSlSettings } from '../../features/futures/tpSlApi';
import {
  getTradingAccountOrders,
  getTradingAccountPositions,
  getTradingAccountWallets,
  type TradingAccountWalletsDto,
} from '../../features/tradingAccount/api';

const amount = (value: string | null | undefined) => (value && /^-?\d+(\.\d+)?$/u.test(value) ? new Decimal(value) : null);

/** Only the starting balance is there: the KRW securities wallet holds exactly `target`, every other wallet nothing, none of it reserved. */
function holdsOnlyTheStart(wallets: TradingAccountWalletsDto['wallets'], target: string) {
  const start = amount(target);
  let found = 0;
  const clean = wallets.every((wallet) => {
    const balance = amount(wallet.balanceAmount);
    if (!start || !balance || !amount(wallet.reservedAmount)?.isZero()) return false;
    if (wallet.walletScope !== 'securities' || wallet.currencyCode !== 'KRW') return balance.isZero();
    found += 1;
    return balance.eq(start);
  });
  return clean && found === 1;
}

/**
 * Whether 이어가기 and 초기화 would come to exactly the same thing for this
 * account (2026-12-28): it holds the starting balance and nothing else — no
 * holding, position, waiting order, condition or entry plan. Then there is
 * nothing to choose. Every source must have answered: one that cannot be read
 * throws, and the caller shows the choice.
 */
export async function isUntouchedAccount(accountId: string, target: string, signal?: AbortSignal): Promise<boolean> {
  // Almost every account that has traded already differs here: one read, not twelve.
  const { wallets } = await getTradingAccountWallets(accountId);
  if (!holdsOnlyTheStart(wallets, target)) return false;
  const counts = await Promise.all([
    getTradingAccountPositions(accountId, { limit: 1, offset: 0 }).then((page) => page.pagination.total),
    getFuturesPositions(accountId, signal).then((page) => page.positions.length),
    getTradingAccountOrders(accountId, { status: 'submitted', limit: 1, offset: 0 }).then((page) => page.pagination.total),
    getOpenConditionalBuyOrders(accountId, getConditionalBuyOrders, signal).then((page) => page.conditionalOrders.length),
    getOpenConditionalSellOrders(accountId, 'condition', getConditionalSellOrders, signal).then((page) => page.conditionalOrders.length),
    getOpenConditionalSellOrders(accountId, 'protection', getConditionalSellOrders, signal).then((page) => page.conditionalOrders.length),
    getFuturesLimitOrders(accountId, signal).then((page) => page.orders.length),
    getFuturesConditionalEntries(accountId, 'open', signal).then((page) => page.entries.length),
    getFuturesTpSlSettings(accountId, 'open', signal).then((page) => page.settings.length),
    getAccountEntryTpSlPlans(accountId, 'open', signal).then((page) => page.plans.length),
    getPendingProtections(accountId, signal).then((page) => page.groups.length),
  ]);
  return counts.every((count) => count === 0);
}

/**
 * The answer above for one opening of the screen: asked once and kept, so the
 * screen never turns into another one while it is being read. `null` while
 * reading; a read that failed is `false`.
 */
export function useUntouchedAccount({ accountId, seasonId, target, enabled }: {
  accountId: string;
  seasonId: string;
  target: string | null;
  enabled: boolean;
}): boolean | null {
  const query = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.seasonEntryUntouched(accountId, seasonId),
    queryFn: ({ signal }) => isUntouchedAccount(accountId, target ?? '', signal),
    enabled: enabled && target !== null,
    // Decided anew at every opening, never while one is open.
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  });
  if (!enabled || target === null) return false;
  return query.isPending ? null : query.data === true;
}
