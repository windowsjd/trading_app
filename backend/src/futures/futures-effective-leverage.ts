import type { FuturesDirection, Prisma } from '../generated/prisma/client';
import type { ValuedFuturesPosition } from '../portfolio/valued-futures';
import { futuresDecimal, futuresPnl } from './futures-math';

/**
 * The effective-leverage cap of new Futures exposure (2026-12-30,
 * docs/futures-api-contract.md 「Effective leverage cap」).
 *
 * Effective leverage = every open Futures position amount at its Mark, long
 * and short ADDED, divided by the whole account's total assets. The leverage a
 * position is set to does not matter. The cap keeps one lucky all-in trade
 * from deciding a ranking; it refuses more exposure and never touches a
 * position that a loss has already pushed past it.
 *
 * This file is the only place the ratio is computed: market entries, limit
 * registration, changes and fills, triggered conditional entries, the order
 * screen's limit and the cancel notice all go through `assessExposure`.
 */
export const MAX_EFFECTIVE_LEVERAGE = 5;
/** From here on a pending limit entry says it may be canceled at its fill. */
export const CANCEL_WARNING_EFFECTIVE_LEVERAGE = 4;

/** One valuation: the total, its USD/KRW and the Marks it was made with. */
export type FuturesExposure = {
  totalAssetKrw: Prisma.Decimal;
  usdKrwRate: Prisma.Decimal;
  positions: readonly ValuedFuturesPosition[];
};

export type ExposureAssessment = {
  /** Above the cap; exactly at the cap is allowed. */
  exceeded: boolean;
  /** At or above the warning level. */
  nearCap: boolean;
  /** USD of position amount that still fits, rounded down; never negative. */
  remainingUsd: Prisma.Decimal;
};

/** The exposure with `addedUsd` of new position amount on top. */
export function assessExposure(
  exposure: FuturesExposure,
  addedUsd: Prisma.Decimal | string = '0',
): ExposureAssessment {
  const total = futuresDecimal(exposure.totalAssetKrw);
  const notionalUsd = exposure.positions.reduce(
    (sum, position) =>
      sum.add(futuresDecimal(position.quantity).mul(position.markPrice)),
    futuresDecimal(addedUsd),
  );
  const notionalKrw = notionalUsd.mul(exposure.usdKrwRate);
  const remaining = total
    .mul(MAX_EFFECTIVE_LEVERAGE)
    .div(exposure.usdKrwRate)
    .sub(notionalUsd);
  return {
    exceeded: notionalKrw.gt(total.mul(MAX_EFFECTIVE_LEVERAGE)),
    nearCap: notionalKrw.gte(total.mul(CANCEL_WARNING_EFFECTIVE_LEVERAGE)),
    remainingUsd: remaining.gt(0)
      ? remaining.toDecimalPlaces(8, 1) // ROUND_DOWN
      : futuresDecimal('0'),
  };
}

/** The same account with one contract's Mark moved to `price`: its positions
 * (both directions) and the total assets follow, nothing else does. */
export function repriceExposure(
  exposure: FuturesExposure,
  instrumentId: string,
  price: Prisma.Decimal,
): FuturesExposure {
  let pnlUsd = futuresDecimal('0');
  const positions = exposure.positions.map((position) => {
    if (position.instrumentId !== instrumentId) return position;
    const pnlAt = (mark: Prisma.Decimal) =>
      futuresPnl(
        position.direction,
        position.averageEntryPrice,
        mark,
        position.quantity,
      );
    pnlUsd = pnlUsd.add(pnlAt(price)).sub(pnlAt(position.markPrice));
    return { ...position, markPrice: price };
  });
  return {
    ...exposure,
    totalAssetKrw: futuresDecimal(exposure.totalAssetKrw).add(
      pnlUsd.mul(exposure.usdKrwRate),
    ),
    positions,
  };
}

export type LimitEntryTerms = {
  instrumentId: string;
  direction: FuturesDirection;
  quantity: Prisma.Decimal | string;
  limitPrice: Prisma.Decimal | string;
};

/** What a pending limit entry adds to the exposure. */
export const limitEntryNotional = (
  entry: Pick<LimitEntryTerms, 'quantity' | 'limitPrice'>,
) => futuresDecimal(entry.quantity).mul(entry.limitPrice.toString());

/** `immediate`: canceled as soon as its price comes. `possible`: may be. */
export type LimitEntryCancelNotice = 'immediate' | 'possible' | null;

/**
 * Whether a limit entry would be canceled instead of filled when the price
 * reaches it, everything else as it is now. `immediate` is the fill's own
 * check on the repriced account, so it says what the fill will do; only
 * `possible` also counts the other pending entries, which may fill first.
 *
 * `markPrice` is the contract's current Mark, if known. An entry whose limit
 * the price has already passed fills at that price, not at its limit.
 */
export function limitEntryCancelNotice(
  exposure: FuturesExposure,
  entry: LimitEntryTerms,
  otherPendingUsd: Prisma.Decimal | string,
  markPrice: Prisma.Decimal | null = null,
): LimitEntryCancelNotice {
  const limit = futuresDecimal(entry.limitPrice);
  const passed =
    markPrice !== null &&
    (entry.direction === 'long' ? markPrice.lt(limit) : markPrice.gt(limit));
  const price = passed ? futuresDecimal(markPrice) : limit;
  const atFill = repriceExposure(exposure, entry.instrumentId, price);
  const filled = futuresDecimal(entry.quantity).mul(price);
  if (assessExposure(atFill, filled).exceeded) return 'immediate';
  return assessExposure(atFill, filled.add(otherPendingUsd.toString())).nearCap
    ? 'possible'
    : null;
}
