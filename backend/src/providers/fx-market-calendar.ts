import {
  getZonedParts,
  zonedDateTimeToUtc,
} from './kis/candles/kis-candle-time';

/**
 * Tiingo FX market hours (2026-12-26). Never a stock-exchange calendar.
 *
 * - Weekly close: Tiingo documents "8pm EST Sunday through 5pm EST Friday".
 *   Read as New York wall time, so DST moves the UTC instants.
 * - Christmas and New Year: Tiingo documents no holidays. The last USD/KRW
 *   quote before Christmas 2026 was stamped 2026-12-24T21:00:00Z (16:00 New
 *   York), so both closures start at 16:00 on the eve and end with the
 *   documented evening open (20:00) of the holiday.
 *
 * Any other pause (an unlisted holiday, an outage) is deliberately NOT a
 * closure: quotes that stop while the market is scheduled open are handled by
 * the outage policy, so "no change" alone never counts as a holiday.
 */
const TIME_ZONE = 'America/New_York';
const DAY_MS = 86_400_000;
/** Longer than any weekend + holiday run, so one closure is always in range. */
const SEARCH_DAYS = 12;

export type FxMarketState =
  | { state: 'open'; openedAt: Date; previousCloseAt: Date }
  | { state: 'closed'; closedAt: Date; reopensAt: Date };

type Closure = { start: number; end: number };

export function resolveFxMarketState(at: Date): FxMarketState {
  const now = at.getTime();
  const closures = closuresAround(at);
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
export function fxMarketOpenMsBetween(from: Date, to: Date): number {
  const start = from.getTime();
  const end = to.getTime();
  if (end <= start) return 0;
  const closed = closuresAround(to).reduce(
    (total, closure) =>
      total +
      Math.max(0, Math.min(end, closure.end) - Math.max(start, closure.start)),
    0,
  );
  return end - start - closed;
}

/** Merged closures from SEARCH_DAYS before to SEARCH_DAYS after `at`. */
function closuresAround(at: Date): Closure[] {
  const local = getZonedParts(at, TIME_ZONE);
  const localNoon = Date.UTC(local.year, local.month - 1, local.day, 12);
  const raw: Closure[] = [];
  for (let offset = -SEARCH_DAYS; offset <= SEARCH_DAYS; offset += 1) {
    const day = new Date(localNoon + offset * DAY_MS);
    if (day.getUTCDay() === 5) raw.push(closure(day, '170000', 2));
    const monthDay = compactDate(day).slice(4);
    if (monthDay === '1224' || monthDay === '1231')
      raw.push(closure(day, '160000', 1));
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
