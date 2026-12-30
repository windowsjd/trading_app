/** The retention batch statement exactly as it was before 2026-12-30
 * (4aa948f2), which read every row it needed inside one statement. Kept only
 * so that tests can prove the current one deletes the same rows. */
import { Prisma } from '../../src/generated/prisma/client';
import {
  ASSET_PRICE_SNAPSHOT_REFERENCES,
  MIN_SNAPSHOT_AGE_DAYS,
  SEASON_EVIDENCE_ROWS,
  SEASON_EVIDENCE_SCAN_ROWS,
  type PriceSnapshotRetentionCursor,
  type PriceSnapshotRetentionScope,
} from '../../src/providers/asset-price-snapshot-retention.service';

const DAY_MS = 24 * 60 * 60_000;

export function legacyRetentionBatchSql(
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
  return {
    cutoff: new Date(now.getTime() - retentionDays * DAY_MS),
    youngest: new Date(now.getTime() - MIN_SNAPSHOT_AGE_DAYS * DAY_MS),
  };
}
