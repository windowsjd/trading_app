import { Prisma } from '../generated/prisma/client';
import {
  LEAGUE_LEADER_CONFIRMATIONS,
  LEAGUE_NAME_MAX,
  LEAGUE_ROUND_DAYS,
} from './league.limits';

export * from './league.limits';

/**
 * The rules of friend leagues in one place (docs/friend-league-contract.md).
 * Pure: no database, clock or provider. Its numbers are in league.limits.ts.
 */

export const DELETED_LEAGUE_MEMBER_NAME = '탈퇴한 회원';

const DAY_MS = 24 * 3_600_000;
const KST_OFFSET_MS = 9 * 3_600_000;

type Decimal = Prisma.Decimal;
const ONE = new Prisma.Decimal(1);

// ---------------------------------------------------------------- name

/** Control characters and bidirectional overrides would let a name rewrite the
 * lines around it (chat, the invite page, a push). */
const UNSAFE_NAME_CHARACTERS =
  /[\p{Cc}\p{Cs}\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/u;

/** Trimmed, inner whitespace collapsed; null when not 1-20 characters. */
export function normalizeLeagueName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.normalize('NFC').replace(/\s+/gu, ' ').trim();
  const length = [...name].length;
  return length >= 1 &&
    length <= LEAGUE_NAME_MAX &&
    !UNSAFE_NAME_CHARACTERS.test(name) &&
    /[\p{L}\p{N}\p{P}\p{S}]/u.test(name)
    ? name
    : null;
}

// ---------------------------------------------------------------- calendar

/** 00:00 KST of the KST day `at` falls in, moved by whole days. */
export function kstMidnight(at: Date, addDays = 0): Date {
  const day = Math.floor((at.getTime() + KST_OFFSET_MS) / DAY_MS) + addDays;
  return new Date(day * DAY_MS - KST_OFFSET_MS);
}

/** The KST calendar day of an instant as a DATE column value (UTC midnight). */
export function kstDateColumn(at: Date): Date {
  return new Date(Math.floor((at.getTime() + KST_OFFSET_MS) / DAY_MS) * DAY_MS);
}

/** `YYYY-MM-DD` of a DATE column value. */
export function dateText(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** 14 KST days including the day it starts on: always ends at 00:00 KST. */
export function roundEndAt(startAt: Date): Date {
  return kstMidnight(startAt, LEAGUE_ROUND_DAYS);
}

/** 1 on the first KST day of the round, 14 on its last. */
export function roundDayNumber(startAt: Date, recordDate: Date): number {
  return (
    Math.round(
      (recordDate.getTime() - kstDateColumn(startAt).getTime()) / DAY_MS,
    ) + 1
  );
}

/** Whole KST days until the last day of the round: 0 on that day. */
export function roundDaysLeft(endAt: Date, now: Date): number {
  const lastDay = kstDateColumn(new Date(endAt.getTime() - 1));
  return Math.max(
    0,
    Math.round((lastDay.getTime() - kstDateColumn(now).getTime()) / DAY_MS),
  );
}

// ---------------------------------------------------------------- return

/**
 * League return in percent:
 *   (carry x (index / base) - 1) x 100
 * `index` and `base` are the account's time-weighted factors inside ONE
 * performance epoch; `carry` is what earlier epochs of this round left.
 */
export function leagueReturnRate(input: {
  carryIndex: Decimal;
  baseIndex: Decimal;
  index: Decimal;
}): Decimal {
  return input.carryIndex
    .mul(input.index)
    .div(input.baseIndex)
    .sub(ONE)
    .mul(100)
    .toDecimalPlaces(8, Prisma.Decimal.ROUND_HALF_UP);
}

/** The carry after an epoch ends at `closingIndex` (the base restarts at 1). */
export function carryOverReset(input: {
  carryIndex: Decimal;
  baseIndex: Decimal;
  closingIndex: Decimal;
}): Decimal {
  return input.carryIndex
    .mul(input.closingIndex)
    .div(input.baseIndex)
    .toDecimalPlaces(18, Prisma.Decimal.ROUND_HALF_UP);
}

/** What ranks and gaps compare: percent rounded to two places. */
export function comparableRate(returnRate: Decimal): Decimal {
  return returnRate.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

// ---------------------------------------------------------------- ranking

/** Shared ranks at equal two-place returns (1, 1, 3), best first. Ties keep a
 * stable order by `id` so a list never shuffles between two reads. */
export function rankByReturn<T extends { id: string; returnRate: Decimal }>(
  entries: readonly T[],
): Array<{ entry: T; rank: number }> {
  const sorted = entries
    .map((entry) => ({ entry, rate: comparableRate(entry.returnRate) }))
    .sort(
      (a, b) => b.rate.comparedTo(a.rate) || (a.entry.id < b.entry.id ? -1 : 1),
    );
  let rank = 0;
  return sorted.map((row, index) => {
    if (index === 0 || !row.rate.equals(sorted[index - 1].rate))
      rank = index + 1;
    return { entry: row.entry, rank };
  });
}

/**
 * Whether the chat may announce a new leader. Only ONE sole leader that held
 * `LEAGUE_LEADER_CONFIRMATIONS` refreshes in a row counts; a shared first
 * place announces nothing and keeps the last leader. The first leader of a
 * round overtook nobody, so it is remembered without a line.
 */
export function nextLeaderState(
  state: {
    announcedLeaderEntryId: string | null;
    candidateLeaderEntryId: string | null;
    candidateLeaderCount: number;
  },
  leaderEntryIds: readonly string[],
): {
  announcedLeaderEntryId: string | null;
  candidateLeaderEntryId: string | null;
  candidateLeaderCount: number;
  announce: { leaderEntryId: string; overtakenEntryId: string } | null;
} {
  const idle = {
    announcedLeaderEntryId: state.announcedLeaderEntryId,
    candidateLeaderEntryId: null,
    candidateLeaderCount: 0,
    announce: null,
  };
  if (leaderEntryIds.length !== 1) return idle;
  const [leader] = leaderEntryIds;
  if (leader === state.announcedLeaderEntryId) return idle;
  const count =
    state.candidateLeaderEntryId === leader
      ? state.candidateLeaderCount + 1
      : 1;
  if (count < LEAGUE_LEADER_CONFIRMATIONS)
    return {
      announcedLeaderEntryId: state.announcedLeaderEntryId,
      candidateLeaderEntryId: leader,
      candidateLeaderCount: count,
      announce: null,
    };
  return {
    announcedLeaderEntryId: leader,
    candidateLeaderEntryId: null,
    candidateLeaderCount: 0,
    announce: state.announcedLeaderEntryId
      ? {
          leaderEntryId: leader,
          overtakenEntryId: state.announcedLeaderEntryId,
        }
      : null,
  };
}

// ---------------------------------------------------------------- winner

export type DailyStanding = {
  entryId: string;
  /** DATE column value (UTC midnight of the KST day). */
  recordDate: Date;
  rank: number;
  rankedCount: number;
};

/** `1.3`, or two places below 0.1 so a real gap never reads as 0.0. */
export function formatGap(gap: Decimal): string {
  const absolute = gap.abs();
  return absolute.lt('0.1')
    ? absolute.toFixed(2)
    : absolute.toFixed(1, Prisma.Decimal.ROUND_HALF_UP);
}

/**
 * The one sentence of a finished round, decided once when it is finalized. The
 * first matching rule wins, in the order of the contract (§6.2). `days` are the
 * stored daily standings BEFORE the last day; the final result is `ranked`.
 */
export function winnerText(input: {
  ranked: ReadonlyArray<{ entryId: string; rank: number; returnRate: Decimal }>;
  roundStartAt: Date;
  roundEndAt: Date;
  /** When the winner's own calculation began. */
  winnerStartedAt: Date | null;
  /** Rounds in a row this winner has won, this one included. */
  winningStreak: number;
  days: readonly DailyStanding[];
}): string | null {
  const winners = input.ranked.filter((row) => row.rank === 1);
  if (winners.length === 0) return null;
  if (winners.length > 1) return '수익률까지 똑같은 공동 우승이에요';
  if (input.winningStreak >= 2)
    return `${input.winningStreak}번 연속 우승했어요`;
  const [winner] = winners;
  const rate = comparableRate(winner.returnRate);
  if (rate.lt(0)) return '모두 힘들었던 2주, 가장 잘 버텼어요';

  const firstDay = kstDateColumn(input.roundStartAt);
  const lastDay = kstDateColumn(new Date(input.roundEndAt.getTime() - 1));
  const byDay = new Map<number, DailyStanding[]>();
  for (const row of input.days) {
    const key = row.recordDate.getTime();
    if (key >= lastDay.getTime()) continue;
    byDay.set(key, [...(byDay.get(key) ?? []), row]);
  }
  const winnerRank = (rows: DailyStanding[]) =>
    rows.find((row) => row.entryId === winner.entryId)?.rank ?? null;

  const eve = byDay.get(lastDay.getTime() - DAY_MS);
  if (eve && winnerRank(eve) !== 1) return '마지막 날 역전으로 1위에 올랐어요';

  const wasLast = [...byDay].some(([key, rows]) => {
    // On the first day most members have not traded yet.
    if (key === firstDay.getTime() || rows.length < 3) return false;
    const lowest = Math.max(...rows.map((row) => row.rank));
    return lowest > 1 && winnerRank(rows) === lowest;
  });
  if (wasLast) return '꼴찌에서 1위까지 올라왔어요';

  const days = [...byDay.keys()].sort((a, b) => a - b);
  const joinedAtStart =
    input.winnerStartedAt !== null &&
    kstDateColumn(input.winnerStartedAt).getTime() === firstDay.getTime();
  if (
    joinedAtStart &&
    days[0] === firstDay.getTime() &&
    days.every((day) => winnerRank(byDay.get(day)!) === 1)
  )
    return '2주 내내 1위를 지켰어요';

  const runnerUp = input.ranked
    .filter((row) => row.rank > 1)
    .map((row) => comparableRate(row.returnRate))
    .sort((a, b) => b.comparedTo(a))[0];
  if (runnerUp) {
    const gap = rate.sub(runnerUp);
    if (gap.lte('0.5')) return `단 ${formatGap(gap)}%p 차이로 이겼어요`;
    if (gap.gte(10)) return `2위를 ${formatGap(gap)}%p 차이로 따돌렸어요`;
  }

  // The first day of the unbroken run that reaches the end.
  let since: number | null = null;
  for (const day of [...days].reverse()) {
    if (winnerRank(byDay.get(day)!) !== 1) break;
    since = day;
  }
  if (since !== null) {
    const number = roundDayNumber(input.roundStartAt, new Date(since));
    if (number >= 2) return `${number}일째부터 1위를 놓치지 않았어요`;
  }
  return '가장 높은 수익률로 우승했어요';
}
