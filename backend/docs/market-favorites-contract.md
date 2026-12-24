# Market Favorites Contract

Status (2026-12-24): implemented (`src/market-favorites/`, migration
`20261224120000_add_market_favorites`). Display only: no account, order, wallet
or price is read or written by it.

## 1. Model and source of truth

- `market_favorites` — one row per member and starred product: `user_id` plus
  **exactly one** of `asset_id` (a stock or a Spot coin) and
  `futures_instrument_id` (SQL CHECK). Spot BTC and the BTC contract are
  therefore separate favorites. Identity is the product's id, never its name
  or ticker.
- `(user_id, asset_id)` and `(user_id, futures_instrument_id)` are unique: a
  member stars a product at most once.
- A favorite belongs to the member, not to a TradingAccount: beginner, general
  and season accounts of one member share the same stars, on every device.
- The committed rows are the only truth. Account deletion deletes them
  ([account deletion](account-deletion-contract.md)).

## 2. API (access token; the caller's own rows only)

| Method | Path | Answer |
|---|---|---|
| GET | `/api/v1/market-favorites` | `{ assetIds: string[], futuresInstrumentIds: string[] }`, every favorite (no paging: at most the listed products) |
| PUT / DELETE | `/api/v1/market-favorites/assets/:assetId` | `{ favorited: true }` / `{ favorited: false }` |
| PUT / DELETE | `/api/v1/market-favorites/futures/:instrumentId` | the same |

- PUT and DELETE are idempotent: repeated, concurrent or retried requests end
  in the requested state.
- PUT accepts only products the market can list: an active asset that is not a
  Futures-only underlying (404 `ASSET_NOT_FOUND`), an active contract (404
  `FUTURES_INSTRUMENT_NOT_FOUND`). DELETE of anything else is the same success.
- No guest access: 401 `UNAUTHORIZED`.

## 3. Favorites-only list

`GET /api/v1/assets?favoritesOnly=true` (default `false`; anything else 400
`INVALID_FAVORITES_ONLY`) returns only the caller's favorites, together with
the existing `assetType`, `search`, `sortBy`/`sortOrder` and paging.

- With sorting, the member's ids narrow the shared public sort snapshot
  **before** it is paged: the order is the full list's order, `total` and
  `nextOffset` count favorites only, and a favorite deep in the full list is
  never missed. The snapshot and its key stay public — they never hold a
  member's data — so the token works with and without the filter.
- The favorites are read on each request. If the member changes them between
  two pages, offsets move: the app reloads the filtered list after a change.
- A guest request is 401 `UNAUTHORIZED` (never an empty list), even where guest
  market data is on. The unfiltered guest list is unchanged.
- `filters` in the response describes the public filters and does not repeat
  `favoritesOnly`.

The Futures market (`/futures/instruments` and the account route) already
returns every contract in one response, so the app filters it by
`futuresInstrumentIds`.

## 4. Verification

`scripts/market-favorites-integration.ts` (`MARKET_FAVORITES_DB_INTEGRATION=1`,
core-account CI job): real HTTP + guard for guests, idempotent and concurrent
stars, member separation, Spot/Futures separation, unlisted products, the
filtered list in every sort with three pages and search, and the CHECK.
`assets.service.spec.ts`: one shared public build for members with different
favorites. `account-deletion-integration.ts`: the rows go with the member.
