# Scheduler / Ops Foundation

Status: implemented foundation, disabled by default.

## Futures Mark retention (F3.1)

`futures_mark_retention` uses a dedicated 60-second interval and the existing
OpsJobLock/OpsJobRun services. Its generic scheduler map is deliberately disabled
to avoid two scheduling owners. Enablement follows Mark ingestion unless
`FUTURES_MARK_RETENTION_ENABLED` is explicitly set. Default unreferenced retention
is 24 hours; batches default to 1000 rows, at most ten per run. Latest rows per
instrument/source and every liquidation-close FK reference remain. Counts,
cutoff and failures are persisted in Ops history. This job never changes financial
settlement or trading mode. Configuration and audit details are in
[F3.1](futures-f31-contract.md).

## Push notifications worker (2026-10-17)

`push_notifications` is a dedicated worker (`PUSH_NOTIFICATIONS_ENABLED`,
default false; interval `PUSH_NOTIFICATIONS_INTERVAL_MS`, default 10 s) under
the Ops lease `push_notifications:current`; its generic scheduler map entry is
disabled. Each tick derives outbox rows from committed source rows, sends due
rows to Expo, resolves receipts (every 60 s) and prunes rows older than 30 days
(hourly). It records one Ops run per minute (or on a failing step) with counts
only. It only reads financial tables and runs outside every financial
transaction. See [push notifications](push-notifications-contract.md).

## Futures Last Price ingestion and retention (2026-10-10)

`FuturesLastPriceIngestion` is a dedicated 1-second service, separate from Mark:
its own `@aggTrade` socket, a batched insert of at most one newest trade per
symbol per second and an in-flight-limited REST re-confirmation (`/fapi/v2/ticker/price`,
weight 2) for symbols without an observation in 3 seconds. It is not an Ops job
and holds no lock; duplicate instances only add observations.
`futures_last_price_retention` mirrors Mark retention (dedicated 60-second
interval, OpsJobLock/OpsJobRun, disabled in the generic scheduler map). It keeps
execution/pin/trigger references, every Season `[endAt-10s, endAt]` window and the
latest row per instrument/source. See the [Futures Last contract](futures-last-price-contract.md).

## Futures F3 integration

The existing jobs/OpsJobLock remain authoritative. F3 adds no scheduler or queue.
Current ranking and daily valuation share instrument Mark reads within a generation;
each capture still requires eligible 5-second evidence. A generation that takes
longer than this window can fail closed and needs a later retry; it cannot extend
freshness to make a large batch succeed. Monitor these failures and batch duration.

Season final settlement pins all required Futures Last end-boundary evidence,
then closes accounts in bounded idempotent transactions before existing final
snapshot/ranking/tier/account-close/settled writes. Existing limit/reservation cleanup
must complete first. F2 liquidation skips ended/settled Seasons and uses the same
lifecycle lock hierarchy. Missing final evidence leaves the Season ended and the
batch retryable. No request-time or provider network I/O is added to financial locks.
See [F3 release and retry procedure](futures-f3-contract.md).

## Scope

This gate adds an internal operations foundation for scheduler ownership, job run audit, and duplicate-run locks.

Implemented:

- Prisma enums: `OpsJobName`, `OpsJobRunStatus`, `OpsJobTrigger`
- Prisma models/tables: `OpsJobRun` / `ops_job_runs`, `OpsJobLock` / `ops_job_locks`
- Internal services: `OpsJobRunService`, `OpsJobLockService`, `OpsJobRunnerService`, `OpsSchedulerService`
- App readiness endpoint: `GET /readiness`
- Non-secret scheduler env defaults in `.env.example`

Not implemented:

- Provider ingestion HTTP trigger API
- Batch HTTP API
- KIS order/account/balance/fill/deposit/withdrawal APIs
- Binance authenticated/order/account/user-data APIs
- Real external trading/account/deposit/withdrawal API
- Scheduler-driven reward-grant writes or automatic reward payment/delivery

Scheduler-based limit-order matching runs as the `limit_order_matching` Ops job
(see its own section below). The older `limit_order_matcher` and
`limit_order_candle_reconciliation` values (and `OpsJobTrigger` `worker`) remain
only because PostgreSQL cannot drop enum values — they belonged to the removed
EVENT-based matching layer and nothing schedules them.

- External payment/point/coupon/gifticon/cash reward delivery

## Job Names

`OpsJobName` values:

- `provider_fx_ingest`
- `provider_binance_ingest`
- `provider_kis_ingest`
- `daily_portfolio_snapshot`
- `season_ranking_generation`
- `season_settlement`
- `reward_marker`
- `limit_order_matching` (scheduler-based limit-order paths A/B; runs on a
  dedicated interval, not the shared tick — see below)
- `market_candle_sync` (scheduled incremental upkeep of the persisted candle
  feeds when `SCHEDULER_MARKET_CANDLE_SYNC_ENABLED=true`; due-checked every
  tick against `SCHEDULER_MARKET_CANDLE_SYNC_INTERVAL_SECONDS`, default 600.
  Runs the SAME checkpointed job the operator API triggers with
  `mode=incremental` for all active assets and feeds; an in-process guard
  skips ticks while the previous sync is still running, and cross-instance
  exclusion stays the Ops DB job lock. Unlike the provider snapshot jobs, a
  FAILED run waits out the full interval instead of retrying next tick — one
  transient provider error on any asset/feed marks the whole run failed, and
  per-tick retries would hammer the shared KIS budget. See
  [`candle-live-operations.md`](candle-live-operations.md) for the baseline
  seeding this maintains.)
- `market_candle_long_sync` (opt-in `SCHEDULER_MARKET_CANDLE_LONG_SYNC_ENABLED`,
  interval `SCHEDULER_MARKET_CANDLE_LONG_SYNC_INTERVAL_SECONDS`, default 900;
  `SCHEDULER_MARKET_CANDLE_LONG_SYNC_MARKETS=spot,krx`): incremental upkeep of
  the completed long-range 4h history; runs after `market_candle_sync` in the
  same tick. Shares its Ops lock with the `candle:long-backfill` operator
  command. See [`long-range-4h-candles.md`](long-range-4h-candles.md).)
- `futures_candle_sync` (opt-in `SCHEDULER_FUTURES_CANDLE_SYNC_ENABLED`,
  interval `SCHEDULER_FUTURES_CANDLE_SYNC_INTERVAL_SECONDS`, default 60):
  USDⓈ-M contract 4h klines incl. the provisional bucket, written only to
  `futures_market_candles`; independent of Futures Last/Mark ingestion.
- `limit_order_matcher` (vestigial; the removed event layer used it — never scheduled)

`provider_fx_ingest`, `provider_binance_ingest`, and `provider_kis_ingest` call the existing provider ingestion services through ops locks and write real provider snapshots when provider env is enabled.

`reward_marker` remains recorded as `skipped` with `NOT_IMPLEMENTED` by the internal runner in this gate. This must not be interpreted as completed reward business automation.

`daily_portfolio_snapshot` can call the existing `DailyPortfolioSnapshotJobService` through the internal runner. It supports `dryRun`, job lock, and ops audit. The existing batch service still owns actual snapshot creation rules and idempotency.

### Home daily history automation

`SCHEDULER_DAILY_SNAPSHOT_ENABLED=true` enables the existing scheduler and
checks for missing season and general daily snapshots on every shared tick
(default 60 seconds). Each scope uses Prisma `findFirst` with a
`dailyPortfolioSnapshots: { none: { snapshotDate } }` relation filter and selects
only one ID. General targets are active/suspended general accounts; season
targets are active participants in the selected season. No full target list is
loaded by preflight. A completed scope creates no UUID, Ops run, or Batch run
and never enters its writer. No new scheduler or database enum is needed: both
use the existing `daily_portfolio_snapshot` Ops name, with distinct
season/general lock keys.
`SCHEDULER_DAILY_SNAPSHOT_SEASON_ID` is an optional season filter; without it,
all active seasons within `startAt <= now < endAt` are selected, matching the
current ranking season-selection policy. General accounts run even if there
are no active seasons or the optional season filter matches nothing.

Only a scope with missing work starts an attempt with a fresh batch idempotency
key. Writers load existing snapshot target IDs for their target list/date in one
`findMany`, then skip existing targets using a Set before valuation (and before
general account transactions). The existing
account/date and participant/date unique constraints preserve the first daily
row. This also picks up later joins/new accounts and retries valuation failures
on the next tick. Manual batch date keys and dry-run semantics stay unchanged.
Partial account failures are visible as failed Ops runs with batch results.
Preflight is a read-only hint, not a lock: concurrent dispatch can still create
an Ops attempt if another process finishes after the read. Existing Ops locks,
snapshot unique constraints, and P2002 handling remain the race protection;
a general conflict still rolls back its companion EquitySnapshot transaction.
Scheduled writers check the actual capture date in `SCHEDULER_TIMEZONE`
(default `Asia/Seoul`); work crossing midnight is deferred to the next tick,
never stamped onto yesterday. Missing historical dates are never backfilled.
Season ranking dates do not follow `SCHEDULER_TIMEZONE`: the live ranking's
`rankingDate` and the scheduled settlement's `settlementDate` are always the
Asia/Seoul date (see policy-decisions). Keep the default `Asia/Seoul` so daily
snapshot dates and ranking dates share one meaning.

With S selected active seasons and no missing snapshots, the daily dispatch
per tick performs S + 2 read queries: general preflight, active season lookup,
and S season preflights. There are no daily Ops/Batch rows, valuations, or full
account/participant lists loaded. Database existence-check cost still depends
on target cardinality and the query plan; this is not a constant-time cache.

The flag defaults to false. After deploying this code, enable it in the service
environment and restart/redeploy the backend. The first eligible tick records
today's real valuation; it cannot restore missing past history. Home explicit
daily reads remain DailyPortfolioSnapshot-only; ranking, settlement valuation,
and Portfolio's non-daily fallback are unchanged.

## Run Audit

`OpsJobRun` records:

- `jobName`
- `status`: `running`, `succeeded`, `failed`, `skipped`, `locked`
- `trigger`: `scheduler`, `operator`, `manual_script`, `test`, `worker`

`worker` identified a dedicated long-running process in the removed
limit-order matching layer; it is vestigial and no current job records it.

- `requestedBy`
- `startedAt`, `finishedAt`, `durationMs`
- `lockKey`, `idempotencyKey`
- `dryRun`, `attempt`, `maxAttempts`
- `errorCode`, `errorMessage`
- `resultJson`, `metadataJson`

`resultJson` and `metadataJson` pass through ops redaction before storage. Secret-like keys, authorization values, database URLs, raw provider payload keys, approval keys, access tokens, refresh tokens, app keys, app secrets, and token-like fields are redacted.

Raw provider payloads and secret env values must not be stored in ops audit rows.
Generic success/dry-run/skipped/locked result and metadata messages preserve normal
operational meaning through `sanitizeOpsJson`. Failed result payloads use
`sanitizeOpsFailureJson`: unreviewed failure-message text becomes fixed safe copy.
Explicit error/failure subtrees and errorMessage fields are failure surfaces even
inside otherwise successful results. Do not put caught raw exception prose into
ordinary success metadata; project it through the failure boundary.
`projectOpsFailure` accepts declared domain HTTP codes, explicit caller fallback
codes, and observed allowlisted infrastructure causes. Arbitrary plain-object/SDK
codes are not trusted. `recordFailed.errorCode` is a caller-declared code, not an
exception object passthrough. Both projections retain secret/payload redaction,
Error classification and depth/count/string/total-size bounds; permitted scoped
identifiers and numeric Ops facts remain unchanged. Batch persistence follows the
same separation.
Key casing and separators (snake/kebab/dotted/spaced/camel/Pascal) do not change
redaction. This storage boundary is independent of the admin-only HTTP diagnostic
gate; it does not grant operators access to admin diagnostics.

## Lock Policy

`OpsJobLock` is keyed by unique `lockKey`.

Lock behavior:

- No existing active lock: acquire.
- Existing unexpired unreleased lock: return locked and record an `OpsJobRun` with status `locked`.
- Existing expired or released lock: takeover is allowed.
- Success/failure releases the lock by `lockKey + ownerId`.
- Lock TTL defaults to `SCHEDULER_LOCK_TTL_SECONDS=600`.
- Long jobs opt into renewal at TTL/3. Extension requires the unexpired current owner; release also requires ownerId, so an old worker cannot release a successor lock.
- The runner tracks a local deadline. Deadline expiry, false extension or renewal DB error permanently loses ownership, aborts its signal and records `success=false`, `OPS_JOB_LOCK_LOST` / failed Ops run. A late renewal response cannot revive ownership.
- Binance/KIS ingestion, matching, ranking/settlement, general/season daily snapshots, lifecycle and candle retention/sync/reconciliation use existing callbacks or AbortSignal at safe work boundaries. FX ingestion also checks ownership between providers.
- Lifecycle checks ownership before its status transaction and before ended-season reservation cleanup. Cleanup checks before each bounded selection (default 100) and again before its transaction. A transaction already started may finish/rollback atomically; lease loss prevents the next batch. The next normal tick processes leftovers even if no season transitioned.
- These are scheduling boundaries, not financial correctness locks: Order row locks, atomic reservation release+cancel, idempotency and settlement reservation checks remain required.

Default lock keys:

- `provider_fx_ingest:usd_krw`
- `provider_binance_ingest:prices`
- `provider_kis_ingest:websocket_trade` for one-shot/debug KIS WebSocket ingestion
- `provider_kis_ingest:rest_current_price` when `KIS_PRICE_INGESTION_MODE=rest_current_price`
- `daily_portfolio_snapshot:{seasonId}:{date}`
- `season_ranking_generation:current`
- `season_lifecycle_transition:current`
- `season_settlement:ended`
- `reward_marker`
- `general_season_cycle:current` — general-mode seasons; own 30 s worker, NOT behind `SCHEDULER_ENABLED`. It only acts on operator-approved seasons and costs one read otherwise ([contract](general-season-contract.md) §12)

## Scheduler Env

All scheduler flags are disabled by default:

```env
SCHEDULER_ENABLED=false
SCHEDULER_TIMEZONE=Asia/Seoul
SCHEDULER_PROVIDER_FX_ENABLED=false
SCHEDULER_PROVIDER_BINANCE_ENABLED=false
SCHEDULER_PROVIDER_KIS_ENABLED=false
SCHEDULER_DAILY_SNAPSHOT_ENABLED=false
SCHEDULER_RANKING_ENABLED=false
SCHEDULER_SEASON_LIFECYCLE_ENABLED=false
SCHEDULER_SETTLEMENT_ENABLED=false
SCHEDULER_REWARD_MARKER_ENABLED=false
SCHEDULER_TICK_INTERVAL_MS=60000
SCHEDULER_PROVIDER_FX_INTERVAL_SECONDS=3600
SCHEDULER_PROVIDER_BINANCE_INTERVAL_SECONDS=60
SCHEDULER_PROVIDER_KIS_INTERVAL_SECONDS=60
SCHEDULER_PROVIDER_INGESTION_RUN_ON_STARTUP=false
SCHEDULER_PROVIDER_TARGET_SOURCE=merged
SCHEDULER_PROVIDER_KIS_MAX_SNAPSHOTS=500
KIS_PRICE_INGESTION_MODE=websocket_trade
SCHEDULER_LOCK_TTL_SECONDS=600
SCHEDULER_MAX_ATTEMPTS=1
ENABLE_PROVIDER_KIS_SCHEDULER=false
PROVIDER_INGESTION_MAX_SNAPSHOTS=500
```

No secret scheduler env is introduced.

`SCHEDULER_TICK_INTERVAL_MS` is non-secret and defaults to `60000`.

The interval is registered when `SCHEDULER_ENABLED=true` or an enabling job flag
(including daily snapshots) is true. `SCHEDULER_ENABLED=false` is not a global
kill switch for those flags. When enabled, individual job flags decide which
internal runner methods are called. The foundation uses the existing internal
`setInterval` shell without adding package dependencies.

To run current ranking automation in production, enable at least one ranking scheduler flag in the deployment environment. Recommended production example:

```env
SCHEDULER_ENABLED=true
SCHEDULER_RANKING_ENABLED=true
SCHEDULER_TICK_INTERVAL_MS=60000
SCHEDULER_LOCK_TTL_SECONDS=600
SCHEDULER_MAX_ATTEMPTS=1
```

The minimal accepted alias is:

```env
ENABLE_RANKING_SCHEDULER=true
```

If the ranking scheduler is not enabled, current ranking automatic refresh and 5-minute scheduled equity snapshot creation do not run. Ranking refresh runs every 1-minute scheduler tick when enabled, and scheduled equity snapshots are created from that ranking tick only on 5-minute buckets.

Enabled scheduler calls use ops locks and `dryRun=false` for jobs whose backend automation is implemented. Current ranking refresh runs every `SCHEDULER_TICK_INTERVAL_MS` tick, which defaults to 1 minute, and scheduled equity snapshots are created only on 5-minute buckets with duplicate-bucket protection. Reward marker jobs remain skipped/not implemented unless a later gate opens them.

Provider ingestion scheduler flags and reward marker scheduler flags are separate gates and must not be confused with ranking automation. Scheduler env changes do not alter the `/api/v1` contract and do not add `/api/v2`.

## Provider Scheduler

Provider ingestion is disabled by default and can be enabled per provider:

```env
SCHEDULER_ENABLED=true
SCHEDULER_PROVIDER_FX_ENABLED=true
SCHEDULER_PROVIDER_BINANCE_ENABLED=true
SCHEDULER_PROVIDER_KIS_ENABLED=false

SCHEDULER_TICK_INTERVAL_MS=60000

SCHEDULER_PROVIDER_FX_INTERVAL_SECONDS=3600
SCHEDULER_PROVIDER_BINANCE_INTERVAL_SECONDS=60

SCHEDULER_PROVIDER_INGESTION_RUN_ON_STARTUP=true
SCHEDULER_PROVIDER_TARGET_SOURCE=merged

PROVIDER_INGESTION_ENABLED=true
```

Provider intervals are checked before each scheduler tick calls a provider runner. The due check uses the latest persisted `ops_job_runs` row for the provider job and does not create a skipped row when the interval is not due. A failed provider run is eligible to retry on the next tick. The defaults are FX every 3600 seconds, Binance every 60 seconds, and KIS every 60 seconds.

`SCHEDULER_PROVIDER_INGESTION_RUN_ON_STARTUP=true` queues a one-time asynchronous startup run for enabled provider jobs only. It does not run season lifecycle, settlement, ranking, daily snapshot, or reward jobs. Provider ops locks still prevent duplicate execution. After the startup provider jobs finish, the scheduler runs a non-fatal market snapshot health check and emits a public-safe console warning if active asset coverage is still unavailable.

`SCHEDULER_PROVIDER_TARGET_SOURCE` controls provider price targets:

- `active_assets`: only active DB assets are used.
- `env`: only provider env watchlists are used.
- `merged`: env watchlists plus active DB assets are combined without duplicates. This is the default.

Active asset target rules:

- Binance: active `crypto` assets with `market=BINANCE` and `currencyCode=USD`; `BTC` becomes `BTCUSDT`, while `BTCUSDT` stays `BTCUSDT`.
- KIS domestic: active `domestic_stock` assets with `currencyCode=KRW` and market `KRX`, `KOSPI`, `KOSDAQ`, or `KONEX`; only 6-digit numeric symbols are sent.
- KIS US: active `us_stock` assets with `currencyCode=USD` and market `NAS`, `NASDAQ`, `NYS`, or `NYSE`; symbols are sent without embedding secrets or account data.

KIS real-time prices are not owned by the scheduler. Enable `KIS_WEBSOCKET_STREAMING_ENABLED=true` for the long-lived stream service. KIS scheduler enablement (`SCHEDULER_PROVIDER_KIS_ENABLED=true` or `ENABLE_PROVIDER_KIS_SCHEDULER=true`) remains available for fallback/manual/debug one-shot ingestion only. `KIS_PRICE_INGESTION_MODE=websocket_trade` runs `KisWebSocketClient.runTradePriceIngestion(...)` for a bounded one-shot run; `rest_current_price` uses the existing KIS REST current-price ingestion. Both scheduler modes use `maxSnapshots` from `SCHEDULER_PROVIDER_KIS_MAX_SNAPSHOTS`, then `PROVIDER_INGESTION_MAX_SNAPSHOTS`, then the safe default `500`.

Before a one-shot KIS call, the runner partitions targets with the shared market calendar. KRX closed/US open collects only US; US closed/KRX open collects only KRX; both closed records `MARKET_CLOSED_EXPECTED_NO_DATA` without a provider call. Missing calendar coverage records `MARKET_CALENDAR_COVERAGE_MISSING` as degraded and is never guessed open. Binance crypto and FX jobs are independent of stock holidays.

Stock candle reconciliation is due at the actual session close plus grace. Weekly targets are selected on the week's last real session rather than by Friday weekday, and a full-day holiday produces no market reconciliation. The legacy configured local `time` remains configuration-compatible but does not override the audited session close.

The reconciliation scheduler distinguishes a scheduled empty day from missing calendar data: weekends and full-day holidays are expected no-data and skip silently, while a date in a year with no calendar dataset is `MARKET_CALENDAR_COVERAGE_MISSING` — the provider job is still not run (fail closed), but a structured warning with that reason is emitted once per market per local business date (startup catch-up always emits it) instead of being silently absorbed into "market closed". Startup catch-up also skips full-day holidays. Crypto reconciliation is independent of the stock calendar in both cases.

Provider env required before real runs:

- FX: `KOREA_EXIM_EXCHANGE_ENABLED`, `KOREA_EXIM_EXCHANGE_AUTH_KEY`, `KOREA_EXIM_EXCHANGE_BASE_URL`, `KOREA_EXIM_EXCHANGE_DATA`, `KOREA_EXIM_EXCHANGE_LOOKBACK_DAYS`, or ExchangeRate-API env `EXCHANGE_RATE_API_ENABLED`, `EXCHANGE_RATE_API_KEY`, `EXCHANGE_RATE_API_BASE_URL`.
- Binance: `BINANCE_PUBLIC_MARKET_DATA_ENABLED`, `BINANCE_REST_BASE_URL`, `BINANCE_CRYPTO_SYMBOLS`, `BINANCE_CRYPTO_USDT_AS_USD_EQUIVALENT`.
- KIS long-lived WebSocket streaming: `PROVIDER_INGESTION_ENABLED`, `KIS_MARKET_DATA_ENABLED`, `KIS_APP_KEY`, `KIS_APP_SECRET`, `KIS_REST_BASE_URL` for `/oauth2/Approval`, `KIS_WS_BASE_URL` for the WebSocket connection, `KIS_WEBSOCKET_STREAMING_ENABLED=true`, `KIS_DOMESTIC_SYMBOLS`, `KIS_US_SYMBOLS`, and optional `KIS_WS_CUSTTYPE`, `KIS_WS_DOMESTIC_TR_ID`, `KIS_WS_OVERSEAS_DELAYED_TR_ID`, `KIS_WS_SNAPSHOT_THROTTLE_MS`, `KIS_WEBSOCKET_STREAMING_RECONNECT_MIN_MS`, `KIS_WEBSOCKET_STREAMING_RECONNECT_MAX_MS`, `KIS_WEBSOCKET_STREAMING_HEARTBEAT_TIMEOUT_MS`, and `KIS_WS_ALLOW_US_DELAYED`.
- KIS one-shot WebSocket scheduler/debug mode: same KIS WebSocket env plus `KIS_WS_MAX_RUNTIME_MS`.
- KIS REST fallback mode: `KIS_MARKET_DATA_ENABLED`, `KIS_REST_BASE_URL`, `KIS_APP_KEY`, `KIS_APP_SECRET`, `KIS_DOMESTIC_SYMBOLS`, `KIS_US_SYMBOLS`, plus optional REST path/TR id overrides `KIS_REST_DOMESTIC_CURRENT_PRICE_PATH`, `KIS_REST_DOMESTIC_CURRENT_PRICE_TR_ID`, `KIS_REST_US_CURRENT_PRICE_PATH`, and `KIS_REST_US_CURRENT_PRICE_TR_ID`.

Provider failures are recorded in `ops_job_runs` as `failed` by the runner where possible. One provider failure does not prevent the scheduler from attempting other enabled provider jobs in the same tick. Result and metadata JSON are sanitized before storage; provider tokens, app keys, app secrets, API keys, JWT secrets, database URLs, access tokens, and refresh tokens must not be logged or stored in ops audit JSON.

Display/read APIs use a wider freshness window than execute paths so a 60-second scheduler interval does not immediately produce stale UI data. Defaults are:

- Display asset price: `PROVIDER_ASSET_PRICE_DISPLAY_FRESHNESS_SECONDS=300`
- Display USD/KRW FX: `PROVIDER_FX_RATE_DISPLAY_FRESHNESS_SECONDS=7200`
- Quote asset price: `PROVIDER_ASSET_PRICE_QUOTE_FRESHNESS_SECONDS=60`
- Quote USD/KRW FX: `PROVIDER_FX_RATE_QUOTE_FRESHNESS_SECONDS=300`
- Execute asset price remains 10 seconds.
- Execute USD/KRW FX remains 60 seconds.

The display window applies to assets with price, Home, positions, and live portfolio valuation. Orders/FX execute still require fresh provider snapshots and do not fall back to relaxed display freshness.

To resolve local "market data preparing" states:

```bash
cd backend
pnpm dev:open-season
pnpm dev:ensure-market-snapshots --operator-email <operator@example.com>
```

## Production TODO

- Decide whether provider scheduling should stay in the API server process or move to a dedicated provider worker.
- Confirm provider rate limits for Binance, Korea EXIM, ExchangeRate-API, and KIS against the chosen intervals and watchlists.
- Connect provider failure alerting to Slack, Sentry, or the production incident channel.
- Remove the always-open development season and apply the KST Monday 09:00 through next Friday 09:00 season policy.

## Real DB Lock Smoke

`OPS_JOB_LOCK_DB_SMOKE=1 pnpm test -- ops-job-lock.integration.spec.ts` runs an opt-in PostgreSQL smoke for `OpsJobLockService`.

Coverage:

- Same `lockKey` concurrent acquire attempts produce exactly one `acquired=true`.
- An active unexpired lock blocks a second acquire.
- An expired lock can be taken over.
- Release by `lockKey + ownerId` allows reacquire.
- Real two-client lease tests cover renewal, expiry/takeover, DB renewal error, old-owner release protection and next-unit stop. Lifecycle tests additionally cover 102 buy/sell reservations, first-batch commit after lease loss, failed Ops audit and successor self-healing.

The smoke is disabled by default because it must run only against an explicit test database. Default `pnpm test` records the disabled reason and does not touch a real DB.

## Readiness

`GET /readiness` performs only a lightweight database query and returns public-safe app/database/scheduler status. It does not call ExchangeRate-API, Binance, KIS, or any external provider.

The operator market-session override runtime is reported additively via `data.marketSessionOverride` (`mode`, `state`, `loaded`, `loadedAt`, `lastRefreshFailedAt`, `activeOverrideCount`) and these structured reasons; the check reads only in-process loader state (no extra DB query):

- `MARKET_SESSION_OVERRIDE_NOT_LOADED` — the first override snapshot load has not completed yet. Stock calendars are fail-closed (`calendar_unavailable`), so the stock calendar is NOT ready even when static year coverage is complete; readiness is `degraded`.
- `MARKET_SESSION_OVERRIDE_UNAVAILABLE` — the cold-start load failed and no load has succeeded since. Same fail-closed effect; `degraded`.
- `MARKET_SESSION_OVERRIDE_LAST_KNOWN_GOOD` — a snapshot was loaded but the most recent refresh failed. The last successful ("last-known-good") snapshot keeps serving stock-session decisions, so the service stays up and is only `degraded`, never `unavailable`, until polling recovers.

Crypto paths never depend on this state in any of the three cases.

`GET /health` and `GET /health/db` remain backward-compatible.

## Closed Boundaries

The scheduler foundation does not open provider_api source eligibility for ranking, settlement, final result, reward final tier, or reward fulfillment.

The scheduler foundation does not expose HTTP trigger APIs. Internal runner methods are for service-level wiring and future gates only.

The scheduler foundation does not create provider ingestion HTTP trigger APIs, batch HTTP APIs, scheduler reward automation, external reward APIs, real trading/account APIs, KIS order/account/balance/fill/deposit/withdrawal APIs, or Binance authenticated order/account/user-data APIs.

## Next Gates

- Scheduler job implementation hardening for currently skipped placeholders
- Scheduler Production Ownership Gate
- Reward Policy / Reward Catalog Gate
- Deployment/ops runbook and production scheduler ownership gate

## limit_order_matching (scheduler paths A/B)

Ops job `limit_order_matching`, added additively to `OpsJobName`. Default
**off** (`SCHEDULER_LIMIT_ORDER_MATCHING_ENABLED=false`).

- Runs on a DEDICATED `setInterval` inside `OpsSchedulerService`
  (`LIMIT_ORDER_MATCHING_INTERVAL_MS`, default/max 5000ms), NOT the shared 60s
  tick — so lowering it never changes any other job's cadence. A per-process
  guard skips a tick while the previous cycle is still running.
- Single-instance execution is the existing `OpsJobLockService` +
  `ops_job_locks` (lock key `limit_order_matching:current`), NEVER a Redis lock.
- The dedicated tick pre-gates on `hasFillableWork(now)` (does any fillable
  submitted limit order exist) BEFORE acquiring the lock, so an idle system
  produces no `ops_job_runs` rows; a row is written only when there is real
  matching work.
- One cycle: for each asset with fillable submitted limit orders, evaluate path A
  (fresh provider snapshot) then path B (closed 5m candle touch), and fill
  qualifying orders each in its OWN transaction. A `(submittedAt, id)` keyset
  cursor advances across cycles and wraps at EOF. `LIMIT_ORDER_MATCH_BATCH_SIZE`
  bounds fill attempts separately from the scan budget, so nonmatching early
  orders do not starve later candidates. Order errors are isolated; query-level
  failure fails the run.
- `resultJson` carries `assetsScanned / candidatesScanned / ordersConsidered /
  filledPathA / filledPathB / skipped / errors / batchExhausted / scanExhausted`.
  Additive matcher diagnostics preserve candidate narrowing failures, per-order
  Path A / Path B planning reasons, per-asset source-selection/candle exclusions,
  execution attempts by path, execution skip reasons, and safe error category /
  actual execution stage. No-plan, execution skip and execution error are separate.
  Reason vocabularies are fixed (unknown values become `not_observed` or
  `unexpected_error`); failure samples are capped at 10 with a truncation flag,
  and internal sample IDs at 128 characters. Prices, balances, quantities,
  provider bodies and raw exception messages/stacks are never projected.
  The existing runner and `OpsJobRunService.sanitizeOpsJson` persistence path
  remains authoritative; HTTP request `AdminDiagnostic` is a separate surface.
  Diagnostics use only existing reads/outcomes, add no DB/Provider/Redis/history
  I/O, and cannot explain arbitrary orders excluded by the candidate WHERE.
  Lease renewal/loss remains visible through the existing Ops run status and
  `OPS_JOB_LOCK_LOST`; an interrupted cycle does not persist a success summary.
  Cycle-level query/evidence failures still fail the run with `OPS_JOB_FAILED`,
  a fixed message and safe cause metadata; the idle-probe failure log also uses
  safe classification. No raw DB exception is copied through that matcher path.
- Startup validation caps the interval at half the 10s provider execute
  freshness, and warns (not fails) if matching is enabled while
  `LIMIT_ORDER_ENABLED=false` (a legitimate "drain existing orders" state).

Full matching semantics (fill price, first-eligible candle, lookback, season
endAt, lock order, evidence isolation) are in `docs/policy-decisions.md`
(“Limit Order Scheduler Matching”) and `docs/orders-api-contract.md`.

Matcher diagnostic field units:

| Field under `diagnostics` | Meaning |
| --- | --- |
| `candidateRejections.candidate_shape_invalid` | Scanned rows rejected by defensive narrowing; cursor still advances. |
| `planning.noPlan` | Valid scanned candidates with neither execution plan. |
| `planning.pathA` | Per-order `snapshot_selection_failed`, `before_submission`, `limit_not_crossed`, or `trigger_found`. |
| `planning.snapshotSelections` | Once per asset: the existing selector/eligibility reason (e.g. `provider_missing`, `source_name_mismatch`, `captured_at_stale`, `market_closed`, `market_calendar_unavailable`) or `selected`. No policy re-evaluation or source-name dump. |
| `planning.pathB` | Per-order `not_evaluated_path_a_selected`, `calendar_unavailable`, `no_closed_candle_rows`, `all_candle_rows_excluded`, `no_order_eligible_candle`, `no_limit_touch`, or `trigger_found`. |
| `planning.candleEvidence` | Once per asset: calendar-unavailable assets, observed rows and eligible candles, plus `outside_lookback` / `future_evidence` / `malformed_window` / `session_invalid` exclusions. Each rejected row counts under its first failed guard. |
| `planning.candleOrderExclusions` | Per-order candle checks: `before_first_boundary`, `after_season_end`, `limit_not_touched`. Evaluation stops at the first trigger; these are inspected candle/order pairs, not distinct DB rows. |
| `execution.attempts` | Actual transaction attempts by `snapshot` / `candle`; planning reasons alone do not imply execution started. |
| `execution.skipReasons` | Exact existing execution reasons, including uppercase market codes and `fx_evidence_unavailable`; unknown strings become `not_observed`. |
| `execution.errorReasons`, `errorStages`, `errorsByPath` | Allowlisted structured error codes or the existing safe cause category, actual callback stage (or `transaction` for begin/commit), and error path counts. Unobserved stages remain `not_observed`. |
| `samples`, `samplesTruncated` | First 10 candidate/no-plan/skip/error failures in scan order, without success payloads; later failures remain in counts. No-plan samples retain both path decisions and selection reason. |

The legacy top-level counters keep their original semantics. In particular,
`ordersConsidered` counts execution attempts, `skipped` counts execution skips,
and `noPlan` / defensive narrowing do not consume the attempt budget. A filtered
query miss does not prove an upstream row never existed. General and season
orders share this summary contract; per-order transaction validation remains
the authority. Internal diagnostics are visible only through the existing Ops
authorization boundary, never through ordinary order responses.

### Matcher triage sufficiency

Apply [common Diagnostic Triage Sufficiency](../README.md#admin-diagnostic-policy)
to this separate Ops surface: job/candidate scope → planning Path A/B or actual
execution stage → observed counts/reasons/sample → no-plan/skip/safe error category
→ next investigation. Candidate/planning evidence alone must not imply execution
started. Unknown stages/reasons remain `not_observed` or the existing safe
unclassified category; no provider/DB/process root cause is inferred.

Use the existing Ops run status/lock outcome and matcher summary to select
`src/orders/limit-order-matching.service.ts`, the Path A selector, Path B candle
policy/evidence or the execution/reservation service according to the observed
phase. Missing/stale source observations lead to Provider ingestion and Scheduler
configuration/Ops runs; lock loss leads to Ops runner/lease investigation. These
are investigation targets, not additional summary fields or diagnostic actions.
The current counters/samples do not expose HTTP `nextInvestigation` or request IDs.

Preserve the 10-sample/128-character ID limits, fixed reason vocabularies and Ops
sanitizer described above. The HTTP 24 KiB/depth/collection bounds are not a generic
Ops JSON guarantee. No diagnostic I/O, retry, repair or financial policy changes
are introduced; existing Ops access does not expose the admin-only HTTP panel.


## Conditional Orders polling

The dedicated `ConditionalWorker` uses OpsJobLock `conditional_orders:current`,
a 1-second cycle, at most 100 evaluations, and a renewed 30-second lease. The
ordinary scheduler dispatch flag stays false to avoid duplicate scheduling.
Feature OFF pauses trigger/fill but leaves lifecycle cleanup available. See
[Conditional contract](conditional-orders-contract.md) for source, OCO and retry.

## Futures Limit entry polling

`FuturesLimitWorker` uses `futures_limit_matching:current`, a 1-second cycle,
at most 100 evaluations and a renewed 30-second Ops lease. Its indexed cursor
bounds each cycle; ordinary scheduler dispatch stays disabled. ENABLED alone
permits new fills, while lifecycle cleanup continues in REDUCE_ONLY/DISABLED.
The lease reduces duplicate work; existing account/season/wallet PostgreSQL fences
decide the financial winner against cancel, duplicate workers and Season end.
See [Limit Entry v1](futures-limit-entry-contract.md). This reuses Ops and the
Futures execution primitive rather than introducing another queue or engine.
