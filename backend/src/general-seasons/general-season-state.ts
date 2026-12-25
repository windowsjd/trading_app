import type { Prisma } from '../generated/prisma/client';
import {
  APPROVED_SEASON_STATUSES,
  generalSeasonPhase,
  type GeneralSeasonPhase,
} from './general-season.policy';

/** Reads shared by the season services, the reset and the ad-reward gate. */

export const SEASON_SELECT = {
  id: true,
  name: true,
  status: true,
  startAt: true,
  endAt: true,
  choiceOpensAt: true,
  settledAt: true,
  rankingCapturedAt: true,
  rankedCount: true,
} satisfies Prisma.GeneralSeasonSelect;

export type SeasonRow = Prisma.GeneralSeasonGetPayload<{
  select: typeof SEASON_SELECT;
}>;

type SeasonClient = Pick<Prisma.TransactionClient, 'generalSeason'>;

export type SeasonTimeline = {
  /** The season running now. */
  active: SeasonRow | null;
  /** Ended, not settled yet, oldest first. */
  ended: SeasonRow[];
  /** The next approved season. */
  upcoming: SeasonRow | null;
};

/** Every approved, unsettled season, judged by the clock. A handful of rows. */
export async function readSeasonTimeline(
  client: SeasonClient,
  now: Date,
): Promise<SeasonTimeline> {
  const rows = await client.generalSeason.findMany({
    where: { status: { in: ['scheduled', 'active', 'ended'] } },
    orderBy: { startAt: 'asc' },
    select: SEASON_SELECT,
  });
  const of = (phase: GeneralSeasonPhase) =>
    rows.filter((row) => generalSeasonPhase(row, now) === phase);
  return {
    active: of('active')[0] ?? null,
    ended: of('ended'),
    upcoming: of('scheduled')[0] ?? null,
  };
}

/**
 * External funding of general accounts (the ad top-up) and the ad-based reset
 * ended for good when the first approved season started — between seasons too.
 * `leadMs` closes new ad sessions early enough that none outlives the start.
 */
export async function isGeneralAdFundingClosed(
  client: SeasonClient,
  now: Date,
  leadMs = 0,
): Promise<boolean> {
  const started = await client.generalSeason.findFirst({
    where: {
      status: { in: [...APPROVED_SEASON_STATUSES] },
      startAt: { lte: new Date(now.getTime() + leadMs) },
    },
    select: { id: true },
  });
  return started !== null;
}

/**
 * Whether a season boundary of this account is still unsettled: a started
 * season without its entry, or an ended one without its closing total. Its
 * state as of the boundary is rebuilt from rows a reset would clear, so a
 * reset waits for it.
 */
export async function findPendingBoundary(
  client: Pick<
    Prisma.TransactionClient,
    'generalSeason' | 'generalSeasonEntry'
  >,
  account: { id: string; openedAt: Date },
  now: Date,
): Promise<Date | null> {
  const seasons = await client.generalSeason.findMany({
    where: {
      status: { in: ['scheduled', 'active', 'ended'] },
      startAt: { lte: now },
    },
    orderBy: { startAt: 'asc' },
    select: {
      startAt: true,
      endAt: true,
      entries: {
        where: { tradingAccountId: account.id },
        select: { closingTotalKrw: true, excludedAt: true },
      },
    },
  });
  for (const season of seasons) {
    const entry = season.entries[0];
    if (!entry && account.openedAt < season.startAt) return season.startAt;
    if (
      now >= season.endAt &&
      (entry
        ? entry.closingTotalKrw === null && entry.excludedAt === null
        : account.openedAt < season.endAt)
    )
      return season.endAt;
  }
  return null;
}
