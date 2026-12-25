import { Injectable, Logger, Optional } from '@nestjs/common';
import {
  CurrencyCode,
  FxRateSourceType,
  type Prisma,
} from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
import { resolveFxMarketState } from '../fx-market-calendar';
import { publishFxRateUpdate } from '../fx-rate-update-event';
import { readBooleanEnv } from '../provider-env.validation';
import { ProviderHttpClient } from '../provider-http.client';
import { ProviderConfigError, ProviderHttpError } from '../provider.types';
import { PROVIDER_SOURCE_NAMES } from '../source-eligibility.policy';
import {
  fxCollectionFailure,
  usdKrwCollectionStatus,
  type FxCollectionFailure,
} from '../usd-krw-collection-status';
import { tiingoFxEnabled } from '../usd-krw-provider.config';
import { tiingoFxInactiveReason } from '../usd-krw-rate.policy';
import { TiingoConfigService } from './tiingo.config';
import {
  TIINGO_FX_TICKER,
  parseTiingoFxQuote,
  type TiingoFxQuote,
} from './tiingo-fx.parser';

const SOURCE = PROVIDER_SOURCE_NAMES.fxUsdKrwTiingo;

export type TiingoFxPollOutcome =
  /** A newer market quote was stored. */
  | 'stored'
  /** The same quote again: nothing stored, so its age keeps growing. */
  | 'unchanged'
  /** Older than the stored quote: ignored. */
  | 'out_of_order'
  /** Quote timestamp lies strictly after an official market close: ignored. */
  | 'market_closed'
  /** Newer, but waiting for more consistent quotes (outage or price jump). */
  | 'confirming'
  | 'failed'
  | 'cooldown'
  | 'disabled';

/** Consecutive consistent quotes needed after an outage or a price jump. */
export const TIINGO_FX_CONFIRMATIONS = 3;
/** A move this large from the last rate must be confirmed by later quotes. */
const JUMP_BPS = 300;
/** How closely the confirming quotes must agree with each other. */
const CONFIRMATION_AGREEMENT_BPS = 100;
/** A quote older than this does not show that the feed has recovered. */
const CONFIRMATION_MAX_QUOTE_AGE_MS = 60_000;
/** Requests between two polls started by orders/exchanges. */
const ON_DEMAND_MIN_GAP_MS = 10_000;
const RATE_LIMIT_COOLDOWN_MS = 60_000;
const REJECTED_COOLDOWN_MS = 10 * 60_000;
const FAILURE_BACKOFF_MS = 10_000;
const MAX_FAILURE_BACKOFF_MS = 2 * 60_000;
const MAX_COOLDOWN_MS = 15 * 60_000;
const REFERENCE_LOOKBACK_MS = 14 * 86_400_000;

/**
 * Tiingo FX Interbank USD/KRW: one REST read, validated and stored as one
 * `fx_rate_snapshots` row per new market quote. effectiveAt is Tiingo's
 * quoteTimestamp and capturedAt the time this server received it, so reading
 * an old quote again can never make it look recent.
 *
 * Uses its own request path (not the equity `TiingoRestClient`): neither
 * feature's switch, symbol list, budget or failures affect the other.
 */
@Injectable()
export class TiingoFxService {
  private readonly logger = new Logger(TiingoFxService.name);
  private inFlight: Promise<TiingoFxPollOutcome> | null = null;
  private lastAttemptMs = 0;
  private notBeforeMs = 0;
  private failures = 0;
  private pending: { quote: TiingoFxQuote; count: number } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly http: ProviderHttpClient,
    private readonly config: TiingoConfigService,
    @Optional() private readonly redis?: RedisService,
  ) {}

  /** True while newer quotes are being confirmed: the collector polls faster. */
  isConfirming(): boolean {
    return this.pending !== null;
  }

  /** On-demand recovery for an order/exchange without a usable stored rate. */
  async refresh(): Promise<TiingoFxPollOutcome> {
    if (
      !this.inFlight &&
      Date.now() - this.lastAttemptMs < ON_DEMAND_MIN_GAP_MS
    )
      return 'cooldown';
    return this.poll();
  }

  /** One request at a time; concurrent callers share it. */
  poll(): Promise<TiingoFxPollOutcome> {
    this.inFlight ??= this.run().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async run(): Promise<TiingoFxPollOutcome> {
    if (!tiingoFxEnabled()) return 'disabled';
    const nowMs = Date.now();
    if (nowMs < this.notBeforeMs) return 'cooldown';
    this.lastAttemptMs = nowMs;
    const outcome = await this.fetchAndStore();
    usdKrwCollectionStatus.update({
      tiingo: {
        lastOutcome: outcome,
        confirmations: this.pending?.count ?? 0,
      },
    });
    return outcome;
  }

  private async fetchAndStore(): Promise<TiingoFxPollOutcome> {
    let json: unknown;
    let receivedAt: Date;
    try {
      if (
        !readBooleanEnv(
          process.env,
          'PROVIDER_INGESTION_ENABLED',
          false,
          'common',
        )
      )
        // @diagnosticSurface internal: Caught below and recorded as a collection failure code.
        throw new ProviderConfigError(
          'common',
          'PROVIDER_INGESTION_DISABLED',
          'Provider ingestion is disabled.',
        );
      const { token, restBaseUrl, httpTimeoutMs } = this.config.getConfig();
      if (!token)
        // @diagnosticSurface internal: Caught below and recorded as a collection failure code.
        throw new ProviderConfigError(
          SOURCE,
          'TIINGO_TOKEN_MISSING',
          'TIINGO_API_TOKEN is required.',
        );
      // The token travels only in the header, never in the URL.
      const result = await this.http.getJson<unknown>(
        `${restBaseUrl}/tiingo/fx/${TIINGO_FX_TICKER}/top`,
        {
          provider: SOURCE,
          timeoutMs: httpTimeoutMs,
          headers: {
            Accept: 'application/json',
            Authorization: `Token ${token}`,
          },
          secrets: [token],
        },
      );
      json = result.json;
      receivedAt = result.receivedAt;
    } catch (error) {
      if (error instanceof ProviderHttpError) {
        this.fail(fxCollectionFailure(error), cooldownMs(error));
        return 'failed';
      }
      if (error instanceof ProviderConfigError) {
        this.fail(fxCollectionFailure(error), REJECTED_COOLDOWN_MS);
        return 'failed';
      }
      throw error;
    }

    const parsed = parseTiingoFxQuote(json, receivedAt);
    if ('error' in parsed) {
      this.fail(
        { code: parsed.error, category: null, cause: null, httpStatus: null },
        null,
      );
      return 'failed';
    }
    if (this.failures > 0)
      this.logger.log(
        `Tiingo USD/KRW reads recovered after ${this.failures} failure(s).`,
      );
    this.failures = 0;
    this.notBeforeMs = 0;
    usdKrwCollectionStatus.succeeded('tiingo', receivedAt);
    usdKrwCollectionStatus.update({
      tiingo: { lastQuoteAt: parsed.quote.quotedAt.toISOString() },
    });
    return this.store(parsed.quote, receivedAt);
  }

  private async store(
    quote: TiingoFxQuote,
    receivedAt: Date,
  ): Promise<TiingoFxPollOutcome> {
    const quoteMarket = resolveFxMarketState(quote.quotedAt);
    if (
      quoteMarket.state === 'closed' &&
      quote.quotedAt.getTime() > quoteMarket.closedAt.getTime()
    ) {
      this.pending = null;
      return 'market_closed';
    }

    const latest = await this.newestRate(SOURCE, receivedAt);
    if (latest && quote.quotedAt <= latest.effectiveAt) {
      // The stored quote is still the newest one: a pending jump was withdrawn.
      if (!this.pending || quote.quotedAt < this.pending.quote.quotedAt)
        this.pending = null;
      return quote.quotedAt < latest.effectiveAt ? 'out_of_order' : 'unchanged';
    }

    const reference =
      latest ??
      (await this.newestRate(
        PROVIDER_SOURCE_NAMES.fxUsdKrwKoreaExim,
        receivedAt,
      ));
    const jumped =
      reference !== null && distanceBps(quote.rate, reference.rate) > JUMP_BPS;
    const recovering =
      latest !== null &&
      resolveFxMarketState(receivedAt).state === 'open' &&
      tiingoFxInactiveReason(latest.effectiveAt, receivedAt) !== null;
    if ((jumped || recovering) && !this.confirm(quote, receivedAt))
      return 'confirming';
    this.pending = null;

    await this.prisma.fxRateSnapshot.create({
      data: {
        baseCurrency: CurrencyCode.USD,
        quoteCurrency: CurrencyCode.KRW,
        rate: quote.rate.toFixed(8),
        sourceType: FxRateSourceType.provider_api,
        sourceName: SOURCE,
        sourceTimestamp: quote.quotedAt,
        effectiveAt: quote.quotedAt,
        capturedAt: receivedAt,
        approvedByUserId: null,
        note: recovering
          ? 'provider_api tiingo_fx_usdkrw recovered after an outage'
          : jumped
            ? 'provider_api tiingo_fx_usdkrw confirmed price move'
            : null,
        rawPayloadJson: { bid: quote.bid.toFixed(), ask: quote.ask.toFixed() },
      },
      select: { id: true },
    });
    if (recovering) {
      usdKrwCollectionStatus.update({
        tiingo: { lastRecoveredAt: receivedAt.toISOString() },
      });
      this.logger.log(
        `Tiingo USD/KRW feed recovered after outage (${TIINGO_FX_CONFIRMATIONS} confirmed quotes).`,
      );
    }
    // Clients re-read the rate on this signal: only a changed rate needs one.
    if (!latest || recovering || !latest.rate.eq(quote.rate))
      await publishFxRateUpdate(this.redis);
    return 'stored';
  }

  /** Never blocks a real move for good: it is accepted as soon as later quotes
   * agree with it (about 30 s while the collector polls every 10 s). */
  private confirm(quote: TiingoFxQuote, receivedAt: Date): boolean {
    const previous = this.pending;
    if (
      receivedAt.getTime() - quote.quotedAt.getTime() >
      CONFIRMATION_MAX_QUOTE_AGE_MS
    ) {
      this.pending = null;
      return false;
    }
    if (previous && quote.quotedAt <= previous.quote.quotedAt) return false;
    const agrees =
      previous !== null &&
      distanceBps(quote.rate, previous.quote.rate) <=
        CONFIRMATION_AGREEMENT_BPS;
    this.pending = { quote, count: agrees ? previous.count + 1 : 1 };
    return this.pending.count >= TIINGO_FX_CONFIRMATIONS;
  }

  private newestRate(sourceName: string, at: Date) {
    return this.prisma.fxRateSnapshot.findFirst({
      where: {
        baseCurrency: CurrencyCode.USD,
        quoteCurrency: CurrencyCode.KRW,
        sourceType: FxRateSourceType.provider_api,
        sourceName,
        rate: { gt: 0 },
        effectiveAt: {
          gte: new Date(at.getTime() - REFERENCE_LOOKBACK_MS),
        },
      },
      orderBy: [{ effectiveAt: 'desc' }, { capturedAt: 'desc' }],
      select: { rate: true, effectiveAt: true },
    });
  }

  private fail(failure: FxCollectionFailure, waitMs: number | null): void {
    this.failures += 1;
    this.pending = null;
    const backoff = Math.min(
      FAILURE_BACKOFF_MS * 2 ** Math.min(this.failures - 1, 6),
      MAX_FAILURE_BACKOFF_MS,
    );
    this.notBeforeMs =
      Date.now() + Math.min(waitMs ?? backoff, MAX_COOLDOWN_MS);
    usdKrwCollectionStatus.failed('tiingo', failure);
    usdKrwCollectionStatus.update({
      tiingo: {
        nextAttemptNotBefore: new Date(this.notBeforeMs).toISOString(),
      },
    });
    // First failure, then one line per 30: an outage must not flood the log.
    if (this.failures % 30 !== 1) return;
    const codes = [
      failure.code,
      failure.httpStatus,
      failure.category,
      failure.cause,
    ].filter((part) => part !== null);
    this.logger.warn(
      `Tiingo USD/KRW read failed (${codes.join(', ')}; consecutive ${this.failures}).`,
    );
  }
}

/** Provider-directed or refusal waits; null = the ordinary failure backoff. */
function cooldownMs(error: ProviderHttpError): number | null {
  if (error.httpStatus === 429)
    return Math.max(error.retryAfterMs ?? 0, RATE_LIMIT_COOLDOWN_MS);
  if ([401, 403, 404].includes(error.httpStatus ?? 0))
    return REJECTED_COOLDOWN_MS;
  return error.retryAfterMs ?? null;
}

function distanceBps(value: Prisma.Decimal, reference: Prisma.Decimal): number {
  return value.sub(reference).abs().div(reference).mul(10_000).toNumber();
}
