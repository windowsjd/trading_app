import {
  publicSeasonWhere,
  seasonDisplayFields,
} from '../seasons/season-availability.policy';
import { acceptedFriendUserWhere } from '../friends/friendship.policy';
import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import {
  ParticipantStatus,
  Prisma,
  SeasonRankingType,
  SeasonStatus,
} from '../generated/prisma/client';
import { buildPagination, type Pagination } from '../common/pagination';
import { PrismaService } from '../prisma/prisma.service';
import {
  assignRankingTier,
  calculateRankingPercentile,
  type RankingTier,
} from './ranking-tier.policy';
import {
  assertSeasonRankingScope,
  assertSeasonRankingScopes,
  SEASON_RANKING_SCOPE_SELECT,
  type SeasonRankingScopeRow,
} from './season-ranking-scope';
import { assertSeasonRankingSetScope } from './season-ranking-set-scope';
import {
  evaluateFinalQualification,
  minRecognizedTurnoverKrwAtMoneyScale,
  readSeasonTradingActivity,
  remainingRecognizedTurnoverKrw,
  resolveSeasonFinalQualificationCriteria,
  type SeasonTradingActivity,
} from './season-final-qualification';
import { verifyEligibilityFinalResult } from './season-final-result-integrity';

export type RankingQuery = {
  seasonId?: string;
  rankingDate?: string;
  rankType?: string;
  capturedAt?: string;
  limit?: string;
  offset?: string;
  scope?: string;
  /** `me`: start the `all` list at the caller's own row (offset ignored). */
  anchor?: string;
};

type RankingSectionState = 'available' | 'unavailable' | 'not_joined';
type RankingScope = 'all' | 'friends' | 'top10';

export type RankingQualificationQuery = {
  seasonId?: string;
};

type RankingSeason = {
  id: string;
  name: string;
  launchKind?: string | null;
  displayBadge?: 'beta';
  status: SeasonStatus;
  startAt: Date;
  endAt: Date;
  initialCapitalKrw: Prisma.Decimal;
  finalRankingMinTradedInstruments: number | null;
  finalRankingMinTurnoverRatio: Prisma.Decimal | null;
};

export type ParsedRankingQuery = {
  seasonId?: string;
  rankingDate?: Date;
  rankType: SeasonRankingType;
  capturedAt?: Date;
  limit: number;
  offset: number;
  scope: RankingScope;
  anchor?: 'me';
};

/**
 * Both row shapes extend `SeasonRankingScopeRow`: the account scope is SELECTED
 * and VERIFIED on every read, and is deliberately absent from the formatters
 * below — a public leaderboard never exposes another user's tradingAccountId
 * (작업 8 §10).
 */
type RankingRow = SeasonRankingScopeRow & {
  rank: number;
  seasonParticipantId: string;
  totalAssetKrw: Prisma.Decimal;
  returnRate: Prisma.Decimal;
  maxDrawdown: Prisma.Decimal;
  totalFillCount: number;
  reachedReturnAt: Date | null;
  capturedAt: Date;
  seasonParticipant: SeasonRankingScopeRow['seasonParticipant'] & {
    userId: string;
    finalTier: string | null;
    user: {
      nickname: string;
      profileImageUrl: string | null;
    };
  };
};

type MyRankingRow = SeasonRankingScopeRow & {
  rank: number;
  seasonParticipantId: string;
  totalAssetKrw: Prisma.Decimal;
  returnRate: Prisma.Decimal;
  maxDrawdown: Prisma.Decimal;
  totalFillCount: number;
  reachedReturnAt: Date | null;
  capturedAt: Date;
  seasonParticipant: SeasonRankingScopeRow['seasonParticipant'] & {
    finalTier: string | null;
  };
};

type RankingParticipantVisibility = {
  id: string;
  tradingAccountId: string;
  participantStatus: ParticipantStatus;
  rankingHiddenAt: Date | null;
  finalQualified: boolean | null;
};

type RankingResponse = {
  success: true;
  data: {
    state: RankingSectionState;
    season: ReturnType<RankingService['formatSeason']> | null;
    rankType: SeasonRankingType;
    rankingDate: string | null;
    capturedAt: string | null;
    pagination: Pagination;
    rankings: Array<{
      rank: number;
      seasonParticipantId: string;
      userId: string;
      nickname: string;
      profileImageUrl: string | null;
      totalAssetKrw: string;
      returnRate: string;
      maxDrawdown: string;
      totalFillCount: number;
      reachedReturnAt: string | null;
      capturedAt: string;
      percentile: string;
      provisionalTier: RankingTier | null;
      finalTier: string | null;
    }>;
    myRanking:
      | {
          state: 'available';
          rank: number;
          seasonParticipantId: string;
          totalAssetKrw: string;
          returnRate: string;
          maxDrawdown: string;
          totalFillCount: number;
          reachedReturnAt: string | null;
          rankingDate: string;
          capturedAt: string;
          percentile: string;
          provisionalTier: RankingTier | null;
          finalTier: string | null;
        }
      | {
          state: 'not_joined' | 'unavailable';
          reason: string;
          message: string;
        };
    reason?: string;
    message?: string;
  };
};

/**
 * The caller's own final-ranking eligibility
 * (docs/season-final-ranking-eligibility.md). Money is an 8-place string;
 * `remaining*` are already floored at 0 so a client never does the arithmetic.
 */
type RankingQualificationResponse = {
  success: true;
  data: {
    state: 'available' | 'not_applicable' | 'not_joined' | 'unavailable';
    season: ReturnType<RankingService['formatSeason']> | null;
    basis: 'provisional' | 'final' | null;
    asOf: string | null;
    criteria: {
      minTradedInstrumentCount: number;
      minTurnoverRatio: string;
      minRecognizedTurnoverKrw: string;
    } | null;
    tradedInstrumentCount: number | null;
    recognizedTurnoverKrw: string | null;
    remainingTradedInstrumentCount: number | null;
    remainingRecognizedTurnoverKrw: string | null;
    tradedInstrumentRequirementMet: boolean | null;
    turnoverRequirementMet: boolean | null;
    qualified: boolean | null;
    reason?: string;
    message?: string;
  };
};

const RANKABLE_PARTICIPANT_STATUSES: readonly ParticipantStatus[] = [
  ParticipantStatus.active,
  ParticipantStatus.finished,
  ParticipantStatus.rewarded,
];
const CURRENT_SEASON_STATUS_PRIORITY: readonly SeasonStatus[] = [
  SeasonStatus.active,
  SeasonStatus.upcoming,
  SeasonStatus.ended,
  SeasonStatus.settled,
];
const RANKING_SEASON_SELECT = {
  id: true,
  name: true,
  status: true,
  launchKind: true,
  suspendedAt: true,
  tradingCutoffAt: true,
  startAt: true,
  endAt: true,
  initialCapitalKrw: true,
  finalRankingMinTradedInstruments: true,
  finalRankingMinTurnoverRatio: true,
} satisfies Prisma.SeasonSelect;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const TOP10_LIMIT = 10;
const PUBLIC_RANKING_PARTICIPANT_WHERE = {
  participantStatus: {
    not: ParticipantStatus.excluded,
  },
  rankingHiddenAt: null,
} satisfies Prisma.SeasonParticipantWhereInput;

@Injectable()
export class RankingService {
  constructor(private readonly prisma: PrismaService) {}

  async getRanking(
    userId: string | undefined,
    query: RankingQuery = {},
  ): Promise<RankingResponse> {
    if (!userId) {
      this.throwApiError(
        HttpStatus.UNAUTHORIZED,
        'UNAUTHORIZED',
        'Unauthorized',
      );
    }

    const parsedQuery = this.parseQuery(query);
    // Every query that contributes to one response observes the same committed
    // generation. MVCC reads do not take the Season writer's row lock.
    return this.prisma.$transaction(
      (tx) => this.readRankingSnapshot(tx, userId, parsedQuery),
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  /**
   * The caller's final-ranking eligibility for a season (default: the current
   * season, same priority as the ranking). While the season is not settled it
   * is PROVISIONAL, measured from the caller's own fills as of now; once
   * settled it is the verdict settlement confirmed at Season.endAt. Only this
   * one account is read, never the season's whole trading history.
   */
  async getFinalQualification(
    userId: string | undefined,
    query: RankingQualificationQuery = {},
  ): Promise<RankingQualificationResponse> {
    if (!userId) {
      this.throwApiError(
        HttpStatus.UNAUTHORIZED,
        'UNAUTHORIZED',
        'Unauthorized',
      );
    }

    const seasonId = this.parseOptionalText(query.seasonId);
    // Orders and Futures executions are read in one consistent snapshot.
    return this.prisma.$transaction(
      (tx) => this.readFinalQualification(tx, userId, seasonId),
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  private async readFinalQualification(
    client: Prisma.TransactionClient,
    userId: string,
    seasonId: string | undefined,
  ): Promise<RankingQualificationResponse> {
    const season = seasonId
      ? await this.findSeasonById(seasonId, client)
      : await this.findCurrentSeason(client);
    if (!season) {
      return this.qualificationFallback(
        'unavailable',
        null,
        seasonId ? 'SEASON_NOT_FOUND' : 'CURRENT_SEASON_NOT_FOUND',
        seasonId ? 'Season not found.' : 'Current season is not configured.',
      );
    }

    const criteria = resolveSeasonFinalQualificationCriteria(season);
    if (!criteria) {
      return this.qualificationFallback(
        'not_applicable',
        season,
        'FINAL_RANKING_QUALIFICATION_NOT_REQUIRED',
        'This season ranks every participant without trading activity criteria.',
      );
    }

    const participant = await client.seasonParticipant.findUnique({
      where: {
        seasonId_userId: {
          seasonId: season.id,
          userId,
        },
      },
      select: {
        id: true,
        userId: true,
        participantStatus: true,
        tradingAccountId: true,
        finalQualified: true,
        finalTradedInstrumentCount: true,
        finalRecognizedTurnoverKrw: true,
        tradingAccount: {
          select: { id: true, mode: true, userId: true },
        },
      },
    });
    if (!participant) {
      return this.qualificationFallback(
        'not_joined',
        season,
        'SEASON_NOT_JOINED',
        'Final ranking eligibility is available after joining the season.',
      );
    }
    if (
      !RANKABLE_PARTICIPANT_STATUSES.includes(participant.participantStatus)
    ) {
      return this.qualificationFallback(
        'unavailable',
        season,
        participant.participantStatus === ParticipantStatus.excluded
          ? 'PARTICIPANT_EXCLUDED'
          : 'PARTICIPANT_NOT_ACTIVE',
        'Final ranking eligibility is unavailable for this participant.',
      );
    }
    if (
      participant.tradingAccount?.id !== participant.tradingAccountId ||
      participant.tradingAccount.mode !== 'season' ||
      participant.tradingAccount.userId !== participant.userId
    ) {
      this.throwApiError(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'TRADING_ACCOUNT_LINK_INTEGRITY',
        'The season trading account link could not be verified.',
      );
    }

    let basis: 'provisional' | 'final';
    let asOf: Date;
    let activity: SeasonTradingActivity;
    if (season.status === SeasonStatus.settled) {
      // The confirmed verdict is the authority; it is never re-derived.
      if (
        participant.finalQualified === null ||
        participant.finalTradedInstrumentCount === null ||
        participant.finalRecognizedTurnoverKrw === null
      ) {
        this.throwApiError(
          HttpStatus.INTERNAL_SERVER_ERROR,
          'FINAL_RESULTS_INTEGRITY',
          'The confirmed final ranking eligibility is missing.',
        );
      }
      basis = 'final';
      asOf = season.endAt;
      activity = {
        tradedInstrumentCount: participant.finalTradedInstrumentCount,
        recognizedTurnoverKrw: participant.finalRecognizedTurnoverKrw,
      };
    } else {
      const now = new Date();
      basis = 'provisional';
      asOf = now.getTime() < season.endAt.getTime() ? now : season.endAt;
      const accounts = await readSeasonTradingActivity(client, {
        season,
        tradingAccountIds: [participant.tradingAccountId],
      });
      activity = accounts.get(participant.tradingAccountId)!;
    }

    const evaluation = evaluateFinalQualification(criteria, activity);
    if (
      basis === 'final' &&
      evaluation.qualified !== participant.finalQualified
    ) {
      this.throwApiError(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'FINAL_RESULTS_INTEGRITY',
        'The confirmed final ranking eligibility could not be verified.',
      );
    }

    return {
      success: true,
      data: {
        state: 'available',
        season: this.formatSeason(season),
        basis,
        asOf: asOf.toISOString(),
        criteria: {
          minTradedInstrumentCount: criteria.minTradedInstrumentCount,
          minTurnoverRatio: criteria.minTurnoverRatio.toFixed(4),
          minRecognizedTurnoverKrw:
            minRecognizedTurnoverKrwAtMoneyScale(criteria).toFixed(8),
        },
        tradedInstrumentCount: evaluation.tradedInstrumentCount,
        recognizedTurnoverKrw: evaluation.recognizedTurnoverKrw.toFixed(8),
        remainingTradedInstrumentCount: Math.max(
          criteria.minTradedInstrumentCount - evaluation.tradedInstrumentCount,
          0,
        ),
        remainingRecognizedTurnoverKrw: remainingRecognizedTurnoverKrw(
          criteria,
          evaluation,
        ).toFixed(8),
        tradedInstrumentRequirementMet:
          evaluation.tradedInstrumentRequirementMet,
        turnoverRequirementMet: evaluation.turnoverRequirementMet,
        qualified: evaluation.qualified,
      },
    };
  }

  private qualificationFallback(
    state: 'not_applicable' | 'not_joined' | 'unavailable',
    season: RankingSeason | null,
    reason: string,
    message: string,
  ): RankingQualificationResponse {
    return {
      success: true,
      data: {
        state,
        season: season ? this.formatSeason(season) : null,
        basis: null,
        asOf: null,
        criteria: null,
        tradedInstrumentCount: null,
        recognizedTurnoverKrw: null,
        remainingTradedInstrumentCount: null,
        remainingRecognizedTurnoverKrw: null,
        tradedInstrumentRequirementMet: null,
        turnoverRequirementMet: null,
        qualified: null,
        reason,
        message,
      },
    };
  }

  private async readRankingSnapshot(
    client: Prisma.TransactionClient,
    userId: string,
    parsedQuery: ParsedRankingQuery,
  ): Promise<RankingResponse> {
    const season = parsedQuery.seasonId
      ? await this.findSeasonById(parsedQuery.seasonId, client)
      : await this.findCurrentSeason(client);

    if (!season) {
      return this.unavailableResponse({
        season: null,
        rankType: parsedQuery.rankType,
        rankingDate: parsedQuery.rankingDate,
        limit: parsedQuery.limit,
        offset: parsedQuery.offset,
        reason: parsedQuery.seasonId
          ? 'SEASON_NOT_FOUND'
          : 'CURRENT_SEASON_NOT_FOUND',
        message: parsedQuery.seasonId
          ? 'Season not found.'
          : 'Current season is not configured.',
        myRanking: this.unavailableMyRanking(
          'RANKING_UNAVAILABLE',
          'Ranking is unavailable.',
        ),
      });
    }

    // A season with an eligibility rule publishes a FINAL ranking only as
    // settlement confirmed it, so it is verified by settlement's criteria
    // before any of it (or its absence) is served, on every scope.
    const eligibilityFinal =
      parsedQuery.rankType === SeasonRankingType.final &&
      resolveSeasonFinalQualificationCriteria(season)
        ? await verifyEligibilityFinalResult(client, season)
        : null;

    const selectedRanking = parsedQuery.rankingDate
      ? await this.findRankingDateMetadata(
          season.id,
          parsedQuery.rankType,
          parsedQuery.rankingDate,
          client,
        )
      : await this.findLatestRankingDateMetadata(
          season.id,
          parsedQuery.rankType,
          client,
        );
    this.assertCapturedAtMatchesSelectedSnapshot(
      parsedQuery.capturedAt,
      selectedRanking,
    );

    const participant = await this.findParticipant(season.id, userId, client);

    if (!selectedRanking) {
      // A settled eligibility season whose verified final ranking is EMPTY
      // (nobody qualified, or nobody was rankable) is a normal result, not a
      // ranking still pending.
      const noQualifiedParticipants =
        eligibilityFinal?.settled === true &&
        eligibilityFinal.qualifiedCount === 0;
      return this.unavailableResponse({
        season,
        rankType: parsedQuery.rankType,
        rankingDate: parsedQuery.rankingDate,
        limit: parsedQuery.limit,
        offset: parsedQuery.offset,
        reason: noQualifiedParticipants
          ? 'NO_QUALIFIED_PARTICIPANTS'
          : 'RANKING_UNAVAILABLE',
        message: noQualifiedParticipants
          ? 'No participant met the season final ranking criteria.'
          : 'Ranking data is unavailable for the selected season.',
        myRanking: participant
          ? this.isNotQualifiedForFinal(participant, parsedQuery.rankType)
            ? this.notQualifiedMyRanking()
            : this.unavailableMyRanking(
                'MY_RANKING_UNAVAILABLE',
                'My ranking is unavailable until season rankings are generated.',
              )
          : this.notJoinedMyRanking(),
      });
    }

    // 작업 8 보완 §A-4: the ENTIRE selected snapshot is verified before any page
    // of it is counted or served. Verifying only the requested page let damage
    // outside the window return a clean 200 — including on `top10`, whose ten
    // rows say nothing about the ninety below them.
    await assertSeasonRankingSetScope(client, {
      seasonId: season.id,
      rankType: parsedQuery.rankType,
      rankingDate: selectedRanking.rankingDate,
      capturedAt: selectedRanking.capturedAt,
    });

    const where = {
      seasonId: season.id,
      rankType: parsedQuery.rankType,
      rankingDate: selectedRanking.rankingDate,
      capturedAt: selectedRanking.capturedAt,
      seasonParticipant: PUBLIC_RANKING_PARTICIPANT_WHERE,
    };
    const participantRankingVisible = participant
      ? this.isParticipantRankingVisible(participant)
      : false;
    const [totalParticipants, myRankingRow] = await Promise.all([
      client.seasonRanking.count({ where }),
      participant && participantRankingVisible
        ? client.seasonRanking.findUnique({
            where: {
              capturedAt: selectedRanking.capturedAt,
              seasonId_rankType_rankingDate_tradingAccountId: {
                seasonId: season.id,
                rankType: parsedQuery.rankType,
                rankingDate: selectedRanking.rankingDate,
                tradingAccountId: participant.tradingAccountId,
              },
            },
            select: {
              ...SEASON_RANKING_SCOPE_SELECT,
              id: true,
              rank: true,
              totalAssetKrw: true,
              returnRate: true,
              maxDrawdown: true,
              totalFillCount: true,
              reachedReturnAt: true,
              capturedAt: true,
              seasonParticipant: {
                select: {
                  ...SEASON_RANKING_SCOPE_SELECT.seasonParticipant.select,
                  finalTier: true,
                },
              },
            },
          })
        : Promise.resolve(null),
    ]);

    // The caller's OWN row is verified before it is shown to them (작업 8 §11).
    if (myRankingRow) {
      assertSeasonRankingScope(myRankingRow);
    }
    const listWhere =
      parsedQuery.scope === 'friends'
        ? {
            ...where,
            seasonParticipant: {
              ...PUBLIC_RANKING_PARTICIPANT_WHERE,
              user: acceptedFriendUserWhere(userId),
            },
          }
        : where;
    const listTotal =
      parsedQuery.scope === 'friends'
        ? await client.seasonRanking.count({ where: listWhere })
        : totalParticipants;
    // anchor=me (scope all): the page starts at my own row — its position in
    // this public set, counted in the same snapshot, never `rank - 1`
    // (excluded and hidden participants above me leave gaps in the ranks).
    // Without a visible row of mine the list starts at the top as before.
    const anchoredOffset =
      parsedQuery.anchor === 'me' && myRankingRow
        ? await client.seasonRanking.count({
            where: { ...where, rank: { lt: myRankingRow.rank } },
          })
        : null;
    const window = this.resolveRankingWindow({
      query:
        anchoredOffset === null
          ? parsedQuery
          : { ...parsedQuery, offset: anchoredOffset },
      totalParticipants: listTotal,
    });
    const rankingRows = await client.seasonRanking.findMany({
      where: {
        ...listWhere,
        ...(window.maxRank ? { rank: { lte: window.maxRank } } : {}),
      },
      orderBy: [{ rank: 'asc' }, { seasonParticipantId: 'asc' }],
      skip: window.offset,
      take: window.limit,
      select: {
        ...SEASON_RANKING_SCOPE_SELECT,
        id: true,
        rank: true,
        totalAssetKrw: true,
        returnRate: true,
        maxDrawdown: true,
        totalFillCount: true,
        reachedReturnAt: true,
        capturedAt: true,
        seasonParticipant: {
          select: {
            ...SEASON_RANKING_SCOPE_SELECT.seasonParticipant.select,
            finalTier: true,
            user: {
              select: {
                nickname: true,
                profileImageUrl: true,
              },
            },
          },
        },
      },
    });

    // The whole page is verified before ANY of it is returned. A damaged row is
    // never dropped and the survivors are never renumbered — that would shift
    // every rank below it and hand out placements nobody earned (작업 8 §11).
    assertSeasonRankingScopes(rankingRows);

    return {
      success: true,
      data: {
        state: 'available',
        season: this.formatSeason(season),
        rankType: parsedQuery.rankType,
        rankingDate: this.formatDateOnly(selectedRanking.rankingDate),
        capturedAt: selectedRanking.capturedAt.toISOString(),
        pagination: buildPagination({
          limit: window.limit,
          offset: window.offset,
          total: window.paginationTotal,
          returned: rankingRows.length,
        }),
        rankings: rankingRows.map((row) =>
          this.formatRankingRow(row, parsedQuery.rankType, totalParticipants),
        ),
        myRanking: participant
          ? participantRankingVisible
            ? !myRankingRow &&
              this.isNotQualifiedForFinal(participant, parsedQuery.rankType)
              ? this.notQualifiedMyRanking()
              : this.formatMyRanking(
                  myRankingRow,
                  this.formatDateOnly(selectedRanking.rankingDate),
                  parsedQuery.rankType,
                  totalParticipants,
                )
            : this.hiddenMyRanking(participant)
          : this.notJoinedMyRanking(),
      },
    };
  }

  /** Also the query rules of the general-season ranking. */
  parseQuery(query: RankingQuery): ParsedRankingQuery {
    return {
      seasonId: this.parseOptionalText(query.seasonId),
      rankingDate: this.parseOptionalDate(query.rankingDate),
      rankType: this.parseRankType(query.rankType),
      capturedAt: this.parseOptionalCapturedAt(query.capturedAt),
      limit: this.parseLimit(query.limit),
      offset: this.parseOffset(query.offset),
      scope: this.parseScope(query.scope),
      anchor: this.parseAnchor(query.anchor, query.scope),
    };
  }

  private parseAnchor(
    value: string | undefined,
    scope: string | undefined,
  ): 'me' | undefined {
    const text = this.parseOptionalText(value);
    if (text === undefined) return undefined;
    // Friends and TOP10 keep their own lists; only the whole ranking anchors.
    if (text === 'me' && (this.parseOptionalText(scope) ?? 'all') === 'all') {
      return 'me';
    }

    this.throwApiError(
      HttpStatus.BAD_REQUEST,
      'INVALID_RANKING_ANCHOR',
      'Ranking anchor must be "me" with scope all.',
    );
  }

  private parseScope(value: string | undefined): RankingScope {
    const text = this.parseOptionalText(value) ?? 'all';

    if (text === 'all' || text === 'friends' || text === 'top10') {
      return text;
    }

    this.throwApiError(
      HttpStatus.BAD_REQUEST,
      'INVALID_RANKING_SCOPE',
      'Invalid ranking scope.',
    );
  }

  private parseRankType(value: string | undefined): SeasonRankingType {
    const text = value?.trim() || SeasonRankingType.daily;

    if (text === SeasonRankingType.daily || text === SeasonRankingType.final) {
      return text;
    }

    this.throwApiError(
      HttpStatus.BAD_REQUEST,
      'INVALID_RANK_TYPE',
      'Invalid rankType.',
    );
  }

  private parseOptionalDate(value: string | undefined): Date | undefined {
    const text = this.parseOptionalText(value);
    if (!text) {
      return undefined;
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
      this.throwApiError(
        HttpStatus.BAD_REQUEST,
        'INVALID_RANKING_DATE',
        'rankingDate must be YYYY-MM-DD.',
      );
    }

    const date = new Date(`${text}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime()) || this.formatDateOnly(date) !== text) {
      this.throwApiError(
        HttpStatus.BAD_REQUEST,
        'INVALID_RANKING_DATE',
        'rankingDate must be YYYY-MM-DD.',
      );
    }

    return date;
  }

  private parseOptionalCapturedAt(value: string | undefined): Date | undefined {
    const text = this.parseOptionalText(value);
    if (!text) {
      return undefined;
    }

    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u.test(text)) {
      this.throwApiError(
        HttpStatus.BAD_REQUEST,
        'INVALID_RANKING_CAPTURED_AT',
        'capturedAt must be a UTC ISO 8601 timestamp.',
      );
    }

    const date = new Date(text);
    if (Number.isNaN(date.getTime())) {
      this.throwApiError(
        HttpStatus.BAD_REQUEST,
        'INVALID_RANKING_CAPTURED_AT',
        'capturedAt must be a UTC ISO 8601 timestamp.',
      );
    }

    return date;
  }

  private parseLimit(value: string | undefined): number {
    if (value === undefined) {
      return DEFAULT_LIMIT;
    }

    const limit = this.parseNonNegativeInteger(value, 'INVALID_LIMIT', 'limit');
    if (limit < 1) {
      this.throwApiError(
        HttpStatus.BAD_REQUEST,
        'INVALID_LIMIT',
        'limit must be greater than 0.',
      );
    }

    return Math.min(limit, MAX_LIMIT);
  }

  private parseOffset(value: string | undefined): number {
    if (value === undefined) {
      return 0;
    }

    return this.parseNonNegativeInteger(value, 'INVALID_OFFSET', 'offset');
  }

  private parseNonNegativeInteger(
    value: string,
    code: string,
    fieldName: string,
  ): number {
    if (!/^\d+$/.test(value.trim())) {
      this.throwApiError(
        HttpStatus.BAD_REQUEST,
        code,
        `${fieldName} must be a non-negative integer.`,
      );
    }

    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed)) {
      this.throwApiError(
        HttpStatus.BAD_REQUEST,
        code,
        `${fieldName} must be a safe integer.`,
      );
    }

    return parsed;
  }

  private parseOptionalText(value: string | undefined): string | undefined {
    if (typeof value !== 'string') {
      return undefined;
    }

    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
  }

  private async findCurrentSeason(
    client: Prisma.TransactionClient,
  ): Promise<RankingSeason | null> {
    for (const status of CURRENT_SEASON_STATUS_PRIORITY) {
      const season = await client.season.findFirst({
        where: {
          ...publicSeasonWhere(),
          status,
        },
        select: RANKING_SEASON_SELECT,
        orderBy: this.getSeasonOrderBy(status),
      });

      if (season) {
        return season;
      }
    }

    return null;
  }

  private async findSeasonById(
    seasonId: string,
    client: Prisma.TransactionClient,
  ): Promise<RankingSeason | null> {
    return client.season.findUnique({
      where: {
        ...publicSeasonWhere(),
        id: seasonId,
      },
      select: RANKING_SEASON_SELECT,
    });
  }

  private getSeasonOrderBy(
    status: SeasonStatus,
  ): Prisma.SeasonFindFirstArgs['orderBy'] {
    switch (status) {
      case SeasonStatus.upcoming:
        return [{ startAt: 'asc' }, { createdAt: 'asc' }];
      case SeasonStatus.ended:
      case SeasonStatus.settled:
        return [{ endAt: 'desc' }, { createdAt: 'desc' }];
      case SeasonStatus.active:
      default:
        return [{ startAt: 'desc' }, { createdAt: 'desc' }];
    }
  }

  private async findLatestRankingDateMetadata(
    seasonId: string,
    rankType: SeasonRankingType,
    client: Prisma.TransactionClient,
  ) {
    return client.seasonRanking.findFirst({
      where: {
        seasonId,
        rankType,
      },
      orderBy: [
        { rankingDate: 'desc' },
        { capturedAt: 'desc' },
        { createdAt: 'desc' },
      ],
      select: {
        rankingDate: true,
        capturedAt: true,
      },
    });
  }

  private async findRankingDateMetadata(
    seasonId: string,
    rankType: SeasonRankingType,
    rankingDate: Date,
    client: Prisma.TransactionClient,
  ) {
    return client.seasonRanking.findFirst({
      where: {
        seasonId,
        rankType,
        rankingDate,
      },
      orderBy: [{ capturedAt: 'desc' }, { createdAt: 'desc' }],
      select: {
        rankingDate: true,
        capturedAt: true,
      },
    });
  }

  private async findParticipant(
    seasonId: string,
    userId: string,
    client: Prisma.TransactionClient,
  ) {
    return client.seasonParticipant.findUnique({
      where: {
        seasonId_userId: {
          seasonId,
          userId,
        },
      },
      select: {
        id: true,
        tradingAccountId: true,
        participantStatus: true,
        rankingHiddenAt: true,
        finalQualified: true,
      },
    });
  }

  private isParticipantRankingVisible(
    participant: RankingParticipantVisibility,
  ) {
    return (
      participant.participantStatus !== ParticipantStatus.excluded &&
      participant.rankingHiddenAt === null
    );
  }

  private assertCapturedAtMatchesSelectedSnapshot(
    requestedCapturedAt: Date | undefined,
    selectedRanking: { capturedAt: Date } | null,
  ): void {
    if (!requestedCapturedAt || !selectedRanking) {
      return;
    }

    if (
      requestedCapturedAt.getTime() === selectedRanking.capturedAt.getTime()
    ) {
      return;
    }

    this.throwApiError(
      HttpStatus.CONFLICT,
      'RANKING_SNAPSHOT_CHANGED',
      'Ranking snapshot changed. Please reload from the first page.',
    );
  }

  private unavailableResponse(input: {
    season: RankingSeason | null;
    rankType: SeasonRankingType;
    rankingDate: Date | undefined;
    limit: number;
    offset: number;
    reason: string;
    message: string;
    myRanking: RankingResponse['data']['myRanking'];
  }): RankingResponse {
    return {
      success: true,
      data: {
        state: 'unavailable',
        season: input.season ? this.formatSeason(input.season) : null,
        rankType: input.rankType,
        rankingDate: input.rankingDate
          ? this.formatDateOnly(input.rankingDate)
          : null,
        capturedAt: null,
        pagination: buildPagination({
          limit: input.limit,
          offset: input.offset,
          total: 0,
          returned: 0,
        }),
        rankings: [],
        myRanking: input.myRanking,
        reason: input.reason,
        message: input.message,
      },
    };
  }

  resolveRankingWindow(input: {
    query: ParsedRankingQuery;
    totalParticipants: number;
  }) {
    if (input.query.scope === 'top10') {
      const paginationTotal = Math.min(input.totalParticipants, TOP10_LIMIT);
      const offset = Math.min(input.query.offset, paginationTotal);

      return {
        limit: Math.min(input.query.limit, TOP10_LIMIT),
        offset,
        paginationTotal,
        maxRank: TOP10_LIMIT,
      };
    }

    return {
      limit: input.query.limit,
      offset: input.query.offset,
      paginationTotal: input.totalParticipants,
      maxRank: null,
    };
  }

  private formatRankingRow(
    row: RankingRow,
    rankType: SeasonRankingType,
    totalParticipants: number,
  ) {
    return {
      rank: row.rank,
      seasonParticipantId: row.seasonParticipantId,
      userId: row.seasonParticipant.userId,
      nickname: row.seasonParticipant.user.nickname,
      profileImageUrl: row.seasonParticipant.user.profileImageUrl,
      totalAssetKrw: this.formatDecimal(row.totalAssetKrw, 8),
      returnRate: this.formatDecimal(row.returnRate, 8),
      maxDrawdown: this.formatDecimal(row.maxDrawdown, 8),
      totalFillCount: row.totalFillCount,
      reachedReturnAt: row.reachedReturnAt?.toISOString() ?? null,
      capturedAt: row.capturedAt.toISOString(),
      percentile: this.calculatePercentile(row.rank, totalParticipants),
      provisionalTier:
        rankType === SeasonRankingType.daily
          ? assignRankingTier(row.rank, totalParticipants)
          : null,
      finalTier:
        rankType === SeasonRankingType.final
          ? (row.seasonParticipant.finalTier ??
            assignRankingTier(row.rank, totalParticipants))
          : null,
    };
  }

  private formatMyRanking(
    ranking: MyRankingRow | null,
    rankingDate: string,
    rankType: SeasonRankingType,
    totalParticipants: number,
  ): RankingResponse['data']['myRanking'] {
    if (!ranking) {
      return this.unavailableMyRanking(
        'MY_RANKING_UNAVAILABLE',
        'My ranking is unavailable until season rankings are generated.',
      );
    }

    return {
      state: 'available',
      rank: ranking.rank,
      seasonParticipantId: ranking.seasonParticipantId,
      totalAssetKrw: this.formatDecimal(ranking.totalAssetKrw, 8),
      returnRate: this.formatDecimal(ranking.returnRate, 8),
      maxDrawdown: this.formatDecimal(ranking.maxDrawdown, 8),
      totalFillCount: ranking.totalFillCount,
      reachedReturnAt: ranking.reachedReturnAt?.toISOString() ?? null,
      rankingDate,
      capturedAt: ranking.capturedAt.toISOString(),
      percentile: this.calculatePercentile(ranking.rank, totalParticipants),
      provisionalTier:
        rankType === SeasonRankingType.daily
          ? assignRankingTier(ranking.rank, totalParticipants)
          : null,
      finalTier:
        rankType === SeasonRankingType.final
          ? (ranking.seasonParticipant.finalTier ??
            assignRankingTier(ranking.rank, totalParticipants))
          : null,
    };
  }

  /** Settlement stores `false` only for a participant it confirmed unqualified. */
  private isNotQualifiedForFinal(
    participant: RankingParticipantVisibility,
    rankType: SeasonRankingType,
  ): boolean {
    return (
      rankType === SeasonRankingType.final &&
      participant.finalQualified === false
    );
  }

  private notQualifiedMyRanking(): RankingResponse['data']['myRanking'] {
    return this.unavailableMyRanking(
      'FINAL_RANKING_NOT_QUALIFIED',
      'My final ranking is unavailable because the season final ranking criteria were not met.',
    );
  }

  private notJoinedMyRanking(): RankingResponse['data']['myRanking'] {
    return {
      state: 'not_joined',
      reason: 'SEASON_NOT_JOINED',
      message: 'My ranking is available after joining the season.',
    };
  }

  private unavailableMyRanking(
    reason: string,
    message: string,
  ): RankingResponse['data']['myRanking'] {
    return {
      state: 'unavailable',
      reason,
      message,
    };
  }

  private hiddenMyRanking(
    participant: RankingParticipantVisibility,
  ): RankingResponse['data']['myRanking'] {
    return this.unavailableMyRanking(
      participant.participantStatus === ParticipantStatus.excluded
        ? 'PARTICIPANT_EXCLUDED'
        : 'RANKING_HIDDEN',
      participant.participantStatus === ParticipantStatus.excluded
        ? 'My ranking is unavailable because the season participant is excluded.'
        : 'My ranking is hidden.',
    );
  }

  private calculatePercentile(rank: number, totalParticipants: number) {
    if (totalParticipants <= 0) {
      return this.formatDecimal(new Prisma.Decimal(0), 8);
    }

    return this.formatDecimal(
      calculateRankingPercentile(rank, totalParticipants),
      8,
    );
  }

  private formatSeason(season: RankingSeason) {
    return {
      id: season.id,
      name: season.name,
      ...seasonDisplayFields(season),
      status: season.status,
      startAt: season.startAt.toISOString(),
      endAt: season.endAt.toISOString(),
    };
  }

  private formatDecimal(value: Prisma.Decimal, scale: number) {
    return value.toFixed(scale);
  }

  private formatDateOnly(date: Date) {
    return date.toISOString().slice(0, 10);
  }

  private createErrorBody(code: string, message: string) {
    return {
      success: false,
      error: {
        code,
        message,
      },
    };
  }

  private throwApiError(
    status: HttpStatus,
    code: string,
    message: string,
  ): never {
    throw new HttpException(this.createErrorBody(code, message), status);
  }
}
