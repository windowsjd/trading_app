/** Refusals of the effective-leverage cap (futures-entry-cap.service.ts).
 * Dependency-free: the notification sources read them too. */
export const FUTURES_EFFECTIVE_LEVERAGE_EXCEEDED =
  'FUTURES_EFFECTIVE_LEVERAGE_EXCEEDED';
export const FUTURES_EFFECTIVE_LEVERAGE_UNAVAILABLE =
  'FUTURES_EFFECTIVE_LEVERAGE_UNAVAILABLE';

/** `futures_limit_orders.terminal_reason` of an entry the cap canceled at its
 * fill. The push scan's partial index names this exact value. */
export const EFFECTIVE_LEVERAGE_CANCEL_REASON = 'effective_leverage_exceeded';
