import type {
  FxExecuteDto,
  FxQuoteDto,
  FxRateDto,
  WalletBalanceDto,
  WalletCurrency,
  WalletState,
  WalletScope,
} from './api';
import { ERROR_CODE } from '../../models/enums/errorCode.ts';
import type { WalletFxViewState } from '../../models/enums/viewState';
import {
  getApiErrorCode,
  isIdempotencyConflictError,
  isQuoteExpiredError,
  isRequoteRequiredError,
} from '../../services/api/errorMapper.ts';
import { formatSourceMetadata } from '../../models/dto/common.ts';
import {
  formatCurrency,
  formatDisplayDecimal,
  formatKstDateTime,
  formatMoney,
} from '../../utils/format.ts';

type WalletQueryState = {
  isLoading?: boolean;
  isError?: boolean;
  walletIsLoading?: boolean;
  walletIsError?: boolean;
  rateIsLoading?: boolean;
  rateIsError?: boolean;
  walletError?: unknown;
  rateError?: unknown;
};

function parseDecimal(value?: string | number | null) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseTimestamp(value?: string | null) {
  if (!value) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
}

function getNowTimestamp(now?: Date | number) {
  if (now instanceof Date) return now.getTime();
  if (typeof now === 'number') return now;
  return Date.now();
}

function displayValue(value?: string | number | boolean | null) {
  if (value === null || value === undefined || value === '') return '-';
  return String(value);
}

function isUnavailableState(state?: string | null) {
  return (
    state === 'empty' ||
    state === 'blocked' ||
    state === 'unavailable' ||
    state === 'error'
  );
}

/**
 * The four balance readers below take only what they actually use — a
 * `wallets` array — so the SAME functions serve the legacy
 * (current-participant) payload and the account-scoped
 * `/trading-accounts/:id/wallets` payload, which carries `tradingAccountId`
 * instead of the season/participant envelope (작업 10 §A-4). Duplicating them
 * per surface would be two copies of the reserved/available fallback rules.
 */
export type WalletBalanceSource = {
  wallets?: WalletBalanceDto[] | null;
};

export function getWalletByCurrency(
  walletsDto: WalletBalanceSource | null | undefined,
  currencyCode: WalletCurrency,
): WalletBalanceDto | null {
  return getWalletByIdentity(walletsDto, 'securities', currencyCode);
}

/** Canonical scope + currency selector. FX retains the Securities projection. */
export function getWalletByIdentity(
  walletsDto: WalletBalanceSource | null | undefined,
  walletScope: WalletScope,
  currencyCode: WalletCurrency,
): WalletBalanceDto | null {
  const candidates = walletsDto?.wallets?.filter(
    (wallet) => (wallet.currencyCode ?? wallet.currency) === currencyCode,
  ) ?? [];
  const scoped = candidates.filter((wallet) => wallet.walletScope === walletScope);
  if (scoped.length === 1) return scoped[0];
  if (scoped.length > 1) return null;
  // Only the unambiguous legacy two-currency/FX projection has no scope.
  // Never use a Crypto, unknown or duplicate USD row as Securities cash.
  return walletScope === 'securities' && candidates.length === 1 &&
    candidates[0].walletScope === undefined ? candidates[0] : null;
}

export function getWalletBalanceAmount(
  walletsDto: WalletBalanceSource | null | undefined,
  currencyCode: WalletCurrency,
) {
  const wallet = getWalletByCurrency(walletsDto, currencyCode);
  return wallet?.balanceAmount ?? wallet?.balance ?? '0';
}

/**
 * Balance reader for status-aware screens. Unlike the legacy helper above,
 * an absent/not-yet-fetched wallet stays unknown instead of becoming zero.
 */
export function getKnownWalletBalanceAmount(
  walletsDto: WalletBalanceSource | null | undefined,
  currencyCode: WalletCurrency,
): string | null {
  const wallet = getWalletByCurrency(walletsDto, currencyCode);
  return wallet?.balanceAmount ?? wallet?.balance ?? null;
}

/** Cash locked by submitted limit-buy orders ('0' when absent). */
export function getWalletReservedAmount(
  walletsDto: WalletBalanceSource | null | undefined,
  currencyCode: WalletCurrency,
) {
  const wallet = getWalletByCurrency(walletsDto, currencyCode);
  return wallet?.reservedAmount ?? '0';
}

/**
 * Spendable cash for new orders/FX. Prefers the server-computed
 * availableAmount; falls back to balance for older wallet payloads that
 * predate the reservation fields.
 */
export function getWalletAvailableAmount(
  walletsDto: WalletBalanceSource | null | undefined,
  currencyCode: WalletCurrency,
  walletScope: WalletScope = 'securities',
) {
  const wallet = getWalletByIdentity(walletsDto, walletScope, currencyCode);
  return (
    wallet?.availableAmount ?? wallet?.balanceAmount ?? wallet?.balance ?? '0'
  );
}

export function calculateUsdBalanceKrw(
  usdAmount: string | number | null | undefined,
  fxRate: FxRateDto | string | number | null | undefined,
) {
  const usdValue = parseDecimal(usdAmount);
  const rateValue = parseDecimal(
    typeof fxRate === 'object' ? fxRate?.rate : fxRate,
  );

  if (usdValue === null || rateValue === null) return '0';

  return (usdValue * rateValue).toFixed(0);
}

export function isFxQuoteExpired(
  quote?: Pick<FxQuoteDto, 'expiresAt'> | null,
  now?: Date | number,
) {
  const expiresAt = parseTimestamp(quote?.expiresAt);
  if (expiresAt === null) return true;

  return expiresAt <= getNowTimestamp(now);
}

export function getFxQuoteExpiresInSeconds(
  quote?: Pick<FxQuoteDto, 'expiresAt'> | null,
  now?: Date | number,
) {
  const expiresAt = parseTimestamp(quote?.expiresAt);
  if (expiresAt === null) return 0;

  return Math.max(0, Math.floor((expiresAt - getNowTimestamp(now)) / 1000));
}

export function getFxQuoteDisplay(quote: FxQuoteDto) {
  return {
    quoteId: displayValue(quote.quoteId),
    direction: `${quote.fromCurrency} → ${quote.toCurrency}`,
    sourceAmount: formatCurrency(quote.sourceAmount, quote.fromCurrency),
    appliedRate: formatDisplayDecimal(quote.appliedRate),
    grossTargetAmount: formatCurrency(
      quote.grossTargetAmount,
      quote.toCurrency,
    ),
    feeRate: formatDisplayDecimal(quote.feeRate),
    feeAmount: formatMoney(quote.feeAmount, quote.feeCurrency),
    netTargetAmount: formatCurrency(quote.netTargetAmount, quote.toCurrency),
    expiresAt: formatKstDateTime(quote.expiresAt),
    maxChangeBps: formatDisplayDecimal(quote.maxChangeBps),
    rateCapturedAt: formatKstDateTime(quote.rateCapturedAt),
    rateEffectiveAt: formatKstDateTime(quote.rateEffectiveAt),
    rateSource: formatSourceMetadata(quote.rateSource),
  };
}

export function getFxWalletLabel(
  scope: WalletScope,
  currency: WalletCurrency,
): string {
  if (scope === 'securities') return currency === 'KRW' ? '증권 KRW' : '증권 USD';
  if (scope === 'crypto_spot') return '암호화폐 현물';
  return '암호화폐 선물';
}

export interface FxReceiptDisplay {
  executedAt: string;
  direction: string;
  sourceAmount: string;
  netTargetAmount: string;
  appliedRate: string;
  fee: string;
  sourceBalanceLabel: string;
  sourceBalance: string;
  destinationBalanceLabel: string;
  destinationBalance: string;
}

export function isWalletFxTransferPayload(
  payload: FxExecuteDto | import('../tradingAccount/api').WalletFxTransferDto,
): payload is import('../tradingAccount/api').WalletFxTransferDto {
  return 'commandId' in payload && 'fx' in payload && 'source' in payload && 'destination' in payload;
}

export function getFxReceiptDisplay(
  payload: FxExecuteDto | import('../tradingAccount/api').WalletFxTransferDto,
): FxReceiptDisplay {
  if (isWalletFxTransferPayload(payload)) {
    const sourceLabel = getFxWalletLabel(payload.source.walletScope, payload.source.currencyCode);
    const destLabel = getFxWalletLabel(payload.destination.walletScope, payload.destination.currencyCode);
    return {
      executedAt: formatKstDateTime(payload.executedAt),
      direction: `${sourceLabel} → ${destLabel}`,
      sourceAmount: `${payload.source.currencyCode} ${formatCurrency(payload.sourceAmount, payload.source.currencyCode)}`,
      netTargetAmount: `${payload.destination.currencyCode} ${formatCurrency(payload.receivedAmount, payload.destination.currencyCode)}`,
      appliedRate: formatDisplayDecimal(payload.fx.appliedRate),
      fee: formatMoney(payload.fx.feeAmount, payload.fx.feeCurrency),
      sourceBalanceLabel: `${sourceLabel} 잔액`,
      sourceBalance: formatMoney(payload.source.balanceAfter, payload.source.currencyCode),
      destinationBalanceLabel: `${destLabel} 잔액`,
      destinationBalance: formatMoney(payload.destination.balanceAfter, payload.destination.currencyCode),
    };
  }
  const krwBalance = Array.isArray(payload.wallets)
    ? getKnownWalletBalanceAmount({ wallets: payload.wallets }, 'KRW')
    : payload.wallets?.KRW;
  const usdBalance = Array.isArray(payload.wallets)
    ? getKnownWalletBalanceAmount({ wallets: payload.wallets }, 'USD')
    : payload.wallets?.USD;
  const sourceLabel = getFxWalletLabel('securities', payload.fromCurrency);
  const destLabel = getFxWalletLabel('securities', payload.toCurrency);
  const sourceRaw = payload.fromCurrency === 'KRW' ? krwBalance : usdBalance;
  const destRaw = payload.toCurrency === 'KRW' ? krwBalance : usdBalance;
  return {
    executedAt: formatKstDateTime(payload.executedAt),
    direction: `${sourceLabel} → ${destLabel}`,
    sourceAmount: `${payload.fromCurrency} ${formatCurrency(payload.sourceAmount, payload.fromCurrency)}`,
    netTargetAmount: `${payload.toCurrency} ${formatCurrency(payload.netTargetAmount, payload.toCurrency)}`,
    appliedRate: formatDisplayDecimal(payload.appliedRate),
    fee: formatMoney(payload.feeAmount, payload.feeCurrency),
    sourceBalanceLabel: `${sourceLabel} 잔액`,
    sourceBalance: formatMoney(sourceRaw, payload.fromCurrency),
    destinationBalanceLabel: `${destLabel} 잔액`,
    destinationBalance: formatMoney(destRaw, payload.toCurrency),
  };
}

export function getFxExecuteSuccessDisplay(result: FxExecuteDto) {
  const krwBalance = Array.isArray(result.wallets)
    ? getKnownWalletBalanceAmount({ wallets: result.wallets }, 'KRW')
    : result.wallets?.KRW;
  const usdBalance = Array.isArray(result.wallets)
    ? getKnownWalletBalanceAmount({ wallets: result.wallets }, 'USD')
    : result.wallets?.USD;

  return {
    executedAt: formatKstDateTime(result.executedAt),
    direction: `${result.fromCurrency} → ${result.toCurrency}`,
    sourceAmount: `${result.fromCurrency} ${formatCurrency(result.sourceAmount, result.fromCurrency)}`,
    netTargetAmount: `${result.toCurrency} ${formatCurrency(result.netTargetAmount, result.toCurrency)}`,
    appliedRate: formatDisplayDecimal(result.appliedRate),
    fee: formatMoney(result.feeAmount, result.feeCurrency),
    krwWalletBalance: formatCurrency(krwBalance, 'KRW'),
    usdWalletBalance: formatCurrency(usdBalance, 'USD'),
  };
}

export function isFxRequoteRequiredCode(code?: string | null) {
  return isRequoteRequiredError(code);
}

export function isFxIdempotencyConflictCode(code?: string | null) {
  return isIdempotencyConflictError(code);
}

export function isFxQuoteExpiredCode(code?: string | null) {
  return isQuoteExpiredError(code);
}

/**
 * The account-scoped wallets read has NO `state` field: it either returns the
 * wallets (200) or fails closed with a structured error, so a payload in hand
 * IS the available state (작업 10 §A-4). The legacy participant-scoped payload
 * still carries `state` and keeps its existing blocked/unavailable meanings.
 */
export type WalletStateSource = WalletBalanceSource & {
  state?: WalletState;
};

export function getWalletViewState(
  walletsDto?: WalletStateSource | null,
  fxRateDto?: FxRateDto | null,
  queryState?: WalletQueryState,
): WalletFxViewState {
  const walletIsLoading =
    queryState?.walletIsLoading ?? queryState?.isLoading ?? false;
  const walletIsError =
    queryState?.walletIsError ?? queryState?.isError ?? false;
  const rateIsLoading = queryState?.rateIsLoading ?? false;
  const rateIsError = queryState?.rateIsError ?? false;

  if (walletIsLoading) return 'wallet_loading';

  const errorCode = getApiErrorCode(queryState?.walletError);

  if (errorCode === ERROR_CODE.SEASON_NOT_JOINED) {
    return 'wallet_not_joined';
  }

  if (walletIsError || !walletsDto) return 'wallet_error';

  if (walletsDto.state === 'blocked') return 'wallet_not_joined';

  if (isUnavailableState(walletsDto.state)) {
    return 'wallet_unavailable';
  }

  if (
    rateIsLoading ||
    rateIsError ||
    !fxRateDto ||
    isUnavailableState(fxRateDto.state) ||
    !fxRateDto.rate
  ) {
    return 'fx_rate_unavailable';
  }

  return 'wallet_ready';
}
