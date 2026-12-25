export type ProviderId =
  | 'exchange_rate_api'
  | 'korea_exim_exchange_rate'
  | 'tiingo_fx_usdkrw'
  | 'binance'
  | 'kis';

export type ProviderCurrencyPair = {
  fromCurrency: 'USD';
  toCurrency: 'KRW';
};

export class ProviderConfigError extends Error {
  constructor(
    readonly provider: ProviderId | 'common',
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Why a request got no HTTP response: a fixed category plus the Node/undici
 * code it came from (allow-listed; never an exception message, host or URL).
 */
export type ProviderTransportFailure = {
  category:
    | 'dns'
    | 'connection_refused'
    | 'connection_reset'
    | 'timeout'
    | 'tls'
    | 'socket'
    | 'redirect'
    | 'unknown';
  cause: string | null;
};

export class ProviderHttpError extends Error {
  constructor(
    readonly provider: ProviderId,
    readonly code: string,
    message: string,
    readonly rateLimit?: {
      status: number;
      retryAfterMs: number;
      usedWeight1m?: number;
    },
    /** HTTP status of a non-2xx provider response (no body is kept). */
    readonly httpStatus?: number,
    readonly transport?: ProviderTransportFailure,
    /** Retry-After of a refused request, when the provider sent a valid one. */
    readonly retryAfterMs?: number,
  ) {
    super(message);
  }
}

export type ProviderIngestionRunState =
  | 'created'
  | 'skipped'
  | 'would_create'
  | 'failed';
