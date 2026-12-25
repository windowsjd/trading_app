import { Prisma, type GeneralSeasonStatus } from '../generated/prisma/client';

/**
 * General-mode season rules without I/O (docs/general-season-contract.md).
 * Independent of season mode: nothing here knows about `Season`.
 */

/** Settling waits this long after a boundary, so an order or fill stamped
 * before it has committed (the longest money transaction is far shorter). */
export const BOUNDARY_GRACE_MS = 60_000;
/** A live ranking is republished about this often. */
export const RANKING_REFRESH_MS = 5 * 60_000;
/** The first ranking waits for every start baseline, at most this long. */
export const FIRST_RANKING_WAIT_MS = 15 * 60_000;
/** The worker's tick, and the fastest any season's ranking refreshes. */
export const SEASON_TICK_MS = 30_000;
/** Approval needs room for the boundary to be observed and members told. */
export const MIN_APPROVAL_LEAD_MS = 10 * 60_000;
/** Successful resets a member has per season. The DB index enforces 1. */
export const FREE_RESET_LIMIT = 1;

export type GeneralSeasonPhase =
  | 'inactive'
  | 'scheduled'
  | 'active'
  | 'ended'
  | 'settled';

export type SeasonClock = {
  status: GeneralSeasonStatus;
  startAt: Date;
  endAt: Date;
};

/**
 * What a season IS now. The stored status can lag a late worker, so an
 * approved season is judged by the clock; an unapproved one never starts.
 */
export function generalSeasonPhase(
  season: SeasonClock,
  now: Date,
): GeneralSeasonPhase {
  if (season.status === 'draft' || season.status === 'canceled')
    return 'inactive';
  if (season.status === 'settled') return 'settled';
  if (now >= season.endAt) return 'ended';
  return now >= season.startAt ? 'active' : 'scheduled';
}

/** Statuses an operator approved (never draft or canceled). */
export const APPROVED_SEASON_STATUSES: readonly GeneralSeasonStatus[] = [
  'scheduled',
  'active',
  'ended',
  'settled',
];

export function isChoiceOpen(
  season: SeasonClock & { choiceOpensAt: Date },
  now: Date,
): boolean {
  return (
    generalSeasonPhase(season, now) === 'scheduled' &&
    now >= season.choiceOpensAt
  );
}

const durationMs = (season: SeasonClock) =>
  season.endAt.getTime() - season.startAt.getTime();

/** Any season longer than 5 hours uses the constants above; a development
 * season of minutes refreshes often enough to be looked at. */
export function rankingRefreshMs(season: SeasonClock): number {
  return Math.min(
    RANKING_REFRESH_MS,
    Math.max(SEASON_TICK_MS, durationMs(season) / 60),
  );
}

export function firstRankingWaitMs(season: SeasonClock): number {
  return Math.min(
    FIRST_RANKING_WAIT_MS,
    Math.max(2 * BOUNDARY_GRACE_MS, durationMs(season) / 10),
  );
}

const PERCENT_SCALE = 8;

/** (total − baseline) ÷ baseline × 100; null when the baseline is not above 0. */
export function seasonReturnRate(
  totalKrw: Prisma.Decimal,
  baselineKrw: Prisma.Decimal | null,
): Prisma.Decimal | null {
  if (!baselineKrw || baselineKrw.lte(0)) return null;
  return totalKrw
    .sub(baselineKrw)
    .div(baselineKrw)
    .mul(100)
    .toDecimalPlaces(PERCENT_SCALE, Prisma.Decimal.ROUND_HALF_UP);
}

export type LiveStanding = {
  peakTotalKrw: Prisma.Decimal | null;
  maxDrawdown: Prisma.Decimal;
  returnRate: Prisma.Decimal | null;
  reachedReturnAt: Date | null;
};

/**
 * The tie-break evidence after one more confirmed valuation, counted from the
 * current baseline only: a reset starts all of it over.
 */
export function advanceStanding(
  previous: LiveStanding,
  valuation: {
    totalKrw: Prisma.Decimal;
    baselineKrw: Prisma.Decimal;
    at: Date;
  },
): LiveStanding {
  const returnRate = seasonReturnRate(
    valuation.totalKrw,
    valuation.baselineKrw,
  );
  const peak = Prisma.Decimal.max(
    previous.peakTotalKrw ?? valuation.baselineKrw,
    valuation.totalKrw,
  );
  const drawdown = peak.gt(0)
    ? peak
        .sub(valuation.totalKrw)
        .div(peak)
        .mul(100)
        .toDecimalPlaces(PERCENT_SCALE, Prisma.Decimal.ROUND_HALF_UP)
    : new Prisma.Decimal(0);
  const unchanged =
    returnRate !== null &&
    previous.returnRate !== null &&
    previous.reachedReturnAt !== null &&
    returnRate.eq(previous.returnRate);
  return {
    peakTotalKrw: peak,
    maxDrawdown: Prisma.Decimal.max(previous.maxDrawdown, drawdown),
    returnRate,
    reachedReturnAt: unchanged ? previous.reachedReturnAt : valuation.at,
  };
}

export class GeneralSeasonScheduleError extends Error {}

/** Operator input checks shared by prepare and reschedule. */
export function assertSeasonSchedule(input: {
  name: string;
  startAt: Date;
  endAt: Date;
  choiceOpensAt: Date;
}): void {
  const fail = (message: string): never => {
    // @diagnosticSurface internal: operator CLI input; never an HTTP response.
    throw new GeneralSeasonScheduleError(message);
  };
  if (!input.name.trim() || input.name.trim().length > 40)
    fail('시즌 이름은 1~40자여야 합니다.');
  if (
    [input.startAt, input.endAt, input.choiceOpensAt].some((at) =>
      Number.isNaN(at.getTime()),
    )
  )
    fail(
      '시각을 읽을 수 없습니다. +09:00 같은 시간대가 있는 ISO 형식이어야 합니다.',
    );
  if (input.startAt >= input.endAt)
    fail('종료 시각은 시작 시각보다 뒤여야 합니다.');
  if (input.choiceOpensAt > input.startAt)
    fail('선택 시작 시각은 시즌 시작 시각보다 늦을 수 없습니다.');
}
