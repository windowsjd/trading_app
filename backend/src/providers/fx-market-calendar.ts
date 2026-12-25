import {
  getZonedParts,
  zonedDateTimeToUtc,
} from './kis/candles/kis-candle-time';

/**
 * Tiingo FX official market hours (docs/usd-krw-rate-system.md).
 * Never uses stock-exchange calendars or Korea EXIM notice dates.
 *
 * - Weekly close: Tiingo's Forex API documentation specifies "8pm EST Sunday
 *   through 5pm EST Friday". Interpreted in America/New_York wall time (ET,
 *   following US DST: Fri 22:00Z -> Mon 01:00Z in EST, Fri 21:00Z -> Mon
 *   00:00Z in EDT).
 * - Special closures / holidays: Tiingo publishes no annual FX holiday
 *   calendar. Recurring holiday rules must NOT be inferred from one-off
 *   observed quote gaps or from equity-exchange calendars. Only explicitly
 *   confirmed dated Tiingo announcements belong in
 *   `CONFIRMED_TIINGO_FX_SPECIAL_CLOSURES`.
 *
 * Any pause outside the official schedule (an unlisted holiday or feed stop)
 * is deliberately NOT treated as a market closure: missing quotes while the
 * market is scheduled open are handled by the outage/failover policy.
 */
const TIME_ZONE = 'America/New_York';
const DAY_MS = 86_400_000;
/** Longer than any weekend + special-closure run, so one closure is always in range. */
const SEARCH_DAYS = 12;

export type FxSpecialClosure = {
  /** Inclusive UTC ISO timestamp where the officially announced closure begins. */
  readonly start: string;
  /** Exclusive UTC ISO timestamp where the officially announced closure ends. */
  readonly end: string;
  /** Short machine-safe label describing the closure. */
  readonly reason: string;
  /** Official Tiingo announcement reference. */
  readonly source: string;
};

/**
 * Officially confirmed Tiingo FX special closures or early closes.
 * Intentionally empty because Tiingo does not publish an annual FX holiday
 * schedule; never add unverified recurring month-day guesses here.
 */
export const CONFIRMED_TIINGO_FX_SPECIAL_CLOSURES: readonly FxSpecialClosure[] =
  [];

export type FxMarketState =
  | { state: 'open'; openedAt: Date; previousCloseAt: Date }
  | { state: 'closed'; closedAt: Date; reopensAt: Date };

type Closure = { start: number; end: number };

export function resolveFxMarketState(
  at: Date,
  specialClosures: readonly FxSpecialClosure[] = CONFIRMED_TIINGO_FX_SPECIAL_CLOSURES,
): FxMarketState {
  const now = at.getTime();
  const closures = closuresAround(at, specialClosures);
  const current = closures.find(({ start, end }) => start <= now && now < end);
  if (current)
    return {
      state: 'closed',
      closedAt: new Date(current.start),
      reopensAt: new Date(current.end),
    };
  const previous = closures.filter(({ end }) => end <= now).at(-1)!;
  return {
    state: 'open',
    openedAt: new Date(previous.end),
    previousCloseAt: new Date(previous.start),
  };
}

/**
 * Milliseconds the market was scheduled open between two instants. Only the
 * closures near `to` are subtracted, which is exact for the recent quotes this
 * is used on and an overestimate (older = staler) for ancient ones.
 */
export function fxMarketOpenMsBetween(
  from: Date,
  to: Date,
  specialClosures: readonly FxSpecialClosure[] = CONFIRMED_TIINGO_FX_SPECIAL_CLOSURES,
): number {
  const start = from.getTime();
  const end = to.getTime();
  if (end <= start) return 0;
  const closed = closuresAround(to, specialClosures).reduce(
    (total, closure) =>
      total +
      Math.max(0, Math.min(end, closure.end) - Math.max(start, closure.start)),
    0,
  );
  return end - start - closed;
}

/** Merged official weekly and confirmed special closures around `at`. */
function closuresAround(
  at: Date,
  specialClosures: readonly FxSpecialClosure[],
): Closure[] {
  const local = getZonedParts(at, TIME_ZONE);
  const localNoon = Date.UTC(local.year, local.month - 1, local.day, 12);
  const raw: Closure[] = [];
  for (let offset = -SEARCH_DAYS; offset <= SEARCH_DAYS; offset += 1) {
    const day = new Date(localNoon + offset * DAY_MS);
    if (day.getUTCDay() === 5) raw.push(closure(day, '170000', 2));
  }
  for (const item of specialClosures) {
    const start = Date.parse(item.start);
    const end = Date.parse(item.end);
    if (Number.isFinite(start) && Number.isFinite(end) && start < end)
      raw.push({ start, end });
  }
  raw.sort((a, b) => a.start - b.start);
  const merged: Closure[] = [];
  for (const item of raw) {
    const last = merged.at(-1);
    if (last && item.start <= last.end) last.end = Math.max(last.end, item.end);
    else merged.push({ ...item });
  }
  return merged;
}

/** From `closeTime` on `day` until 20:00 New York `days` later. */
function closure(day: Date, closeTime: string, days: number): Closure {
  const reopenDay = new Date(day.getTime() + days * DAY_MS);
  return {
    start: zonedDateTimeToUtc(
      compactDate(day),
      closeTime,
      TIME_ZONE,
    )!.getTime(),
    end: zonedDateTimeToUtc(
      compactDate(reopenDay),
      '200000',
      TIME_ZONE,
    )!.getTime(),
  };
}

function compactDate(day: Date): string {
  return day.toISOString().slice(0, 10).replace(/-/gu, '');
}
