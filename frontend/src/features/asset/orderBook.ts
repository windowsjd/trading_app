import Decimal from 'decimal.js';
import type { IsoDateTimeString, MoneyString, QuantityString } from '../../models/dto/common';
import { formatDisplayDecimal } from '../../utils/format.ts';

export const ORDER_BOOK_DEPTH = 10;

export interface OrderBookLevel {
  price: MoneyString;
  quantity: QuantityString;
}

/** Display snapshot, independent of provider fields and order execution. */
export interface AssetOrderBook {
  assetId: string;
  /** Market display units, NOT wallet/settlement CurrencyCode (e.g. 원, USDT). */
  priceUnit: string;
  quantityUnit: string;
  /** Optional market heading, e.g. BTC / USDT; the card never parses symbols. */
  marketLabel?: string;
  /** Best first: asks ascending, bids descending. At most ten per side. */
  asks: readonly OrderBookLevel[];
  bids: readonly OrderBookLevel[];
  /** Exchange totals, if supplied; never inferred from the visible ten levels. */
  totalAskQuantity?: QuantityString | null;
  totalBidQuantity?: QuantityString | null;
  capturedAt: IsoDateTimeString;
  effectiveAt?: IsoDateTimeString | null;
}

function isNonNegativeDecimal(value: string) {
  return typeof value === 'string' && /^\d+(?:\.\d+)?$/u.test(value);
}

/** Exact market values: trim fractional padding, group digits, never round. */
export function formatOrderBookDecimal(value: string): string {
  if (!isNonNegativeDecimal(value)) return '-';
  const [integer, fraction] = formatDisplayDecimal(value).split('.');
  const grouped = integer.replace(/^0+(?=\d)/u, '').replace(/\B(?=(\d{3})+(?!\d))/gu, ',');
  return `${grouped}${fraction ? `.${fraction}` : ''}`;
}

/**
 * A book price as an order field takes it: the exchange's exact digits with
 * only the fractional padding dropped (`97000.01000000` → `97000.01`) — no
 * grouping, rounding or abbreviation. Null for anything that is not a positive
 * decimal, so an invalid level never fills a field.
 */
export function orderBookInputPrice(value: string): string | null {
  if (!isNonNegativeDecimal(value)) return null;
  const [integer, fraction = ''] = value.split('.');
  const whole = integer.replace(/^0+(?=\d)/u, '');
  const digits = fraction.replace(/0+$/u, '');
  const price = digits ? `${whole}.${digits}` : whole;
  return new Decimal(price).gt(0) ? price : null;
}

const COMPACT_UNITS = [
  { divisor: new Decimal('1000000000000'), suffix: 'T' },
  { divisor: new Decimal('1000000000'), suffix: 'B' },
  { divisor: new Decimal('1000000'), suffix: 'M' },
  { divisor: new Decimal('1000'), suffix: 'K' },
] as const;

/**
 * Compact display for order-book depth quantities (e.g. 1.2K, 3.4M) so narrow
 * mobile columns avoid horizontal scroll. Display only; accessibility labels
 * and prices keep `formatOrderBookDecimal`.
 */
export function formatOrderBookCompactQuantity(value: string): string {
  if (!isNonNegativeDecimal(value)) return '-';
  const numeric = new Decimal(value);
  if (numeric.isZero()) return '0';

  for (let i = 0; i < COMPACT_UNITS.length; i += 1) {
    const { divisor, suffix } = COMPACT_UNITS[i];
    if (numeric.gte(divisor)) {
      const scaled = numeric.div(divisor);
      const decimals = scaled.gte(100) ? 0 : 1;
      const rounded = scaled.toDecimalPlaces(decimals, Decimal.ROUND_HALF_UP);
      if (rounded.gte(1000) && i > 0) {
        return `1${COMPACT_UNITS[i - 1].suffix}`;
      }
      return `${formatDisplayDecimal(rounded.toFixed(decimals))}${suffix}`;
    }
  }

  if (numeric.gte(100)) {
    return formatDisplayDecimal(numeric.toDecimalPlaces(1, Decimal.ROUND_HALF_UP).toFixed(1));
  }
  if (numeric.gte(1)) {
    return formatDisplayDecimal(numeric.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2));
  }
  if (numeric.gte('0.0001')) {
    return formatDisplayDecimal(numeric.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4));
  }
  return '<0.0001';
}

function normalizeLevels(levels: readonly OrderBookLevel[], side: 'asks' | 'bids') {
  return levels
    .filter(({ price, quantity }) =>
      isNonNegativeDecimal(price) && new Decimal(price).gt(0) &&
      isNonNegativeDecimal(quantity),
    )
    .map((level) => ({ ...level }))
    .sort((a, b) => new Decimal(a.price).cmp(b.price) * (side === 'asks' ? 1 : -1))
    .slice(0, ORDER_BOOK_DEPTH);
}

function normalizeTotal(value: QuantityString | null | undefined) {
  return value != null && isNonNegativeDecimal(value)
    ? value : null;
}

/**
 * Shared display boundary: discard absent/invalid price slots, retain zero and
 * fractional quantities, sort without Number precision loss, and cap depth.
 * Market-specific rules (e.g. integer shares) belong in the future adapter.
 * Provider response decoding belongs in the future adapter, before this step.
 * Partial sides remain partial; no synthetic price or quantity is filled in.
 */
export function normalizeOrderBook(book: AssetOrderBook): AssetOrderBook {
  return {
    ...book,
    asks: normalizeLevels(book.asks, 'asks'),
    bids: normalizeLevels(book.bids, 'bids'),
    totalAskQuantity: normalizeTotal(book.totalAskQuantity),
    totalBidQuantity: normalizeTotal(book.totalBidQuantity),
  };
}
