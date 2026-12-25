import type { Prisma } from '../generated/prisma/client';
import { generalSeasonErrors } from './general-season-errors';

/**
 * Refuses a NEW financial command of a general account that has not chosen
 * 이어가기 or 초기화 for the running season
 * (docs/general-season-contract.md §6). Season mode, beginner accounts,
 * accounts opened during the season and every moment without an approved
 * running season pass.
 *
 * Call it inside the command's account lock, after its idempotent replay: a
 * finished command still answers a retry. Never call it for work an earlier
 * command already registered (fills, triggers, liquidation), a cancellation
 * or a Futures reduce/close.
 *
 * The clock is the database's, read after the lock. A transaction that began
 * before the entry was confirmed is refused too: it waited for the entry, so
 * its member sent it for the assets the account had before.
 */
export async function assertGeneralSeasonEntered(
  client: Pick<Prisma.TransactionClient, '$queryRaw'>,
  account: { id: string; mode: string },
): Promise<void> {
  if (account.mode !== 'general') return;
  const [awaiting] = await client.$queryRaw<Array<{ seasonId: string }>>`
    SELECT s."id" AS "seasonId"
    FROM "trading_accounts" a
    JOIN "general_seasons" s
      ON s."status" IN ('scheduled', 'active', 'ended')
      AND s."start_at" <= clock_timestamp() AT TIME ZONE 'UTC'
      AND s."end_at" > clock_timestamp() AT TIME ZONE 'UTC'
    LEFT JOIN "general_season_entries" e
      ON e."general_season_id" = s."id" AND e."trading_account_id" = a."id"
    WHERE a."id" = ${account.id}
      AND a."opened_at" < s."start_at"
      AND (
        e."id" IS NULL
        OR date_trunc('milliseconds', transaction_timestamp()) AT TIME ZONE 'UTC'
          <= e."created_at"
      )
  `;
  if (awaiting) throw generalSeasonErrors.entryRequired(awaiting.seasonId);
}
