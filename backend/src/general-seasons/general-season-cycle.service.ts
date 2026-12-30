import { Injectable, Logger } from '@nestjs/common';
import { apiErrorCode } from '../common/api-error-code';
import { PrismaService } from '../prisma/prisma.service';
import type { MissingPrice } from './boundary-price.service';
import { generalSeasonPhase, rankingRefreshMs } from './general-season.policy';
import { SEASON_SELECT, type SeasonRow } from './general-season-state';
import { SeasonBoundaryService } from './season-boundary.service';
import { SeasonRankingService } from './season-ranking.service';

/** One pass closes entries for at most this long; the next continues. */
const BOUNDARY_BUDGET_MS = 60_000;

export type CycleResult = {
  started: string[];
  ended: string[];
  settledSeasons: string[];
  /** Entries given the closing total of an ended season, and still without. */
  boundaryAccountsSettled: number;
  boundaryAccountsWaiting: number;
  missingPrices: MissingPrice[];
  failedAccounts: Array<{ tradingAccountId: string; code: string }>;
  /** Ended seasons whose final ranking could not be judged; nothing of them
   * was written and the next pass tries again. */
  failedSeasons: Array<{ seasonId: string; code: string }>;
  ranking: { ranked: number; valued: number; unvalued: number } | null;
};

/**
 * The whole automatic life of approved general seasons, one pass at a time
 * (docs/general-season-contract.md §12). It never creates or approves a
 * season, and never enters, carries over or resets an account, however new it
 * is: only its owner does. Every step finds its own work in the database and
 * may be repeated, interrupted or run late: what a season is at an instant
 * comes from its dates, and what is still to do comes from missing totals.
 */
@Injectable()
export class GeneralSeasonCycleService {
  private readonly logger = new Logger(GeneralSeasonCycleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly boundaries: SeasonBoundaryService,
    private readonly ranking: SeasonRankingService,
  ) {}

  /** Whether any approved season has started and is not settled yet. */
  async hasWork(now = new Date()): Promise<boolean> {
    const season = await this.prisma.generalSeason.findFirst({
      where: {
        status: { in: ['scheduled', 'active', 'ended'] },
        startAt: { lte: now },
      },
      select: { id: true },
    });
    return season !== null;
  }

  async run(): Promise<CycleResult> {
    const now = new Date();
    const result: CycleResult = {
      started: [],
      ended: [],
      settledSeasons: [],
      boundaryAccountsSettled: 0,
      boundaryAccountsWaiting: 0,
      missingPrices: [],
      failedAccounts: [],
      failedSeasons: [],
      ranking: null,
    };
    const seasons = await this.prisma.generalSeason.findMany({
      where: {
        status: { in: ['scheduled', 'active', 'ended'] },
        startAt: { lte: now },
      },
      orderBy: { startAt: 'asc' },
      select: SEASON_SELECT,
    });
    if (seasons.length === 0) return result;

    await this.transition(seasons, now, result);

    const deadline = new Date(Date.now() + BOUNDARY_BUDGET_MS);
    for (const season of this.boundaries.dueClosings(seasons, now)) {
      const pass = await this.boundaries.close(season, deadline);
      result.boundaryAccountsSettled += pass.closed;
      result.boundaryAccountsWaiting += pass.waiting;
      result.missingPrices.push(...pass.missingPrices);
      result.failedAccounts.push(...pass.failures);
      let ranked: number | null;
      try {
        ranked = await this.ranking.finalize(season.id);
      } catch (caught) {
        // One season's damaged evidence never stops the running season below.
        const code = apiErrorCode(caught, 'GENERAL_SEASON_SETTLEMENT_FAILED');
        result.failedSeasons.push({ seasonId: season.id, code });
        this.logger.error(
          JSON.stringify({
            event: 'general_season_settlement_failed',
            seasonId: season.id,
            code,
          }),
        );
        continue;
      }
      if (ranked === null) continue;
      result.settledSeasons.push(season.id);
      this.logger.log(
        JSON.stringify({
          event: 'general_season_settled',
          seasonId: season.id,
        }),
      );
    }

    const active = seasons.find(
      (season) => generalSeasonPhase(season, now) === 'active',
    );
    if (active && this.rankingDue(active, now))
      result.ranking = await this.ranking.refresh(active.id);
    // New participants join the ranking at 0% on the next tick, not only on
    // the next full refresh.
    else if (active && (await this.ranking.hasUnrankedEntrants(active.id)))
      await this.ranking.republish(active.id);
    return result;
  }

  /** Records what the dates already decided. Ends before starts: the index
   * that allows one active season then always holds. */
  private async transition(
    seasons: SeasonRow[],
    now: Date,
    result: CycleResult,
  ): Promise<void> {
    for (const season of seasons) {
      if (generalSeasonPhase(season, now) !== 'ended') continue;
      if (season.status === 'ended') continue;
      // A worker down for a whole season still leaves both instants.
      if (season.status === 'scheduled')
        await this.prisma.generalSeason.updateMany({
          where: { id: season.id, activatedAt: null },
          data: { activatedAt: now },
        });
      const { count } = await this.prisma.generalSeason.updateMany({
        where: { id: season.id, status: { in: ['scheduled', 'active'] } },
        data: { status: 'ended', endedAt: now },
      });
      if (count > 0) result.ended.push(season.id);
    }
    for (const season of seasons) {
      if (
        season.status !== 'scheduled' ||
        generalSeasonPhase(season, now) !== 'active'
      )
        continue;
      const { count } = await this.prisma.generalSeason.updateMany({
        where: { id: season.id, status: 'scheduled' },
        data: { status: 'active', activatedAt: now },
      });
      if (count > 0) result.started.push(season.id);
    }
    for (const [event, ids] of [
      ['general_season_ended', result.ended],
      ['general_season_started', result.started],
    ] as const)
      for (const seasonId of ids)
        this.logger.log(JSON.stringify({ event, seasonId }));
  }

  private rankingDue(season: SeasonRow, now: Date): boolean {
    const { rankingCapturedAt } = season;
    return (
      !rankingCapturedAt ||
      now.getTime() - rankingCapturedAt.getTime() >= rankingRefreshMs(season)
    );
  }
}
