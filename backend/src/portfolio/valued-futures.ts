import { Prisma, type FuturesDirection } from '../generated/prisma/client';
import type { PortfolioValuationResult } from './portfolio-valuation.policy';

/** One open Futures position exactly as a valuation valued it. */
export type ValuedFuturesPosition = {
  instrumentId: string;
  direction: FuturesDirection;
  quantity: Prisma.Decimal;
  averageEntryPrice: Prisma.Decimal;
  markPrice: Prisma.Decimal;
};

/**
 * The open Futures positions behind `totalAssetKrw`, with the Marks that total
 * used: whoever measures them against the total uses the same prices.
 */
export function valuedFuturesPositions(
  valuation: Pick<PortfolioValuationResult, 'futuresValuationJson'>,
): ValuedFuturesPosition[] {
  const { positions } = (valuation.futuresValuationJson ?? {}) as {
    positions?: Array<{
      instrumentId: string;
      direction: FuturesDirection;
      quantity: string;
      averageEntryPrice: string;
      markPrice: string;
    }>;
  };
  return (positions ?? []).map((position) => ({
    instrumentId: position.instrumentId,
    direction: position.direction,
    quantity: new Prisma.Decimal(position.quantity),
    averageEntryPrice: new Prisma.Decimal(position.averageEntryPrice),
    markPrice: new Prisma.Decimal(position.markPrice),
  }));
}
