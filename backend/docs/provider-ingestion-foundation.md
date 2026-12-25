# Provider Ingestion Foundation

Explicit operator-run provider ingestion foundation, including an operator/admin HTTP trigger. Scheduler/Ops integration is documented separately in `docs/scheduler-ops-foundation.md`; US KIS price ingestion is owned by the long-lived WebSocket streaming service, while scheduler KIS jobs are fallback/manual/debug one-shot runs. Read-only/quote and operator-run daily snapshot `provider_api` source eligibility are implemented separately for the allowed workflows only (see `docs/policy-decisions.md`).

The fixed stock universe (first phase 15 domestic + 25 US, expanded on 2026-10-17 to 70 domestic + 100 US) is defined in `src/providers/kis/kis-fixed-asset-universe.ts`. Only the 25 first-phase US symbols are the default KIS runtime watchlist (the KIS watchlist is capped at 41; the expansion is KOSCOM/Tiingo only); `KIS_DOMESTIC_SYMBOLS` no longer selects a transport target. Existing asset IDs and seed definitions are preserved. Domestic collection now follows the [KOSCOM v3 contract](koscom-market-data.md), using active domestic assets and official market lists. Domestic KIS endpoint/parser descriptions below document retained historical compatibility, not enabled runtime collection.

The fixed 100-symbol Binance Spot universe is defined in `src/providers/binance/binance-fixed-asset-universe.ts`. The original ten contracts are retained; fifteen additions are selected by cumulative 2026-01-01 through 2026-09-18 UTC daily USDT quote volume ([record](binance-universe-2026-ytd.md)), and seventy-five more by cumulative 2026-01-01 through 2026-10-15 volume ([record](binance-crypto-100-2026-ytd.md)) for rankings, exclusions, precision and verification. The list stays fixed after selection. Assets are stored as `market=BINANCE`, `assetType=crypto`, `currencyCode=priceCurrency=settlementCurrency=USD` (USDT-as-USD MVP policy — no `CurrencyCode.USDT`), with Prisma-default UUID ids. Seed them with `pnpm dev:seed-binance-universe -- --apply`, which validates every symbol against the public `GET /api/v3/exchangeInfo` (exact symbol, `status=TRADING`, Spot permission, `quoteAsset=USDT`, matching `baseAsset`) before any write and upserts on the `(market, symbol)` key in one transaction; a single validation failure aborts with no DB change. `BINANCE_REST_BASE_URL` overrides the `https://api.binance.com` default. Register both universes plus the non-destructive dev baseline in one idempotent step with `pnpm dev:recover-local-data -- --apply`.

## Scope

This foundation supports market data provider configuration, secret redaction, raw payload truncation, Korea EXIM exchange USD/KRW snapshot ingestion, ExchangeRate-API USD/KRW snapshot ingestion, Binance public crypto price snapshot ingestion, KIS WebSocket trade price snapshot ingestion, KIS REST current-price ingestion, KIS REST hoga/orderbook snapshot ingestion, and an operator/admin HTTP trigger for these market-data paths.

This project remains a virtual trading app. External provider APIs are used only for market data evidence. Real orders, account linkage, balances, deposits, withdrawals, fills, and trading endpoints are not implemented.

## Application market-data boundary

Provider transports, authentication, raw symbols, and payload parsing remain in `src/providers/`. The app WebSocket gateway now subscribes to `MarketPriceEventService`, which normalizes existing KIS/Binance local price events into an asset ID, price, currency, source name, timestamps, delay status, snapshot status, and optional top of book. Missing bid/ask data stays absent. `ProviderPricePubSubService` accepts the existing Redis price messages and normalizes them at receive time; the Redis wire format is unchanged for current publishers. Provider stream names, TR IDs, raw payloads, and credentials do not enter the app ticker event.

`MarketOrderBookSubscriptionService` resolves the current Binance order-book universe and expected units/label before gateway fan-out. The gateway handles only mapped asset IDs and normalized `AssetOrderBook` levels. This does not make KIS hoga snapshots an execution-price source. The current Binance depth feed and KIS REST hoga snapshot flow remain distinct capabilities; a provider without depth must not be given a synthetic book.

Price snapshots, stored candles, and live candle events already have internal normalized forms. In particular, managed candle serving reads stored candles, while provider-specific fetch/normalization runs in the KIS/Binance candle ingestion adapters. The legacy direct candle fallback in `AssetCandlesService` still contains KIS/Binance request and response handling, including provider-specific public `source` metadata. Replacing that fallback or its public metadata needs separate compatibility work; this change does not claim it is provider independent.

`sourceType`, `sourceName`, `effectiveAt`, `capturedAt`, asset mapping, currency, freshness, and source priority retain their current meanings. `market-daily-candle-source.ts` keeps the current stored daily-candle source names used for display change rate at the provider boundary. `source-eligibility.policy.ts` remains the explicit financial-use gate for each source name; onboarding another stock provider requires a deliberate policy review there. The normalized realtime and order-book boundaries do not alter quote/create/execute prices, valuation, market sessions, or settlement. Provider-specific data availability is represented by the presence of a price event, top-of-book data, stored candle, or order-book depth, not by fabricated values.

## Implemented Providers

### Tiingo FX Interbank (USD/KRW, 2026-12-26)

- Source name `tiingo_fx_usdkrw`; `GET /tiingo/fx/usdkrw/top` every 30 s by one
  server, stored only when the market quote is new (post-close quotes during
  official closures are rejected). Default off (`TIINGO_FX_ENABLED`),
  independent of the US-equity Tiingo switch. Activation/rollback transitions are
  persisted in `fx_provider_mode_history` for consistent historical evaluation.
  With it on, outage failover waits 3 min (independent of the 15 min closing and
  reopen-grace windows), the `provider_fx_ingest` job stores the daily Korea
  EXIM notice once per business day instead of re-reading it, and a failed run
  waits 10 minutes. Contract: `docs/usd-krw-rate-system.md`.

### Korea EXIM Exchange

- Source name is `korea_exim_exchange_rate`.
- Uses `GET https://oapi.koreaexim.go.kr/site/program/financial/exchangeJSON`.
- Sends `authkey`, KST `YYYYMMDD` `searchdate`, and `data=AP01`.
- Reads the USD row by `CUR_UNIT`/`cur_unit` with case-insensitive `USD` prefix matching.
- Parses `DEAL_BAS_R`/`deal_bas_r` as KRW per 1 USD after removing commas, then stores it at 8 decimal places.
- Looks back from the current KST date through `KOREA_EXIM_EXCHANGE_LOOKBACK_DAYS` to tolerate weekends, holidays, or no-data dates.
- Inserts `fx_rate_snapshots` rows with `sourceType=provider_api`, `sourceName=korea_exim_exchange_rate`, `baseCurrency=USD`, `quoteCurrency=KRW`, `effectiveAt=<searchDate KST 00:00 converted to UTC>`, and `capturedAt=<provider receive time>`.
- Stores only safe metadata such as provider, searchDate, curUnit, curName, and dealBasR. It does not store the full raw provider payload.
- Actual auth keys must live only in `.env.local`; `.env.example` keeps `KOREA_EXIM_EXCHANGE_AUTH_KEY=` blank. Error messages and responses must not expose auth keys or full request URLs.
- `/fx quote`, `/fx execute`, and `GET /api/v1/fx/rates/current` prefer this provider when fresh/available.

### ExchangeRate-API

- Uses `/v6/{API_KEY}/latest/USD`.
- Reads `conversion_rates.KRW` as KRW per 1 USD.
- Inserts `fx_rate_snapshots` rows with `sourceType=provider_api`, `baseCurrency=USD`, and `quoteCurrency=KRW`.
- Uses provider update time when present; otherwise uses the server receive time as `effectiveAt`.
- Supports dry-run with fetch and parse, but no DB write.
- Does not print or store the API key in result output or raw payload JSON.

### Binance Public Market Data

Binance REST requires shared Redis coordination; see [Binance REST limits](binance-rest-limits.md) for 429/418 cooldown, request admission and recovery. WebSocket ingestion remains independent.

- Uses public REST market data only.
- Does not use Binance API key or secret.
- Symbols come from ONE source of truth. When `BINANCE_CRYPTO_SYMBOLS` is unset/blank, both `ProviderConfigService.binance.symbols` (general ticker WebSocket) and `resolveEnvProviderTargets().binanceSymbols` (REST env targeting) fall back to `BINANCE_FIXED_SYMBOLS` (the fixed 100-symbol universe); there is no separate `['BTCUSDT','ETHUSDT']` default in either place. `active_assets`/`merged` targeting instead builds symbols from the registered active DB assets, so all registered coins are covered, not just BTC/ETH.
- REST 24hr ticker ingestion writes snapshots with `sourceName=binance_public_rest_24hr_ticker`; the Spot ticker WebSocket writes `sourceName=binance_spot_ws_ticker`. Both are eligible for crypto reads (`BINANCE_CRYPTO_USD_PROVIDER_SOURCE_PRIORITY`), so a coin is "price available" once either source has a fresh row.
- In live-candle mode (`CANDLE_LIVE_STREAMING_ENABLED=true` + `CANDLE_LIVE_BINANCE_ENABLED=true`) the standalone ticker streaming service is disabled, so the live-candle supervisor's single owned Binance connection subscribes BOTH `<symbol>@kline_5m` (candles) AND `<symbol>@ticker`, routing ticker frames through the shared `BinanceWebSocketIngestionService` so `asset_price_snapshots` keep updating for the REST-backed market list. Startup backfill reuses `SCHEDULER_PROVIDER_INGESTION_RUN_ON_STARTUP` (no second startup ingestion path).
- Inserts `asset_price_snapshots` rows with `sourceType=provider_api` and `currencyCode=USD` only when an existing active `BINANCE` crypto asset mapping is unambiguous.
- Does not create fake assets.
- MVP treats Binance USDT quote pairs as USD-equivalent for internal USD snapshot storage. USDT depeg risk is not modeled in this MVP foundation.

### KIS

Provider HTTP failures expose only provider, HTTP status and a fixed safe failure
category. The shared HTTP client and KIS quote/auth clients do not put endpoint
URLs or raw error response bodies into error messages, logs, diagnostics or Ops/
Batch results. Unused HTTP/quote error response streams are cancelled. KIS auth
observes its existing bounded body excerpt locally only
to preserve the rate-limit cache fallback; only the fixed `rate limit` category
escapes, and the body is discarded. Successful business response parsing and
credential-redacted snapshot raw metadata retain their existing purpose.

- Adds appkey/appsecret config parsing and secret redaction.
- Adds REST token response parsing and WebSocket approval key response parsing foundation.
- Adds WebSocket approval key convenience request using `POST /oauth2/Approval` with `grant_type=client_credentials`, `appkey`, and `secretkey`.
- Adds KIS WebSocket trade-price subscription builders and parsers for:
  - Domestic KRX real-time trade price `H0STCNT0`.
  - Overseas/US delayed trade price `HDFSCNT0`.
- Adds a NestJS lifecycle-owned long-lived KIS WebSocket streaming service gated by `KIS_WEBSOCKET_STREAMING_ENABLED`.
  - It uses the in-memory `KisAuthClient` approval-key cache. Process restart clears that cache; persistent approval-key cache can be considered later without a schema change in this foundation.
  - It keeps the socket open, unsubscribes on backend shutdown, reconnects with backoff after disconnects, and resubscribes the watchlist after reconnect.
  - It updates an in-memory latest-price cache on every tick and publishes safe internal latest-price events for `/api/v1/ws` integration.
  - It still writes DB snapshots through the existing `KIS_WS_SNAPSHOT_THROTTLE_MS` throttle and existing redaction/source/currency rules.
- Adds KIS REST current-price ingestion for:
  - Domestic KRX current price using configurable path/TR ID defaults `KIS_REST_DOMESTIC_CURRENT_PRICE_PATH=/uapi/domestic-stock/v1/quotations/inquire-price` and `KIS_REST_DOMESTIC_CURRENT_PRICE_TR_ID=FHKST01010100`.
  - US current price using configurable path/TR ID defaults `KIS_REST_US_CURRENT_PRICE_PATH=/uapi/overseas-price/v1/quotations/price` and `KIS_REST_US_CURRENT_PRICE_TR_ID=HHDFS00000300`.
- Adds KIS REST hoga/orderbook snapshot ingestion for:
  - Domestic KRX hoga using configurable path/TR ID defaults `KIS_REST_DOMESTIC_HOGA_PATH=/uapi/domestic-stock/v1/quotations/inquire-asking-price-exp-ccn` and `KIS_REST_DOMESTIC_HOGA_TR_ID=FHKST01010200`.
  - US hoga using configurable path/TR ID defaults `KIS_REST_US_HOGA_PATH=/uapi/overseas-price/v1/quotations/inquire-asking-price` and `KIS_REST_US_HOGA_TR_ID=HHDFS76200100`.
- Inserts `asset_price_snapshots` rows with `sourceType=provider_api` only when an existing active asset mapping is unambiguous:
  - Domestic: `sourceName=kis_krx_realtime_trade`, `currencyCode=KRW`, `assetType=domestic_stock`, 6-digit symbol, KRX/KOSPI/KOSDAQ/KONEX market family.
  - US: `sourceName=kis_us_delayed_trade`, `currencyCode=USD`, `assetType=us_stock`, NAS/NASDAQ, NYS/NYSE, or AMS/AMEX market mapping.
- REST current-price ingestion deliberately reuses the existing eligible trade source names above so quote/execute source eligibility remains aligned.
- A lifecycle-owned KRX startup catch-up reuses that REST current-price service once when the process starts after today's real KRX close and active domestic assets lack latest-completed-session coverage. It skips pre-open, live sessions, weekends/holidays, missing calendar coverage, disabled providers, and already-covered sessions; failures are non-fatal. This does not enable polling and does not replace the long-lived WebSocket.
- Hoga/orderbook ingestion inserts only `asset_orderbook_snapshots` rows with `sourceType=provider_api`, source names `kis_krx_realtime_hoga` or `kis_us_delayed_hoga`, bid/ask/quantity/spread_bps, currency, effective/captured timestamps, and redacted/truncated raw payload metadata. Hoga rows are not used for order quote/create/execute pricing.
- Uses KIS source timestamps from `BSOP_DATE + STCK_CNTG_HOUR` or `KYMD + KHMS` as Asia/Seoul time converted to UTC. If parsing fails, server receive time is used while preserving sanitized raw payload.
- Stores prices as decimal strings at 8-digit scale, applies per-asset snapshot throttle, skips exact duplicate snapshots, and supports dry-run without DB writes.
- Adds watchlist policy: `KIS_DOMESTIC_SYMBOLS + KIS_US_SYMBOLS` unique normalized total must be at most `KIS_MAX_WATCHLIST_SIZE`, default 41.
- `KIS_US_SYMBOLS` preferred format is `NAS:AAPL,NYS:IBM,AMS:SPY`. Bare symbols such as `AAPL` are resolved from existing active asset market mapping when unambiguous.
- If `KIS_REST_BASE_URL` or `KIS_WS_BASE_URL` is empty, KIS live calls are skipped. This does not fail ExchangeRate-API or Binance ingestion.
- US free delayed feed is allowed for MVP row insertion only; US is documented by KIS as 0-minute delayed/free data. Hong Kong, Vietnam, China, and Japan delayed markets are not allowed in this MVP and are skipped.
- KIS order, account, balance, fill, deposit, withdrawal, and real trading APIs are not implemented.
- KRX and US collection eligibility is decided independently from the shared audited market calendar before scheduler/provider calls. A closed market is expected no-data and does not suppress collection for the other stock market; crypto and FX are unaffected.
- Provider emptiness is not a holiday detector. Calendar-confirmed closed range plus empty is normal no-data; a range containing an open session plus empty is incomplete/degraded; network, authentication, and server errors remain provider failures. Missing calendar years fail closed with explicit coverage degradation.
- Best bid/ask execution, partial fills, slippage models, and use of hoga data for execution are not implemented.

## Env

Common:

- `PROVIDER_INGESTION_ENABLED`
- `PROVIDER_HTTP_TIMEOUT_MS`
- `PROVIDER_RAW_PAYLOAD_MAX_BYTES`

ExchangeRate-API:

- `EXCHANGE_RATE_API_ENABLED`
- `EXCHANGE_RATE_API_KEY`
- `EXCHANGE_RATE_API_BASE_URL`

Korea EXIM exchange:

- `KOREA_EXIM_EXCHANGE_ENABLED`
- `KOREA_EXIM_EXCHANGE_AUTH_KEY`
- `KOREA_EXIM_EXCHANGE_BASE_URL`
- `KOREA_EXIM_EXCHANGE_DATA`
- `KOREA_EXIM_EXCHANGE_LOOKBACK_DAYS`

Binance:

- `BINANCE_PUBLIC_MARKET_DATA_ENABLED`
- `BINANCE_REST_BASE_URL`
- `BINANCE_WS_MARKET_DATA_BASE_URL`
- `BINANCE_CRYPTO_SYMBOLS`
- `BINANCE_CRYPTO_USDT_AS_USD_EQUIVALENT`
- `BINANCE_WEBSOCKET_STREAMING_ENABLED`
- `BINANCE_WEBSOCKET_STREAMING_RECONNECT_MIN_MS`
- `BINANCE_WEBSOCKET_STREAMING_RECONNECT_MAX_MS`
- `BINANCE_WEBSOCKET_STREAMING_HEARTBEAT_TIMEOUT_MS`
- `BINANCE_WS_SNAPSHOT_THROTTLE_MS`

Binance Spot WebSocket streaming is the real-time crypto price path. It uses public `<symbol>@ticker` market streams without Binance API keys, updates the in-memory latest-price cache on every tick, publishes `/api/v1/ws` `asset_ticker` events, and stores throttled `asset_price_snapshots` with `sourceName=binance_spot_ws_ticker`. The REST 24hr ticker ingestion path remains available for fallback/manual/debug use.

**App price basis.** The price the app shows for a Binance asset is the *Binance Spot last trade price* — the `c` field of the `24hrTicker` event. `b`/`a` (best bid/ask) travel in the realtime event for completeness but are NOT displayed, and there is no mid-price. Binance Futures, mark price, index price, other exchanges and cross-exchange averages are explicitly out of scope, so a value compared against a Futures/mark-price screen can legitimately differ. USDT quote pairs are treated as USD-equivalent (MVP policy; no `CurrencyCode.USDT`), so a small USDT/USD basis difference is also expected. Only `@ticker` is subscribed — no `@trade`, `@aggTrade` or `@bookTicker`.

**Which service fans out.** Exactly one path is active per configuration: with `CANDLE_LIVE_STREAMING_ENABLED=true` + `CANDLE_LIVE_BINANCE_ENABLED=true` the live-candle owner connection carries `@ticker` and publishes it (see `docs/candle-live-operations.md`), and `BinanceWebSocketStreamingService` reports `state=disabled`; otherwise the standalone streaming service owns the fanout. Both use `sourceName=binance_spot_ws_ticker` and the same event payload, and both keep the `BINANCE_WS_SNAPSHOT_THROTTLE_MS` (default 5000) DB write throttle. Restarting the backend after a mode switch leaves exactly one active path.

**Display precision (`PRICE_FILTER.tickSize`).** `BinanceSymbolMetadataService` derives per-symbol unit-price display decimals from the public `GET /api/v3/exchangeInfo` endpoint already used by the seed/smoke — no new vendor, no API key, no DB table and no migration. Reads are synchronous from an in-memory cache (6h TTL, refreshed in the background, at most one refresh in flight; a failed refresh keeps the last successful values and retries no sooner than 5 minutes later, logging only an error code). Until a refresh lands — and whenever the provider is disabled or unreachable — it serves the reviewed `priceTickSize`/`displayPriceDecimals` constants in `binance-fixed-asset-universe.ts`; `pnpm smoke:binance-fixed-universe` verifies those constants against the live tickSize. Current values: BTC/ETH/BNB/SOL/ZEC = 2, LINK = 3, XRP/TRX/XLM = 4, DOGE = 5. The value is exposed to clients as `displayPriceDecimals` (see `docs/assets-api-contract.md`); non-Binance assets get `null` and keep their existing formatting.

KIS:

- `KIS_MARKET_DATA_ENABLED`
- `KIS_APP_KEY`
- `KIS_APP_SECRET`
- `KIS_REST_BASE_URL`
- `KIS_WS_BASE_URL`
- `KIS_REST_DOMESTIC_CURRENT_PRICE_PATH`
- `KIS_REST_DOMESTIC_CURRENT_PRICE_TR_ID`
- `KIS_REST_US_CURRENT_PRICE_PATH`
- `KIS_REST_US_CURRENT_PRICE_TR_ID`
- `KIS_REST_DOMESTIC_HOGA_PATH`
- `KIS_REST_DOMESTIC_HOGA_TR_ID`
- `KIS_REST_US_HOGA_PATH`
- `KIS_REST_US_HOGA_TR_ID`
- `KIS_MAX_WATCHLIST_SIZE`
- `KIS_DOMESTIC_SYMBOLS`
- `KIS_US_SYMBOLS`
- `KIS_WS_CUSTTYPE`
- `KIS_WS_DOMESTIC_TR_ID`
- `KIS_WS_OVERSEAS_DELAYED_TR_ID`
- `KIS_WS_SNAPSHOT_THROTTLE_MS`
- `KIS_WS_MAX_RUNTIME_MS`
- `KIS_WS_ALLOW_US_DELAYED`
- `KIS_WEBSOCKET_STREAMING_ENABLED`
- `KIS_WEBSOCKET_STREAMING_RECONNECT_MIN_MS`
- `KIS_WEBSOCKET_STREAMING_RECONNECT_MAX_MS`
- `KIS_WEBSOCKET_STREAMING_HEARTBEAT_TIMEOUT_MS`

KIS non-secret endpoint examples:

- `KIS_REST_BASE_URL` live approval-key domain: `https://openapi.koreainvestment.com:9443`
- `KIS_REST_BASE_URL` mock approval-key domain: `https://openapivts.koreainvestment.com:29443`
- `KIS_WS_BASE_URL` live trade WebSocket domain: `ws://ops.koreainvestment.com:21000`
- `KIS_WS_BASE_URL` domestic mock trade WebSocket domain: `ws://ops.koreainvestment.com:31000`
- KIS overseas delayed trade WebSocket is not supported in mock investment mode.

Live smoke:

- `ENABLE_PROVIDER_LIVE_SMOKE`

`.env.example` contains variable names only. Production or local secret values must not be committed.

## Operator Commands

FX:

```bash
pnpm tsx scripts/provider-ingest-fx-rate.ts --dry-run --base USD --requested-by local-operator
```

Binance:

```bash
pnpm tsx scripts/provider-ingest-binance-prices.ts --dry-run --symbols BTCUSDT,ETHUSDT --requested-by local-operator
```

Opt-in real Binance public market-data smoke for the fixed Spot universe (100 symbols) (read-only: public REST + WebSocket only, no DB, no API key, refused under `NODE_ENV=production`, reports `NOT_RUN` without the flag):

```bash
BINANCE_MARKET_DATA_SMOKE=1 pnpm smoke:binance-fixed-universe
```

It verifies exchangeInfo TRADING/Spot/USDT, `PRICE_FILTER.tickSize` vs the declared `displayPriceDecimals`, REST 24hr ticker prices, WS `@ticker` delivery, and parsed `@depth10` 10+10 snapshots for every symbol (one SUBSCRIBE frame on the combined stream, as the streaming service does).

KIS WebSocket trade prices:

```bash
pnpm tsx scripts/provider-ingest-kis-websocket-prices.ts --dry-run --duration-ms 30000 --domestic-symbols 005930,000660 --us-symbols NAS:AAPL,NYS:IBM --requested-by local-operator
```

Operator/admin HTTP trigger:

```http
POST /api/v1/operator/provider-ingestions/binance/run
POST /api/v1/operator/provider-ingestions/kis/run
```

Example body:

```json
{
  "dryRun": true,
  "symbols": ["005930", "NAS:AAPL"],
  "maxSnapshots": 20,
  "kisModes": ["rest_current_price", "rest_hoga"],
  "reason": "manual_smoke"
}
```

Supported provider path values are `exchange-rate`, `korea-exim`, `binance`, and `kis`. `dryRun` defaults to `true`; non-dry-run requires explicit `"dryRun": false`. The HTTP trigger writes safe `OperatorAuditLog` metadata and returns aggregate summaries only. Raw provider payloads, access tokens, approval keys, app keys/secrets, and `.env.local` contents are not returned.

All scripts and HTTP triggers are explicit operator actions. Scheduler-owned provider ingestion is configured through the separate Scheduler/Ops foundation; no batch HTTP API is added here.

## Boundaries

- `provider_api` snapshot rows can now be inserted by explicit provider ingestion services and by the Korea EXIM refresh path used when `/fx` needs a current USD/KRW provider row.
- Provider_api rows are eligible only for `/fx quote`, assets `withPrice`, orders quote, live portfolio valuation, home live valuation, positions live valuation, and operator-run daily snapshot valuation.
- Korea EXIM exchange and ExchangeRate-API can create provider_api USD/KRW rows. Fresh `korea_exim_exchange_rate` rows are preferred, fresh `exchange_rate_api` rows remain fallback, and `/fx quote`/allowed read-only USD/KRW conversion keep safe `admin_manual` fallback.
- `/fx execute` requires fresh provider_api USD/KRW and does not open default `admin_manual` fallback.
- `admin_manual` fallback eligibility in the existing financial paths remains available where the workflow already allowed manual data.
- Provider outages, parse errors, missing mappings, and rate limits must not create fake rows.
- KIS WebSocket trade price ingestion can create provider_api rows, and fresh KRX/NAS/NYS rows may power allowed read-only/quote workflows plus operator-run daily snapshot valuation only.
- Binance user data streams are not used.
- KIS REST current-price ingestion can create provider_api stock price rows for mapped domestic/US assets.
- KIS REST hoga/orderbook ingestion can create `asset_orderbook_snapshots` rows for mapped domestic/US assets.
- KIS order, account, balance, fill, deposit, withdrawal, and real trading APIs are not implemented.
- `CurrencyCode.USDT` is not added.

## Admin selection failure evidence

Apply [Diagnostic Triage Sufficiency](../README.md#admin-diagnostic-policy):
workflow/domain and source-selection stage must connect the observed candidates,
freshness/rejections and safe failure class to the next investigation target.
This domain contract supplies the evidence; it does not redefine the common policy.

The existing `AdminDiagnostic.evidence` summarizes source selection failures in
Assets, Orders, FX, shared Portfolio valuation, Home top positions, Positions and
Records live profit analysis. Source policy and source priority are unchanged.

- `workflow`, `evaluationAt`, `freshnessThresholdSeconds`, `freshnessBasis` and
  `expectedSourceNames` describe the actual resolver/selector invocation. Current
  FX uses display policy; FX refresh retains its existing quote/execute policy.
  Settlement uses the historical effectiveAt cutoff; closed stock reads use the
  latest completed session, not a capturedAt age rejection. A null freshness basis
  means selection stopped before that check (for example workflow/calendar gates).
- `providerCandidates` is a bounded **per-source** projection of the already-read
  candidates (at most 12 source summaries, with at most 12 distinct rejection
  reasons per source): observed count, first observed snapshot metadata/positive-value
  verdict, representative reason, aggregate source reason and distinct rejection
  reasons. `candidateFound=false` is scoped to those bounded/filtered reads; it
  does not claim the source has never produced a row. No raw price, rate, credential
  or payload is copied. Expected sources remain in priority order; unexpected
  observed source names are included within the bound.
- Provider evidence is captured synchronously immediately after selection, before
  awaiting the existing manual read. Reusing the policy on source subsets does not
  change the selected result or add I/O. The evidence stays local and request-neutral.
- `manualFallback` records whether the lookup ran, its actual query predicates,
  whether a qualifying row was returned, and any subsequent rejection with age and
  the **manual** threshold. A filtered miss cannot distinguish absent/unapproved/
  future/non-positive rows. Provider-only execute paths explicitly record that
  manual fallback was not allowed. Current FX manual reads do not have the quote's
  effectiveAt freshness guard; diagnostics do not invent that guard.
- Only the existing current-DB-role admin gate builds/exposes the diagnostic.
  Partial rows explicitly pass their local evidence; caches never receive an
  AdminDiagnostic or request ID. Successful fallback/selection adds no failure
  diagnostic. Positions' existing successful stale-cache fallback is unchanged.

This change adds no diagnostic-purpose DB/Provider/Redis/Ops query. Existing FX refresh
remains outside the execute transaction; the transaction selection is DB-only.
Request evidence explains snapshot rejection, not why ingestion stopped. For stale
or missing observations inspect the existing provider ingestion/OpsJobRun/scheduler
configuration separately. WebSocket runtime, matcher A/B, ingestion and Ops health
surfaces keep their existing behavior. Order Create retains quote consumption and
its existing execute path; it does not gain a new `orders_create` selection pass.

The pre-existing Assets sorted-page admin failure reselection is retained (no new
reads). `cachedFailureObservation` identifies evidence rebuilt for a cached error,
not a preserved historical candidate set. When the original error can no longer be
reproduced, evidence explicitly says the original selection facts were not retained
in the shared cache; cached price/rate values are not dumped into the diagnostic.
