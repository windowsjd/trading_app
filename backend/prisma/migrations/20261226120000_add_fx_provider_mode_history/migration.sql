-- FX provider mode transition history (2026-12-26, docs/usd-krw-rate-system.md):
-- records when TIINGO_FX_ENABLED changes between true and false for USD/KRW so
-- past-instant valuation and season settlement can distinguish an enabled
-- Tiingo outage from an intentional rollback to legacy providers without
-- modifying any existing financial table or row.
--
-- ADDITIVE ONLY: one standalone table with no foreign keys. Old code ignores
-- it, and an empty table falls back to data-driven inference. Re-runnable.

SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS "fx_provider_mode_history" (
    "id" TEXT NOT NULL,
    "pair" TEXT NOT NULL DEFAULT 'USD/KRW',
    "tiingo_enabled" BOOLEAN NOT NULL,
    "effective_at" TIMESTAMP(3) NOT NULL,
    "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "note" TEXT,

    CONSTRAINT "fx_provider_mode_history_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "fx_provider_mode_history_pair_effective_recorded_idx"
    ON "fx_provider_mode_history"("pair", "effective_at", "recorded_at");

RESET lock_timeout;
