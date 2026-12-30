# Batch Job Foundation

## Futures F3

Daily/current snapshots include signed fresh Mark Futures UPNL and durable
USD/KRW/component evidence. Spot `cryptoValueKrw` retains its meaning. Historical
component columns remain null; no history backfill is inferred.

Season final settlement now runs `FuturesSeasonSettlementService` after the existing
reservation guard and before final valuations. It pins one Spot price per Season/
instrument at endAt, reuses it on retries, and atomically closes each account's open
lifetimes before publishing any final result. Excluded/non-ranking accounts are
included in this lifecycle step. Dry-run projects final cash without writing pins,
positions or settlement evidence. Missing evidence/collateral integrity fails closed.
The existing no-eligible-participants error is unchanged; it never marks such a
Season settled. [Exact boundaries and release procedure](futures-f3-contract.md).

The existing reservation cleanup also cancels pending Futures Limit entries and
their HOLDING attachments, including entries without attachments, before final
settlement can pass its reservation guard. Pending entries have no Position/UPNL;
they release reserved collateral once and never create a late Season fill.

## Market-aware daily valuation

Daily portfolio snapshot and current-ranking valuation do not stop globally because KRX or US is closed. Each position applies its own market state: a closed stock market may use only the last valid provider price inside its latest completed session; an open stock market and crypto require the normal fresh price. Missing latest-session evidence is a data problem and never silently falls back to an older provider session. Existing eligible `admin_manual` fallback remains unchanged. Season settlement keeps its separate reproducible `Season.endAt` selection policy, and snapshot dates/season dates remain ordinary calendar dates.

Status: implemented foundation with operator-run daily portfolio snapshot, season ranking, daily season cycle, season settlement MVP, final tier assignment MVP, and a reward-grant gate-closed job. Scheduler/Ops foundation now exists separately and is disabled by default.

## Scope

The batch foundation is a common job execution envelope for operator-run work and possible future scheduler-run work. It records job start, finish, result, failure, dry-run mode, request payload, and idempotency state in `batch_job_runs`.

This is not provider ingestion, provider trigger HTTP API, batch HTTP API, production cron business automation, or actual reward/payment/point/delivery/external fulfillment. Settlement and final tier assignment are limited to the operator-run MVP jobs described below. Reward grant is intentionally disabled until a Reward Policy / Catalog gate opens.

## Current Components

- Prisma enum: `BatchJobStatus`
  - `pending`, `running`, `succeeded`, `failed`, `skipped`
- Prisma model/table: `BatchJobRun` / `batch_job_runs`
- Service: `BatchService`
- Business job: `DailyPortfolioSnapshotJobService`
- Business job: `SeasonRankingJobService`
- Orchestration job: `DailySeasonCycleJobService`
- Business job: `SeasonSettlementJobService`
- Business job: `FinalTierAssignmentJobService`
- Business job: `RewardGrantJobService`
- Module: `BatchModule`
- Operator script: `scripts/admin-run-batch-job.ts`

No batch write/run HTTP API exists. The project now has an admin/operator role foundation, but batch job HTTP execution remains a separate gate and users still cannot trigger batch jobs through an API.

Scheduler/Ops foundation is documented in `docs/scheduler-ops-foundation.md`. Its internal daily snapshot runner can call `DailyPortfolioSnapshotJobService` with a job lock and ops audit, but automatic scheduler flags are disabled by default and placeholder jobs are recorded as skipped/not implemented.

## Idempotency Policy

Each run is keyed by `(jobName, idempotencyKey)`.

- A newly accepted job creates a `running` run row.
- A successful handler updates the run to `succeeded` and stores `resultPayloadJson`.
- A failed handler updates the run to `failed`, stores `errorCode` and `errorMessage`, and the caller receives an error. If the handler provides an explicit failure summary, `resultPayloadJson` is also stored; the daily season cycle job uses this for child-step failure summaries.
- If the same `(jobName, idempotencyKey)` already `succeeded`, the handler is not run again and the existing run is returned as deduplicated/skipped.
- If the same key is `running` or `pending`, duplicate execution is blocked.
- If the same key `failed`, retry requires a new `idempotencyKey`.

Current business key examples:

- `daily-portfolio-snapshot:<season-id>:<YYYY-MM-DD>`
- `general-account-daily-snapshot:<YYYY-MM-DD>` (no season id: a general account has no season)
- `season-ranking:<season-id>:<YYYY-MM-DD>`
- `daily-season-cycle:<season-id>:<YYYY-MM-DD>`
- `season-settlement:<season-id>:<YYYY-MM-DD>`
- `final-tier-assignment:<season-id>:<YYYY-MM-DD>`
- `reward-grant:<season-id>` or `reward-grant:<season-id>:<YYYY-MM-DD>` when `--grant-date` is provided

## Operator Script

Supported jobs now:

- `noop`: records the batch run lifecycle only.
- `health-check`: checks DB reachability only.
- `daily-portfolio-snapshot`: creates `daily_portfolio_snapshots` for active participants of one season/date using existing fresh eligible `provider_api` price/FX data first, then existing safe `admin_manual` fallback.
- `general-account-daily-snapshot`: creates one `daily_portfolio_snapshots` row plus one `scheduled` `equity_snapshots` row per ACTIVE or SUSPENDED general account for one date, in a single per-account transaction. Closed general accounts are excluded and never written to. Season accounts are out of scope.
- `season-ranking`: creates `season_rankings` for one season/date from existing `daily_portfolio_snapshots` only.
- `daily-season-cycle`: runs daily portfolio snapshot, then season ranking, for one season/date.
- `season-settlement`: creates final `season_rankings` from existing `daily_portfolio_snapshots` for one ended season/date and transitions the season to `settled`.
- `final-tier-assignment`: assigns `SeasonParticipant.finalRank` and `SeasonParticipant.finalTier` from existing final `season_rankings` for one settled season/date.
- `reward-grant`: records a failed batch run with `REWARD_POLICY_GATE_CLOSED` for both dry-run and non-dry-run. It does not write participant reward markers or reward/badge/trophy rows.

Example:

```bash
pnpm tsx scripts/admin-run-batch-job.ts \
  --job noop \
  --idempotency-key noop:local-check \
  --dry-run \
  --requested-by local-operator \
  --payload-json '{"purpose":"batch-foundation-check"}'
```

The script requires `DATABASE_URL`. `noop` and `health-check` create only `batch_job_runs` rows. `daily-portfolio-snapshot` additionally creates `daily_portfolio_snapshots` only when `--dry-run` is not set and participant valuation is available. `season-ranking` additionally creates daily `season_rankings` only when `--dry-run` is not set and ranking rows do not already exist. `daily-season-cycle` creates its own cycle `batch_job_runs` row and child batch runs for daily snapshot and season ranking. `season-settlement` additionally creates final `season_rankings` and updates the season status to `settled` only when `--dry-run` is not set and settlement prerequisites pass. `final-tier-assignment` updates only `season_participants.final_rank` and `season_participants.final_tier` when `--dry-run` is not set and assignment prerequisites pass. `reward-grant` creates only its `batch_job_runs` failure envelope and zero-count result payload; no participant reward marker or reward/badge/trophy row is written. None of these jobs create provider, FX, asset price, wallet, order, position, payment, point, delivery, or external fulfillment rows outside their stated scope.

Daily snapshot example:

```bash
pnpm tsx scripts/admin-run-batch-job.ts \
  --job daily-portfolio-snapshot \
  --season-id <SEASON_ID> \
  --snapshot-date <YYYY-MM-DD> \
  --dry-run \
  --requested-by local-operator
```

Daily snapshot policy:

- If `--idempotency-key` is omitted, it is generated as `daily-portfolio-snapshot:<season-id>:<YYYY-MM-DD>`.
- `--dry-run` evaluates active participants and reports `wouldCreate`, `existing`, `failed`, and aggregate `sourceSummary` counts without inserting `daily_portfolio_snapshots`.
- Non-dry-run creates snapshots only for participants whose valuation is available.
- Existing `(tradingAccountId, snapshotDate)` rows are classified as `existing` and are not overwritten; participant identity is resolved separately for season policy/reporting.
- Fresh eligible `provider_api` rows are selected first for USD/KRW and asset prices. Provider USD/KRW freshness uses capturedAt age <= 300 seconds; provider asset price freshness uses capturedAt age <= 60 seconds.
- Missing, stale, future, non-positive, wrong-source, wrong-type, or ineligible provider rows fall back to existing safe `admin_manual` selection where available.
- Provider missing/rejected plus missing/stale admin_manual evidence is participant-level failure with no fake fallback.
- `sourceSummary` records participant counts for provider_api/admin_manual/fallback use plus fallback and rejected-provider reasons in the batch result payload. Raw provider payloads and secrets are not included.

General-account daily snapshot example:

```bash
pnpm tsx scripts/admin-run-batch-job.ts \
  --job general-account-daily-snapshot \
  --snapshot-date <YYYY-MM-DD> \
  --dry-run \
  --requested-by local-operator
```

General-account daily snapshot policy (작업 7 보완 5):

- If `--idempotency-key` is omitted, it is generated as `general-account-daily-snapshot:<YYYY-MM-DD>`. As with every other job, a dry run CONSUMES that business key, so an operator who wants to dry-run and then apply for the same date must pass an explicit `--idempotency-key` for the second call.
- `snapshotDate` parsing and its timezone meaning are IDENTICAL to `daily-portfolio-snapshot` (`YYYY-MM-DD` read as UTC midnight); `capturedAt` is the batch run's `startedAt`. No new timezone policy exists.
- Account selection: `mode=general` AND `status IN (active, suspended)`. `closed` accounts are excluded, counted as `excludedClosed`, and receive no write of any kind.
- Values come from the SAME performance path the account-scoped portfolio API uses (`GeneralAccountPerformanceService.buildOrdinarySnapshotValues`), so a daily row can never disagree with what the user sees. The stored `returnRate` is the internal TWR percent; the API serves each daily row's representative rate as `(totalAssetKrw − cumulativeExternalFundingKrw) ÷ cumulativeExternalFundingKrw × 100` of that same row (`cumulative_principal`, 2026-10-14).
- Each account is one transaction: the `scheduled` EquitySnapshot is inserted first and the DailyPortfolioSnapshot second. The daily row carries the `(tradingAccountId, snapshotDate)` unique, so a concurrent run that loses the race aborts the whole transaction and leaves NEITHER row behind. No new global or distributed lock is introduced.
- `--dry-run` runs the full per-account computation, writes nothing, and reports `wouldCreate`, `existing`, `excludedClosed`, `integrityFailed`, and `valuationFailed`.
- An account whose structure, performance origin, or funding continuity is broken is reported as `integrityFailed` with its structured code (`GENERAL_ACCOUNT_INTEGRITY`, `GENERAL_PERFORMANCE_NOT_INITIALIZED`, `GENERAL_PERFORMANCE_INTEGRITY`, `GENERAL_PERFORMANCE_DISCONTINUITY`, `AD_REWARD_CLAIM_INTEGRITY`) and gets NO partial snapshot. Price/FX gaps are `valuationFailed` under the existing valuation policy. Neither produces a fabricated 0 KRW row.
- One account's failure never aborts the run — same fail/partial rule as the season daily job.
- Market closure is irrelevant: a general cash account's daily snapshot is generated on weekends and holidays too. No market calendar and no per-exchange scheduler is introduced.
- `daily_portfolio_snapshots` row schema is unchanged and does not store source metadata.
- `official_batch` remains not allowed for the current daily snapshot valuation workflow.
- The job does not generate rankings, settlement, rewards, provider rows, price/FX rows, or scheduler registrations.
- Verification on 2026-06-05 confirms `DailyPortfolioSnapshotJobService` passes the `daily_portfolio_snapshot` workflow explicitly, dry-run does not create snapshot rows, non-dry-run creates only available participant snapshot rows, and participant failures are reported without opening ranking/settlement/reward/provider-trigger paths.

Season ranking example:

```bash
pnpm tsx scripts/admin-run-batch-job.ts \
  --job season-ranking \
  --season-id <SEASON_ID> \
  --snapshot-date <YYYY-MM-DD> \
  --dry-run \
  --requested-by local-operator
```

Season ranking policy:

- If `--idempotency-key` is omitted, it is generated as `season-ranking:<season-id>:<YYYY-MM-DD>`. An explicit key is allowed for controlled retries or operator grouping.
- `--dry-run` reads eligible participants and existing daily snapshots, returns `wouldCreate` and `topRanks`, and does not insert `season_rankings`.
- Non-dry-run inserts `season_rankings` only when no ranking rows already exist for the same `seasonId`, `rankType=daily`, and `snapshotDate`.
- Existing ranking rows are classified as `existing`/`skipped`; the job does not overwrite, delete, recreate, or upsert them.
- Ranking writes are wrapped in a Prisma transaction to avoid partial ranking creation.
- Source of truth is existing `daily_portfolio_snapshots` for the requested date. The job does not create daily snapshots, call providers, read provider APIs, create price/FX rows, mutate wallets/orders/positions, settle seasons, or grant rewards.
- Allowed season status is `active` or `ended`. `upcoming` and `settled` are job-level errors.
- Ranking candidates are participants in `active`, `finished`, or `rewarded` status that have a daily snapshot for the requested date. Missing participant snapshots are excluded from ranking and counted as `missingSnapshots`.
- If no snapshots are available, the job succeeds with `reason=NO_SNAPSHOTS_AVAILABLE`, `created=0`, and no fake ranking rows.
- Ranking uses `totalAssetKrw desc` and stable ordering by `userId asc`, then `seasonParticipantId asc`.
- Current `season_rankings` has a unique `(seasonId, rankType, rankingDate, rank)` constraint, so this job persists deterministic unique sequential ranks. A true competition-rank tie policy such as `1, 2, 2, 4` requires a separate schema/migration gate and is not implemented here.
- `topRanks` is capped at 10 rows in the batch result payload.

Daily season cycle example:

```bash
pnpm tsx scripts/admin-run-batch-job.ts \
  --job daily-season-cycle \
  --season-id <SEASON_ID> \
  --snapshot-date <YYYY-MM-DD> \
  --dry-run \
  --requested-by local-operator
```

Daily season cycle policy:

- If `--idempotency-key` is omitted, it is generated as `daily-season-cycle:<season-id>:<YYYY-MM-DD>`. An explicit key is allowed.
- The cycle is an operator-run orchestration job, not a cron scheduler.
- The cycle uses `BatchService.runJob()` for the cycle envelope, then calls `DailyPortfolioSnapshotJobService.run()` followed by `SeasonRankingJobService.run()`.
- The cycle does not calculate valuation or ranking itself and does not duplicate child job logic.
- Child job idempotency keys are derived from the cycle key as `<cycle-idempotency-key>:daily-portfolio-snapshot` and `<cycle-idempotency-key>:season-ranking`. This keeps cycle child runs separate from standalone child job business keys while preserving cycle-level idempotency.
- `--dry-run` is passed to both child jobs. A dry-run cycle does not create daily snapshots or season rankings.
- If the daily snapshot child job has a job-level failure, season ranking is not run and the cycle fails. The failed cycle result summary records `seasonRanking.state = not_run`.
- If the daily snapshot child job succeeds with participant-level failures, the cycle still runs season ranking. Ranking reads whatever `daily_portfolio_snapshots` exist.
- If the season ranking child job has a job-level failure, the cycle fails.
- Child deduplicated/skipped responses are copied into the cycle result summary and do not stop the next step.
- Cycle-level validation covers required `seasonId` and `snapshotDate` format. Season existence and status validation are delegated to the child jobs, which currently allow active/ended seasons and reject upcoming/settled seasons.
- The cycle does not call external providers, create provider/price/FX rows, register a scheduler, settle seasons, grant rewards, or expose an HTTP batch execution API. Its daily snapshot child may consume existing eligible provider_api DB rows through the daily snapshot valuation workflow.

Season settlement example:

```bash
pnpm tsx scripts/admin-run-batch-job.ts \
  --job season-settlement \
  --season-id <SEASON_ID> \
  --settlement-date <YYYY-MM-DD> \
  --dry-run \
  --requested-by local-operator
```

Season settlement policy:

- If `--idempotency-key` is omitted, it is generated as `season-settlement:<season-id>:<YYYY-MM-DD>`. An explicit key is allowed for controlled retries or operator grouping.
- `--dry-run` validates settleability, reads existing final rankings or settlement-date snapshots, returns `wouldCreate` and `topRanks`, and does not insert final rankings or update season status.
- Settlement target season must be `ended`. `active` and `upcoming` seasons are job-level errors with `SEASON_STATUS_NOT_ALLOWED`.
- An already `settled` season returns idempotent success with existing/skipped final ranking counts when final rows exist. If no final rows exist for the date, the result says so and does not synthesize rows.
- Source of truth is existing `daily_portfolio_snapshots` for `settlementDate`. The job never recalculates wallets, positions, prices, FX, daily snapshots, or daily rankings.
- If no settlement-date snapshots exist and final rankings do not already exist, settlement fails with `NO_FINAL_SNAPSHOTS_AVAILABLE`.
- Eligible participants are `active`, `finished`, and `rewarded`. If any eligible participant is missing a settlement-date snapshot and final rankings do not already exist, settlement fails with `MISSING_FINAL_SNAPSHOTS`.
- Final ranking rows use `rankType=final`, `rankingDate=settlementDate`, and `capturedAt` from the batch run start time.
- The scheduled settlement passes `settlementDate` = the Korea (Asia/Seoul) date of `Season.endAt`; a manual `--settlement-date` is used exactly as given. A season has one final ranking: if final rows already exist under a different date (for example the UTC date used before 2026-10-14), settlement fails with `FINAL_RANKING_DATE_MISMATCH` (409) before any write, dry runs included — rerun with that existing date.
- Existing final ranking rows are never overwritten, deleted, recreated, or upserted. If final rows already exist while the season is still `ended`, the job leaves them as-is and only transitions the season status to `settled`.
- New final ranking writes and the season status transition run in one Prisma transaction to avoid partial final result creation.
- Ranking uses `totalAssetKrw desc`, then `userId asc`, then `seasonParticipantId asc`.
- Current `season_rankings` has a unique `(seasonId, rankType, rankingDate, rank)` constraint, so final rankings persist deterministic unique sequential ranks. True competition tie ranks remain a separate schema/migration gate.
- `topRanks` is capped at 10 rows in the batch result payload.
- The job does not call providers, create price/FX rows, register a scheduler, expose an HTTP batch execution API, or grant rewards. Reward handoff remains a separate gate.
- `GET /api/v1/ranking` supports `rankType=final`, and settled joined `GET /api/v1/home` reads generated final rankings as its authoritative final result. Missing final rankings remain unavailable; Home does not use live valuation fallback for settled final results.

Final tier assignment example:

```bash
pnpm tsx scripts/admin-run-batch-job.ts \
  --job final-tier-assignment \
  --season-id <SEASON_ID> \
  --ranking-date <YYYY-MM-DD> \
  --dry-run \
  --requested-by local-operator
```

Final tier assignment policy:

- If `--idempotency-key` is omitted, it is generated as `final-tier-assignment:<season-id>:<YYYY-MM-DD>`. An explicit key is allowed for controlled retries or operator grouping.
- The target season must be `settled`. `ended` seasons fail with `SETTLEMENT_REQUIRED`; `active` and `upcoming` seasons fail with `SEASON_STATUS_NOT_ALLOWED`.
- Source of truth is existing `rankType=final` `season_rankings` for the requested `rankingDate`. The job never selects the latest date automatically and never creates fake final rankings.
- If no final rows exist for the requested date, the job fails with `FINAL_RANKING_UNAVAILABLE`.
- Final ranking rows may cover only a subset of participants; this job assigns only participants present in the selected final ranking rows and does not re-check settlement snapshot completeness.
- `finalRank` is copied from `season_rankings.rank`.
- `finalTier` uses the fixed cumulative cutoff policy:
  - `master`: top 4%
  - `diamond`: top 11%
  - `platinum`: top 23%
  - `gold`: top 40%
  - `silver`: top 70%
  - `bronze`: top 100%
- Cutoff is `ceil(totalParticipants * cumulativeRatio)` and tiers are assigned from the top tier downward. Example: 100 participants produce master ranks 1-4, diamond 5-11, platinum 12-23, gold 24-40, silver 41-70, bronze 71-100. Ten participants produce master 1, diamond 2, platinum 3, gold 4, silver 5-7, bronze 8-10. One participant is master.
- Tier strings are lowercase: `master`, `diamond`, `platinum`, `gold`, `silver`, `bronze`.
- `Season.rewardPolicyJson` and reward policy/catalog values do not override final tier cutoffs in this MVP. Reward amounts, badges, trophies, and payment fields are ignored by `final-tier-assignment`.
- `--dry-run` returns the assignment plan, policy source, participant counts, and up to 10 `topAssignments` without updating participants.
- Each `topAssignments` row includes `existingFinalRank`, `existingFinalTier`, `computedFinalTier`, `willAssign`, and `skipReason`. `skipReason = FINAL_RESULT_ALREADY_EXISTS` when either existing final result field is already present. The existing `finalTier` field remains the computed tier for backward compatibility.
- Non-dry-run updates only participants where both `finalRank` and `finalTier` are null. If either field is already present, the participant is classified as `existing`/`skipped` and is not overwritten.
- Non-dry-run writes run in a Prisma transaction for the participant updates to avoid partial assignment.
- The job never updates `rewardGrantedAt` and never creates reward, payment, point, delivery, or external fulfillment rows.
- The job does not call providers, create price/FX rows, register a scheduler, expose an HTTP batch execution API, mutate wallets/orders/positions/snapshots/rankings, or change the settlement final ranking policy.
- Current final rankings use deterministic unique sequential ranks because `season_rankings` has a unique `(seasonId, rankType, rankingDate, rank)` constraint. True competition tie rank remains a separate schema/migration gate.
- Settled joined `GET /api/v1/home` reads `season_participants.finalTier`; after this job assigns it, `finalResult.tier` becomes available. Missing `finalTier` remains `FINAL_TIER_UNAVAILABLE`.

Reward grant example:

```bash
pnpm tsx scripts/admin-run-batch-job.ts \
  --job reward-grant \
  --season-id <SEASON_ID> \
  --dry-run \
  --requested-by local-operator
```

Reward grant with explicit marker date:

```bash
pnpm tsx scripts/admin-run-batch-job.ts \
  --job reward-grant \
  --season-id <SEASON_ID> \
  --grant-date <YYYY-MM-DD> \
  --dry-run \
  --requested-by local-operator
```

Reward grant gate-closed policy:

- If `--idempotency-key` is omitted, it is generated as `reward-grant:<season-id>`. If `--grant-date` is provided, it is generated as `reward-grant:<season-id>:<YYYY-MM-DD>`.
- The handler always fails closed with HTTP `409` / `REWARD_POLICY_GATE_CLOSED`, for both `--dry-run` and non-dry-run.
- The failure result payload has `policy.source = reward_policy_catalog_gate_closed`, zero participant/reward/userBadge counts, empty preview arrays, and an `errors[]` entry with `REWARD_POLICY_GATE_CLOSED`.
- The job does not read settled participants for reward eligibility and does not interpret `Season.rewardPolicyJson`.
- The job does not update `SeasonParticipant.rewardGrantedAt`.
- The job does not create, update, or backfill `Badge`, `UserBadge`, or `SeasonReward` rows.
- No hardcoded tier reward, badge, or trophy catalog is active in this job. Reward Policy / Catalog must be defined in a separate gate before reward-grant can write business rows.
- The job does not calculate reward amounts and does not perform payment, point, delivery, transfer, or external fulfillment. Actual fulfillment remains a separate gate.
- The job does not call providers, create price/FX rows, register a scheduler, expose an HTTP batch execution API, mutate wallets/orders/positions/snapshots/rankings, or change settlement/final-tier policy.
- Settled joined `GET /api/v1/home` reads `season_participants.rewardGrantedAt`; after this job sets it, `finalResult.reward.state` becomes `granted`. Missing `rewardGrantedAt` remains `REWARD_NOT_GRANTED`.

## 작업 8 — season write lock · settlement account closure · general daily lock

`season-ranking`, `season-settlement`, and the live `RankingRefreshService` all
take the SAME `SELECT ... FROM "seasons" WHERE id = $1 FOR UPDATE` inside their
write transaction, then RE-CHECK the season's state from that locked row. No
Redis lock, no advisory-lock namespace, no queue — the row lock is released by
COMMIT/ROLLBACK and works across instances, which the existing in-memory
`Set` in `RankingRefreshService` never did.

- `season-ranking` refuses a `settled` season (`SEASON_ALREADY_SETTLED`) and
  keeps its existing skip/immutable contract for a date that already has rows.
  Existing rows are still scope-verified before being reported as "already
  exists", so a damaged set is never presented as a healthy result.
- `RankingRefreshService` skips (does not write) when the locked season is no
  longer `active` inside its ranking window. A settled season keeps its rows.
- `season-settlement` re-checks open limit orders, reserved wallets, and reserved positions
  INSIDE the write transaction, not only before it, then writes the settlement
  EquitySnapshot, the final SeasonRanking (with `tradingAccountId`), the
  participant final results, the participant status transitions, the closure of
  EVERY linked season TradingAccount, and `Season.status = settled` — all or
  nothing. Result payload gains `seasonAccounts { linked, closed, wouldClose }`,
  `closedTradingAccountIds`, and `finishedParticipantIds`.
- `final-tier-assignment` additionally verifies the final ranking's account
  scope, that a settled season's linked accounts are actually closed with a
  `closedAt`, and that no participant holds a HALF-assigned or disagreeing
  final result (`FINAL_TIER_ASSIGNMENT_CONFLICT`).

`general-account-daily-snapshot` takes the same per-account
`trading_accounts ... FOR UPDATE` lock the ad-reward payout takes, first thing
inside each account's transaction, and re-reads mode/status from the LOCKED row
rather than trusting the list read at the top of the run. `capturedAt` is
decided per account AFTER the lock and shared by both rows it writes. Accounts
closed mid-run are counted in `excludedClosed` with the racing subset broken out
as `skippedClosedDuringRun`, and no row of any kind is written for them.

## 작업 8 보완 — settlement 입력 scope · 결과 정합성 · settled 보호 · 전체 계정 종료

### `season-settlement`

**입력 scope (§A-1).** The rows a final ranking is COMPUTED FROM are now
verified against the same participant → season-account map the daily ranking job
uses, built once from the eligible-participant read (no N+1). Both paths are
covered: `findEquityHistory()` (live valuation) and
`calculateFinalValuationsFromDailySnapshots()` (fallback) each select
`tradingAccountId`, `cumulativeExternalFundingKrw`, `investmentPnlKrw`,
`timeWeightedReturnFactor` and run `assertRankingSourceSnapshotScopes`.

- null scope → `SEASON_RANKING_SOURCE_SCOPE_REPAIR_REQUIRED` (500)
- other account, or a season row carrying general-mode performance columns →
  `SEASON_RANKING_SOURCE_SCOPE_MISMATCH` (500)

The job fails CLOSED, not partially: no final ranking row is written, no
participant gets a final rank or tier, and the season stays `ended`. Excluding
the damaged row would not be neutral — a missing equity low lowers that
participant's max drawdown (tie-break #2) and a missing snapshot shifts every
rank below them. These codes are deliberately NOT collapsed into the 503
`FINAL_VALUATION_FAILED` retry path, because retrying cannot fix a scope fault.

**Existing final ranking reuse (§A-2).** When settlement REUSES an existing
final ranking, that ranking row is the authority for the participant's whole
confirmed result, not just its rank. `totalAssetKrw`, `totalReturnRate`,
`maxDrawdown`, `totalFillCount`, `currentRank`, `finalRank`, and the policy
`finalTier` are all written from it. Set coverage is checked first (no duplicate
participant, no missing eligible participant, no ineligible extra), and the
stored results are re-read from the database and compared to the ranking
immediately before the `settled` transition. Any disagreement is
`FINAL_RESULTS_INTEGRITY` (409) and rolls back the participant updates, the
account closures, and the status change together. A clean replay is idempotent
and adds no ranking row.

**Settled seasons (§A-5).** Status is now a first-class input:

| state | behaviour |
| --- | --- |
| `ended`, no final ranking | new settlement |
| `ended`, final ranking present | verified reuse |
| `settled`, complete final ranking | verified idempotent replay |
| `settled`, NO final ranking | `FINAL_RESULTS_INTEGRITY` (409) |
| `settled`, partial final ranking | `FINAL_RESULTS_INTEGRITY` (409) |

A settled season never has its final valuation recomputed from current wallets
and prices, never gets a new settlement snapshot, and never gets a new final
ranking row. The check runs both before and under the season row lock. Recovery
is investigation plus restoring the final ranking, not a re-run.

**Participant set changed (TC-D01).** A fresh settlement values and ranks the
eligible participants BEFORE taking the season row lock. Under the lock it
re-reads every participant and requires the computed rows to cover exactly the
participants that are still eligible. An operator exclusion that committed in
between (exclusion takes the season row `FOR SHARE`, so it can only commit
before the lock or wait until settlement ends) fails the run with
`SETTLEMENT_PARTICIPANTS_CHANGED` (409) before any snapshot, ranking,
participant, account or status write. This is retryable: a scheduled run
retries on its next tick, and a manual run is re-run with a new
`idempotencyKey`; the retry values the current participant set.

### `final-tier-assignment`

**Every season account (§A-6).** The job checked only the accounts that appear
in the final ranking, which covers active/finished/rewarded participants. It
therefore passed a settled season in which an `excluded` or `registered`
participant still held an `active` account. It now reads EVERY SeasonParticipant
of the season in one `seasonId` relation query and requires each linked account
to exist, be `mode=season`, be owned by the participant's user, back-link to that
participant, be `status=closed`, and carry a non-null `closedAt`. Anything else
is `SEASON_ACCOUNT_CLOSE_INCOMPLETE` (409).

This job still never closes an account. Closure is atomic with settlement, and a
job that quietly closed the stragglers would produce a season whose accounts are
closed without the transaction that is supposed to have closed them. The
operator re-runs `season-settlement`.

## 시즌 최종 랭킹 참여 자격 (2026-10-15)

[기준 문서](season-final-ranking-eligibility.md). 자격 기준(`seasons.final_ranking_min_*`)이
있는 시즌만 해당하며, 없는 시즌은 위 정책 그대로다.

- `season-settlement`: 정상 참가자 전원의 실적을 시즌 행에 저장된 기준으로 판정한다. 2026-12-30 이후
  만든 시즌은 시작 자산의 5% 이상을 투자한 종목 수(3개), 그 전 시즌은 서로 다른 종목 수와 인정 거래대금이다. 적격자만 1..N 최종 순위·티어(모수 N)를 받고, 미달자도 정산 스냅샷·확정 재무값·
  판정(`final_qualified` 등)·`finished`·계정 종료를 같은 트랜잭션에서 받는다(`currentRank`는
  NULL). 적격자 0명이면 빈 최종 랭킹으로 정상 `settled`. 결과 payload에 `finalQualification`
  요약(`applied/evaluated/qualified/notQualified`)이 추가됐다.
- 상태표(자격 시즌): `ended` + 최종 행/판정 있음 → `FINAL_RESULTS_INTEGRITY`; `settled` + 전원 판정
  + 최종 행 = 적격자 → 멱등 재실행(빈 결과 포함); `settled` + 판정 누락/불일치 →
  `FINAL_RESULTS_INTEGRITY`. 체결·FX 증거 오류는 `RANKING_QUALIFICATION_*`(500)이며 아무것도
  쓰지 않는다. 잠금 전 판정 후 참가자 변경은 기존처럼 `SETTLEMENT_PARTICIPANTS_CHANGED`.
- `final-tier-assignment`: 최종 행 집합이 확정 적격자 집합과 같아야 한다(아니면
  `FINAL_RESULTS_INTEGRITY`). 행 0 + 적격자 0이면 `NO_QUALIFIED_PARTICIPANTS`로 정상 종료.
- `admin-generate-season-ranking --rank-type final`은 자격 시즌에서 거부된다.

### 출시 전 보완 (2026-10-15 후속)

- **실행 순서**: 자격 시즌의 판정은 이제 **선물 최종 종료(`futuresFinal.settleSeason`) 전에**
  한다: 예약 확인 → 판정 → 선물 최종가 고정·계정별 청산 → 평가 → 원자적 최종 쓰기. 판정의
  체결·FX 증거 오류(`RANKING_QUALIFICATION_*`, 500)는 포지션·지갑·원장·최종가 고정·스냅샷·
  판정·계정·시즌 상태를 하나도 바꾸지 않는다(드라이런 포함). 남는 기록은 실패한 배치 실행
  이력뿐이다. 이전 순서에서는 청산이 먼저 커밋된 뒤 판정이 실패해 금융 처리만 부분 진행됐다.
- 판정 이후(최종가 없음·평가 실패·최종 쓰기 롤백) 실패는 기존 재시도 정책 그대로다. 이미
  커밋된 계정별 선물 청산은 유지되고, 재실행은 남은 계정만 청산하며 같은 계정을 두 번
  청산·차감하지 않는다. 판정은 `ended` 이후 바뀌지 않는 입력만 읽으므로 잠금 안에서 다시
  계산하지 않는다([경합 검토](season-final-ranking-eligibility.md#5-최종-정산)).
- **정상 참가자 0명**: 자격 시즌은 참가자가 없거나 전원 `excluded`/`registered`여도
  `NO_SETTLEMENT_PARTICIPANTS`로 멈추지 않는다. 판정·평가·스냅샷·최종 행 없이 선물 최종 종료
  (제외자 포함)와 모든 시즌 계정 종료 후 `settled`; 재실행은 멱등 성공, 티어 잡은
  `NO_QUALIFIED_PARTICIPANTS`. 예약·열린 선물·계정 연결 손상은 기존처럼 실패한다. 자격 기준
  없는 시즌은 `NO_SETTLEMENT_PARTICIPANTS`(400) 그대로다.
- 최종 쓰기 트랜잭션(시즌 잠금 아래 스냅샷·결과·최종 행·계정 종료·`settled`)은 Prisma 기본 5 s가
  아니라 10분 상한을 쓴다(`FINAL_SETTLEMENT_WRITE_TIMEOUT_MS`). 로컬 실측에서 10,000명 시즌은 5 s에서
  매번 롤백돼 정산이 끝나지 않았고, 수정 후 잠금 13.3 s로 완료됐다(1,000명 1.4 s). 운영은 미측정.
  모든 시즌(기준 유무 무관)의 정산 쓰기에 적용되며 쓰는 내용은 같다.
- 스케줄러(`season_settlement:ended`)는 실패한 시즌을 틱마다 새 키로 재시도한다. 판정 증거
  오류는 고칠 수 없는 데이터 문제이므로 같은 오류가 반복되며, 이때도 금융 상태는 바뀌지
  않는다. 대응은 [운영 절차](season-final-ranking-eligibility.md#9-운영-절차).

## Future Work

Cron scheduling, provider ingestion, daily snapshot automation, ranking overwrite/regeneration, settlement extensions beyond final tier assignment, true competition tie rank, reward amount policy, and actual payment/point/delivery/external fulfillment remain separate gates.


## Verification status (작업 10)

No contract or job change. Re-verified against PostgreSQL:

- `src/ops/ops-job-lock.integration.spec.ts` — job locking.
- `src/portfolio/general-performance-hardening.integration.spec.ts` — the
  general-account daily snapshot job's per-account atomicity, its idempotency,
  a concurrent run leaving exactly one daily row, and its serialisation against
  a concurrent ad payout on the same `trading_accounts` row lock.
- `src/batch/*` unit suites unchanged and passing.

Scheduler readiness note: `getOpsSchedulerConfig()` reads `process.env` per
request, and ANY enabled job flips `scheduler.enabled` to true. The readiness
contract test pins `SCHEDULER_*` / `ENABLE_*` for the duration of its assertion
(작업 10) — before that it failed on any developer machine whose `.env.local`
enabled the candle sync, which is a normal local setup and not a readiness
fault.

## CI coverage (작업 11)

The account/general/ranking/settlement integration suites — including the daily
snapshot job's atomicity and its serialisation against ad payouts — now run in
CI as the **Core account PostgreSQL integration** job (PostgreSQL 16 + Redis 7,
`--runInBand`, migrations deployed and drift-checked first). They were
previously opt-in locally and could regress unobserved. The same job runs all
five repair tools and `audit-general` in dry-run, so a change that makes an
operational tool crash, write during a dry-run, or report findings against a
clean database fails the build.

Canonical commands and the environment they assume: `backend/docs/release-verification.md`.
