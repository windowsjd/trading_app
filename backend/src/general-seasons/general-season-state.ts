import type { Prisma } from '../generated/prisma/client';
import {
  APPROVED_SEASON_STATUSES,
  entersAutomatically,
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
 * The end of the oldest ended season whose closing total this account still
 * lacks, or null. The total is rebuilt from rows a reset would clear, so every
 * reset waits for it. A season the account never entered has nothing to close.
 */
export async function findPendingClosing(
  client: Pick<Prisma.TransactionClient, 'generalSeason'>,
  account: { id: string; openedAt: Date },
  now: Date,
): Promise<Date | null> {
  const seasons = await client.generalSeason.findMany({
    where: {
      status: { in: ['scheduled', 'active', 'ended'] },
      endAt: { lte: now },
    },
    orderBy: { endAt: 'asc' },
    select: {
      startAt: true,
      endAt: true,
      entries: {
        where: { tradingAccountId: account.id },
        select: { closingTotalKrw: true, excludedAt: true },
      },
    },
  });
  const pending = seasons.find(({ entries: [entry], ...season }) =>
    entry
      ? entry.closingTotalKrw === null && entry.excludedAt === null
      : // Its automatic entry is only late (the worker was down).
        entersAutomatically(account, season),
  );
  return pending?.endAt ?? null;
}
