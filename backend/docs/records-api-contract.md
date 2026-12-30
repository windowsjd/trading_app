# Records API Contract

Launch-season extension (2026-10-21): [season0 operations](launch-season0-operations.md) defines the shared whole-season visibility/cutoff policy and optional `displayBadge: "beta"` season metadata. Hidden season accounts are omitted/rejected by public reads; ordinary/beginner accounts retain their policies. Owned season DTOs additionally expose the optional scheduled `tradingCutoffAt`.


## Status

- `GET /api/v1/records` read-only MVP is implemented for the current unified exchange, wallet transaction, and order history view.
- Season history APIs are implemented for authenticated user season lists, season detail, season equity history, season orders, season exchanges, and protected public user season summaries.
- Records APIs read existing rows only. They do not create, update, delete, synthesize, or seed records. The one write is `POST /api/v1/records/me/seasons/:seasonId/final-result/view`, which stores only the time the owner first saw a settled season's final result.
- Provider ingestion, scheduler jobs, admin HTTP batch execution, and reward external fulfillment are not implemented here.

## Source Rules

- Protected route identity is always `request.user.userId`; there is no `x-user-id` fallback.
- Amount and Decimal values are returned as strings.
- Timestamps are UTC ISO strings.
- Date-only snapshot/ranking dates are `YYYY-MM-DD`.
- Performance values come from existing `daily_portfolio_snapshots` or `season_rankings`; the API does not calculate or fake performance.
- Final-ranking eligibility (2026-10-15, [eligibility](season-final-ranking-eligibility.md)): season list items, the season detail participant, the public season summary and the current-season summary carry `finalQualified` (`true`/`false` = confirmed by settlement, `null` = no rule or not settled). The own season detail also carries `finalTradedInstrumentCount` and `finalRecognizedTurnoverKrw`. For a participant confirmed as not qualified the list/summary headline figures are its settled participant totals (never a daily snapshot), and the current-season summary never falls back to a provisional daily rank (`rank`, tiers and `percentile` are null).
- Season detail `profitAnalysis` reads retained positions, including quantity `0` fully sold positions. Stored `positions.realized_pnl_krw` is the source for realized KRW PnL and is not revalued by current FX.
- Open-position unrealized PnL uses market-aware eligible provider price/FX first, then safe `admin_manual` fallback where allowed. An open stock market requires a fresh current-session price; a closed KRX/US market may use only its latest completed session price. Missing valuation data makes profit analysis partially unavailable for affected positions, not fake.
- Private ledgers, wallet balances, individual orders, and individual exchanges are exposed only through `/api/v1/records/me/**` for the authenticated user.
- `GET /api/v1/users/:userId/records/:seasonId` is protected but returns only a public summary shape. Public portfolio summary excludes position quantity, average cost, wallet balances, individual orders, individual exchanges, and raw internal row ids.

## Common Query Rules

- `limit` optional, default `50`, max `100`.
- `offset` optional, default `0`.
- `limit` must be a positive integer.
- `offset` must be a non-negative integer.
- Invalid query values return the standard `success=false` error envelope.

## GET /api/v1/records

Unified read-only records MVP.

### Query Parameters

- `seasonId` optional. If omitted, current season selection uses active, upcoming, ended, settled priority.
- `type` optional. Default `all`. Allowed: `all`, `exchanges`, `wallets`, `orders`.
- `currencyCode` optional. Allowed: `KRW`, `USD`.
  - Exchange records match either `fromCurrency` or `toCurrency`.
  - Wallet transaction records match `currencyCode`.
  - Order records match `currencyCode`.
- `limit`, `offset` follow common query rules.

### State Rules

- Joined selected season: `state = available`.
- Existing selected season but not joined: `state = not_joined`, requested record arrays are empty.
- Missing current/selected season: `state = unavailable`.
- Rows are read from `exchange_transactions`, `wallet_transactions`, and `orders`.

### Error Codes

- `UNAUTHORIZED`
- `INVALID_RECORD_TYPE`
- `INVALID_LIMIT`
- `INVALID_OFFSET`
- `INVALID_CURRENCY_CODE`

## GET /api/v1/records/me/seasons

Authenticated user's season participation history.

### Query Parameters

- `seasonStatus` optional. Allowed: `upcoming`, `active`, `ended`, `settled`.
- `limit`, `offset` follow common query rules.

### Response

```json
{
  "success": true,
  "data": {
    "state": "available",
    "seasons": [
      {
        "seasonId": "season-1",
        "seasonName": "Season 1",
        "seasonStatus": "settled",
        "joinedAt": "2026-05-01T00:00:00.000Z",
        "participantStatus": "finished",
        "initialCapitalKrw": "10000000.00000000",
        "finalRank": 1,
        "finalTier": "master",
        "rewardGrantedAt": "2026-05-31T00:00:00.000Z",
        "latestTotalAssetKrw": "12000000.00000000",
        "latestReturnRate": "0.20000000",
        "orderCount": 10,
        "exchangeCount": 2,
        "walletTransactionCount": 13
      }
    ],
    "pagination": {
      "limit": 50,
      "offset": 0,
      "total": 1,
      "returned": 1,
      "nextOffset": null
    },
    "filters": {
      "seasonStatus": null
    }
  }
}
```

### State Rules

- At least one matching participant: `state = available`.
- No matching participant: `state = empty`.

### Sorting

- `season.startAt desc`
- `season.endAt desc`
- `participant.joinedAt desc`
- `seasonId asc`

### Error Codes

- `UNAUTHORIZED`
- `INVALID_SEASON_STATUS`
- `INVALID_LIMIT`
- `INVALID_OFFSET`

## GET /api/v1/records/me/seasons/:seasonId

Authenticated user's detail summary for one season.

### State Rules

- Existing season and joined: `state = available`.
- Existing season and not joined: `state = not_joined`.
- Missing season: `404 SEASON_NOT_FOUND`.

### Response

```json
{
  "success": true,
  "data": {
    "state": "available",
    "season": {
      "id": "season-1",
      "name": "Season 1",
      "status": "settled",
      "startAt": "2026-05-01T00:00:00.000Z",
      "endAt": "2026-05-31T00:00:00.000Z"
    },
    "participant": {
      "id": "participant-1",
      "joinedAt": "2026-05-01T00:00:00.000Z",
      "participantStatus": "finished",
      "initialCapitalKrw": "10000000.00000000",
      "finalRank": 1,
      "finalTier": "master",
      "rewardGrantedAt": "2026-05-31T00:00:00.000Z"
    },
    "performance": {
      "state": "available",
      "totalAssetKrw": "12000000.00000000",
      "returnRate": "0.20000000",
      "maxDrawdown": "5.00000000",
      "snapshotDate": "2026-05-31",
      "capturedAt": "2026-05-31T00:00:30.000Z"
    },
    "activitySummary": {
      "orders": {
        "total": 10,
        "submitted": 0,
        "executed": 8,
        "canceled": 2,
        "rejected": 0
      },
      "exchanges": {
        "total": 2
      },
      "walletTransactions": {
        "total": 13
      },
      "positions": {
        "open": 3
      }
    },
    "profitAnalysis": {
      "state": "available | partial_unavailable | unavailable",
      "totalRealizedPnlKrw": "120000.00000000",
      "totalUnrealizedPnlKrw": "80000.00000000",
      "totalPnlKrw": "200000.00000000",
      "bestAsset": {
        "assetId": "asset-1",
        "symbol": "AAPL",
        "name": "Apple Inc.",
        "market": "NASDAQ",
        "assetType": "us_stock",
        "currencyCode": "USD",
        "realizedPnlLocal": "10.00000000",
        "realizedPnlKrw": "14000.00000000",
        "unrealizedPnlLocal": "2.00000000",
        "unrealizedPnlKrw": "2800.00000000",
        "totalPnlKrw": "16800.00000000",
        "returnRate": "1.00000000",
        "returnRateState": "available",
        "positionState": "open | fully_sold",
        "valuationState": "available | unavailable"
      },
      "worstAsset": null,
      "items": [],
      "valuationErrors": []
    }
  }
}
```

If no snapshot or final ranking row exists, `performance.state = unavailable` and performance values are `null`. `profitAnalysis.bestAsset` and `profitAnalysis.worstAsset` are selected by `totalPnlKrw`. Fully sold quantity `0` positions have `unrealizedPnl* = 0` and can still appear through realized PnL.

### Error Codes

- `UNAUTHORIZED`
- `INVALID_SEASON_ID`
- `SEASON_NOT_FOUND`

## GET /api/v1/records/me/seasons/:seasonId/final-result

Authenticated user's official final result for one season (앱 `시즌최종결과`, 2026-10-21) and whether they have seen it. Every figure is settlement's stored result; nothing is revalued at current prices. The season, the participant and its final ranking row are read in one REPEATABLE READ snapshot, and the final row is scope-checked against the participant's account (`500` on a mis-scoped row).

### Result States

- Season not `settled` (including `ended`, awaiting settlement): `result.state = pending`, no figures.
- Participant `excluded`: `result.state = excluded`, no figures.
- `finalQualified = false`: `result.state = not_qualified` with the participant's settled `totalAssetKrw`/`returnRate` (the totals settlement stored beside the verdict, as the records list and the settled portfolio show them), `tradedInstrumentCount`, `recognizedTurnoverKrw` (`null` in a season with the 2026-12-30 investment rule, which has no turnover); no rank and no tier.
- Ranked: `result.state = available` with `finalRank`/`finalTier` from the participant (the values `내 뱃지` shows) and `totalAssetKrw`/`returnRate`/`capturedAt` from the participant's latest `final` ranking row. The row's `rank` must equal `finalRank`.
- Settled but none of the above holds (no final row, a disagreeing row rank, a blank tier, an unranked `registered` participant): `result.state = unavailable`, `reason = FINAL_RESULT_UNAVAILABLE`.
- Not joined: `result.state = not_joined`, `participantStatus = null`, `viewedAt = null`.
- Missing season: `404 SEASON_NOT_FOUND`.

### Response

```json
{
  "success": true,
  "data": {
    "season": {
      "id": "season-id",
      "name": "Season 1",
      "status": "settled",
      "startAt": "2026-09-01T00:00:00.000Z",
      "endAt": "2026-10-01T00:00:00.000Z"
    },
    "participantStatus": "finished",
    "viewedAt": null,
    "result": {
      "state": "available",
      "finalRank": 3,
      "finalTier": "gold",
      "totalAssetKrw": "12345678.90000000",
      "returnRate": "23.45670000",
      "capturedAt": "2026-10-01T00:00:05.000Z"
    }
  }
}
```

### Error Codes

- `UNAUTHORIZED`
- `INVALID_SEASON_ID`
- `SEASON_NOT_FOUND`

## POST /api/v1/records/me/seasons/:seasonId/final-result/view

Records that the owner saw the final result: `season_participants.final_result_viewed_at` (migration `20261021010000_add_season_participant_final_result_viewed_at`, nullable, no backfill). The app calls it only after the result screen rendered a result. It is a display acknowledgement per user and season, never a reward or payout state (`rewardGrantedAt` is unrelated).

- Only `available`, `not_qualified` and `excluded` results are marked. `pending` or `unavailable` → `409 SEASON_FINAL_RESULT_UNAVAILABLE`, nothing stored. Not joined → `404 SEASON_NOT_JOINED`.
- Idempotent: the update matches only a NULL column (`UPDATE … WHERE final_result_viewed_at IS NULL`, default isolation, so a concurrent first view matches no row instead of failing), then the stored instant is read back and returned. Repeated calls return the first instant.
- `200 { "success": true, "data": { "seasonId": "season-id", "viewedAt": "2026-10-02T01:02:03.000Z" } }`.
- The owned trading-account list (`GET /api/v1/trading-accounts`) carries the same instant as `season.finalResultViewedAt` (`null` until viewed) so account selection can choose between `시즌결과 확인하기` and the next-season action without another request.
- App use (2026-11-14, no contract change): while a member stays signed in on a season account whose season is `ended`, the app re-reads the owned list every 30 s in the foreground (and on returning to the foreground); when it becomes `settled` with `finalResultViewedAt === null` it reads `GET …/final-result` and, only for a shown state (`available`/`not_qualified`/`excluded`) of that same season with `viewedAt === null`, opens 시즌최종결과 once on Home's first screen. The screen then calls this POST after showing the result.

### Error Codes

- `UNAUTHORIZED`
- `INVALID_SEASON_ID`
- `SEASON_NOT_FOUND`
- `SEASON_NOT_JOINED`
- `SEASON_FINAL_RESULT_UNAVAILABLE`
- `SEASON_FINAL_RESULT_VIEW_FAILED` (500: the stored instant could not be read back)

## GET /api/v1/records/me/seasons/:seasonId/equity

Authenticated user's season equity history for one season.

### Query Parameters

- `limit` optional, default `100`, max `500`.
- `offset` optional, default `0`.

### State Rules

- Existing season and joined with snapshots: `state = available`.
- Existing season and joined without snapshots: `state = empty`, `points = []`.
- Existing season and not joined: `state = not_joined`, `points = []`.
- Missing season: `404 SEASON_NOT_FOUND`.

### Source and Sorting

- Rows are read from `daily_portfolio_snapshots`.
- `seasonParticipantId = participant.id`.
- Sorted by `snapshotDate asc`, `capturedAt asc`, `createdAt asc`.

### Response

```json
{
  "success": true,
  "data": {
    "state": "available",
    "seasonId": "season-1",
    "points": [
      {
        "time": "2026-05-01",
        "totalAssetKrw": "10000000.00000000",
        "returnRate": "0.00000000",
        "capturedAt": "2026-05-01T00:00:01.000Z"
      }
    ],
    "pagination": {
      "limit": 100,
      "offset": 0,
      "total": 1,
      "returned": 1,
      "nextOffset": null
    }
  }
}
```

### Error Codes

- `UNAUTHORIZED`
- `INVALID_SEASON_ID`
- `SEASON_NOT_FOUND`
- `INVALID_LIMIT`
- `INVALID_OFFSET`

## GET /api/v1/records/me/seasons/:seasonId/orders

Authenticated user's order history for one season.

### Query Parameters

- `status` optional. Allowed: `submitted`, `executed`, `canceled`, `rejected`.
- `side` optional. Allowed: `buy`, `sell`.
- `assetId` optional non-empty string.
- `limit`, `offset` follow common query rules.

### State Rules

- Existing season and joined: `state = available`.
- Existing season and not joined: `state = not_joined`, `orders = []`.
- Missing season: `404 SEASON_NOT_FOUND`.

### Sorting

- `submittedAt desc`
- `createdAt desc`
- `id asc`

### Response

```json
{
  "success": true,
  "data": {
    "state": "available",
    "seasonId": "season-1",
    "filters": {
      "status": null,
      "side": null,
      "assetId": null
    },
    "orders": [
      {
        "orderId": "order-1",
        "assetId": "asset-1",
        "symbol": "AAPL",
        "name": "Apple Inc.",
        "market": "NASDAQ",
        "assetType": "us_stock",
        "side": "buy",
        "orderType": "market",
        "status": "executed",
        "quantity": "1.00000000",
        "limitPrice": null,
        "executedPrice": "190.00000000",
        "currencyCode": "USD",
        "grossAmount": "190.00000000",
        "feeAmount": "0.19000000",
        "netAmount": "190.19000000",
        "realizedPnl": null,
        "reservedAmount": null,
        "reservationReleasedAt": null,
        "cancelReason": null,
        "submittedAt": "2026-05-23T00:00:00.000Z",
        "executedAt": "2026-05-23T00:00:01.000Z",
        "canceledAt": null,
        "rejectedAt": null,
        "rejectReason": null
      }
    ],
    "pagination": {
      "limit": 50,
      "offset": 0,
      "total": 1,
      "returned": 1,
      "nextOffset": null
    }
  }
}
```

- `realizedPnl` (2026-11-06): a SELL fill's stored realized PnL in the order's
  `currencyCode`; `null` for buys, unfilled/canceled orders and sales from
  before the figure was recorded (never 0). The `GET /api/v1/records` order
  section carries the same field. See
  [Per-order realized PnL](orders-api-contract.md#per-order-realized-pnl-2026-11-06-current).

### Error Codes

- `UNAUTHORIZED`
- `INVALID_SEASON_ID`
- `SEASON_NOT_FOUND`
- `INVALID_ORDER_STATUS`
- `INVALID_ORDER_SIDE`
- `INVALID_LIMIT`
- `INVALID_OFFSET`

## GET /api/v1/records/me/seasons/:seasonId/exchanges

Authenticated user's exchange history for one season.

### Query Parameters

- `fromCurrency` optional. Allowed: `KRW`, `USD`.
- `toCurrency` optional. Allowed: `KRW`, `USD`.
- `limit`, `offset` follow common query rules.

### State Rules

- Existing season and joined: `state = available`.
- Existing season and not joined: `state = not_joined`, `exchanges = []`.
- Missing season: `404 SEASON_NOT_FOUND`.

### Sorting

- `executedAt desc`
- `createdAt desc`
- `id asc`

### Response

```json
{
  "success": true,
  "data": {
    "state": "available",
    "seasonId": "season-1",
    "filters": {
      "fromCurrency": null,
      "toCurrency": null
    },
    "exchanges": [
      {
        "exchangeId": "exchange-1",
        "fromCurrency": "KRW",
        "toCurrency": "USD",
        "sourceAmount": "145000.00000000",
        "grossTargetAmount": "100.00000000",
        "feeRate": "0.001000",
        "feeAmount": "0.10000000",
        "feeCurrency": "USD",
        "appliedRate": "1450.00000000",
        "netTargetAmount": "99.90000000",
        "executedAt": "2026-05-23T00:00:00.000Z"
      }
    ],
    "pagination": {
      "limit": 50,
      "offset": 0,
      "total": 1,
      "returned": 1,
      "nextOffset": null
    }
  }
}
```

### Error Codes

- `UNAUTHORIZED`
- `INVALID_SEASON_ID`
- `SEASON_NOT_FOUND`
- `INVALID_FROM_CURRENCY`
- `INVALID_TO_CURRENCY`
- `INVALID_LIMIT`
- `INVALID_OFFSET`

## GET /api/v1/users/:userId/records/:seasonId

Protected public summary for a target user's season result. This endpoint does not expose private ledgers, wallet balances, individual orders, or individual exchanges.

### State Rules

- Existing user, existing season, joined: `state = available`.
- Existing user, existing season, not joined: `state = not_joined`.
- Missing user: `404 USER_NOT_FOUND`.
- Missing season: `404 SEASON_NOT_FOUND`.

### Response

```json
{
  "success": true,
  "data": {
    "state": "available",
    "user": {
      "id": "user-2",
      "nickname": "traderLee",
      "profileImageUrl": null
    },
    "season": {
      "id": "season-1",
      "name": "Season 1",
      "status": "settled"
    },
    "summary": {
      "currentRank": 7,
      "currentTier": null,
      "finalRank": 3,
      "finalTier": "diamond",
      "rewardGranted": true,
      "totalAssetKrw": "11500000.00000000",
      "returnRate": "15.00000000"
    },
    "portfolioAccess": "unavailable",
    "portfolioReason": "USE_CURRENT_SEASON_SUMMARY",
    "portfolio": null
  }
}
```

This route returns public competition summary only. The former
`publicPortfolioSummary` payload is removed, including allocation, holdings
and position return rates. It cannot be used to bypass friendship/privacy.

## GET /api/v1/users/:userId/season-summary

Authenticated competition summary for the currently selected season. Existing
public rank/tier/return/total assets remain readable without a friendship.
The user includes `id`, `nickname`, `profileImageUrl`; the season includes
`name` and canonical ranking `maxDrawdown` when available.

`portfolioAccess` distinguishes `available`, `private`, `not_friend` and
`unavailable`. `portfolio` is null unless the viewer is the target itself (the
authenticated caller's own summary, 2026-11-06) or an accepted friend while the
target is sharing, and in either case the target is active, the selected
season/account is active and the target is participating and visible. It contains only aggregate
allocation, public holding metadata/weights, and real daily history from the
last 30 days. No general or past-season portfolio is shared.

Missing prices produce `valuationState: unavailable`, null allocation/weights,
and retain authorized public holding names/history; zero is never fabricated.
See [full policy and routes](friends-api-contract.md).

### Error Codes

- `UNAUTHORIZED`
- `INVALID_USER_ID`
- `INVALID_SEASON_ID`
- `USER_NOT_FOUND`
- `SEASON_NOT_FOUND`


## Terminal partial market executions (B2-1)

Both orders record surfaces include the optional `marketExecution` object from
[the Orders contract](orders-api-contract.md#one-shot-market-execution-result-b2-1-2026-10-02).
Such a row is status `executed` and counts once in executed/fill summaries. It
is not an additional canceled order. Requested quantity, actual quantity,
automatically canceled quantity (or requested/unused principal for amount BUY)
remain available in history. Gross/fee/net and average price are actual results.
Historical full fills and submitted/canceled limits omit the additive object.

### Admin selection diagnostics

`profitAnalysis.valuationErrors[].diagnostic` is an optional admin-only detail for live Asset/FX source
selection failures. It uses the existing current DB role gate and bounded redaction.
Rows explicitly pass local selection evidence; user/operator responses and existing
valuation/fallback policies are unchanged. No raw price/rate is added to evidence.
See [selection evidence](provider-ingestion-foundation.md#admin-selection-failure-evidence)
for observed-candidate and upstream Ops boundaries.
