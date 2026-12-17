import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Every RESTRICT foreign key that points at asset_price_snapshots (design
 * v2.1 §8.3: 9 constraints, 7 tables). The integration test compares this
 * list with the live catalog, so a new reference cannot be missed silently.
 */
export const ASSET_PRICE_SNAPSHOT_REFERENCES = [
  ['orders', 'asset_price_snapshot_id'],
  ['quotes', 'asset_price_snapshot_id'],
  ['futures_executions', 'asset_price_snapshot_id'],
  ['protection_children', 'asset_price_snapshot_id'],
  ['futures_season_prices', 'asset_price_snapshot_id'],
  ['conditional_buy_orders', 'registration_snapshot_id'],
  ['conditional_buy_orders', 'trigger_snapshot_id'],
  ['conditional_sell_orders', 'registration_snapshot_id'],
  ['conditional_sell_orders', 'trigger_snapshot_id'],
] as const;

/** ④ Settlement reads, at or before a Season's end, the newest positive
 * provider rows of an asset across its eligible sources together, 10 per
 * source (20 for KRX and crypto). A row inside that combined window is inside
 * the newest window-size rows of its own source, so keeping that many per
 * source keeps every row the reader can see. A spec ties this to the policy. */
export const SEASON_EVIDENCE_ROWS = 20;
/** ④ reads at most this many of the asset's next rows (all sources) looking
 * for same-source successors. A row with fewer than SEASON_EVIDENCE_ROWS among
 * them is kept, so the rule never keeps fewer rows than the unbounded one; it
 * bounds the probe for a source that stopped writing while another continues
 * (legacy KIS rows of a KRX stock now fed by KOSCOM), whose successors never come. */
export const SEASON_EVIDENCE_SCAN_ROWS = 10_000;
/** ⑦ quotes/orders pin ids within seconds; never race them. */
export const MIN_SNAPSHOT_AGE_DAYS = 2;
const DAY_MS = 24 * 60 * 60_000;

/** Keyset position of a per-asset sweep: the last row a batch examined. */
export type PriceSnapshotRetentionCursor = { effectiveAt: Date; id: string };

export type PriceSnapshotRetentionBatch = {
  deleted: number;
  /** Rows examined, deleted or kept; fewer than the limit = swept to cutoff. */
  scanned: number;
  next: PriceSnapshotRetentionCursor | null;
  /** Eligible rows skipped by FOR UPDATE SKIP LOCKED (must be rechecked). */
  skippedLocked: number;
  /** Rows with effective_at < cutoff kept temporarily by Rule ⑥ (captured_at) or Rule ⑦ (too_young). */
  tempProtected: number;
  /** Earliest effective_at among skippedLocked or tempProtected rows in this batch. */
  minTempAt: Date | null;
  /** Earliest instant when a skippedLocked or tempProtected row becomes recheck-eligible. */
  minTempUnlockAt: Date | null;
};

export type PriceSnapshotRetentionScope = {
  /** Audit retention (product decision P6): no default on purpose. */
  retentionDays: number;
  assetId?: string;
  sourceName?: string;
  now?: Date;
};

export type PriceSnapshotRetentionDryRun = {
  cutoff: string;
  youngest: string;
  /** Rows older than the retention cutoff (⑥), before any protection. */
  older: number;
  protectedReferenced: number;
  protectedAdminManual: number;
  protectedTooYoung: number;
  protectedLatest: number;
  protectedSessionLast: number;
  protectedSeasonEvidence: number;
  candidates: number;
  candidatesBySource: { sourceName: string | null; rows: number }[];
};

export class PriceSnapshotRetentionInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PriceSnapshotRetentionInputError';
  }
}

/**
 * Reference-aware asset price snapshot retention (design v2.1 §8.5; the
 * 14-day policy of 2026-10-16; set-based optimization 2026-12-17).
 *
 * A row is a deletion candidate only when ALL hold:
 * ① no FK references it (9 RESTRICT foreign keys);
 * ② it is not its (asset, source)'s newest row (nor newest positive row);
 * ③ not the last row — and for positive rows, not the last positive row — of
 *   its (asset, source, exchange-local session date): close evidence and
 *   holiday carry-over, reinforced so a trailing price <= 0 row can never
 *   evict the last valid positive price of a session date;
 * ④ not among the SEASON_EVIDENCE_ROWS newest positive rows of its
 *   (asset, source) before any Season's end within the bounded
 *   SEASON_EVIDENCE_SCAN_ROWS lookahead — settlement evidence, kept after
 *   settlement too;
 * ⑤ not admin_manual;
 * ⑥ older than the retention (both effective_at and captured_at < cutoff);
 * ⑦ created and captured at least 2 days ago.
 * RESTRICT FKs stay the final fence: a reference that appears mid-batch
 * fails the batch, never orphans.
 *
 * `deleteBatch` reads one ordered range of `(asset_id, effective_at)` once,
 * evaluates Rules ⑤/⑥/⑦ and in-batch Rules ③/④ in memory over the bounded
 * `scan` CTE, runs Rule ③ probes only for day-boundary rows (typically 1–2
 * per batch) BEFORE Rule ④, runs Rule ④ probes at most once per distinct
 * `(source_type, source_name, next_season_end)` group that still needs
 * external successors, and locks/deletes solely through the primary key
 * (no `BitmapAnd` re-scan of `(asset_id, effective_at)`).
 */
export class AssetPriceSnapshotRetentionService {
  constructor(private readonly prisma: PrismaService) {}

  async dryRun(
    scope: PriceSnapshotRetentionScope & { statementTimeoutMs?: number },
  ): Promise<PriceSnapshotRetentionDryRun> {
    const timeoutMs = scope.statementTimeoutMs ?? 60_000;
    if (
      !Number.isSafeInteger(timeoutMs) ||
      timeoutMs < 1_000 ||
      timeoutMs > 600_000
    )
      // @diagnosticSurface internal: Operator dry-run guard; the message names only the option.
      throw new PriceSnapshotRetentionInputError(
        'statementTimeoutMs must be an integer between 1000 and 600000.',
      );
    const now = scope.now ?? (await this.databaseNow());
    const { cutoff, youngest } = bounds(scope.retentionDays, now);
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await tx.$queryRaw`SELECT set_config('statement_timeout', ${`${timeoutMs}ms`}, true)`;
      const [row] = await tx.$queryRaw<
        Array<{
          older: number;
          referenced: number;
          admin_manual: number;
          too_young: number;
          latest: number;
          session_last: number;
          season_evidence: number;
          candidates: number;
          by_source: Array<{ sourceName: string | null; rows: number }> | null;
        }>
      >(assetPriceSnapshotRetentionDryRunSql(cutoff, youngest, scope));
      return {
        cutoff: cutoff.toISOString(),
        youngest: youngest.toISOString(),
        older: row.older,
        protectedReferenced: row.referenced,
        protectedAdminManual: row.admin_manual,
        protectedTooYoung: row.too_young,
        protectedLatest: row.latest,
        protectedSessionLast: row.session_last,
        protectedSeasonEvidence: row.season_evidence,
        candidates: row.candidates,
        candidatesBySource: (row.by_source ?? []).map((entry) => ({
          sourceName: entry.sourceName,
          rows: Number(entry.rows),
        })),
      };
    });
  }

  /** One bounded batch of one asset's sweep: examines at most `limit` rows
   * after `after` in (effective_at, id) order, deletes the candidates among
   * them and returns where the next batch continues plus any temporary holds
   * (SKIP LOCKED / Rule ⑥ / Rule ⑦) that must be re-examined later. */
  async deleteBatch(
    scope: PriceSnapshotRetentionScope & {
      assetId: string;
      limit: number;
      after?: PriceSnapshotRetentionCursor | null;
    },
  ): Promise<PriceSnapshotRetentionBatch> {
    if (
      !Number.isSafeInteger(scope.limit) ||
      scope.limit < 1 ||
      scope.limit > 10_000
    )
      // @diagnosticSurface internal: Internal batch API guard; the message names only the bound.
      throw new PriceSnapshotRetentionInputError(
        'limit must be an integer between 1 and 10000.',
      );
    const now = scope.now ?? (await this.databaseNow());
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET LOCAL statement_timeout = '5s'`;
        const [row] = await tx.$queryRaw<
          Array<{
            deleted: number;
            scanned: number;
            last_at: Date | null;
            last_id: string | null;
            skipped_locked: number;
            temp_protected: number;
            min_temp_at: Date | null;
            min_temp_unlock_at: Date | null;
          }>
        >(assetPriceSnapshotRetentionBatchSql({ ...scope, now }));
        return {
          deleted: row.deleted,
          scanned: row.scanned,
          next:
            row.last_at !== null && row.last_id !== null
              ? { effectiveAt: row.last_at, id: row.last_id }
              : null,
          skippedLocked: row.skipped_locked,
          tempProtected: row.temp_protected,
          minTempAt: row.min_temp_at,
          minTempUnlockAt: row.min_temp_unlock_at,
        };
      },
      { timeout: 10_000 },
    );
  }

  private async databaseNow(): Promise<Date> {
    const [row] = await this.prisma.$queryRaw<
      Array<{ now: Date }>
    >`SELECT clock_timestamp() AS now`;
    return row.now;
  }
}

/** The exact batch statement AssetPriceSnapshotRetentionService.deleteBatch
 * runs, exported so PostgreSQL tests can EXPLAIN the production SQL itself. */
export function assetPriceSnapshotRetentionBatchSql(
  scope: PriceSnapshotRetentionScope & {
    assetId: string;
    limit: number;
    now: Date;
    after?: PriceSnapshotRetentionCursor | null;
  },
) {
  const { cutoff, youngest } = bounds(scope.retentionDays, scope.now);
  const after = scope.after
    ? Prisma.sql`AND (m.effective_at, m.id) > (${scope.after.effectiveAt}::timestamp, ${scope.after.id})`
    : Prisma.empty;
  const outsideSourceScope = scope.sourceName
    ? Prisma.sql`(s.source_name IS DISTINCT FROM ${scope.sourceName})`
    : Prisma.sql`false`;
  const referencedOnA = referencedCheck('a');

  return Prisma.sql`
    WITH
    asset_tz AS MATERIALIZED (
      SELECT CASE WHEN a.asset_type = 'us_stock'
        THEN 'America/New_York' ELSE 'Asia/Seoul' END AS tz
      FROM assets a
      WHERE a.id = ${scope.assetId}
    ),
    season_ends AS MATERIALIZED (
      SELECT DISTINCT s.end_at
      FROM seasons s
    ),
    scan AS MATERIALIZED (
      SELECT
        m.id,
        m.source_type,
        m.source_name,
        m.price,
        m.effective_at,
        m.captured_at,
        m.created_at
      FROM asset_price_snapshots m
      WHERE m.asset_id = ${scope.assetId}
        AND m.effective_at < ${cutoff}
        ${after}
      ORDER BY m.effective_at, m.id
      LIMIT ${scope.limit}
    ),
    scan_enriched AS MATERIALIZED (
      SELECT
        s.id,
        s.source_type,
        s.source_name,
        s.price,
        s.effective_at,
        s.captured_at,
        s.created_at,
        timezone(tz.tz, timezone('UTC', s.effective_at))::date AS local_date,
        (SELECT min(se.end_at) FROM season_ends se WHERE se.end_at >= s.effective_at) AS next_season_end,
        (s.source_type = 'admin_manual') AS is_admin_manual,
        (s.created_at >= ${youngest} OR s.captured_at >= ${youngest}) AS is_too_young,
        (s.captured_at >= ${cutoff}) AS is_captured_recent,
        ${outsideSourceScope} AS is_outside_source_scope
      FROM scan s
      CROSS JOIN asset_tz tz
    ),
    scan_windowed AS MATERIALIZED (
      SELECT
        e.*,
        row_number() OVER (
          PARTITION BY e.source_type, e.source_name, e.local_date
          ORDER BY e.effective_at DESC, e.captured_at DESC, e.id DESC
        ) AS day_rn,
        CASE WHEN e.price > 0 THEN
          row_number() OVER (
            PARTITION BY e.source_type, e.source_name, e.local_date, (e.price > 0)
            ORDER BY e.effective_at DESC, e.captured_at DESC, e.id DESC
          )
        ELSE 0 END AS pos_day_rn,
        CASE WHEN e.next_season_end IS NOT NULL THEN
          (
            sum(CASE WHEN e.price > 0 THEN 1 ELSE 0 END) OVER (
              PARTITION BY e.source_type, e.source_name, e.next_season_end
              ORDER BY e.effective_at DESC
              RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
            )
            - sum(CASE WHEN e.price > 0 THEN 1 ELSE 0 END) OVER (
              PARTITION BY e.source_type, e.source_name, e.next_season_end, e.effective_at
            )
          )::int
        ELSE 0 END AS in_scan_season_pos_after,
        CASE WHEN e.next_season_end IS NOT NULL THEN
          (
            count(*) OVER (
              PARTITION BY e.next_season_end
              ORDER BY e.effective_at DESC
              RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
            )
            - count(*) OVER (
              PARTITION BY e.next_season_end, e.effective_at
            )
          )::int
        ELSE 0 END AS in_scan_season_all_after
      FROM scan_enriched e
    ),
    day_scan_bounds AS MATERIALIZED (
      SELECT DISTINCT ON (w.local_date)
        w.local_date,
        w.effective_at AS max_at,
        w.id AS max_id,
        timezone('UTC', timezone(tz.tz, (w.local_date + 1)::timestamp)) AS date_end
      FROM scan_windowed w
      CROSS JOIN asset_tz tz
      ORDER BY w.local_date, w.effective_at DESC, w.id DESC
    ),
    season_scan_bounds AS MATERIALIZED (
      SELECT DISTINCT ON (w.next_season_end)
        w.next_season_end,
        w.effective_at AS e_max_at,
        w.id AS e_max_id
      FROM scan_windowed w
      WHERE w.next_season_end IS NOT NULL
      ORDER BY w.next_season_end, w.effective_at DESC, w.id DESC
    ),
    session_boundary_checked AS MATERIALIZED (
      SELECT
        w.id,
        (
          (w.effective_at < d.max_at AND EXISTS (
            SELECT 1 FROM asset_price_snapshots n
            WHERE n.asset_id = ${scope.assetId}
              AND n.effective_at = w.effective_at
              AND n.source_type::text = w.source_type::text
              AND n.source_name IS NOT DISTINCT FROM w.source_name
              AND (w.price <= 0 OR n.price > 0)
              AND (n.effective_at, n.captured_at, n.id) > (w.effective_at, w.captured_at, w.id)
          ))
          OR EXISTS (
            SELECT 1 FROM asset_price_snapshots n
            WHERE n.asset_id = ${scope.assetId}
              AND n.effective_at >= d.max_at
              AND n.effective_at < d.date_end
              AND (w.effective_at = d.max_at OR (n.effective_at, n.id) > (d.max_at, d.max_id))
              AND n.source_type::text = w.source_type::text
              AND n.source_name IS NOT DISTINCT FROM w.source_name
              AND (w.price <= 0 OR n.price > 0)
              AND (n.effective_at, n.captured_at, n.id) > (w.effective_at, w.captured_at, w.id)
              AND timezone(tz.tz, timezone('UTC', n.effective_at))::date = w.local_date
          )
        ) AS has_newer_in_day
      FROM scan_windowed w
      JOIN day_scan_bounds d ON d.local_date = w.local_date
      CROSS JOIN asset_tz tz
      WHERE NOT w.is_admin_manual
        AND NOT w.is_too_young
        AND NOT w.is_captured_recent
        AND NOT w.is_outside_source_scope
        AND (
          (w.price > 0 AND w.pos_day_rn = 1)
          OR (w.price <= 0 AND w.day_rn = 1)
        )
    ),
    after_session AS MATERIALIZED (
      SELECT
        w.id,
        w.source_type,
        w.source_name,
        w.effective_at,
        w.next_season_end,
        w.in_scan_season_pos_after,
        w.in_scan_season_all_after
      FROM scan_windowed w
      LEFT JOIN session_boundary_checked sb ON sb.id = w.id
      WHERE NOT w.is_admin_manual
        AND NOT w.is_too_young
        AND NOT w.is_captured_recent
        AND NOT w.is_outside_source_scope
        AND (
          (w.price > 0 AND w.pos_day_rn > 1)
          OR (w.price <= 0 AND w.day_rn > 1)
          OR coalesce(sb.has_newer_in_day, false)
        )
    ),
    season_probe_groups AS MATERIALIZED (
      SELECT DISTINCT
        a.source_type,
        a.source_name,
        a.next_season_end,
        b.e_max_at,
        b.e_max_id
      FROM after_session a
      JOIN season_scan_bounds b ON b.next_season_end = a.next_season_end
      WHERE a.next_season_end IS NOT NULL
        AND a.in_scan_season_pos_after < ${SEASON_EVIDENCE_ROWS}
    ),
    season_probe_results AS MATERIALIZED (
      SELECT
        g.source_type,
        g.source_name,
        g.next_season_end,
        g.e_max_at,
        tie.tie_total,
        tie.tie_pos,
        strict_probe.probe_positions
      FROM season_probe_groups g
      CROSS JOIN LATERAL (
        SELECT
          count(*)::int AS tie_total,
          count(*) FILTER (
            WHERE n.source_type = g.source_type
              AND n.source_name IS NOT DISTINCT FROM g.source_name
              AND n.price > 0
          )::int AS tie_pos
        FROM asset_price_snapshots n
        WHERE n.asset_id = ${scope.assetId}
          AND n.effective_at = g.e_max_at
          AND n.id > g.e_max_id
      ) tie
      CROSS JOIN LATERAL (
        SELECT coalesce(array_agg(p.probe_pos), ARRAY[]::int[]) AS probe_positions
        FROM (
          SELECT p.probe_pos
          FROM (
            SELECT
              (row_number() OVER ())::int AS probe_pos,
              n.source_type,
              n.source_name,
              n.price
            FROM (
              SELECT n.source_type, n.source_name, n.price
              FROM asset_price_snapshots n
              WHERE n.asset_id = ${scope.assetId}
                AND n.effective_at > g.e_max_at
                AND n.effective_at <= g.next_season_end
              ORDER BY n.effective_at
              LIMIT ${SEASON_EVIDENCE_SCAN_ROWS}
            ) n
          ) p
          WHERE p.source_type = g.source_type
            AND p.source_name IS NOT DISTINCT FROM g.source_name
            AND p.price > 0
          LIMIT ${SEASON_EVIDENCE_ROWS}
        ) p
      ) strict_probe
    ),
    eligible AS MATERIALIZED (
      SELECT a.id, a.effective_at
      FROM after_session a
      LEFT JOIN season_probe_results pr
        ON a.next_season_end IS NOT NULL
        AND a.in_scan_season_pos_after < ${SEASON_EVIDENCE_ROWS}
        AND pr.source_type = a.source_type
        AND pr.source_name IS NOT DISTINCT FROM a.source_name
        AND pr.next_season_end = a.next_season_end
      WHERE (
        a.next_season_end IS NULL
        OR a.in_scan_season_pos_after >= ${SEASON_EVIDENCE_ROWS}
        OR (
          a.in_scan_season_pos_after
          + CASE
              WHEN a.effective_at < pr.e_max_at
                AND a.in_scan_season_all_after + pr.tie_total <= ${SEASON_EVIDENCE_SCAN_ROWS}
              THEN pr.tie_pos
              ELSE 0
            END
          + (
              SELECT count(*)::int
              FROM unnest(pr.probe_positions) AS pos(v)
              WHERE (
                CASE WHEN a.effective_at < pr.e_max_at
                  THEN a.in_scan_season_all_after + pr.tie_total
                  ELSE 0
                END
              ) + pos.v <= ${SEASON_EVIDENCE_SCAN_ROWS}
            )
        ) >= ${SEASON_EVIDENCE_ROWS}
      )
      AND NOT (${referencedOnA})
    ),
    locked AS MATERIALIZED (
      -- Primary key only (no asset_id/effective_at re-predicate → no BitmapAnd).
      SELECT m.id
      FROM asset_price_snapshots m
      WHERE m.id = ANY (ARRAY(SELECT e.id FROM eligible e))
      FOR UPDATE OF m SKIP LOCKED
    ),
    deleted AS (
      -- An array of the locked ids, not a join: the primary key always.
      DELETE FROM asset_price_snapshots d
      WHERE d.id = ANY (ARRAY(SELECT l.id FROM locked l))
      RETURNING 1
    ),
    last_row AS (
      SELECT s.effective_at, s.id
      FROM scan s
      ORDER BY s.effective_at DESC, s.id DESC
      LIMIT 1
    ),
    temp_holds AS (
      SELECT
        count(*) FILTER (WHERE kind = 'skipped_locked')::int AS skipped_locked_count,
        count(*) FILTER (WHERE kind = 'temp_age')::int AS temp_protected_count,
        min(effective_at) AS min_temp_effective_at,
        min(unlock_at) AS min_temp_unlock_at
      FROM (
        SELECT
          'skipped_locked'::text AS kind,
          e.effective_at,
          ${scope.now}::timestamp AS unlock_at
        FROM eligible e
        WHERE NOT EXISTS (SELECT 1 FROM locked l WHERE l.id = e.id)
        UNION ALL
        SELECT
          'temp_age'::text AS kind,
          w.effective_at,
          GREATEST(
            CASE
              WHEN w.created_at >= ${youngest}
              THEN w.created_at + make_interval(days => ${MIN_SNAPSHOT_AGE_DAYS}::int) + interval '1 second'
              ELSE ${scope.now}::timestamp
            END,
            CASE
              WHEN w.captured_at >= ${youngest}
              THEN w.captured_at + make_interval(days => ${MIN_SNAPSHOT_AGE_DAYS}::int) + interval '1 second'
              ELSE ${scope.now}::timestamp
            END,
            CASE
              WHEN w.captured_at >= ${cutoff}
              THEN w.captured_at + make_interval(days => ${scope.retentionDays}::int) + interval '1 second'
              ELSE ${scope.now}::timestamp
            END
          ) AS unlock_at
        FROM scan_windowed w
        WHERE NOT w.is_admin_manual
          AND NOT w.is_outside_source_scope
          AND (w.is_too_young OR w.is_captured_recent)
      ) t
    )
    SELECT
      (SELECT count(*) FROM deleted)::int AS deleted,
      (SELECT count(*) FROM scan)::int AS scanned,
      (SELECT l.effective_at FROM last_row l) AS last_at,
      (SELECT l.id FROM last_row l) AS last_id,
      (SELECT skipped_locked_count FROM temp_holds)::int AS skipped_locked,
      (SELECT temp_protected_count FROM temp_holds)::int AS temp_protected,
      (SELECT min_temp_effective_at FROM temp_holds) AS min_temp_at,
      (SELECT min_temp_unlock_at FROM temp_holds) AS min_temp_unlock_at`;
}

/** Set-based read-only dry-run SQL using the exact same protection rules ①–⑦
 * (including ③ positive-price reinforcement and ④ bounded scan semantics) in
 * a single pass. */
function assetPriceSnapshotRetentionDryRunSql(
  cutoff: Date,
  youngest: Date,
  scope: PriceSnapshotRetentionScope,
) {
  const assetFilter = scope.assetId
    ? Prisma.sql`AND m.asset_id = ${scope.assetId}`
    : Prisma.empty;
  const sourceFilter = scope.sourceName
    ? Prisma.sql`AND b.source_name = ${scope.sourceName}`
    : Prisma.empty;
  const referencedOnB = referencedCheck('b');

  return Prisma.sql`
    WITH
    season_ends AS MATERIALIZED (
      SELECT DISTINCT s.end_at
      FROM seasons s
    ),
    -- Read all rows before cutoff for the scoped asset(s) without filtering by
    -- source_name or captured_at first, so in-range window counts have zero gaps
    -- and match deleteBatch's bounded-lookahead semantics exactly.
    base AS MATERIALIZED (
      SELECT
        m.id,
        m.asset_id,
        m.source_type,
        m.source_name,
        m.price,
        m.effective_at,
        m.captured_at,
        m.created_at,
        z.tz,
        timezone(z.tz, timezone('UTC', m.effective_at))::date AS local_date,
        (SELECT min(se.end_at) FROM season_ends se WHERE se.end_at >= m.effective_at) AS next_season_end
      FROM asset_price_snapshots m
      JOIN assets a ON a.id = m.asset_id
      CROSS JOIN LATERAL (
        SELECT CASE WHEN a.asset_type = 'us_stock'
          THEN 'America/New_York' ELSE 'Asia/Seoul' END AS tz
      ) z
      WHERE m.effective_at < ${cutoff}
        ${assetFilter}
    ),
    base_windowed AS MATERIALIZED (
      SELECT
        b.*,
        row_number() OVER (
          PARTITION BY b.asset_id, b.source_type, b.source_name
          ORDER BY b.effective_at DESC, b.captured_at DESC, b.id DESC
        ) AS overall_rn,
        CASE WHEN b.price > 0 THEN
          row_number() OVER (
            PARTITION BY b.asset_id, b.source_type, b.source_name, (b.price > 0)
            ORDER BY b.effective_at DESC, b.captured_at DESC, b.id DESC
          )
        ELSE 0 END AS pos_overall_rn,
        row_number() OVER (
          PARTITION BY b.asset_id, b.source_type, b.source_name, b.local_date
          ORDER BY b.effective_at DESC, b.captured_at DESC, b.id DESC
        ) AS day_rn,
        CASE WHEN b.price > 0 THEN
          row_number() OVER (
            PARTITION BY b.asset_id, b.source_type, b.source_name, b.local_date, (b.price > 0)
            ORDER BY b.effective_at DESC, b.captured_at DESC, b.id DESC
          )
        ELSE 0 END AS pos_day_rn,
        CASE WHEN b.next_season_end IS NOT NULL THEN
          row_number() OVER (
            PARTITION BY b.asset_id, b.next_season_end
            ORDER BY b.effective_at, b.id
          )::int
        ELSE 0 END AS season_seq,
        CASE WHEN b.next_season_end IS NOT NULL THEN
          (
            sum(CASE WHEN b.price > 0 THEN 1 ELSE 0 END) OVER (
              PARTITION BY b.asset_id, b.source_type, b.source_name, b.next_season_end
              ORDER BY b.effective_at DESC
              RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
            )
            - sum(CASE WHEN b.price > 0 THEN 1 ELSE 0 END) OVER (
              PARTITION BY b.asset_id, b.source_type, b.source_name, b.next_season_end, b.effective_at
            )
          )::int
        ELSE 0 END AS in_base_season_pos_after,
        CASE WHEN b.next_season_end IS NOT NULL THEN
          (
            count(*) OVER (
              PARTITION BY b.asset_id, b.next_season_end
              ORDER BY b.effective_at DESC
              RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
            )
            - count(*) OVER (
              PARTITION BY b.asset_id, b.next_season_end, b.effective_at
            )
          )::int
        ELSE 0 END AS in_base_season_all_after
      FROM base b
    ),
    base_season_seq AS MATERIALIZED (
      SELECT
        w.*,
        CASE WHEN w.next_season_end IS NOT NULL THEN
          max(w.season_seq) OVER (
            PARTITION BY w.asset_id, w.next_season_end
            ORDER BY w.effective_at
            RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
          )::int
        ELSE 0 END AS t_end_seq,
        CASE WHEN w.next_season_end IS NOT NULL AND w.price > 0 THEN
          lead(w.season_seq, ${SEASON_EVIDENCE_ROWS}) OVER (
            PARTITION BY w.asset_id, w.source_type, w.source_name, w.next_season_end, (w.price > 0)
            ORDER BY w.effective_at, w.id
          )::int
        ELSE NULL END AS pos_20th_seq,
        CASE WHEN w.next_season_end IS NOT NULL AND w.price > 0 THEN
          lead(w.effective_at, 1) OVER (
            PARTITION BY w.asset_id, w.source_type, w.source_name, w.next_season_end, (w.price > 0)
            ORDER BY w.effective_at, w.id
          )
        ELSE NULL END AS next_pos_at
      FROM base_windowed w
    ),
    scoped_older AS MATERIALIZED (
      SELECT
        b.*,
        (
          b.next_season_end IS NOT NULL
          AND NOT (
            (b.in_base_season_all_after <= ${SEASON_EVIDENCE_SCAN_ROWS}
              AND b.in_base_season_pos_after >= ${SEASON_EVIDENCE_ROWS})
            OR (b.price > 0
              AND b.pos_20th_seq IS NOT NULL
              AND b.next_pos_at > b.effective_at
              AND b.pos_20th_seq <= b.t_end_seq + ${SEASON_EVIDENCE_SCAN_ROWS})
          )
        ) AS needs_season_probe
      FROM base_season_seq b
      WHERE b.captured_at < ${cutoff}
        ${sourceFilter}
    ),
    flags AS MATERIALIZED (
      SELECT
        b.source_name,
        (${referencedOnB}) AS referenced,
        (b.source_type = 'admin_manual') AS admin_manual,
        (b.created_at >= ${youngest} OR b.captured_at >= ${youngest}) AS too_young,
        CASE
          WHEN (b.price > 0 AND b.pos_overall_rn > 1) OR (b.price <= 0 AND b.overall_rn > 1)
          THEN false
          ELSE NOT EXISTS (
            SELECT 1 FROM asset_price_snapshots n
            WHERE n.asset_id = b.asset_id
              AND n.effective_at >= ${cutoff}
              AND n.source_type::text = b.source_type::text
              AND n.source_name IS NOT DISTINCT FROM b.source_name
              AND (b.price <= 0 OR n.price > 0)
              AND (n.effective_at, n.captured_at, n.id) > (b.effective_at, b.captured_at, b.id)
          )
        END AS latest,
        CASE
          WHEN (b.price > 0 AND b.pos_day_rn > 1) OR (b.price <= 0 AND b.day_rn > 1)
          THEN false
          ELSE NOT EXISTS (
            SELECT 1 FROM asset_price_snapshots n
            WHERE n.asset_id = b.asset_id
              AND n.effective_at >= ${cutoff}
              AND n.effective_at < timezone('UTC', timezone(b.tz, (b.local_date + 1)::timestamp))
              AND n.source_type::text = b.source_type::text
              AND n.source_name IS NOT DISTINCT FROM b.source_name
              AND (b.price <= 0 OR n.price > 0)
              AND (n.effective_at, n.captured_at, n.id) > (b.effective_at, b.captured_at, b.id)
              AND timezone(b.tz, timezone('UTC', n.effective_at))::date = b.local_date
          )
        END AS session_last,
        CASE
          WHEN b.next_season_end IS NULL THEN false
          WHEN NOT b.needs_season_probe THEN false
          ELSE (
            SELECT count(*) FROM (
              SELECT 1 FROM (
                SELECT n.source_type, n.source_name, n.price
                FROM asset_price_snapshots n
                WHERE n.asset_id = b.asset_id
                  AND n.effective_at > b.effective_at
                  AND n.effective_at <= b.next_season_end
                ORDER BY n.effective_at
                LIMIT ${SEASON_EVIDENCE_SCAN_ROWS}
              ) n
              WHERE n.source_type = b.source_type
                AND n.source_name IS NOT DISTINCT FROM b.source_name
                AND n.price > 0
              LIMIT ${SEASON_EVIDENCE_ROWS}
            ) newer_rows
          ) < ${SEASON_EVIDENCE_ROWS}
        END AS season_evidence
      FROM scoped_older b
    ),
    candidate_by_source AS (
      SELECT
        f.source_name,
        count(*)::int AS rows
      FROM flags f
      WHERE NOT (f.referenced OR f.admin_manual OR f.too_young OR f.session_last OR f.season_evidence)
      GROUP BY f.source_name
      ORDER BY rows DESC, f.source_name
    )
    SELECT
      count(*)::int AS older,
      count(*) FILTER (WHERE f.referenced)::int AS referenced,
      count(*) FILTER (WHERE f.admin_manual)::int AS admin_manual,
      count(*) FILTER (WHERE f.too_young)::int AS too_young,
      count(*) FILTER (WHERE f.latest)::int AS latest,
      count(*) FILTER (WHERE f.session_last)::int AS session_last,
      count(*) FILTER (WHERE f.season_evidence)::int AS season_evidence,
      count(*) FILTER (
        WHERE NOT (f.referenced OR f.admin_manual OR f.too_young OR f.session_last OR f.season_evidence)
      )::int AS candidates,
      (
        SELECT coalesce(
          jsonb_agg(
            jsonb_build_object('sourceName', c.source_name, 'rows', c.rows)
            ORDER BY c.rows DESC, c.source_name
          ),
          '[]'::jsonb
        )
        FROM candidate_by_source c
      ) AS by_source
    FROM flags f`;
}

function referencedCheck(alias: 'a' | 'b') {
  return Prisma.join(
    ASSET_PRICE_SNAPSHOT_REFERENCES.map(
      ([table, column]) =>
        Prisma.sql`EXISTS (SELECT 1 FROM ${Prisma.raw(`"${table}"`)} r WHERE r.${Prisma.raw(`"${column}"`)} = ${Prisma.raw(alias)}.id)`,
    ),
    ' OR ',
  );
}

function bounds(retentionDays: number, now: Date) {
  if (
    !Number.isSafeInteger(retentionDays) ||
    retentionDays < MIN_SNAPSHOT_AGE_DAYS ||
    retentionDays > 3650
  )
    // @diagnosticSurface internal: Operator retention guard; the message names only the option.
    throw new PriceSnapshotRetentionInputError(
      `retentionDays must be an explicit integer between ${MIN_SNAPSHOT_AGE_DAYS} and 3650 (product decision P6).`,
    );
  return {
    cutoff: new Date(now.getTime() - retentionDays * DAY_MS),
    youngest: new Date(now.getTime() - MIN_SNAPSHOT_AGE_DAYS * DAY_MS),
  };
}
