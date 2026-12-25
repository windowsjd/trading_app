import 'reflect-metadata';
import { setTimeout as delay } from 'node:timers/promises';
import { resolveFxMarketState } from '../src/providers/fx-market-calendar';
import { ProviderHttpClient } from '../src/providers/provider-http.client';
import { ProviderHttpError } from '../src/providers/provider.types';
import { TiingoConfigService } from '../src/providers/tiingo/tiingo.config';
import { parseTiingoFxQuote } from '../src/providers/tiingo/tiingo-fx.parser';
import { appliesFxClosingRate } from '../src/providers/usd-krw-rate.policy';
import { loadRuntimeEnv } from './lib/load-runtime-env';

/**
 * Opt-in REAL check of Tiingo FX USD/KRW, as the collector reads it:
 *
 *   TIINGO_LIVE_SMOKE=1 TIINGO_API_TOKEN=... pnpm smoke:tiingo-fx
 *
 * TIINGO_FX_SMOKE_READS reads (default 3, max 20), 30 s apart. Read-only: no
 * database, no file. It prints quote times, ages, validity booleans and
 * whether a new or duplicate quote arrived — never a price or the token.
 * While the market is open, run about 10 reads: `maxAgeSeconds` above 60 means
 * executions would pause in between.
 */
async function main() {
  if (process.env.TIINGO_LIVE_SMOKE !== '1') {
    console.log(
      'tiingo-fx-smoke: NOT_RUN (set TIINGO_LIVE_SMOKE=1 and TIINGO_API_TOKEN to run)',
    );
    return;
  }
  loadRuntimeEnv();
  const { token, restBaseUrl, httpTimeoutMs } =
    new TiingoConfigService().getConfig();
  if (!token) {
    console.error('tiingo-fx-smoke: TIINGO_API_TOKEN is not set.');
    process.exitCode = 1;
    return;
  }
  const requested = Number(process.env.TIINGO_FX_SMOKE_READS ?? 3);
  const reads = Number.isInteger(requested)
    ? Math.min(Math.max(requested, 1), 20)
    : 3;
  const http = new ProviderHttpClient();
  const ages: number[] = [];
  let previous = 0;
  let newQuotes = 0;
  let duplicateQuotes = 0;
  let failures = 0;
  let closingRateValid: boolean | null = null;
  for (let index = 0; index < reads; index += 1) {
    if (index > 0) await delay(30_000);
    try {
      const { json, receivedAt } = await http.getJson<unknown>(
        `${restBaseUrl}/tiingo/fx/usdkrw/top`,
        {
          provider: 'tiingo_fx_usdkrw',
          timeoutMs: httpTimeoutMs,
          headers: { Authorization: `Token ${token}` },
          secrets: [token],
        },
      );
      const parsed = parseTiingoFxQuote(json, receivedAt);
      if ('error' in parsed) {
        failures += 1;
        console.log(JSON.stringify({ read: index + 1, error: parsed.error }));
        continue;
      }
      const quotedAt = parsed.quote.quotedAt.getTime();
      const ageSeconds = Math.round((receivedAt.getTime() - quotedAt) / 1000);
      const isNew = previous === 0 || quotedAt > previous;
      const isDuplicate = previous > 0 && quotedAt === previous;
      if (previous > 0 && quotedAt > previous) newQuotes += 1;
      if (isDuplicate) duplicateQuotes += 1;
      previous = Math.max(previous, quotedAt);
      ages.push(ageSeconds);
      const marketState = resolveFxMarketState(receivedAt).state;
      const closingValid =
        marketState === 'closed'
          ? appliesFxClosingRate(parsed.quote.quotedAt, receivedAt)
          : null;
      if (closingValid !== null) closingRateValid = closingValid;
      console.log(
        JSON.stringify({
          read: index + 1,
          tickerMatched: true,
          midPriceValid: true,
          quotedAt: parsed.quote.quotedAt.toISOString(),
          ageSeconds,
          withinExecuteFreshness: ageSeconds <= 60,
          isNew,
          isDuplicate,
          ...(closingValid !== null ? { closingRateValid: closingValid } : {}),
        }),
      );
    } catch (error) {
      failures += 1;
      console.log(
        JSON.stringify({
          read: index + 1,
          error:
            error instanceof ProviderHttpError
              ? error.code
              : 'UNEXPECTED_ERROR',
          httpStatus:
            error instanceof ProviderHttpError ? error.httpStatus : undefined,
          cause:
            error instanceof ProviderHttpError ? error.transport : undefined,
        }),
      );
    }
  }
  const market = resolveFxMarketState(new Date()).state;
  console.log(
    JSON.stringify({
      market,
      reads,
      failures,
      newQuotes,
      duplicateQuotes,
      maxAgeSeconds: ages.length ? Math.max(...ages) : null,
      ...(closingRateValid !== null ? { closingRateValid } : {}),
      verdict:
        failures > 0
          ? 'FAIL'
          : market === 'closed'
            ? closingRateValid
              ? 'MARKET_CLOSED_VALID_CLOSING_RATE_NO_OPEN_CADENCE'
              : 'MARKET_CLOSED_CLOSING_RATE_STALE'
            : newQuotes > 0 && Math.max(...ages) <= 60
              ? 'PASS'
              : 'PARTIAL',
    }),
  );
  if (failures > 0) process.exitCode = 1;
}

void main();
