import {
  CurrencyCode,
  FxRateSourceType,
  Prisma,
} from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import {
  FX_USD_KRW_TIINGO_SOURCE_PRIORITY,
  PROVIDER_SOURCE_NAMES,
} from './source-eligibility.policy';
import {
  prefersTiingoAtOrBefore,
  tiingoFxInactiveReason,
} from './usd-krw-rate.policy';

export type UsdKrwProviderSnapshotCandidate = {
  id: string;
  baseCurrency: CurrencyCode;
  quoteCurrency: CurrencyCode;
  rate: Prisma.Decimal;
  sourceType: FxRateSourceType;
  sourceName: string | null;
  effectiveAt: Date;
  capturedAt: Date;
  createdAt: Date;
  approvedByUserId: string | null;
};

type FxRateSnapshotClient = PrismaService | Prisma.TransactionClient;

export type FindUsdKrwProviderCandidatesOptions = {
  sourceNames: readonly string[];
  take?: number;
  /** Selection instant; bounds the Tiingo rows and decides whether the backup
   * sources are read at all. Defaults to the server clock. */
  at?: Date;
  effectiveAtGte?: Date;
  effectiveAtLte?: Date;
  /** Past instants: only rows the server already held then. */
  capturedAtLte?: Date;
  positiveRateOnly?: boolean;
};

/** Newest Tiingo rows read per selection; older ones can never be chosen. */
const TIINGO_CANDIDATE_LIMIT = 3;
/**
 * No live or Tiingo rate is usable this long after its effectiveAt. The bound
 * keeps a source without recent rows from walking the whole table backwards.
 */
const RECENT_SOURCE_DAYS = 14;
const UNBOUNDED_DAYS = 36_500;

const CANDIDATE_ORDER: Prisma.FxRateSnapshotOrderByWithRelationInput[] = [
  { effectiveAt: 'desc' },
  { capturedAt: 'desc' },
  { createdAt: 'desc' },
];

const CANDIDATE_SELECT = {
  id: true,
  baseCurrency: true,
  quoteCurrency: true,
  rate: true,
  sourceType: true,
  sourceName: true,
  effectiveAt: true,
  capturedAt: true,
  createdAt: true,
  approvedByUserId: true,
} satisfies Prisma.FxRateSnapshotSelect;

/**
 * Reads a bounded provider candidate set without letting one noisy source hide
 * every row from another source. The first query keeps the common one-query
 * path. A source-specific bounded query is added only when that first page has
 * no observation from an expected source.
 */
export async function findUsdKrwProviderSnapshotCandidates(
  client: FxRateSnapshotClient,
  options: FindUsdKrwProviderCandidatesOptions,
): Promise<UsdKrwProviderSnapshotCandidate[]> {
  const sourceNames = [...new Set(options.sourceNames.filter(Boolean))];
  if (sourceNames.length === 0) {
    return [];
  }

  const { fxUsdKrwTiingo } = PROVIDER_SOURCE_NAMES;
  if (sourceNames.includes(fxUsdKrwTiingo)) {
    // Tiingo alone answers while it is active: one indexed read, and its many
    // rows never push another source out of (or into) a shared page.
    const at = options.at ?? options.effectiveAtLte ?? new Date();
    const recent = new Date(at.getTime() - RECENT_SOURCE_DAYS * 86_400_000);
    const tiingo = await client.fxRateSnapshot.findMany({
      where: {
        baseCurrency: CurrencyCode.USD,
        quoteCurrency: CurrencyCode.KRW,
        sourceType: FxRateSourceType.provider_api,
        sourceName: fxUsdKrwTiingo,
        effectiveAt: { gte: recent, lte: at },
        capturedAt: { lte: at },
        rate: { gt: 0 },
      },
      orderBy: CANDIDATE_ORDER,
      take: TIINGO_CANDIDATE_LIMIT,
      select: CANDIDATE_SELECT,
    });
    if (tiingoFxInactiveReason(tiingo[0]?.effectiveAt ?? null, at) === null)
      return tiingo;
    const backups = await findUsdKrwProviderSnapshotCandidates(client, {
      ...options,
      sourceNames: sourceNames.filter((name) => name !== fxUsdKrwTiingo),
      // A settlement instant may need an older notice; a live read cannot.
      ...(options.capturedAtLte ? {} : { effectiveAtGte: recent }),
    });
    return [...tiingo, ...backups];
  }

  const take = normalizeTake(options.take);
  const baseWhere = {
    baseCurrency: CurrencyCode.USD,
    quoteCurrency: CurrencyCode.KRW,
    sourceType: FxRateSourceType.provider_api,
    sourceName: { in: sourceNames },
    ...(options.effectiveAtLte || options.effectiveAtGte
      ? {
          effectiveAt: {
            ...(options.effectiveAtGte ? { gte: options.effectiveAtGte } : {}),
            ...(options.effectiveAtLte ? { lte: options.effectiveAtLte } : {}),
          },
        }
      : {}),
    ...(options.capturedAtLte
      ? { capturedAt: { lte: options.capturedAtLte } }
      : {}),
    ...(options.positiveRateOnly ? { rate: { gt: 0 } } : {}),
  } satisfies Prisma.FxRateSnapshotWhereInput;
  const query = (where: Prisma.FxRateSnapshotWhereInput) =>
    client.fxRateSnapshot.findMany({
      where,
      orderBy: CANDIDATE_ORDER,
      take,
      select: CANDIDATE_SELECT,
    });

  const firstPage = await query(baseWhere);
  const presentSources = new Set(
    firstPage.map((candidate) => candidate.sourceName).filter(Boolean),
  );
  const missingSources = sourceNames.filter(
    (sourceName) => !presentSources.has(sourceName),
  );

  if (missingSources.length === 0) {
    return firstPage;
  }

  const supplements = await Promise.all(
    missingSources.map((sourceName) =>
      query({
        ...baseWhere,
        sourceName,
      }),
    ),
  );

  return [...firstPage, ...supplements.flat()];
}

export type UsdKrwRateAtInstant = {
  snapshotId: string;
  rate: Prisma.Decimal;
};

/**
 * USD/KRW evidence in effect at each instant (UTC ISO strings), by the season
 * settlement rule (docs/usd-krw-rate-system.md): the newest Tiingo row while
 * Tiingo was active at that instant; otherwise the original rule — provider
 * sources in priority order, the latest positive row effective at or before the
 * instant — or the last Tiingo row when that is newer than an outdated backup;
 * otherwise the latest approved positive admin_manual row. A row also has to be
 * CAPTURED at or before the instant, so only evidence the system held at that
 * moment counts — a later or backdated insert never reprices the past, and an
 * instant before the first Tiingo row resolves exactly as it always has.
 *
 * One indexed lookup per instant and source (LATERAL), instead of loading the
 * season's whole FX history. Instants without evidence are absent from the map.
 */
export async function findUsdKrwRatesAtOrBefore(
  client: Pick<Prisma.TransactionClient, '$queryRaw'>,
  instants: readonly string[],
): Promise<Map<string, UsdKrwRateAtInstant>> {
  type Row = { at: string; id: string; rate: unknown; effective_at: Date };
  const rates = new Map<string, UsdKrwRateAtInstant>();
  let pending = [...new Set(instants)];
  const record = (rows: readonly Row[]) => {
    for (const row of rows) {
      rates.set(row.at, {
        snapshotId: row.id,
        rate: new Prisma.Decimal(String(row.rate)),
      });
    }
    pending = pending.filter((at) => !rates.has(at));
  };
  const latestFrom = (sourceName: string, maxAgeDays: number) =>
    client.$queryRaw<Row[]>`
        SELECT u."at" AS "at", f."id" AS "id", f."rate" AS "rate",
          f."effective_at" AS "effective_at"
        FROM unnest(${pending}::text[]) AS u("at")
        CROSS JOIN LATERAL (
          SELECT s."id", s."rate", s."effective_at"
          FROM "fx_rate_snapshots" s
          WHERE s."base_currency" = 'USD'
            AND s."quote_currency" = 'KRW'
            AND s."source_type" = 'provider_api'
            AND s."source_name" = ${sourceName}
            AND s."rate" > 0
            AND s."effective_at" >= (u."at"::timestamptz AT TIME ZONE 'UTC')
              - make_interval(days => ${maxAgeDays}::int)
            AND s."effective_at" <= (u."at"::timestamptz AT TIME ZONE 'UTC')
            AND s."captured_at" <= (u."at"::timestamptz AT TIME ZONE 'UTC')
          ORDER BY s."effective_at" DESC, s."captured_at" DESC, s."created_at" DESC
          LIMIT 1
        ) f
      `;

  /** Newest Tiingo row of the instants at which Tiingo was not active. */
  const inactiveTiingo = new Map<string, Row>();
  for (const sourceName of FX_USD_KRW_TIINGO_SOURCE_PRIORITY) {
    if (pending.length === 0) break;
    const isTiingo = sourceName === PROVIDER_SOURCE_NAMES.fxUsdKrwTiingo;
    const rows = await latestFrom(
      sourceName,
      isTiingo ? RECENT_SOURCE_DAYS : UNBOUNDED_DAYS,
    );
    if (isTiingo) {
      const inactive = rows.filter(
        (row) =>
          tiingoFxInactiveReason(row.effective_at, new Date(row.at)) !== null,
      );
      for (const row of inactive) inactiveTiingo.set(row.at, row);
      record(rows.filter((row) => !inactiveTiingo.has(row.at)));
      continue;
    }
    record(
      rows.map((row) => {
        const tiingo = inactiveTiingo.get(row.at);
        return tiingo &&
          prefersTiingoAtOrBefore(
            tiingo.effective_at,
            { sourceName, effectiveAt: row.effective_at },
            new Date(row.at),
          )
          ? tiingo
          : row;
      }),
    );
  }
  record(pending.flatMap((at) => inactiveTiingo.get(at) ?? []));

  if (pending.length > 0) {
    record(
      await client.$queryRaw<Row[]>`
        SELECT u."at" AS "at", f."id" AS "id", f."rate" AS "rate",
          f."effective_at" AS "effective_at"
        FROM unnest(${pending}::text[]) AS u("at")
        CROSS JOIN LATERAL (
          SELECT s."id", s."rate", s."effective_at"
          FROM "fx_rate_snapshots" s
          WHERE s."base_currency" = 'USD'
            AND s."quote_currency" = 'KRW'
            AND s."source_type" = 'admin_manual'
            AND s."approved_by_user_id" IS NOT NULL
            AND s."rate" > 0
            AND s."effective_at" <= (u."at"::timestamptz AT TIME ZONE 'UTC')
            AND s."captured_at" <= (u."at"::timestamptz AT TIME ZONE 'UTC')
          ORDER BY s."effective_at" DESC, s."captured_at" DESC, s."created_at" DESC
          LIMIT 1
        ) f
      `,
    );
  }

  return rates;
}

function normalizeTake(value: number | undefined): number {
  if (!Number.isInteger(value) || !value || value < 1) {
    return 10;
  }
  return Math.min(value, 100);
}
