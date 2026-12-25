# Orders API Contract

[Conditional Orders v1](conditional-orders-contract.md) adds optional
`attachedProtection` to Spot BUY Limit create and reuses these Market/Limit
settlement primitives for Position-bound SL/TP exits. Existing requests retain
their hashes and financial policy; the worker-only protected fractional stock
SELL exception does not enable normal fractional Limit entry/sell requests.

[Common Diagnostic Triage Sufficiency](../README.md#admin-diagnostic-policy)
defines acceptance and safety. The [finance diagnostic contract](trading-account-finance-api-contract.md#atomic-wallet-mutation-failure-diagnosis-작업-5-보완-3)
defines guard evidence and allowed failure reads; matcher triage is specified in
[Scheduler/Ops](scheduler-ops-foundation.md#matcher-triage-sufficiency).

Admin financial guard diagnostics (2-B): market execution and limit quote,
reservation/create/cancel preserve read-only cash/position failure reasons in
admin-only `diagnostic.evidence.financialGuard`. Evidence uses existence,
scope/currency/asset checks and sufficiency predicates, never raw balances,
reservation amounts, quantities, costs or PnL. Public codes, financial policy,
atomic guards and transaction/lock order remain unchanged. Classification is
not repair. Cash failure reads are reused; position reserve/release may read
once after a rejected mutation, with no successful-path query added. A
failure read describes the observed state; concurrency is inferred when the
observed guards hold, not proof of a particular competing writer. Market SELL
retains its historical `CONFLICT` for reserved-only shortfalls while admin
evidence distinguishes them. Matcher Path A/B diagnostics belong to 2-C.

> 작업 5 (2026-08-03): the same order surface is also exposed account-scoped
> under `/api/v1/trading-accounts/:accountId/orders[...]`, sharing this
> service core (fees, quote consumption, wallet/ledger/position writes,
> idempotency, rollback). Routes, pagination and filters are unchanged.
> The current input policy below applies to BOTH route surfaces.
> Orders, quotes, positions, wallets, and ledgers use required
> `tradingAccountId` as their only ownership key. Cross-account relationships
> fail closed with the existing integrity codes, and order idempotency is
> account-scoped with no participant fallback. See
> `docs/trading-account-orders-api-contract.md`.

## Order input and session policy (2026-09-29, current)

| Asset / side | Market input | Limit input | Confirmed CLOSED registration |
| --- | --- | --- | --- |
| domestic_stock / us_stock BUY and SELL | Positive quantity, up to 6 decimal places | Positive integer quantity + limitPrice | Market rejected; limit allowed |
| Crypto BUY | Gross principal amount, excluding fees | Gross principal amount + limitPrice | 24h |
| Crypto SELL | Positive quantity, up to 6 decimal places, OR (2026-11-10) the expected proceeds before fees as `amount` | Positive quantity OR `amount`, + limitPrice | 24h |

Stock `1.0` and `1.000000` are integers (Decimal.isInteger); fractional limit
orders return `FRACTIONAL_LIMIT_ORDER_NOT_SUPPORTED` (400). Stock market orders
still accept fractional quantities. Both types fail closed with
`MARKET_CALENDAR_UNAVAILABLE` (409) when calendar state is unknown. Confirmed
weekend/holiday/after-close status permits integer limit registration, subject
to the existing account, lifecycle, Quote TTL and resource checks. Create
rechecks the session using the post-lock database clock. This is GTC-style
registration awaiting regular-session evidence, NOT After Market/NXT execution.
No selected order type is automatically converted.

Crypto BUY requests use `amount` (positive decimal string, scale <= 8) instead
of `quantity`. It is denominated in the asset's settlement/price currency
(current Binance assets: USD). The server returns both `amount` and estimated
`quantity`; fees and total payment remain `feeAmount` and `netAmount`.
For example, market BUY body:

```json
{"assetId":"<crypto asset>","side":"buy","orderType":"market","amount":"100","currencyCode":"USD"}
```

Create sends the SAME amount plus `quoteId` and `idempotencyKey`; limit also
sends the SAME `limitPrice`. Sending both amount and quantity, quantity-only
new crypto BUY, or amount on another asset/side returns `INVALID_ORDER_INPUT`
(400). Invalid amount/precision or an amount too small to produce positive
quantity/notional returns `INVALID_AMOUNT` (400). Existing stock and crypto
SELL quantity contracts and their canonical hash serialization are retained.

`floor6(amount / serverPrice)` determines quantity. Quote stores the input
principal in `Quote.sourceAmount`, estimated quantity in `Quote.quantity`, and
binds amount into the order quote requestHash. FX retains its own sourceAmount
meaning under `quoteType=fx`; order quotes leave FX from/toCurrency and
`targetAmount` null. Other orders leave sourceAmount null. No schema migration.
Create validates amount, hash, ownership, canonical quoted quantity, status and
TTL. Its idempotency hash includes normalized amount instead of quantity.
Changing amount cannot reuse a quote or committed create key; numerically equal
amounts replay the same stored result. Quote POST still creates a new durable
quote on each call and does not introduce a quote idempotency key.

The production snapshot market path keeps provider repricing and maxChangeBps, then recalculates
quantity from durable amount and actual execution price. Order.quantity,
Position and gross/fee/net wallet/ledger writes use that same final quantity
atomically. Gross cannot exceed amount; rounding down may leave less than one
quantity increment unspent. Fees use the existing pinned rate/round8 policy.
Limit quantity is fixed at Quote from amount/limitPrice; Create reserves the
pinned gross + fee. A better fill price can lower gross, and the existing fill
transaction releases the entire reservation while debiting actual gross + fee.

Frontend indicative preview is display/ratio assistance, not permission to
request Quote. A valid manual quantity/amount may request server Quote without
a display price or local fee preview. Server quote quantity takes precedence
over indicative quantity. Crypto BUY ratios use available settlement cash and
the existing account fee policy; stock BUY ratios still need a usable price.
See [order-input-policy.md](order-input-policy.md) for intent and validation.

### Crypto Spot SELL by amount (2026-11-10, additive)

A crypto Spot SELL may send `amount` — the expected proceeds BEFORE fees, in
the settlement currency (USD) — instead of `quantity`, on market and limit
orders. Exactly one of the two: both, or neither, returns `INVALID_ORDER_INPUT`
(400). A position-bound exit (protection child) and every internal SELL
(TP/SL, conditional SELL settings, LOC) keep sending `quantity`; a quantity
SELL from an older app is unchanged, including its hash bytes.

- Quote: `quantity = floor6(amount / quotePrice)` (the limit price for a limit
  SELL), so the notional at that price never exceeds the amount. `Quote.sourceAmount`
  keeps the amount and the order quote requestHash binds it, as for a BUY. The
  available-quantity check (holding minus other orders' reservations, plus the
  order's own releasable protection child) is the existing one:
  `INSUFFICIENT_QUANTITY` (409) when the derived quantity does not fit.
  An amount too small for one 6th-decimal unit is `INVALID_AMOUNT` (400).
- Create: the SAME amount + `quoteId` + `idempotencyKey` (+ the same
  `limitPrice`). A different amount, or the same quantity sent as `quantity`,
  is `QUOTE_MISMATCH`; a committed key with another amount is
  `ORDER_IDEMPOTENCY_CONFLICT`. Validation, TTL and replay are the BUY amount's.
- Execution: unlike a BUY (which spends at most its amount at the final price),
  a SELL by amount sells EXACTLY the quoted quantity, i.e. it executes as a
  quantity SELL: the existing price selection, maxChangeBps guard, fee pin,
  wallet credit, ledger, position decrement and realized PnL. Its proceeds
  follow the final price, so the amount is an estimate, never a guaranteed
  receipt. A limit SELL by amount reserves and fills its derived quantity;
  modification, cancel and fill are the quantity order's.
- The app sends `amount` for a typed amount and `quantity` for a ratio pick
  (25–100% of the sellable quantity; 100% = every unreserved unit).


## One-shot market execution result (B2-1, 2026-10-02)

Production still uses its existing snapshot execution path. No trusted ERS
adapter is registered yet. The optional internal seam and clients support a
terminal one-shot partial fill, ready for separately reviewed provider adapters.
There is no new route, request parameter, or environment activation switch.

An ERS-backed order adds `marketExecution` to the order object on create,
legacy execute/replay, order list/detail, and both records order surfaces:

```json
{
  "status": "executed",
  "quantity": "1000.000000",
  "executedPrice": "100.08750000",
  "grossAmount": "80070.00000000",
  "feeAmount": "80.07000000",
  "netAmount": "80150.07000000",
  "cancelReason": "insufficient_market_liquidity",
  "marketExecution": {
    "status": "partial",
    "requestedQuantity": "1000.000000",
    "executedQuantity": "800.000000",
    "canceledQuantity": "200.000000",
    "requestedAmount": null,
    "unspentAmount": null,
    "remainderCancelReason": "insufficient_market_liquidity",
    "remainderCanceledAt": "2026-10-02T01:00:00.000Z"
  }
}
```

- `Order.status=executed` means actual execution occurred, not necessarily that
  the whole intent filled. `marketExecution.status=partial|full` is authoritative.
  Partial orders are terminal; no matcher, subsequent snapshot, or user cancel
  can execute/cancel that remainder again. They count as one fill, not a user cancel.
- Quantity intent: `quantity=requestedQuantity`; executed + canceled = requested.
  A full fill has canceledQuantity zero and no remainder cancel reason/time.
- Crypto amount BUY: requestedQuantity/canceledQuantity are null; requestedAmount
  is the original principal, executedQuantity is the resolved actual quantity,
  and `unspentAmount=requestedAmount-grossAmount`. Order.quantity retains its
  existing resolved-quantity meaning for amount BUY. The budget is consumed on
  observed asks, not converted using a single last price. Positive precision
  dust can remain on a budget-limited full fill without an automatic-cancel reason.
- Existing executedPrice is actual VWAP; gross/fee/net are actual consumed
  notional/pinned-fee/settlement. Financial writes use executedQuantity only.
  Final VWAP still passes the original quote-change guard; ERS impact is not
  a new rejection threshold. Existing USD/KRW checks remain in force.
- Nullable columns preserve historical rows. `marketExecution` is omitted on
  historical, snapshot-path and limit orders. No status enum or existing route
  changes. Deploy the updated UI before any future ERS activation.
- One transaction commits settlement, remainder metadata, safe provenance and
  the first responsePayloadJson. An identical create retry returns that stored
  response before evaluating evidence or mutable trading gates. New ERS legacy
  execute results also persist/replay their first response atomically.
- Known zero executable liquidity: 409 `ORDER_LIQUIDITY_UNAVAILABLE` (retry with
  a new quote). Missing/stale/ineligible/unchecked/invalid/unknown-size/price-only
  evidence: 503 `EXECUTION_EVIDENCE_UNAVAILABLE`. Neither case commits financial
  writes or falls back to snapshot prices.

UI: “일부 체결되었습니다”, separate intent/fill/remainder and actual amounts;
history: “부분체결 · 잔량 자동취소”. Amount BUY discloses unused principal.
See [execution-realism-system.md](execution-realism-system.md) for the trusted
adapter boundary, rounding, source provenance and production activation limits.

## Per-order realized PnL (2026-11-06, current)

A Spot SELL fill already computes its realized PnL and adds it to the holding's
cumulative `positions.realized_pnl` / `realized_pnl_krw`. Since 2026-11-06 the
order also keeps that figure in `orders.realized_pnl` (`DECIMAL(24,8)`, nullable,
no default) so the order history can show what each sale actually realized.
Nothing is calculated anew: the column is storage for the existing result.

- **Value.** Exactly the delta the same fill added to `positions.realized_pnl`,
  in the order's settlement currency (`currencyCode`: KRW orders in KRW, USD
  orders in USD). Formulas are the unchanged engine ones: market (create and
  legacy execute) `round(net − round(averageCost × executedQuantity))`; limit
  path A/B and Limit-on-Close `round(net − averageCost × quantity)`; 8-place
  half-up. Partial ERS fills use the executed quantity. Conditional SELL,
  independent stop-loss/take-profit and OCO exits submit ordinary market/limit
  orders and are covered by those two paths. There is no per-order KRW figure;
  the KRW policy stays on the position.
- **Write.** Only in the guarded statement that flips the order
  `submitted → executed`, inside the fill transaction: the fill, position,
  wallet, ledger, the order's figure and its status commit or roll back
  together, and the figure is written once (a replay, retry or already-executed
  execute never writes it).
- **NULL ≠ 0.** `null` = no recorded figure: BUY orders, submitted, canceled
  (incl. LOC unfilled/expired) and rejected orders, and SELL fills committed
  before the column existed. Those are not backfilled — an older sale's figure
  is never reconstructed from current or replayed average costs. A recorded
  break-even sale is `"0.00000000"`.
- **Reads.** Every order-history read row carries `realizedPnl` (`string | null`):
  `GET /trading-accounts/:accountId/orders[/:orderId]`, legacy
  `GET /orders[/:orderId]`, `GET /records/me/seasons/:seasonId/orders` and the
  `GET /records` order section. Quote, create, execute, cancel and modify
  responses — including stored first responses (`responsePayloadJson`) and their
  replays — do not carry the key and are unchanged.
- **Authority.** The stored figure is the per-order source of truth. Clients
  must not recompute it, and the position's cumulative figure is not any single
  order's. Completed trades (거래 완료) keep their own aggregate policy.
- **Migration** `20261106180000_add_order_realized_pnl`: one
  `ADD COLUMN` (catalog-only on PostgreSQL 11+: no rewrite, no scan, no
  backfill) under `lock_timeout = '5s'`, so it cannot queue indefinitely behind
  a long transaction and hold every later `orders` query behind it. On a lock
  timeout nothing is applied, the build fails (the previous deploy keeps
  serving) and Prisma records the migration as failed: the next deploy stops
  with P3009 until an operator confirms the column is absent and runs
  `prisma migrate resolve --rolled-back 20261106180000_add_order_realized_pnl`
  against that database, then redeploys outside long batch/settlement work.
- **Deploy order.** Migration (runs in the Render build) → backend → app. The
  previous backend never reads or writes the column, so it runs on the new
  schema; SELLs it fills in the switch-over window keep `null` (shown as
  unknown, like older sales; money, positions and ledgers are unaffected and no
  trading pause is needed). An older app ignores the new key; a newer app on an
  older backend shows the figure as unavailable, never 0.

## Lock order (current contract)

Season authorization locks use Season `FOR SHARE` → TradingAccount `FOR SHARE` →
SeasonParticipant (`FOR SHARE` for limit registration; `FOR NO KEY UPDATE` for
market/limit fills and FX that update valuation). Quote-based writes lock Quote
first; existing-order execution then locks Order before financial writes.
General mutations use TradingAccount `FOR UPDATE` for the TWR boundary.
Automatic limit fills take authorization → Order → CashWallet/Position; cancel
and ended-season cleanup take Order → CashWallet/Position without acquiring
authorization locks afterward. Ranking/settlement lock Season first. See
`src/seasons/season-trading-lock.ts` and the transaction-time/create-race tests.

## Financial execution time (current contract)

Season and general market orders, including the existing execute endpoint, use
one PostgreSQL `clock_timestamp()` value, `transactionNow`, after required
quote/authorization/order locks. PostgreSQL `now()` / `CURRENT_TIMESTAMP` and
request arrival time are not final execution clocks. Quote TTL, provider asset
freshness, stock session, USD/KRW freshness and price/rate movement, account
status, and season/participant lifecycle gates are checked against that clock
and transaction-time rows. Crypto remains continuous; stock markets must be
open for market execution, while limit registration accepts confirmed CLOSED. No provider network call is introduced inside the transaction.

A newly created market order uses that value for `submittedAt`, `executedAt`,
explicit create timestamps, ledger `occurredAt` and execution equity snapshot
`capturedAt`. A previously submitted order keeps its original submission time.
Prisma-managed metadata timestamps retain their normal meaning. Committed
idempotent replay returns the stored response and does not retime or repeat
financial effects; the existing execute endpoint retains its `already_executed`
response with the stored execution time, before mutable trading gates.

For automatic limits, `cycleNow` is only the scheduler/candidate/evidence scan
clock and bounded-work reference. Each individual fill reads `transactionNow`
after its own locks; only this value becomes `executedAt`, ledger `occurredAt`,
reservation release time and execution snapshot `capturedAt`.

- Path A: the exact snapshot selected during the cycle is read again in the
  fill transaction. Its price/scope/source, non-future `effectiveAt` and
  `capturedAt`, execute freshness and the current stock session must still be
  valid at `transactionNow`, with `effectiveAt >= order.submittedAt`. Otherwise
  skip the fill and retry next cycle. The scan also enforces this lower bound.
- Path B: candle `closeTime` is historical `evidenceAt`, not execution time.
  Preserve closed 5-minute candle, first-eligible submit boundary, candle's
  own stock session, season-end containment and BUY/SELL touch rules. The close,
  source-update and finalization timestamps must not be in the future. Both
  paths fail closed if the current stock calendar is unavailable. Do not
  impose current price freshness or a current open-session requirement on a
  historical candle. Account/participant status, season status/window and USD
  FX freshness still gate execution at `transactionNow`, so no fill crosses
  season end merely because the cycle/evidence preceded it.

There is no new timestamp column or matching table. General accounts keep their
exclusive account fence for TWR/external-funding ordering. Season executions
use the lifecycle locks described below, without a general-account TWR fence.

## Status

- `GET /api/v1/orders` read-only MVP is implemented.
- `POST /api/v1/orders/quote` durable quote MVP is implemented.
- `POST /api/v1/orders` durable quote-bound immediate market execution MVP is implemented.
- `POST /api/v1/orders` create idempotency MVP is implemented.
- `POST /api/v1/orders/:orderId/cancel` is not exposed by `OrdersController`; the service-level compatibility method returns `ORDER_CANCEL_NOT_SUPPORTED` without financial mutation if invoked internally.
- `POST /api/v1/orders/:orderId/execute` is not exposed by `OrdersController`; the service-level full-fill path remains internal compatibility/deprecation code only.
- `POST /api/v1/orders` requires `quoteId` and `idempotencyKey`, creates the market order, consumes the quote, reprices from fresh provider_api evidence, mutates wallet/position/ledger state, and returns the executed order response in one flow.
- Quote creates a durable quote row. List APIs do not execute orders, debit or credit wallets, mutate positions, create wallet transactions, create equity snapshots, run settlement, or synthesize fake order data.
- Order execution recalculates and stores actual `executedPrice`, `grossAmount`, `feeAmount`, and `netAmount` at execution time.
- Execute paths use execute-time fresh provider_api asset price and USD/KRW FX evidence, consume the durable quote atomically with writes, and forbid default `admin_manual` execute fallback.
- USD market create and the internal market execute path prepare provider FX evidence before opening the financial transaction, after ownership and committed replay checks. Fresh DB evidence avoids provider calls; otherwise the shared provider refresh coordinator tries Korea EXIM, then ExchangeRate-API, and coalesces concurrent refreshes in this process. Only committed `FxRateSnapshot` rows are re-read inside execution, using the post-lock DB clock and the unchanged 60-second `orders_execute` policy. Refresh does not extend quote TTL or bypass the rate-change guard. Provider failure leaves the existing stale/unavailable selection error and rolls back financial writes. Limit matching remains DB-only and may skip `fx_evidence_unavailable` until fresh evidence arrives.
- `docs/policy-decisions.md` records the active provider-backed execute/write policy decisions (freshness thresholds, maxChangeBps, quote TTL).

## Source Rules

- Order source of truth is `orders`.
- Amount values are strings.
- Timestamps are UTC ISO strings.
- Responses keep the existing `success/data` or `success/error` structure.
- User identity is `request.user.userId`; there is no `x-user-id` fallback.
- MVP crypto is Binance-based USD-settled crypto.
- New Crypto Spot orders use `crypto_spot/USD`; US stocks use `securities/USD`.
- Durable order Quotes and Orders pin `cashWalletScope` together with account and currency.
  Create inherits the Quote; fill/cancel/cleanup use the Order, never asset-type inference.
  Existing orders and active order Quotes are backfilled to Securities without cash,
  reservation or Position moves. Legacy SELL proceeds follow their pinned identity;
  a new SELL of an existing Position follows the new Spot policy. Request hashes
  remain unchanged and committed replay keeps its original result.
- Exact scope guards apply to every cash mutation and failure diagnosis. No wallet fallback.
  See [wallet transfers](wallet-transfers-api-contract.md) for funding Spot USD.
- Upbit/Bithumb and KRW crypto trading are out of MVP scope.
- `CurrencyCode.USDT` is not introduced; Binance `BTCUSDT`/`ETHUSDT` style USDT quote pairs are treated as USD-equivalent for MVP provider_api asset price snapshot storage.
- Orders quote may use fresh eligible `provider_api` market data first.
- Stock MARKET quote/create/execute never carries a previous completed-session price forward. `MARKET_CLOSED` is returned before price freshness selection while closed; after open, the price must belong to the current session. Execute keeps the 10-second threshold. Limit Quote/Create uses the user limit price and permits confirmed CLOSED; matching still requires eligible post-submission regular-session evidence.
- `MARKET_CLOSED` (409) means a CONFIRMED non-trading instant: holiday, weekend, outside session hours, or an operator closure override. When the session cannot be decided at all — a date in a year without a calendar dataset, or the operator override snapshot not yet loaded (cold start) — both market and limit registration are blocked fail-closed, with the distinct code `MARKET_CALENDAR_UNAVAILABLE` (409). Clients must branch on the code, never on the message text. This code is additive; `MARKET_CLOSED` keeps its meaning for real closures.
- `GENERAL_SEASON_ENTRY_REQUIRED` (409, `details.seasonId`): a general account that has not chosen carry-over or reset for the running general-mode season cannot send new quotes, orders, changes, conditional orders, Futures entries, FX or transfers. Replays, cancellations, fills of earlier orders and Futures reduce/close are not affected ([general-season-contract.md](general-season-contract.md) §6).
- Orders create uses the durable quote to start immediate market execution and requires fresh eligible `provider_api` market data at execution time.
- `POST /api/v1/orders/:orderId/execute` is not the required public user flow and is not mounted in the controller; the service method is retained only for internal compatibility/deprecation.
- Current quote is a reference estimate, not a guaranteed execution price. Provider-backed execute reprices at execute time from fresh provider_api data, compares against the quote price/rate, and rejects excessive movement.

## Route

`GET /api/v1/orders`

## Query Parameters

- `seasonId` optional.
  - If omitted, current season selection uses active, upcoming, ended, settled.
- `status` optional.
  - Allowed: `submitted`, `executed`, `canceled`, `rejected`.
- `side` optional.
  - Allowed: `buy`, `sell`.
- `assetId` optional.
- `limit` optional.
  - Default: `50`.
  - Must be a positive integer.
  - Values greater than `100` are clamped to `100`.
- `offset` optional.
  - Default: `0`.
  - Must be a non-negative integer.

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
    "participant": {
      "id": "<string>",
      "status": "<string>",
      "joinedAt": "<UTC ISO string>"
    },
    "filters": {
      "status": "submitted | executed | canceled | rejected | null",
      "side": "buy | sell | null",
      "assetId": "<string | null>"
    },
    "pagination": {
      "limit": 50,
      "offset": 0,
      "total": 0,
      "returned": 0,
      "nextOffset": null
    },
    "orders": [
      {
        "orderId": "<string>",
        "asset": {
          "id": "<string>",
          "symbol": "<string>",
          "name": "<string>",
          "market": "<string>",
          "currencyCode": "KRW | USD"
        },
        "side": "buy | sell",
        "orderType": "market | limit",
        "status": "submitted | executed | canceled | rejected",
        "quantity": "<decimal string>",
        "limitPrice": "<amount string | null>",
        "executedPrice": "<amount string | null>",
        "currencyCode": "KRW | USD",
        "grossAmount": "<amount string | null>",
        "feeAmount": "<amount string | null>",
        "netAmount": "<amount string | null>",
        "assetPriceSnapshotId": "<string | null>",
        "fxRateSnapshotId": "<string | null>",
        "submittedAt": "<UTC ISO string>",
        "executedAt": "<UTC ISO string | null>",
        "canceledAt": "<UTC ISO string | null>",
        "rejectedAt": "<UTC ISO string | null>",
        "rejectReason": "<string | null>",
        "createdAt": "<UTC ISO string>",
        "updatedAt": "<UTC ISO string>"
      }
    ]
  }
}
```

## State Rules

- If the user has not joined the selected season, `data.state` is `not_joined` and `orders` is empty.
- If no current season or selected season exists, `data.state` is `unavailable`.
- Empty order rows for a joined participant are valid: `state = available`, `orders = []`.
- The API does not mutate DB rows.

## POST /api/v1/orders/quote

### Request Body

```json
{
  "assetId": "<string>",
  "side": "buy | sell",
  "orderType": "market optional; limit described below",
  "quantity": "<decimal string; crypto BUY uses amount instead>",
  "limitPrice": "omit for market; required for limit",
  "currencyCode": "KRW | USD optional"
}
```

### Calculation

- Active season and joined participant are required.
- Asset must exist and be active.
- `quantity` must be a positive decimal string, scale <= 6, within `Decimal(24, 8)`. Crypto BUY uses amount instead; stock limit quantities must be integers.
- The market path rejects any provided `limitPrice` with `ORDER_TYPE_NOT_SUPPORTED`. For `orderType=limit`, see Limit Orders below.
- Market orders use fresh eligible `provider_api` asset price first, then latest eligible `admin_manual` fallback with `effectiveAt <= quoteAt`.
- Eligible provider source mapping is domestic KRX -> `kis_krx_realtime_trade`, US NAS/NYS -> `kis_us_delayed_trade`, and BINANCE USD crypto -> `binance_public_rest_24hr_ticker`.
- Provider asset price freshness uses capturedAt age <= 60 seconds and requires `effectiveAt` inside the current stock session. Closed-market carry-forward is not eligible for orders.
- `currencyCode`, if provided, must match `asset.currencyCode`.
- USD assets use fresh `provider_api` USD/KRW first by provider priority (`korea_exim_exchange_rate`, then `exchange_rate_api`), then approved fresh `admin_manual` fallback. Provider FX freshness uses capturedAt age <= 300 seconds; manual fallback uses the existing 60-second rule.
- When no committed provider USD/KRW row is fresh, the quote (market, limit and LOC, including worker-driven conditional quotes) first asks the same shared refresh coordinator as FX quotes and order executes (`orders_quote`, the 300-second quote limit, coalesced with FX quotes in this process), outside any financial transaction, then selects again with the same priority and freshness at the post-refresh clock (2026-10-28). Fresh DB evidence makes no provider call. A refresh that yields no eligible row keeps the existing `FX_RATE_UNAVAILABLE` / `FX_RATE_STALE` errors and writes no quote. The quote TTL still runs from `quoteAt`, and execution still re-selects its own 60-second evidence.
- Missing, stale, future, non-positive, wrong-source, or ineligible provider rows fall back to the existing safe `admin_manual` quote logic.
- `POST /api/v1/orders/quote` exposes optional public-safe `assetPriceSource` and `fxRateSource` metadata. Response shape remains backward-compatible and existing snapshot id fields are preserved.
- Durable quotes have a 15-second default TTL; execute after expiry returns `QUOTE_EXPIRED`.
- Raw provider payloads, `metadataJson`, and secrets are never exposed.
- USD-settled crypto assets follow the same USD asset rule: order currency is USD, new buy/sell resource checks use Crypto Spot USD (legacy lifecycle uses pinned provenance), and `krwGrossAmount`/`krwFeeAmount`/`krwNetAmount` are USD amounts converted through USD/KRW.
- Buy quote validates cash wallet balance read-only.
- Sell quote validates position quantity read-only.
- Creates one active `Quote` row with public-safe source metadata and no raw provider payloads or secrets.

### Market fee pinning (both account modes)

Every new market quote, through the account-scoped or legacy season endpoint,
stores a non-null `Quote.quotedFeeRate`. Season quotes source it from
`Season.tradeFeeRate`; general quotes source it from `GENERAL_TRADE_FEE_RATE`.
Changing that source after quote issuance does not change the quote's fee rate.
Immediate create/execute and existing submitted-market execution use the pin.
Gross, fee and net amounts are recalculated with the actual execute price and
quantity using existing decimal rounding; quote-time amounts are estimates.

Only legacy season market quotes whose `quotedFeeRate` is null retain their
historical season fee fallback. General null quotes and invalid pinned rates
require requote (`QUOTE_MISMATCH`). Committed create replay preserves the stored
response and financial effect; legacy submitted-order execute retains its
`already_executed` response contract with persisted amounts and execution time.
No replay recalculates fees from current configuration. Limit reservation fee
pinning, transaction-time gates and idempotency scope remain unchanged. Quantity-only
hashes remain compatible; crypto BUY hashes bind amount as specified above.

### Response

```json
{
  "success": true,
  "data": {
    "state": "available",
    "season": "<season object>",
    "participant": "<participant object>",
    "asset": {
      "id": "<string>",
      "symbol": "<string>",
      "name": "<string>",
      "market": "<string>",
      "currencyCode": "KRW | USD"
    },
    "side": "buy | sell",
    "orderType": "market | limit",
    "quantity": "<decimal string>",
    "price": "<amount string>",
    "currencyCode": "KRW | USD",
    "grossAmount": "<amount string>",
    "feeRate": "<decimal string>",
    "feeAmount": "<amount string>",
    "netAmount": "<amount string>",
    "krwGrossAmount": "<amount string>",
    "krwFeeAmount": "<amount string>",
    "krwNetAmount": "<amount string>",
    "assetPriceSnapshotId": "<string | null>",
    "fxRateSnapshotId": "<string | null>",
    "assetPriceSource": {
      "sourceType": "provider_api | admin_manual | null",
      "sourceName": "<string | null>",
      "snapshotId": "<string | null>",
      "effectiveAt": "<UTC ISO string | null>",
      "capturedAt": "<UTC ISO string | null>",
      "fallbackUsed": false,
      "fallbackReason": "limit_price_provided | provider_missing | provider_rejected | provider_not_selected | workflow_ineligible | asset_ineligible | fx_pair_ineligible | null",
      "rejectedProviderReason": "<string | null>",
      "freshnessAgeSeconds": 12
    },
    "fxRateSource": {
      "sourceType": "provider_api | admin_manual | null",
      "sourceName": "<string | null>",
      "snapshotId": "<string | null>",
      "effectiveAt": "<UTC ISO string | null>",
      "capturedAt": "<UTC ISO string | null>",
      "fallbackUsed": false,
      "fallbackReason": "<string | null>",
      "rejectedProviderReason": "<string | null>",
      "freshnessAgeSeconds": 12
    },
    "quoteId": "<string>",
    "expiresAt": "<UTC ISO string>",
    "maxChangeBps": "<bps string>",
    "quoteAt": "<UTC ISO string>"
  }
}
```

## POST /api/v1/orders

### Request Body

Same body as `POST /api/v1/orders/quote`.

`idempotencyKey` is required for `POST /api/v1/orders` only:

```json
{
  "assetId": "<string>",
  "side": "buy | sell",
  "orderType": "market optional; limit described below",
  "quantity": "<decimal string; crypto BUY uses amount instead>",
  "limitPrice": "omit for market; required for limit",
  "currencyCode": "KRW | USD optional",
  "quoteId": "<string>",
  "idempotencyKey": "<non-empty string>"
}
```

### Behavior

- Validates `quoteId` and `idempotencyKey` after auth and order body parsing.
- New create requires `quoteId` and market order input.
- Idempotency applies only to `POST /api/v1/orders` create.
- `POST /api/v1/orders/quote` creates a durable quote row but does not require or store an idempotency key.
- The request hash is SHA-256 over canonical JSON for:
  - `assetId`
  - `quoteId`
  - `side`
  - `orderType`
  - `amount` for crypto BUY, otherwise `quantity`
  - `limitPrice`
  - `currencyCode`
- `idempotencyKey` is excluded from the request hash.
- `quoteId` is included in the create idempotency request hash.
- Same `tradingAccountId + idempotencyKey` and same request hash replays the stored create response without creating a second order.
- Same `tradingAccountId + idempotencyKey` and different request hash, including a different `quoteId`, returns `ORDER_IDEMPOTENCY_CONFLICT`.
- Market and limit replay both resolve canonical ownership by account; the
  legacy route first resolves its current SeasonParticipant to that account.
- DB unique constraint `(trading_account_id, idempotency_key)` prevents duplicate order rows under races.
- If create hits a unique race (`P2002`), the service rereads the existing order:
  - same request hash: replay.
  - different request hash: `ORDER_IDEMPOTENCY_CONFLICT`.
- Replay prefers stored `orders.response_payload_json`.
- If stored response is missing, replay falls back to formatting the existing order row.
- New create validates the active durable quote by id, user, trading account, asset, side, orderType, amount intent/canonical quantity, limitPrice, currencyCode, expiry, status, and quote requestHash.
- New create uses the durable quote persisted by `POST /api/v1/orders/quote`, then reprices at execution time from fresh provider_api rows.
- Create response includes `order.quoteId` through the standard order item.
- Execute-time provider repricing determines the actual fill values.
- Creates exactly one `orders` row and finalizes it to `status = executed` on success.
- Stores `idempotencyKey`, `requestHash`, and `responsePayloadJson` on that order row.
- Consumes the quote in the same Prisma transaction as wallet/position/order/ledger writes.
- Debits or credits wallets.
- Creates one `wallet_transactions` row.
- Mutates `positions`.
- Does not create `equity_snapshots`.
- Does not run settlement or scheduler behavior.
- Executed orders are visible from `GET /api/v1/orders` and `GET /api/v1/records?type=orders`.

### Response

```json
{
  "success": true,
  "data": {
    "order": "<GET /api/v1/orders order item with status=executed>",
    "execution": "<executed response payload, same shape as order execution success>"
  }
}
```

## Limit Orders (Full-quantity, GTC-style)

The existing reservation/matcher lifecycle supports both sides without partial
fills or an exchange order book:

- Limit BUY and SELL; full-quantity, GTC-style.
- KRX / US stocks (integer quantities; registration while OPEN or confirmed
  CLOSED, calendar unavailable fail-closed) and Binance USD-equivalent crypto (24h).
- Creating a limit buy reserves cash (`reservedAmount = grossAmount +
  feeAmount`); creating a limit sell reserves existing position quantity
  (`reservedQuantity = quantity`). Both store `status=submitted`.
- The reservation basis is PINNED AT QUOTE TIME on the durable quote
  (`quotedFeeRate`, `quotedGrossAmount`, `quotedFeeAmount`,
  `quotedReservedAmount`). Create reserves exactly those stored values and
  never re-reads a live fee source, so a fee policy change between quote and
  create cannot move the user's reservation or quoted proceeds.
- `grossAmount` / `feeAmount` / `netAmount` / `executedPrice` /
  `executedAt` mean ACTUAL EXECUTION RESULT. A `submitted` or `canceled`
  limit order has all of them **null** until the matcher fills it. An unfilled
  buy carries `reservedAmount`; an unfilled sell carries `reservedQuantity`;
  both pin `reservationFeeRate`. Market orders keep their existing
  executed-amount meaning unchanged.
- Create never executes immediately or reads a provider price — a submitted
  order is filled LATER by the scheduler matcher (when
  `SCHEDULER_LIMIT_ORDER_MATCHING_ENABLED=true`), or changes state through user
  cancel / season / exclusion cleanup. Path A fills at a fresh provider snapshot
  price when it reaches the limit; path B fills at the ORDER's limit price off a
  closed 5m candle touch (buy low / sell high; never the candle extreme as the
  fill price; never the partial submit
  candle; never a candle older than the lookback or closing after season endAt).
  The matcher is scheduler-polling based (PostgreSQL OpsJobLock, no Redis Stream)
  and never places a real exchange order.
- Registration completes against PostgreSQL alone. The validation surface is
  verified TradingContext, asset, market session, quote, and wallet/position;
  Redis or provider WebSocket state never gates a limit quote/create, and the
  matcher is independent (the money commits in PostgreSQL fill transactions).
- Wallet meaning: `balanceAmount` (total owned cash, valuation input; never
  reduced by a reservation), `reservedAmount` (locked by submitted limit
  buys), `availableAmount = balance - reserved` (derived server-side, never
  stored). Every ordinary cash debit (market buy, FX source debit) is
  atomically guarded by `balance - reserved >= amount` in one SQL UPDATE.
- Position meaning for sells: `quantity` remains total owned quantity and
  valuation input; `reservedQuantity` is unavailable to another market/limit
  sell. Registration/cancel changes only that fence, not owned quantity.
- No WalletTransaction is written at registration or cancel. A buy changes the
  wallet reservation; a sell changes the position reservation; fill writes the
  normal order ledger and position/wallet effects.
- Total-asset valuation (home/portfolio/ranking/equity snapshot/settlement/
  records) keeps using the full `balanceAmount`; reservations never reduce
  총자산.
- Feature flag `LIMIT_ORDER_ENABLED` (default **false**): when off, limit
  QUOTE/CREATE are rejected with `LIMIT_ORDER_DISABLED`, but cancel,
  season-end cleanup, and exclusion cleanup keep working so reserved cash or
  quantity can always be released. Accepted values are exactly `true` / `false` /
  `1` / `0` (trimmed, case-insensitive, so `TRUE` and `False` are fine);
  omitting the variable means false. Any other value — `yes`, `enabled`,
  `tru`, or an explicitly empty string — **fails startup** instead of being
  silently read as off. Automatic matching has its own flag,
  `SCHEDULER_LIMIT_ORDER_MATCHING_ENABLED` (default false); quote/create return
  the additive server-authoritative `executionPolicy` object reflecting it
  (`autoExecutionEnabled` true → `mode: "scheduler_snapshot_candle"`, else
  `reservation_only`).
- Create's final TTL/season/stock-session checks use DB `clock_timestamp()`
  after Quote → Season → TradingAccount → SeasonParticipant authorization locks,
  before the wallet/position reservation write. The same time becomes submittedAt.
- No public execute API, provider order API, liquidity allocation, or
  partial fill exists for limit orders; the internal order-execute path
  rejects `orderType=limit` with `LIMIT_ORDER_EXECUTION_PATH_NOT_SUPPORTED`.
- Quote TTL (15s) only bounds how long the quote can be turned into an
  order; the created `submitted` order itself has no expiry (GTC) and is
  unaffected by the quote expiring afterwards.
- Lifecycle: season end (`season_lifecycle_transition` job) cancels
  submitted limit orders of ended seasons with `cancelReason=season_ended`
  and releases their reservations (bounded batches, idempotent,
  self-healing); participant exclusion does the same in the exclusion
  transaction with `cancelReason=participant_excluded`. Settlement is
  blocked with `OPEN_LIMIT_ORDER_RESERVATIONS` while any submitted limit
  order, non-zero wallet reservation, or non-zero position reservation remains.

### Limit Quote (`POST /api/v1/orders/quote` with `orderType: "limit"`)

Request: `assetId`, `side: "buy" | "sell"`, `orderType: "limit"`,
`amount` for crypto BUY or `quantity` otherwise, `limitPrice` (positive decimal string, scale ≤ 8), optional `currencyCode`
matching the asset settlement currency. `orderType` omitted keeps the
historical market default; a market request carrying `limitPrice` keeps the
historical `ORDER_TYPE_NOT_SUPPORTED` rejection.

Behavior: `quotedPrice = limitPrice` (no provider price, no
`assetPriceSnapshotId`, no fake source metadata; USD assets still resolve a
fresh USD/KRW snapshot for the KRW display conversion exactly like market
quotes). Rejects read-only with `INSUFFICIENT_AVAILABLE_BALANCE` when
`availableAmount` cannot cover the reservation. The wallet is never mutated
at quote time.

Additive response fields (limit quotes only): `limitPrice`,
`quotedFeeRate`, `quotedGrossAmount`, `quotedFeeAmount`,
`quotedReservedAmount`, `reservedAmount`, `walletReservedBefore`,
`walletAvailableBefore`, `estimatedReservedAfter`,
`estimatedAvailableAfter`. The existing `estimatedWalletBalanceAfter` /
`estimatedPositionQuantityAfter` keep their market meaning of "as if
eventually filled"; registration itself changes neither balance nor
position.

Field meanings:

| Field                     | Meaning                                                                                         |
| ------------------------- | ----------------------------------------------------------------------------------------------- |
| `limitPrice`              | The price the user set. `quotedPrice` equals it.                                                |
| `quotedFeeRate`           | TradingContext fee rate captured AT QUOTE TIME. Create uses this rate, not a live lookup.       |
| `quotedGrossAmount`       | `round8(limitPrice × quantity)` at quote time. An ESTIMATE for an unfilled order, never a fill. |
| `quotedFeeAmount`         | `round8(quotedGrossAmount × quotedFeeRate)`. Also an estimate.                                  |
| `quotedReservedAmount`    | Buy only: `round8(gross + fee)` — the cash create will actually lock.                          |
| `quotedNetAmount`         | Sell only: `round8(gross - fee)` — estimated proceeds if later filled at the limit.            |
| `reservedAmount`          | Pre-existing alias of `quotedReservedAmount`, kept for current clients.                         |
| `walletBalanceBefore`     | Total owned cash before the reservation.                                                        |
| `walletReservedBefore`    | Cash already locked by other submitted limit buys.                                              |
| `walletAvailableBefore`   | `walletBalanceBefore - walletReservedBefore`.                                                   |
| `estimatedReservedAfter`  | `walletReservedBefore + quotedReservedAmount`.                                                  |
| `estimatedAvailableAfter` | `walletAvailableBefore - quotedReservedAmount`.                                                 |

The generic `grossAmount` / `feeRate` / `feeAmount` / `netAmount` fields stay
present with side-aware estimates so existing clients keep working; the
`quoted*` names state which values are pinned and binding.

### Limit Create (`POST /api/v1/orders` with `orderType: "limit"`)

Same durable-quote validation as market orders (TTL 15s, `QUOTE_MISMATCH`
covers assetId/side/orderType/amount intent/canonical quantity/limitPrice/currency/hash). In ONE
transaction: atomic cash or position reservation (two concurrent creates can
never double-book the same available balance/quantity), `submitted` order row
(stores side-appropriate `reservedAmount`/`reservedQuantity` and the quote-time
`reservationFeeRate` for the future execution phase),
quote consumption, and the idempotent response payload. Any failure rolls
the reservation back. Idempotency: same quote + same key + same payload
replays the stored response; same quote + same key + different
limitPrice/quantity/amount/orderType/assetId → `ORDER_IDEMPOTENCY_CONFLICT`. The
replay runs BEFORE `LIMIT_ORDER_ENABLED`, before the create-service wiring
check and before every health gate — see *Limit-create replay ordering and
operational errors* at the end of this document.

**In-transaction re-validation and lock order.** The season and participant
checks that run before the transaction are a fast-fail courtesy only; an
operator can exclude the participant or end the season in the gap between
them and the commit. Financial correctness therefore rests on re-reading
both against LOCKED rows inside the create transaction, in this order:

1. `Quote` — `SELECT ... FOR UPDATE` (serializes creates/executes on one quote).
2. Read participant ids to locate lock targets only.
3. `Season` — `FOR SHARE`.
4. Season `TradingAccount` — `FOR SHARE` (authorization only).
5. `SeasonParticipant` — `FOR SHARE` for limit registration. Financial
   execution instead takes `FOR NO KEY UPDATE` up front because it writes
   participant valuation/fill count; it never upgrades a shared lock later.
6. Verify owner/account/season links against the locked rows. After remaining
   order locks, read `clock_timestamp()` and validate status/window/TTL/session.
7. Guarded wallet/position reservation, order insert and quote consumption.

This follows the current writers: ranking/settlement lock Season first;
operator exclusion updates Account then Participant before order cleanup.
Limit registration does not serialize other registrations on authorization
rows. Execution serializes participant writes without a lock-upgrade race.
General transactions retain Account `FOR UPDATE` before Order/wallet/position
work for their TWR fence and never acquire season locks. Cancel and cleanup
continue to use Order → reservation owner, without acquiring lifecycle locks.

The earlier Participant → Season description reflected older settlement code.
It is superseded by the current Season-first writer ordering above. Either
registration commits first and cleanup releases its reservation, or lifecycle
mutation commits first and registration fails; no new reservation escapes the
authorization check. Full-fill-only, BUY/SELL reservations and cleanup policy
are unchanged.

Reservation basis: create reads `quotedFeeRate` / `quotedGrossAmount` /
`quotedFeeAmount` / `quotedReservedAmount` off the quote and re-validates
them (all present, non-negative, fee rate in `[0, 1]`, and the triple
re-derivable from the quote's own `limitPrice × quantity` through the
canonical rounding chain). A quote that fails these checks is rejected with
`QUOTE_RESERVATION_BASIS_INVALID` (409) — there is deliberately no fallback
to the live season fee rate, because silently repricing the reservation is
the exact failure this pinning exists to prevent. `Order.reservedAmount` is
set to `quotedReservedAmount` and `Order.reservationFeeRate` to
`quotedFeeRate`.

Response: the standard order payload (with additive `reservedAmount`,
`reservationReleasedAt`, `cancelReason`, `matchingSource`, `matchedAt`,
`triggerEventId`, `triggerEventAt`, `candleEvidence` fields) plus
`execution: { state: "submitted", submittedAt, quoteId, reservedAmount,
reservationFeeRate, duplicate }` plus additive `executionPolicy`. On the order payload
`status=submitted`, `orderType=limit`, `side`, `limitPrice` and
`quantity` are set, `reservationReleasedAt` is null, and `grossAmount`,
`feeAmount`, `netAmount`, `executedPrice`, `executedAt` are all **null** —
nothing was executed. No provider price fields, no walletTransactionId, no
positionId.

### Limit-on-Close flag (2026-10-12, current)

Additive `limitOnClose: true` on a KRX stock BUY limit quote/create
(`LOC_ORDERS_ENABLED`, default false). It reuses this limit quote/create,
reservation, cancel and cleanup contract, binds the order to the session open
at the post-lock DB clock and settles only on final dated close evidence; the
continuous matcher never fills it. Absent/false keeps existing request and hash
bytes. Responses add `order.limitOnClose` for LOC orders only, and an executed
LOC links `orders.session_close_evidence_id`. Full contract:
[Conditional BUY / LOC](conditional-buy-and-loc-contract.md).

## POST /api/v1/orders/:orderId/cancel

Cancels the caller's own SUBMITTED limit order and releases its cash or
position-quantity reservation. NOT gated by `LIMIT_ORDER_ENABLED`.

### Request

- `orderId` path parameter is required. Request body is ignored.

### Behavior

- Lock order: Order row (`SELECT ... FOR UPDATE`, ownership enforced in the
  locking query) → CashWallet (buy) or Position (sell) guarded release. Release and
  the `submitted → canceled` flip commit in one transaction, so the
  reservation is released exactly once even under concurrent cancels.
- Market orders keep the historical `ORDER_CANCEL_NOT_SUPPORTED` (410).
- `executed` / `rejected` orders → `ORDER_NOT_CANCELABLE` (409).
- Already `canceled` → idempotent success replay
  (`execution.alreadyCanceled: true`, no second release).
- Sets `canceledAt`, `cancelReason: "user_canceled"`,
  `reservationReleasedAt`. Owned cash/quantity is unchanged; only the
  reservation fence is released; no WalletTransaction.
- Cancel works regardless of season status so stale reservations can
  always be freed by the user.

### Response

`data.order` is the standard order payload; `data.execution` is
`{ state: "not_executed", reason: "ORDER_CANCELED_BEFORE_EXECUTION",
message, alreadyCanceled, reservedAmountReleased, reservedQuantityReleased }`.

`cancelReason` canonical values: `user_canceled`, `season_ended`,
`participant_excluded` (safe for direct display; no internal detail).

## POST /api/v1/orders/:orderId/execute

This endpoint is not currently exposed by `OrdersController`. The retained service method is internal compatibility/deprecation code only. The required public user flow is `POST /api/v1/orders` with a durable `quoteId` and `idempotencyKey`, which immediately executes market orders.

The retained internal method rejects every limit order with
`LIMIT_ORDER_EXECUTION_PATH_NOT_SUPPORTED`. Limit fills use the separate
scheduler matcher and reservation-aware execution service described above.

### Request

- `orderId` path parameter is required.
- Request body is optional and ignored in this MVP.
- Execute does not accept `idempotencyKey`; `orderId` is the command identity.
- Uses `request.user.userId`; no `x-user-id` fallback.

### Behavior

- Missing auth returns `UNAUTHORIZED`.
- Empty `orderId` returns `INVALID_ORDER_ID`.
- Missing or unowned orders return `ORDER_NOT_FOUND`.
- The order's season must be active; ended/settled/upcoming seasons cannot execute.
- This internal execute path accepts only market orders; limits return `LIMIT_ORDER_EXECUTION_PATH_NOT_SUPPORTED`.
- Only `status = submitted` can create a new execution.
- `status = executed` returns a duplicate current-state response without wallet, position, ledger, or order mutation.
- `status = canceled` and `status = rejected` return `ORDER_NOT_EXECUTABLE`.
- Execute does not reuse create idempotency fields:
  - `orders.idempotencyKey`
  - `orders.requestHash`
  - `orders.responsePayloadJson`
- Already executed duplicate response is not an exact original execute replay. It is a current-state order response from the current row.
- Submitted order gross/fee/net values are estimates only. Execute recalculates actual values and stores them on the order.
- Execute requires `order.quoteId` and active matching `order.quote`.
- Expired quotes return `QUOTE_EXPIRED`; consumed/non-active quotes return `QUOTE_NOT_ACTIVE`; mismatched quotes return `QUOTE_MISMATCH`.
- Market orders select a fresh eligible provider_api asset price snapshot:
  - same asset.
  - same currency.
  - `sourceType = provider_api`.
  - expected sourceName by asset class/market.
  - `price > 0`.
  - `capturedAt <= executedAt`.
  - `effectiveAt <= executedAt`.
  - `executedAt - capturedAt <= 10_000ms`.
  - ordered by `effectiveAt desc`, `capturedAt desc`, `createdAt desc`.
- Market orders compare quote `quotedPrice` against execute price using `quote.maxChangeBps`; excessive movement returns `RATE_CHANGED_REQUOTE_REQUIRED`.
- USD orders debit or credit the USD wallet. FX is not used to convert wallet amounts.
- USD orders select a fresh eligible provider_api USD/KRW snapshot for audit/KRW evidence and store `fxRateSnapshotId`.
- If quote had `quotedRate`, USD FX movement beyond 30 bps returns `RATE_CHANGED_REQUOTE_REQUIRED`.
- Execute forbids default `admin_manual` fallback. Provider missing/stale/unavailable returns provider error before wallet/position mutation.
- Binance crypto USD orders are USD orders for wallet/position/ledger purposes.
- KRW orders store `fxRateSnapshotId = null`.
- Buy execute:
  - guarded conditional cash wallet debit by `balanceAmount >= netAmount`.
  - create or update position.
  - average cost includes buy fee through `netAmount / quantity`.
  - creates one `wallet_transactions` row with `direction = debit`, `txType = order_buy`, `referenceType = order`.
  - finalizes order to `executed` with actual execution fields.
- Sell execute:
  - guarded conditional position decrement by `quantity >= sell quantity`.
  - realized PnL delta is `netAmount - oldAverageCost * sellQuantity`.
  - `positions.realizedPnlKrw` is incremented by the realized PnL delta in KRW assets, or by the USD realized PnL delta converted with the execution USD/KRW rate for USD assets. It is not recalculated from later FX snapshots.
  - credits cash wallet by `netAmount`.
  - creates one `wallet_transactions` row with `direction = credit`, `txType = order_sell`, `referenceType = order`.
  - finalizes order to `executed` with actual execution fields.
- Wallet mutation, position mutation, wallet transaction creation, and order finalization run in one Prisma transaction.
- Quote consume runs in the same Prisma transaction before wallet/position/order mutation; if consume fails, the transaction rolls back and returns `QUOTE_NOT_ACTIVE`.
- Guarded order finalization uses `id + tradingAccountId + status = submitted`.
- If finalization affects zero rows after prior writes inside the transaction, execute returns `ORDER_EXECUTION_CONFLICT` and rolls back all prior writes.
- Execute creates one `SnapshotReason.order_executed` `equity_snapshots` row in
  the financial transaction. It creates no `daily_portfolio_snapshots`, no
  synchronous `season_rankings`, no settlement rows, no scheduler/provider
  calls, and no separate fee wallet transaction row; ranking refresh remains
  an asynchronous post-commit action when its service is wired.
- Executed orders are visible from `GET /api/v1/orders` and `GET /api/v1/records?type=orders`.
- Order wallet transactions are visible from `GET /api/v1/records?type=wallets`.
- Updated wallet balances are visible from `GET /api/v1/wallets`.

### Success Response

```json
{
  "success": true,
  "data": {
    "order": "<GET /api/v1/orders order item with status=executed>",
    "execution": {
      "state": "executed",
      "executedAt": "<UTC ISO string>",
      "priceSource": "provider_api",
      "quoteId": "<string>",
      "quotedPrice": "<amount string>",
      "executePrice": "<amount string>",
      "priceChangeBps": "<bps string | null>",
      "quotedRate": "<amount string | null>",
      "executeRate": "<amount string | null>",
      "rateChangeBps": "<bps string | null>",
      "assetPriceSource": "<public-safe source metadata | null>",
      "fxRateSource": "<public-safe source metadata | null>",
      "assetPriceSnapshotId": "<string>",
      "fxRateSnapshotId": "<string | null>",
      "walletTransactionId": "<string>",
      "walletBalanceAfter": "<amount string>",
      "positionId": "<string | null>",
      "duplicate": false
    }
  }
}
```

### Already Executed Response

```json
{
  "success": true,
  "data": {
    "order": "<current executed order item>",
    "execution": {
      "state": "already_executed",
      "executedAt": "<UTC ISO string | null>",
      "priceSource": "provider_api",
      "quoteId": "<string | null>",
      "quotedPrice": "<amount string | null>",
      "executePrice": "<amount string | null>",
      "priceChangeBps": null,
      "quotedRate": "<amount string | null>",
      "executeRate": null,
      "rateChangeBps": null,
      "assetPriceSource": null,
      "fxRateSource": null,
      "assetPriceSnapshotId": "<string | null>",
      "fxRateSnapshotId": "<string | null>",
      "walletTransactionId": null,
      "walletBalanceAfter": null,
      "positionId": null,
      "duplicate": true
    }
  }
}
```

## Error Codes

- `INVALID_ORDER_INPUT` (400; amount/quantity contract mismatch)
- `INVALID_AMOUNT` (400; invalid amount or unrepresentable quantity/notional)
- `FRACTIONAL_LIMIT_ORDER_NOT_SUPPORTED` (400; stock limit quantity is not an integer)
- `MARKET_CLOSED` (409; stock market orders only)
- `MARKET_CALENDAR_UNAVAILABLE` (409; stock market and limit registration)

- `UNAUTHORIZED`
- `INVALID_ORDER_ID`
- `ORDER_NOT_FOUND`
- `ORDER_CANCEL_NOT_SUPPORTED`
- `ORDER_NOT_CANCELABLE`
- `ORDER_CANCEL_CONFLICT`
- `LIMIT_ORDER_DISABLED` (limit quote/create while the feature flag is off)
- `LIMIT_ORDER_EXECUTION_PATH_NOT_SUPPORTED` (internal execute path refuses
  limit orders; scheduler matching owns limit execution)
- `LIMIT_BUY_ONLY` is retained as a legacy client/error enum but the current
  writer no longer emits it; limit sell is supported.
- `INVALID_LIMIT_PRICE`
- `INSUFFICIENT_AVAILABLE_BALANCE` (balance - reserved cannot cover the reservation)
- `ORDER_RESERVATION_CONFLICT`
- `ORDER_RESERVATION_INCONSISTENT`
- `ORDER_NOT_EXECUTABLE`
- `ORDER_EXECUTION_CONFLICT`
- `ORDER_PRICE_UNAVAILABLE`
- `ASSET_PRICE_UNAVAILABLE`
- `PRICE_STALE`
- `PROVIDER_RATE_UNAVAILABLE`
- `PROVIDER_RATE_STALE`
- `RATE_CHANGED_REQUOTE_REQUIRED`
- `CONFLICT`
- `QUOTE_REQUIRED`
- `QUOTE_NOT_FOUND`
- `QUOTE_NOT_ACTIVE`
- `QUOTE_EXPIRED`
- `QUOTE_MISMATCH`
- `ORDER_LIMIT_NOT_MARKETABLE`
- `ORDER_EXECUTION_TRANSACTION_FAILED`
- `INVALID_IDEMPOTENCY_KEY`
- `ORDER_IDEMPOTENCY_CONFLICT`
- `INVALID_ORDER_STATUS`
- `INVALID_ORDER_SIDE`
- `INVALID_ORDER_TYPE`
- `INVALID_ASSET_ID`
- `INVALID_QUANTITY`
- `INVALID_LIMIT_PRICE`
- `INVALID_CURRENCY_CODE`
- `ASSET_CURRENCY_MISMATCH`
- `SEASON_NOT_ACTIVE`
- `SEASON_NOT_JOINED`
- `ASSET_NOT_FOUND`
- `ASSET_INACTIVE`
- `ASSET_PRICE_UNAVAILABLE`
- `FX_RATE_UNAVAILABLE`
- `FX_RATE_STALE`
- `INSUFFICIENT_BALANCE`
- `INSUFFICIENT_QUANTITY`
- `INVALID_LIMIT`
- `INVALID_OFFSET`

## Intentionally Not Implemented Here

- Partial fills, an exchange-style order book, or a new matching engine.
- Real exchange/provider authenticated order placement.
- A public manual execute endpoint for limit orders.
- Execute-specific replay separate from the order's stored create response.

## Limit fill result fields

A scheduler-filled limit order carries the same actual-result fields as a
market fill: `executedPrice` (path A: snapshot price / path B: the limit
price), `grossAmount`, `feeAmount`, `netAmount` (buy `gross + fee`, sell
`gross - fee`, at the pinned `reservationFeeRate`), `executedAt`,
`reservationReleasedAt`, and exactly one
evidence link — path A `assetPriceSnapshotId`, path B `limitOrderCandleEvidenceId`
(the other is null). These are null while `submitted` or `canceled`. The
event-era provenance fields (`matchingSource`, `triggerEventId`, …) do not
exist. `limit_order_candle_evidences` is never surfaced as a price snapshot, so
it cannot affect current price / valuation / ranking.

## Limit-create replay ordering and operational errors

Automatic matcher diagnostics are internal bounded `OpsJobRun.resultJson`
summaries (see `scheduler-ops-foundation.md`). They distinguish Path A selection
failure / before-submission / limit-not-crossed from Path B eligibility / order
boundary / season horizon / no-touch, then execution skip from safe execution
error. Path A retains priority and snapshot execution price; Path B retains the
earliest eligible closed 5m touch and order limit execution price. Financial,
reservation, cancellation and transaction-clock policies are unchanged. Only
already-read evidence is observed; candidate prefilter exclusions and upstream
runtime causes are outside this diagnostic boundary. No raw financial/price or
error payload is saved and no HTTP AdminDiagnostic context is created for the
background job. This adds no public API or schema contract.

For either limit side, `POST /api/v1/orders` runs in exactly this order:

1. authenticate the caller;
2. parse the body and compute the canonical request hash (`quoteId`,
   `assetId`, `side`, `orderType`, `amount` for crypto BUY or `quantity` otherwise,
   `limitPrice`, `currencyCode`) —
   a body too malformed to hash still returns its ordinary validation error;
3. look up the caller's existing order **for that quote**;
4. if one exists and the hash matches, return the stored first
   `responsePayloadJson` unchanged — **and stop**;
5. if one exists and the hash differs, return `ORDER_IDEMPOTENCY_CONFLICT`;
6. only with no existing order: `LIMIT_ORDER_ENABLED`, create-service wiring,
   active season, participant status, market session, then the create
   transaction.

**The replay precedes the feature flag and the service wiring, not just the
health gates.** A create that already committed owes its caller the response
the system already produced, whatever has happened since — including an
emergency `LIMIT_ORDER_ENABLED=false` rollback, or an instance deployed without
`LimitOrderCreateService`. The flag exists to stop NEW registrations; using it
to withhold a committed response would fail precisely the retries this replay
exists to absorb. A genuinely new quote under a flag-off deployment still gets
`LIMIT_ORDER_DISABLED`, and on an unwired instance still gets
`LIMIT_ORDER_SERVICE_UNAVAILABLE`.

A replay consumes no quote again, reserves no cash again, inserts no order,
performs no database write at all, and reads no active season — so it still
works after the season ended.

### Idempotency lookup scope

The replay is keyed on `(quoteId, idempotencyKey, owner)` and requires
`orderType = limit`. OWNERSHIP IS PART OF THE DATABASE QUERY (a relation
filter on the caller's `userId`), not an application-side comparison on a row
fetched by `quoteId` alone — another user's order row is never even read into
the process.

`Order.quoteId` is UNIQUE, and every limit create carries a durable quote that
is user-scoped and consumed exactly once, so this scope is EQUAL to a real
database uniqueness constraint. The only uniqueness the database enforces on
the key itself is `(seasonParticipantId, idempotencyKey)` — a key is unique
within a season PARTICIPATION, not across a user's lifetime. A lookup scoped to
`(userId, idempotencyKey)` was therefore strictly wider than the constraint it
replayed and had to break ties itself (newest first), so a client reusing one
key across two seasons — which the schema permits — had its season-1 retry
resolved to the season-2 order and answered `ORDER_IDEMPOTENCY_CONFLICT`
although both requests were individually valid.

**Cross-season policy:** the same `idempotencyKey` MAY be reused in a later
season. Each request resolves to the order created from its own quote, and each
retry replays that order.

`ORDER_IDEMPOTENCY_CONFLICT` (409) is returned when, for the caller's OWN
consumed quote:

- the stored order's request hash differs;
- the quote is presented under a different `idempotencyKey`;
- the quote was already consumed by a market order.

**Another user's `quoteId` is indistinguishable from a `quoteId` that never
existed.** Both return no row from the ownership-scoped replay lookup and
proceed through the SAME gates to the same user-scoped quote validation,
ending in the same error (`QUOTE_NOT_FOUND` when the gates pass; the same
gate error as any new create otherwise). The response can therefore not be
used to probe whether someone else's quote exists or was consumed, and
another user's order is never replayed and never disclosed. (Previously a
foreign consumed `quoteId` answered `ORDER_IDEMPOTENCY_CONFLICT` immediately
while a nonexistent one did not — an ownership-information side channel.)

No public or manual limit execute route exists, and no `/api/v2` route
exists. Automatic fills happen ONLY through the scheduler matcher (paths A/B);
the internal execute path rejects `orderType=limit` with
`LIMIT_ORDER_EXECUTION_PATH_NOT_SUPPORTED`. `LIMIT_ORDER_DISABLED` gates new
registration. The matcher's own error codes
(`LIMIT_ORDER_EXECUTION_CONFLICT`, `ORDER_RESERVATION_INCONSISTENT`,
`LIMIT_ORDER_MATCHING_DISABLED`, `LIMIT_ORDER_EVIDENCE_INVALID`,
`LIMIT_ORDER_CANDLE_NOT_ELIGIBLE`) are internal/operational — they never reach a
user-facing quote/create/cancel response.

`executionPolicy` on quote/create responses is additive and server-authoritative
(shown here with matching enabled):

```jsonc
"executionPolicy": {
  "autoExecutionEnabled": true,
  "mode": "scheduler_snapshot_candle",
  "triggerType": "provider_snapshot_or_closed_candle",
  "fullFillOnly": true,
  "candleInterval": "5m",
  "candleExecutionPricePolicy": "limit_price"
}
```

When matching is off it reports `autoExecutionEnabled: false`,
`mode: "reservation_only"`, `triggerType: null`, `candleInterval: null`,
`candleExecutionPricePolicy: null`.
