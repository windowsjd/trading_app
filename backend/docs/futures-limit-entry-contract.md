# Futures Limit Entry v1

An account may have one submitted entry per instrument and direction (two-way
since 2026-11-06; flat-only and one per instrument before). It is a full fill
that opens its direction's lifetime, or adds to the open one, with the merge
rule and leverage approval of
[futures-api-contract.md](futures-api-contract.md#two-way-positions-and-leverage-change-2026-11-06);
reduce and close remain on the existing execution/Conditional paths. API base
remains `/api/v1`.

- `POST trading-accounts/:accountId/futures/limit-orders`: instrumentId,
  direction, marginMode, integer leverage 1–100, quantity, limitPrice,
  idempotencyKey, optional `fromLeverage` (the open same-direction lifetime's
  leverage the user confirmed changing at the fill; only when `leverage`
  differs), optional `attachedProtection` legs in the existing format
  (retired 2026-10-16: refused `PROTECTION_REGISTRATION_RETIRED`), optional
  `entryTpSl` plans that become independent Futures stop-loss/take-profit
  settings at the actual fill
  ([independent-tp-sl-entry-plans-contract.md](independent-tp-sl-entry-plans-contract.md)).
- `GET .../limit-orders?state=pending|canceled`: account-owned entries; bounded
  pagination. `pending` (default) = `submitted`, each with `cancelNotice`;
  `canceled` = every entry that ended without a fill, latest end first, with
  its `terminalReason` (2026-12-30, below).
- `POST .../limit-orders/:orderId/cancel`: idempotent terminal cancel. Read and
  cancel remain available with trading disabled and after Season end.

Prices, quantity and reserved amount are decimal strings. Create/cancel return
`{ tradingAccountId, order }` with lifecycle timestamps and terminal/execution
IDs; list rows additionally include the presented instrument. A create replay
returns the current state of the same entry, including a terminal state.

Submission reserves ceil8(quantity × limit / leverage) plus the existing normal
opening fee at the limit in the Futures USD wallet. Balance does not change.
Reservations protect transfers and other openings; pending entries contribute
no Position, UPNL, maintenance, ledger event or fill count.

The bounded PostgreSQL/Ops matcher uses fresh Binance USDⓈ-M **Futures Last**
evidence ([contract](futures-last-price-contract.md), 2026-10-10): Long fills at
Last <= limit, Short at Last >= limit. The financial transaction
rechecks evidence and lifecycle, releases only its own reservation, and runs
the existing Futures execution plan, settlement, history and user fill count.
Fresh Mark remains a risk-readiness requirement, never trigger/execution price.
Additional free collateral can fund Short price improvement. Failed readiness,
maintenance or collateral checks roll back everything and leave the entry
pending. ENABLED permits creation/matching; REDUCE_ONLY/DISABLED pause matching
and preserve reservations until cancel or ENABLED resumes. No timeout/fallback
or source-priority policy changes.

Attached SL/TP uses the existing Conditional group/legs/children. Validate only
provided legs against entry limit (Long SL < entry < TP; Short TP < entry < SL).
The group is holding before fill and binds to the new lifetime atomically on
fill. Gap fills do not rewrite triggers: the existing Conditional worker handles
subsequent fresh evidence. Parent cancellation/lifecycle cleanup releases the
reservation and cancels holding protection in the same transaction.

Existing lifecycle/account/wallet fences serialize create, market open, fill,
cancel, transfer and final settlement. A unique submitted
account/instrument/direction index (2026-11-06) and account/idempotency key
preserve durable ownership. A reachable entry its direction's lifetime no longer
accepts (another margin mode, or a leverage change outside its approval) ends
`canceled` with `position_changed`, releasing its reservation and plans. Existing migration
files are immutable; schema additions use one new migration. Feature flags are
not enabled by this implementation.

The API list returns `submitted` entries by default, 30 by default/max 100 per page and
offset up to 100000, with the standard `nextOffset` contract. Frontend pending
reads stop at null and reject malformed/non-advancing offsets so an invalid
response cannot create an unbounded request/accumulation loop.

Creation and its idempotency replay use the same account fence. Reusing a key
with a different normalized intent conflicts; the same committed request can
be read back after an operating-mode or lifecycle change. The matcher records
its committed response on the entry itself, avoiding a second accounting or
command engine. Cancel after fill returns the existing terminal order without
releasing collateral again. Existing Season cleanup includes entries without
attachments, because every pending reservation must be resolved before final
valuation, regardless of whether TP/SL was requested. Final settlement additionally
counts submitted Futures entries in the target Season, both before and inside its
Season lock, independently of wallet reservations. Executed/canceled entries and
other Season/General accounts do not block it.

The pending Limit tab aggregates Spot and Futures emptiness; TP/SL retains its
independent state. The existing Protection editor checks attached trigger direction
against the entry limit with decimal arithmetic and presents direction-specific
SL/TP guidance. Backend validation remains authoritative.

The worker polls every second, at most 200 entries per cycle with an indexed
cursor and the existing 30-second Ops lease. The lease limits duplicate work;
the PostgreSQL financial fence determines the single winner even after lease
loss or duplicate execution. A read-only Futures Last preview skips only
negative price predicates on currently tradable accounts. Every candidate retains
the original lifecycle cleanup transaction and the complete financial execution
transaction; preview evidence never authorizes a fill. Stale/missing evidence
remains fail-closed. Pre-creation evidence is ineligible for a fill; Spot and
Mark are never fill evidence.
Database time, current operating mode and account lifecycle are rechecked after
the wallet lock. Maintenance, fees, PnL, loss allocation and rounding stay in the
existing Futures primitives.

Before production enablement: deploy the additive migration, verify Futures
Last and Mark coverage/freshness, current collateral integrity, worker lease and
backlog, Conditional capabilities, Season cleanup and all financial/release
gates. Default DISABLED is unchanged. No instrument provisioning, real exchange
order, production database write or feature activation is part of this change.

## Effective leverage cap (2026-12-30)

The rule, its scope and the notice are defined once in
[futures-api-contract.md](futures-api-contract.md#effective-leverage-cap-2026-12-30).
For a Limit entry:

- **Create and modify** refuse with `FUTURES_EFFECTIVE_LEVERAGE_EXCEEDED` when the open
  positions, the other pending entries and this entry (quantity × limit price) pass 5,
  and with `FUTURES_EFFECTIVE_LEVERAGE_UNAVAILABLE` when the account cannot be valued. A
  modification is checked like a new entry even when it makes the entry smaller; to
  leave less exposure than the cap allows, cancel is always possible.
- **Fill** checks again with the positions and total assets of that moment, without
  other pending entries. Above 5 the entry is not filled: it ends `canceled`,
  `terminal_reason = effective_leverage_exceeded`, reservation released, entry TP/SL
  plans ended — the existing cancel core, in one transaction. The reason separates it
  from a user cancel (`user_canceled`) and from lifecycle cancels. When the account
  cannot be valued the entry stays pending with its reservation; the matcher tries again.
- **`cancelNotice`** (`immediate` | `possible` | `null`) is on every row of the pending
  list (not on command responses, whose stored result must replay unchanged). It is
  recalculated on each read, so opening or reducing a position or a price move changes or removes it. In the
  list the contract's current Mark is known only while a position in it is open;
  otherwise the limit price is assumed.
- **After such a cancel** the owner gets one push
  ([push-notifications-contract.md](push-notifications-contract.md) §2.3) and sees the
  same reason in 거래 내역 › 주문 내역 (`state=canceled`), also with push turned off.
