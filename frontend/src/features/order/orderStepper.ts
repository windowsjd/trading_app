import Decimal from 'decimal.js';

/**
 * The −/+ steps beside an order's size field (2026-12-24), in the field's own
 * unit. A step only types a new value into the field: the form validates,
 * previews and sends it exactly as a typed one, so no ratio, fee buffer,
 * reservation or rounding rule changes. The steps are:
 * - shares (stocks): 1주 — a fractional market quantity keeps its fraction;
 * - USD amounts (crypto Spot buy/sell, conditional crypto buy, futures
 *   notional): 10 USD — the typed cents are kept;
 * - a crypto quantity (conditional crypto sell): one unit of its last typed
 *   decimal place (0.123 → 0.001), so the precision the user chose is kept;
 *   nothing typed yet, there is no place to step (pick a ratio or type).
 */
export type OrderStepUnit = 'share' | 'usd' | 'quantity';

export const SHARE_STEP = '1';
export const USD_STEP = '10';

const NUMBER = /^(?:\d+(?:\.\d*)?|\.\d+)$/u;

/** The step for `value` in `unit`, or null when there is none (an empty crypto quantity). */
export function orderStepSize(value: string, unit: OrderStepUnit): string | null {
  if (unit === 'share') return SHARE_STEP;
  if (unit === 'usd') return USD_STEP;
  const trimmed = value.trim();
  if (!NUMBER.test(trimmed)) return null;
  const decimals = trimmed.includes('.') ? trimmed.split('.')[1].length : 0;
  return decimals === 0 ? '1' : new Decimal(1).div(new Decimal(10).pow(decimals)).toFixed(decimals);
}

/**
 * The field's value one step up or down, or null when the step does not apply:
 * an unreadable value, nothing typed for −, or a result that would not stay
 * above zero (the field never steps to 0 or below).
 */
export function stepOrderValue(value: string, unit: OrderStepUnit, direction: 1 | -1): string | null {
  const trimmed = value.trim();
  const step = orderStepSize(trimmed, unit);
  if (!step) return null;
  if (!trimmed) return direction > 0 ? step : null;
  if (!NUMBER.test(trimmed)) return null;
  const current = new Decimal(trimmed);
  const next = current.plus(new Decimal(step).times(direction));
  if (next.lte(0)) return null;
  // Keep the typed precision (12.30 + 10 → 22.30), never more digits than typed or stepped.
  const typed = trimmed.includes('.') ? trimmed.split('.')[1].length : 0;
  const stepped = step.includes('.') ? step.split('.')[1].length : 0;
  return next.toFixed(Math.max(typed, stepped));
}

/** Whether − / + would change the field now. */
export function orderStepAvailability(value: string, unit: OrderStepUnit) {
  return { decrease: stepOrderValue(value, unit, -1) !== null, increase: stepOrderValue(value, unit, 1) !== null };
}

/** The spoken step (`1주`, `10 USD`, `0.001`). */
export function orderStepLabel(value: string, unit: OrderStepUnit, quantityUnit = '') {
  const step = orderStepSize(value, unit);
  if (!step) return null;
  return unit === 'share' ? `${step}주` : unit === 'usd' ? `${step} USD` : `${step}${quantityUnit ? ` ${quantityUnit}` : ''}`;
}
