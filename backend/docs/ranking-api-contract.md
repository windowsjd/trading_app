# GET /api/v1/ranking API Contract

Launch-season extension (2026-10-21): [season0 operations](launch-season0-operations.md) defines the shared whole-season visibility/cutoff policy and optional `displayBadge: "beta"` season metadata. Hidden season accounts are omitted/rejected by public reads; ordinary/beginner accounts retain their policies. Owned season DTOs additionally expose the optional scheduled `tradingCutoffAt`.


## F3 valuation (current)

Current ranking uses the shared fresh Mark Futures UPNL component in total equity.
Season return remains the initial-capital ratio; no General TWR or new tie-breaker
is introduced. One generation shares Mark evidence per instrument. A missing/stale
required Mark fails the generation without publishing a partial ranking. Current
EquitySnapshot history, daily rows and final valuation all use the same total-equity
meaning for maxDrawdown. Final ranking follows all account Futures exits (including
non-ranking participants) at the pinned Season end Spot price. Historical rows are
not rewritten. [F3 details](futures-f3-contract.md).

## Status

- `GET /api/v1/ranking` read-only MVP is implemented.
- The API reads existing `season_rankings` rows only.
- The API does not calculate rankings, generate rankings, read daily snapshots for ad hoc ranking, or run scheduler/batch behavior.
- Do not add fake ranking data or seed changes from this read API contract; persisted schema changes must go through explicit migrations.
- Ranking rows now persist and expose tie-breaker evidence: `maxDrawdown`, `totalFillCount`, and `reachedReturnAt`.
- Migration/backfill operations for existing tie-breaker rows are documented in `docs/ranking-backfill-runbook.md`.
- The separate current-ranking refresh job uses the shared portfolio valuation policy per asset: open stocks and crypto require current fresh evidence, while a closed KRX/US market may use only its latest completed session price. One market's holiday does not stop another market or crypto. Historical/final ranking rows and this read API response are unchanged.

## Source Rules

- Ranking source of truth is `season_rankings`.
- Amount values are strings.
- Timestamps are UTC ISO strings.
- Dates use `YYYY-MM-DD`.
- `rankingDate` is a Korea (Asia/Seoul) business date, independent of `SCHEDULER_TIMEZONE`: a daily set is keyed by the KST date of its `capturedAt`, a final set by the KST date of `Season.endAt` (since 2026-10-14). Rows written earlier keep the UTC date they were stored under. `capturedAt` stays a UTC instant.
- Responses keep the existing `success/data` or `success/error` structure.
- `season_participants.currentRank` is not used as source of truth.
- Ranking values remain KRW-based.
- `returnRate` and `maxDrawdown` are percent values formatted to scale 8. Example: 4.5% is `"4.50000000"`.
- MVP crypto is Binance-based USD-settled crypto; crypto positions must be converted from USD value to KRW using USD/KRW before contributing to `totalAssetKrw` and `returnRate`.
- Upbit/Bithumb and KRW crypto trading are not MVP ranking inputs.
- Existing rows created before the tie-breaker migration may have `reachedReturnAt = null`; clients must treat it as nullable.

## Stored Ranking Policy

Operator-run daily ranking and final settlement ranking use the same persisted policy:

1. `returnRate` descending.
2. `maxDrawdown` ascending.
3. `totalFillCount` ascending.
4. `reachedReturnAt` ascending.
5. `userId` ascending.
6. `seasonParticipantId` ascending deterministic fallback.

`maxDrawdown` is calculated from the participant's `daily_portfolio_snapshots` time series through the ranking snapshot date:

`(runningPeakTotalAssetKrw - currentTotalAssetKrw) / runningPeakTotalAssetKrw * 100`

`totalFillCount` counts committed Spot fills and Season user Futures executions
(open/increase/reduce/close) once each. The existing participant counter is updated
in the same financial transaction; replay and rollback add nothing. Automatic
liquidation and final forced settlement are excluded, as are unfilled/canceled
orders and FX exchanges. General accounts have no Season fill counter.

Final settlement history uses `capturedAt <= Season.endAt` (including exact
endAt), followed by the canonical final economic point. Post-end snapshots do
not affect final MDD, reached-return time or tie-break ordering. Settled Home and
Portfolio use the persisted final ranking; current prices never reprice it.

`reachedReturnAt` is the first daily snapshot `capturedAt` where the participant's snapshot `returnRate` is greater than or equal to the ranking row's `returnRate`; if no snapshot matches, the ranking snapshot `capturedAt` is used when generating new rows.

## Route

`GET /api/v1/ranking`

## Query Parameters

- `seasonId` optional.
  - If omitted, current season selection uses the same priority as `/home`: active, upcoming, ended, settled.
- `rankingDate` optional, `YYYY-MM-DD`.
  - If omitted, the latest `season_rankings.rankingDate` for the selected season and rankType is used.
- `rankType` optional.
  - Default: `daily`.
  - Allowed: `daily`, `final`.
- `capturedAt` optional, UTC ISO 8601 timestamp.
  - First-page requests may omit it; the backend selects the latest snapshot for the selected season, rankType, and rankingDate.
  - Follow-up offset pages should send the `rankingDate`, `rankType`, and `capturedAt` returned by the first page.
  - If the latest available snapshot for the same season, rankType, and rankingDate has a different `capturedAt`, the API returns `RANKING_SNAPSHOT_CHANGED` and clients should reload from the first page.
- `limit` optional.
  - Default: `50`.
  - Must be a positive integer.
  - Values greater than `100` are clamped to `100`.
- `offset` optional.
  - Default: `0`.
  - Must be a non-negative integer.
- `anchor` optional (2026-10-20, 랭킹 전체 탭 내 순위 중심).
  - Only `me`, and only with `scope=all`; anything else → `400 INVALID_RANKING_ANCHOR`.
  - The page starts at the caller's own row: `offset` is ignored and replaced by
    the number of public rows ranked above it in the SAME snapshot (excluded and
    ranking-hidden participants are not counted, so it is not `rank - 1`). The
    response's `pagination.offset` says where the window starts; earlier pages
    are plain `offset` reads below it, later ones follow `nextOffset`.
  - Without a visible row of the caller's own (not joined, hidden, excluded,
    not qualified for the final ranking, or no row yet) the page starts at the
    top, exactly as without `anchor`.

## Scope

`scope` accepts `all` (default), `friends`, or `top10`. The former `near_me`
contract is removed; callers needing only `myRanking` use `all&limit=1`.
`friends` selects only accepted, active friends with visible ranking rows in
the selected season/snapshot, before counting and pagination. Global `rank`,
percentile denominator and tier remain unchanged; the viewer is not in this
list. `myRanking` retains its existing independent visibility rules. Friends
without a season row are omitted; an empty friend result remains available
with an empty list, distinct from an unavailable ranking snapshot.

Friendship/public settings do not restrict existing competition metrics.
Holdings/allocation/history are available only through the guarded
[friend portfolio response](friends-api-contract.md).

## Available Response

```json
{
  "success": true,
  "data": {
    "state": "available",
    "season": {
      "id": "<string>",
      "name": "<string>",
      "status": "active | upcoming | ended | settled",
      "startAt": "<UTC ISO string>",
      "endAt": "<UTC ISO string>"
    },
    "rankType": "daily | final",
    "rankingDate": "<YYYY-MM-DD>",
    "capturedAt": "<UTC ISO string>",
    "pagination": {
      "limit": 50,
      "offset": 0,
      "total": 100,
      "returned": 50,
      "nextOffset": 50
    },
    "rankings": [
      {
        "rank": 1,
        "seasonParticipantId": "<string>",
        "userId": "<string>",
        "nickname": "<string>",
        "profileImageUrl": "<string | null>",
        "totalAssetKrw": "<amount string>",
        "returnRate": "<decimal string>",
        "maxDrawdown": "<decimal string>",
        "totalFillCount": 0,
        "reachedReturnAt": "<UTC ISO string | null>",
        "capturedAt": "<UTC ISO string>"
      }
    ],
    "myRanking": {
      "state": "available",
      "rank": 1,
      "seasonParticipantId": "<string>",
      "totalAssetKrw": "<amount string>",
      "returnRate": "<decimal string>",
      "maxDrawdown": "<decimal string>",
      "totalFillCount": 0,
      "reachedReturnAt": "<UTC ISO string | null>",
      "rankingDate": "<YYYY-MM-DD>",
      "capturedAt": "<UTC ISO string>"
    }
  }
}
```

## Snapshot Changed Error

```json
{
  "success": false,
  "error": {
    "code": "RANKING_SNAPSHOT_CHANGED",
    "message": "Ranking snapshot changed. Please reload from the first page."
  }
}
```

Recommended HTTP status: `409 CONFLICT`.

## Unavailable Response

When no current season exists, the selected season does not exist, or no ranking rows exist:

```json
{
  "success": true,
  "data": {
    "state": "unavailable",
    "season": "<season object | null>",
    "rankType": "daily | final",
    "rankingDate": "<YYYY-MM-DD | null>",
    "capturedAt": null,
    "pagination": {
      "limit": 50,
      "offset": 0,
      "total": 0,
      "returned": 0,
      "nextOffset": null
    },
    "rankings": [],
    "myRanking": {
      "state": "unavailable",
      "reason": "<string>",
      "message": "<string>"
    },
    "reason": "<string>",
    "message": "<string>"
  }
}
```

## My Ranking States

If the logged-in user has not joined the selected season:

```json
{
  "state": "not_joined",
  "reason": "SEASON_NOT_JOINED",
  "message": "My ranking is available after joining the season."
}
```

If the user joined but has no ranking row for the selected date/type:

```json
{
  "state": "unavailable",
  "reason": "MY_RANKING_UNAVAILABLE",
  "message": "My ranking is unavailable until season rankings are generated."
}
```

## Error Response

Invalid query or missing authentication uses the existing error envelope:

```json
{
  "success": false,
  "error": {
    "code": "<string>",
    "message": "<string>"
  }
}
```

Implemented error codes:

- `UNAUTHORIZED`
- `INVALID_RANK_TYPE`
- `INVALID_RANKING_DATE`
- `INVALID_LIMIT`
- `INVALID_OFFSET`

## Account scope integrity (작업 8)

Every SeasonRanking row carries BOTH `seasonParticipantId` (required) and
`tradingAccountId` (required). The participant identifies the season ranking
target; the account identifies the scored portfolio. Every reader selects and
verifies both before returning anything.

`tradingAccountId` is INTERNAL. It is never present in a ranking, myRanking, or
friends response — a public leaderboard does not expose another user's account
id.

Absence vs damage are different answers:

| situation | response |
| --- | --- |
| no ranking row exists for the season/date | existing `state: "unavailable"` + `RANKING_UNAVAILABLE` |
| rows exist but one has `tradingAccountId = null` | 500 `SEASON_RANKING_SCOPE_REPAIR_REQUIRED` |
| a row's account disagrees with its participant's link | 500 `SEASON_RANKING_SCOPE_MISMATCH` |
| a row is filed under a different season than its participant | 500 `SEASON_RANKING_SCOPE_MISMATCH` |
| a row is scoped to a GENERAL-mode account | 500 `SEASON_RANKING_SCOPE_MISMATCH` |
| a row's account owner differs from its participant's user | 500 `SEASON_RANKING_SCOPE_MISMATCH` |
| two rows in one set share one account | 500 `SEASON_RANKING_SCOPE_MISMATCH` |
| a row's participant has no account link at all | 500 `TRADING_ACCOUNT_LINK_INTEGRITY` |

A damaged row is NOT dropped from the page and the survivors are NOT renumbered.
Omitting one competitor shifts every rank below them and produces a leaderboard
that is wrong in a way nobody can see, so the whole set fails closed instead.

Recovery is operator-driven: `pnpm trading-accounts:repair-links --apply` then
`pnpm trading-accounts:repair-ranking-scope --apply`. Nothing here is
auto-corrected.

Additional error codes:

- `SEASON_RANKING_SCOPE_REPAIR_REQUIRED` (500)
- `SEASON_RANKING_SCOPE_MISMATCH` (500)
- `TRADING_ACCOUNT_LINK_INTEGRITY` (500)

Ranking ORDER is unchanged by this work: returnRate desc → maxDrawdown asc →
totalFillCount asc → target-return reach time → userId → seasonParticipantId,
with sequential ranks (1, 2, 3, 4) and no competition ties. Season returnRate is
still the initial-capital ratio, never TWR. Tier ratios are unchanged.

### Whole-set preflight (작업 8 보완 §A-4)

Verifying "the rows this response loaded" is the wrong granularity for a
PAGINATED leaderboard. Before 작업 8 보완, a 100-row season with a null scope on
rank 87 returned a clean 200 for page 1, and `scope=top10` verified ten rows
while reporting a `percentile` computed from a `total` counted over the damaged
set.

`assertSeasonRankingSetScope()` (`src/ranking/season-ranking-set-scope.ts`) now
runs BEFORE the page query, over the whole ranking set identified by
`(seasonId, rankType, rankingDate, capturedAt)`:

- it loads only the SCOPE columns, never the public payload — one narrow indexed
  read bounded by the season's participant count;
- it does NOT apply the public participant filter. A hidden or excluded
  participant's damaged row is still damage, and the ranks around it are still
  the ranks this response publishes;
- one damaged row anywhere in the set fails the WHOLE set, including page 1 and
  `scope=top10`;
- `pagination.total` is not recounted over the healthy remainder and ranks are
  not reassigned;
- a set with no rows at all still verifies successfully and keeps the existing
  `unavailable` contract.

The same preflight guards every reader that publishes a whole-set-derived number
(`totalParticipants`, percentile, tier): `GET /api/v1/ranking`, the HomeService
ranking and final-result sections, and the RecordsService public season summary.
Operator paths that read ONE participant's row keep their per-row verification
and do not load the leaderboard.

### Ranking writers (작업 8 보완 §A-3)

`RankingRefreshService` replaces the current-ranking set with
delete-then-recreate. Because the recreate always produces correctly scoped
rows, that combination used to LAUNDER damage: a null or mismatched row vanished
on the next five-minute tick and came back looking healthy, leaving the repair
script with nothing to report.

The refresh now reads and verifies the existing set under the season row lock,
BEFORE any delete and before any `participant.currentRank` update. A damaged set
aborts the refresh with the codes above, and the damaged rows survive for the
operator to repair. Only a clean set is replaced.

## Final-ranking eligibility (2026-10-15)

A season may require minimum trading activity for its FINAL ranking
([full contract](season-final-ranking-eligibility.md)). Daily (provisional)
rankings, tie-breaks and tier ratios are unchanged.

- `rankType=final`: rows exist only for participants settlement confirmed as
  qualified, ranked 1..N; `pagination.total`, percentile and the tier
  denominator are over those N rows. `top10`/`friends` keep their rules.
- `myRanking` of a participant without a final row because it did not qualify:
  `{ "state": "unavailable", "reason": "FINAL_RANKING_NOT_QUALIFIED" }`.
- A settled eligibility season in which nobody qualified (confirmed verdicts, no
  final rows) — including one that had no rankable participant at all:
  `state: "unavailable"`, `reason: "NO_QUALIFIED_PARTICIPANTS"` — a normal empty
  final result, distinct from `RANKING_UNAVAILABLE`.
- New `GET /api/v1/ranking/qualification?seasonId=` returns the caller's own
  eligibility (`provisional` while the season runs, `final` once settled). It
  reads only the caller's account and never writes.
- App use (2026-11-14): the ranking tab reads it with the current season's
  `seasonId` for a joined member and shows the 최종 랭킹 참가 기준 notice only
  on `state: available` + `qualified: false`; it re-reads every 60 s while the
  tab is focused and a running season's verdict is still short, and after a
  season-account fill (key under `ranking.all`). No contract change.

### Final result verification (2026-10-15 follow-up)

Before an eligibility season's `rankType=final` response — rows or their
absence, on every scope (`all`, `friends`, `top10`) — the reader checks what
settlement checks before it sets `settled`
(`src/ranking/season-final-result-integrity.ts`):

- not settled: no final row and no confirmed verdict may exist yet (both are
  written only together with `settled`); otherwise damage. A clean pending
  season keeps `RANKING_UNAVAILABLE`.
- settled: every active/finished/rewarded participant holds a verdict; the final
  rows are exactly one per confirmed-qualified participant on one rankingDate;
  every season account is closed.

Any contradiction — a lost verdict, a row for a participant that did not
qualify, a qualified participant's missing row, rows split across dates, an
account open again — is `500 FINAL_RESULTS_INTEGRITY`. It is never reported as
`NO_QUALIFIED_PARTICIPANTS` (previously a lost verdict could be) or as a pending
`RANKING_UNAVAILABLE` (previously a deleted row was), and rows are never filtered
or re-ranked around it. Cost: six indexed counts per request; fills and FX are
not re-read. Seasons without a rule and daily rankings are not affected.

## Not Implemented

- Ranking calculation in the API request path.
- Ranking generation in the API request path.
- Scheduler/batch execution inside this read API request path; automatic generation is handled by the ops scheduler.
- Advanced ranking filters, periods, season history views, reward/settlement integration.
- Any combined season + general ranking. General-mode seasons have their own
  ranking (`GET /api/v1/general-seasons/ranking`, same query and row shape,
  separate rows; only members who confirmed their entry are ranked and counted): [general-season-contract.md](general-season-contract.md).


## Verification status (작업 10)

No contract change. Re-verified against PostgreSQL as part of the release
hardening pass:

- `src/ranking/season-ranking-scope.integration.spec.ts` passes — retained
  participant identity plus account-scope verification, the full-set preflight, `repair-ranking-scope`
  injected-damage detection, and the ranking-refresh ↔ settlement season-row
  serialisation.
- `SeasonRanking.tradingAccountId` is required. Its `seasonParticipantId` also
  remains required because the row is a season ranking result, not an
  account-owned financial row.
- Client-side: `accountId` is not exposed in any public ranking payload, and the
  frontend never derives an account from a ranking row.

## Client usage — `seasonId` is now explicit (작업 11)

`GET /api/v1/ranking` already accepted `seasonId`; the frontend never sent it and
took the current-season default everywhere. That default is wrong on any screen
that is about a SELECTED ACCOUNT: a user looking at a settled season's account
saw this season's rank printed beside last season's name.

- Home (season account) and the My screen now send
  `seasonId=<the selected account's seasonId>`, plus `rankType=final` when that
  season is `settled` and `daily` otherwise. Asking for the wrong `rankType`
  returns an empty ranking, which reads as "you are unranked".
- The public ranking tab still omits `seasonId` — "whatever season is current"
  is genuinely its question.
- The frontend cache key carries the `seasonId`, so the two callers cannot share
  one entry.

No response shape changed, and `tradingAccountId` remains absent from every
public ranking payload.
