# Assets API Contract

## Product availability

The Binance Spot fixed universe is 100 since 2026-10-16 (the earlier 25 kept,
75 added; [binance-crypto-100-2026-ytd.md](binance-crypto-100-2026-ytd.md)).
The 21 active Futures-only underlyings (`BINANCE_FUTURES_ONLY_ASSETS`: HYPEUSDT
and twenty more; PUMP/BCH/FIL/AAVE became Spot by the Spot ranking) are excluded from Spot list/search,
including `includeInactive=true`, and return `ASSET_NOT_FOUND` from generic
Spot detail/price/candles. Ticker/candle/order-book subscriptions reject them
using the existing WS error contracts. Spot quote/create/execute, Limit matching
and Spot protection registration also reject them on the server. They remain
valid operational Assets for their separate Futures Last/Mark/financial paths.
Historical holdings and financial reads retain their IDs and existing evidence.

## Status

- `GET /api/v1/assets` read-only MVP is implemented.
- `GET /api/v1/assets/:assetId` read-only MVP is implemented.
- `GET /api/v1/assets/:assetId/candles` supports domestic stock candles through KOSCOM and US stock candles through KIS — or, with `US_STOCK_PRICE_PROVIDER=tiingo` (2026-10-17), stored Tiingo candles only — and crypto chart candles through Binance Spot klines.
- The list/detail API is for order-screen asset discovery, search, selection, and detail confirmation before calling order quote/create. The candles subresource is a chart-display read path.
- With `withPrice=true`, the API reads existing `assets`, fresh eligible `provider_api` price/FX snapshots first, and existing safe `admin_manual` fallback snapshots.
- List/detail price reads use existing DB snapshots and do not call external providers. The candles subresource may call KOSCOM, KIS or Binance public market-data endpoints for chart display only. No Assets API path ingests provider data, generates snapshots/rankings, settles seasons, grants rewards, or mutates business rows.
- Do not add fake/static/sample business price data, Prisma schema changes, migrations, package changes, lockfile changes, or seed changes from this contract.

## Source Rules

- Amount values are strings.
- Timestamps are UTC ISO strings.
- Responses keep the existing `success/data` or `success/error` structure.
- User identity is `request.user.userId`; there is no `x-user-id` fallback.
- MVP crypto is Binance-based USD-settled crypto and uses `CurrencyCode.USD`.
- `CurrencyCode.USDT` is not part of the MVP.
- Asset price is best-effort per asset. Missing market data must not fake values or hide the asset.
- `provider_api` is allowed only for `withPrice=true` list/detail price and USD/KRW conversion in this read-only workflow.
- Eligible asset providers are `kis_krx_realtime_trade` for KRX-family domestic stocks, `kis_us_delayed_trade` for NAS/NYS US stocks (`tiingo_us_reference_price` instead when `US_STOCK_PRICE_PROVIDER=tiingo`, 2026-10-17, with no `admin_manual` fallback for US stocks), and `binance_public_rest_24hr_ticker` for BINANCE USD crypto.
- Eligible USD/KRW FX provider priority is `korea_exim_exchange_rate`, then `exchange_rate_api`.
- While a stock market is open, provider asset freshness requires the configured `capturedAt` threshold and an `effectiveAt` inside the current asset session. While closed, read/display may use only a provider price from that asset market's latest completed session; it never skips back to an older session. Crypto remains continuously fresh by `capturedAt`. Provider FX freshness is unchanged.
- A closed KRX market (2026-10-18, display only) shows the KOSCOM daily (`koscom_history`) close of its latest completed session whenever that session's confirmed daily row exists, ahead of the session's stored snapshots: `assetPriceSnapshotId=null`, `priceSource.sourceName=koscom_history`, `fallbackReason=market_closed_krx_last_close`, `priceEffectiveAt` = that session's regular close (the session the price belongs to), `priceCapturedAt` = the daily row's receipt. It is KOSCOM's value as stored (provisional — the NXT after-market last price — until KOSCOM finalizes the bar), not necessarily the 15:30 auction print. Without that row the selection above applies; it is never used while the market is open, and orders, valuation, settlement and ranking never read it. Policy: `policy-decisions.md` 「국내주식 휴장 시 표시 종가」.
- US pre-market/after-hours (2026-11-10, `US_STOCK_EXTENDED_HOURS_PRICE_ENABLED`, default off): inside the current New York pre-market (04:00 → open) or after-hours (close → 20:00, 17:00 on an early close) the read first shows that window's newest `tiingo_us_extended_reference_price` row (`priceSource.sourceName` says so; no capturedAt limit inside the window, never an earlier window's row), else the closed-market rules above. `changeRate` is then measured against the latest completed session's confirmed Tiingo EOD close. US asset rows add `extendedHoursSession` (`pre_market` | `after_hours` | null; absent with the switch off); `marketStatus` stays the regular session's (`closed`), so market orders stay blocked. Snapshot tickers carry the same field. Details: [us-extended-hours.md](us-extended-hours.md).
- Missing, stale, future, non-positive, wrong-source, or ineligible provider rows fall back to existing `admin_manual` selection.
- The price payload may include optional public-safe `priceSource` and `fxRateSource` metadata for source/outage visibility. Raw provider payloads, `metadataJson`, and secrets are never exposed.
- `displayPriceDecimals` (additive, nullable) is the number of decimal places a client should use for that asset's UNIT price. It comes from the provider's own tick size — for Binance assets, `PRICE_FILTER.tickSize` on the public `GET /api/v3/exchangeInfo` (BTC/ETH/BNB/SOL/ZEC = 2, LINK = 3, XRP/TRX/XLM = 4, DOGE = 5); every non-Binance asset is `null`, meaning "keep the currency's default formatting". It is present on the list item, the detail asset, `GET /api/v1/assets/:assetId/price`, and the `/api/v1/ws` `asset_ticker` payload, and all four report the same value for the same asset. Clients must not infer decimals from a price's magnitude. It applies to unit prices only — wallet balances, order totals and fees keep the currency's own formatting (USD 2 decimals). Existing clients that ignore the field are unaffected; there is no `/api/v2`.
- For Binance assets the price is the Binance **Spot last trade price** (the `24hrTicker` `c` field), not a Futures/mark/index price, not bid/ask, and not a cross-exchange average. USDT pairs are treated as USD-equivalent, so a comparison against a Futures screen or a USDT/USD basis can legitimately differ.

## Role Compared With Other APIs

- Home `topPositions`: top-5 home dashboard summary for positions the user already holds.
- Positions API: full list of positions the user already holds.
- Assets API: list/detail of assets the user can search and select before placing an order.

## Guest (signed-out) reads — 2026-10-30

The app's 「로그인 없이 둘러보기」 reads market data without a token. These
account-free routes are `@OptionalAuth()`: `GET /api/v1/assets` (list/search),
`GET /api/v1/assets/:assetId`, `GET /api/v1/assets/:assetId/candles`, and for
futures `GET /api/v1/futures/instruments` (the contract list),
`GET /api/v1/futures/instruments/:instrumentId/candles` and
`GET /api/v1/fx/rates/current` (the contract's won figure). A request that
sends `Authorization` is still verified by the global guard, and a signed-in
read is unchanged.

- `GUEST_MARKET_DATA_ASSET_TYPES` (comma-separated `domestic_stock`,
  `us_stock`, `crypto`, `crypto_futures`, or `none`) is the whole anonymous
  scope. Unset/empty — the default — is every market: the operator confirmed
  on 2026-10-30 that the providers (KOSCOM for domestic stocks, Tiingo/KIS for
  US stocks, Binance Spot and USDⓈ-M, and the USD/KRW sources Korea EXIM and
  ExchangeRate-API behind won figures) allow display to signed-out visitors.
  A list narrows it; `none` turns guest market data off, so every anonymous
  read is the existing `401 UNAUTHORIZED` before query validation and any
  database read (`GuestMarketDataGuard` / `GuestFuturesMarketDataGuard` run
  after the global guard, before pipes). The three asset types open the spot
  reads only; `crypto_futures` opens the three futures reads only (spot
  `crypto` never opens futures, nor the reverse). An unknown or repeated value,
  or `none` with others, refuses to boot.
- Anonymous list: an explicit `assetType` outside the scope is `401
  UNAUTHORIZED`; an all-type list/search reads only the scope (reported as
  `filters.assetTypes`, which also keys the sort snapshot apart from signed-in
  lists). `includeInactive` is read as `false` and `sortRefresh` as `false`
  (the snapshot reuse window is 2 s), so an anonymous caller cannot force a
  whole-universe rebuild.
- Anonymous detail/candles: `404 ASSET_NOT_FOUND` as before, then `401
  UNAUTHORIZED` for an asset outside the scope, before any candle or provider
  read.
- Anonymous futures list: `{ evaluatedAt, instruments }` — the account route's
  instrument projection (Futures Last, Mark, their evidence, 24h
  `marketStats`), without `tradingAccountId` or `capabilities`. Contract
  candles are the same response a member reads. The USD/KRW read never
  refreshes the provider for an anonymous caller.
- Not guest-readable: `GET /assets/:assetId/price`, `/api/v1/ws` (tickers,
  candles, order books) and every account, portfolio, wallet, order, position,
  account-scoped futures (`/trading-accounts/:accountId/futures/*`), FX
  quote/execute/exchanges, record and ranking route.
  `src/auth/route-access.spec.ts` pins the full set of tokenless routes.
- Without the socket the app re-reads these routes while a screen is in front
  (lists 10 s, detail 5 s, spot charts 30 s, futures at the member intervals);
  every read is served from the server's stored snapshots and shared candle
  caches, never a per-visitor provider call.
- Admin diagnostics stay role-gated (`request.user.role === 'admin'`), so an
  anonymous response never carries them.

## Tradability responsibilities

Assets list/detail `tradable` describes only the asset, market session and
selected price data. It does not query the current season, participation,
participant status, or a selected trading account. Authentication remains
required (except the guest-readable types above), but no accountId is required
for market data.

The blocking order is inactive asset → closed/unknown market → unavailable or
stale price/FX conversion evidence under the existing source policies. The
existing `withPrice=false` metadata-only contract skips price reads/validation;
its tradable flag is not a guarantee that an executable price exists.
Market and Order discovery use priced responses. Legacy season reason names
may remain in the type for compatibility, but new Assets responses never emit
`SEASON_NOT_ACTIVE` or `SEASON_NOT_JOINED`.

Selected-account capability owns permission for new orders and FX. General
accounts are independent of season participation; season accounts additionally
require an active season in `[startAt, endAt)` and an active participant.
An excluded participant can therefore see a healthy BTC asset with
`tradable=true` while their account has `canTrade=false`. Reads and permitted
reservation cancellation remain available. Backend quote/create/execute keeps
final authority, including transaction-time locks and revalidation. Fee pinning
and matching policies are unchanged.

## GET /api/v1/assets

HTTP query scalar fields are runtime-validated before service parsing. Duplicate
values and bracket array/object forms return the existing field error code with
HTTP 400; free-text shape errors use `VALIDATION_ERROR`. See the shared
[HTTP query contract](http-query-validation.md) for defaults, compatibility and
the full endpoint audit. Existing limit clamping and blank optional values remain unchanged.

### Query Parameters

- `assetType` optional.
  - Allowed: `domestic_stock`, `us_stock`, `crypto`.
- `currencyCode` optional.
  - Allowed: `KRW`, `USD`.
- `market` optional string.
  - Exact match against existing `assets.market` values such as `KRX`, `NASDAQ`, `NYSE`, or `BINANCE`.
- `search` optional string.
  - Partial match against `symbol` or `name`.
  - Current implementation uses Prisma case-insensitive string filtering.
- `includeInactive` optional.
  - Default: `false`.
  - Allowed: `true`, `false`.
  - Because the current schema has `assets.isActive`, `false` returns only `isActive = true` assets.
- `withPrice` optional.
  - Default: `true`.
  - Allowed: `true`, `false`.
  - `false` returns asset metadata only and does not query price or FX snapshots.
- `limit` optional.
  - Default: `50`.
  - Must be a positive integer.
  - Values greater than `100` are clamped to `100`.
- `offset` optional.
  - Default: `0`.
  - Must be a non-negative integer.

### Available Response

```json
{
  "success": true,
  "data": {
    "state": "available",
    "filters": {
      "assetType": null,
      "currencyCode": null,
      "market": null,
      "search": null,
      "includeInactive": false,
      "withPrice": true
    },
    "pagination": {
      "limit": 50,
      "offset": 0,
      "total": 0,
      "returned": 0,
      "nextOffset": null
    },
    "assets": [
      {
        "assetId": "<string>",
        "symbol": "<string>",
        "name": "<string>",
        "market": "<string>",
        "assetType": "domestic_stock | us_stock | crypto",
        "currencyCode": "KRW | USD",
        "displayPriceDecimals": "<integer | null>",
        "isActive": true,
        "changeRate": "<decimal string | null>",
        "price": {
          "state": "available",
          "currentPrice": "<decimal string>",
          "changeRate": "<decimal string | null>",
          "priceCurrency": "KRW | USD",
          "priceKrwState": "available",
          "priceKrw": "<decimal string>",
          "assetPriceSnapshotId": "<string>",
          "priceEffectiveAt": "<UTC ISO string>",
          "priceCapturedAt": "<UTC ISO string>",
          "priceSource": {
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
          }
        }
      }
    ],
    "priceErrors": []
  }
}
```

When `withPrice=false`, each asset item omits `price`, and `priceErrors` is empty.

### Price Unavailable Response

If the asset price snapshot itself is missing, only that asset's `price` becomes unavailable.

```json
{
  "price": {
    "state": "unavailable",
    "reason": "ASSET_PRICE_UNAVAILABLE",
    "message": "<string>"
  }
}
```

If a USD asset has an eligible asset price but USD/KRW is missing or stale, `price.state` remains `available` and only KRW conversion is unavailable.

```json
{
  "price": {
    "state": "available",
    "currentPrice": "<decimal string>",
    "changeRate": "<decimal string | null>",
    "priceCurrency": "USD",
    "priceKrwState": "unavailable",
    "priceKrwReason": "FX_RATE_UNAVAILABLE | FX_RATE_STALE",
    "priceKrwMessage": "<string>",
    "assetPriceSnapshotId": "<string>",
    "priceEffectiveAt": "<UTC ISO string>",
    "priceCapturedAt": "<UTC ISO string>",
    "priceSource": "<source metadata object>",
    "fxRateSource": "<source metadata object | optional>"
  }
}
```

`priceErrors` mirrors asset-level unavailable price or KRW conversion states:

```json
{
  "assetId": "<string>",
  "code": "ASSET_PRICE_UNAVAILABLE | FX_RATE_UNAVAILABLE | FX_RATE_STALE",
  "message": "<string>"
}
```

### State Rules

- Empty asset rows are valid: `state = available`, `assets = []`.
- Price data absence does not hide the asset.
- `changeRate` is a percent string calculated from the immediately previous positive `asset_price_snapshots.price` row for the same asset and price currency: `(currentPrice - previousPrice) / previousPrice * 100`. It remains `null` when no previous positive price snapshot exists or the base price is zero or negative.
- Provider-specific ticker change fields are not part of the API contract. WebSocket/ticker-ingested price rows use the same previous-positive-snapshot rule, so `changeRate` may be `null` until enough snapshot history exists.
- Asset list/detail/price responses must not expose raw provider payloads, tokens, secrets, or private ledger data.
- KRW assets can return `priceKrw` without USD/KRW FX.
- USD assets use fresh `provider_api` ExchangeRate-API USD/KRW first, then fresh approved `admin_manual` USD/KRW fallback for `priceKrw`.
- USD/KRW missing or stale makes only `priceKrwState = unavailable`.
- Asset price uses fresh eligible `provider_api` first, then latest eligible `admin_manual` fallback.
- `priceSource.fallbackUsed=true` means provider price was missing/rejected/ineligible and the displayed price used fallback metadata. `fxRateSource.fallbackUsed=true` has the same meaning for USD/KRW conversion.
- Open-market provider asset price freshness threshold is capturedAt age <= 60 seconds plus current-session `effectiveAt`. Closed-market KRX/US display uses the latest completed session price regardless of absolute captured age. Existing `admin_manual` fallback keeps the established latest eligible `effectiveAt <= valuationAt` behavior.

This market-aware selection is also used by the initial `/api/v1/ws` `asset_ticker` snapshot. No public response field or `/api/v1` route changed.

Realtime `asset_ticker` events carry a provider price that is NEWER than any stored snapshot, so their KRW value is recomputed from the currently eligible USD/KRW snapshot (same source-eligibility policy as REST; served from a 2-second in-memory cache on the realtime path) instead of being copied from the snapshot the local price no longer belongs to. If no eligible FX row exists, the event keeps the local price and reports `priceKrwState=unavailable` with `priceKrwReason=FX_RATE_UNAVAILABLE | FX_RATE_STALE` — a fresh local price is never paired with an older KRW conversion. KRW-priced assets need no conversion. The frontend applies the same rule when overlaying a ticker onto a REST list row, and the detail screen uses the latest ticker's local price + KRW state + `priceSource` as one set (a ticker-unavailable KRW is shown unavailable; the REST KRW never fills in next to a newer local price).

Realtime `asset_ticker` events are built from the provider event plus in-memory caches — per event there is no asset row read, no `asset_price_snapshots` read, and no snapshot `changeRate` recomputation. Consequences for clients:

- realtime events always have `assetPriceSnapshotId: null`; ordering/dedup uses `priceCapturedAt`/`priceEffectiveAt` (always present on realtime events),
- `changeRate` on a realtime event is the provider's own field (Binance `P`) or `null` (KIS trades carry none),
- the 3-second snapshot poller can additionally deliver a snapshot-backed message for a row the throttled writer just created; the shared frontend accept policy drops it when older than the latest realtime event,
- slow sockets get latest-only delivery: past a buffered-bytes threshold the server coalesces tickers per asset (newest wins, queue capped per client) and flushes when the socket drains; the counters are visible at `GET /readiness` → `data.assetTicker`.

A realtime event carries its OWN `priceKrwState`, `priceKrwReason`,
`priceKrwMessage` and `fxRateSource` for the conversion of that price. Clients
must consume the ticker as one set — local price, KRW state/reason, price
source, FX source, captured/effective time, freshness and display decimals —
and must not backfill any of those from the REST snapshot while a realtime
price is displayed.

### Sorting

Default sorting is DB-level:

1. `symbol asc`
2. `assetId asc`

## GET /api/v1/assets/:assetId

### Behavior

- Returns asset metadata, price state, and a trading note for the selected asset.
- If the asset does not exist, returns `NOT_FOUND` with `ASSET_NOT_FOUND`.
- Detail lookup returns the asset by id and does not require provider credentials.
- Detail lookup does not create or mutate any rows.

### Available Response

```json
{
  "success": true,
  "data": {
    "state": "available",
    "asset": {
      "assetId": "<string>",
      "symbol": "<string>",
      "name": "<string>",
      "market": "<string>",
      "assetType": "domestic_stock | us_stock | crypto",
      "currencyCode": "KRW | USD",
      "displayPriceDecimals": "<integer | null>",
      "isActive": true,
      "price": "<same price object as list>",
      "tradingNote": {
        "walletCurrency": "KRW | USD",
        "settlementCurrency": "KRW | USD",
        "message": "<string>"
      }
    },
    "priceErrors": []
  }
}
```

Trading note policy:

- `domestic_stock` uses the KRW wallet.
- `us_stock` uses the USD wallet.
- `crypto` is USD-settled and uses the USD wallet under the current MVP policy.

## GET /api/v1/assets/:assetId/candles

### Behavior

- Returns chart-compatible candles for existing assets without mutating DB rows.
- `domestic_stock` uses KOSCOM v3 with preserved PostgreSQL KIS history; see [KOSCOM contract](koscom-market-data.md). Source metadata can be `koscom`, `kis`, or `mixed`; chart intervals and Decimal fields are preserved.
- `us_stock` keeps the existing KIS overseas candle behavior while `US_STOCK_PRICE_PROVIDER=kis`. With `tiingo` (2026-10-17, [tiingo-us-equity-official.md](tiingo-us-equity-official.md)) US candles are served from PostgreSQL only — stored Tiingo 5m (and 15m/30m/1h aggregates), stored 4h synthesized from complete 5m, end-of-day RAW 1d/1w — never a KIS row, legacy read or on-demand sync; the response `source` is `{ provider: 'tiingo', persisted: true, priceAdjustment: 'raw', sourceProviders, marketCode, requestedCount, returnedCount }` (the trial variant keeps `persisted: false`). Session windows (`prevN_open`, `96d`) use the US exchange calendar (2024 data added for the 576-session daily window). In either mode a US stock reads only the current provider's rows.
- `crypto` uses Binance Spot `GET /api/v3/klines` only. Binance Futures `/fapi/v1/klines` and authenticated Binance APIs are never used for these Spot candles; USDⓈ-M contract klines are served only by the separate futures chart route `GET /api/v1/futures/instruments/:instrumentId/candles` ([long-range-4h-candles.md](long-range-4h-candles.md)).
- Crypto candles are display-only and are not used for orders, quotes, valuation, ranking, settlement, scheduler jobs, `asset_price_snapshots`, or `fx_rate_snapshots`.
- Crypto symbol normalization uses the asset symbol: `BTC` -> `BTCUSDT`, `ETH` -> `ETHUSDT`, existing `BTCUSDT` stays unchanged, and `BTC/USD`, `BTC-USD`, or `BTC_USD` normalize to `BTCUSDT`.
- Binance USDT quote pairs are treated as USD-equivalent market data under the current MVP policy.
- `GET /api/v1/assets/:assetId/candles` supports interval values: `1m`, `5m`, `15m`, `30m`, `1h`, `4h`, `1d`, `1w`.
- The frontend asset detail chart tabs use the same order: `1m`, `5m`, `15m`, `30m`, `1h`, `4h`, `1d`, `1w`.
- 그 외 interval은 validation error로 처리한다.
- 필요 시 서버가 더 짧은 원천 candle을 집계해 상위 interval candle을 생성한다.
- `15m`, `30m`, `1h`, `4h` are aggregated at read time from the STORED `5m`
  feed (45-day default retention), never from a separate stored table — except
  `range=96d` (4h only; KRX stocks and crypto read stored history; US stocks
  have no stored 4h history and get their 5m-aggregated window), which serves the stored
  COMPLETED 4h history (Spot native klines / KRX verified KOSCOM 10-minute
  history, 180-day retention) plus the 5m-aggregated recent buckets, one
  source per bucket and never the same `time` twice
  ([long-range-4h-candles.md](long-range-4h-candles.md)). Until that
  baseline is seeded for the requested window the endpoint answers
  `ASSET_CANDLES_BASELINE_NOT_READY` (503) instead of returning a truncated
  provider-direct page; clients show a "preparing" state and retry. See
  [`candle-live-operations.md`](candle-live-operations.md).
- Raw Binance rows, raw provider payloads, metadata JSON, and secrets are never exposed.

### Query Parameters

- `interval` optional. Default is `5m`.
  - Allowed for all asset candle types: `1m`, `5m`, `15m`, `30m`, `1h`, `4h`, `1d`, `1w`.
- `range` optional. Default is `1d`.
  - Allowed: `1d`, `3d`, `7d`, `14d`, `30d`, `prev_open`, `prev2_open`, `1y`,
    `season`, `96d`.
  - `1d` / `3d` / `7d` / `14d` / `30d` / `1y` are rolling windows: exactly
    N x 24h before the request clock up to the request clock. `3d` is the
    window the `15m` chart tab requests; `14d` is what `30m` and `1h` request;
    `30d` is what the US-stock `4h` tab requests.
  - `96d` (2026-10-13) is the long-range 4h window: `interval` must be `4h`
    (default when omitted); crypto = rolling 96 x 24h; stocks = the 96th
    previous real exchange session open up to now (96 completed sessions +
    today) on the KRX or US calendar. US stocks were added 2026-10-14 (they
    previously answered 400); only real candles are returned, so a short
    history is a shorter chart.
  - `prev_open` / `prev2_open` anchor at the previous (or second previous) real
    market session open, `season` at the current season start.
  - Every interval is allowed for every other range; unknown values are
    `ASSET_CANDLES_INVALID_RANGE`.
- `limit` optional.
  - Default: `100`.
  - Must be a positive integer.
  - Values greater than `1000` (the Binance single-call cap) are clamped to
    `1000`; per-provider caps clamp lower when a provider call is made. The
    chart tabs send `288` (`3d`/`15m`), `672` (`14d`/`30m`), `336` (`14d`/`1h`),
    `600` (`96d`/`4h`, every market), and a
    database answer echoes the requested value in `source.requestedCount`.
- `date` optional `YYYY-MM-DD`.
  - When present for crypto, Binance receives UTC `startTime` at that date's start and `endTime` at that date's end unless `to` is provided.
- `to` optional `HHmmss` or ISO datetime.
  - When present for crypto, Binance receives UTC millisecond `endTime`.

### Response

```json
{
  "success": true,
  "data": {
    "state": "available",
    "asset": {
      "id": "<asset id>",
      "symbol": "BTC",
      "name": "Bitcoin",
      "assetType": "crypto",
      "market": "BINANCE",
      "priceCurrency": "USD"
    },
    "interval": "5m",
    "requestedDate": "2026-06-21",
    "candles": [
      {
        "time": "2026-06-21T04:00:00.000Z",
        "open": "65000.00000000",
        "high": "65100.00000000",
        "low": "64900.00000000",
        "close": "65050.00000000",
        "volume": "12.34567800",
        "amount": "802000.00000000",
        "sourceDate": "2026-06-21",
        "sourceTime": "2026-06-21T04:00:00.000Z"
      }
    ],
    "source": {
      "provider": "binance",
      "endpoint": "/api/v3/klines",
      "symbol": "BTCUSDT",
      "interval": "5m",
      "requestedCount": 100,
      "returnedCount": 1
    }
  }
}
```

`state` is `available` when candles are returned and `empty` when Binance returns an empty crypto row array.

## Error Codes

- `UNAUTHORIZED`
- `ASSET_NOT_FOUND`
- `INVALID_ASSET_TYPE`
- `INVALID_CURRENCY_CODE`
- `INVALID_INCLUDE_INACTIVE`
- `INVALID_WITH_PRICE`
- `INVALID_LIMIT`
- `INVALID_OFFSET`
- `ASSET_CANDLES_INVALID_INTERVAL`
- `ASSET_CANDLES_INVALID_RANGE`
- `ASSET_CANDLES_UNSUPPORTED_SYMBOL`
- `ASSET_CANDLES_PROVIDER_ERROR`
- `ASSET_CANDLES_PROVIDER_UNAVAILABLE`
- `ASSET_CANDLES_PROVIDER_MALFORMED_RESPONSE`
- `ASSET_CANDLES_BASELINE_NOT_READY` (503) — the stored 5m baseline for this
  window is still being prepared, so the aggregated `15m`/`30m`/`1h`/`4h`
  answer would be incomplete. Not a provider outage: the client shows
  "차트 데이터를 준비 중입니다." and retries.

## Not Implemented

- External provider API calls from list/detail asset price reads.
- Provider ingestion trigger APIs from the Assets API.
- Scheduler/batch generation.
- Settlement/reward integration.
- Matching engine, partial fill, or durable quote.
- Fake/static/sample business price fallback.
- Crypto candle frontend integration.
- Crypto candle DB persistence.
- Binance Futures prices in Spot asset reads. Public Mark Price ingestion is
  isolated in the [F2 risk domain](futures-risk-contract.md).
- Binance authenticated API.
## Market list sorting (2026-10-02)

`GET /api/v1/assets` accepts additive `sortBy=turnover|changeRate` and
`sortOrder=asc|desc` (both criteria support asc and desc). Omitted sorting keeps symbol/id ASC.
Explicit sorting requires `withPrice=true`. All matching assets, including search
results, are priced using the existing selector, sorted with Decimal comparisons,
then paginated. Null metrics sort last in both directions; ties use symbol/id ASC.

Sorted responses include `sortSnapshot`; pass it with subsequent offsets and the
same filters. It identifies an immutable, ten-minute server result. Expired or
mismatched snapshots return `ASSET_SORT_SNAPSHOT_EXPIRED` / `INVALID_SORT_SNAPSHOT`;
restart at offset 0. Realtime overlays do not change this order. Refresh starts a
new result with optional `sortRefresh=true` (only valid with sorting, offset 0,
and no `sortSnapshot`). Ordinary first-page requests with the same public filters
reuse a result for at most two seconds; this reuse window is separate from the
ten-minute continuation lifetime. User ID, offset and limit are not result identity.
`favoritesOnly=true` (2026-12-24, signed-in only) narrows that same shared result to
the caller's favorites before paging and is not result identity either
([market favorites](market-favorites-contract.md)).
Authentication still applies. The existing Redis connection shares snapshots
across instances when configured; both Redis and the process cache retain at most
200 results, with oldest-created eviction. Expiry or eviction can require a restart
before ten minutes. Local copies preserve same-instance continuity during Redis
outages; an instance without the token fails explicitly instead of mixing pages.

Only public asset/price/source metadata and public price errors are cached.
Admin diagnostics are assembled under the current request context for failed rows
in the returned page, using the snapshot valuation time. If a later DB correction
no longer reproduces a cached failure, the diagnostic identifies the cached
baseline failure. No request ID, stack, raw provider evidence or account data is
stored in a shared result. Operators receive the same public presentation as users.

Failed row diagnostics explicitly receive the selector's local evidence (workflow,
threshold, decision, rejected candidate timestamps and fallback presence). They
never inherit shared request evidence or other rows' mutable context. Candidate
price evidence uses a positive-value check rather than an unnecessary exact amount.

Concurrent identical misses coalesce per process; simultaneous misses on different
instances can each build an immutable result without a distributed lock.

Sorted list items expose nullable decimal-string `turnover` and `turnoverPeriod`
(`session`, `rolling_24h` or `last_completed_session`). Turnover comes from the
selected eligible provider price snapshot's stored, untruncated evidence — with
the daily-row exceptions below (US on Tiingo, closed KRX):

- KRX: WebSocket ACML_TR_PBMN, REST current-price acml_tr_pbmn, or exact-date
  session-close acml_tr_pbmn; cumulative session notional in KRW.
- KRX while the market is closed and the shown price is the KOSCOM daily close
  (2026-10-18): that same daily row's accumulated trade value (`amount` =
  KOSCOM `accTrdval`, KRW), `turnoverPeriod=last_completed_session`; a row
  without `amount` yields null. Like the price it is KOSCOM's daily value
  (provisional until finalized, NXT trades included). Read for all closed KRX
  candidates in one query from stored rows; sorting and the home TOP 5 only.
- US (KIS provider): WebSocket TAMT or REST current-price tamt; cumulative
  session notional in USD, with the existing delayed-feed semantics.
- US (`US_STOCK_PRICE_PROVIDER=tiingo`, 2026-10-17 product decision): Tiingo
  price evidence carries no notional, so turnover is computed, not
  provider-summed: **raw `close` × raw `volume` of the confirmed `tiingo_eod`
  1d row of the latest completed US regular session**, in USD,
  `turnoverPeriod=last_completed_session`. While the market is open that is the
  previous session; never an older session (between the close and the arrival
  of that session's end-of-day row, turnover is null). Same row checks as the
  closed-market last close (closed row of exactly that session's New York
  daily window, received after the close, positive consistent O/H/L/C) plus a
  finite, non-negative volume; adjusted fields are never used. Only rows whose
  price is available get it. It is read for all US candidates in one query
  from stored rows (no provider call on a list request) and serves sorting and
  the home TOP 5 only — never orders, fills, valuation, ranking, settlement or
  any ledger. The UI label stays `거래대금`.
- Crypto: Binance REST 24hr ticker quoteVolume or WebSocket 24hr ticker q;
  rolling 24-hour USDT notional, following the existing USDT-as-USD policy.
  This is not a UTC calendar-day candle amount.
  For `binance_spot_ws_ticker`, the stored provider wrapper has
  `messageType=spot_ws_ticker`. Its inner `payload` preserves the original
  frame: direct `24hrTicker` evidence uses `payload.q`, and a combined
  `<symbol>@ticker` frame uses `payload.data.q`. Both require `e=24hrTicker`.
  Readers unwrap only these known envelopes and use the selected price
  snapshot's evidence; they never search recursively or mix WS price with
  REST turnover.

Closed stocks use the last eligible observation from the latest completed
session under the existing price selector. The last observation is not guaranteed
to be the final full-session aggregate. Missing, truncated, invalid, unsupported
or manual evidence yields null, never zero. Quantity/volume, price-times-volume
and candle aggregations are not turnover fallbacks (the US-on-Tiingo
end-of-day value and the closed-KRX daily value above are defined sources,
not fallbacks for missing evidence). No FX conversion is introduced
for sorting. All-market search keeps the existing name/symbol filter and sorts its
matches by the chosen native metric; it does not introduce relevance ranking or
cross-currency conversion. The removed volume sort is rejected rather than aliased.

Provider field references: [KIS domestic current price](https://github.com/koreainvestment/open-trading-api/blob/main/examples_llm/domestic_stock/inquire_price/chk_inquire_price.py),
[KIS overseas current price](https://github.com/koreainvestment/open-trading-api/blob/main/examples_llm/overseas_stock/price/chk_price.py),
[Binance REST](https://github.com/binance/binance-spot-api-docs/blob/master/rest-api.md),
[Binance streams](https://github.com/binance/binance-spot-api-docs/blob/master/web-socket-streams.md).

### Admin selection evidence

For current-DB-role admin only, `priceErrors[].diagnostic.evidence` includes
source-by-source observed candidate counts/rejection reasons, evaluation time,
resolved workflow freshness, market session and filtered manual fallback result.
USD-to-KRW conversion failures carry the local FX selection evidence. Raw
price/rate values are excluded from this diagnostic projection. HTTP status,
ordinary error codes/messages and successful price/source payloads are unchanged.
Each row explicitly supplies its own evidence; request/shared cache context is not
inherited. The source observation boundaries are documented in
[provider selection diagnostics](provider-ingestion-foundation.md#admin-selection-failure-evidence).

### WebSocket asynchronous message failures

Unexpected message-processing failures return the existing generic WS error
shape: `{ "type": "error", "code": "SUBSCRIPTION_FAILED", "message":
"Subscription could not be completed. Please retry." }`. This fixed fallback
does not replace channel-specific domain validation errors. Server logs retain
only `websocket_message_failed` / `WS_MESSAGE_FAILED`, without raw DB errors,
queries, payloads or credentials. The connection remains available for retry;
other clients and their subscriptions are preserved. Ticker/candle validation
in flight cannot register a subscription after unsubscribe or disconnect.
Existing candle-overlay stale and order-book unavailable contracts remain intact.

## Tiingo trial (US equities, 2026-10-14)

Additive, default OFF ([tiingo-us-equity-trial.md](tiingo-us-equity-trial.md)):

- For an allow-listed US equity, asset reads and `asset_ticker` use the
  memory-only Tiingo reference price: `priceSource.sourceName =
  tiingo_equity_reference_price`, `assetPriceSnapshotId = null` (no stored
  row). There is no KIS/admin fallback; an unavailable price is
  `ASSET_PRICE_UNAVAILABLE`.
- Its candles answer with `source.provider = 'tiingo'` and the additive fields
  `dataset`, `marketCode`, `persisted:false`, `priceAdjustment`, `coverage`,
  `requestedSessions`, `coveredSessions`, `currentCandleTime`. A provider
  failure with nothing to return is 503 `ASSET_CANDLES_PROVIDER_UNAVAILABLE`.
- Estimated best bid/ask: `/api/v1/ws` channel `asset_estimated_quote`
  (see the trial document); never the `asset_order_book` ladder.
