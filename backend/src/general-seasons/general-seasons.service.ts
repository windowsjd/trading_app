import { Injectable } from '@nestjs/common';
import { buildPagination } from '../common/pagination';
import { createApiError } from '../common/api-error';
import { Prisma, type GeneralSeasonEntry } from '../generated/prisma/client';
import { acceptedFriendUserWhere } from '../friends/friendship.policy';
import { PrismaService } from '../prisma/prisma.service';
import { toKstRankingDate } from '../ranking/ranking-date.policy';
import {
  assignRankingTier,
  calculateRankingPercentile,
} from '../ranking/ranking-tier.policy';
import {
  qualificationAvailable,
  qualificationFallback,
  type QualificationData,
} from '../ranking/qualification-response';
import { evaluateFinalQualification } from '../ranking/season-final-qualification';
import {
  RankingService,
  type ParsedRankingQuery,
  type RankingQuery,
} from '../ranking/ranking.service';
import { GENERAL_ACCOUNT_INITIAL_CAPITAL_KRW } from '../trading-accounts/general-account.policy';
import { generalSeasonErrors } from './general-season-errors';
import {
  findPendingClosing,
  isGeneralAdFundingClosed,
  readSeasonTimeline,
  SEASON_SELECT,
  type SeasonRow,
} from './general-season-state';
import {
  entryCriteria,
  readEntryInstrumentCounts,
  resolveGeneralSeasonRule,
} from './season-qualification';
import {
  APPROVED_SEASON_STATUSES,
  FREE_RESET_LIMIT,
  generalSeasonPhase,
} from './general-season.policy';

const RESULTS_LIMIT = 100;
const RESET_TARGET = new Prisma.Decimal(
  GENERAL_ACCOUNT_INITIAL_CAPITAL_KRW,
).toFixed(8);
const FINISHED_ENTRY = {
  finalizedAt: { not: null },
  generalSeason: { status: 'settled' },
} satisfies Prisma.GeneralSeasonEntryWhereInput;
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
 * General-season reads (docs/general-season-contract.md §10). They never
 * value, rank or write: they return what the cycle and the member's own entry
 * last confirmed.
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
        const entry =
          account && active
            ? await tx.generalSeasonEntry.findUnique({
                where: {
                  generalSeasonId_tradingAccountId: {
                    generalSeasonId: active.id,
                    tradingAccountId: account.id,
                  },
                },
              })
            : null;
        const pendingClosing =
          account && active
            ? (await findPendingClosing(tx, account, now)) !== null
            : false;
        const entryRequired =
          account !== null &&
          active !== null &&
          entry === null &&
          account.status === 'active';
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
            next: upcoming ? { season: formatSeason(upcoming, now) } : null,
            me:
              account && (active || settling)
                ? formatMe(active, account, entry, entryRequired)
                : null,
            entry: entryRequired
              ? {
                  resetAvailable: !pendingClosing,
                  resetReason: pendingClosing
                    ? ('PREVIOUS_SEASON_PENDING' as const)
                    : null,
                  targetKrwBalance: RESET_TARGET,
                }
              : null,
            reset:
              account && active
                ? await this.formatReset(
                    tx,
                    active,
                    account,
                    entryRequired
                      ? 'ENTRY_REQUIRED'
                      : pendingClosing
                        ? 'TRANSITION_PENDING'
                        : null,
                  )
                : null,
            previous: active
              ? await this.readPrevious(tx, active, member, now)
              : null,
            latestSettled: await readLatestSettled(tx),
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

  /**
   * The caller's own final-ranking eligibility (§5), in season mode's shape
   * (`GET /ranking/qualification`). Default: the running season, else the one
   * being settled. While a season is not settled it is PROVISIONAL, measured
   * from the caller's own entry and fills as of now; afterwards it is the
   * verdict settlement stored. Only this one account is read.
   */
  async getQualification(
    userId: string | undefined,
    query: { seasonId?: string } = {},
  ) {
    const member = requireUser(userId);
    const seasonId = query.seasonId?.trim() || undefined;
    return this.prisma.$transaction(
      async (tx) => ({
        success: true as const,
        data: await this.readQualification(tx, member, seasonId),
      }),
      { isolationLevel: 'RepeatableRead' },
    );
  }

  /** The caller's own finished seasons, newest first, and the ones they took
   * part in that ended but are still being settled. */
  async getResults(userId: string | undefined) {
    const member = requireUser(userId);
    // One snapshot: a season settling right now is in exactly one of the two.
    return this.prisma.$transaction(
      async (tx) => {
        const now = new Date();
        const entries = await tx.generalSeasonEntry.findMany({
          where: { userId: member, ...FINISHED_ENTRY },
          orderBy: { generalSeason: { endAt: 'desc' } },
          take: RESULTS_LIMIT,
          include: { generalSeason: { select: SEASON_SELECT } },
        });
        const settling = await tx.generalSeason.findMany({
          where: {
            status: { in: ['scheduled', 'active', 'ended'] },
            endAt: { lte: now },
            entries: { some: { userId: member } },
          },
          orderBy: { endAt: 'desc' },
          select: SEASON_SELECT,
        });
        return {
          success: true as const,
          data: {
            results: entries.map(({ generalSeason, ...entry }) =>
              formatResult(entry, generalSeason, now),
            ),
            settling: settling.map((season) => formatSeason(season, now)),
          },
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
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

  /** The choice before a season's start is gone; an old app may still ask. */
  refuseChoice(userId: string | undefined): never {
    requireUser(userId);
    throw generalSeasonErrors.choiceClosed();
  }

  // ------------------------------------------------------------ helpers

  private async readQualification(
    tx: Prisma.TransactionClient,
    userId: string,
    seasonId: string | undefined,
  ): Promise<QualificationData<ReturnType<typeof formatSeason>>> {
    const now = new Date();
    const row = await this.findRankingSeason(tx, seasonId, now);
    if (!row)
      return qualificationFallback<never>(
        'unavailable',
        null,
        seasonId ? 'SEASON_NOT_FOUND' : 'CURRENT_SEASON_NOT_FOUND',
        seasonId ? 'Season not found.' : 'Current season is not configured.',
      );
    const season = formatSeason(row, now);
    const rule = resolveGeneralSeasonRule(row);
    if (!rule)
      return qualificationFallback(
        'not_applicable',
        season,
        'FINAL_RANKING_QUALIFICATION_NOT_REQUIRED',
        'This season ranks every participant without trading activity criteria.',
      );
    const entry = await tx.generalSeasonEntry.findFirst({
      where: { generalSeasonId: row.id, userId },
    });
    if (!entry)
      return qualificationFallback(
        'not_joined',
        season,
        'SEASON_NOT_JOINED',
        'Final ranking eligibility is available after joining the season.',
      );
    const unranked = unrankedReason(entry);
    if (unranked || !entry.baselineKrw)
      return qualificationFallback(
        'unavailable',
        season,
        unranked ?? 'EXCLUDED',
        'Final ranking eligibility is unavailable for this participant.',
      );

    const criteria = entryCriteria(rule, entry.baselineKrw);
    const evaluate = (tradedInstrumentCount: number) =>
      evaluateFinalQualification(criteria, {
        tradedInstrumentCount,
        recognizedTurnoverKrw: null,
      });
    if (row.status === 'settled') {
      // The confirmed verdict is the authority; it is never re-derived.
      const evaluation =
        entry.finalRecognizedInstrumentCount === null
          ? null
          : evaluate(entry.finalRecognizedInstrumentCount);
      if (!evaluation || evaluation.qualified !== entry.finalQualified)
        throw createApiError(
          'FINAL_RESULTS_INTEGRITY',
          'The confirmed final ranking eligibility could not be verified.',
          500,
        );
      return qualificationAvailable({
        season,
        basis: 'final',
        asOf: row.endAt,
        criteria,
        evaluation,
      });
    }
    const counts = await readEntryInstrumentCounts(tx, {
      season: row,
      rule,
      entries: [entry],
    });
    return qualificationAvailable({
      season,
      basis: 'provisional',
      asOf: now < row.endAt ? now : row.endAt,
      criteria,
      evaluation: evaluate(counts.get(entry.id) ?? 0),
    });
  }

  /** The season a ranking read is about: the given one unless it was never
   * approved, else the running one, else the one being settled. */
  private async findRankingSeason(
    tx: Prisma.TransactionClient,
    seasonId: string | undefined,
    now: Date,
  ): Promise<SeasonRow | null> {
    if (seasonId) {
      const season = await tx.generalSeason.findUnique({
        where: { id: seasonId },
        select: SEASON_SELECT,
      });
      return season && generalSeasonPhase(season, now) !== 'inactive'
        ? season
        : null;
    }
    const { active, ended } = await readSeasonTimeline(tx, now);
    return active ?? ended.at(-1) ?? null;
  }

  /** A member has at most one open general account. */
  private findAccount(tx: Prisma.TransactionClient, userId: string) {
    return tx.tradingAccount.findFirst({
      where: { userId, mode: 'general', status: { not: 'closed' } },
      select: { id: true, status: true },
      orderBy: { openedAt: 'desc' },
    });
  }

  /**
   * The season before the running one, for the entry screen: this member's
   * settled result, still settling, or not taken part in. Null before the
   * first season ended.
   */
  private async readPrevious(
    tx: Prisma.TransactionClient,
    active: SeasonRow,
    userId: string,
    now: Date,
  ) {
    const previous = await tx.generalSeason.findFirst({
      where: {
        status: { in: [...APPROVED_SEASON_STATUSES] },
        endAt: { lte: active.startAt },
      },
      orderBy: { endAt: 'desc' },
      select: { ...SEASON_SELECT, entries: { where: { userId }, take: 1 } },
    });
    if (!previous) return null;
    const {
      entries: [entry],
      ...season
    } = previous;
    const settled = season.status === 'settled';
    return {
      season: formatSeason(season, now),
      state: !entry
        ? ('not_entered' as const)
        : settled
          ? ('settled' as const)
          : ('settling' as const),
      result: entry && settled ? formatResult(entry, season, now) : null,
    };
  }

  private async formatReset(
    tx: Prisma.TransactionClient,
    season: SeasonRow,
    account: { id: string; status: string },
    blocked: 'ENTRY_REQUIRED' | 'TRANSITION_PENDING' | null,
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
          : blocked;
    return {
      limit: FREE_RESET_LIMIT,
      used,
      remaining: Math.max(0, FREE_RESET_LIMIT - used),
      available: reason === null,
      reason,
      targetKrwBalance: RESET_TARGET,
    };
  }

  /** Why the caller has no row: settled without meeting the rule, or simply
   * not ranked (yet). */
  private async unavailableMyRanking(
    tx: Prisma.TransactionClient,
    season: SeasonRow,
    userId: string,
  ) {
    const notQualified =
      season.status === 'settled' &&
      (await tx.generalSeasonEntry.findFirst({
        where: { generalSeasonId: season.id, userId, finalQualified: false },
        select: { id: true },
      })) !== null;
    return {
      state: 'unavailable' as const,
      ...(notQualified
        ? {
            reason: 'FINAL_RANKING_NOT_QUALIFIED',
            message: 'The season final ranking criteria were not met.',
          }
        : {
            reason: 'MY_RANKING_UNAVAILABLE',
            message:
              'My ranking is unavailable until season rankings are generated.',
          }),
    };
  }

  private async readRanking(
    tx: Prisma.TransactionClient,
    userId: string,
    query: ParsedRankingQuery,
  ) {
    const now = new Date();
    const season = await this.findRankingSeason(tx, query.seasonId, now);
    const phase = season ? generalSeasonPhase(season, now) : null;
    const rankType = phase === 'settled' ? 'final' : 'daily';
    const unavailable = (
      reason: string,
      message: string,
      myRanking = {
        state: 'unavailable' as const,
        reason: 'RANKING_UNAVAILABLE',
        message: 'Ranking is unavailable.',
      },
    ) => ({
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
        myRanking,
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
    // Settled with nobody meeting the rule: a normal, empty final ranking,
    // answered as season mode answers it.
    if (
      phase === 'settled' &&
      rankedCount === 0 &&
      season.finalRankingMinInstruments !== null
    )
      return unavailable(
        'NO_QUALIFIED_PARTICIPANTS',
        'No participant met the season final ranking criteria.',
        await this.unavailableMyRanking(tx, season, userId),
      );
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
          : await this.unavailableMyRanking(tx, season, userId),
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

/** Settlement's stored figures of one participant; never a live value. */
function formatResult(
  entry: Omit<GeneralSeasonEntry, 'generalSeason'>,
  season: SeasonRow,
  now: Date,
) {
  return {
    entryId: entry.id,
    season: formatSeason(season, now),
    rank: entry.finalRank,
    /** Everyone with a final rank: under a rule, only who met it. */
    participantCount: season.rankedCount,
    /** false: no rank or tier because the rule was not met. Null: no rule. */
    finalQualified: entry.finalQualified,
    tier: entry.finalTier,
    returnRate: money(entry.finalReturnRate),
    baselineKrw: money(entry.baselineKrw),
    totalAssetKrw: money(entry.closingTotalKrw),
    pnlKrw: money(entry.finalPnlKrw),
    settledAt: season.settledAt!.toISOString(),
  };
}

/** The settlement that finished last, whichever season it was: it tells a
 * client its cached results are old even while a later season runs. */
async function readLatestSettled(tx: Prisma.TransactionClient) {
  const season = await tx.generalSeason.findFirst({
    where: { status: 'settled' },
    orderBy: [{ settledAt: 'desc' }, { id: 'desc' }],
    select: { id: true, settledAt: true },
  });
  return season
    ? { seasonId: season.id, settledAt: season.settledAt!.toISOString() }
    : null;
}

/** My standing. Closing values replace the live ones while a season settles,
 * so its last live standing is not shown as anything. */
function formatMe(
  active: SeasonRow | null,
  account: { status: string },
  entry: GeneralSeasonEntry | null,
  entryRequired: boolean,
) {
  const standing =
    active && entry && entry.currentRank !== null
      ? formatStanding(entry, active.rankedCount)
      : null;
  const unranked =
    active && account.status !== 'active'
      ? 'TRADING_ACCOUNT_NOT_ACTIVE'
      : entry
        ? unrankedReason(entry)
        : null;
  return {
    state: entryRequired
      ? ('entry_required' as const)
      : standing
        ? ('ranked' as const)
        : unranked
          ? ('unranked' as const)
          : ('preparing' as const),
    reason: entryRequired
      ? 'ENTRY_REQUIRED'
      : standing
        ? null
        : (unranked ?? (active ? 'RANKING_PENDING' : 'SEASON_SETTLING')),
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
    rankingCapturedAt: active?.rankingCapturedAt?.toISOString() ?? null,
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
): string | null {
  if (entry.excludedAt) return 'EXCLUDED';
  return entry.baselineKrw?.lte(0) ? 'BASELINE_NOT_POSITIVE' : null;
}
