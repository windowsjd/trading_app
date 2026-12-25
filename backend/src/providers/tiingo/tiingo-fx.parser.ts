import { Prisma } from '../../generated/prisma/client';

export const TIINGO_FX_TICKER = 'usdkrw';

export type TiingoFxQuoteErrorCode =
  | 'TIINGO_FX_EMPTY_RESPONSE'
  | 'TIINGO_FX_MALFORMED_RESPONSE'
  | 'TIINGO_FX_TICKER_MISMATCH'
  | 'TIINGO_FX_INVALID_TIMESTAMP'
  | 'TIINGO_FX_FUTURE_TIMESTAMP'
  | 'TIINGO_FX_INVALID_PRICE'
  | 'TIINGO_FX_INVALID_SPREAD';

export type TiingoFxQuote = {
  /** midPrice, the common base rate (never bid/ask: the exchange fee already
   * is the user's cost). */
  rate: Prisma.Decimal;
  bid: Prisma.Decimal;
  ask: Prisma.Decimal;
  /** quoteTimestamp: when the market quote was made, not when it was read. */
  quotedAt: Date;
};

/** Tolerated clock difference between Tiingo and this server. */
const MAX_CLOCK_SKEW_MS = 5_000;
/** An interbank USD/KRW spread is a few bps; this only rejects broken books. */
const MAX_SPREAD_RATIO = '0.02';

/** Validates one `/tiingo/fx/usdkrw/top` response. Missing values are refused,
 * never derived. */
export function parseTiingoFxQuote(
  json: unknown,
  receivedAt: Date,
): { quote: TiingoFxQuote } | { error: TiingoFxQuoteErrorCode } {
  if (!Array.isArray(json)) return { error: 'TIINGO_FX_MALFORMED_RESPONSE' };
  if (json.length === 0) return { error: 'TIINGO_FX_EMPTY_RESPONSE' };
  const row = json[0] as Record<string, unknown> | null;
  if (json.length !== 1 || !row || typeof row !== 'object')
    return { error: 'TIINGO_FX_MALFORMED_RESPONSE' };
  if (
    typeof row.ticker !== 'string' ||
    row.ticker.trim().toLowerCase() !== TIINGO_FX_TICKER
  )
    return { error: 'TIINGO_FX_TICKER_MISMATCH' };

  // An explicit offset is required: without one Date.parse would silently use
  // the server's own time zone.
  const text = row.quoteTimestamp;
  const quotedMs =
    typeof text === 'string' &&
    /^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})$/u.test(text)
      ? Date.parse(text)
      : NaN;
  if (!Number.isFinite(quotedMs))
    return { error: 'TIINGO_FX_INVALID_TIMESTAMP' };
  if (quotedMs > receivedAt.getTime() + MAX_CLOCK_SKEW_MS)
    return { error: 'TIINGO_FX_FUTURE_TIMESTAMP' };

  const rate = positive(row.midPrice);
  const bid = positive(row.bidPrice);
  const ask = positive(row.askPrice);
  if (!rate || !bid || !ask) return { error: 'TIINGO_FX_INVALID_PRICE' };
  if (
    bid.gt(ask) ||
    rate.lt(bid) ||
    rate.gt(ask) ||
    ask.sub(bid).div(rate).gt(MAX_SPREAD_RATIO)
  )
    return { error: 'TIINGO_FX_INVALID_SPREAD' };
  return {
    quote: {
      rate,
      bid,
      ask,
      quotedAt: new Date(Math.min(quotedMs, receivedAt.getTime())),
    },
  };
}

function positive(value: unknown): Prisma.Decimal | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)
    return null;
  return new Prisma.Decimal(value).toDecimalPlaces(8);
}
