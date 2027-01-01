import type { BeginnerQuestsDto } from '../quest/questProgress';
import { parseWalletTransferResponse, parseWalletFxTransferQuote, parseWalletFxTransferResponse } from '../wallet/walletTransfer.ts';
import { assertDailyEquity } from './dailyEquity.ts';
import { parseBeginnerQuests } from '../quest/questProgress.ts';
import { apiClient } from '../../services/api/client';
import type {
  ApiSuccessResponse,
  AdminDiagnosticDto,
  IsoDateTimeString,
  MoneyString,
  OffsetPagination,
  PercentString,
  SectionState,
} from '../../models/dto/common';
import type {
  FxExecuteDto,
  FxExecuteRequestDto,
  FxQuoteDto,
  FxQuoteRequestDto,
  WalletBalanceDto,
  WalletScope,
  WalletTransactionDto,
  WalletCurrency,
  WalletTransactionDirection,
  WalletTransactionFilter,
  WalletTransactionFiltersDto,
} from '../wallet/api';
import type { PositionItemDto } from '../position/api';
import type { FriendCompletedTrade } from '../ranking/api';
import type {
  CancelOrderDto,
  CreateOrderDto,
  CreateOrderRequestDto,
  OrderQuoteDto,
  OrderQuoteRequestDto,
} from '../order/api';
import { assertAccountScope } from './accountScope';
import { parseWalletLedgerResponse } from '../wallet/transactions';

/**
 * Account-scoped API surface (작업 9).
 *
 * Every financial read below names its `accountId` in the PATH. That is the
 * whole point of the surface: the server stores no "currently selected
 * account" anywhere — no JWT claim, no session, no User column — so a request
 * that does not name an account cannot be about one. Account selection is
 * frontend state, and ownership is re-verified server-side on every call.
 *
 * These are the EXISTING backend routes (작업 4·5·6·7). Nothing here invents an
 * endpoint, and the legacy `/portfolio`, `/wallets`, `/positions`, `/orders`
 * surfaces are left exactly as they are.
 */

export type TradingAccountMode = 'season' | 'general' | 'beginner';
export type TradingAccountStatus = 'active' | 'suspended' | 'closed';
export type ReturnRateMethod = 'cumulative_principal' | 'initial_capital';

export interface TradingAccountSeasonDto {
  seasonId: string;
  seasonName: string;
  displayBadge?: 'beta';
  tradingCutoffAt?: string | null;
  seasonStatus: 'upcoming' | 'active' | 'ended' | 'settled';
  startAt: string;
  endAt: string;
  seasonParticipantId: string;
  participantStatus:
    | 'registered'
    | 'active'
    | 'excluded'
    | 'finished'
    | 'rewarded';
  joinedAt: string;
  /**
   * The owner's first view of this settled season's final result
   * (시즌최종결과); `null` until then. Absent from servers that predate the
   * result screen: unknown, which is never read as "not seen yet".
   */
  finalResultViewedAt?: string | null;
}

export interface TradingAccountDto {
  id: string;
  mode: TradingAccountMode;
  status: TradingAccountStatus;
  initialCapitalKrw: MoneyString;
  openedAt: string;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
  season: TradingAccountSeasonDto | null;
  /** Detail-only, read from the same server policy as executable quotes. */
  feePolicy?: { tradeFeeRate: string; fxFeeRate: string };
}

export interface TradingAccountsDto {
  accounts: TradingAccountDto[];
  /** Legacy server field; availability and selection do not depend on it. */
  beginnerModeEnabled?: boolean;
}

/**
 * `returnRateMethod` is REQUIRED reading, not decoration: a general/beginner
 * account's `returnRate` is investment PnL over the cumulative principal
 * (opening grant + granted ad rewards) — a reward is not profit, but it grows
 * the principal, so the rate may change when one arrives — and a season
 * account's is a plain initial-capital return. Labelling one with the other's
 * meaning misstates the number. The client never recomputes either.
 */
export interface TradingAccountPortfolioSummaryDto {
  totalAssetKrw: MoneyString;
  returnRate: PercentString;
  returnRateMethod: ReturnRateMethod;
  krwCash: MoneyString;
  usdCashKrw: MoneyString;
  assetValueKrw: MoneyString;
  realizedPnlKrw: MoneyString;
  unrealizedPnlKrw: MoneyString;
  futuresUnrealizedPnlUsd?: MoneyString;
  futuresUnrealizedPnlKrw?: MoneyString;
  valuedAt?: string;
  /** general only; `null` on a season account — never 0, which would read as "none received". */
  initialFundingKrw: MoneyString | null;
  cumulativeExternalFundingKrw: MoneyString | null;
  cumulativeAdRewardKrw: MoneyString | null;
  investmentPnlKrw: MoneyString | null;
  /**
   * General/beginner only (2026-10-20): the performance epoch the principal,
   * PnL and rate describe. sequence 0 = since the account opened; n = since
   * the n-th general-account reset (principal restarted at the reset target).
   * Absent from older servers.
   */
  performanceEpoch?: { sequence: number; startedAt: string };
}

export interface TradingAccountAllocationDto {
  state: SectionState;
  cashKrwValue: MoneyString;
  domesticStockValueKrw: MoneyString;
  usStockValueKrw: MoneyString;
  cryptoValueKrw: MoneyString;
  reason?: string;
  message?: string;
}

export interface TradingAccountSectionErrorDto {
  section: string;
  code: string;
  message: string;
  diagnostic?: AdminDiagnosticDto;
}

export interface TradingAccountPortfolioDto {
  tradingAccountId: string;
  mode: TradingAccountMode;
  status: TradingAccountStatus;
  state: 'available' | 'unavailable';
  summary: TradingAccountPortfolioSummaryDto | null;
  /** Settled Season uses immutable final evidence; live summary is null. */
  finalResult?: {
    state: 'available';
    resultSource: 'season_rankings';
    totalAssetKrw: MoneyString;
    returnRate: PercentString;
    returnRateMethod: 'initial_capital';
    rank: number;
    tier: string | null;
    maxDrawdown: PercentString;
    totalFillCount: number;
    reachedReturnAt: string | null;
    endAt: string;
    capturedAt: string;
  } | {
    /**
     * Settled without meeting the final-ranking criteria: the totals are as
     * final as anyone's (stored by settlement beside the verdict), but there
     * is no rank and no tier.
     */
    state: 'not_qualified';
    reason: 'FINAL_RANKING_NOT_QUALIFIED';
    resultSource: 'season_participants';
    totalAssetKrw: MoneyString;
    returnRate: PercentString;
    returnRateMethod: 'initial_capital';
    rank: null;
    tier: null;
    maxDrawdown: PercentString;
    totalFillCount: number;
    reachedReturnAt: null;
    tradedInstrumentCount: number | null;
    recognizedTurnoverKrw: MoneyString | null;
    endAt: string;
    capturedAt: string | null;
  } | { state: 'unavailable'; reason: string };
  allocation: TradingAccountAllocationDto;
  sectionErrors: TradingAccountSectionErrorDto[];
  reason?: string;
  message?: string;
}

export type TradingAccountEquityRange = '1d' | '7d' | '30d' | '90d' | '180d' | '360d' | 'all';

export interface TradingAccountEquityPointDto {
  time: string;
  snapshotDate?: string;
  totalAssetKrw: MoneyString;
  returnRate: PercentString;
  returnRateMethod: ReturnRateMethod;
  cumulativeExternalFundingKrw: MoneyString | null;
  investmentPnlKrw: MoneyString | null;
  snapshotReason?: string;
  externalFundingAmountKrw?: MoneyString | null;
}

export interface TradingAccountEquityDto {
  tradingAccountId: string;
  granularity?: 'daily';
  range: TradingAccountEquityRange;
  returnRateMethod: ReturnRateMethod;
  points: TradingAccountEquityPointDto[];
}

export interface TradingAccountWalletsDto {
  tradingAccountId: string;
  wallets: (WalletBalanceDto & { id: string; walletScope: WalletScope })[];
  summary: {
    totalWallets: number;
    hasKrwWallet: boolean;
    hasUsdWallet: boolean;
  };
}

export interface WalletTransferRequestDto {
  sourceWalletId: string;
  destinationWalletId: string;
  amount: MoneyString;
  idempotencyKey: string;
}

/** Only the existing positions response fields needed by outgoing transfers. */
export interface TradingAccountFuturesCollateralDto {
  tradingAccountId: string;
  evaluatedAt: string;
  collateral: { walletId: string; currencyCode: 'USD'; freeCollateral: MoneyString | null };
}

export async function getTradingAccountFuturesCollateral(accountId: string) {
  const path = accountPath(accountId, '/futures/positions');
  const response = await apiClient.get<ApiSuccessResponse<TradingAccountFuturesCollateralDto>>(path);
  return assertAccountScope(path, accountId, response.data.data);
}

export interface WalletTransferDto {
  tradingAccountId: string;
  transferId: string;
  currencyCode: 'USD';
  amount: MoneyString;
  executedAt: string;
  source: { walletId: string; walletScope: WalletScope; balanceAfter: MoneyString; availableAfter: MoneyString };
  destination: { walletId: string; walletScope: WalletScope; balanceAfter: MoneyString; availableAfter: MoneyString };
}

export async function transferTradingAccountWallets(accountId: string, body: WalletTransferRequestDto) {
  const response = await apiClient.post<ApiSuccessResponse<WalletTransferDto>>(accountPath(accountId, '/wallet-transfers'), body);
  const payload = assertAccountScope(accountPath(accountId, '/wallet-transfers'), accountId, response.data.data);
  return parseWalletTransferResponse(payload, accountId, body);
}

export type WalletFxTransferQuoteRequestDto = Omit<WalletTransferRequestDto, 'idempotencyKey'>;
export interface WalletFxTransferQuoteDto extends FxQuoteDto {
  tradingAccountId: string;
  sourceWalletId: string;
  destinationWalletId: string;
}
export interface WalletFxTransferDto {
  commandId: string;
  tradingAccountId: string;
  quoteId: string;
  executedAt: string;
  sourceAmount: string;
  receivedAmount: string;
  source: WalletTransferDto['source'] & { currencyCode: WalletCurrency };
  destination: WalletTransferDto['destination'] & { currencyCode: WalletCurrency };
  fx: FxExecuteDto;
  transferId: string;
}

export async function quoteTradingAccountWalletTransfer(accountId: string, body: WalletFxTransferQuoteRequestDto, sourceCurrency: WalletCurrency) {
  const response = await apiClient.post<ApiSuccessResponse<WalletFxTransferQuoteDto>>(accountPath(accountId, '/wallet-transfers/quote'), body);
  return parseWalletFxTransferQuote(response.data.data, accountId, body, sourceCurrency);
}

export async function executeTradingAccountWalletTransfer(accountId: string, quote: WalletFxTransferQuoteDto, idempotencyKey: string) {
  const response = await apiClient.post<ApiSuccessResponse<WalletFxTransferDto>>(accountPath(accountId, '/wallet-transfers/execute'), { quoteId: quote.quoteId, idempotencyKey });
  return parseWalletFxTransferResponse(response.data.data, accountId, quote);
}

export interface TradingAccountPositionsDto {
  state: SectionState;
  tradingAccountId: string;
  filters?: Record<string, unknown>;
  pagination: OffsetPagination;
  positions: PositionItemDto[];
  summary?: Record<string, unknown> | null;
  valuationErrors?: TradingAccountSectionErrorDto[];
}

export interface TradingAccountOrdersDto {
  state: SectionState;
  tradingAccountId: string;
  filters?: Record<string, unknown>;
  pagination: OffsetPagination;
  orders: Array<Record<string, unknown>>;
}

/** GET .../ad-rewards/eligibility — advisory; the claim re-checks everything. */
export interface AdRewardEligibilityDto {
  tradingAccountId: string;
  /** AD_REWARD_ENABLED on the server (false = the default). */
  enabled: boolean;
  provider: string | null;
  eligible: boolean;
  /** AD_REWARD_DISABLED, AD_REWARD_PROVIDER_UNAVAILABLE, TRADING_ACCOUNT_NOT_ACTIVE, a daily limit or cooldown. */
  reason: string | null;
  rewardAmountKrw: MoneyString | null;
  grantedCountToday: number;
  grantedAmountTodayKrw: MoneyString;
  /** null: that daily cap is configured `unlimited` (2026-11-07), never "0 left". */
  remainingCountToday: number | null;
  remainingAmountTodayKrw: MoneyString | null;
  nextEligibleAt: string | null;
}

/** What still holds a general account (2026-10-20, account-reset blockers). */
export type GeneralAccountResetBlocker =
  | 'SPOT_HOLDINGS'
  | 'FUTURES_POSITIONS'
  | 'OPEN_ORDERS'
  | 'ACTIVE_CONDITIONAL_ORDERS'
  | 'RESERVED_FUNDS';

/** GET .../account-reset/eligibility — advisory; the reset re-checks under the account lock. */
export interface AccountResetEligibilityDto {
  tradingAccountId: string;
  enabled: boolean;
  provider: string | null;
  eligible: boolean;
  /** As above, plus GENERAL_ACCOUNT_RESET_BLOCKED while something is held. */
  reason: string | null;
  blockers: GeneralAccountResetBlocker[];
  /** Securities KRW after a reset (every USD wallet goes to 0). */
  targetKrwBalance: MoneyString;
  resetCount: number;
  lastResetAt: string | null;
}

function accountPath(accountId: string, suffix = '') {
  return `/trading-accounts/${encodeURIComponent(accountId)}${suffix}`;
}

export async function getTradingAccounts() {
  const response =
    await apiClient.get<ApiSuccessResponse<TradingAccountsDto>>(
      '/trading-accounts',
    );

  return response.data.data;
}

export interface OpenGeneralAccountDto {
  /** true only for the call that actually opened it; a replay answers false. */
  created: boolean;
  account: TradingAccountDto;
  wallets: WalletBalanceDto[];
}

/**
 * Opens the user's general account — the ONE place the app creates one
 * (작업 11 §3.3).
 *
 * A POST, always, and only from an explicit user action. Opening an account
 * grants starting capital and writes wallets and a ledger row; a screen that
 * did this on mount would hand out capital to anyone who scrolled past it, and
 * a GET that creates money is indistinguishable from a bug the first time it is
 * retried. The server is idempotent (one general account per user, `created`
 * tells the first open from a replay), so a double tap costs nothing.
 */
export async function openGeneralAccount() {
  const response = await apiClient.post<
    ApiSuccessResponse<OpenGeneralAccountDto>
  >('/trading-accounts/general');

  return response.data.data;
}

export async function openBeginnerAccount() {
  const response = await apiClient.post<ApiSuccessResponse<OpenGeneralAccountDto>>(
    '/trading-accounts/beginner',
  );
  return response.data.data;
}

/** Beginner QUEST 01/02 progress; read-only and proven by this account's ledger. */
export async function getBeginnerQuestProgress(accountId: string) {
  const response = await apiClient.get<ApiSuccessResponse<unknown>>(
    accountPath(accountId, '/quests'),
  );
  const payload = assertAccountScope(
    'GET /trading-accounts/:accountId/quests',
    accountId,
    response.data.data,
  );
  return parseBeginnerQuests(payload, accountId);
}

export async function getTradingAccount(accountId: string) {
  const response = await apiClient.get<ApiSuccessResponse<TradingAccountDto>>(
    accountPath(accountId),
  );

  // The detail payload identifies itself with `id`, not `tradingAccountId`, so
  // it is cross-checked here rather than through the shared helper.
  return assertAccountScope(
    'GET /trading-accounts/:accountId',
    accountId,
    { ...response.data.data, tradingAccountId: response.data.data.id },
  ) as TradingAccountDto;
}

export async function getTradingAccountPortfolio(accountId: string) {
  const response = await apiClient.get<
    ApiSuccessResponse<TradingAccountPortfolioDto>
  >(accountPath(accountId, '/portfolio'));

  return assertAccountScope(
    'GET /trading-accounts/:accountId/portfolio',
    accountId,
    response.data.data,
  );
}

export async function getTradingAccountEquity(
  accountId: string,
  range: TradingAccountEquityRange,
  granularity?: 'daily',
) {
  const response = await apiClient.get<
    ApiSuccessResponse<TradingAccountEquityDto>
  >(accountPath(accountId, '/portfolio/equity'), {
    params: { range, ...(granularity ? { granularity } : {}) },
  });

  const data = assertAccountScope(
    'GET /trading-accounts/:accountId/portfolio/equity',
    accountId,
    response.data.data,
  );
  return granularity === 'daily' ? assertDailyEquity(data, range, accountId) : data;
}

export async function getTradingAccountWallets(accountId: string) {
  const response = await apiClient.get<
    ApiSuccessResponse<TradingAccountWalletsDto>
  >(accountPath(accountId, '/wallets'));

  return assertAccountScope(
    'GET /trading-accounts/:accountId/wallets',
    accountId,
    response.data.data,
  );
}

export interface TradingAccountWalletTransactionsDto {
  tradingAccountId: string;
  filters: WalletTransactionFiltersDto;
  transactions: WalletTransactionDto[];
  pagination: OffsetPagination;
}

export interface TradingAccountWalletTransactionsParams {
  currency?: WalletCurrency;
  walletScope?: WalletScope;
  walletId?: string;
  direction?: WalletTransactionDirection;
  txType?: WalletTransactionFilter;
  fromDate?: string;
  toDate?: string;
  includeInitialGrant?: boolean;
  limit?: number;
  offset?: number;
}

export async function getTradingAccountWalletTransactions(
  accountId: string,
  params: TradingAccountWalletTransactionsParams = {},
) {
  const response = await apiClient.get<
    ApiSuccessResponse<TradingAccountWalletTransactionsDto>
  >(accountPath(accountId, '/wallet-transactions'), {
    params: {
      ...(params.currency ? { currency: params.currency } : {}),
      ...(params.walletScope ? { walletScope: params.walletScope } : {}),
      ...(params.walletId ? { walletId: params.walletId } : {}),
      ...(params.direction ? { direction: params.direction } : {}),
      ...(params.txType ? { txType: params.txType } : {}),
      ...(params.fromDate ? { fromDate: params.fromDate } : {}),
      ...(params.toDate ? { toDate: params.toDate } : {}),
      ...(params.includeInitialGrant !== undefined
        ? { includeInitialGrant: params.includeInitialGrant ? 'true' : 'false' }
        : {}),
      limit: params.limit ?? 20,
      offset: params.offset ?? 0,
    },
  });

  const data = assertAccountScope(
    'GET /trading-accounts/:accountId/wallet-transactions',
    accountId,
    response.data.data,
  );
  return parseWalletLedgerResponse(data, accountId, params);
}

export interface TradingAccountPositionsParams {
  assetType?: string;
  assetId?: string;
  limit?: number;
  offset?: number;
}

export async function getTradingAccountPositions(
  accountId: string,
  params: TradingAccountPositionsParams = {},
) {
  const response = await apiClient.get<
    ApiSuccessResponse<TradingAccountPositionsDto>
  >(accountPath(accountId, '/positions'), {
    params: {
      ...(params.assetType ? { assetType: params.assetType } : {}),
      ...(params.assetId ? { assetId: params.assetId } : {}),
      limit: params.limit ?? 20,
      offset: params.offset ?? 0,
    },
  });

  return assertAccountScope(
    'GET /trading-accounts/:accountId/positions',
    accountId,
    response.data.data,
  );
}

/**
 * The one position this screen is about, from an account-scoped read.
 *
 * Kept next to the request rather than reusing the legacy
 * `getPositionForAsset` so there is no shape in which a legacy
 * (current-participant) positions response can be fed to an account-scoped
 * screen (작업 10 §A-3).
 */
export function findAccountPosition(
  positions: TradingAccountPositionsDto | null | undefined,
  assetId: string,
): PositionItemDto | null {
  return (
    positions?.positions.find((position) => position.assetId === assetId) ?? null
  );
}

export function getAccountPositionQuantity(
  positions: TradingAccountPositionsDto | null | undefined,
  assetId: string,
) {
  return findAccountPosition(positions, assetId)?.quantity ?? '0';
}

/**
 * What a new sell can use now (holding − other orders' reservations), as the
 * server reports it; null when an older server did not say.
 */
export function getAccountPositionAvailableQuantity(
  positions: TradingAccountPositionsDto | null | undefined,
  assetId: string,
) {
  const position = findAccountPosition(positions, assetId);
  return position ? position.availableQuantity ?? null : '0';
}

export interface TradingAccountOrdersParams {
  status?: string;
  side?: string;
  assetId?: string;
  limit?: number;
  offset?: number;
}

export async function getTradingAccountOrders(
  accountId: string,
  params: TradingAccountOrdersParams = {},
) {
  const response = await apiClient.get<
    ApiSuccessResponse<TradingAccountOrdersDto>
  >(accountPath(accountId, '/orders'), {
    params: {
      ...(params.status ? { status: params.status } : {}),
      ...(params.side ? { side: params.side } : {}),
      ...(params.assetId ? { assetId: params.assetId } : {}),
      limit: params.limit ?? 20,
      offset: params.offset ?? 0,
    },
  });

  return assertAccountScope(
    'GET /trading-accounts/:accountId/orders',
    accountId,
    response.data.data,
  );
}

export interface TradingAccountOrderDetailDto {
  order: Record<string, unknown>;
  execution?: Record<string, unknown> | null;
  tradingAccountId?: string;
}

export async function getTradingAccountOrder(
  accountId: string,
  orderId: string,
) {
  const response = await apiClient.get<
    ApiSuccessResponse<TradingAccountOrderDetailDto>
  >(accountPath(accountId, `/orders/${encodeURIComponent(orderId)}`));

  return assertAccountScope(
    'GET /trading-accounts/:accountId/orders/:orderId',
    accountId,
    response.data.data,
  );
}

/**
 * Server create gates for limit and LOC orders (read-only). The client never
 * mirrors an operations flag; quote/create still decide every order.
 */
export interface TradingAccountOrderCapabilitiesDto {
  tradingAccountId: string;
  limitOrder: {
    enabled: boolean;
    autoExecutionEnabled: boolean;
    /** Markets whose limit orders also fill in pre-market/after-hours ('US'). Absent on an older server. */
    extendedHoursMarkets?: string[];
  };
  limitOnClose: {
    enabled: boolean;
    markets: string[];
    sides: string[];
    attachedProtection: boolean;
  };
  /** LOC SELL (own flag). Absent on an older server: treat as unavailable. */
  limitOnCloseSell?: { enabled: boolean; markets: string[] };
}

export async function getTradingAccountOrderCapabilities(
  accountId: string,
  signal?: AbortSignal,
) {
  const response = await apiClient.get<
    ApiSuccessResponse<TradingAccountOrderCapabilitiesDto>
  >(accountPath(accountId, '/order-capabilities'), { signal });

  return assertAccountScope(
    'GET /trading-accounts/:accountId/order-capabilities',
    accountId,
    response.data.data,
  );
}

export async function getAdRewardEligibility(accountId: string) {
  const response = await apiClient.get<
    ApiSuccessResponse<AdRewardEligibilityDto>
  >(accountPath(accountId, '/ad-rewards/eligibility'));

  return assertAccountScope(
    'GET /trading-accounts/:accountId/ad-rewards/eligibility',
    accountId,
    response.data.data,
  );
}

export async function getAccountResetEligibility(accountId: string) {
  const response = await apiClient.get<
    ApiSuccessResponse<AccountResetEligibilityDto>
  >(accountPath(accountId, '/account-reset/eligibility'));

  return assertAccountScope(
    'GET /trading-accounts/:accountId/account-reset/eligibility',
    accountId,
    response.data.data,
  );
}

export async function getAdRewardClaims(
  accountId: string,
  params: { limit?: number; offset?: number } = {},
) {
  const response = await apiClient.get<
    ApiSuccessResponse<{
      tradingAccountId: string;
      claims: Array<Record<string, unknown>>;
      pagination: OffsetPagination;
    }>
  >(accountPath(accountId, '/ad-rewards/claims'), {
    params: { limit: params.limit ?? 20, offset: params.offset ?? 0 },
  });

  return assertAccountScope(
    'GET /trading-accounts/:accountId/ad-rewards/claims',
    accountId,
    response.data.data,
  );
}

/* ------------------------------------------------------------------------ *
 * Account-scoped MUTATIONS (작업 10 §A-11)
 *
 * These are the existing 작업 4·5·6 routes; nothing here invents an endpoint.
 * Each takes the accountId as its FIRST argument rather than reading a
 * selected account from context, so the account a mutation acts on is decided
 * by the caller at the moment the flow started — not by whatever happens to be
 * selected when the request finally goes out. That distinction is the whole
 * protection against a switch mid-flow moving a user's money in the wrong
 * account.
 *
 * The request bodies are identical to the legacy surfaces (same service cores
 * server-side); only the path differs.
 * ------------------------------------------------------------------------ */

export async function quoteTradingAccountOrder(
  accountId: string,
  payload: OrderQuoteRequestDto,
) {
  const response = await apiClient.post<ApiSuccessResponse<OrderQuoteDto>>(
    accountPath(accountId, '/orders/quote'),
    payload,
  );

  return assertAccountScope(
    'POST /trading-accounts/:accountId/orders/quote',
    accountId,
    response.data.data,
  );
}

export async function createTradingAccountOrder(
  accountId: string,
  payload: CreateOrderRequestDto,
) {
  const response = await apiClient.post<ApiSuccessResponse<CreateOrderDto>>(
    accountPath(accountId, '/orders'),
    payload,
  );

  return assertAccountScope(
    'POST /trading-accounts/:accountId/orders',
    accountId,
    response.data.data,
  );
}

/**
 * Cancel releases a reservation, so the backend deliberately allows it on
 * suspended and closed accounts too — blocking it client-side would strand a
 * user's own money behind a screen they can still read.
 */
/**
 * 설정 변경 (docs/pending-order-modification-contract.md): one in-place change
 * of a pending order or setting. The server applies it atomically under the
 * same locks as its fill or trigger; `expectedRevision` is the revision the
 * user changed from, and a retry with the same key replays the committed
 * change instead of applying it twice.
 */
const PENDING_MODIFY_ROUTE: Record<import('../order/pendingItems').PendingModifyKind, string> = {
  spot_order: 'orders',
  conditional_buy: 'conditional-buy-orders',
  conditional_sell: 'conditional-sell-orders',
  futures_limit_order: 'futures/limit-orders',
  futures_conditional_entry: 'futures/conditional-entries',
  futures_tp_sl: 'futures/tp-sl-settings',
  entry_tp_sl_plan: 'entry-tp-sl-plans',
};

export type PendingModifyBody = { idempotencyKey: string; expectedRevision: number } & Record<string, string | number>;

export async function modifyPendingOrder(
  accountId: string,
  target: { kind: import('../order/pendingItems').PendingModifyKind; id: string },
  body: PendingModifyBody,
) {
  const route = PENDING_MODIFY_ROUTE[target.kind];
  const response = await apiClient.post<ApiSuccessResponse<{ tradingAccountId: string; duplicate?: boolean }>>(
    accountPath(accountId, `/${route}/${encodeURIComponent(target.id)}/modify`),
    body,
  );
  return assertAccountScope(`POST /trading-accounts/:accountId/${route}/:id/modify`, accountId, response.data.data);
}

/**
 * 대기주문 발동·체결 알림: the account's confirmed fills and met conditions
 * since `after` (the server's own `serverTime` from the last read). Without
 * `after` only the cursor comes back, so a first read never replays history.
 */
export async function getPendingOrderEvents(accountId: string, after: string | null, signal?: AbortSignal) {
  const response = await apiClient.get<ApiSuccessResponse<import('../order/pendingEvents').PendingOrderEventsDto>>(
    accountPath(accountId, '/pending-order-events'),
    { params: after ? { after } : undefined, signal },
  );
  return assertAccountScope('GET /trading-accounts/:accountId/pending-order-events', accountId, response.data.data);
}

export async function cancelTradingAccountOrder(
  accountId: string,
  orderId: string,
) {
  const response = await apiClient.post<ApiSuccessResponse<CancelOrderDto>>(
    accountPath(accountId, `/orders/${encodeURIComponent(orderId)}/cancel`),
  );

  return assertAccountScope(
    'POST /trading-accounts/:accountId/orders/:orderId/cancel',
    accountId,
    response.data.data,
  );
}

export async function quoteTradingAccountFx(
  accountId: string,
  payload: FxQuoteRequestDto,
) {
  const response = await apiClient.post<ApiSuccessResponse<FxQuoteDto>>(
    accountPath(accountId, '/fx/quote'),
    payload,
  );

  return assertAccountScope(
    'POST /trading-accounts/:accountId/fx/quote',
    accountId,
    response.data.data,
  );
}

export async function executeTradingAccountFx(
  accountId: string,
  payload: FxExecuteRequestDto,
) {
  const response = await apiClient.post<ApiSuccessResponse<FxExecuteDto>>(
    accountPath(accountId, '/fx/execute'),
    payload,
  );

  return assertAccountScope(
    'POST /trading-accounts/:accountId/fx/execute',
    accountId,
    response.data.data,
  );
}

/**
 * Both ad-redeeming commands take this body: the provider key, the opaque proof
 * the ad SDK handed over, and the client's idempotency key. The amount, the
 * event id and what a reset does are all decided by the server.
 */
export interface AdRewardClaimRequestDto {
  idempotencyKey: string;
  provider: string;
  proof: string;
}

export interface AdRewardClaimResultDto {
  /** false when this call replayed an already-granted claim. */
  granted: boolean;
  duplicate: boolean;
  claimId: string;
  grantedAt: string | null;
  walletBalanceAfter: MoneyString | null;
}

export async function claimAdReward(
  accountId: string,
  payload: AdRewardClaimRequestDto,
) {
  const response = await apiClient.post<
    ApiSuccessResponse<AdRewardClaimResultDto>
  >(accountPath(accountId, '/ad-rewards/claim'), payload);

  return assertAccountScope(
    'POST /trading-accounts/:accountId/ad-rewards/claim',
    accountId,
    response.data.data,
  );
}

/**
 * POST .../ad-rewards/sessions (2026-11-07): the server opens the 광고 시청
 * 시도 for ONE command before the ad is shown — its purpose and idempotency
 * key, on this platform's rewarded unit. `ssv` goes on the rewarded ad; the
 * command later sends `proof: sessionId` with the same key. Moves no money.
 */
export interface AdRewardSessionDto {
  sessionId: string;
  tradingAccountId: string;
  provider: string;
  purpose: 'funding' | 'account_reset';
  platform: 'android' | 'ios';
  created: boolean;
  expiresAt: string;
  ssv: { userId: string; customData: string };
}

export async function createAdRewardSession(
  accountId: string,
  payload: { purpose: 'funding' | 'account_reset'; platform: 'android' | 'ios'; idempotencyKey: string },
) {
  const response = await apiClient.post<ApiSuccessResponse<AdRewardSessionDto>>(
    accountPath(accountId, '/ad-rewards/sessions'),
    payload,
  );
  return assertAccountScope(
    'POST /trading-accounts/:accountId/ad-rewards/sessions',
    accountId,
    response.data.data,
  );
}

export interface AccountResetResultDto {
  /** true on the call that reset the account; false on a replay. */
  reset: boolean;
  duplicate: boolean;
  resetId: string;
  claimId: string;
  sequence: number;
  resetAt: string;
  totalAssetKrw: MoneyString;
  wallets: Array<{
    walletScope: 'securities' | 'crypto_spot' | 'crypto_futures';
    currencyCode: 'KRW' | 'USD';
    balanceAmount: MoneyString;
  }>;
}

/** POST .../account-reset (2026-10-20): one verified ad completion resets a general account. */
export async function resetGeneralAccount(
  accountId: string,
  payload: AdRewardClaimRequestDto,
) {
  const response = await apiClient.post<
    ApiSuccessResponse<AccountResetResultDto>
  >(accountPath(accountId, '/account-reset'), payload);

  return assertAccountScope(
    'POST /trading-accounts/:accountId/account-reset',
    accountId,
    response.data.data,
  );
}

/** Persist a UI check only after the server verifies the referenced order. */
export async function acknowledgeBeginnerQuest(accountId: string, stepId: 'holdings_reviewed' | 'limit_result_reviewed', orderId: string) {
  const response = await apiClient.post<ApiSuccessResponse<BeginnerQuestsDto>>(
    accountPath(accountId, '/quests/acknowledgements'), { stepId, orderId });
  return parseBeginnerQuests(response.data.data, accountId);
}

/**
 * 거래 완료 (backend docs/completed-trades-share-contract.md): the owner's own
 * completed trades — a Spot holding closed now, or a closed Futures lifetime —
 * with the 거래 완료 종목 policy's confirmed result and return rate, plus the
 * stored evidence the 수익 공유 card shows. Prices are averages of stored
 * executions and null when the evidence is missing; the client never
 * estimates one.
 */
/**
 * A sale or close of a part: this trade's own result. `percent` is how much of
 * the holding it was, null when the server cannot prove it; absent from the
 * list of completed trades, which holds whole ones only.
 */
type TradePart = { partial?: { percent: string | null } | null };
export type CompletedTrade =
  | (Extract<FriendCompletedTrade, { kind: 'spot' }> & TradePart & {
      key: string;
      completedAt: IsoDateTimeString;
      /**
       * The executed SELL that completed this trade; null when two SELLs share
       * that instant, absent from an older server (2026-11-06).
       */
      lastSellOrderId?: string | null;
      averageBuyPrice: MoneyString | null;
      averageSellPrice: MoneyString | null;
      displayPriceDecimals: number | null;
    })
  | (Extract<FriendCompletedTrade, { kind: 'futures' }> & TradePart & {
      key: string;
      positionId: string;
      leverage: number;
      marginMode: 'isolated' | 'cross';
      /** How the lifetime ended: by the user, a forced liquidation or the season-final close. */
      closeKind: 'closed' | 'liquidated' | 'season_closed';
      completedAt: IsoDateTimeString;
      averageEntryPrice: MoneyString | null;
      averageExitPrice: MoneyString | null;
      displayPriceDecimals: number | null;
      /** Only of one trade read by its key (`getTradeResult`): what was closed, every fee in the result, and in how many closes. */
      closedQuantity?: MoneyString;
      feeAmount?: MoneyString;
      closeCount?: number;
    });

export interface CompletedTradesDto {
  tradingAccountId: string;
  items: CompletedTrade[];
  /** Older completed trades exist beyond the newest ones listed. */
  hasMore: boolean;
}

/** GET .../completed-trades (2026-11-06): this account's completed trades for 수익 공유. */
export async function getCompletedTrades(accountId: string, signal?: AbortSignal) {
  const response = await apiClient.get<ApiSuccessResponse<CompletedTradesDto>>(
    accountPath(accountId, '/completed-trades'), { signal });
  const data = assertAccountScope('GET /trading-accounts/:accountId/completed-trades', accountId, response.data.data);
  // The answer must name this account; one without its id or its list is not shown as it.
  if (data?.tradingAccountId !== accountId || !Array.isArray(data.items))
    throw new Error('거래 완료 내역을 확인할 수 없습니다.');
  return data;
}

/**
 * GET .../completed-trades/:tradeKey: one trade's result as the server proves it
 * (`order:<id>`, `execution:<id>`, or a completed trade's own key); null when it has none.
 */
export async function getTradeResult(accountId: string, tradeKey: string, signal?: AbortSignal): Promise<CompletedTrade | null> {
  const response = await apiClient.get<ApiSuccessResponse<{ tradingAccountId: string; trade: CompletedTrade | null }>>(
    accountPath(accountId, `/completed-trades/${encodeURIComponent(tradeKey)}`), { signal });
  const data = assertAccountScope('GET /trading-accounts/:accountId/completed-trades/:tradeKey', accountId, response.data.data);
  if (data?.tradingAccountId !== accountId || data.trade === undefined) throw new Error('거래 결과를 확인할 수 없습니다.');
  return data.trade;
}
