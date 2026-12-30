import { Prisma } from '../generated/prisma/client';
import { monetaryScale, roundDecimalHalfUp } from '../fx/fx-decimal-policy';
import type { QualificationFill } from './qualification-fills';

/**
 * The investment rule of both modes (2026-12-30): a member is ranked at the
 * end after putting at least `minInvestmentRatio` of their starting assets
 * into each of at least `minInstrumentCount` instruments. It replaced an
 * activity rule (instrument count + 300% turnover) that two all-in round
 * trips could pass and a patient, diversified holder could not.
 *
 * Money put in: what the member brought in at the baseline (general mode,
 * 이어가기) plus every buy since. Spot counts the executed amount; Futures the
 * position amount (`notional`) of opens and increases, NOT divided by
 * leverage. Sells, reductions and closes never add or take away.
 */

/** What a new season is created with. A season is judged by its own row. */
export const FINAL_RANKING_RULE = {
  minInstrumentCount: 3,
  minInvestmentRatio: '0.05',
} as const;

/** KRW per instrument key, exact (rounded only when compared or stored). */
export type InstrumentInvestments = Map<string, Prisma.Decimal>;

/**
 * KRW an instrument needs, on the 8-place money grid, rounded UP: for an
 * 8-place amount A, `A >= exact` and `A >= ceil8(exact)` are the same test.
 */
export function minInvestmentKrw(
  startingAssetKrw: Prisma.Decimal | string,
  ratio: Prisma.Decimal | string,
): Prisma.Decimal {
  return new Prisma.Decimal(startingAssetKrw)
    .mul(ratio)
    .toDecimalPlaces(monetaryScale, Prisma.Decimal.ROUND_UP);
}

export function addInvestment(
  investments: InstrumentInvestments,
  instrument: string,
  krw: Prisma.Decimal,
): void {
  investments.set(
    instrument,
    (investments.get(instrument) ?? new Prisma.Decimal(0)).add(krw),
  );
}

/** The KRW one buy or Futures entry put into its instrument. */
export function investedKrw(fill: QualificationFill): Prisma.Decimal {
  return fill.krwRate ? fill.amount.mul(fill.krwRate) : fill.amount;
}

/** Instruments with at least the minimum; exactly the minimum counts. */
export function countRecognizedInstruments(
  investments: InstrumentInvestments,
  minimumKrw: Prisma.Decimal,
): number {
  // Starting assets at or below zero have no meaningful 5%.
  if (!minimumKrw.gt(0)) return 0;
  return [...investments.values()].filter((krw) =>
    roundDecimalHalfUp(krw, monetaryScale).gte(minimumKrw),
  ).length;
}
