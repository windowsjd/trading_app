import {
  Prisma,
  type GeneralSeasonPriceKind,
} from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { FINAL_RANKING_RULE } from '../ranking/investment-qualification';
import { USD_KRW_REF, type MissingPrice } from './boundary-price.service';
import { needsUsdKrw, readHoldingsAsOf } from './boundary-valuation';
import {
  APPROVED_SEASON_STATUSES,
  assertSeasonSchedule,
  BOUNDARY_GRACE_MS,
  generalSeasonPhase,
  GeneralSeasonScheduleError,
  MIN_APPROVAL_LEAD_MS,
} from './general-season.policy';
import { findPendingClosing } from './general-season-state';

/**
 * Operator operations on general seasons (scripts/general-season.ts). The app
 * never calls these: a season exists, and starts, only because an operator
 * ran `prepare` and `approve`. Each validates first and writes only with
 * `apply`, so the default CLI run is a read-only plan.
 */

type Tx = Prisma.TransactionClient;

/** The rule every new season is created with (stored on its own row). */
export const CURRENT_RULE_COLUMNS = {
  finalRankingMinInstruments: FINAL_RANKING_RULE.minInstrumentCount,
  finalRankingMinInvestmentRatio: FINAL_RANKING_RULE.minInvestmentRatio,
} as const;

function refuse(message: string): never {
  // @diagnosticSurface internal: operator CLI refusal; never an HTTP response.
  throw new GeneralSeasonScheduleError(message);
}

export type SeasonScheduleInput = {
  name: string;
  startAt: Date;
  endAt: Date;
};

async function lockSeason(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT "id" FROM "general_seasons" WHERE "id" = ${id} FOR UPDATE`;
  return (
    (await tx.generalSeason.findUnique({ where: { id } })) ??
    refuse(`시즌 ${id}을(를) 찾을 수 없습니다.`)
  );
}

/** Approved seasons never overlap (also a DB exclusion constraint). */
async function assertNoOverlap(
  tx: Tx,
  id: string,
  schedule: Pick<SeasonScheduleInput, 'startAt' | 'endAt'>,
) {
  const other = await tx.generalSeason.findFirst({
    where: {
      id: { not: id },
      status: { in: [...APPROVED_SEASON_STATUSES] },
      startAt: { lt: schedule.endAt },
      endAt: { gt: schedule.startAt },
    },
    select: { id: true },
  });
  if (other) refuse(`승인된 시즌 ${other.id}과(와) 기간이 겹칩니다.`);
}

export async function prepareGeneralSeason(
  tx: Tx,
  input: SeasonScheduleInput & { id: string },
  now: Date,
  apply: boolean,
) {
  if (!/^[a-z0-9][a-z0-9_-]{2,59}$/u.test(input.id))
    refuse('시즌 id는 소문자·숫자·_·- 3~60자여야 합니다.');
  assertSeasonSchedule(input);
  if (input.startAt <= now) refuse('시작 시각이 이미 지났습니다.');
  if (await tx.generalSeason.findUnique({ where: { id: input.id } }))
    refuse(`시즌 ${input.id}이(가) 이미 있습니다.`);
  await assertNoOverlap(tx, input.id, input);
  const data = {
    id: input.id,
    name: input.name.trim(),
    status: 'draft' as const,
    startAt: input.startAt,
    endAt: input.endAt,
    ...CURRENT_RULE_COLUMNS,
  };
  if (apply) await tx.generalSeason.create({ data });
  return { season: data };
}

export async function approveGeneralSeason(
  tx: Tx,
  id: string,
  now: Date,
  apply: boolean,
) {
  const season = await lockSeason(tx, id);
  if (season.status !== 'draft')
    refuse(`draft 시즌만 승인할 수 있습니다. 현재 상태: ${season.status}`);
  assertSeasonSchedule(season);
  if (season.startAt.getTime() - now.getTime() < MIN_APPROVAL_LEAD_MS)
    refuse('시작까지 10분 이상 남아야 승인할 수 있습니다.');
  if (season.finalRankingMinInstruments === null)
    refuse(
      '최종 순위 자격 기준이 없는 시즌입니다. set-rule로 기준을 넣은 뒤 승인하세요.',
    );
  await assertNoOverlap(tx, id, season);
  if (apply)
    await tx.generalSeason.update({
      where: { id },
      data: { status: 'scheduled', approvedAt: now },
    });
  return { season: { ...season, status: 'scheduled', approvedAt: now } };
}

/** Both apply only while the start is still ahead: a started season is never
 * moved or withdrawn, it ends and settles. */
function assertNotStarted(
  season: { status: string; startAt: Date },
  now: Date,
): void {
  if (season.status !== 'draft' && season.status !== 'scheduled')
    refuse(`시작 전 시즌이 아닙니다. 현재 상태: ${season.status}`);
  if (
    season.status === 'scheduled' &&
    season.startAt.getTime() - now.getTime() < BOUNDARY_GRACE_MS
  )
    refuse('시작했거나 시작까지 1분도 남지 않은 시즌입니다.');
}

export async function rescheduleGeneralSeason(
  tx: Tx,
  id: string,
  changes: Partial<SeasonScheduleInput>,
  now: Date,
  apply: boolean,
) {
  const season = await lockSeason(tx, id);
  assertNotStarted(season, now);
  const next = {
    name: (changes.name ?? season.name).trim(),
    startAt: changes.startAt ?? season.startAt,
    endAt: changes.endAt ?? season.endAt,
  };
  assertSeasonSchedule(next);
  if (
    next.startAt.getTime() - now.getTime() <
    (season.status === 'scheduled' ? MIN_APPROVAL_LEAD_MS : 0)
  )
    refuse('새 시작 시각이 너무 가깝습니다. 10분 이상 남아야 합니다.');
  await assertNoOverlap(tx, id, next);
  if (apply)
    await tx.generalSeason.update({
      where: { id },
      // A season prepared before 2026-12-25 (5) may still carry its retired
      // choice instant, which a DB check compares with the start.
      data: { ...next, choiceOpensAt: null },
    });
  return { before: season, season: { ...season, ...next } };
}

export async function cancelGeneralSeason(
  tx: Tx,
  id: string,
  now: Date,
  apply: boolean,
) {
  const season = await lockSeason(tx, id);
  assertNotStarted(season, now);
  if (apply)
    await tx.generalSeason.update({
      where: { id },
      data: { status: 'canceled', canceledAt: now },
    });
  return { season: { ...season, status: 'canceled', canceledAt: now } };
}

/**
 * Puts the current final-ranking rule on a season prepared before the rule
 * existed (2026-12-30), scheduled ones included. Only before the start: a
 * running or finished season keeps being judged by what it started with (a DB
 * trigger refuses it too).
 */
export async function setGeneralSeasonRule(
  tx: Tx,
  id: string,
  now: Date,
  apply: boolean,
) {
  const season = await lockSeason(tx, id);
  assertNotStarted(season, now);
  if (apply)
    await tx.generalSeason.update({
      where: { id },
      data: CURRENT_RULE_COLUMNS,
    });
  return { before: season, season: { ...season, ...CURRENT_RULE_COLUMNS } };
}

/** A price nobody recorded at a season's end, entered by hand with its source. */
export async function pinBoundaryPrice(
  tx: Tx,
  input: {
    boundaryAt: Date;
    kind: string;
    refId: string;
    price: string;
    source: string;
    effectiveAt: Date;
  },
  now: Date,
  apply: boolean,
) {
  const season = await tx.generalSeason.findFirst({
    where: {
      status: { in: [...APPROVED_SEASON_STATUSES] },
      endAt: input.boundaryAt,
    },
    select: { id: true },
  });
  if (!season) refuse('승인된 시즌의 종료 시각이 아닙니다.');
  if (now.getTime() < input.boundaryAt.getTime() + BOUNDARY_GRACE_MS)
    refuse('경계 시각이 지난 뒤에 고정할 수 있습니다.');
  if (!/^\d{1,16}(\.\d{1,8})?$/u.test(input.price) || Number(input.price) <= 0)
    refuse('가격은 0보다 큰 소수(8자리 이내)여야 합니다.');
  if (!input.source.trim()) refuse('가격 출처를 적어야 합니다.');
  if (!(input.effectiveAt <= input.boundaryAt))
    refuse('가격 시각은 경계 시각보다 늦을 수 없습니다.');
  const kind = input.kind as GeneralSeasonPriceKind;
  const known =
    kind === 'usd_krw'
      ? input.refId === USD_KRW_REF
      : kind === 'asset'
        ? await tx.asset.findUnique({ where: { id: input.refId } })
        : kind === 'futures_mark'
          ? await tx.futuresInstrument.findUnique({
              where: { id: input.refId },
            })
          : null;
  if (!known) refuse(`${input.kind}/${input.refId}을(를) 찾을 수 없습니다.`);
  const key = { boundaryAt: input.boundaryAt, kind, refId: input.refId };
  if (
    await tx.generalSeasonBoundaryPrice.findUnique({
      where: { boundaryAt_kind_refId: key },
    })
  )
    refuse('이미 고정된 가격입니다. 고정된 가격은 바꿀 수 없습니다.');
  const data = {
    ...key,
    price: input.price,
    policy: 'operator',
    sourceName: input.source.trim(),
    effectiveAt: input.effectiveAt,
    capturedAt: now,
  };
  if (apply) await tx.generalSeasonBoundaryPrice.create({ data });
  return { price: data };
}

/** Lets a season settle without one participant that cannot be valued. */
export async function excludeSeasonEntry(
  tx: Tx,
  input: { seasonId: string; tradingAccountId: string; reason: string },
  now: Date,
  apply: boolean,
) {
  if (!input.reason.trim()) refuse('제외 사유를 적어야 합니다.');
  // The account first, as every season write to an account does.
  await tx.$queryRaw`SELECT "id" FROM "trading_accounts" WHERE "id" = ${input.tradingAccountId} FOR UPDATE`;
  const account = await tx.tradingAccount.findUnique({
    where: { id: input.tradingAccountId },
    select: { id: true, mode: true },
  });
  if (account?.mode !== 'general') refuse('일반계정을 찾을 수 없습니다.');
  const season =
    (await tx.generalSeason.findUnique({ where: { id: input.seasonId } })) ??
    refuse(`시즌 ${input.seasonId}을(를) 찾을 수 없습니다.`);
  if (generalSeasonPhase(season, now) !== 'ended')
    refuse('종료되고 정산 전인 시즌에서만 제외할 수 있습니다.');
  const key = {
    generalSeasonId: season.id,
    tradingAccountId: account.id,
  };
  const entry = await tx.generalSeasonEntry.findUnique({
    where: { generalSeasonId_tradingAccountId: key },
  });
  if (!entry || entry.closingTotalKrw !== null || entry.excludedAt !== null)
    refuse('이 계정은 처리를 기다리고 있지 않습니다. 제외할 필요가 없습니다.');
  const excluded = {
    excludedAt: now,
    excludedReason: input.reason.trim(),
    currentRank: null,
  };
  if (apply)
    await tx.generalSeasonEntry.update({
      where: { generalSeasonId_tradingAccountId: key },
      data: excluded,
    });
  return { entry: { ...key, ...excluded } };
}

const STATUS_WAITING_SAMPLE = 20;

/** What the seasons are doing and what holds them up. Reads only. */
export async function readGeneralSeasonStatus(
  prisma: PrismaService,
  now: Date,
) {
  const seasons = await prisma.generalSeason.findMany({
    orderBy: { startAt: 'desc' },
    take: 10,
    include: { _count: { select: { entries: true } } },
  });
  const open = seasons.filter((season) =>
    ['active', 'ended'].includes(generalSeasonPhase(season, now)),
  );
  const waiting: Array<{
    tradingAccountId: string;
    boundaryAt: string;
    missingPrices: MissingPrice[];
  }> = [];
  let waitingAccounts = 0;
  if (open.length > 0) {
    const accounts = await prisma.tradingAccount.findMany({
      where: { mode: 'general', status: { not: 'closed' } },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    for (const account of accounts) {
      const at = await findPendingClosing(prisma, account, now);
      if (!at) continue;
      waitingAccounts += 1;
      if (waiting.length >= STATUS_WAITING_SAMPLE) continue;
      waiting.push({
        tradingAccountId: account.id,
        boundaryAt: at.toISOString(),
        missingPrices: await unpinnedPrices(prisma, account.id, at),
      });
    }
  }
  return {
    now: now.toISOString(),
    seasons: seasons.map((season) => ({
      id: season.id,
      name: season.name,
      status: season.status,
      phase: generalSeasonPhase(season, now),
      startAt: season.startAt.toISOString(),
      endAt: season.endAt.toISOString(),
      entries: season._count.entries,
      ranked: season.rankedCount,
      // Null: created before the rule existed, everyone is ranked.
      finalRankingRule:
        season.finalRankingMinInstruments !== null &&
        season.finalRankingMinInvestmentRatio !== null
          ? {
              minInstruments: season.finalRankingMinInstruments,
              minInvestmentRatio:
                season.finalRankingMinInvestmentRatio.toFixed(4),
            }
          : null,
      rankingCapturedAt: season.rankingCapturedAt?.toISOString() ?? null,
    })),
    nextApprovedSeason:
      seasons
        .filter((season) => generalSeasonPhase(season, now) === 'scheduled')
        .at(-1)?.id ?? null,
    waitingAccounts,
    waiting,
  };
}

/** Prices the worker pins what it finds, so an unpinned one was not found. */
async function unpinnedPrices(
  prisma: PrismaService,
  tradingAccountId: string,
  at: Date,
): Promise<MissingPrice[]> {
  const holdings = await readHoldingsAsOf(prisma, tradingAccountId, at);
  const wanted: MissingPrice[] = [
    ...holdings.positions.map(({ asset }) => ({
      kind: 'asset' as const,
      refId: asset.id,
    })),
    ...holdings.futures.map(({ instrumentId }) => ({
      kind: 'futures_mark' as const,
      refId: instrumentId,
    })),
    ...(needsUsdKrw(holdings)
      ? [{ kind: 'usd_krw' as const, refId: USD_KRW_REF }]
      : []),
  ];
  const pinned = await prisma.generalSeasonBoundaryPrice.findMany({
    where: { boundaryAt: at },
    select: { kind: true, refId: true },
  });
  return wanted.filter(
    (price) =>
      !pinned.some(
        (row) => row.kind === price.kind && row.refId === price.refId,
      ),
  );
}
