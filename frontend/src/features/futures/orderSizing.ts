import Decimal from 'decimal.js';
import type { Direction, MarginMode } from './api';

/**
 * Futures order sizing for the trade form: a USD order amount (the position's
 * notional, leverage applied) becomes the contract quantity the existing
 * Futures commands take, and the ratio slider gets an estimated upper bound.
 *
 * Estimates only. The server prices, rounds and checks every command; these
 * mirror its rules (backend futures-input / futures-math / futures-risk):
 * quantities have at most 8 decimals, margin is notional ÷ leverage, the fee
 * is notional × the account's trade fee rate, maintenance is 0.5% of the Mark
 * notional plus the closing fee, and Cross positions are valued on Mark.
 */
const D = Decimal.clone({ precision: 60, rounding: Decimal.ROUND_HALF_UP });
const MAX_MONEY = new D('9999999999999999.99999999');
const inRange = (value: Decimal) => value.isFinite() && value.abs().lte(MAX_MONEY);

/** 기본 선택 배수. 2x is the low leverage the beginner futures practice suggests. */
export const FUTURES_LEVERAGE_PRESETS = [1, 2, 3, 5, 10, 25, 50, 100] as const;
export const FUTURES_MAINTENANCE_RATE = '0.005';
/**
 * Room kept below the estimated limit for 100%: a market quantity is fixed when
 * it is sent and filled at a later Futures Last, and Mark keeps moving.
 */
export const FUTURES_AMOUNT_HEADROOM = '0.005';

const AMOUNT = /^\d{1,16}(\.\d{1,2})?$/u;
const PRICE = /^\d{1,16}(\.\d{1,8})?$/u;
const ENTRY_NOTIONAL = /^\d{1,20}(\.\d{1,16})?$/u;
const SIGNED = /^-?\d{1,20}(\.\d{1,8})?$/u;
const FEE = /^(?:0(?:\.\d{1,6})?|1(?:\.0{1,6})?)$/u;

const positive = (value: string | null | undefined): value is string =>
  typeof value === 'string' && PRICE.test(value) && new D(value).gt(0);
const positiveEntryNotional = (value: string | null | undefined): value is string =>
  typeof value === 'string' && ENTRY_NOTIONAL.test(value) && new D(value).gt(0);
const signed = (value: string | null | undefined) =>
  typeof value === 'string' && SIGNED.test(value.trim()) ? new D(value.trim()) : null;
const cents = (value: Decimal) => Decimal.max(0, value).toDecimalPlaces(2, Decimal.ROUND_DOWN).toFixed();

export function isFuturesLeverage(value: number) {
  return Number.isInteger(value) && value >= 1 && value <= 100;
}

/** A positive price with at most 8 decimals, else null (never a guessed price). */
export function futuresPrice(value: string | null | undefined) {
  const text = value?.trim();
  return positive(text) ? text : null;
}

export type FuturesSizing =
  | { state: 'empty' }
  | { state: 'invalid' | 'unpriced' | 'tooSmall'; message: string }
  | { state: 'ready'; quantity: string };

/**
 * USD amount → contract quantity at the basis price, rounded down to the
 * server's 8 decimals so the order never exceeds the amount. Without a valid
 * basis price nothing is converted.
 */
export function futuresQuantityForAmount(amount: string, price: string | null, unpriced: string): FuturesSizing {
  const text = amount.trim();
  if (!text) return { state: 'empty' };
  if (!AMOUNT.test(text) || new D(text).lte(0))
    return { state: 'invalid', message: '주문 금액은 0보다 큰 USD 금액으로 소수점 2자리까지 입력해주세요.' };
  if (!positive(price)) return { state: 'unpriced', message: unpriced };
  const quantity = new D(text).div(price).toDecimalPlaces(8, Decimal.ROUND_DOWN);
  if (quantity.lte(0))
    return { state: 'tooSmall', message: '주문 금액이 너무 작아 계약 수량이 0이 됩니다. 금액을 늘려주세요.' };
  return { state: 'ready', quantity: quantity.toFixed() };
}

/** Whether a reduce quantity is the whole position (the reduce then closes it). */
export function futuresWholePosition(quantity: string, positionQuantity: string) {
  return PRICE.test(quantity) && PRICE.test(positionQuantity) && new D(quantity).eq(positionQuantity);
}

/** quantity × price, the notional a quantity stands for (display and ratios). */
export function futuresNotional(quantity: string, price: string) {
  return new D(quantity).mul(price).toFixed();
}

/**
 * The part of a whole-position figure the server reported (Mark PnL, the
 * estimated closing fee) that `quantity` of the position stands for, for the
 * 포지션 종료 sheet's estimates. Display only; null when anything is unknown.
 */
export function futuresPositionShare(value: string | null | undefined, quantity: string, positionQuantity: string) {
  const whole = signed(value);
  if (!whole || !positive(quantity) || !positive(positionQuantity)) return null;
  return whole.mul(quantity).div(positionQuantity).toDecimalPlaces(8).toFixed();
}

/** Estimated initial margin (rounded up, like the server) and fee of an amount. */
export function futuresEntryEstimate(amount: string, leverage: number, feeRate: string | null | undefined) {
  if (!AMOUNT.test(amount.trim()) || !isFuturesLeverage(leverage)) return null;
  const notional = new D(amount.trim());
  return {
    margin: notional.div(leverage).toDecimalPlaces(8, Decimal.ROUND_CEIL).toFixed(),
    fee: feeRate && FEE.test(feeRate) ? notional.mul(feeRate).toDecimalPlaces(8).toFixed() : null,
  };
}

export type FuturesEntryCapacity =
  | {
      state: 'ready';
      /** The amount whose estimated margin, fee and risk use exactly the collateral. */
      limit: string;
      /** What 100% writes: the limit less headroom, rounded down to cents. */
      max: string;
    }
  | { state: 'unavailable'; reason: 'collateral' | 'fee' | 'price' | 'mark' | 'maintenance' };

/**
 * How large a new or increased position the account's collateral can carry,
 * by the server's checks for that margin mode:
 * - Cross free collateral stays ≥ 0 (fee + initial margin; Cross margin is on
 *   Mark and an immediate Mark loss counts, a Mark gain is never counted);
 * - the Cross base (cash − reservations − isolated allocations) stays ≥ 0, so
 *   Isolated margin can be allocated (`isolated_allocation_underfunded`);
 * - the Cross liquidation buffer stays above maintenance + closing fees;
 * - a new Isolated position must start above its own maintenance on Mark (an
 *   increase is checked as the whole position, which this cannot see).
 * Collateral figures are the positions endpoint's (`collateral.freeCollateral`,
 * `cross.metrics`); unknown inputs never produce a number.
 */
export function futuresEntryCapacity(input: {
  freeCollateral: string | null | undefined;
  crossBase: string | null | undefined;
  liquidationBuffer: string | null | undefined;
  leverage: number;
  feeRate: string | null | undefined;
  marginMode: MarginMode;
  direction: Direction;
  /** The basis the quantity is computed at (Futures Last, a limit or trigger price). */
  price: string | null | undefined;
  /** Fresh Mark for an immediate fill; the caller verifies evidence freshness. */
  mark?: string | null;
  /** Limit/conditional estimates use their future fill basis, explicitly. */
  deferred?: boolean;
  /** Opening a new position (not increasing a held one). */
  opening: boolean;
}): FuturesEntryCapacity {
  const [free, base, buffer] = [input.freeCollateral, input.crossBase, input.liquidationBuffer].map(signed);
  if (!free || !base || !buffer || !isFuturesLeverage(input.leverage))
    return { state: 'unavailable', reason: 'collateral' };
  if (!input.feeRate || !FEE.test(input.feeRate)) return { state: 'unavailable', reason: 'fee' };
  if (!positive(input.price)) return { state: 'unavailable', reason: 'price' };
  if (!input.deferred && !positive(input.mark)) return { state: 'unavailable', reason: 'mark' };
  const fee = new D(input.feeRate);
  const margin = new D(1).div(input.leverage);
  const maintenance = new D(FUTURES_MAINTENANCE_RATE).add(fee);
  const side = input.direction === 'long' ? 1 : -1;
  // A future fill uses the existing deferred estimate; immediate fills never
  // substitute the basis price for missing Mark evidence.
  const mark = positive(input.mark) ? new D(input.mark).div(input.price) : new D(1);
  // Unrealized result per notional at entry: (Mark − price) × direction.
  const opening = mark.sub(1).mul(side);
  const loss = Decimal.max(0, opening.neg());
  let rates: [Decimal, Decimal][];
  if (input.marginMode === 'isolated') {
    // A new Isolated margin + its Mark result must exceed maintenance + closing fee.
    if (input.opening && margin.add(opening).sub(mark.mul(maintenance)).lte(0)) return { state: 'unavailable', reason: 'maintenance' };
    const rate = fee.add(margin);
    rates = [[free, rate], [base, rate], [buffer, rate]];
  } else {
    // Margin and maintenance are on Mark; a Mark below the price is no relief.
    const valued = Decimal.max(mark, 1);
    rates = [
      [free, fee.add(valued.mul(margin)).add(loss)],
      [base, fee],
      [buffer, fee.add(valued.mul(maintenance)).add(loss)],
    ];
  }
  let limit: Decimal | null = null;
  for (const [available, rate] of rates) {
    if (rate.lte(0)) continue;
    const amount = Decimal.max(0, available).div(rate);
    limit = limit === null ? amount : Decimal.min(limit, amount);
  }
  if (limit === null) return { state: 'unavailable', reason: 'collateral' };
  return {
    state: 'ready',
    limit: limit.toDecimalPlaces(8, Decimal.ROUND_DOWN).toFixed(),
    max: cents(limit.mul(new D(1).sub(FUTURES_AMOUNT_HEADROOM))),
  };
}

/** A capacity that is also held under another amount limit (the 5x cap): the smaller one, with the same headroom. */
export function futuresCapacityWithin(capacity: FuturesEntryCapacity, amountLimit: string | null): FuturesEntryCapacity {
  if (capacity.state !== 'ready' || amountLimit === null || new D(capacity.limit).lte(amountLimit)) return capacity;
  return { state: 'ready', limit: amountLimit, max: cents(new D(amountLimit).mul(new D(1).sub(FUTURES_AMOUNT_HEADROOM))) };
}

/** `ratio` of a capacity, rounded down to cents ('0' when nothing fits). */
export function futuresAmountAtRatio(capacity: string, ratio: number) {
  if (!Number.isFinite(ratio) || ratio < 0 || ratio > 1) return '0';
  return cents(new D(capacity).mul(ratio));
}

/** Where an amount sits on a capacity, 0–1 (an over-limit amount reads 100%). */
export function futuresAmountRatio(amount: string, capacity: string | null) {
  if (!capacity || !AMOUNT.test(amount.trim())) return 0;
  const total = new D(capacity);
  if (total.lte(0)) return 0;
  return Math.min(1, new D(amount.trim()).div(total).toNumber());
}

/** Whether a valid amount is above an estimated limit (unknown is never over). */
export function futuresAmountExceeds(amount: string, limit: string | null | undefined) {
  if (!limit || !AMOUNT.test(amount.trim())) return false;
  return new D(amount.trim()).gt(limit);
}

export type FuturesEstimatedLiquidationPrice =
  | { state: 'ready'; price: string }
  | { state: 'none' }
  | { state: 'unavailable' };

/**
 * Pre-entry estimated liquidation price mirroring backend `planFuturesExecution`
 * and `isolatedLiquidationPrice` (FUTURES_MMR = 0.005 + trade fee rate, precision 60).
 * Cross positions share collateral and have no individual liquidation price,
 * matching backend `presentPositionRisk` (`liquidationPrice: null`).
 *
 * When increasing an existing isolated position, backend derives the new
 * `isolatedMargin` from stored `entryNotional + rawNotional` while computing
 * `averageEntryPrice` from `oldQty * averageEntryPrice + rawNotional`. Since
 * `GET /futures/positions` does not expose `entryNotional` directly, we use
 * the margin-derived upper estimate and check sensitivity at display precision.
 * Each partial reduce rounds margin up separately, so the history cannot be
 * reconstructed exactly from this snapshot.
 */
export function futuresEstimatedLiquidationPrice(input: {
  marginMode: MarginMode;
  direction: Direction;
  leverage: number;
  quantity: string | null | undefined;
  price: string | null | undefined;
  feeRate: string | null | undefined;
  displayPriceDecimals?: number | null;
  position?: {
    quantity: string;
    averageEntryPrice: string;
    isolatedMargin: string;
    entryNotional?: string | null;
    direction?: Direction;
    leverage: number;
    marginMode: MarginMode;
  } | null;
}): FuturesEstimatedLiquidationPrice {
  if (input.marginMode !== 'isolated') return { state: 'unavailable' };
  if (
    !isFuturesLeverage(input.leverage) ||
    !positive(input.quantity) ||
    !positive(input.price) ||
    !input.feeRate ||
    !FEE.test(input.feeRate)
  ) {
    return { state: 'unavailable' };
  }

  const addQty = new D(input.quantity);
  const entryPrice = new D(input.price);
  const rawNotional = addQty.mul(entryPrice);
  const notional = rawNotional.toDecimalPlaces(8, Decimal.ROUND_HALF_UP);
  if (notional.lte(0) || !inRange(notional)) return { state: 'unavailable' };

  let alternateMargin: Decimal | undefined;
  let totalQty = addQty;
  let averageEntryPrice = entryPrice;
  let isolatedMargin = rawNotional
    .div(input.leverage)
    .toDecimalPlaces(8, Decimal.ROUND_CEIL);

  if (input.position) {
    if (
      input.position.marginMode !== 'isolated' ||
      (input.position.direction !== undefined && input.position.direction !== input.direction) ||
      !isFuturesLeverage(input.position.leverage) ||
      !positive(input.position.quantity) ||
      !positive(input.position.averageEntryPrice)
    ) {
      return { state: 'unavailable' };
    }
    const existingMargin = signed(input.position.isolatedMargin);
    if (!existingMargin || existingMargin.lte(0)) {
      return { state: 'unavailable' };
    }
    const oldQty = new D(input.position.quantity);
    const oldAvgNotional = oldQty.mul(input.position.averageEntryPrice);
    totalQty = oldQty.add(addQty);
    averageEntryPrice = oldAvgNotional
      .add(rawNotional)
      .div(totalQty)
      .toDecimalPlaces(8, Decimal.ROUND_HALF_UP);
    const position = input.position;
    const marginAfter = (basis: Decimal) => {
      const derived = basis.add(rawNotional).div(input.leverage).toDecimalPlaces(8, Decimal.ROUND_CEIL);
      return position.leverage === input.leverage ? Decimal.max(existingMargin, derived) : derived;
    };
    if (position.entryNotional != null) {
      if (!positiveEntryNotional(position.entryNotional)) return { state: 'unavailable' };
      isolatedMargin = marginAfter(new D(position.entryNotional));
    } else {
      // One ceil_8 can overstate basis by up to leverage × 1e-8 USD.
      // A smaller quantity × average also checks for accumulated reduce rounding.
      const upper = existingMargin.mul(position.leverage);
      const lower = existingMargin.sub('0.00000001').mul(position.leverage);
      isolatedMargin = marginAfter(upper);
      alternateMargin = marginAfter(Decimal.min(lower, oldAvgNotional));
    }
  }

  if (!inRange(totalQty) || !inRange(averageEntryPrice) || !inRange(isolatedMargin)) {
    return { state: 'unavailable' };
  }

  const entry = totalQty.mul(averageEntryPrice);
  const rate = new D(FUTURES_MAINTENANCE_RATE).add(input.feeRate);
  const long = input.direction === 'long';
  const denominator = totalQty.mul(long ? new D(1).sub(rate) : new D(1).add(rate));
  if (denominator.lte(0)) return { state: 'none' };
  const liquidation = (margin: Decimal) => (long ? entry.sub(margin) : entry.add(margin))
    .div(denominator)
    .toDecimalPlaces(8, long ? Decimal.ROUND_CEIL : Decimal.ROUND_FLOOR);
  const price = liquidation(isolatedMargin);
  if (alternateMargin && !alternateMargin.eq(isolatedMargin)) {
    const alternate = liquidation(alternateMargin);
    const digits = input.displayPriceDecimals ?? 2;
    const places = Number.isInteger(digits) && digits >= 0 ? Math.min(8, digits) : 2;
    if (price.gt(0) !== alternate.gt(0) || !price.toDecimalPlaces(places).eq(alternate.toDecimalPlaces(places)))
      return { state: 'unavailable' };
  }
  if (long && price.lte(0)) return { state: 'none' };
  if (!inRange(price) || price.lte(0)) return { state: 'unavailable' };
  return { state: 'ready', price: price.toFixed() };
}
