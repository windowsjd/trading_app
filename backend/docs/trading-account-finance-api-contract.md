# Account-Scoped Finance API Contract (wallets / ledger / transfers / FX)

## Current policy (2026-10-08)

New Crypto Spot orders use Crypto Spot USD. Stocks and FX retain Securities;
legacy Orders/order Quotes preserve Securities through pinned provenance.
USD internal transfers, explicit Securities KRW ↔ Crypto USD composite transfers
and all four wallet groups are available in the app. Crypto remains USD-only;
the composite uses Securities USD between its FX and transfer legs.
See [transfer and provenance contract](wallet-transfers-api-contract.md).
F3 adds signed fresh Mark Futures UPNL to total equity, without duplicating any
wallet cash or margin. Internal Transfer remains funding-neutral; FX fees retain
their economic effect. Final Season exits use the linked
`futures_season_settlement` ledger type, with economic PnL/fee and actual settlement/
shortfall distinguished in [Futures final evidence](futures-f3-contract.md).
The implementation history below does not override this policy.

### Settled Season portfolio (F3.1)

`GET /api/v1/trading-accounts/:accountId/portfolio` returns additive `finalResult`
for a settled Season. `summary` is null: old final snapshots do not contain the
complete live realized/unrealized breakdown. Available finalResult contains
`resultSource: season_rankings`, totalAssetKrw, returnRate,
`returnRateMethod: initial_capital`, maxDrawdown, totalFillCount, reachedReturnAt,
rank, tier, endAt and capturedAt. Money and return values remain strings.
Allocation comes from the matching settlement EquitySnapshot. Missing final
ranking or allocation is explicitly unavailable; contradictory final evidence
fails with `TRADING_ACCOUNT_INTEGRITY`. GET never repairs or revalues final data.
Active Seasons and General accounts retain their existing live contract.

A participant settlement confirmed as NOT meeting the season's final-ranking
eligibility (2026-10-15, [eligibility](season-final-ranking-eligibility.md)) has
no final ranking row. Its portfolio is still `state: available` with
`finalResult.state: not_qualified`, `reason: FINAL_RANKING_NOT_QUALIFIED`,
`resultSource: season_participants` (the settled participant totals), `rank: null`,
`tier: null`, `reachedReturnAt: null`, `tradedInstrumentCount`,
`recognizedTurnoverKrw` (`null` in a season with the 2026-12-30 investment rule,
which has no turnover), `endAt` and `capturedAt` (settlement snapshot, nullable).
Allocation comes from the latest settlement EquitySnapshot; one that disagrees with
the settled totals fails with `TRADING_ACCOUNT_INTEGRITY`.

Eligibility follow-up (2026-10-15): in a Season with an eligibility rule a
Futures execution pins its USD/KRW evidence or is refused with 409
`FUTURES_FX_EVIDENCE_UNAVAILABLE` before any wallet, position or ledger write
([Futures contract](futures-api-contract.md#price-transactions-and-evidence)).
Settlement judges eligibility before the Futures final exit, so an evidence
fault leaves every wallet, position and ledger row of the Season untouched; a
rule Season with no rankable participant is still settled (accounts closed).
No portfolio, wallet or history response shape changes.

## Status

- Implemented (2026-08-03, 작업 4):
  - `GET /api/v1/trading-accounts/:accountId/wallets`
  - `GET /api/v1/trading-accounts/:accountId/wallet-transactions`
  - `POST /api/v1/trading-accounts/:accountId/wallet-transfers` (2026-10-07)
  - `POST /api/v1/trading-accounts/:accountId/wallet-transfers/quote` (2026-10-07)
  - `POST /api/v1/trading-accounts/:accountId/wallet-transfers/execute` (2026-10-07)
  - `POST /api/v1/trading-accounts/:accountId/fx/quote`
  - `POST /api/v1/trading-accounts/:accountId/fx/execute`
  - `GET /api/v1/trading-accounts/:accountId/fx/transactions`
- The legacy `/api/v1/wallets`, `/api/v1/wallets/transactions`, and
  `/api/v1/fx/*` endpoints are UNCHANGED (routes, request/response contracts,
  error codes). Both paths run the same service calculation code — fees,
  rates, balance math, ledger writes, idempotency, and transaction atomicity
  are identical by construction.
- Market-rate reads stay on the public `GET /api/v1/fx/rates/current`
  (not duplicated per account).
- Orders/positions ARE account-scoped as of 작업 5 — see
  `docs/trading-account-orders-api-contract.md`.
- As of 작업 6 the two READ routes also serve GENERAL accounts (KRW/USD
  wallets + the one-time `initial_grant` and any `ad_reward` ledger rows) —
  see `docs/general-account-and-ad-rewards-api-contract.md`. As of 2026-08-18,
  the same account-scoped FX routes also quote, execute, and list KRW↔USD
  exchanges for active general accounts. No general-only endpoint exists.

## Client status (작업 10)

The frontend uses these routes for all current wallet, ledger and FX screens;
the legacy `/api/v1/wallets`, `/api/v1/wallets/transactions` and `/api/v1/fx/*`
surfaces are no longer called by any screen (they remain implemented). The
public `GET /api/v1/fx/rates/current` is still used directly and keeps an
account-free cache key — it is market data, not account data.

An account change in the client clears the FX quote, its idempotency key, the
entered amount and the success result before anything can be replayed, so the
`QUOTE_MISMATCH` guard below should not be reachable from the app's own UI; it
remains the server-side backstop.

Active general accounts use the same `WalletFxScreen` and account-scoped
quote/execute routes as season accounts. Suspended/closed accounts remain
readable but cannot create a quote or execute; changing the selected account
clears the quote, idempotency key, input, and success state before another
request can be sent. The legacy `GENERAL_ACCOUNT_FX_NOT_IMPLEMENTED` client
mapping remains only for rolling-deployment compatibility and is no longer a
current server contract.

## Common Rules

- Canonical wallets are Securities KRW/USD + Crypto Spot USD + Crypto Futures USD.
  `GET .../wallets` returns all four with `id` and `walletScope`. New Crypto Spot
  orders use Spot USD; stocks use Securities and FX stays Securities KRW↔USD.
  Each Quote/Order pins the exact account/scope/currency identity. Pre-cutover
  order Quotes/Orders are backfilled to Securities and keep that identity through
  replay, fill, cancel and cleanup. Cash/reservations/Positions are not migrated.
  Same-account USD transfers retain their existing route. Explicit Securities KRW
  ↔ Crypto Spot/Futures USD transfers use the new quote/execute routes, one
  command and one DB transaction with separate linked FX/Transfer evidence.
  Securities KRW↔USD still uses standalone FX. Futures F1/F2/F3 uses this USD
  wallet as collateral; [Futures contract](futures-api-contract.md) keeps trading
  default OFF and protects outgoing free collateral. No automatic FX or order
  funding is introduced. All canonical
  cash remains in the existing valuation formula. The transfer leg is neutral,
  while the FX fee/repricing keeps its existing economic effect.
  Legacy wallet and General-open projections remain Securities-only.
  See [current scope/rollout policy](trading-modes-and-accounts.md).
- Authentication required on every route (401 `UNAUTHORIZED` without a valid
  token). User identity is `request.user.userId`.
- The accountId is explicit in the path. The server stores no
  "current account" anywhere; ownership is re-verified per request via
  `TradingAccountAccessService`.
- A nonexistent accountId and another user's accountId are the SAME
  404 `TRADING_ACCOUNT_NOT_FOUND` (ownership is part of the lookup WHERE; no
  existence oracle, no 403).
- Clients can never supply `userId`, `seasonParticipantId`,
  `tradingAccountId` (outside the path), rates, fees, or `balanceAfter` —
  the server resolves and computes everything.
- Amounts are strings; timestamps are UTC ISO strings; `success/data` /
  `success/error` envelope.

## Reads (wallets / wallet-transactions / fx transactions)

- Allowed for `active`, `suspended`, and `closed` accounts alike — account
  status gates asset mutation, never reads.
- A GET never creates accounts or wallets. A season account whose wallets
  are missing/duplicated/invalid fails closed with 500 `FINANCIAL_SCOPE_REPAIR_REQUIRED`.
  There is no zero-balance substitute, fallback, or request-time wallet creation.
- Rows are scoped by the financial rows' own `tradingAccountId` (never by a
  client-provided participant id); no other account's rows can appear.
- Account-owned financial rows have one required ownership key:
  `tradingAccountId`. Before returning, the service rejects a ledger row whose
  wallet belongs to another account and an FX execute request whose exchange
  transaction belongs to another account. A disagreement fails closed with
  500 `FINANCIAL_TRADING_ACCOUNT_SCOPE_MISMATCH`; no request-time repair or
  participant-derived fallback exists.
- General-account reads additionally validate the fixed four-wallet and initial
  grant foundation. A broken participant link on a general account, missing
  wallet/grant, or cross-account child relation is 500
  `GENERAL_ACCOUNT_INTEGRITY`. A GET never creates a wallet, account, grant,
  or repairs ownership.

`GET .../wallets` response data:

```json
{
  "tradingAccountId": "<string>",
  "wallets": [
    {
      "id": "<canonical CashWallet id>",
      "walletScope": "securities | crypto_spot | crypto_futures",
      "currencyCode": "KRW | USD",
      "balanceAmount": "<amount string>",
      "reservedAmount": "<amount string>",
      "availableAmount": "<amount string>",
      "updatedAt": "<UTC ISO string>"
    }
  ],
  "summary": { "totalWallets": 4, "hasKrwWallet": true, "hasUsdWallet": true }
}
```

There is one row per allowed identity (Securities KRW/USD, Crypto Spot USD, Crypto
Futures USD). Rows are ordered by WalletScope then currency (Securities first);
clients must select `(walletScope, currencyCode)`, never currency alone. The Wallet
screen shows 증권 (KRW/USD), 암호화폐 · 현물 (USD), 암호화폐 · 선물 (USD),
then existing Positions. FX selects Securities; the order panel selects Spot
for Crypto. Account query keys and response ownership checks remain in force.

`availableAmount = balanceAmount - reservedAmount`, same as the legacy API.

`GET .../wallet-transactions` is the user's cash ledger. By default (when
`includeInitialGrant` is omitted or `false`), `initial_grant` is excluded
BEFORE both count and pagination, and `filters` keeps the legacy 3-key shape
(`currency`, `direction`, `txType`) so older clients that reject `initial_grant`
continue working without breaking. Its DB rows, integrity checks and writers
remain intact. No amount or balance is recalculated. The legacy
`GET /api/v1/wallets/transactions` remains unchanged, including opening rows
and its historical filter aliases.

### Extended fund history filters & initial grant opt-in (2026-12-23)

`GET /api/v1/trading-accounts/:accountId/wallet-transactions` additionally
accepts optional scalar query parameters (validated via `ScalarQueryPipe`),
applied BEFORE both `total` count and pagination:

- `walletScope`: `securities` | `crypto_spot` | `crypto_futures`
  (`400 INVALID_WALLET_SCOPE` otherwise)
- `walletId`: canonical `CashWallet.id` belonging to `:accountId`
  (`400 INVALID_WALLET_ID` if unknown or owned by another account)
- `fromDate`, `toDate`: KST (`UTC+9`) calendar dates `YYYY-MM-DD`, inclusive
  start (`fromDate 00:00:00 KST`) to exclusive next-day start
  (`(toDate + 1d) 00:00:00 KST`) matched against `occurredAt`
  (`400 INVALID_DATE_RANGE` on malformed calendar date or `fromDate > toDate`)
- `includeInitialGrant`: `'true'` | `'false'`
  (`400 INVALID_INCLUDE_INITIAL_GRANT` otherwise; default `false`)

Conflicting combinations (e.g. `walletScope=crypto_spot` with `currency=KRW`,
or a `walletId` whose scope/currency disagrees with `walletScope`/`currency`)
return `400 INVALID_WALLET_FILTER`. When `includeInitialGrant=true`, persisted
`initial_grant` rows are returned with their stored `amount`, `occurredAt`,
`walletId`/`walletScope`, and `balanceAfter`, strictly distinct from
`account_reset`, and `txType=initial_grant` filters to them. When any extended
query parameter is supplied, `data.filters` includes `walletScope`, `walletId`,
`fromDate`, `toDate`, and `includeInitialGrant` alongside the original three
fields. All integrity checks (account scope, wallet scope/currency match,
order/transfer metadata, and `initial_grant` row invariants) remain fail-closed.

The mobile 자금 내역 screen now passes `includeInitialGrant=true` (and fails
closed with `WalletLedgerContractError` if the server omits or mismatches
`data.filters.includeInitialGrant`), defaults currency to `all` (preserving
route-specified currency when provided) without summing across currencies, and
provides period/currency/wallet/direction/type filters plus a top principal
overview sourced from existing portfolio/account responses.

The account-scoped response is `success/data`, with required data fields:

```ts
{
  tradingAccountId: string;
  filters: { currency: 'KRW' | 'USD' | null; direction: 'credit' | 'debit' | null; txType: string | null };
  transactions: Array<{
    id: string;
    walletId: string;
    walletScope: 'securities' | 'crypto_spot' | 'crypto_futures';
    currencyCode: 'KRW' | 'USD';
    direction: 'credit' | 'debit';
    txType: string; // DB canonical value, never a legacy/UI alias
    referenceType: string;
    referenceId: string | null;
    amount: string;
    balanceAfter: string; // persisted wallet balance AFTER this row
    occurredAt: string; // UTC ISO
    createdAt: string; // UTC ISO
    asset: {
      id: string; name: string; symbol: string;
      assetType: 'domestic_stock' | 'us_stock' | 'crypto';
    } | null;
    trade: { quantity: string } | null;
    transfer: {
      sourceWalletId: string; destinationWalletId: string;
      sourceWalletScope: 'securities' | 'crypto_spot' | 'crypto_futures';
      destinationWalletScope: 'securities' | 'crypto_spot' | 'crypto_futures';
    } | null;
  }>;
  pagination: { limit: number; offset: number; total: number; returned: number; nextOffset: number | null };
}
```

Query fields remain `currency`, `direction`, `txType`, `limit`, `offset`.
Account-scoped `txType` accepts canonical WalletTransactionType values plus
`exchange` (the group `exchange_source` + `exchange_target`). Unsupported values
including `season_join`, `fx_execute`, `order`, `order_fill` return
`INVALID_TX_TYPE`. Filtering explicitly by `initial_grant` returns no visible
rows. Ordering stays `occurredAt desc, createdAt desc, id asc`.

For `order_buy` / `order_sell`, `asset` is loaded with one batched Order/Asset
read per page, restricted to the same account and participant identity. Missing
or inconsistent order references fail with `TRADING_ACCOUNT_INTEGRITY`; no row
is silently discarded and no foreign order metadata is returned. Other rows
have `asset: null` and `trade: null`. The account ledger reads all canonical
scopes. `wallet_transfer` legs additionally expose `transfer` metadata for their
shared event; other rows use `transfer: null`. Wallet/account/currency/leg and
transfer amount references are checked before returning; corruption fails closed. Trade quantities come from the referenced
executed Order's full fill, in the same batch read; see the daily equity and
trade metadata contract below.

The mobile 자금 내역 screen passes `includeInitialGrant=true`, defaults currency
to `all` (or the route-specified currency when provided), never sums across
currencies, and reads `balanceAfter` as supplied. Its filter controls cover
period (KST inclusive `전체`/`1주`/`1개월`/`3개월`/`직접 선택`), currency
(`전체`/`KRW`/`USD`), wallet (`전체`/`증권 KRW`/`증권 USD`/`암호화폐 현물`/
`암호화폐 선물`, coupled with currency to prevent conflicts), direction, and
type (`최초 지급금` `initial_grant`, `매수` `order_buy`, `매도` `order_sell`,
`이체` `wallet_transfer`, `환전` `exchange`, `광고 보상` `ad_reward` for
general KRW credit). Direction/currency/wallet changes clear incompatible type
selections. Current writers do not create standalone `fee`, `adjustment` or
`settlement` ledger rows, so there are no chips for them; existing such rows
and `account_reset` remain visible under all types (`account_reset` stays
distinct from `initial_grant`). The free season reset and the reset chosen when
entering a general-mode season (2026-12-25) write the same `account_reset` rows; they
add no new ledger type ([general-season-contract.md](general-season-contract.md) §7).

`GET .../fx/transactions` returns the legacy exchange item shape under
`data.exchanges` with `data.tradingAccountId`.

## USD Internal Transfers

`POST .../wallet-transfers` atomically moves available USD between two distinct
canonical wallets in the same account. Active account/season/participant gates,
account-scoped idempotency, deterministic row locks, exact-scope mutations and
paired transfer ledger legs are specified in the [transfer contract](wallet-transfers-api-contract.md).
The Transfer screen retains account/epoch guards across selection changes;
stale results only invalidate their originating account and never show success
in the new scope. No FX, fee, external funding or performance boundary occurs.

## FX Mutations (quote / execute)

Common gating, in order:

1. Ownership (404 as above).
2. `TradingAccount.status = active` — `suspended`/`closed` get 409
   `TRADING_ACCOUNT_NOT_ACTIVE` for new quote/execute requests.
3. Mode-specific context:
   - season keeps every existing season status/window, participant
     status/excluded and financial-scope gates; the quote fee source remains
     `Season.fxFeeRate`;
   - general requires the participant-free general foundation, KRW/USD
     wallets, ledger/snapshot continuity, and never looks up a current season.
4. Common durable-quote, provider freshness/repricing, available-balance,
   wallet mutation, and atomicity policies.

The source amount is checked against `balanceAmount - reservedAmount`; FX
cannot consume cash reserved by a submitted limit buy. No wallet or account is
created during quote or execute, and KRW→USD is never performed implicitly by
an order.

Quote and execute both verify the wallets used (quote: source; execute: source
and target) carry the verified account scope. Cross-account relations fail
closed with the existing integrity codes. Every balance UPDATE includes wallet
id, account, currency, and amount guard; participant scope is not stored or
used as a fallback.

All new FX durable quotes store the canonical `tradingAccountId` and a non-null
`quotedFeeRate`. Season quotes pin `Season.fxFeeRate`; general quotes pin
`GENERAL_FX_FEE_RATE` (default `0.001000`, validated at startup and independent
of `Season.fxFeeRate` and `GENERAL_TRADE_FEE_RATE`). Account-scoped and legacy
endpoints share the quote/execute core. Source changes after quote do not change
the pinned rate. Only legacy season null quotes use their historical season
fee fallback; general null quotes and invalid pins return 409 `QUOTE_MISMATCH`.

The provider rate is still freshly resolved at execute and protected by the
existing 30bps maximum change. Gross/fee/net target amounts are recalculated
from that rate, source amount and the quote's fee rate with unchanged rounding.
Committed and concurrent replay preserve the stored result and execution time.

## Idempotency (작업 5 보완: account-scoped for every new request)

- Every new execute request — legacy endpoint included (it resolves the
  participant's account first) — is idempotent per
  `(tradingAccountId, idempotencyKey)`: replaying the same key on the same
  account returns the stored result without further mutation; a different
  request under the same key is the idempotency conflict.
- The SAME user may reuse one key across two of their own accounts (and
  different users always could). The only DB unique is the canonical
  `(trading_account_id, idempotency_key)`; the transitional nullable-account
  partial unique was removed with the legacy participant ownership columns.
- General quote/execute hashes keep their account-bound v2 payload. Released
  season v1 hashes keep their exact participant-based byte format so active
  quotes and committed execute requests survive the schema cleanup. This is
  immutable hash compatibility only: DB uniqueness, lookup, quote ownership,
  and every financial row remain account-scoped.
- Committed replay is checked before current account status and mutable
  integrity gates. A completed request therefore keeps returning its stored
  response after suspension/closure and never mutates twice.
- Replay and post-unique-violation requery use the same account scope. No
  nullable-account or participant lookup fallback remains.

## Scope and atomic write guarantee

Season and general execute both record only the verified `tradingAccountId` on
FxExecuteRequest, ExchangeTransaction, source/target WalletTransaction, and
the resulting EquitySnapshot. SeasonParticipant remains available through the
season account relation for lifecycle/ranking policy. General FX is not
external funding and never updates SeasonParticipant, ranking, or settlement
state.

General execution locks the TradingAccount row `FOR UPDATE`, obtains DB wall
clock time after the lock, then performs both wallet changes, request,
exchange, two ledgers, stored replay response, and snapshot in one transaction.
A failure rolls everything back. This uses the same account-level performance
serialization fence as general orders and external-funding writers.

## Atomic wallet-mutation failure diagnosis (작업 5 보완 3)

Every guarded cash mutation carries the wallet id, VERIFIED trading account,
explicit expected walletScope, currency, AND the applicable amount guard in one
WHERE. When it matches 0 rows, any of those could be the reason — but the old per-caller
diagnostics re-read the wallet with the scope columns STILL in the WHERE, so
a wallet whose scope had become null or mismatched simply "disappeared" and
was reported as a missing wallet or a generic concurrency CONFLICT.

`diagnoseCashWalletMutationFailure` (`src/wallets/cash-wallet-failure-diagnosis.ts`)
now re-reads the wallet BY ID ALONE inside the same transaction and
classifies in a fixed order:

1. wallet row gone → the caller's existing "not found"/balance error
2. `tradingAccountId IS NULL` → 500 `FINANCIAL_SCOPE_REPAIR_REQUIRED`
3. `tradingAccountId` ≠ expected → 500 `FINANCIAL_TRADING_ACCOUNT_SCOPE_MISMATCH`
4. `walletScope` ≠ expected → 500 `FINANCIAL_TRADING_ACCOUNT_SCOPE_MISMATCH`
5. `currencyCode` ≠ expected → 500 `FINANCIAL_TRADING_ACCOUNT_SCOPE_MISMATCH`
6. amount guard cannot hold → the caller's existing `INSUFFICIENT_BALANCE` /
   `INSUFFICIENT_AVAILABLE_BALANCE` / `ORDER_RESERVATION_INCONSISTENT`
7. scope AND amount predicates hold on the failure read → observed `conflict`,
   mapped to the caller's existing conflict code; no concurrent writer is proven

Scope is always checked BEFORE amounts, so corruption is never reported as a
shortfall. The diagnosis is read-only: it never writes, repairs, or
backfills, and the caller's transaction still rolls back.

Applied to every 0-row path, not a subset:

| Path                                        | Amount guard                          | Codes on failure                                                |
| ------------------------------------------- | ------------------------------------- | --------------------------------------------------------------- |
| market buy debit                            | available ≥ net                       | `INSUFFICIENT_BALANCE` / `CONFLICT`                             |
| market sell credit                          | (none)                                | `INSUFFICIENT_BALANCE` / `CONFLICT`                             |
| limit-buy reserve                           | available ≥ reservation               | `INSUFFICIENT_AVAILABLE_BALANCE` / `ORDER_RESERVATION_CONFLICT` |
| limit-buy fill settle                       | reserved ≥ reservation, balance ≥ net | `ORDER_RESERVATION_INCONSISTENT` / `ORDER_RESERVATION_CONFLICT` |
| cancel release                              | reserved ≥ reservation                | `ORDER_RESERVATION_INCONSISTENT` / `ORDER_RESERVATION_CONFLICT` |
| expiry / operator-exclusion cleanup release | reserved ≥ reservation                | same as cancel (shared release path)                            |
| FX source debit                             | available ≥ source amount             | `INSUFFICIENT_BALANCE` / `CONCURRENT_WALLET_UPDATE`             |
| FX target credit                            | (none)                                | `TARGET_WALLET_NOT_FOUND` / `CONCURRENT_WALLET_UPDATE`          |

The `tradingAccountId` in each atomic UPDATE's WHERE is unchanged — the
diagnosis explains a 0-row result, it never relaxes the guard.

Under [Diagnostic Triage Sufficiency](../README.md#admin-diagnostic-policy),
financial operation and actual guard stage must connect existence/scope,
sufficiency and reservation-invariant predicates to the failure reason and the
relevant wallet/position/reservation service in `nextInvestigation`. A 0-row count
alone is insufficient. A failure read is a later observation, not a reconstruction
of the rejected mutation's exact state; a scoped read miss cannot prove deletion
or scope change. Invalid-scope rows must not contribute financial predicates or
foreign identifiers. The bounded failure-only reads below are an explicit domain
exception, not permission to add success-path queries, repair, retry or writes.

Order financial admin evidence (2-B) preserves these classifier reasons via
the existing AdminDiagnostic sanitizer and 24 KiB bound. It records existence,
scope and amount/quantity sufficiency **booleans**, without copying wallet
balances, reserved cash, exact position/reserved quantities, order amounts,
cost or PnL. Scope failures identify the entity/check/step without foreign IDs.
Market SELL reuses its one failure read; limit SELL reserve/release add at most
one ID-only read after rejection to distinguish missing, scope/asset/currency,
total/available/reserved shortage and observed conflict. Successful query and
mutation counts, locks, rollback and public errors remain unchanged, including
historical generic SELL codes. These reads classify; they do not repair or
retry. Automatic limit settlement/matcher Path A/B diagnostics are outside 2-B.

## Home daily equity and ledger trade metadata (2026-09-09)

- Existing `/api/v1/trading-accounts/:accountId/portfolio/equity` accepts optional
  `granularity=daily`. Omission preserves every existing range/source/fallback.
- Daily reads use only `DailyPortfolioSnapshot` in both modes, sorted and bounded
  by canonical `snapshotDate` (YYYY-MM-DD), never by job execution `capturedAt`.
  `30d` means today and the preceding 29 KST calendar dates; `1d`/`7d` use 1/7
  calendar dates and `all` starts at the account opening date in KST.
- Daily responses include `granularity: "daily"` and each point's `snapshotDate`;
  `time` remains the original UTC `capturedAt`. Missing dates remain missing,
  including empty histories; no intraday fallback, averaging or interpolation.
  Stored amounts and mode-specific return/performance columns remain unchanged.
  General reads retain RepeatableRead and continuity/history integrity checks.
  Season daily reads reject conflicting account/participant scope.
- Account wallet ledger trade rows add required `trade: { quantity: string }`
  and `asset.assetType` (`domestic_stock`, `us_stock`, `crypto`). Other rows have
  `trade: null` and `asset: null`. Quantity is the referenced executed Order's
  full-fill quantity, serialized to eight decimal places in the existing batch
  metadata read. Invalid/missing order metadata fails closed. No financial writes
  or initial-grant visibility, currency, filter or pagination changes.
## Home daily range extension (2026-10-02)

The account portfolio equity endpoint additionally accepts `90d`, `180d`, `360d`.
With `granularity=daily`, ranges cover N calendar dates including today in
Asia/Seoul, using `snapshotDate` and only real DailyPortfolioSnapshot rows. Missing
dates remain missing and short histories remain short. Existing `1d`, `7d`, `30d`,
`all` and omitted-granularity source/fallback behavior remain compatible. GET does
not create snapshots; account scope, TWR and initial-capital meanings are unchanged.
(Superseded for the served general/beginner rate on 2026-10-14: each point's
`returnRate` is now that row's cumulative-principal rate with
`returnRateMethod: cumulative_principal`; the stored TWR stays an internal record.
See [Performance model](general-account-and-ad-rewards-api-contract.md#performance-model).)


## Conditional exit integration

Account-scoped `/protections` reads/create/cancel and optional Spot BUY Limit
`attachedProtection` follow [Conditional v1](conditional-orders-contract.md).
Groups are shared whole-position intent, not an additional cash/quantity reserve.
Only an executable Spot Limit child owns the existing single quantity reservation.
Future exits retain the Futures wallet-only collateral scope and user execution
fee/PnL/TWR/fill-count primitives. Liquidation remains a distinct Mark system action.
