# Docs Guide

This directory holds policy decisions, contracts, and operational guides that cannot be re-derived from the code. It does not hold implementation-status logs: `current-status.md`, `backend-gate-roadmap.md`, `backend-test-coverage-matrix.md`, `docs-inventory.md`, `v2-backend-contract-alignment-report.md`, `provider-source-eligibility-pre-gate.md`, `provider-evidence-capture.md`, and `docs/archive/` were removed because they were narrative snapshots of implementation progress. To check current implementation status, read the relevant controller/service source directly alongside the matching `docs/*-api-contract.md`.

First compare current implementation, tests and migrations with explicit current product policy. Investigate conflicts; neither code nor an old document silently overrides an intentional policy. Then use this directory in this order:

1. API contracts — the request/response contract for each surface:
   - `docs/launch-season0-operations.md` — season0 preparation, explicit arm/cutover, development suspension/visibility, allowlisted test cleanup; production apply requires separate approval
   - `docs/season-schedule-operations.md` — season-mode regular seasons (not general-mode seasons) via `prepare-season`/`reschedule-season`, KST operating days with an explicit exclusive end or the default midnight boundary, dry run → approved apply → existing lifecycle activation
   - `docs/launch-season0-readiness-2026-10-21.md` — season0 pre-launch follow-up: CI failure classification, production ranking-scheduler state (read-only), cleanup/worker-drain limits, approvals still required
   - `docs/auth-api-contract.md`
   - `docs/account-deletion-contract.md` — 2026-10-18: self-service account deletion (app password / web email proof), one-transaction purge, anonymous settled final results, receipts and status, durable profile image cleanup, web page requirements for nanghwa.com
   - `docs/data-retention.md` — 2026-10-21: automatic deletion of refresh sessions (90 days after they end), operator audit logs (1 year) and support inquiries (3 years after the answer or filing); settings, batching, first-deploy irreversible deletion, retention already enforced elsewhere
   - `docs/friends-api-contract.md`
   - `docs/friend-league-contract.md` — 2027-01-01: friend leagues (two weeks of returns from the existing time-weighted index, carried over a general reset), standings every 5 minutes, KST-midnight rounds and stored results, the league chat (HTTP + the `friend_league` socket channel, 60 days), shared trades read by the server, invitations by link/code/friend with the public link page, reports, member blocks shared with the community, lock order, retention and account deletion
   - `docs/fx-api-contract.md`
   - `docs/orders-api-contract.md` — includes the per-order realized PnL of Spot SELL fills (`orders.realized_pnl`, 2026-11-06): stored with the fill, NULL ≠ 0, no backfill, migration lock_timeout/P3009 recovery
   - `docs/assets-api-contract.md`
   - `docs/home-api-contract.md`
   - `docs/ranking-api-contract.md`
   - `docs/season-final-ranking-eligibility.md` — season final-ranking eligibility (2026-12-30: 3 instruments with 5% of the starting assets each; older seasons keep instruments + turnover): calculation, FX evidence, settlement, `GET /ranking/qualification`, DB guards
   - `docs/wallets-api-contract.md`
   - `docs/wallet-transfers-api-contract.md` — Spot cash provenance, internal USD transfers and atomic Securities FX + Crypto transfer
   - `docs/positions-api-contract.md`
   - `docs/futures-api-contract.md` — F1/F2/F3 synthetic USD perpetuals; two-way lifetimes and confirmed leverage changes (2026-11-06); default OFF
   - `docs/futures-last-price-contract.md` — USDⓈ-M Futures Last execution/trigger/final price, ingestion, evidence and retention
   - `docs/futures-limit-entry-contract.md` — new-lifetime Limit entries, collateral reservations and attached TP/SL through the existing execution core
   - `docs/futures-risk-contract.md` — F2 Mark, Cross collateral, maintenance and full liquidation policy
   - `docs/futures-f3-contract.md` — Mark valuation, final Season exit (Futures Last since 2026-10-10), UI and release procedure
   - `docs/conditional-orders-contract.md` — SL/TP Market/Limit exits, OCO and attached Spot/Futures Limit entry; default OFF
   - `docs/conditional-buy-and-loc-contract.md` — Conditional BUY watches (KRX/crypto Spot) and KRX Limit-on-Close with final close evidence; US extension contract; default OFF
   - `docs/conditional-sell-and-loc-sell-contract.md` — SELL conditions, independent stop-loss/take-profit (market only, per-family totals since 2026-10-15) and KRX LOC SELL; default OFF
   - `docs/sell-automation-activation-2026-10-15.md` — activation of Conditional BUY/SELL, TP/SL and LOC BUY/SELL: flags, dependencies, observed production state and the production checks NOT yet performed
   - `docs/pending-order-modification-contract.md` — 2026-11-05: 설정 변경 of every pending order/setting in place (one command, revision + idempotency, reservation re-derivation, evidence floor `revised_at`, append-only `pending_order_modifications`); LOC/child/OCO-protected not modifiable
   - `docs/pending-order-events-contract.md` — 2026-11-05: read-only feed of confirmed fills and met conditions per account (cursor, look-back, trigger-vs-fill rule) for the app's banners; no push coupling
   - `docs/completed-trades-share-contract.md` — 2026-11-06: read-only owner list of completed trades (the 거래 완료 종목 policy) with share-card evidence (completion time, average entry/exit prices, leverage, close kind); general-reset Spot epoch; one trade's result by key including a partial sale or close (2027-01-01); for the app's 수익 공유 card and league chats
   - `docs/independent-tp-sl-entry-plans-contract.md` — 2026-10-16: independent partial stop-loss/take-profit on holdings, Futures positions and pending entries (plans activated by the actual fill), retirement of new OCO registration, automatic 이상/이하 of conditional orders; default OFF
   - `docs/futures-f31-contract.md` — user fill counts, immutable final reads, endAt cutoff and Mark retention
   - `docs/records-api-contract.md`
   - `docs/rewards-api-contract.md`
   - `docs/beginner-mode.md` — beginner account (always available to all authenticated users), funding/TWR, ten optional learning quests, unrestricted trading from account creation, and UI/API compatibility contract
   - `docs/trading-accounts-api-contract.md`
   - `docs/trading-account-finance-api-contract.md`
   - `docs/trading-account-orders-api-contract.md`
   - `docs/general-season-contract.md` — 2026-12-25: general-mode seasons (`general_seasons`, NOT the season-mode `seasons`): states, operator approval, the member's own entry after the start (carry over / reset) and the trade gate before it, free reset, season return vs personal return, ranking/tier, settlement, `/api/v1/general-seasons/*`, end of ad funding, CLI for official and development seasons; no approved season = general mode unchanged
   - `docs/local-season-test.md` — 2026-12-25: local-only development-season test (`pnpm local:season …`): environment pinned to the Docker DB/Redis, ten Binance coins, nine test accounts, automatic carry-over entry; not a product feature
   - `docs/general-account-and-ad-rewards-api-contract.md`
   - `docs/operator-api-contract.md`
   - `docs/app-release-contract.md` — 2026-11-05: public store-release manifest (operator-set env per platform) for the app's update notice; nothing set = no notice
   - `docs/push-notifications-contract.md` — 2026-10-17: Expo push for 8 switches (friend leagues since 2027-01-01) derived from committed rows (outbox, Ops lease, receipts), device/preference APIs, operator-published important notices, app permission/registration/tap rules; default OFF
   - `docs/market-favorites-contract.md` — 2026-12-24: per-member starred stocks, Spot coins and Futures contracts (shared by every trading account), idempotent PUT/DELETE, and the `favoritesOnly` asset list applied to the public sort snapshot before paging
   - `docs/community-api-contract.md` — 2026-11-07: one community for every mode (free/theory + computed HOT), posts/comments/likes, up to 4 server-validated JPEG photos, one asset tag, per-item public or anonymous authors (익명N, 글쓴이; the real author only in operator responses), batch tier display, link blocking, rate limits, rules consent, operator removal and a community-only restriction (separate from `users.status`) with audit, photo lease cleanup, retention (30 days / 1 year), account deletion (posts deleted, comments elsewhere kept as 탈퇴계정, ongoing restriction carried over to a re-signup by email hash)
   - `docs/tiingo-us-equity-official.md` — Tiingo as the official US provider (2026-10-17): collector lease, stored reference prices, `US_STOCK_PRICE_PROVIDER` switch, stored Tiingo candles, US LOC, activation runbook and rollback; default OFF
   - `docs/tiingo-us-equity-trial.md` — Tiingo US-equity trial: display-only, memory-only prices/candles/estimated quote; default OFF
   - `docs/usd-krw-rate-system.md` — USD/KRW rate system (2026-12-26): Tiingo FX Interbank primary, Korea EXIM daily-notice backup, FX market closures, outage/recovery limits, past-instant rule, admin diagnostics, activation and rollback; `TIINGO_FX_ENABLED` default OFF
   - `docs/us-extended-hours.md` — US pre-market/after-hours (2026-11-10): separate stored source name, display/live-valuation selection, extended-hours limit fills (path A) and matcher USD/KRW preparation, two switches default OFF, activation order and token-free diagnostics
2. `docs/policy-decisions.md` — freshness thresholds, execute repricing/maxChangeBps, source-type priority, crypto USD settlement, and final provider selection, each with a one-line rationale. This is the policy source of truth; it replaces `realtime-execution-policy.md`, `asset-price-freshness-policy.md`, `crypto-usd-settlement-policy-update.md`, and `provider-final-selection-readiness-recheck.md`.
3. `docs/trading-modes-and-accounts.md` — season/general investment-mode and
   TradingAccount scope rules, general account funding/TWR, shared
   market/limit orders and positions, account-scoped frontend behavior,
   integrity/repair boundaries, and the remaining exclusions (general
   ranking/rewards and a real ad-provider adapter). Required account scope and
   removal of legacy financial participant scope are complete in the
   `20260910120000` / `20260911120000` migrations; older transition sections are historical. General KRW↔USD FX is implemented through the shared
   account-scoped FX core.
4. [KOSCOM domestic provider](koscom-market-data.md) — current domestic collection, environment, candle preservation, and live verification.
   - [Long-range 4h candles](long-range-4h-candles.md) — 180-day completed 4h history for KRX (verified KOSCOM 10-minute), Binance Spot and USDⓈ-M contracts; backfill, upkeep jobs, rollout and rollback. The fixed stock universe (70 KRX + 100 US since 2026-10-17; the first-phase 40 keep their IDs) is seeded from code; only the 25 first-phase US symbols remain in the KIS runtime watchlist.
5. `docs/provider-ingestion-foundation.md` — how provider ingestion is configured and operated (env vars, operator commands, per-provider request/response mapping). The fixed stock universe (70 KRX + 100 US since the 2026-10-17 expansion) lives in code at `src/providers/kis/kis-fixed-asset-universe.ts` (seed with `pnpm tsx scripts/seed-kis-fixed-asset-universe.ts`), not in a doc.
   - `docs/binance-rest-limits.md` — shared REST cooldown, admission budget, Redis requirement and approved recovery procedure.
5. `docs/scheduler-ops-foundation.md` — scheduler/ops contracts: flags default off; enabled scheduled jobs execute with `dryRun=false`. PostgreSQL lease renewal/loss and safe work boundaries are described there.
   - `docs/database-operations-monitoring.md` — disk usage, Futures Mark freshness and retention failure/backlog signals: `/readiness` reasons, log events, and the operator setup needed to deliver alerts.
   - `docs/asset-price-snapshot-retention-operations.md` — 2026-12-30: 48-hour price snapshot retention in production (Korean): environment variables, normal and boosted pace, deploy order, checks, stalled assets, stop criteria, rollback, backup.
   - `docs/crypto-order-book-history-contract.md` — 2026-10-16: display-only 60 s history of the Binance Spot / USDⓈ-M 10-level books, 14-day retention, flags (default OFF) and diagnostics
   - `docs/binance-crypto-100-2026-ytd.md` — 2026-10-16: 2026 YTD research and selection of the Spot 100 / USDⓈ-M 100 catalogs, registration order and rollback
6. `docs/batch-job-foundation.md` — batch job foundation for daily snapshot/ranking/cycle/settlement/final-tier/reward-grant jobs.
7. `docs/ranking-backfill-runbook.md` — migration/backfill runbook for ranking tie-breakers.
8. `docs/operator-api-contract.md` — admin/operator authorization, account management, and audit foundation.
9. `docs/codex-rulepack.md` — coding rulepack for Codex/agent work in this repo.
10. `docs/provider-fixtures/` — test fixtures referenced by provider tests.

For admin diagnostics, [the common policy](../README.md#admin-diagnostic-policy)
is canonical for Diagnostic Triage Sufficiency, access, redaction and observation
boundaries. Provider, finance/orders and scheduler contracts below it own their
domain evidence and permitted reads; they do not redefine the common policy.
HANDOVER records intent/history. HTTP admin diagnostics, client runtime facts and
internal Ops summaries retain their separate payload and authorization contracts.

Historical HANDOVER/investigation records and explicitly historical migration sections preserve past evidence, not current authority. For orders/FX use the account-scoped contracts above, for lock ordering and fee pinning use `orders-api-contract.md` / current `policy-decisions.md`, and for ownership use the current section of `trading-modes-and-accounts.md`.

[Execution Realism System](execution-realism-system.md) defines the internal,
Provider-independent liquidity assessment contract and its B1/B2 boundary.
B1 remains pure assessment. B2-1 implements terminal market partial-fill
persistence/API/UX and a tested financial seam. Production ERS remains inactive
until B2-2 supplies and registers a trusted execution evidence adapter.

Read-only/quote source metadata is exposed as backward-compatible optional fields such as `rateSource`, `priceSource`, `assetPriceSource`, `fxRateSource`, and live valuation `sourceSummary`. Daily snapshot batch results include public-safe aggregate `sourceSummary`/fallback information in `batch_job_runs.resultPayloadJson`. These fields contain public-safe source type/name/snapshot/timing/fallback reasons only; raw provider payloads and secrets remain excluded.
