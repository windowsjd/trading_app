import { ProviderHttpClient } from './provider-http.client';
import { classifyTransportFailure } from './provider-transport-failure';
import type { ProviderHttpError } from './provider.types';

const coded = (code: string) =>
  Object.assign(new Error('secret-host'), { code });
const fetchFailed = (cause: unknown) =>
  Object.assign(new TypeError('fetch failed'), { cause });

describe('classifyTransportFailure', () => {
  it.each([
    ['ENOTFOUND', 'dns'],
    ['EAI_AGAIN', 'dns'],
    ['ECONNREFUSED', 'connection_refused'],
    ['ECONNRESET', 'connection_reset'],
    ['ETIMEDOUT', 'timeout'],
    ['UND_ERR_CONNECT_TIMEOUT', 'timeout'],
    ['UND_ERR_SOCKET', 'socket'],
    ['CERT_HAS_EXPIRED', 'tls'],
    ['ERR_TLS_CERT_ALTNAME_INVALID', 'tls'],
    ['ERR_SSL_WRONG_VERSION_NUMBER', 'tls'],
  ])('reads %s from the nested cause as %s', (code, category) => {
    expect(classifyTransportFailure(fetchFailed(coded(code)))).toEqual({
      category,
      cause: code,
    });
  });

  it('looks inside an AggregateError (every address of a host failed)', () => {
    expect(
      classifyTransportFailure(
        fetchFailed(new AggregateError([coded('ECONNREFUSED')])),
      ),
    ).toEqual({ category: 'connection_refused', cause: 'ECONNREFUSED' });
  });

  it('never returns an unknown code or a message, and survives a cycle', () => {
    const cyclic = coded('SECRET_VALUE') as Error & { cause?: unknown };
    cyclic.cause = cyclic;
    for (const value of [cyclic, null, 'text', fetchFailed(undefined)])
      expect(classifyTransportFailure(value)).toEqual({
        category: 'unknown',
        cause: null,
      });
  });
});

describe('ProviderHttpClient failure detail', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });
  const request = async (fetchMock: jest.Mock) => {
    global.fetch = fetchMock;
    try {
      await new ProviderHttpClient().getJson('https://host/x?authkey=SECRET', {
        provider: 'korea_exim_exchange_rate',
        timeoutMs: 1000,
        secrets: ['SECRET'],
      });
    } catch (error) {
      return error as ProviderHttpError;
    }
    throw new Error('expected a failure');
  };

  it('keeps the transport cause and leaks no URL, host or key', async () => {
    const error = await request(
      jest.fn().mockRejectedValue(fetchFailed(coded('ENOTFOUND'))),
    );
    expect(error).toMatchObject({
      code: 'PROVIDER_REQUEST_FAILED',
      transport: { category: 'dns', cause: 'ENOTFOUND' },
    });
    expect(JSON.stringify({ ...error, message: error.message })).not.toMatch(
      /SECRET|secret-host|https:/u,
    );
  });

  it('keeps the HTTP status and Retry-After', async () => {
    const error = await request(
      jest.fn().mockResolvedValue({
        ok: false,
        status: 429,
        headers: new Headers({ 'retry-after': '120' }),
        text: () => Promise.resolve('body SECRET'),
      }),
    );
    expect(error.httpStatus).toBe(429);
    expect(error.retryAfterMs).toBe(120_000);
    expect(error.message).not.toContain('SECRET');
  });
});
