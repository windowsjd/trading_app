import type { ProviderTransportFailure } from './provider.types';

const CATEGORY_BY_CODE: Record<string, ProviderTransportFailure['category']> = {
  ENOTFOUND: 'dns',
  EAI_AGAIN: 'dns',
  EAI_FAIL: 'dns',
  EAI_NODATA: 'dns',
  ECONNREFUSED: 'connection_refused',
  ECONNRESET: 'connection_reset',
  ECONNABORTED: 'connection_reset',
  ETIMEDOUT: 'timeout',
  UND_ERR_CONNECT_TIMEOUT: 'timeout',
  UND_ERR_HEADERS_TIMEOUT: 'timeout',
  UND_ERR_BODY_TIMEOUT: 'timeout',
  EPIPE: 'socket',
  EHOSTUNREACH: 'socket',
  ENETUNREACH: 'socket',
  ENETDOWN: 'socket',
  EHOSTDOWN: 'socket',
  UND_ERR_SOCKET: 'socket',
  CERT_HAS_EXPIRED: 'tls',
  CERT_NOT_YET_VALID: 'tls',
  CERT_UNTRUSTED: 'tls',
  CERT_REVOKED: 'tls',
  DEPTH_ZERO_SELF_SIGNED_CERT: 'tls',
  SELF_SIGNED_CERT_IN_CHAIN: 'tls',
  UNABLE_TO_GET_ISSUER_CERT: 'tls',
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: 'tls',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'tls',
  EPROTO: 'tls',
};

/** `fetch` hides the real error in nested `cause`s (and AggregateError.errors
 * when every address of a host failed). Only codes are read, never messages —
 * except undici's fixed redirect-limit text, which carries no code. */
export function classifyTransportFailure(
  error: unknown,
): ProviderTransportFailure {
  const queue: unknown[] = [error];
  for (let read = 0; queue.length > 0 && read < 12; read += 1) {
    const current = queue.shift();
    if (!current || typeof current !== 'object') continue;
    const { code, cause, errors, message } = current as {
      code?: unknown;
      cause?: unknown;
      errors?: unknown;
      message?: unknown;
    };
    if (typeof code === 'string') {
      const category =
        CATEGORY_BY_CODE[code] ??
        (/^ERR_(?:TLS|SSL)_[A-Z0-9_]{1,60}$/u.test(code) ? 'tls' : undefined);
      if (category) return { category, cause: code };
    }
    if (message === 'redirect count exceeded')
      return { category: 'redirect', cause: 'REDIRECT_COUNT_EXCEEDED' };
    queue.push(cause);
    if (Array.isArray(errors)) queue.push(...(errors as unknown[]).slice(0, 4));
  }
  return { category: 'unknown', cause: null };
}
