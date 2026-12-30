import { QUERY_KEYS } from '../../constants/queryKeys.ts';

/**
 * Which cache entries a successful account-scoped mutation refreshes
 * (작업 10 §A-11).
 *
 * Two rules decide every list below.
 *
 * 1. INVALIDATE ONLY THE ACTING ACCOUNT. Each key carries its accountId
 *    immediately after the resource name, so `['tradingAccount','wallets',A]`
 *    matches every one of A's wallet entries and cannot prefix-match B's. A
 *    blanket `QUERY_KEYS.tradingAccount.all` would throw away B's perfectly
 *    good, still-correct cache and make every switch back to B a cold load —
 *    for a mutation that provably could not have changed B's money.
 *
 * 2. DON'T TOUCH SHARED MARKET DATA. Prices, candles, and asset detail are the
 *    same rows for every account and every user. An order changes what the
 *    user OWNS, not what a share is worth, so invalidating market queries here
 *    would refetch data that cannot have changed and, on the asset screen,
 *    replace a live chart with a spinner as a side effect of buying.
 *
 * These take the minimal `invalidateQueries` surface rather than a QueryClient
 * so they can be unit-tested without a React tree or a network client.
 */

export type InvalidatorClient = {
  invalidateQueries: (filters: {
    queryKey: readonly unknown[];
  }) => unknown;
};

type QueryKey = readonly unknown[];

function invalidateAll(client: InvalidatorClient, keys: readonly QueryKey[]) {
  return Promise.all(keys.map((queryKey) => client.invalidateQueries({ queryKey })));
}

/** Wallet balances + ledger for one account. */
function walletKeys(accountId: string): QueryKey[] {
  return [QUERY_KEYS.tradingAccount.walletsAll(accountId)];
}

/** Portfolio overview AND every equity range for one account. */
function portfolioKeys(accountId: string): QueryKey[] {
  return [QUERY_KEYS.tradingAccount.portfolioAll(accountId)];
}

/**
 * After creating an order: holdings, cash, the order itself, and the valuation
 * that depends on all three.
 *
 * Season ranking is refreshed too — a filled order changes the user's own
 * standing, and the leaderboard is season-wide public data with no accountId in
 * its key, so there is no per-account entry to be selective about.
 */
export function invalidateAfterOrderCreate(
  client: InvalidatorClient,
  accountId: string,
  options: { seasonUi?: boolean } = {},
) {
  const keys: QueryKey[] = [
    QUERY_KEYS.tradingAccount.quests(accountId),
    QUERY_KEYS.tradingAccount.ordersAll(accountId),
    // A Conditional BUY/SELL row's state follows its linked order, and a
    // SELL that empties a holding ends the intents on it.
    QUERY_KEYS.tradingAccount.conditionalBuy.all(accountId),
    QUERY_KEYS.tradingAccount.conditionalSell.all(accountId),
    QUERY_KEYS.tradingAccount.protections.all(accountId),
    QUERY_KEYS.tradingAccount.positionsAll(accountId),
    ...walletKeys(accountId),
    ...portfolioKeys(accountId),
    // A general account's season counts what was invested; season mode's
    // eligibility sits under `ranking.all` below.
    QUERY_KEYS.tradingAccount.generalSeason.qualificationAll(accountId),
    // Season history/record lists are keyed by seasonId, not accountId; a new
    // order must appear there too.
    ...(options.seasonUi
      ? [QUERY_KEYS.record.all, QUERY_KEYS.ranking.all]
      : []),
  ];

  return invalidateAll(client, keys);
}

/**
 * After cancelling: the order's status, and the cash its reservation released.
 * Position/protection reads refresh released executable reservations.
 */
export function invalidateAfterOrderCancel(
  client: InvalidatorClient,
  accountId: string,
  options: { seasonUi?: boolean } = {},
) {
  const keys: QueryKey[] = [
    QUERY_KEYS.tradingAccount.quests(accountId),
    QUERY_KEYS.tradingAccount.ordersAll(accountId),
    // A Conditional BUY/SELL row's state follows its linked order, and a
    // SELL that empties a holding ends the intents on it.
    QUERY_KEYS.tradingAccount.conditionalBuy.all(accountId),
    QUERY_KEYS.tradingAccount.conditionalSell.all(accountId),
    QUERY_KEYS.tradingAccount.protections.all(accountId),
    QUERY_KEYS.tradingAccount.positionsAll(accountId),
    ...walletKeys(accountId),
    ...portfolioKeys(accountId),
    ...(options.seasonUi ? [QUERY_KEYS.record.all] : []),
  ];

  return invalidateAll(client, keys);
}

/**
 * After FX: both wallets moved and the KRW valuation of the USD side changed.
 * Positions are untouched — an exchange moves cash between currencies, it does
 * not buy or sell anything.
 */
export function invalidateAfterFx(
  client: InvalidatorClient,
  accountId: string,
  // Accepted and ignored on purpose: every sibling invalidator takes the same
  // options object, and an exchange happens to have nothing season-wide to
  // refresh. Keeping the parameter means the call sites stay uniform.
  _options: { seasonUi?: boolean } = {},
) {
  const keys: QueryKey[] = [
    QUERY_KEYS.tradingAccount.quests(accountId),
    ...walletKeys(accountId),
    ...portfolioKeys(accountId),
    // Nothing season-wide to refresh: an exchange moves cash between two of
    // this account's wallets. The account's own portfolio is invalidated
    // above, and a stored ranking snapshot is not changed by an exchange.

  ];

  return invalidateAll(client, keys);
}

/**
 * Internal cash relocation changes cash/ledger and affected Futures collateral:
 * the Futures screen reads its wallet balance and free collateral with its positions.
 */
export function invalidateAfterWalletTransfer(client: InvalidatorClient, accountId: string, options: { futuresCollateral?: boolean } = {}) {
  return invalidateAll(client, [
    QUERY_KEYS.tradingAccount.quests(accountId),
    ...walletKeys(accountId),
    ...(options.futuresCollateral
      ? [QUERY_KEYS.tradingAccount.futuresCollateral(accountId), QUERY_KEYS.tradingAccount.futures.positions(accountId)]
      : []),
  ]);
}

/** FX fees affect valuation; the internal transfer adds no funding boundary. */
export function invalidateAfterWalletFxTransfer(
  client: InvalidatorClient,
  accountId: string,
  options: { seasonUi?: boolean; futuresCollateral?: boolean } = {},
) {
  return invalidateAll(client, [
    QUERY_KEYS.tradingAccount.quests(accountId),
    ...walletKeys(accountId),
    ...portfolioKeys(accountId),
    ...(options.seasonUi ? [QUERY_KEYS.ranking.all] : []),
    ...(options.futuresCollateral
      ? [
          QUERY_KEYS.tradingAccount.futuresCollateral(accountId),
          QUERY_KEYS.tradingAccount.futures.positions(accountId),
        ]
      : []),
  ]);
}

/**
 * After an ad-reward claim: the claim itself, remaining eligibility, and the
 * cash it granted. General-only, so no season UI is refreshed.
 */
export function invalidateAfterAdRewardClaim(
  client: InvalidatorClient,
  accountId: string,
) {
  const keys: QueryKey[] = [
    QUERY_KEYS.tradingAccount.adRewardsAll(accountId),
    ...walletKeys(accountId),
    ...portfolioKeys(accountId),
  ];

  return invalidateAll(client, keys);
}

/**
 * After a general-account reset (2026-10-20): every wallet moved, emptied
 * holdings' realized PnL restarted, and the portfolio, history chart and ad
 * answers start a new epoch. Orders, conditional orders and Futures views
 * are re-read too, so nothing on screen keeps a pre-reset balance or limit.
 * General-only, so no season UI is refreshed.
 */
export function invalidateAfterAccountReset(
  client: InvalidatorClient,
  accountId: string,
) {
  const keys: QueryKey[] = [
    QUERY_KEYS.tradingAccount.adRewardsAll(accountId),
    ...walletKeys(accountId),
    ...portfolioKeys(accountId),
    QUERY_KEYS.tradingAccount.positionsAll(accountId),
    QUERY_KEYS.tradingAccount.ordersAll(accountId),
    QUERY_KEYS.tradingAccount.conditionalBuy.all(accountId),
    QUERY_KEYS.tradingAccount.conditionalSell.all(accountId),
    QUERY_KEYS.tradingAccount.protections.all(accountId),
    QUERY_KEYS.tradingAccount.entryTpSl.all(accountId),
    QUERY_KEYS.tradingAccount.pendingHistory(accountId),
    QUERY_KEYS.tradingAccount.futures.all(accountId),
    QUERY_KEYS.tradingAccount.futuresCollateral(accountId),
  ];

  return invalidateAll(client, keys);
}

/**
 * After the general season's free reset (2026-12-25): the reset itself, plus
 * the season's own answers — the used count, the new baseline and my rank.
 */
export function invalidateAfterSeasonReset(
  client: InvalidatorClient,
  accountId: string,
) {
  return Promise.all([
    invalidateAfterAccountReset(client, accountId),
    client.invalidateQueries({
      queryKey: QUERY_KEYS.tradingAccount.generalSeason.all(accountId),
    }),
  ]);
}
