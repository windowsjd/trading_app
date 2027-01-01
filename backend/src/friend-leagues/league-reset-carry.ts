import { Logger } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { advanceGeneralPerformance } from '../portfolio/general-performance.policy';

/**
 * Carries an account's return over a reset
 * (docs/friend-league-contract.md §4): the ended epoch's result is multiplied
 * into the carry and the base restarts at 1, so a loss before the reset stays
 * in the league's return.
 *
 * This is the only league work inside a financial transaction, so it must not
 * be able to fail, block or slow the reset:
 *   * it runs in its own savepoint; any error undoes only itself,
 *   * it waits at most `LOCK_WAIT` for a row the ranking is publishing,
 *   * what it misses is not lost: every entry stores the epoch its index
 *     belongs to, and the league worker rebuilds a missed step from the reset
 *     row (league-epoch-repair.service.ts).
 *
 * It takes no account lock and never waits for one while holding a league row.
 */

const logger = new Logger('LeagueResetCarry');
const LOCK_WAIT = '500ms';

/** The ended epoch as the reset transaction read it, under the account lock. */
export type EndedPerformanceEpoch = {
  /** Its last stored state. */
  state: Parameters<typeof advanceGeneralPerformance>[0]['previous'];
  /** The account's total at the reset; null when it could not be valued. */
  closingTotalKrw: Prisma.Decimal | null;
};

/** The ended epoch's factor at the reset, or null when it is unknown. */
export function closingEpochIndex(
  ended: EndedPerformanceEpoch,
): Prisma.Decimal | null {
  if (ended.closingTotalKrw === null) return null;
  return advanceGeneralPerformance({
    previous: ended.state,
    currentTotalAssetKrw: ended.closingTotalKrw,
    // Principal does not move the factor; only the recorded PnL uses it.
    cumulativeExternalFundingKrw: '0',
  }).timeWeightedReturnFactor;
}

export async function carryLeagueReturnsOverReset(
  tx: Prisma.TransactionClient,
  input: {
    tradingAccountId: string;
    /** The epoch this reset opens (n for the n-th reset). */
    newEpochSequence: number;
    ended: EndedPerformanceEpoch;
  },
): Promise<void> {
  try {
    // An unknown closing falls back to each entry's last stored index.
    const closing = closingEpochIndex(input.ended)?.toFixed(18) ?? null;
    await tx.$transaction(async (savepoint) => {
      const [{ previous }] = await savepoint.$queryRaw<
        Array<{ previous: string }>
      >`SELECT current_setting('lock_timeout') AS "previous"`;
      await savepoint.$queryRaw`
        SELECT set_config('lock_timeout', ${LOCK_WAIT}, true)`;
      await savepoint.$executeRaw`
        UPDATE "friend_league_entries" e SET
          "carry_index" = CASE WHEN e."base_index" IS NULL THEN e."carry_index"
            ELSE round(e."carry_index" * COALESCE(${closing}::numeric, e."last_index", e."base_index") / e."base_index", 18) END,
          "base_index" = 1,
          "last_index" = 1,
          "epoch_sequence" = ${input.newEpochSequence},
          "updated_at" = CURRENT_TIMESTAMP
        FROM "friend_league_rounds" r
        WHERE r."id" = e."round_id"
          AND r."status" IN ('running', 'closing')
          AND e."trading_account_id" = ${input.tradingAccountId}
          AND e."closing_at" IS NULL
          AND e."epoch_sequence" = ${input.newEpochSequence - 1}
      `;
      await savepoint.$queryRaw`
        SELECT set_config('lock_timeout', ${previous}, true)`;
    });
  } catch {
    // The reset goes on; the worker repairs the entries (see above).
    logger.warn(
      JSON.stringify({
        event: 'friend_league_reset_carry_deferred',
        tradingAccountId: input.tradingAccountId,
        epochSequence: input.newEpochSequence,
      }),
    );
  }
}
