import 'reflect-metadata';
import { setTimeout as delay } from 'node:timers/promises';
import { resolveFxMarketState } from '../src/providers/fx-market-calendar';
import { ProviderHttpClient } from '../src/providers/provider-http.client';
import { ProviderHttpError } from '../src/providers/provider.types';
import { TiingoConfigService } from '../src/providers/tiingo/tiingo.config';
import { parseTiingoFxQuote } from '../src/providers/tiingo/tiingo-fx.parser';
import { loadRuntimeEnv } from './lib/load-runtime-env';

/**
 * Opt-in REAL check of Tiingo FX USD/KRW, as the collector reads it:
 *
 *   TIINGO_LIVE_SMOKE=1 TIINGO_API_TOKEN=... pnpm smoke:tiingo-fx
 *
 * TIINGO_FX_SMOKE_READS reads (default 3, max 20), 30 s apart. Read-only: no
 * database, no file. It prints quote times, ages and whether a new quote
 * arrived — never a price or the token. While the market is open, run about
 * 10 reads: `maxAgeSeconds` above 60 means executions would pause in between.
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
  let failures = 0;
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
      const isNew = quotedAt > previous;
      if (isNew && previous > 0) newQuotes += 1;
      previous = Math.max(previous, quotedAt);
      ages.push(ageSeconds);
      console.log(
        JSON.stringify({
          read: index + 1,
          quotedAt: parsed.quote.quotedAt.toISOString(),
          ageSeconds,
          isNew,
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
      maxAgeSeconds: ages.length ? Math.max(...ages) : null,
      verdict:
        failures > 0
          ? 'FAIL'
          : market === 'closed'
            ? 'MARKET_CLOSED_NO_CADENCE_EVIDENCE'
            : newQuotes > 0 && Math.max(...ages) <= 60
              ? 'PASS'
              : 'PARTIAL',
    }),
  );
  if (failures > 0) process.exitCode = 1;
}

void main();
