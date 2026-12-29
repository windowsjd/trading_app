// Runtime imports carry the .ts extension so `node --test` can load this module.
import { formatKstDateTime } from '../../utils/format.ts';

/**
 * A season's operating period as Home shows it under the season name
 * (2026-11-14): `YYYY.MM.DD ~ YYYY.MM.DD` in Korea time, from the server's
 * `startAt` and `endAt` of THAT season.
 *
 * `endAt` is the server's exclusive trading boundary (trading is open while
 * `now < endAt`), so the last operating day is the Korea-time day of the last
 * instant before it — a season ending at 2026-11-30 00:00 KST ran until
 * 2026-11-29, never "11.30". The app's fixed-KST formatter decides the day
 * whatever the device zone. Anything missing or unreadable shows nothing: no
 * date is ever invented.
 */
export type SeasonPeriod = {
  /** `2026.11.14 ~ 2026.11.29` */
  text: string;
  /** For screen readers: `2026년 11월 14일부터 2026년 11월 29일까지`. */
  spoken: string;
};

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:?\d{2})$/iu;

/** The KST calendar day of an instant, through the shared formatter. */
function kstDay(instant: Date): Day | null {
  const formatted = formatKstDateTime(instant);
  const match = /^(\d{4})-(\d{2})-(\d{2}) /u.exec(formatted);
  return match ? [match[1], match[2], match[3]] : null;
}

type SeasonDates = { startAt?: string | null; endAt?: string | null } | null | undefined;
type Day = [year: string, month: string, date: string];

/** The first and last operating days, in Korea time. */
function operatingDays(season: SeasonDates): { first: Day; last: Day } | null {
  const startAt = season?.startAt?.trim() ?? '';
  const endAt = season?.endAt?.trim() ?? '';
  if (!ISO_INSTANT.test(startAt) || !ISO_INSTANT.test(endAt)) return null;
  const start = Date.parse(startAt);
  const end = Date.parse(endAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  const first = kstDay(new Date(start));
  // The last instant trading was open: the boundary itself is exclusive.
  const last = kstDay(new Date(end - 1));
  return first && last ? { first, last } : null;
}

const dotted = (day: Day) => day.join('.');
const spokenDay = ([year, month, date]: Day) => `${year}년 ${Number(month)}월 ${Number(date)}일`;

export function getSeasonPeriod(season: SeasonDates): SeasonPeriod | null {
  const days = operatingDays(season);
  if (!days) return null;
  const { first, last } = days;
  return {
    text: `${dotted(first)} ~ ${dotted(last)}`,
    spoken: `${spokenDay(first)}부터 ${spokenDay(last)}까지`,
  };
}

/** The same period with a year said once: `2027.01.02 ~ 03.31` (2026-12-28, 새 시즌 참여). */
export function getShortSeasonPeriod(season: SeasonDates): SeasonPeriod | null {
  const days = operatingDays(season);
  const period = getSeasonPeriod(season);
  if (!days || !period) return null;
  const { first, last } = days;
  return first[0] === last[0] ? { ...period, text: `${dotted(first)} ~ ${last[1]}.${last[2]}` } : period;
}

/** The last operating day: `3월 31일`. */
export function getSeasonLastDay(season: SeasonDates): string | null {
  const days = operatingDays(season);
  return days ? `${Number(days.last[1])}월 ${Number(days.last[2])}일` : null;
}
