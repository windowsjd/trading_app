import { Injectable } from '@nestjs/common';
import { buildPagination } from '../common/pagination';
import { createApiError } from '../common/api-error';
import {
  Prisma,
  type GeneralSeasonEntry,
  type GeneralSeasonTransitionChoice,
} from '../generated/prisma/client';
import { acceptedFriendUserWhere } from '../friends/friendship.policy';
import { PrismaService } from '../prisma/prisma.service';
import { toKstRankingDate } from '../ranking/ranking-date.policy';
import {
  assignRankingTier,
  calculateRankingPercentile,
} from '../ranking/ranking-tier.policy';
import {
  RankingService,
  type ParsedRankingQuery,
  type RankingQuery,
} from '../ranking/ranking.service';
import { GENERAL_ACCOUNT_INITIAL_CAPITAL_KRW } from '../trading-accounts/general-account.policy';
import { generalSeasonErrors } from './general-season-errors';
import {
  findPendingBoundary,
  isGeneralAdFundingClosed,
  readSeasonTimeline,
  SEASON_SELECT,
  type SeasonRow,
} from './general-season-state';
import {
  FREE_RESET_LIMIT,
  generalSeasonPhase,
  isChoiceOpen,
} from './general-season.policy';

const RESULTS_LIMIT = 100;
const money = (value: Prisma.Decimal | null) => value?.toFixed(8) ?? null;

/** Stored entry columns the reads below format. */
const RANKED_ENTRY_SELECT = {
  id: true,
  userId: true,
  currentRank: true,
  totalAssetKrw: true,
  returnRate: true,
  maxDrawdown: true,
  totalFillCount: true,
  reachedReturnAt: true,
} satisfies Prisma.GeneralSeasonEntrySelect;
type RankedEntry = Prisma.GeneralSeasonEntryGetPayload<{
  select: typeof RANKED_ENTRY_SELECT;
}>;

/**
 * General-season reads and the transition choice
 * (docs/general-season-contract.md §10). Reads never value, rank or write:
 * they return what the cycle last confirmed.
 */
@Injectable()
export class GeneralSeasonsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rankingService: RankingService,
  ) {}

  async getCurrent(userId: string | undefined) {
    const member = requireUser(userId);
    return this.prisma.$transaction(
      async (tx) => {
        const now = new Date();
        const { active, ended, upcoming } = await readSeasonTimeline(tx, now);
        const settling = active ? null : (ended.at(-1) ?? null);
        const season = active ?? settling ?? upcoming;
        const account = season ? await this.findAccount(tx, member) : null;
        return {
          success: true as const,
          data: {
            state: active
              ? ('active' as const)
              : settling
                ? ('settling' as const)
                : upcoming
                  ? ('upcoming' as const)
                  : ('inactive' as const),
            season: season ? formatSeason(season, now) : null,
            next: upcoming
              ? await this.formatNext(tx, upcoming, account, now)
              : null,
            me:
              account && (active || settling)
                ? await this.formatMe(tx, active, account)
                : null,
            reset:
              account && active
                ? await this.formatReset(tx, active, account, now)
                : null,
            adFundingClosed: await isGeneralAdFundingClosed(tx, now),
          },
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  async getRanking(userId: string | undefined, query: RankingQuery = {}) {
    const member = requireUser(userId);
    const parsed = this.rankingService.parseQuery(query);
    return this.prisma.$transaction(
      (tx) => this.readRanking(tx, member, parsed),
      { isolationLevel: 'RepeatableRead' },
    );
  }

  /** The caller's own finished seasons, newest first. */
  async getResults(userId: string | undefined) {
    const member = requireUser(userId);
    const entries = await this.prisma.generalSeasonEntry.findMany({
      where: {
        userId: member,
        finalizedAt: { not: null },
        generalSeason: { status: 'settled' },
      },
      orderBy: { generalSeason: { endAt: 'desc' } },
      take: RESULTS_LIMIT,
      include: { generalSeason: { select: SEASON_SELECT } },
    });
    return {
      success: true as const,
      data: {
        results: entries.map((entry) => ({
          entryId: entry.id,
          season: {
            id: entry.generalSeason.id,
            name: entry.generalSeason.name,
            status: 'settled' as const,
            startAt: entry.generalSeason.startAt.toISOString(),
            endAt: entry.generalSeason.endAt.toISOString(),
          },
          rank: entry.finalRank,
          participantCount: entry.generalSeason.rankedCount,
          tier: entry.finalTier,
          returnRate: money(entry.finalReturnRate),
          baselineKrw: money(entry.baselineKrw),
          totalAssetKrw: money(entry.closingTotalKrw),
          pnlKrw: money(entry.finalPnlKrw),
          settledAt: entry.generalSeason.settledAt!.toISOString(),
        })),
      },
    };
  }

  /** What a ranking row opens. Never the holdings of a general account. */
  async getUserSummary(userId: string | undefined, targetUserId: string) {
    requireUser(userId);
    const now = new Date();
    const [user, { active }] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: targetUserId },
        select: { id: true, nickname: true, profileImageUrl: true },
      }),
      readSeasonTimeline(this.prisma, now),
    ]);
    if (!user) throw createApiError('USER_NOT_FOUND', 'User not found.', 404);
    const portfolio = {
      portfolioAccess: 'unavailable' as const,
      portfolio: null,
    };
    const entry = active
      ? await this.prisma.generalSeasonEntry.findFirst({
          where: {
            generalSeasonId: active.id,
            userId: user.id,
            currentRank: { not: null },
          },
          select: RANKED_ENTRY_SELECT,
        })
      : null;
    if (!active || !entry) {
      return {
        success: true as const,
        data: {
          state: 'unavailable' as const,
          user,
          season: null,
          ...portfolio,
          reason: active ? 'RANKING_UNAVAILABLE' : 'CURRENT_SEASON_NOT_FOUND',
          message: active
            ? 'Ranking is unavailable.'
            : 'Current season is not configured.',
        },
      };
    }
    const standing = formatStanding(entry, active.rankedCount);
    return {
      success: true as const,
      data: {
        state: 'available' as const,
        user,
        season: {
          id: active.id,
          name: active.name,
          status: 'active' as const,
          rank: standing.rank,
          provisionalTier: standing.tier,
          finalTier: null,
          finalQualified: null,
          percentile: standing.percentile,
          returnRate: standing.returnRate,
          totalAssetKrw: standing.totalAssetKrw,
          maxDrawdown: standing.maxDrawdown,
          totalFillCount: standing.totalFillCount,
        },
        ...portfolio,
      },
    };
  }

  /** The member's 이어가기/초기화 for a season that has not started. */
  async putChoice(
    userId: string | undefined,
    seasonId: string,
    body: { choice?: unknown } | undefined,
  ) {
    const member = requireUser(userId);
    const choice = body?.choice;
    if (choice !== 'carry_over' && choice !== 'reset')
      throw generalSeasonErrors.invalidRequest(
        'choice must be carry_over or reset.',
      );
    return this.prisma.$transaction(async (tx) => {
      const account = await this.findAccount(tx, member);
      if (!account) throw generalSeasonErrors.generalAccountRequired();
      const season = await tx.generalSeason.findUnique({
        where: { id: seasonId },
        select: SEASON_SELECT,
      });
      const now = new Date();
      if (!season || season.status === 'draft')
        throw generalSeasonErrors.seasonNotFound();
      if (!isChoiceOpen(season, now)) throw generalSeasonErrors.choiceClosed();
      const values = {
        choice: choice as GeneralSeasonTransitionChoice,
        chosenAt: now,
      };
      await tx.generalSeasonChoice.upsert({
        where: {
          generalSeasonId_tradingAccountId: {
            generalSeasonId: season.id,
            tradingAccountId: account.id,
          },
        },
        create: {
          generalSeasonId: season.id,
          tradingAccountId: account.id,
          userId: member,
          ...values,
        },
        update: values,
      });
      return {
        success: true as const,
        data: await this.formatNext(tx, season, account, now),
      };
    });
  }

  // ------------------------------------------------------------ helpers

  /** A member has at most one open general account. */
  private findAccount(tx: Prisma.TransactionClient, userId: string) {
    return tx.tradingAccount.findFirst({
      where: { userId, mode: 'general', status: { not: 'closed' } },
      select: { id: true, status: true, openedAt: true },
      orderBy: { openedAt: 'desc' },
    });
  }

  private async formatNext(
    tx: Prisma.TransactionClient,
    season: SeasonRow,
    account: { id: string } | null,
    now: Date,
  ) {
    const stored = account
      ? await tx.generalSeasonChoice.findUnique({
          where: {
            generalSeasonId_tradingAccountId: {
              generalSeasonId: season.id,
              tradingAccountId: account.id,
            },
          },
          select: { choice: true, chosenAt: true },
        })
      : null;
    return {
      season: formatSeason(season, now),
      choiceOpensAt: season.choiceOpensAt.toISOString(),
      choiceClosesAt: season.startAt.toISOString(),
      choiceOpen: account !== null && isChoiceOpen(season, now),
      choice: stored?.choice ?? ('carry_over' as const),
      chosenAt: stored?.chosenAt.toISOString() ?? null,
    };
  }

  private async formatMe(
    tx: Prisma.TransactionClient,
    active: SeasonRow | null,
    account: { id: string; status: string },
  ) {
    // Closing values replace the live ones while a season settles, so its
    // last live standing is not shown as anything.
    const entry = active
      ? await tx.generalSeasonEntry.findUnique({
          where: {
            generalSeasonId_tradingAccountId: {
              generalSeasonId: active.id,
              tradingAccountId: account.id,
            },
          },
        })
      : null;
    const standing =
      active && entry && entry.currentRank !== null
        ? formatStanding(entry, active.rankedCount)
        : null;
    const unranked = entry ? unrankedReason(entry, account.status) : null;
    return {
      state: standing
        ? ('ranked' as const)
        : unranked
          ? ('unranked' as const)
          : ('preparing' as const),
      reason: standing
        ? null
        : (unranked ??
          (!active
            ? 'SEASON_SETTLING'
            : entry
              ? 'RANKING_PENDING'
              : 'BASELINE_PENDING')),
      entryId: entry?.id ?? null,
      baselineKrw: money(entry?.baselineKrw ?? null),
      baselineAt: entry?.baselineAt.toISOString() ?? null,
      baselineReason: entry?.baselineReason ?? null,
      totalAssetKrw: money(entry?.totalAssetKrw ?? null),
      pnlKrw:
        entry?.totalAssetKrw && entry.baselineKrw
          ? money(entry.totalAssetKrw.sub(entry.baselineKrw))
          : null,
      returnRate: money(entry?.returnRate ?? null),
      rank: standing?.rank ?? null,
      participantCount: active?.rankedCount ?? null,
      tier: standing?.tier ?? null,
      valuedAt: entry?.valuedAt?.toISOString() ?? null,
    };
  }

  private async formatReset(
    tx: Prisma.TransactionClient,
    season: SeasonRow,
    account: { id: string; status: string; openedAt: Date },
    now: Date,
  ) {
    const used = await tx.generalAccountReset.count({
      where: {
        tradingAccountId: account.id,
        generalSeasonId: season.id,
        source: 'season_free',
      },
    });
    const reason =
      used >= FREE_RESET_LIMIT
        ? 'RESET_ALREADY_USED'
        : account.status !== 'active'
          ? 'TRADING_ACCOUNT_NOT_ACTIVE'
          : (await findPendingBoundary(tx, account, now))
            ? 'TRANSITION_PENDING'
            : null;
    return {
      limit: FREE_RESET_LIMIT,
      used,
      remaining: Math.max(0, FREE_RESET_LIMIT - used),
      available: reason === null,
      reason,
      targetKrwBalance: new Prisma.Decimal(
        GENERAL_ACCOUNT_INITIAL_CAPITAL_KRW,
      ).toFixed(8),
    };
  }

  private async readRanking(
    tx: Prisma.TransactionClient,
    userId: string,
    query: ParsedRankingQuery,
  ) {
    const now = new Date();
    let season: SeasonRow | null;
    if (query.seasonId) {
      season = await tx.generalSeason.findUnique({
        where: { id: query.seasonId },
        select: SEASON_SELECT,
      });
      if (season && generalSeasonPhase(season, now) === 'inactive')
        season = null;
    } else {
      const { active, ended } = await readSeasonTimeline(tx, now);
      season = active ?? ended.at(-1) ?? null;
    }
    const phase = season ? generalSeasonPhase(season, now) : null;
    const rankType = phase === 'settled' ? 'final' : 'daily';
    const unavailable = (reason: string, message: string) => ({
      success: true as const,
      data: {
        state: 'unavailable' as const,
        season: season ? formatSeason(season, now) : null,
        rankType,
        rankingDate: null,
        capturedAt: null,
        pagination: buildPagination({
          limit: query.limit,
          offset: query.offset,
          total: 0,
          returned: 0,
        }),
        rankings: [],
        myRanking: {
          state: 'unavailable' as const,
          reason: 'RANKING_UNAVAILABLE',
          message: 'Ranking is unavailable.',
        },
        reason,
        message,
      },
    });
    if (!season)
      return unavailable(
        query.seasonId ? 'SEASON_NOT_FOUND' : 'CURRENT_SEASON_NOT_FOUND',
        query.seasonId
          ? 'Season not found.'
          : 'Current season is not configured.',
      );
    // Between the end and the settlement the entries hold a mix of closing
    // and live values: neither the last live nor a final ranking.
    if (phase === 'ended')
      return unavailable(
        'SEASON_SETTLING',
        'The final season result is being prepared.',
      );
    const capturedAt = season.rankingCapturedAt;
    if (!capturedAt || phase === 'scheduled')
      return unavailable('RANKING_UNAVAILABLE', 'Ranking is unavailable.');
    if (query.capturedAt && query.capturedAt.getTime() !== capturedAt.getTime())
      throw createApiError(
        'RANKING_SNAPSHOT_CHANGED',
        'Ranking snapshot changed. Please reload from the first page.',
        409,
      );

    const where = {
      generalSeasonId: season.id,
      currentRank: { not: null },
    } satisfies Prisma.GeneralSeasonEntryWhereInput;
    const { rankedCount } = season;
    const mine = await tx.generalSeasonEntry.findFirst({
      where: { ...where, userId },
      select: RANKED_ENTRY_SELECT,
    });
    const listWhere: Prisma.GeneralSeasonEntryWhereInput =
      query.scope === 'friends'
        ? { ...where, user: acceptedFriendUserWhere(userId) }
        : where;
    const window = this.rankingService.resolveRankingWindow({
      // anchor=me: the page starts at my own row, as in season mode.
      query:
        query.anchor === 'me' && mine
          ? {
              ...query,
              offset: await tx.generalSeasonEntry.count({
                where: { ...where, currentRank: { lt: mine.currentRank! } },
              }),
            }
          : query,
      totalParticipants: await tx.generalSeasonEntry.count({
        where: listWhere,
      }),
    });
    const rows = await tx.generalSeasonEntry.findMany({
      where: {
        AND: [
          listWhere,
          window.maxRank ? { currentRank: { lte: window.maxRank } } : {},
        ],
      },
      orderBy: [{ currentRank: 'asc' }, { id: 'asc' }],
      skip: window.offset,
      take: window.limit,
      select: {
        ...RANKED_ENTRY_SELECT,
        user: { select: { nickname: true, profileImageUrl: true } },
      },
    });
    const rankingDate = toKstRankingDate(capturedAt).toISOString().slice(0, 10);
    const format = (entry: RankedEntry) => {
      const standing = formatStanding(entry, rankedCount);
      return {
        rank: standing.rank,
        seasonParticipantId: entry.id,
        totalAssetKrw: standing.totalAssetKrw,
        returnRate: standing.returnRate,
        maxDrawdown: standing.maxDrawdown,
        totalFillCount: standing.totalFillCount,
        reachedReturnAt: entry.reachedReturnAt?.toISOString() ?? null,
        capturedAt: capturedAt.toISOString(),
        percentile: standing.percentile,
        provisionalTier: rankType === 'daily' ? standing.tier : null,
        finalTier: rankType === 'final' ? standing.tier : null,
      };
    };
    return {
      success: true as const,
      data: {
        state: 'available' as const,
        season: formatSeason(season, now),
        rankType,
        rankingDate,
        capturedAt: capturedAt.toISOString(),
        pagination: buildPagination({
          limit: window.limit,
          offset: window.offset,
          total: window.paginationTotal,
          returned: rows.length,
        }),
        rankings: rows.map((row) => ({
          ...format(row),
          userId: row.userId,
          nickname: row.user.nickname,
          profileImageUrl: row.user.profileImageUrl,
        })),
        myRanking: mine
          ? { state: 'available' as const, rankingDate, ...format(mine) }
          : {
              state: 'unavailable' as const,
              reason: 'MY_RANKING_UNAVAILABLE',
              message:
                'My ranking is unavailable until season rankings are generated.',
            },
      },
    };
  }
}

function requireUser(userId: string | undefined): string {
  if (!userId) throw generalSeasonErrors.unauthorized();
  return userId;
}

/** The season as clients see it: its phase by the clock, never the row's
 * possibly late status. The words are season mode's own. */
function formatSeason(season: SeasonRow, now: Date) {
  const phase = generalSeasonPhase(season, now);
  return {
    id: season.id,
    name: season.name,
    status: phase === 'scheduled' ? ('upcoming' as const) : phase,
    startAt: season.startAt.toISOString(),
    endAt: season.endAt.toISOString(),
  };
}

function formatStanding(entry: RankedEntry, rankedCount: number) {
  const rank = entry.currentRank!;
  return {
    rank,
    tier: assignRankingTier(rank, rankedCount),
    percentile: calculateRankingPercentile(rank, rankedCount).toFixed(8),
    totalAssetKrw: money(entry.totalAssetKrw) ?? '0.00000000',
    returnRate: money(entry.returnRate) ?? '0.00000000',
    maxDrawdown: entry.maxDrawdown.toFixed(8),
    totalFillCount: entry.totalFillCount,
  };
}

/** Why this entry will not be ranked until something about it changes. */
function unrankedReason(
  entry: Pick<GeneralSeasonEntry, 'excludedAt' | 'baselineKrw'>,
  accountStatus: string,
): string | null {
  if (entry.excludedAt) return 'EXCLUDED';
  if (entry.baselineKrw && entry.baselineKrw.lte(0))
    return 'BASELINE_NOT_POSITIVE';
  return accountStatus === 'active' ? null : 'TRADING_ACCOUNT_NOT_ACTIVE';
}
