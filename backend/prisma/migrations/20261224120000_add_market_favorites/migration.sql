-- Market favorites (2026-12-24, docs/market-favorites-contract.md): the
-- products a member starred in the market, one row per member and product.
--
-- ADDITIVE ONLY: one new table with three foreign keys. No existing row,
-- column, constraint or index changes, and nothing financial reads or writes
-- it. Old code ignores the table.
--
-- Re-runnable: every statement is guarded. The foreign keys briefly lock
-- their referenced tables; the lock wait is bounded so a busy row lock fails
-- the deploy (old build keeps serving) instead of queueing traffic behind it.

SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS "market_favorites" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "asset_id" TEXT,
    "futures_instrument_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "market_favorites_pkey" PRIMARY KEY ("id")
);

-- The duplicate guard, and the per-member read.
CREATE UNIQUE INDEX IF NOT EXISTS "market_favorites_user_id_asset_id_key"
    ON "market_favorites"("user_id", "asset_id");

CREATE UNIQUE INDEX IF NOT EXISTS "market_favorites_user_id_futures_instrument_id_key"
    ON "market_favorites"("user_id", "futures_instrument_id");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'market_favorites_one_target_chk'
  ) THEN
    ALTER TABLE "market_favorites"
      ADD CONSTRAINT "market_favorites_one_target_chk"
      CHECK (("asset_id" IS NULL) <> ("futures_instrument_id" IS NULL));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'market_favorites_user_id_fkey'
  ) THEN
    ALTER TABLE "market_favorites"
      ADD CONSTRAINT "market_favorites_user_id_fkey"
      FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'market_favorites_asset_id_fkey'
  ) THEN
    ALTER TABLE "market_favorites"
      ADD CONSTRAINT "market_favorites_asset_id_fkey"
      FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'market_favorites_futures_instrument_id_fkey'
  ) THEN
    ALTER TABLE "market_favorites"
      ADD CONSTRAINT "market_favorites_futures_instrument_id_fkey"
      FOREIGN KEY ("futures_instrument_id") REFERENCES "futures_instruments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
