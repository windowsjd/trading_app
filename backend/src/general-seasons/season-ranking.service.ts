import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import {
  PortfolioValuationService,
  type PortfolioValuationSourceReads,
} from '../portfolio/portfolio-valuation.service';
import { PrismaService } from '../prisma/prisma.service';
import { compareRankingRows } from '../ranking/ranking-calculation.policy';
import { assignRankingTier } from '../ranking/ranking-tier.policy';
import { generalSeasonPhase, seasonReturnRate } from './general-season.policy';
import { SEASON_SELECT } from './general-season-state';
import { countEntryFills, valuationColumns } from './season-entry';

type EntryValuation = {
  entryId: string;
  /** The baseline it was measured against; a reset since then voids it. */
  baselineAt: Date;
  totalKrw: Prisma.Decimal;
};

const CONCURRENCY = 4;

/**
 * Ranking and final settlement of one general season. Everything is stored on
 * the entries; reads never value anything. Lock order: season row → entries.
 * No account lock is ever taken after them (account transactions lock the
 * account first and then their own entry).
 */
@Injectable()
export class SeasonRankingService {
  private readonly logger = new Logger(SeasonRankingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly valuation: PortfolioValuationService,
  ) {}

  /** Values every live entry now and publishes a new ranking. */
  async refresh(seasonId: string): Promise<{
    ranked: number;
    valued: number;
    unvalued: number;
  } | null> {
    const entries = await this.prisma.generalSeasonEntry.findMany({
      where: {
        generalSeasonId: seasonId,
        closingTotalKrw: null,
        excludedAt: null,
        tradingAccount: { status: 'active' },
      },
      select: { id: true, tradingAccountId: true, baselineAt: true },
      orderBy: { id: 'asc' },
    });
    const capturedAt = new Date();
    const sourceReads: PortfolioValuationSourceReads = {
      client: this.prisma,
      valuationAtMs: capturedAt.getTime(),
      workflow: 'live_portfolio_valuation',
      assetPrices: new Map(),
    };
    const valuations: EntryValuation[] = [];
    let next = 0;
    const worker = async () => {
      while (next < entries.length) {
        const entry = entries[next++];
        // A baseline of this very instant has nothing after it yet.
        if (entry.baselineAt >= capturedAt) continue;
        try {
          const { totalAssetKrw } =
            await this.valuation.calculateTradingAccountValuation(
              entry.tradingAccountId,
              capturedAt,
              'live_portfolio_valuation',
              this.prisma,
              sourceReads,
            );
          valuations.push({
            entryId: entry.id,
            baselineAt: entry.baselineAt,
            totalKrw: new Prisma.Decimal(totalAssetKrw),
          });
        } catch {
          // Not valuable now: its last confirmed value stays. Counted below.
        }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    const unvalued = entries.length - valuations.length;
    if (unvalued > 0)
      this.logger.warn(
        JSON.stringify({
          event: 'general_season_entries_not_valued',
          seasonId,
          unvalued,
        }),
      );
    const ranked = await this.publish(seasonId, capturedAt, valuations);
    return ranked === null
      ? null
      : { ranked, valued: valuations.length, unvalued };
  }

  /** Whether someone confirmed their entry since the last ranking. */
  async hasUnrankedEntrants(seasonId: string): Promise<boolean> {
    const entrant = await this.prisma.generalSeasonEntry.findFirst({
      where: {
        generalSeasonId: seasonId,
        currentRank: null,
        baselineKrw: { gt: 0 },
        closingTotalKrw: null,
        excludedAt: null,
        user: { status: 'active' },
        tradingAccount: { status: 'active' },
      },
      select: { id: true },
    });
    return entrant !== null;
  }

  /** Re-ranks the stored values, e.g. right after a member's reset. */
  async republish(seasonId: string): Promise<number | null> {
    return this.publish(seasonId, null, []);
  }

  /** `valuedAt` null: no new values, so the next instant after the last one —
   * never "now", or entries arriving on every tick would keep postponing the
   * next full valuation. */
  private async publish(
    seasonId: string,
    valuedAt: Date | null,
    valuations: EntryValuation[],
  ): Promise<number | null> {
    const fills = valuedAt
      ? await countEntryFills(
          this.prisma,
          valuations.map((valuation) => valuation.entryId),
          valuedAt,
        )
      : new Map<string, number>();
    return this.prisma.$transaction(
      async (tx) => {
        const season = await this.lockSeason(tx, seasonId);
        const capturedAt =
          valuedAt ?? new Date((season?.rankingCapturedAt?.getTime() ?? 0) + 1);
        if (
          !season ||
          generalSeasonPhase(season, capturedAt) !== 'active' ||
          generalSeasonPhase(season, new Date()) !== 'active' ||
          (season.rankingCapturedAt &&
            season.rankingCapturedAt >= capturedAt) ||
          // Only a full refresh opens a season's first ranking.
          (!season.rankingCapturedAt && valuations.length === 0)
        )
          return null;
        const entries = await this.lockEntries(tx, seasonId);
        const byId = new Map(entries.map((entry) => [entry.id, entry]));
        const updates = valuations.flatMap((valuation) => {
          const entry = byId.get(valuation.entryId);
          if (
            !entry?.baselineKrw ||
            entry.closingTotalKrw ||
            entry.baselineAt.getTime() !== valuation.baselineAt.getTime()
          )
            return [];
          const values = valuationColumns(
            { ...entry, baselineKrw: entry.baselineKrw },
            {
              totalKrw: valuation.totalKrw,
              at: capturedAt,
              fillCount: fills.get(entry.id) ?? entry.totalFillCount,
            },
          );
          Object.assign(entry, values);
          return [{ id: entry.id, ...values }];
        });
        if (updates.length > 0)
          await tx.$executeRaw`
            UPDATE "general_season_entries" e SET
              "total_asset_krw" = v.total, "return_rate" = v.rate,
              "valued_at" = ${capturedAt}, "peak_total_krw" = v.peak,
              "max_drawdown" = v.drawdown, "total_fill_count" = v.fills,
              "reached_return_at" = v.reached, "updated_at" = CURRENT_TIMESTAMP
            FROM unnest(
              ${updates.map((row) => row.id)}::text[],
              ${updates.map((row) => row.totalAssetKrw.toFixed())}::numeric[],
              ${updates.map((row) => row.returnRate?.toFixed() ?? null)}::numeric[],
              ${updates.map((row) => row.peakTotalKrw?.toFixed() ?? null)}::numeric[],
              ${updates.map((row) => row.maxDrawdown.toFixed())}::numeric[],
              ${updates.map((row) => row.totalFillCount)}::int[],
              ${updates.map((row) => row.reachedReturnAt?.toISOString() ?? null)}::timestamp[]
            ) AS v(id, total, rate, peak, drawdown, fills, reached)
            WHERE e."id" = v.id
          `;
        const ranked = rankEntries(entries);
        await tx.$executeRaw`
          UPDATE "general_season_entries" e
          SET "current_rank" = v.rank, "updated_at" = CURRENT_TIMESTAMP
          FROM (
            SELECT s."id", r.rank FROM "general_season_entries" s
            LEFT JOIN unnest(
              ${ranked.map((entry) => entry.id)}::text[],
              ${ranked.map((_, index) => index + 1)}::int[]
            ) AS r(id, rank) ON r.id = s."id"
            WHERE s."general_season_id" = ${seasonId}
          ) v
          WHERE e."id" = v."id" AND e."current_rank" IS DISTINCT FROM v.rank
        `;
        await tx.generalSeason.update({
          where: { id: seasonId },
          data: { rankingCapturedAt: capturedAt, rankedCount: ranked.length },
          select: { id: true },
        });
        return ranked.length;
      },
      { timeout: 30_000, maxWait: 10_000 },
    );
  }

  /**
   * Final rank, tier, PnL and return of an ended season whose every entry is
   * closed, once. Only participants get a result; there may be none. Returns
   * null while one is still open or the season is already settled.
   */
  async finalize(seasonId: string): Promise<number | null> {
    return this.prisma.$transaction(
      async (tx) => {
        const season = await this.lockSeason(tx, seasonId);
        if (!season || season.status !== 'ended') return null;
        const entries = await this.lockEntries(tx, seasonId);
        if (
          entries.some((entry) => !entry.closingTotalKrw && !entry.excludedAt)
        )
          return null;
        // Nor may an account opened during the season still miss its automatic
        // entry. An older account without one never took part: no result.
        const [{ missing }] = await tx.$queryRaw<[{ missing: boolean }]>`
          SELECT EXISTS (
            SELECT 1 FROM "trading_accounts" a
            WHERE a."mode" = 'general' AND a."status" <> 'closed'
              AND a."opened_at" >= ${season.startAt}
              AND a."opened_at" < ${season.endAt}
              AND NOT EXISTS (
                SELECT 1 FROM "general_season_entries" e
                WHERE e."general_season_id" = ${seasonId}
                  AND e."trading_account_id" = a."id"
              )
          ) AS "missing"
        `;
        if (missing) return null;
        const ranked = rankEntries(
          entries.filter((entry) => entry.closingTotalKrw),
        );
        const rankOf = new Map(
          ranked.map((entry, index) => [entry.id, index + 1]),
        );
        const now = new Date();
        const rows = entries.map((entry) => {
          const rank = rankOf.get(entry.id) ?? null;
          const { baselineKrw: baseline, closingTotalKrw: closing } = entry;
          return {
            id: entry.id,
            pnl: baseline && closing ? closing.sub(baseline).toFixed(8) : null,
            rate:
              baseline && closing
                ? (seasonReturnRate(closing, baseline)?.toFixed(8) ?? null)
                : null,
            rank,
            tier: rank === null ? null : assignRankingTier(rank, ranked.length),
          };
        });
        await tx.$executeRaw`
          UPDATE "general_season_entries" e SET
            "final_pnl_krw" = v.pnl, "final_return_rate" = v.rate,
            "final_rank" = v.rank, "final_tier" = v.tier,
            "current_rank" = v.rank, "finalized_at" = ${now},
            "updated_at" = CURRENT_TIMESTAMP
          FROM unnest(
            ${rows.map((row) => row.id)}::text[],
            ${rows.map((row) => row.pnl)}::numeric[],
            ${rows.map((row) => row.rate)}::numeric[],
            ${rows.map((row) => row.rank)}::int[],
            ${rows.map((row) => row.tier)}::text[]
          ) AS v(id, pnl, rate, rank, tier)
          WHERE e."id" = v.id AND e."finalized_at" IS NULL
        `;
        await tx.generalSeason.update({
          where: { id: seasonId },
          data: {
            status: 'settled',
            settledAt: now,
            rankingCapturedAt: season.endAt,
            rankedCount: ranked.length,
          },
          select: { id: true },
        });
        return ranked.length;
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
  }

  private async lockSeason(tx: Prisma.TransactionClient, seasonId: string) {
    await tx.$queryRaw`
      SELECT "id" FROM "general_seasons" WHERE "id" = ${seasonId} FOR UPDATE
    `;
    return tx.generalSeason.findUnique({
      where: { id: seasonId },
      select: SEASON_SELECT,
    });
  }

  private async lockEntries(tx: Prisma.TransactionClient, seasonId: string) {
    await tx.$queryRaw`
      SELECT "id" FROM "general_season_entries"
      WHERE "general_season_id" = ${seasonId} ORDER BY "id" FOR UPDATE
    `;
    return tx.generalSeasonEntry.findMany({
      where: { generalSeasonId: seasonId },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        userId: true,
        baselineKrw: true,
        baselineAt: true,
        totalAssetKrw: true,
        returnRate: true,
        peakTotalKrw: true,
        maxDrawdown: true,
        totalFillCount: true,
        reachedReturnAt: true,
        closingTotalKrw: true,
        excludedAt: true,
        user: { select: { status: true } },
        tradingAccount: { select: { status: true, mode: true } },
      },
    });
  }
}

type RankableEntry = {
  id: string;
  userId: string;
  baselineKrw: Prisma.Decimal | null;
  returnRate: Prisma.Decimal | null;
  maxDrawdown: Prisma.Decimal;
  totalFillCount: number;
  reachedReturnAt: Date | null;
  excludedAt: Date | null;
  user: { status: string };
  tradingAccount: { status: string; mode: string };
};

/**
 * Everyone with a valid baseline on an active general account of an active
 * member, in the season-mode ranking order. No other condition: resets,
 * turnover, trade counts and holding periods never exclude anyone.
 */
export function rankEntries<T extends RankableEntry>(entries: T[]): T[] {
  return entries
    .flatMap((entry) =>
      entry.excludedAt === null &&
      entry.baselineKrw?.gt(0) &&
      entry.returnRate !== null &&
      entry.user.status === 'active' &&
      entry.tradingAccount.status === 'active' &&
      entry.tradingAccount.mode === 'general'
        ? [
            {
              entry,
              seasonParticipantId: entry.id,
              userId: entry.userId,
              returnRate: entry.returnRate,
              maxDrawdown: entry.maxDrawdown,
              totalFillCount: entry.totalFillCount,
              reachedReturnAt: entry.reachedReturnAt,
            },
          ]
        : [],
    )
    .sort(compareRankingRows)
    .map((row) => row.entry);
}
