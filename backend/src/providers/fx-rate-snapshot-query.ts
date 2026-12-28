import {
  CurrencyCode,
  FxRateSourceType,
  Prisma,
} from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { resolveFxMarketState } from './fx-market-calendar';
import {
  PROVIDER_SOURCE_NAMES,
  isPositiveDecimal,
} from './source-eligibility.policy';
import {
  findRepresentativeTiingoCandidate,
  hasTiingoFxRow,
  selectUsdKrwAtOrBefore,
  tiingoFxInactiveReason,
} from './usd-krw-rate.policy';
import { isUsdKrwModeHistoryUnverifiedAt } from './usd-krw-collection-status';
import type { UsdKrwTiingoModeLookup } from './usd-krw-mode-history.service';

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
    const market = resolveFxMarketState(at);
    const tiingoMaxEffectiveAt =
      market.state === 'closed' ? market.closedAt : at;
    const tiingo = await client.fxRateSnapshot.findMany({
      where: {
        baseCurrency: CurrencyCode.USD,
        quoteCurrency: CurrencyCode.KRW,
        sourceType: FxRateSourceType.provider_api,
        sourceName: fxUsdKrwTiingo,
        effectiveAt: { gte: recent, lte: tiingoMaxEffectiveAt },
        ...(market.state === 'open'
          ? {
              NOT: {
                effectiveAt: {
                  gt: market.previousCloseAt,
                  lt: market.openedAt,
                },
              },
            }
          : {}),
        capturedAt: { lte: at },
        rate: { gt: 0 },
      },
      orderBy: CANDIDATE_ORDER,
      take: TIINGO_CANDIDATE_LIMIT,
      select: CANDIDATE_SELECT,
    });
    const representativeTiingo = findRepresentativeTiingoCandidate(tiingo, at);
    if (
      tiingoFxInactiveReason(representativeTiingo?.effectiveAt ?? null, at) ===
      null
    )
      return tiingo;
    const backups = await findUsdKrwProviderSnapshotCandidates(client, {
      ...options,
      sourceNames: sourceNames.filter((name) => name !== fxUsdKrwTiingo),
      // A settlement / past-instant lookup may need an older notice; a live read cannot.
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

type BatchCandidate = {
  id: string;
  sourceType: 'provider_api';
  sourceName: string;
  rate: Prisma.Decimal;
  effectiveAt: Date;
  capturedAt: Date;
};

/**
 * USD/KRW evidence in effect at each instant (UTC ISO strings), sharing the
 * exact same unified policy (`selectUsdKrwAtOrBefore`) as single-instant
 * settlement and live valuation (docs/usd-krw-rate-system.md):
 *  - reads only rows already effective AND captured at or before each instant,
 *  - honors `fx_provider_mode_history` recorded at or before each instant
 *    (falling back to data-driven inference when no mode history row exists),
 *  - applies the same Tiingo active/closing/outage rules, backup validity and
 *    200 bps deviation checks, and display-window fallback,
 *  - falls back to the latest approved positive `admin_manual` row captured at
 *    or before the instant only when no valid provider rate exists.
 *
 * One indexed LATERAL lookup per instant and source instead of loading the
 * full FX history. Instants without valid evidence are absent from the map.
 */
export async function findUsdKrwRatesAtOrBefore(
  client: Pick<Prisma.TransactionClient, '$queryRaw'>,
  instants: readonly string[],
): Promise<Map<string, UsdKrwRateAtInstant>> {
  type TiingoAndModeRow = {
    at: string;
    id?: string | null;
    rate?: unknown;
    effective_at?: Date | string | null;
    captured_at?: Date | string | null;
    tiingo_enabled?: boolean | null;
    mode_recorded_at?: Date | string | null;
  };
  type SourceRow = {
    at: string;
    id: string;
    rate: unknown;
    effective_at?: Date | string | null;
    captured_at?: Date | string | null;
  };

  const rates = new Map<string, UsdKrwRateAtInstant>();
  let pending = [...new Set(instants)];
  if (pending.length === 0) return rates;

  const { fxUsdKrwTiingo, fxUsdKrwKoreaExim, fxUsdKrwExchangeRateApi } =
    PROVIDER_SOURCE_NAMES;
  const modeByInstant = new Map<string, UsdKrwTiingoModeLookup>();
  const unverifiedInstants = new Set<string>();
  const candidatesByInstant = new Map<string, BatchCandidate[]>();

  // Instants covered by an ongoing in-process mode-history sync failure fail
  // closed immediately without guessing a provider or manual fallback.
  for (const at of pending) {
    if (isUsdKrwModeHistoryUnverifiedAt(new Date(at))) {
      modeByInstant.set(at, 'unverified');
      unverifiedInstants.add(at);
    }
  }
  pending = pending.filter((at) => !unverifiedInstants.has(at));
  if (pending.length === 0) return rates;

  const addCandidate = (at: string, candidate: BatchCandidate) => {
    const existing = candidatesByInstant.get(at);
    if (existing) existing.push(candidate);
    else candidatesByInstant.set(at, [candidate]);
  };
  const resolveInstant = (
    at: string,
    snapshotId: string,
    rate: Prisma.Decimal,
  ) => {
    rates.set(at, { snapshotId, rate });
  };
  const dropResolved = () => {
    pending = pending.filter(
      (at) => !rates.has(at) && !unverifiedInstants.has(at),
    );
  };

  // Query 1: Tiingo (bounded to <= closedAt when closed, excluding anomalous
  // mid-closure rows when open) + historical TIINGO_FX_ENABLED mode at `at`.
  // `pending` and `sourceName` stay parameter positions 0 and 1 for query-mock
  // compatibility with legacy unit specs.
  const marketWindows = pending.map((at) => {
    const market = resolveFxMarketState(new Date(at));
    return {
      maxEff: market.state === 'closed' ? market.closedAt.toISOString() : at,
      exAfter:
        market.state === 'open' ? market.previousCloseAt.toISOString() : null,
      exBefore: market.state === 'open' ? market.openedAt.toISOString() : null,
    };
  });
  const tiingoRows = await client.$queryRaw<TiingoAndModeRow[]>`
    WITH params AS (
      SELECT
        ${pending}::text[] AS instants,
        ${fxUsdKrwTiingo}::text AS source_name,
        ${marketWindows.map((w) => w.maxEff)}::text[] AS max_effs,
        ${marketWindows.map((w) => w.exAfter)}::text[] AS ex_afters,
        ${marketWindows.map((w) => w.exBefore)}::text[] AS ex_befores
    )
    SELECT
      u."at" AS "at",
      f."id" AS "id",
      f."rate" AS "rate",
      f."effective_at" AS "effective_at",
      f."captured_at" AS "captured_at",
      m."tiingo_enabled" AS "tiingo_enabled",
      m."recorded_at" AS "mode_recorded_at"
    FROM params p
    CROSS JOIN LATERAL unnest(
      p.instants,
      p.max_effs,
      p.ex_afters,
      p.ex_befores
    ) AS u("at", "max_eff", "ex_after", "ex_before")
    LEFT JOIN LATERAL (
      SELECT s."id", s."rate", s."effective_at", s."captured_at"
      FROM "fx_rate_snapshots" s
      WHERE s."base_currency" = 'USD'
        AND s."quote_currency" = 'KRW'
        AND s."source_type" = 'provider_api'
        AND s."source_name" = p.source_name
        AND s."rate" > 0
        AND s."effective_at" >= (u."at"::timestamptz AT TIME ZONE 'UTC')
          - make_interval(days => ${RECENT_SOURCE_DAYS}::int)
        AND s."effective_at" <= (u."max_eff"::timestamptz AT TIME ZONE 'UTC')
        AND s."captured_at" <= (u."at"::timestamptz AT TIME ZONE 'UTC')
        AND (
          u."ex_after" IS NULL
          OR NOT (
            s."effective_at" > (u."ex_after"::timestamptz AT TIME ZONE 'UTC')
            AND s."effective_at" < (u."ex_before"::timestamptz AT TIME ZONE 'UTC')
          )
        )
      ORDER BY s."effective_at" DESC, s."captured_at" DESC, s."created_at" DESC
      LIMIT 1
    ) f ON true
    LEFT JOIN LATERAL (
      SELECT h."tiingo_enabled", h."recorded_at"
      FROM "fx_provider_mode_history" h
      WHERE h."pair" = 'USD/KRW'
        AND h."effective_at" <= (u."at"::timestamptz AT TIME ZONE 'UTC')
      ORDER BY h."effective_at" DESC, h."recorded_at" DESC
      LIMIT 1
    ) m ON true
    WHERE f."id" IS NOT NULL OR m."tiingo_enabled" IS NOT NULL
  `;

  for (const row of tiingoRows) {
    if (typeof row.tiingo_enabled === 'boolean') {
      const modeRecordedMs = row.mode_recorded_at
        ? toDateOrFallback(row.mode_recorded_at, row.at).getTime()
        : null;
      if (modeRecordedMs !== null && modeRecordedMs > Date.parse(row.at)) {
        modeByInstant.set(row.at, 'unverified');
        unverifiedInstants.add(row.at);
        continue;
      }
      modeByInstant.set(row.at, row.tiingo_enabled);
    }
    if (!row.id) continue;
    const candidate = toBatchCandidate(row as SourceRow, fxUsdKrwTiingo);
    addCandidate(row.at, candidate);
    if (
      modeByInstant.get(row.at) !== false &&
      tiingoFxInactiveReason(candidate.effectiveAt, new Date(row.at)) === null
    ) {
      const selection = selectUsdKrwAtOrBefore({
        candidates: [candidate],
        valuationAt: new Date(row.at),
        tiingoModeAtInstant: true,
        isPositiveValue: ({ rate }) => isPositiveDecimal(rate),
      });
      if (selection.state === 'selected') {
        resolveInstant(row.at, selection.snapshot.id, selection.snapshot.rate);
      }
    }
  }
  dropResolved();

  const latestFrom = (sourceName: string) =>
    client.$queryRaw<SourceRow[]>`
      SELECT u."at" AS "at", f."id" AS "id", f."rate" AS "rate",
        f."effective_at" AS "effective_at", f."captured_at" AS "captured_at"
      FROM unnest(${pending}::text[]) AS u("at")
      CROSS JOIN LATERAL (
        SELECT s."id", s."rate", s."effective_at", s."captured_at"
        FROM "fx_rate_snapshots" s
        WHERE s."base_currency" = 'USD'
          AND s."quote_currency" = 'KRW'
          AND s."source_type" = 'provider_api'
          AND s."source_name" = ${sourceName}
          AND s."rate" > 0
          AND s."effective_at" >= (u."at"::timestamptz AT TIME ZONE 'UTC')
            - make_interval(days => ${UNBOUNDED_DAYS}::int)
          AND s."effective_at" <= (u."at"::timestamptz AT TIME ZONE 'UTC')
          AND s."captured_at" <= (u."at"::timestamptz AT TIME ZONE 'UTC')
        ORDER BY s."effective_at" DESC, s."captured_at" DESC, s."created_at" DESC
        LIMIT 1
      ) f
    `;

  // Query 2: Korea EXIM. Resolves legacy instants immediately and resolves
  // Tiingo-mode instants immediately when EXIM passes canonical backup rules.
  if (pending.length > 0) {
    const eximRows = await latestFrom(fxUsdKrwKoreaExim);
    for (const row of eximRows) {
      const candidate = toBatchCandidate(row, fxUsdKrwKoreaExim);
      addCandidate(row.at, candidate);
      const mode = modeByInstant.get(row.at) ?? null;
      const list = candidatesByInstant.get(row.at) ?? [];
      const inTiingoMode =
        mode === true || (mode === null && hasTiingoFxRow(list));
      if (!inTiingoMode) {
        resolveInstant(row.at, candidate.id, candidate.rate);
        continue;
      }
      const selection = selectUsdKrwAtOrBefore({
        candidates: list,
        valuationAt: new Date(row.at),
        tiingoModeAtInstant: true,
        isPositiveValue: ({ rate }) => isPositiveDecimal(rate),
      });
      if (
        selection.state === 'selected' &&
        selection.snapshot.sourceName === fxUsdKrwKoreaExim
      ) {
        resolveInstant(row.at, selection.snapshot.id, selection.snapshot.rate);
      }
    }
    dropResolved();
  }

  // Query 3: ExchangeRate-API, then finalize every remaining provider instant
  // through the unified `selectUsdKrwAtOrBefore` policy (including display
  // fallback to last Tiingo <= display freshness when no backup is valid).
  if (pending.length > 0) {
    const eraRows = await latestFrom(fxUsdKrwExchangeRateApi);
    for (const row of eraRows) {
      addCandidate(row.at, toBatchCandidate(row, fxUsdKrwExchangeRateApi));
    }
    for (const at of pending) {
      const list = candidatesByInstant.get(at) ?? [];
      if (list.length === 0) continue;
      const selection = selectUsdKrwAtOrBefore({
        candidates: list,
        valuationAt: new Date(at),
        tiingoModeAtInstant: modeByInstant.get(at) ?? null,
        isPositiveValue: ({ rate }) => isPositiveDecimal(rate),
      });
      if (selection.state === 'selected') {
        resolveInstant(at, selection.snapshot.id, selection.snapshot.rate);
      }
    }
    dropResolved();
  }

  // Query 4: Approved admin_manual fallback for instants with no valid
  // provider evidence held at or before the instant.
  if (pending.length > 0) {
    const manualRows = await client.$queryRaw<SourceRow[]>`
      SELECT u."at" AS "at", f."id" AS "id", f."rate" AS "rate",
        f."effective_at" AS "effective_at", f."captured_at" AS "captured_at"
      FROM unnest(${pending}::text[]) AS u("at")
      CROSS JOIN LATERAL (
        SELECT s."id", s."rate", s."effective_at", s."captured_at"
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
    `;
    for (const row of manualRows) {
      resolveInstant(row.at, row.id, new Prisma.Decimal(String(row.rate)));
    }
  }

  return rates;
}

function toBatchCandidate(
  row: {
    at: string;
    id: string;
    rate: unknown;
    effective_at?: Date | string | null;
    captured_at?: Date | string | null;
  },
  sourceName: string,
): BatchCandidate {
  const effectiveAt = toDateOrFallback(row.effective_at, row.at);
  const capturedAt = toDateOrFallback(
    row.captured_at ?? row.effective_at,
    row.at,
  );
  return {
    id: row.id,
    sourceType: 'provider_api',
    sourceName,
    rate: new Prisma.Decimal(String(row.rate)),
    effectiveAt,
    capturedAt,
  };
}

function toDateOrFallback(
  value: Date | string | null | undefined,
  fallbackIso: string,
): Date {
  if (value instanceof Date) return value;
  if (typeof value === 'string') return new Date(value);
  return new Date(fallbackIso);
}

function normalizeTake(value: number | undefined): number {
  if (!Number.isInteger(value) || !value || value < 1) {
    return 10;
  }
  return Math.min(value, 100);
}
