import { WALLET_SCOPE_LABELS } from './walletIdentity.ts';
import type {
  WalletCurrency,
  WalletScope,
  WalletTransactionDirection,
  WalletTransactionDto,
  WalletTransactionFilter,
} from './api';
import type {
  TradingAccountMode,
  TradingAccountWalletTransactionsDto,
  TradingAccountWalletTransactionsParams,
} from '../tradingAccount/api';
import { formatDisplayDecimal, formatKstDateTime, formatMoney } from '../../utils/format.ts';

export type LedgerDirection = 'all' | WalletTransactionDirection;
export type LedgerType = 'all' | WalletTransactionFilter;
export type LedgerCurrencyFilter = 'all' | WalletCurrency;
export type LedgerWalletFilter =
  | 'all'
  | 'securities_krw'
  | 'securities_usd'
  | 'crypto_spot'
  | 'crypto_futures';
export type LedgerPeriodPreset = 'all' | '1w' | '1m' | '3m' | 'custom';

export type LedgerWalletOption = {
  key: LedgerWalletFilter;
  label: string;
  walletScope?: WalletScope;
  currency?: WalletCurrency;
};

export const LEDGER_PERIOD_OPTIONS: ReadonlyArray<{ key: LedgerPeriodPreset; label: string }> = [
  { key: 'all', label: '전체' },
  { key: '1w', label: '1주' },
  { key: '1m', label: '1개월' },
  { key: '3m', label: '3개월' },
  { key: 'custom', label: '직접 선택' },
];

export const LEDGER_CURRENCY_OPTIONS: ReadonlyArray<{ key: LedgerCurrencyFilter; label: string }> = [
  { key: 'all', label: '전체' },
  { key: 'KRW', label: 'KRW' },
  { key: 'USD', label: 'USD' },
];

export const LEDGER_WALLET_OPTIONS: readonly LedgerWalletOption[] = [
  { key: 'all', label: '전체' },
  { key: 'securities_krw', label: '증권 KRW', walletScope: 'securities', currency: 'KRW' },
  { key: 'securities_usd', label: '증권 USD', walletScope: 'securities', currency: 'USD' },
  { key: 'crypto_spot', label: '암호화폐 현물', walletScope: 'crypto_spot', currency: 'USD' },
  { key: 'crypto_futures', label: '암호화폐 선물', walletScope: 'crypto_futures', currency: 'USD' },
];

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const CALENDAR_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/u;
const KST_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul',
  calendar: 'gregory',
  numberingSystem: 'latn',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function isValidKstDateString(value: string | null | undefined): value is string {
  if (typeof value !== 'string') return false;
  const match = CALENDAR_DATE_PATTERN.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    Number.isFinite(date.getTime()) &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export function isValidKstDateRange(fromDate: string, toDate: string): boolean {
  return isValidKstDateString(fromDate) && isValidKstDateString(toDate) && fromDate <= toDate;
}

export function getKstTodayDateString(now: Date | number = Date.now()): string {
  const date = now instanceof Date ? now : new Date(now);
  const parts = KST_DATE_FORMATTER.formatToParts(date);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;
  if (!year || !month || !day) {
    const shifted = new Date(date.getTime() + KST_OFFSET_MS);
    return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
  }
  return `${year}-${month}-${day}`;
}

export function shiftKstDays(dateText: string, deltaDays: number): string {
  const [year, month, day] = dateText.split('-').map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
}

export function shiftKstMonths(dateText: string, deltaMonths: number): string {
  const [year, month, day] = dateText.split('-').map(Number);
  const totalMonths = year * 12 + (month - 1) + deltaMonths;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex = ((totalMonths % 12) + 12) % 12;
  const maxDay = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, maxDay);
  return `${targetYear}-${pad2(targetMonthIndex + 1)}-${pad2(clampedDay)}`;
}

export function kstDateStartMs(dateText: string): number {
  const [year, month, day] = dateText.split('-').map(Number);
  return Date.UTC(year, month - 1, day) - KST_OFFSET_MS;
}

export function kstNextDateStartMs(dateText: string): number {
  const [year, month, day] = dateText.split('-').map(Number);
  return Date.UTC(year, month - 1, day + 1) - KST_OFFSET_MS;
}

export function resolveLedgerPeriodDates(
  preset: LedgerPeriodPreset,
  custom: { fromDate: string; toDate: string },
  now: Date | number = Date.now(),
): { fromDate?: string; toDate?: string } | null {
  if (preset === 'all') return {};
  const today = getKstTodayDateString(now);
  if (preset === '1w') return { fromDate: shiftKstDays(today, -6), toDate: today };
  if (preset === '1m') return { fromDate: shiftKstMonths(today, -1), toDate: today };
  if (preset === '3m') return { fromDate: shiftKstMonths(today, -3), toDate: today };
  return isValidKstDateRange(custom.fromDate, custom.toDate)
    ? { fromDate: custom.fromDate, toDate: custom.toDate }
    : null;
}

export function applyCurrencyFilter(
  currentWallet: LedgerWalletFilter,
  nextCurrency: LedgerCurrencyFilter,
): { currency: LedgerCurrencyFilter; wallet: LedgerWalletFilter } {
  if (nextCurrency === 'all') return { currency: 'all', wallet: 'all' };
  const option = LEDGER_WALLET_OPTIONS.find((item) => item.key === currentWallet);
  if (option?.currency && option.currency !== nextCurrency) {
    return { currency: nextCurrency, wallet: 'all' };
  }
  return { currency: nextCurrency, wallet: currentWallet };
}

export function applyWalletFilter(
  currentCurrency: LedgerCurrencyFilter,
  nextWallet: LedgerWalletFilter,
): { currency: LedgerCurrencyFilter; wallet: LedgerWalletFilter } {
  const option = LEDGER_WALLET_OPTIONS.find((item) => item.key === nextWallet);
  if (!option || option.key === 'all') {
    return { currency: currentCurrency, wallet: 'all' };
  }
  return { currency: option.currency ?? currentCurrency, wallet: nextWallet };
}

export function walletFilterToQuery(
  currency: LedgerCurrencyFilter,
  wallet: LedgerWalletFilter,
): { currency?: WalletCurrency; walletScope?: WalletScope } {
  const option = LEDGER_WALLET_OPTIONS.find((item) => item.key === wallet);
  if (option && option.key !== 'all') {
    return {
      currency: option.currency,
      walletScope: option.walletScope,
    };
  }
  return {
    currency: currency === 'all' ? undefined : currency,
    walletScope: undefined,
  };
}

export function getLedgerWalletDisplayName(
  walletScope: WalletScope | undefined,
  currencyCode: WalletCurrency,
): string | null {
  if (!walletScope) return null;
  if (walletScope === 'securities') return currencyCode === 'KRW' ? '증권 KRW' : '증권 USD';
  if (walletScope === 'crypto_spot') return '암호화폐 현물';
  if (walletScope === 'crypto_futures') return '암호화폐 선물';
  return null;
}

const TYPES: ReadonlyArray<{
  key: LedgerType;
  label: string;
  directions: readonly LedgerDirection[];
  generalKrwOnly?: boolean;
  krwSecuritiesOnly?: boolean;
  usdOnly?: boolean;
  noCryptoFutures?: boolean;
  securitiesOnly?: boolean;
}> = [
  { key: 'all', label: '전체', directions: ['all', 'credit', 'debit'] },
  { key: 'initial_grant', label: '최초 지급금', directions: ['all', 'credit'], krwSecuritiesOnly: true },
  { key: 'order_buy', label: '매수', directions: ['all', 'debit'], noCryptoFutures: true },
  { key: 'order_sell', label: '매도', directions: ['all', 'credit'], noCryptoFutures: true },
  { key: 'wallet_transfer', label: '이체', directions: ['all', 'credit', 'debit'], usdOnly: true },
  { key: 'exchange', label: '환전', directions: ['all', 'credit', 'debit'], securitiesOnly: true },
  { key: 'ad_reward', label: '광고 보상', directions: ['all', 'credit'], generalKrwOnly: true, krwSecuritiesOnly: true },
];

export function getLedgerTypeFilters(
  direction: LedgerDirection,
  mode: TradingAccountMode | undefined,
  currency: LedgerCurrencyFilter,
  wallet: LedgerWalletFilter = 'all',
) {
  return TYPES.filter((type) => {
    if (!type.directions.includes(direction)) return false;
    if (type.usdOnly && (currency === 'KRW' || wallet === 'securities_krw')) return false;
    if (type.krwSecuritiesOnly && (currency === 'USD' || (wallet !== 'all' && wallet !== 'securities_krw'))) return false;
    if (type.generalKrwOnly && mode !== 'general') return false;
    if (type.noCryptoFutures && wallet === 'crypto_futures') return false;
    if (type.securitiesOnly && (wallet === 'crypto_spot' || wallet === 'crypto_futures')) return false;
    return true;
  });
}

export function compatibleLedgerType(
  type: LedgerType,
  direction: LedgerDirection,
  mode: TradingAccountMode | undefined,
  currency: LedgerCurrencyFilter,
  wallet: LedgerWalletFilter = 'all',
): LedgerType {
  return getLedgerTypeFilters(direction, mode, currency, wallet).some((item) => item.key === type)
    ? type : 'all';
}

const TYPE_LABELS: Record<string, string> = {
  initial_grant: '최초 지급금',
  order_buy: '매수', order_sell: '매도', wallet_transfer: '이체',
  exchange_source: '환전', exchange_target: '환전', ad_reward: '광고 보상',
  // A general-account reset's per-wallet adjustment (2026-10-20), never labeled 최초 지급금.
  account_reset: '계정 초기화',
  futures_pnl: '선물 손익',
  // No current standalone writers/chips, but historical rows must stay visible.
  fee: '수수료', adjustment: '조정', settlement: '정산',
};

export function getLedgerRowDisplay(item: WalletTransactionDto) {
  const walletLabel = getLedgerWalletDisplayName(item.walletScope, item.currencyCode);
  return {
    title: TYPE_LABELS[item.txType] ?? item.txType,
    wallet: item.walletScope ? WALLET_SCOPE_LABELS[item.walletScope] : null,
    walletLabel,
    transfer: item.transfer ? `${WALLET_SCOPE_LABELS[item.transfer.sourceWalletScope]} USD → ${WALLET_SCOPE_LABELS[item.transfer.destinationWalletScope]} USD` : null,
    asset: item.asset ? `${item.asset.name} · ${item.asset.symbol}` : null,
    quantity: item.trade && item.asset
      ? `${formatDisplayDecimal(item.trade.quantity)}${item.asset.assetType === 'crypto' ? ` ${item.asset.symbol}` : '주'}`
      : null,
    direction: item.direction === 'credit' ? '입금' : '출금',
    amount: `${item.direction === 'credit' ? '+' : '-'} ${formatMoney(item.amount, item.currencyCode)}`,
    balance: `잔액 ${formatMoney(item.balanceAfter, item.currencyCode)}`,
    date: formatKstDateTime(item.occurredAt),
  };
}

export function mergeLedgerPages(pages: readonly TradingAccountWalletTransactionsDto[]) {
  const rows = new Map<string, WalletTransactionDto>();
  for (const page of pages) {
    for (const row of page.transactions) rows.set(row.id, row);
  }
  return Array.from(rows.values());
}

export class WalletLedgerContractError extends Error {
  constructor() {
    super('자금 내역 응답을 안전하게 표시할 수 없습니다.');
    this.name = 'WalletLedgerContractError';
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const money = (value: unknown): value is string => text(value) && /^-?\d+(\.\d+)?$/.test(value);
const date = (value: unknown): value is string => text(value) && value.endsWith('Z') && Number.isFinite(Date.parse(value));
const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Validate at the query boundary: a malformed success becomes ErrorState,
 * never an empty/partial ledger or a render-time exception. No shape fallbacks. */
export function parseWalletLedgerResponse(
  payload: unknown,
  accountId: string,
  params: TradingAccountWalletTransactionsParams,
): TradingAccountWalletTransactionsDto {
  const fail = (): never => { throw new WalletLedgerContractError(); };
  if (!isRecord(payload) || payload.tradingAccountId !== accountId) return fail();
  const { transactions, pagination, filters } = payload;
  if (!Array.isArray(transactions) || !isRecord(pagination) || !isRecord(filters)) return fail();
  if (filters.currency !== (params.currency ?? null) ||
      filters.direction !== (params.direction ?? null) ||
      filters.txType !== (params.txType ?? null)) return fail();
  if (params.walletScope !== undefined && filters.walletScope !== params.walletScope) return fail();
  if (params.walletScope === undefined && filters.walletScope !== undefined && filters.walletScope !== null) return fail();
  if (params.walletId !== undefined && filters.walletId !== params.walletId) return fail();
  if (params.walletId === undefined && filters.walletId !== undefined && filters.walletId !== null) return fail();
  if (params.fromDate !== undefined && filters.fromDate !== params.fromDate) return fail();
  if (params.fromDate === undefined && filters.fromDate !== undefined && filters.fromDate !== null) return fail();
  if (params.toDate !== undefined && filters.toDate !== params.toDate) return fail();
  if (params.toDate === undefined && filters.toDate !== undefined && filters.toDate !== null) return fail();
  if (params.includeInitialGrant !== undefined) {
    if (filters.includeInitialGrant !== params.includeInitialGrant) return fail();
  } else if (filters.includeInitialGrant !== undefined && filters.includeInitialGrant !== false) {
    return fail();
  }
  if (!integer(pagination.limit) || pagination.limit !== Math.min(params.limit ?? 20, 100) ||
      !integer(pagination.offset) || pagination.offset !== (params.offset ?? 0) ||
      !integer(pagination.total) || !integer(pagination.returned) ||
      pagination.returned !== transactions.length || transactions.length > pagination.limit) return fail();
  const next = pagination.offset + pagination.returned;
  if (pagination.nextOffset !== (next < pagination.total ? next : null) ||
      (transactions.length === 0 && pagination.nextOffset !== null)) return fail();

  const fromMs = params.fromDate && isValidKstDateString(params.fromDate) ? kstDateStartMs(params.fromDate) : null;
  const toExclusiveMs = params.toDate && isValidKstDateString(params.toDate) ? kstNextDateStartMs(params.toDate) : null;

  const ids = new Set<string>();
  for (const row of transactions) {
    if (!isRecord(row) || !text(row.id) || ids.has(row.id) ||
        (row.currencyCode !== 'KRW' && row.currencyCode !== 'USD') ||
        (row.direction !== 'credit' && row.direction !== 'debit') ||
        !text(row.txType) ||
        (!params.includeInitialGrant && row.txType === 'initial_grant') ||
        !text(row.referenceType) || !(row.referenceId === null || text(row.referenceId)) ||
        !money(row.amount) || !money(row.balanceAfter) ||
        !date(row.occurredAt) || !date(row.createdAt)) return fail();
    if (row.txType === 'initial_grant' && (row.direction !== 'credit' || row.currencyCode !== 'KRW')) return fail();
    if ((params.currency && row.currencyCode !== params.currency) ||
        (params.walletScope && row.walletScope !== params.walletScope) ||
        (params.walletId && row.walletId !== params.walletId) ||
        (params.direction && row.direction !== params.direction)) return fail();
    if (params.txType && !(params.txType === 'exchange'
      ? row.txType === 'exchange_source' || row.txType === 'exchange_target'
      : row.txType === params.txType)) return fail();
    const occurredMs = Date.parse(row.occurredAt);
    if (fromMs !== null && occurredMs < fromMs) return fail();
    if (toExclusiveMs !== null && occurredMs >= toExclusiveMs) return fail();
    if (row.txType === 'wallet_transfer') {
      if (row.currencyCode !== 'USD' || row.referenceType !== 'wallet_transfer' || !text(row.referenceId) ||
          !text(row.walletId) || !isRecord(row.transfer) ||
          !text(row.transfer.sourceWalletId) || !text(row.transfer.destinationWalletId) ||
          row.transfer.sourceWalletId === row.transfer.destinationWalletId ||
          typeof row.transfer.sourceWalletScope !== 'string' || !['securities', 'crypto_spot', 'crypto_futures'].includes(row.transfer.sourceWalletScope) ||
          typeof row.transfer.destinationWalletScope !== 'string' || !['securities', 'crypto_spot', 'crypto_futures'].includes(row.transfer.destinationWalletScope) ||
          row.walletId !== (row.direction === 'debit' ? row.transfer.sourceWalletId : row.transfer.destinationWalletId) ||
          row.walletScope !== (row.direction === 'debit' ? row.transfer.sourceWalletScope : row.transfer.destinationWalletScope)) return fail();
    }
    if (row.txType === 'order_buy' || row.txType === 'order_sell') {
      if (row.referenceType !== 'order' || !text(row.referenceId) ||
          !isRecord(row.asset) || !text(row.asset.id) || !text(row.asset.name) || !text(row.asset.symbol) ||
          !text(row.asset.assetType) || !['domestic_stock', 'us_stock', 'crypto'].includes(row.asset.assetType) ||
          !isRecord(row.trade) || !text(row.trade.quantity) ||
          !/^\d+(\.\d{1,8})?$/.test(row.trade.quantity) || !/[1-9]/.test(row.trade.quantity) ||
          row.direction !== (row.txType === 'order_buy' ? 'debit' : 'credit')) return fail();
    } else if (row.asset !== null || row.trade !== null) return fail();
    ids.add(row.id);
  }
  return payload as unknown as TradingAccountWalletTransactionsDto;
}
