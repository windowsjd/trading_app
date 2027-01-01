import { Prisma, type TradingAccountMode } from '../generated/prisma/client';
import {
  comparableRate,
  dateText,
  DELETED_LEAGUE_MEMBER_NAME,
  formatGap,
  kstDateColumn,
  kstMidnight,
  LEAGUE_SMALL_SIZE,
  roundDaysLeft,
} from './league.policy';

/**
 * What members may see of each other: nickname, picture, account kind, rank
 * and return. Never an amount, a holding, an order, an e-mail or a user id
 * (docs/friend-league-contract.md §13).
 */
export type StandingView = {
  entryId: string;
  nickname: string;
  profileImageUrl: string | null;
  isMe: boolean;
  accountMode: TradingAccountMode;
  /** null: no trade in this round yet. */
  rank: number | null;
  /** Percent, two places. */
  returnRate: string | null;
  /** Rank in the latest daily record. */
  previousRank: number | null;
  /** Left during the round: the return stays as it was then. */
  left: boolean;
};

export type StandingSource = {
  id: string;
  userId: string | null;
  accountMode: TradingAccountMode;
  startedAt: Date;
  leftAt: Date | null;
  currentRank: number | null;
  previousDayRank: number | null;
  returnRate: Prisma.Decimal | null;
  finalRank: number | null;
  finalReturnRate: Prisma.Decimal | null;
  finalizedAt: Date | null;
  user: { nickname: string; profileImageUrl: string | null } | null;
};

export const STANDING_SELECT = {
  id: true,
  userId: true,
  accountMode: true,
  startedAt: true,
  leftAt: true,
  currentRank: true,
  previousDayRank: true,
  returnRate: true,
  finalRank: true,
  finalReturnRate: true,
  finalizedAt: true,
  user: { select: { nickname: true, profileImageUrl: true } },
} satisfies Prisma.FriendLeagueEntrySelect;

export type LeagueHeadline =
  | { kind: 'not_traded' }
  | {
      kind: 'leading';
      tied: boolean;
      /** The best member below, when there is one. */
      next: { rank: number; nickname: string; gap: string } | null;
    }
  | {
      kind: 'chasing';
      target: 'leader' | 'above';
      rank: number;
      nickname: string;
      gap: string;
    };

export type LeagueGraph = {
  startAt: string;
  endAt: string;
  /** The last point of a running round; the end of a finished one. */
  untilAt: string;
  series: Array<{
    entryId: string;
    points: Array<{ at: string; returnRate: string }>;
  }>;
};

export function rateText(rate: Prisma.Decimal): string {
  const text = comparableRate(rate).toFixed(2);
  return text === '-0.00' ? '0.00' : text;
}

/** Ranked members first, best first, then everyone without a trade in the
 * order they joined. Someone who left without a trade is not listed. */
export function buildStandings(
  entries: readonly StandingSource[],
  viewerUserId: string,
): StandingView[] {
  return entries
    .map((entry) => {
      const final = entry.finalizedAt !== null;
      const rank = final ? entry.finalRank : entry.currentRank;
      const rate = final ? entry.finalReturnRate : entry.returnRate;
      return { entry, rank, rate: rank === null ? null : rate };
    })
    .filter((row) => row.rank !== null || !row.entry.leftAt)
    .sort(
      (a, b) =>
        (a.rank ?? Infinity) - (b.rank ?? Infinity) ||
        (a.rank === null
          ? a.entry.startedAt.getTime() - b.entry.startedAt.getTime()
          : 0) ||
        (a.entry.id < b.entry.id ? -1 : 1),
    )
    .map(({ entry, rank, rate }) => ({
      entryId: entry.id,
      nickname: entry.user?.nickname ?? DELETED_LEAGUE_MEMBER_NAME,
      profileImageUrl: entry.user?.profileImageUrl ?? null,
      isMe: entry.userId === viewerUserId,
      accountMode: entry.accountMode,
      rank,
      returnRate: rate ? rateText(rate) : null,
      previousRank: entry.previousDayRank,
      left: entry.leftAt !== null,
    }));
}

/** 11 members or more use the compact list and draw only the lines around the
 * viewer (screen 02). */
export function isLargeLeague(standings: readonly StandingView[]): boolean {
  return standings.length > LEAGUE_SMALL_SIZE;
}

const gapBetween = (a: StandingView, b: StandingView) =>
  formatGap(new Prisma.Decimal(a.returnRate!).sub(b.returnRate!));

/**
 * Whom the headline compares me with: the best member below when I lead, the
 * leader otherwise — or, below third place in a large league, the nearest
 * member with a better return (never one tied with me).
 */
export function headlineRival(
  standings: readonly StandingView[],
): StandingView | null {
  const rank = standings.find((row) => row.isMe)?.rank ?? null;
  if (rank === null) return null;
  const ranked = standings.filter((row) => row.rank !== null);
  if (rank === 1) return ranked.find((row) => row.rank! > 1) ?? null;
  return isLargeLeague(standings) && rank > 3
    ? [...ranked].reverse().find((row) => row.rank! < rank)!
    : ranked[0];
}

/** The one sentence on top of the league and on the home card. */
export function buildHeadline(
  standings: readonly StandingView[],
): LeagueHeadline | null {
  const mine = standings.find((row) => row.isMe);
  if (!mine) return null;
  if (mine.rank === null) return { kind: 'not_traded' };
  const rival = headlineRival(standings);
  if (mine.rank === 1) {
    return {
      kind: 'leading',
      tied: standings.some((row) => row.rank === 1 && !row.isMe),
      next: rival && {
        rank: rival.rank!,
        nickname: rival.nickname,
        gap: gapBetween(mine, rival),
      },
    };
  }
  return {
    kind: 'chasing',
    target: rival!.rank === 1 ? 'leader' : 'above',
    rank: mine.rank,
    nickname: rival!.nickname,
    gap: gapBetween(rival!, mine),
  };
}

/** Whose lines the graph draws. */
export function graphEntryIds(standings: readonly StandingView[]): string[] {
  const ranked = standings.filter((row) => row.rank !== null);
  if (!isLargeLeague(standings)) return ranked.map((row) => row.entryId);
  const me = ranked.findIndex((row) => row.isMe);
  const shown =
    me === -1
      ? ranked.slice(0, 3)
      : [ranked[0], ranked[me - 1], ranked[me], ranked[me + 1]];
  return [...new Set(shown.filter(Boolean).map((row) => row.entryId))];
}

/**
 * One line per member: 0% at their own start, the standing of every KST day at
 * its midnight, and the newest value.
 */
export function buildGraph(input: {
  round: {
    startAt: Date;
    endAt: Date;
    status: string;
    rankingCapturedAt: Date | null;
  };
  entries: ReadonlyArray<{
    id: string;
    startedAt: Date;
    returnRate: Prisma.Decimal | null;
  }>;
  records: ReadonlyArray<{
    entryId: string;
    recordDate: Date;
    returnRate: Prisma.Decimal;
  }>;
}): LeagueGraph {
  const { round } = input;
  const finished = round.status === 'finalized';
  const until = finished
    ? round.endAt
    : (round.rankingCapturedAt ?? round.startAt);
  return {
    startAt: round.startAt.toISOString(),
    endAt: round.endAt.toISOString(),
    untilAt: until.toISOString(),
    series: input.entries.map((entry) => {
      const points = [
        { at: entry.startedAt, rate: new Prisma.Decimal(0) },
        ...input.records
          .filter((record) => record.entryId === entry.id)
          .sort((a, b) => a.recordDate.getTime() - b.recordDate.getTime())
          .map((record) => ({
            // The midnight that ended the recorded KST day.
            at: kstMidnight(record.recordDate, 1),
            rate: record.returnRate,
          })),
      ].filter((point) => point.at <= until);
      if (
        !finished &&
        entry.returnRate &&
        points[points.length - 1]?.at < until
      )
        points.push({ at: until, rate: entry.returnRate });
      return {
        entryId: entry.id,
        points: points.map((point) => ({
          at: point.at.toISOString(),
          returnRate: rateText(point.rate),
        })),
      };
    }),
  };
}

export function roundView(
  round: {
    id: string;
    roundNo: number;
    status: string;
    startAt: Date;
    endAt: Date;
    rankedCount: number;
    rankingCapturedAt: Date | null;
    winnerText: string | null;
  },
  now: Date,
) {
  return {
    roundId: round.id,
    roundNo: round.roundNo,
    status: round.status,
    startDate: dateText(kstDateColumn(round.startAt)),
    /** The last day it runs on, not the midnight after it. */
    endDate: dateText(kstDateColumn(new Date(round.endAt.getTime() - 1))),
    daysLeft: roundDaysLeft(round.endAt, now),
    rankedCount: round.rankedCount,
    capturedAt: round.rankingCapturedAt?.toISOString() ?? null,
    winnerText: round.winnerText,
  };
}
