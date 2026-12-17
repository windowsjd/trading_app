-- Durable per-asset progress and fault-isolation state for
-- AssetPriceSnapshotRetentionWorker (2026-12-17).
--
-- ADDITIVE ONLY: creates one small operational state table (~1 row per asset)
-- with a foreign key to `assets` (ON DELETE CASCADE). Touches ZERO rows,
-- columns, constraints, or indexes on `asset_price_snapshots` or any financial
-- table. Safe to deploy alongside Render auto-migrations without locking the
-- large snapshot table.
--
-- Re-runnable: every statement is guarded and lock wait is bounded to 5 s.

SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS "asset_price_snapshot_retention_states" (
    "asset_id" TEXT NOT NULL,
    "cursor_effective_at" TIMESTAMP(3),
    "cursor_id" TEXT,
    "sweep_completed" BOOLEAN NOT NULL DEFAULT false,
    "is_full_rescan" BOOLEAN NOT NULL DEFAULT true,
    "last_swept_at" TIMESTAMP(3),
    "last_full_rescan_at" TIMESTAMP(3),
    "recheck_effective_at" TIMESTAMP(3),
    "recheck_due_at" TIMESTAMP(3),
    "consecutive_failures" INTEGER NOT NULL DEFAULT 0,
    "last_failure_kind" VARCHAR(64),
    "last_failed_at" TIMESTAMP(3),
    "cooldown_until" TIMESTAMP(3),
    "adaptive_batch_size" INTEGER,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "asset_price_snapshot_retention_states_pkey" PRIMARY KEY ("asset_id")
);

CREATE INDEX IF NOT EXISTS "asset_price_snapshot_retention_states_cooldown_until_idx"
    ON "asset_price_snapshot_retention_states"("cooldown_until");

CREATE INDEX IF NOT EXISTS "asset_price_snapshot_retention_states_last_swept_at_idx"
    ON "asset_price_snapshot_retention_states"("last_swept_at");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'asset_price_snapshot_retention_states_asset_id_fkey'
  ) THEN
    ALTER TABLE "asset_price_snapshot_retention_states"
      ADD CONSTRAINT "asset_price_snapshot_retention_states_asset_id_fkey"
      FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'asset_price_snapshot_retention_states_cursor_pair_chk'
  ) THEN
    ALTER TABLE "asset_price_snapshot_retention_states"
      ADD CONSTRAINT "asset_price_snapshot_retention_states_cursor_pair_chk"
      CHECK (("cursor_effective_at" IS NULL) = ("cursor_id" IS NULL));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'asset_price_snapshot_retention_states_recheck_pair_chk'
  ) THEN
    ALTER TABLE "asset_price_snapshot_retention_states"
      ADD CONSTRAINT "asset_price_snapshot_retention_states_recheck_pair_chk"
      CHECK (("recheck_effective_at" IS NULL) = ("recheck_due_at" IS NULL));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'asset_price_snapshot_retention_states_consecutive_failures_chk'
  ) THEN
    ALTER TABLE "asset_price_snapshot_retention_states"
      ADD CONSTRAINT "asset_price_snapshot_retention_states_consecutive_failures_chk"
      CHECK ("consecutive_failures" >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'asset_price_snapshot_retention_states_adaptive_batch_size_chk'
  ) THEN
    ALTER TABLE "asset_price_snapshot_retention_states"
      ADD CONSTRAINT "asset_price_snapshot_retention_states_adaptive_batch_size_chk"
      CHECK ("adaptive_batch_size" IS NULL OR "adaptive_batch_size" >= 1);
  END IF;
END $$;
