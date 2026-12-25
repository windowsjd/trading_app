import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { apiErrorCode } from '../common/api-error-code';
import { PrismaService } from '../prisma/prisma.service';
import { GENERAL_ACCOUNT_INITIAL_CAPITAL_KRW } from '../trading-accounts/general-account.policy';
import {
  BoundaryPriceService,
  type MissingPrice,
} from './boundary-price.service';
import {
  readHoldingsAsOf,
  totalAssetAt,
  type BoundaryPrices,
} from './boundary-valuation';
import { BOUNDARY_GRACE_MS, type SeasonClock } from './general-season.policy';
import {
  countEntryFills,
  SEASON_ACCOUNT_TRANSACTION,
  valuationColumns,
} from './season-entry';

const CONCURRENCY = 4;

export type BoundarySeason = SeasonClock & { id: string };

export type ClosingPass = {
  closed: number;
  /** Entries still without a closing total: missing price or a failure. */
  waiting: number;
  missingPrices: MissingPrice[];
  failures: Array<{ tradingAccountId: string; code: string }>;
};

/**
 * Closes an ended season for every account that took part: its total as of
 * the season's end, one transaction per account
 * (docs/general-season-contract.md §3, §9). A season's START needs nothing
 * here: a member's baseline is set when the member confirms the entry
 * (GeneralSeasonEntryService), and no account is ever reset by a worker.
 *
 * Re-runnable at any point: an entry is pending exactly while its closing
 * total is missing, and a filled one is never computed again.
 */
@Injectable()
export class SeasonBoundaryService {
  private readonly logger = new Logger(SeasonBoundaryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly prices: BoundaryPriceService,
  ) {}

  /** The seasons whose closing totals may be taken at `now`, oldest first. */
  dueClosings<T extends BoundarySeason>(seasons: readonly T[], now: Date): T[] {
    return seasons
      .filter(
        (season) => now.getTime() >= season.endAt.getTime() + BOUNDARY_GRACE_MS,
      )
      .sort((left, right) => left.endAt.getTime() - right.endAt.getTime());
  }

  /**
   * Entries of general accounts opened DURING a season: 10,000,000 at the
   * opening instant, which needs no valuation. The only automatic entry.
   */
  async enterNewAccounts(season: BoundarySeason): Promise<number> {
    return this.prisma.$executeRaw`
      INSERT INTO "general_season_entries" (
        "id", "general_season_id", "trading_account_id", "user_id",
        "baseline_krw", "baseline_at", "baseline_reason",
        "total_asset_krw", "return_rate", "valued_at", "peak_total_krw",
        "reached_return_at", "updated_at"
      )
      SELECT gen_random_uuid()::text, ${season.id}, a."id", a."user_id",
        ${GENERAL_ACCOUNT_INITIAL_CAPITAL_KRW}::numeric, a."opened_at", 'account_opened',
        ${GENERAL_ACCOUNT_INITIAL_CAPITAL_KRW}::numeric, 0, a."opened_at",
        ${GENERAL_ACCOUNT_INITIAL_CAPITAL_KRW}::numeric,
        a."opened_at", CURRENT_TIMESTAMP
      FROM "trading_accounts" a
      WHERE a."mode" = 'general' AND a."status" <> 'closed'
        AND a."opened_at" >= ${season.startAt} AND a."opened_at" < ${season.endAt}
      ON CONFLICT ("general_season_id", "trading_account_id") DO NOTHING
    `;
  }

  /**
   * Closes pending entries until none are left or `deadline` passes. An
   * account that cannot be valued now never stops the others.
   */
  async close(season: BoundarySeason, deadline: Date): Promise<ClosingPass> {
    const pending = await this.prisma.generalSeasonEntry.findMany({
      where: {
        generalSeasonId: season.id,
        closingTotalKrw: null,
        excludedAt: null,
      },
      select: { tradingAccountId: true },
      orderBy: { tradingAccountId: 'asc' },
    });
    const missing = new Map<string, MissingPrice>();
    const failures: ClosingPass['failures'] = [];
    let closed = 0;
    let next = 0;
    const worker = async () => {
      while (next < pending.length && Date.now() < deadline.getTime()) {
        const { tradingAccountId } = pending[next++];
        try {
          const outcome = await this.closeAccount(season, tradingAccountId);
          if (outcome.done) closed += 1;
          for (const price of outcome.missing)
            missing.set(`${price.kind}:${price.refId}`, price);
        } catch (caught) {
          const code = apiErrorCode(caught, 'BOUNDARY_ACCOUNT_FAILED');
          failures.push({ tradingAccountId, code });
          this.logFailure(season, tradingAccountId, code);
        }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    return {
      closed,
      waiting: pending.length - closed,
      missingPrices: [...missing.values()],
      failures,
    };
  }

  /**
   * Closes ONE account's ended seasons now, so its owner need not wait for
   * the worker's turn. A failure changes nothing: the caller checks what is
   * still pending under the account lock.
   */
  async closeAccountSeasons(
    tradingAccountId: string,
    now: Date,
  ): Promise<void> {
    const entries = await this.prisma.generalSeasonEntry.findMany({
      where: {
        tradingAccountId,
        closingTotalKrw: null,
        excludedAt: null,
        generalSeason: {
          status: { in: ['scheduled', 'active', 'ended'] },
          endAt: { lte: now },
        },
      },
      select: {
        generalSeason: {
          select: { id: true, status: true, startAt: true, endAt: true },
        },
      },
    });
    for (const season of this.dueClosings(
      entries.map((entry) => entry.generalSeason),
      now,
    ))
      try {
        await this.closeAccount(season, tradingAccountId);
      } catch (caught) {
        this.logFailure(
          season,
          tradingAccountId,
          apiErrorCode(caught, 'BOUNDARY_ACCOUNT_FAILED'),
        );
      }
  }

  /** One account's closing total. Safe to repeat and to run concurrently. */
  async closeAccount(
    season: BoundarySeason,
    tradingAccountId: string,
  ): Promise<{ done: boolean; missing: MissingPrice[] }> {
    // Prices are pinned before the account is locked: they are shared by
    // every account and outlive this one's transaction.
    const { prices, missing } = await this.prices.resolve(
      await readHoldingsAsOf(this.prisma, tradingAccountId, season.endAt),
      season.endAt,
    );
    const done = await this.prisma.$transaction(
      (tx) => this.closeLocked(tx, season, tradingAccountId, prices),
      SEASON_ACCOUNT_TRANSACTION,
    );
    return { done, missing: done ? [] : missing };
  }

  private async closeLocked(
    tx: Prisma.TransactionClient,
    { id: generalSeasonId, endAt: at }: BoundarySeason,
    tradingAccountId: string,
    prices: BoundaryPrices,
  ): Promise<boolean> {
    // The fence every money path of this account takes.
    await tx.$queryRaw`
      SELECT "id" FROM "trading_accounts" WHERE "id" = ${tradingAccountId} FOR UPDATE
    `;
    const entry = await tx.generalSeasonEntry.findUnique({
      where: {
        generalSeasonId_tradingAccountId: { generalSeasonId, tradingAccountId },
      },
    });
    if (!entry || entry.closingTotalKrw || entry.excludedAt) return true;
    const { baselineKrw } = entry;
    const total = totalAssetAt(
      await readHoldingsAsOf(tx, tradingAccountId, at),
      prices,
    );
    // An entry without a baseline is always excluded (DB check).
    if (total === null || !baselineKrw) return false;
    const fills = await countEntryFills(tx, [entry.id], at);
    await tx.generalSeasonEntry.update({
      where: { id: entry.id },
      data: {
        ...valuationColumns(
          { ...entry, baselineKrw },
          { totalKrw: total, at, fillCount: fills.get(entry.id) ?? 0 },
        ),
        closingTotalKrw: total,
        closingAt: at,
      },
    });
    return true;
  }

  private logFailure(
    season: BoundarySeason,
    tradingAccountId: string,
    code: string,
  ): void {
    this.logger.error(
      JSON.stringify({
        event: 'general_season_boundary_account_failed',
        boundaryAt: season.endAt.toISOString(),
        tradingAccountId,
        code,
      }),
    );
  }
}
