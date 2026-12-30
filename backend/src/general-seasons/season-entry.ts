import { Prisma } from '../generated/prisma/client';
import {
  advanceStanding,
  seasonReturnRate,
  type LiveStanding,
} from './general-season.policy';

/** Entry columns shared by the entry, the boundary, the reset and the ranking. */

/** One account's entry, reset or closing under its row lock; never minutes. */
export const SEASON_ACCOUNT_TRANSACTION = {
  timeout: 30_000,
  maxWait: 10_000,
} as const;

export type EntryBaseline =
  | {
      reason: 'carry_over';
      krw: Prisma.Decimal;
      at: Date;
      /** KRW each held instrument was worth inside `krw` (season-qualification). */
      investments: Record<string, string>;
    }
  | {
      reason: 'transition_reset' | 'season_reset';
      krw: Prisma.Decimal;
      at: Date;
      resetId: string;
    };

/**
 * Everything counted from a baseline, starting over at it: a new entry, or
 * the entry of an account that just reset.
 */
export function baselineColumns(baseline: EntryBaseline) {
  return {
    baselineKrw: baseline.krw,
    baselineAt: baseline.at,
    baselineReason: baseline.reason,
    baselineResetId: 'resetId' in baseline ? baseline.resetId : null,
    // A reset cleared the account: nothing it held before counts any more.
    carriedInvestmentsJson:
      'investments' in baseline ? baseline.investments : {},
    totalAssetKrw: baseline.krw,
    returnRate: seasonReturnRate(baseline.krw, baseline.krw),
    valuedAt: baseline.at,
    peakTotalKrw: baseline.krw,
    maxDrawdown: new Prisma.Decimal(0),
    totalFillCount: 0,
    reachedReturnAt: baseline.at,
    currentRank: null,
  };
}

/** The entry columns after one more confirmed valuation. */
export function valuationColumns(
  entry: LiveStanding & { baselineKrw: Prisma.Decimal },
  valuation: { totalKrw: Prisma.Decimal; at: Date; fillCount: number },
) {
  return {
    totalAssetKrw: valuation.totalKrw,
    valuedAt: valuation.at,
    totalFillCount: valuation.fillCount,
    ...advanceStanding(entry, {
      totalKrw: valuation.totalKrw,
      baselineKrw: entry.baselineKrw,
      at: valuation.at,
    }),
  };
}

/**
 * Executed Spot orders and Futures executions of each entry since its own
 * baseline, before `until`. Ranking tie-break only.
 */
export async function countEntryFills(
  client: Pick<Prisma.TransactionClient, '$queryRaw'>,
  entryIds: string[],
  until: Date,
): Promise<Map<string, number>> {
  if (entryIds.length === 0) return new Map();
  const rows = await client.$queryRaw<Array<{ id: string; fills: number }>>`
    SELECT e."id",
      ((SELECT count(*) FROM "orders" o
          WHERE o."trading_account_id" = e."trading_account_id"
            AND o."status" = 'executed'
            AND o."executed_at" >= e."baseline_at"
            AND o."executed_at" < ${until})
       + (SELECT count(*) FROM "futures_executions" f
          WHERE f."trading_account_id" = e."trading_account_id"
            AND f."executed_at" >= e."baseline_at"
            AND f."executed_at" < ${until}))::int AS "fills"
    FROM "general_season_entries" e
    WHERE e."id" = ANY(${entryIds}::text[])
  `;
  return new Map(rows.map((row) => [row.id, row.fills]));
}
