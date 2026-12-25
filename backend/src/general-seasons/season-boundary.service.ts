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
import {
  BOUNDARY_GRACE_MS,
  generalSeasonPhase,
  type SeasonClock,
} from './general-season.policy';
import { GeneralSeasonResetWriter } from './general-season-reset.writer';
import { findPendingBoundary } from './general-season-state';
import {
  baselineColumns,
  countEntryFills,
  valuationColumns,
} from './season-entry';

/** A clearing of one large account plus its ledger rows; never minutes. */
export const RESET_TRANSACTION = { timeout: 30_000, maxWait: 10_000 } as const;
const CONCURRENCY = 4;

export type SeasonBoundary = {
  at: Date;
  ending: (SeasonClock & { id: string }) | null;
  starting: (SeasonClock & { id: string }) | null;
};

export type BoundaryPass = {
  settled: number;
  /** Accounts still without a value: missing price, older boundary, failure. */
  waiting: number;
  missingPrices: MissingPrice[];
  failures: Array<{ tradingAccountId: string; code: string }>;
};

/**
 * Settles one season boundary T for every general account: the ending
 * season's closing total, the transition reset where the member chose it, and
 * the next season's baseline — one transaction per account, from the account
 * as of T (docs/general-season-contract.md §3, §6, §9).
 *
 * Re-runnable at any point: an account is pending exactly while a row or a
 * total is missing, and a filled one is never computed again.
 */
@Injectable()
export class SeasonBoundaryService {
  private readonly logger = new Logger(SeasonBoundaryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly prices: BoundaryPriceService,
    private readonly resetWriter: GeneralSeasonResetWriter,
  ) {}

  /** The boundaries due at `now`, oldest first. Seasons share a boundary. */
  dueBoundaries(
    seasons: ReadonlyArray<SeasonClock & { id: string }>,
    now: Date,
  ): SeasonBoundary[] {
    const due = (at: Date) => now.getTime() >= at.getTime() + BOUNDARY_GRACE_MS;
    const boundaries = new Map<number, SeasonBoundary>();
    const boundary = (at: Date) => {
      const existing = boundaries.get(at.getTime());
      if (existing) return existing;
      const created: SeasonBoundary = { at, ending: null, starting: null };
      boundaries.set(at.getTime(), created);
      return created;
    };
    for (const season of seasons) {
      if (due(season.startAt)) boundary(season.startAt).starting = season;
      if (due(season.endAt)) boundary(season.endAt).ending = season;
    }
    return [...boundaries.values()].sort(
      (left, right) => left.at.getTime() - right.at.getTime(),
    );
  }

  /**
   * Entries of general accounts opened DURING a season: 10,000,000 at the
   * opening instant, which needs no valuation.
   */
  async enterNewAccounts(
    season: SeasonClock & { id: string },
  ): Promise<number> {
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

  /** Accounts of `boundary` not settled yet; reset choices first. */
  async pendingAccounts(boundary: SeasonBoundary): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT a."id"
      FROM "trading_accounts" a
      LEFT JOIN "general_season_choices" c
        ON c."trading_account_id" = a."id"
        AND c."general_season_id" = ${boundary.starting?.id ?? null}
        AND c."choice" = 'reset'
      WHERE a."mode" = 'general' AND a."opened_at" < ${boundary.at}
        AND (
          (${boundary.starting !== null} AND a."status" <> 'closed' AND NOT EXISTS (
            SELECT 1 FROM "general_season_entries" e
            WHERE e."general_season_id" = ${boundary.starting?.id ?? null}
              AND e."trading_account_id" = a."id"
          ))
          OR EXISTS (
            SELECT 1 FROM "general_season_entries" e
            WHERE e."general_season_id" = ${boundary.ending?.id ?? null}
              AND e."trading_account_id" = a."id"
              AND e."closing_total_krw" IS NULL AND e."excluded_at" IS NULL
          )
        )
      ORDER BY (c."trading_account_id" IS NOT NULL) DESC, a."id"
    `;
    return rows.map((row) => row.id);
  }

  /**
   * Settles pending accounts until none are left or `deadline` passes. An
   * account that cannot be settled now never stops the others.
   */
  async settle(
    boundary: SeasonBoundary,
    deadline: Date,
  ): Promise<BoundaryPass> {
    const pending = await this.pendingAccounts(boundary);
    const missing = new Map<string, MissingPrice>();
    const failures: BoundaryPass['failures'] = [];
    let settled = 0;
    let next = 0;
    const worker = async () => {
      while (next < pending.length && Date.now() < deadline.getTime()) {
        const tradingAccountId = pending[next++];
        try {
          const outcome = await this.settleAccount(boundary, tradingAccountId);
          if (outcome.done) settled += 1;
          for (const price of outcome.missing)
            missing.set(`${price.kind}:${price.refId}`, price);
        } catch (caught) {
          const code = apiErrorCode(caught, 'BOUNDARY_ACCOUNT_FAILED');
          failures.push({ tradingAccountId, code });
          this.logger.error(
            JSON.stringify({
              event: 'general_season_boundary_account_failed',
              boundaryAt: boundary.at.toISOString(),
              tradingAccountId,
              code,
            }),
          );
        }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    return {
      settled,
      waiting: pending.length - settled,
      missingPrices: [...missing.values()],
      failures,
    };
  }

  /** One account at one boundary. Safe to repeat and to run concurrently. */
  async settleAccount(
    boundary: SeasonBoundary,
    tradingAccountId: string,
  ): Promise<{ done: boolean; missing: MissingPrice[] }> {
    // Prices are pinned before the account is locked: they are shared by
    // every account and outlive this one's transaction.
    const { prices, missing } = await this.prices.resolve(
      await readHoldingsAsOf(this.prisma, tradingAccountId, boundary.at),
      boundary.at,
    );
    const done = await this.prisma.$transaction(
      (tx) => this.settleLocked(tx, boundary, tradingAccountId, prices),
      RESET_TRANSACTION,
    );
    return { done, missing: done ? [] : missing };
  }

  private async settleLocked(
    tx: Prisma.TransactionClient,
    boundary: SeasonBoundary,
    tradingAccountId: string,
    prices: BoundaryPrices,
  ): Promise<boolean> {
    const { at, ending, starting } = boundary;
    // The fence every money path of this account takes.
    await tx.$queryRaw`
      SELECT "id" FROM "trading_accounts" WHERE "id" = ${tradingAccountId} FOR UPDATE
    `;
    const account = await tx.tradingAccount.findUnique({
      where: { id: tradingAccountId },
      select: {
        id: true,
        userId: true,
        mode: true,
        status: true,
        openedAt: true,
        initialCapitalKrw: true,
        seasonParticipant: { select: { id: true } },
      },
    });
    if (!account || account.mode !== 'general') return true;
    const entries = await tx.generalSeasonEntry.findMany({
      where: {
        tradingAccountId,
        generalSeasonId: {
          in: [ending, starting].flatMap((season) => season?.id ?? []),
        },
      },
    });
    const closing = entries.find(
      (entry) =>
        entry.generalSeasonId === ending?.id &&
        entry.closingTotalKrw === null &&
        entry.excludedAt === null,
    );
    const needsBaseline =
      starting !== null &&
      account.status !== 'closed' &&
      account.openedAt < at &&
      !entries.some((entry) => entry.generalSeasonId === starting.id);
    if (!closing && !needsBaseline) return true;

    // An older boundary is rebuilt from rows a reset below would clear.
    const now = new Date();
    const oldest = await findPendingBoundary(tx, account, now);
    if (oldest && oldest < at) return false;

    const choice = needsBaseline
      ? await tx.generalSeasonChoice.findUnique({
          where: {
            generalSeasonId_tradingAccountId: {
              generalSeasonId: starting.id,
              tradingAccountId,
            },
          },
          select: { choice: true },
        })
      : null;
    // A season that is already over is only recorded, never reset into.
    const resets =
      choice?.choice === 'reset' &&
      starting !== null &&
      generalSeasonPhase(starting, now) === 'active';

    let total: Prisma.Decimal | null = null;
    if (closing || !resets) {
      total = totalAssetAt(await readHoldingsAsOf(tx, account.id, at), prices);
      if (total === null) return false;
    }
    if (closing && total && closing.baselineKrw) {
      const fills = await countEntryFills(tx, [closing.id], at);
      await tx.generalSeasonEntry.update({
        where: { id: closing.id },
        data: {
          ...valuationColumns(
            { ...closing, baselineKrw: closing.baselineKrw },
            { totalKrw: total, at, fillCount: fills.get(closing.id) ?? 0 },
          ),
          closingTotalKrw: total,
          closingAt: at,
        },
      });
    }
    if (!needsBaseline) return true;

    let baseline: Parameters<typeof baselineColumns>[0];
    if (resets) {
      const reset = await this.resetWriter.write(tx, {
        account,
        seasonId: starting.id,
        source: 'season_transition',
        idempotencyKey: null,
      });
      baseline = {
        reason: 'transition_reset',
        krw: new Prisma.Decimal(GENERAL_ACCOUNT_INITIAL_CAPITAL_KRW),
        at: reset.resetAt,
        resetId: reset.resetId,
      };
    } else {
      baseline = { reason: 'season_start', krw: total!, at };
    }
    await tx.generalSeasonEntry.create({
      data: {
        generalSeasonId: starting.id,
        tradingAccountId: account.id,
        userId: account.userId,
        ...baselineColumns(baseline),
      },
      select: { id: true },
    });
    return true;
  }
}
