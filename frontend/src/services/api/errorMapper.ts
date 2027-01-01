import { ERROR_CODE, type ErrorCode } from '../../models/enums/errorCode.ts';
import type { AdminDiagnosticDto } from '../../models/dto/common.ts';
import { BLOCKED_ACCOUNT_MESSAGES } from '../../constants/legal.ts';

type ApiErrorLike = {
  response?: {
    status?: unknown;
    data?: {
      error?: {
        code?: unknown;
        message?: unknown;
        diagnostic?: unknown;
      };
    };
  };
  request?: unknown;
  code?: unknown;
  message?: unknown;
  isAxiosError?: unknown;
};

export type ApiErrorInfo = {
  status: number | null;
  serverCode: string | null;
  serverMessage: string | null;
  clientCode: string | null;
  clientMessage: string | null;
  hasResponse: boolean;
  hasRequest: boolean;
  isAxiosError: boolean;
};

const KNOWN_ERROR_CODES = new Set<string>(Object.values(ERROR_CODE));
const NETWORK_ERROR_CODES = new Set([
  'ERR_NETWORK',
  'ENOTFOUND',
  'ECONNREFUSED',
  'ECONNRESET',
  'EAI_AGAIN',
]);
const TIMEOUT_ERROR_CODES = new Set(['ECONNABORTED', 'ETIMEDOUT']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function toStringOrNull(value: unknown) {
  return typeof value === 'string' && value.trim() ? value : null;
}

function toStatusOrNull(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function getErrorMessageFromStatus(status?: number | null) {
  switch (status) {
    case 400:
      return '입력값을 다시 확인해주세요.';
    case 401:
      return '로그인이 필요합니다.';
    case 403:
      return '이 작업을 수행할 권한이 없습니다.';
    case 404:
      return '요청한 정보를 찾을 수 없습니다.';
    case 409:
      return '이미 처리된 요청이거나 현재 상태와 충돌합니다.';
    case 410:
      return '요청한 리소스는 더 이상 사용할 수 없습니다.';
    case 429:
      return '요청이 너무 많습니다. 잠시 후 다시 시도해주세요.';
    default:
      if (status && status >= 500) {
        return '요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요.';
      }
      return null;
  }
}

function isTimeoutError(info: ApiErrorInfo) {
  if (info.hasResponse) return false;

  const code = info.clientCode?.toUpperCase() ?? '';
  const message = info.clientMessage?.toLowerCase() ?? '';

  return (
    TIMEOUT_ERROR_CODES.has(code) ||
    message.includes('timeout') ||
    message.includes('timed out')
  );
}

function isNetworkErrorWithoutResponse(info: ApiErrorInfo) {
  if (info.hasResponse) return false;

  const code = info.clientCode?.toUpperCase() ?? '';
  const message = info.clientMessage?.toLowerCase() ?? '';

  return (
    info.isAxiosError ||
    info.hasRequest ||
    NETWORK_ERROR_CODES.has(code) ||
    message.includes('network error') ||
    message.includes('network request failed') ||
    message.includes('failed to fetch')
  );
}

export function isKnownErrorCode(code?: string | null): code is ErrorCode {
  return typeof code === 'string' && KNOWN_ERROR_CODES.has(code);
}

export function getApiErrorInfo(error: unknown): ApiErrorInfo {
  const errorLike = isRecord(error) ? (error as ApiErrorLike) : undefined;
  const response = errorLike?.response;
  const serverError = response?.data?.error;

  return {
    status: toStatusOrNull(response?.status),
    serverCode: toStringOrNull(serverError?.code),
    serverMessage: toStringOrNull(serverError?.message),
    clientCode: toStringOrNull(errorLike?.code),
    clientMessage: toStringOrNull(errorLike?.message),
    hasResponse: !!response,
    hasRequest: !!errorLike?.request,
    isAxiosError: errorLike?.isAxiosError === true,
  };
}

export function getApiErrorCode(error: unknown) {
  return getApiErrorInfo(error).serverCode;
}

export function getApiErrorServerMessage(error: unknown) {
  return getApiErrorInfo(error).serverMessage;
}

export function getApiErrorStatus(error: unknown) {
  return getApiErrorInfo(error).status;
}

export function getApiErrorDiagnostic(
  error: unknown,
): AdminDiagnosticDto | null {
  const errorLike = isRecord(error) ? (error as ApiErrorLike) : undefined;
  return sanitizeAdminDiagnostic(errorLike?.response?.data?.error?.diagnostic);
}

/** Treat both HTTP errors and HTTP 200 partial diagnostics as untrusted input. */
export function sanitizeAdminDiagnostic(input: unknown): AdminDiagnosticDto | null {
  let diagnostic: unknown;
  try {
    diagnostic = boundDiagnostic(input);
  } catch {
    // Unreadable input must not turn an error panel into another screen failure.
    return null;
  }
  if (!isRecord(diagnostic)) return null;
  if (
    diagnostic.version !== 1 ||
    typeof diagnostic.code !== 'string' ||
    typeof diagnostic.httpStatus !== 'number' ||
    typeof diagnostic.timestamp !== 'string' ||
    typeof diagnostic.requestId !== 'string' ||
    typeof diagnostic.domain !== 'string' ||
    typeof diagnostic.operation !== 'string' ||
    typeof diagnostic.failureStage !== 'string' ||
    (diagnostic.nextInvestigation !== undefined && !isStringArray(diagnostic.nextInvestigation)) ||
    !isRecord(diagnostic.exception) ||
    typeof diagnostic.exception.type !== 'string' ||
    typeof diagnostic.exception.message !== 'string' ||
    (diagnostic.exception.cause !== undefined && typeof diagnostic.exception.cause !== 'string') ||
    !isStringArray(diagnostic.exception.applicationStack) ||
    !isStringArray(diagnostic.exception.stack) ||
    typeof diagnostic.exception.truncated !== 'boolean' ||
    !isRecord(diagnostic.diagnosticEvents) ||
    !Array.isArray(diagnostic.diagnosticEvents.events) ||
    !diagnostic.diagnosticEvents.events.every(isDiagnosticLogEvent) ||
    typeof diagnostic.diagnosticEvents.truncated !== 'boolean' ||
    !isRecord(diagnostic.serverLogs) ||
    !Array.isArray(diagnostic.serverLogs.entries) ||
    !diagnostic.serverLogs.entries.every(isServerLogEntry) ||
    typeof diagnostic.serverLogs.truncated !== 'boolean' ||
    typeof diagnostic.truncated !== 'boolean'
  ) {
    return null;
  }
  return diagnostic as unknown as AdminDiagnosticDto;
}

function boundDiagnostic(input: unknown): unknown {
  let remaining = 6000;
  let nodes = 300;
  let truncated = false;
  const sensitive = (key: string) => /password|authorization|cookie|credential|databaseurl|dburl|token|secret|apikey|appkey|privatekey|rawpayload|providerpayload|rawbody|responsebody|rawresponse|providerresponse|^(?:row|walletrow|dbrow)$|^(?:balance|reserved|amount|quantity|pnl)$|(?:balanceamount|reservedamount|transferamount|sourceamount|netamount|grossamount|feeamount|averagecost|realizedpnl|reservedquantity)/u.test(key.replace(/[^a-z0-9]/giu, '').toLowerCase());
  const text = (value: string): string => {
    // Free-text payload/credential assignments and URLs have ambiguous bounds.
    if (/(?:https?|wss?|postgres(?:ql)?|mysql|mongodb):\/\/|\b(?:Bearer|Basic)\s|(?:password|token|secret|api[_ -]?key|raw[_ -]?(?:payload|exception)|provider[_ -]?(?:payload|response))[\s\\"']*[:=]|(?:balance|reserved|amount|quantity|pnl)[a-z_]*[\s\\"']*[:= ][\s\\"']*[-+]?\d/iu.test(value)) return '[REDACTED]';
    const limit = Math.min(1000, Math.max(remaining, 0));
    remaining -= Math.min(value.length, limit);
    if (value.length > limit) { truncated = true; return value.slice(0, limit); }
    return value;
  };
  const visit = (value: unknown, depth: number): unknown => {
    if (--nodes < 0 || depth > 7 || remaining <= 0) { truncated = true; return '[TRUNCATED]'; }
    if (typeof value === 'string') return text(value);
    if (value === null || typeof value === 'boolean') return value;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (Array.isArray(value)) {
      if (value.length > 30) truncated = true;
      return value.slice(0, 30).map(item => visit(item, depth + 1));
    }
    if (isRecord(value)) {
      const entries: Array<[string, unknown]> = [];
      for (const key in value) {
        if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
        if (entries.length === 30 || nodes <= 0 || remaining <= 0) {
          truncated = true;
          break;
        }
        entries.push([text(key), sensitive(key) ? '[REDACTED]' : visit(value[key], depth + 1)]);
      }
      return Object.fromEntries(entries);
    }
    return null;
  };
  if (!isRecord(input)) return null;
  // Only the existing DTO fields cross the panel boundary; discard extra rows/payloads.
  const fields = ['version', 'code', 'httpStatus', 'timestamp', 'requestId', 'domain', 'operation', 'failureStage', 'exception', 'diagnosticEvents', 'serverLogs', 'nextInvestigation', 'truncated', 'entities', 'evidence'];
  const result = visit(Object.fromEntries(fields.filter(key => input[key] !== undefined).map(key => [key, input[key]])), 0);
  if (isRecord(result)) {
    result.truncated = input.truncated === true || truncated;
    if (Array.isArray(result.nextInvestigation)) result.nextInvestigation = result.nextInvestigation.filter(hint => typeof hint === 'string' && /^(?:backend|frontend)\/(?:src|scripts)\/[\w/.-]+\.(?:ts|tsx)$/u.test(hint));
  }
  return result;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isDiagnosticLogEvent(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.timestamp === 'string' &&
    typeof value.level === 'string' &&
    typeof value.event === 'string' &&
    typeof value.message === 'string'
  );
}

function isServerLogEntry(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.timestamp === 'string' &&
    typeof value.level === 'string' &&
    typeof value.message === 'string' &&
    (value.context === undefined || typeof value.context === 'string') &&
    (value.details === undefined || Array.isArray(value.details))
  );
}

export type BlockedReason =
  | 'blocked_market_closed'
  | 'blocked_price_stale'
  | 'blocked_insufficient_balance'
  | 'blocked_insufficient_quantity'
  | 'blocked_season_not_joined'
  | 'blocked_season_not_active'
  | 'blocked_settlement_in_progress'
  | 'blocked_fx_rate_stale'
  | 'blocked_fx_insufficient_balance'
  | 'blocked_fx_season_inactive';

export const BLOCKED_REASON_MESSAGE: Record<BlockedReason, string> = {
  blocked_market_closed: '장 마감으로 거래할 수 없습니다.',
  blocked_price_stale: '최신 가격을 확인할 수 없어 주문할 수 없습니다.',
  blocked_insufficient_balance: '잔액이 부족합니다.',
  blocked_insufficient_quantity: '보유 수량이 부족합니다.',
  blocked_season_not_joined: '시즌에 참가해야 거래할 수 있습니다.',
  blocked_season_not_active: '현재 거래 가능한 시즌이 아닙니다.',
  blocked_settlement_in_progress: '정산 중에는 거래할 수 없습니다.',
  blocked_fx_rate_stale: '환율 정보를 확인할 수 없어 환전할 수 없습니다. 잠시 후 다시 시도해주세요.',
  blocked_fx_insufficient_balance: '환전할 잔액이 부족합니다.',
  blocked_fx_season_inactive: '현재 환전 가능한 시즌이 아닙니다.',
};

export function getErrorMessageFromCode(
  code?: string | null,
  options?: { fallbackToGeneric?: true },
): string;
export function getErrorMessageFromCode(
  code: string | null | undefined,
  options: { fallbackToGeneric: false },
): string | null;
export function getErrorMessageFromCode(
  code?: string | null,
  options?: { fallbackToGeneric?: boolean },
) {
  switch (code as ErrorCode | undefined) {
    case ERROR_CODE.EMAIL_CODE_INVALID:
      return '인증번호가 올바르지 않습니다. 다시 확인해주세요.';
    case ERROR_CODE.EMAIL_CODE_EXPIRED:
      return '인증번호가 만료되었습니다. 새 인증번호를 요청해주세요.';
    case ERROR_CODE.EMAIL_CODE_EXHAUSTED:
      return '인증번호 입력 횟수를 초과했습니다. 새 인증번호를 요청해주세요.';
    case ERROR_CODE.EMAIL_VERIFICATION_REQUIRED:
      return '이메일 인증을 다시 진행해주세요.';
    case ERROR_CODE.EMAIL_RATE_LIMITED:
      return '요청 횟수를 초과했습니다. 잠시 후 다시 시도해주세요.';
    case ERROR_CODE.EMAIL_UNAVAILABLE:
      return '인증메일을 요청할 수 없습니다. 잠시 후 다시 시도해주세요.';
    case ERROR_CODE.INVALID_CREDENTIALS:
      return '이메일 또는 비밀번호를 확인해주세요.';
    case ERROR_CODE.EMAIL_ALREADY_EXISTS:
      return '이미 가입된 이메일입니다.';
    case ERROR_CODE.NICKNAME_ALREADY_EXISTS:
      return '이미 사용 중인 닉네임입니다.';
    case ERROR_CODE.INVALID_EMAIL:
      return '이메일 형식이 올바르지 않습니다.';
    case ERROR_CODE.INVALID_PASSWORD:
      return '비밀번호 형식이 올바르지 않습니다. 비밀번호는 8자 이상이어야 합니다.';
    case ERROR_CODE.INVALID_NICKNAME:
      return '닉네임 형식이 올바르지 않습니다.';
    case ERROR_CODE.INVALID_PROFILE_IMAGE_URL:
      return '프로필 이미지 주소 형식이 올바르지 않습니다.';
    case ERROR_CODE.INVALID_REFRESH_TOKEN:
      return '로그인 세션이 만료되었거나 유효하지 않습니다. 다시 로그인해주세요.';
    case ERROR_CODE.AUTH_SIGNUP_CONFLICT:
      return '회원가입을 완료하지 못했습니다. 입력 정보를 확인하고 다시 시도해주세요.';
    case ERROR_CODE.AUTH_SIGNUP_CONSENT_REQUIRED:
      return '가입을 진행하지 못했습니다. 만 16세 이상 확인, 이용약관 동의, 개인정보처리방침 동의에 모두 체크하고, 계속되면 앱을 최신 버전으로 업데이트해주세요.';
    case ERROR_CODE.AUTH_CONFIGURATION_ERROR:
      return '로그인 또는 회원가입을 완료하지 못했습니다. 잠시 후 다시 시도해주세요.';
    case ERROR_CODE.USER_NOT_ACTIVE:
      return BLOCKED_ACCOUNT_MESSAGES.unknown;
    case ERROR_CODE.ACCOUNT_DELETION_PASSWORD_MISMATCH:
      return '비밀번호가 일치하지 않습니다. 다시 확인해주세요.';
    case ERROR_CODE.ACCOUNT_DELETION_CONFIRMATION_REQUIRED:
      return '탈퇴 확인이 필요합니다. 최종 확인 단계를 다시 진행해주세요.';
    case ERROR_CODE.ACCOUNT_DELETION_REQUEST_KEY_INVALID:
      return '탈퇴 요청을 준비하지 못했습니다. 화면을 닫고 다시 시도해주세요.';
    case ERROR_CODE.ACCOUNT_DELETION_ROLE_RESTRICTED:
      return '운영자·관리자 계정은 앱에서 탈퇴할 수 없습니다. 관리자에게 문의해주세요.';
    case ERROR_CODE.ACCOUNT_DELETION_REQUIRES_SUPPORT:
      return '이 계정은 고객센터를 통해 탈퇴를 진행해야 합니다. 문의하기로 요청해주세요.';
    case ERROR_CODE.ACCOUNT_DELETION_FAILED:
      return '탈퇴를 완료하지 못했습니다. 계정은 그대로 유지됩니다. 잠시 후 다시 시도해주세요.';
    case ERROR_CODE.ACCOUNT_DELETION_NOT_FOUND:
      return '탈퇴 요청을 찾을 수 없습니다.';
    case ERROR_CODE.UNAUTHORIZED:
      return '로그인이 필요합니다.';
    case ERROR_CODE.FORBIDDEN:
      return '이 작업을 수행할 권한이 없습니다.';
    case ERROR_CODE.NOT_FOUND:
      return '요청한 정보를 찾을 수 없습니다.';
    case ERROR_CODE.GONE:
      return '요청한 리소스는 더 이상 사용할 수 없습니다.';
    case ERROR_CODE.VALIDATION_ERROR:
      return '입력값을 다시 확인해주세요.';
    case ERROR_CODE.CONFLICT:
      return '이미 처리된 요청이거나 현재 상태와 충돌합니다.';
    case ERROR_CODE.RATE_LIMITED:
    case ERROR_CODE.TOO_MANY_REQUESTS:
      return '요청이 너무 많습니다. 잠시 후 다시 시도해주세요.';
    case ERROR_CODE.INTERNAL_SERVER_ERROR:
      return '요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요.';
    case ERROR_CODE.HTTP_ERROR:
      return '요청을 처리하지 못했습니다. 다시 시도해주세요.';
    case ERROR_CODE.SEASON_NOT_JOINED:
      return '시즌에 참가해야 이용할 수 있습니다.';
    case ERROR_CODE.SEASON_NOT_ACTIVE:
      return '현재 활성 시즌이 아닙니다.';
    case ERROR_CODE.SEASON_ALREADY_JOINED:
      return '이미 참가한 시즌입니다.';
    case ERROR_CODE.SEASON_NOT_FOUND:
      return '현재 시즌이 설정되지 않았습니다.';
    case ERROR_CODE.SEASON_TEST_ACCESS_DENIED:
      return '승인된 테스트 계정만 참가할 수 있는 시즌입니다.';
    case ERROR_CODE.MARKET_CLOSED:
      return '정규장 외에는 시장가 주문을 할 수 없습니다. 지정가를 직접 선택해주세요.';
    case ERROR_CODE.MARKET_CALENDAR_UNAVAILABLE:
      return '시장 운영 정보를 확인할 수 없어 주문할 수 없습니다. 잠시 후 다시 시도해주세요.';
    case ERROR_CODE.LIMIT_ORDER_DISABLED:
      return '지정가 주문 기능이 아직 활성화되지 않았습니다.';
    case ERROR_CODE.LIMIT_BUY_ONLY:
      return '지정가 주문은 현재 매수만 지원합니다.';
    case ERROR_CODE.FRACTIONAL_LIMIT_ORDER_NOT_SUPPORTED:
      return '주식 소수점 수량은 시장가만 가능합니다. 지정가는 정수 수량을 입력해주세요.';
    case ERROR_CODE.INVALID_AMOUNT:
      return '매수 금액을 확인해주세요. 주문 가능한 최소 수량보다 작을 수 있습니다.';
    case ERROR_CODE.INVALID_ORDER_INPUT:
      return '암호화폐 매수는 매수 금액을, 다른 주문은 수량을 입력해주세요.';
    case ERROR_CODE.PRICE_UNAVAILABLE:
      return '서버에서 주문 가능한 시세를 확인할 수 없습니다. 잠시 후 다시 시도해주세요.';
    case ERROR_CODE.INVALID_LIMIT_PRICE:
      return '지정가 가격을 확인해주세요. 0보다 큰 숫자여야 합니다.';
    case ERROR_CODE.INSUFFICIENT_AVAILABLE_BALANCE:
      return '사용 가능 현금이 부족합니다. 기존 예약 주문을 확인해주세요.';
    case ERROR_CODE.ORDER_RESERVATION_CONFLICT:
      return '예약 처리 중 충돌이 발생했습니다. 다시 시도해주세요.';
    case ERROR_CODE.ORDER_RESERVATION_INCONSISTENT:
      return '예약 상태를 확인할 수 없습니다. 잠시 후 다시 시도해주세요.';
    case ERROR_CODE.ORDER_NOT_CANCELABLE:
      return '이미 체결되었거나 취소할 수 없는 주문입니다.';
    case ERROR_CODE.ORDER_CANCEL_CONFLICT:
      return '주문 상태가 변경되어 취소하지 못했습니다. 새로고침 후 다시 확인해주세요.';
    case ERROR_CODE.ORDER_CANCEL_NOT_SUPPORTED:
      return '시장가 주문은 취소할 수 없습니다.';
    case ERROR_CODE.ORDER_TYPE_NOT_SUPPORTED:
      return '지원하지 않는 주문 유형입니다.';
    case ERROR_CODE.PRICE_STALE:
      return '가격 갱신 대기 중입니다.';
    case ERROR_CODE.LOC_ORDERS_DISABLED:
      return 'LOC 주문은 현재 운영 상태에서 이용할 수 없습니다.';
    case ERROR_CODE.LOC_MARKET_NOT_SUPPORTED:
      return 'LOC 주문은 현재 이 시장에서 이용할 수 없습니다.';
    case ERROR_CODE.LOC_SIDE_NOT_SUPPORTED:
      return 'LOC 주문은 현재 매수만 지원합니다.';
    case ERROR_CODE.LOC_SESSION_NOT_OPEN:
      return 'LOC 주문은 정규장 중에만 등록할 수 있습니다.';
    case ERROR_CODE.LOC_SELL_ORDERS_DISABLED:
      return 'LOC 매도는 현재 운영 상태에서 이용할 수 없습니다.';
    case ERROR_CODE.CONDITIONAL_SELL_DISABLED:
      return '현재 운영 상태에서는 새 조건주문 매도를 등록할 수 없습니다.';
    case ERROR_CODE.INDEPENDENT_TP_SL_DISABLED:
      return '현재 운영 상태에서는 새 손절가/익절가를 등록할 수 없습니다.';
    case ERROR_CODE.CONDITIONAL_SELL_MARKET_NOT_SUPPORTED:
      return '매도 조건주문과 손절가/익절가 설정은 현재 이 시장에서 이용할 수 없습니다.';
    case ERROR_CODE.CONDITIONAL_SELL_LIMIT_EXCEEDED:
      return '감시 중인 매도 설정이 최대 개수에 도달했습니다. 기존 설정을 확인해주세요.';
    case ERROR_CODE.CONDITIONAL_SELL_ALREADY_MET:
      return '현재 가격이 이미 매도 기준가에 도달해 등록하지 않았습니다. 표시된 감시 조건과 가격을 확인한 뒤 다시 등록해주세요.';
    case ERROR_CODE.CONDITIONAL_SELL_POSITION_UNAVAILABLE:
      return '보유 수량이 없어 매도 설정을 등록할 수 없습니다.';
    case ERROR_CODE.CONDITIONAL_SELL_QUANTITY_EXCEEDS_HOLDING:
      return '설정 수량은 현재 보유 수량을 넘을 수 없습니다.';
    case ERROR_CODE.CONDITIONAL_SELL_TOTAL_EXCEEDS_HOLDING:
      return '감시 중인 같은 종류(익절 또는 손절) 설정과 합친 수량이 현재 보유 수량을 넘어 등록하거나 변경할 수 없습니다. 수량(비율)을 줄이거나 기존 설정을 확인해주세요.';
    case ERROR_CODE.CONDITIONAL_SELL_DUPLICATE_PRICE:
      return '같은 가격으로 감시 중인 같은 종류의 설정이 이미 있습니다. 다른 가격을 입력해주세요.';
    case ERROR_CODE.CONDITIONAL_SELL_QUANTITY_UNAVAILABLE:
      return '지금 매도할 수 있는 수량이 없습니다. 다른 주문이 예약한 수량은 매도할 수 없습니다.';
    case ERROR_CODE.CONDITIONAL_SELL_NOT_FOUND:
      return '매도 설정을 찾을 수 없습니다. 목록을 새로고침한 뒤 다시 확인해주세요.';
    case ERROR_CODE.CONDITIONAL_SELL_ALREADY_ORDERED:
      return '이미 매도 주문이 만들어진 설정입니다. 연결된 주문의 상태를 확인해주세요.';
    case ERROR_CODE.CONDITIONAL_SELL_CONFLICT:
      return '이 종목에 매도 조건주문 또는 손절가/익절가 설정이 있어 TP/SL 보호를 등록할 수 없습니다. 기존 설정을 먼저 취소해주세요.';
    case ERROR_CODE.INVALID_CONDITIONAL_SELL:
      return '매도 설정 입력값을 다시 확인해주세요.';
    case ERROR_CODE.INVALID_CONDITIONAL_SELL_PRICE:
      return '매도 기준가, 지정가격 또는 수량을 다시 확인해주세요.';
    case ERROR_CODE.PROTECTION_CONFLICT:
      return '이 종목의 기존 손절가/익절가(OCO) 보호와 함께 사용할 수 없습니다. 대기 목록의 손절가/익절가에서 기존 보호를 확인하고 취소한 뒤 다시 시도해주세요.';
    case ERROR_CODE.PROTECTION_REGISTRATION_RETIRED:
      return '기존 TP/SL(OCO) 방식은 새로 등록할 수 없습니다. 손절가/익절가 설정을 이용해주세요. 이미 등록된 TP/SL은 그대로 감시되고 취소할 수 있습니다.';
    case ERROR_CODE.FUTURES_EFFECTIVE_LEVERAGE_EXCEEDED:
      return '선물 포지션은 총자산의 5배까지 잡을 수 있습니다. 주문 금액을 줄여주세요.';
    case ERROR_CODE.FUTURES_EFFECTIVE_LEVERAGE_UNAVAILABLE:
      return '총자산을 확인할 수 없어 새로 진입할 수 없습니다. 잠시 후 다시 시도해주세요.';
    case ERROR_CODE.INVALID_FUTURES_TP_SL:
    case ERROR_CODE.INVALID_ENTRY_TP_SL:
      return '손절가/익절가 입력값을 다시 확인해주세요.';
    case ERROR_CODE.FUTURES_TP_SL_DISABLED:
      return '현재 운영 상태에서는 선물 손절가/익절가를 새로 등록할 수 없습니다.';
    case ERROR_CODE.FUTURES_TP_SL_POSITION_UNAVAILABLE:
      return '열린 포지션이 없어 손절가/익절가를 등록할 수 없습니다.';
    case ERROR_CODE.FUTURES_TP_SL_LIMIT_EXCEEDED:
      return '감시 중인 선물 손절가/익절가가 최대 개수에 도달했습니다. 기존 설정을 확인해주세요.';
    case ERROR_CODE.FUTURES_TP_SL_QUANTITY_EXCEEDS_POSITION:
      return '설정 수량은 현재 포지션 수량을 넘을 수 없습니다.';
    case ERROR_CODE.FUTURES_TP_SL_TOTAL_EXCEEDS_POSITION:
      return '감시 중인 같은 종류(익절 또는 손절) 설정과 합친 수량이 포지션 수량을 넘어 등록할 수 없습니다. 비율을 줄이거나 기존 설정을 확인해주세요.';
    case ERROR_CODE.FUTURES_TP_SL_DUPLICATE_PRICE:
    case ERROR_CODE.ENTRY_TP_SL_DUPLICATE_PRICE:
      return '같은 가격으로 등록된 같은 종류의 설정이 이미 있습니다. 다른 가격을 입력해주세요.';
    case ERROR_CODE.FUTURES_TP_SL_ALREADY_MET:
      return '현재 선물 Last가 이미 이 가격에 도달해 등록하지 않았습니다. 가격을 확인한 뒤 다시 등록해주세요.';
    case ERROR_CODE.FUTURES_TP_SL_NOT_FOUND:
    case ERROR_CODE.ENTRY_TP_SL_NOT_FOUND:
      return '손절가/익절가 설정을 찾을 수 없습니다. 목록을 새로고침한 뒤 다시 확인해주세요.';
    case ERROR_CODE.ENTRY_TP_SL_INVALID_TRIGGER:
      return '익절가·손절가 방향이 주문 가격과 맞지 않습니다. 매수와 Long은 익절가를 더 높게, 손절가를 더 낮게 입력해주세요(Short는 반대).';
    case ERROR_CODE.ENTRY_TP_SL_ENTRY_UNSUPPORTED:
      return '이 주문에는 손절가/익절가를 미리 설정할 수 없습니다.';
    case ERROR_CODE.ENTRY_TP_SL_ENTRY_FILLED:
      return '이미 체결된 주문입니다. 보유 종목이나 포지션에서 손절가/익절가를 설정해주세요.';
    case ERROR_CODE.ENTRY_TP_SL_ENTRY_NOT_OPEN:
      return '대기 중인 주문이 아니어서 손절가/익절가를 설정할 수 없습니다.';
    case ERROR_CODE.ENTRY_TP_SL_MARKET_NOT_SUPPORTED:
      return '손절가/익절가 설정은 현재 이 시장에서 이용할 수 없습니다.';
    case ERROR_CODE.ENTRY_TP_SL_LIMIT_EXCEEDED:
      return '체결을 기다리는 손절가/익절가가 최대 개수에 도달했습니다. 기존 설정을 확인해주세요.';
    case ERROR_CODE.ENTRY_TP_SL_TOTAL_EXCEEDS_ENTRY:
      return '같은 종류(익절 또는 손절) 설정의 비율 합계는 100%를 넘을 수 없습니다.';
    case ERROR_CODE.ENTRY_TP_SL_ENTRY_NOT_FOUND:
      return '주문을 찾을 수 없습니다. 목록을 새로고침한 뒤 다시 확인해주세요.';
    case ERROR_CODE.LOC_SESSION_AFTER_SEASON_END:
      return '시즌 종료 전에 마감되는 정규장에서만 LOC 주문을 등록할 수 있습니다.';
    case ERROR_CODE.LOC_ATTACHED_PROTECTION_NOT_SUPPORTED:
      return 'LOC 매수에는 익절·손절을 함께 설정할 수 없습니다.';
    case ERROR_CODE.INVALID_LIMIT_ON_CLOSE:
      return 'LOC 주문 내용을 다시 확인해주세요.';
    case ERROR_CODE.CONDITIONAL_BUY_DISABLED:
      return '현재 운영 상태에서는 새 조건주문을 등록할 수 없습니다.';
    case ERROR_CODE.CONDITIONAL_LIMIT_UNAVAILABLE:
      return '현재 운영 상태에서는 지정가로 발동하는 조건주문을 등록할 수 없습니다.';
    case ERROR_CODE.CONDITIONAL_ACCOUNT_NOT_TRADABLE:
      return '현재 계정 상태에서는 조건주문을 등록할 수 없습니다.';
    case ERROR_CODE.CONDITIONAL_BUY_MARKET_NOT_SUPPORTED:
      return '조건주문은 현재 이 시장에서 이용할 수 없습니다.';
    case ERROR_CODE.CONDITIONAL_BUY_LIMIT_EXCEEDED:
      return '감시 중인 조건주문이 최대 개수에 도달했습니다. 기존 조건주문을 확인해주세요.';
    case ERROR_CODE.CONDITIONAL_PRICE_UNAVAILABLE:
      // Stock conditions (2026-10-18) and stop-loss/take-profit (2026-11-07)
      // register while closed: this is a price failure, never a closure.
      return '감시에 사용할 최신 시세를 확인할 수 없어 등록하지 못했습니다. 잠시 후 다시 시도해주세요.';
    case ERROR_CODE.CONDITIONAL_BUY_ALREADY_MET:
      return '현재 가격이 이미 감시가격에 도달해 등록하지 않았습니다. 다시 정해진 감시 조건을 확인한 뒤 등록해주세요.';
    case ERROR_CODE.PENDING_ORDER_NOT_MODIFIABLE:
      return '이미 체결·발동·취소되어 변경할 수 없어요. 대기목록의 최신 상태를 확인해주세요.';
    case ERROR_CODE.PENDING_ORDER_CHANGED:
      return '다른 곳에서 먼저 변경되었어요. 최신 내용을 확인한 뒤 다시 변경해주세요.';
    case ERROR_CODE.PENDING_ORDER_UNCHANGED:
      return '변경된 내용이 없어요.';
    case ERROR_CODE.PENDING_ORDER_MODIFY_IDEMPOTENCY_CONFLICT:
      return '같은 변경 요청이 다른 내용으로 처리되었어요. 최신 내용을 확인해주세요.';
    case ERROR_CODE.PENDING_ORDER_ENTRY_PLAN_CONFLICT:
      return '이 주문의 체결 후 손절가/익절가가 새 가격과 맞지 않아요. 손절가/익절가를 먼저 조정해주세요.';
    case ERROR_CODE.PENDING_ORDER_LOC_NOT_MODIFIABLE:
      return '장 마감 지정가(LOC) 주문은 변경할 수 없어요. 취소한 뒤 다시 주문해주세요.';
    case ERROR_CODE.PENDING_ORDER_CHILD_NOT_MODIFIABLE:
      return '조건이나 다른 설정으로 접수된 주문은 변경할 수 없어요. 취소한 뒤 다시 등록해주세요.';
    case ERROR_CODE.PENDING_ORDER_PROTECTION_NOT_MODIFIABLE:
      return '기존 손절가/익절가(OCO)가 연결된 주문은 변경할 수 없어요. 연결된 보호 설정을 먼저 취소해주세요.';
    case ERROR_CODE.CONDITIONAL_IDEMPOTENCY_CONFLICT:
      return '같은 요청이 다른 내용으로 처리 중입니다. 대기 목록의 조건주문을 확인해주세요.';
    case ERROR_CODE.INVALID_CONDITIONAL_BUY:
      return '조건주문 입력값을 다시 확인해주세요.';
    case ERROR_CODE.INVALID_CONDITIONAL_BUY_PRICE:
      return '감시가격 또는 지정가격을 다시 확인해주세요.';
    case ERROR_CODE.CONDITIONAL_BUY_NOT_FOUND:
      return '조건주문을 찾을 수 없습니다. 목록을 새로고침한 뒤 다시 확인해주세요.';
    case ERROR_CODE.CONDITIONAL_BUY_ALREADY_ORDERED:
      return '이미 주문이 만들어진 조건주문입니다. 연결된 주문의 상태를 확인해주세요.';
    case ERROR_CODE.BEGINNER_FEATURE_LOCKED:
      return '학습을 더 진행하면 이용할 수 있는 기능입니다.';
    case 'ORDER_LIQUIDITY_UNAVAILABLE':
      return '현재 체결 가능한 시장 유동성이 없습니다. 새 견적으로 다시 시도해주세요.';
    case 'EXECUTION_EVIDENCE_UNAVAILABLE':
      return '체결에 필요한 시장 정보를 확인할 수 없습니다. 잠시 후 다시 시도해주세요.';
    case ERROR_CODE.ASSET_PRICE_UNAVAILABLE:
      return '자산 가격을 확인할 수 없습니다.';
    case ERROR_CODE.INSUFFICIENT_BALANCE:
      return '잔액이 부족합니다.';
    case ERROR_CODE.INSUFFICIENT_QUANTITY:
      return '보유 수량이 부족합니다.';
    case ERROR_CODE.FX_RATE_STALE:
      return '환율 갱신 대기 중입니다. 잠시 후 다시 시도해주세요.';
    case ERROR_CODE.FX_RATE_UNAVAILABLE:
      return '환율 정보를 확인할 수 없습니다. 잠시 후 다시 시도해주세요.';
    case ERROR_CODE.QUOTE_REQUIRED:
      return '최신 견적을 먼저 확인해주세요.';
    case ERROR_CODE.QUOTE_NOT_FOUND:
      return '견적 정보를 찾을 수 없습니다.';
    case ERROR_CODE.QUOTE_NOT_ACTIVE:
      return '사용할 수 없는 견적입니다. 다시 견적을 받아주세요.';
    case ERROR_CODE.QUOTE_EXPIRED:
      return '견적 유효 시간이 지났습니다. 다시 견적을 받아주세요.';
    case ERROR_CODE.QUOTE_MISMATCH:
      return '견적과 요청 내용이 일치하지 않습니다. 다시 견적을 받아주세요.';
    case ERROR_CODE.ORDER_NOT_FOUND:
      // Unknown id and another account's id are the same answer by design;
      // the copy therefore states neither.
      return '주문을 찾을 수 없습니다. 목록을 새로고침한 뒤 다시 확인해주세요.';
    case ERROR_CODE.AD_REWARD_PROVIDER_UNAVAILABLE:
      // Temporary and retryable — deliberately worded unlike an integrity
      // failure, which asks the user to contact support.
      return '광고 제공자와 연결할 수 없습니다. 잠시 후 다시 시도해주세요.';
    case ERROR_CODE.AD_REWARD_DISABLED:
      return '광고 기능을 준비하고 있습니다.';
    case ERROR_CODE.AD_REWARD_GENERAL_ACCOUNT_ONLY:
      return '일반 투자 계정에서만 이용할 수 있습니다.';
    case ERROR_CODE.AD_REWARD_VERIFICATION_FAILED:
      return '광고 시청을 확인하지 못했습니다. 광고를 다시 시청해주세요.';
    case ERROR_CODE.AD_REWARD_EVENT_ALREADY_USED:
      return '이미 사용한 광고 보상입니다. 광고를 다시 시청해주세요.';
    case ERROR_CODE.AD_REWARD_IDEMPOTENCY_CONFLICT:
    case ERROR_CODE.AD_REWARD_INVALID_REQUEST:
      return '요청을 처리하지 못했습니다. 다시 시도해주세요.';
    case ERROR_CODE.AD_REWARD_DAILY_COUNT_LIMIT:
    case ERROR_CODE.AD_REWARD_DAILY_AMOUNT_LIMIT:
      return '오늘 받을 수 있는 가상자금을 모두 받았습니다.';
    case ERROR_CODE.AD_REWARD_COOLDOWN_ACTIVE:
      return '잠시 후 다시 가상자금을 받을 수 있습니다.';
    case ERROR_CODE.AD_REWARD_VERIFICATION_PENDING:
      return '광고 시청 확인을 기다리고 있습니다. 확인되면 자동으로 처리되며 같은 광고로 두 번 처리되지 않습니다.';
    case ERROR_CODE.AD_REWARD_SESSION_LIMIT:
      return '확인을 기다리는 광고가 많습니다. 잠시 후 다시 시도해주세요.';
    case ERROR_CODE.AD_REWARD_REDEMPTION_PENDING:
      return '이전에 시청한 광고의 처리가 아직 끝나지 않았습니다. 처리가 끝난 뒤 다시 시도해주세요.';
    case ERROR_CODE.AD_REWARD_REDEMPTION_CLOSED:
      return '이 광고로 요청한 처리는 완료되지 않았고 다시 진행되지 않습니다. 필요하면 처음부터 다시 시도해주세요.';
    case ERROR_CODE.AD_REWARD_CLOSED_FOR_SEASON:
      return '일반모드 시즌이 시작되어 광고 보상을 더 이상 받을 수 없습니다.';
    case ERROR_CODE.GENERAL_SEASON_INVALID_REQUEST:
      return '요청을 처리하지 못했습니다. 다시 시도해주세요.';
    case ERROR_CODE.GENERAL_SEASON_NOT_FOUND:
      return '시즌 정보를 찾을 수 없습니다. 새로고침한 뒤 다시 확인해주세요.';
    case ERROR_CODE.GENERAL_ACCOUNT_NOT_FOUND:
      return '일반 투자 계정이 필요합니다.';
    case ERROR_CODE.GENERAL_SEASON_ENTRY_REQUIRED:
      return '새 시즌 참여 방법을 먼저 선택해주세요. 홈의 시즌 안내에서 선택하면 바로 거래할 수 있습니다.';
    case ERROR_CODE.GENERAL_SEASON_ENTRY_UNAVAILABLE:
      return '지금은 시즌에 참여할 수 없습니다. 잠시 후 다시 시도해주세요.';
    case ERROR_CODE.GENERAL_SEASON_ALREADY_ENTERED:
      return '이미 참여 방법을 선택한 시즌입니다.';
    case ERROR_CODE.GENERAL_SEASON_RESET_UNAVAILABLE:
      return '지금은 계정을 초기화할 수 없습니다. 잠시 후 다시 시도해주세요.';
    case ERROR_CODE.GENERAL_SEASON_RESET_ALREADY_USED:
      return '이번 시즌의 무료 초기화를 이미 사용했습니다.';
    case ERROR_CODE.GENERAL_ACCOUNT_RESET_BLOCKED:
      return '보유 종목, 선물 포지션, 미체결·조건 주문을 모두 정리한 뒤 초기화할 수 있습니다.';
    case ERROR_CODE.GENERAL_ACCOUNT_RESET_UNAVAILABLE:
      return '지금은 계정을 초기화할 수 없습니다. 잠시 후 다시 시도해주세요.';
    case ERROR_CODE.FUTURES_CANDLES_UNAVAILABLE:
      return '선물 차트를 지금 불러올 수 없습니다. 잠시 후 다시 시도해주세요.';
    case ERROR_CODE.RATE_CHANGED_REQUOTE_REQUIRED:
      return '가격 또는 환율이 변경되었습니다. 다시 견적을 받아주세요.';
    case ERROR_CODE.IDEMPOTENCY_REQUIRED:
      return '요청을 처리하지 못했습니다. 다시 시도해주세요.';
    case ERROR_CODE.IDEMPOTENCY_CONFLICT:
    case ERROR_CODE.ORDER_IDEMPOTENCY_CONFLICT:
      return '이미 다른 내용으로 처리 중인 요청입니다. 새로고침 후 다시 시도해주세요.';
    case ERROR_CODE.ASSET_NOT_TRADABLE:
      return '현재 거래할 수 없는 자산입니다.';
    case ERROR_CODE.INVALID_PRICE:
      return '주문 가격을 다시 확인해주세요.';
    case ERROR_CODE.ORDER_REJECTED:
      return '주문이 거절되었습니다.';
    case ERROR_CODE.EXCHANGE_REJECTED:
      return '환전 요청이 거절되었습니다.';
    case ERROR_CODE.RANKING_SNAPSHOT_CHANGED:
      return '랭킹 정보가 갱신되었습니다. 다시 불러와주세요.';
    case ERROR_CODE.TRADING_ACCOUNT_NOT_FOUND:
      return '선택한 투자 계정을 찾을 수 없습니다. 계정 목록을 새로 불러옵니다.';
    case ERROR_CODE.TRADING_ACCOUNT_NOT_ACTIVE:
      return '현재 계정 상태에서는 이 작업을 할 수 없습니다.';
    // 준비 중인 기능: 데이터 손상이 아니므로 문의를 안내하지 않는다.
    case ERROR_CODE.GENERAL_ACCOUNT_FX_NOT_IMPLEMENTED:
      return '일반 투자 계정의 환전 기능은 아직 준비 중입니다.';
    // 구조적 무결성 오류: 빈 데이터로 위장하지 않고 재시도/문의를 안내한다.
    case ERROR_CODE.TRADING_ACCOUNT_INTEGRITY:
    case ERROR_CODE.TRADING_ACCOUNT_SCOPE_MISMATCH:
    case ERROR_CODE.TRADING_SCOPE_REPAIR_REQUIRED:
    case ERROR_CODE.TRADING_ACCOUNT_LINK_INTEGRITY:
    case ERROR_CODE.FINANCIAL_SCOPE_REPAIR_REQUIRED:
    case ERROR_CODE.FINANCIAL_TRADING_ACCOUNT_SCOPE_MISMATCH:
    case ERROR_CODE.GENERAL_ACCOUNT_INTEGRITY:
    case ERROR_CODE.GENERAL_PERFORMANCE_NOT_INITIALIZED:
    case ERROR_CODE.GENERAL_PERFORMANCE_INTEGRITY:
    case ERROR_CODE.GENERAL_PERFORMANCE_DISCONTINUITY:
    case ERROR_CODE.SEASON_RANKING_SCOPE_REPAIR_REQUIRED:
    case ERROR_CODE.SEASON_RANKING_SCOPE_MISMATCH:
    case ERROR_CODE.SEASON_RANKING_SOURCE_SCOPE_REPAIR_REQUIRED:
    case ERROR_CODE.SEASON_RANKING_SOURCE_SCOPE_MISMATCH:
    case ERROR_CODE.FINAL_RESULTS_INTEGRITY:
    case ERROR_CODE.AD_REWARD_CLAIM_INTEGRITY:
      return '계정 데이터에 문제가 발견되어 안전하게 조회를 중단했습니다. 잠시 후 다시 시도하고, 계속되면 고객센터에 문의해주세요.';
    // 커뮤니티 (2026-11-07).
    case ERROR_CODE.INVALID_COMMUNITY_CATEGORY:
    case ERROR_CODE.INVALID_COMMUNITY_SORT:
      return '목록을 불러오지 못했습니다. 다시 시도해주세요.';
    case ERROR_CODE.INVALID_COMMUNITY_POST:
      return '글 내용을 다시 확인해주세요. 본문은 1~500자로 입력할 수 있어요.';
    case ERROR_CODE.INVALID_COMMUNITY_COMMENT:
      return '댓글 내용을 다시 확인해주세요. 댓글은 1~300자로 입력할 수 있어요.';
    case ERROR_CODE.COMMUNITY_LINK_NOT_ALLOWED:
      return '링크나 오픈채팅·메신저 주소는 올릴 수 없어요.';
    case ERROR_CODE.INVALID_COMMUNITY_PHOTO:
      return '올릴 수 없는 사진이에요. 다른 사진을 선택해주세요.';
    case ERROR_CODE.COMMUNITY_TOO_MANY_PHOTOS:
      return '사진은 최대 4장까지 올릴 수 있어요.';
    case ERROR_CODE.COMMUNITY_PHOTO_TOO_LARGE:
      return '사진 용량이 너무 커요. 다른 사진을 선택해주세요.';
    case ERROR_CODE.INVALID_COMMUNITY_REPORT:
      return '신고 사유를 다시 선택해주세요.';
    case ERROR_CODE.INVALID_COMMUNITY_RULES_VERSION:
      return '이용규칙이 바뀌었어요. 다시 확인해주세요.';
    case ERROR_CODE.INVALID_COMMUNITY_MODERATION:
      return '처리 사유를 선택해주세요. 기타 사유는 메모가 필요해요.';
    case ERROR_CODE.COMMUNITY_RULES_NOT_ACCEPTED:
      return '커뮤니티 이용규칙에 동의한 뒤 이용할 수 있어요.';
    case ERROR_CODE.COMMUNITY_RESTRICTED:
      return '커뮤니티 이용이 제한되어 글·댓글·좋아요·신고를 할 수 없어요.';
    case ERROR_CODE.OPERATOR_FORBIDDEN:
      return '운영자만 할 수 있는 작업이에요.';
    case ERROR_CODE.COMMUNITY_SANCTION_TARGET_FORBIDDEN:
      return '운영자·관리자 계정이나 내 계정은 제한할 수 없어요.';
    case ERROR_CODE.COMMUNITY_POST_NOT_FOUND:
      return '삭제되었거나 볼 수 없는 글이에요.';
    case ERROR_CODE.COMMUNITY_COMMENT_NOT_FOUND:
      return '삭제되었거나 볼 수 없는 댓글이에요.';
    case ERROR_CODE.COMMUNITY_REPORT_NOT_FOUND:
      return '신고 내역을 찾을 수 없습니다.';
    case ERROR_CODE.ADMIN_FORBIDDEN:
      return '관리자만 이용할 수 있습니다.';
    case ERROR_CODE.COMMUNITY_SANCTION_NOT_FOUND:
      return '이용 제한 정보를 찾을 수 없어요.';
    case ERROR_CODE.TARGET_USER_NOT_FOUND:
      return '계정을 찾을 수 없어요.';
    case ERROR_CODE.COMMUNITY_SELF_REACTION:
      return '내 글이나 댓글에는 좋아요를 누를 수 없어요.';
    case ERROR_CODE.COMMUNITY_SELF_REPORT:
      return '내 글이나 댓글은 신고할 수 없어요.';
    case ERROR_CODE.COMMUNITY_IDEMPOTENCY_CONFLICT:
      return '이전 요청과 내용이 달라 등록하지 못했어요. 다시 등록해주세요.';
    case ERROR_CODE.COMMUNITY_DUPLICATE_CONTENT:
      return '같은 내용을 방금 올렸어요. 잠시 후 다시 시도해주세요.';
    case ERROR_CODE.COMMUNITY_SANCTION_ALREADY_ACTIVE:
      return '이미 커뮤니티 이용이 제한된 계정이에요.';
    case ERROR_CODE.COMMUNITY_RATE_LIMITED:
      return '짧은 시간에 너무 많이 올렸어요. 잠시 후 다시 시도해주세요.';
    case ERROR_CODE.COMMUNITY_PHOTO_STORAGE_UNAVAILABLE:
      return '지금은 사진을 올릴 수 없어요. 사진 없이 올리거나 잠시 후 다시 시도해주세요.';
    case ERROR_CODE.COMMUNITY_PHOTO_UPLOAD_FAILED:
      return '사진을 올리지 못했어요. 잠시 후 다시 등록해주세요.';
    // 친구 리그.
    case ERROR_CODE.INVALID_FRIEND_LEAGUE_NAME:
      return '리그 이름은 1~20자로 입력해주세요.';
    case ERROR_CODE.INVALID_FRIEND_LEAGUE_REQUEST:
      return '요청을 처리하지 못했어요. 다시 시도해주세요.';
    case ERROR_CODE.INVALID_FRIEND_LEAGUE_MESSAGE:
      return '보낼 수 없는 내용이에요. 글은 500자, 사진은 4장까지 보낼 수 있어요.';
    case ERROR_CODE.INVALID_FRIEND_LEAGUE_REPORT:
      return '신고하는 이유를 다시 선택해주세요.';
    case ERROR_CODE.FRIEND_LEAGUE_ACCOUNT_NOT_ALLOWED:
      return '일반모드 계좌나 초보모드 계좌를 골라주세요.';
    case ERROR_CODE.FRIEND_LEAGUE_ACCOUNT_EMPTY:
      return '총자산이 0원인 계좌로는 참가할 수 없어요. 다른 계좌를 골라주세요.';
    case ERROR_CODE.FRIEND_LEAGUE_ACCOUNT_NOT_VALUED:
      return '지금은 계좌의 자산을 계산할 수 없어요. 잠시 후 다시 시도해주세요.';
    case ERROR_CODE.FRIEND_LEAGUE_ACCOUNT_FIXED:
      return '이번 리그가 끝날 때까지 계좌를 바꿀 수 없어요.';
    case ERROR_CODE.FRIEND_LEAGUE_OWNER_ONLY:
      return '방장만 할 수 있어요.';
    case ERROR_CODE.FRIEND_LEAGUE_REMOVED:
      return '방장이 다시 허용해야 참가할 수 있는 리그예요.';
    case ERROR_CODE.FRIEND_LEAGUE_NOT_FOUND:
      return '참가 중인 리그가 아니에요.';
    case ERROR_CODE.FRIEND_LEAGUE_MEMBER_NOT_FOUND:
      return '이미 리그에 없는 멤버예요.';
    case ERROR_CODE.FRIEND_LEAGUE_ROUND_NOT_FOUND:
      return '리그 결과를 찾을 수 없어요.';
    case ERROR_CODE.FRIEND_LEAGUE_MESSAGE_NOT_FOUND:
      return '이미 삭제된 메시지예요.';
    case ERROR_CODE.FRIEND_LEAGUE_REPORT_NOT_FOUND:
      return '신고 내역을 찾을 수 없습니다.';
    case ERROR_CODE.FRIEND_LEAGUE_CODE_NOT_FOUND:
      return '없는 코드예요. 친구에게 받은 코드를 다시 확인해주세요.';
    case ERROR_CODE.FRIEND_LEAGUE_FULL:
      return '정원이 다 찬 리그예요.';
    case ERROR_CODE.FRIEND_LEAGUE_LIMIT_REACHED:
      return '리그는 한 번에 3개까지 참가할 수 있어요.';
    case ERROR_CODE.FRIEND_LEAGUE_ALREADY_MEMBER:
      return '이미 참가 중인 리그예요.';
    case ERROR_CODE.FRIEND_LEAGUE_ROUND_CHANGING:
      return '새 리그를 준비하고 있어요. 잠시 후 다시 시도해주세요.';
    case ERROR_CODE.FRIEND_LEAGUE_NOT_PAUSED:
      return '이미 진행 중인 리그예요.';
    case ERROR_CODE.FRIEND_LEAGUE_IDEMPOTENCY_CONFLICT:
      return '이전 요청과 내용이 달라 처리하지 못했어요. 다시 시도해주세요.';
    case ERROR_CODE.FRIEND_LEAGUE_NOT_FRIEND:
      return '지금은 초대할 수 없는 친구예요.';
    case ERROR_CODE.FRIEND_LEAGUE_TRADE_NOT_SHAREABLE:
      return '이 채팅방에는 공유할 수 없는 거래예요.';
    case ERROR_CODE.FRIEND_LEAGUE_TRADE_ALREADY_SHARED:
      return '이 채팅방에 이미 공유한 매매예요.';
    case ERROR_CODE.FRIEND_LEAGUE_SELF_REPORT:
      return '나와 내 메시지는 신고할 수 없어요.';
    case ERROR_CODE.FRIEND_LEAGUE_INVITE_EXPIRED:
      return '끝난 초대예요. 친구에게 새 초대를 받아주세요.';
    case ERROR_CODE.FRIEND_LEAGUE_TOO_MANY_CODES:
      return '코드를 여러 번 잘못 입력했어요. 10분 뒤에 다시 시도해주세요.';
    // 차단.
    case ERROR_CODE.INVALID_USER_BLOCK:
      return '차단하지 못했어요. 다시 시도해주세요.';
    case ERROR_CODE.USER_BLOCK_NOT_FOUND:
      return '이미 차단을 푼 사용자예요.';
    case ERROR_CODE.USER_BLOCK_TARGET_NOT_FOUND:
      return '지금은 차단할 수 없는 사용자예요.';
    case ERROR_CODE.USER_BLOCK_SELF:
      return '나는 차단할 수 없어요.';
    case ERROR_CODE.FRIEND_REQUEST_TO_BLOCKED_USER:
      return '내가 차단한 사용자예요. MY › 설정 › 차단한 사용자에서 차단을 풀고 다시 요청해주세요.';
    // Also when they blocked me: never said.
    case ERROR_CODE.FRIEND_REQUEST_UNAVAILABLE:
      return '지금은 친구 요청을 보낼 수 없어요.';
    default:
      return options?.fallbackToGeneric === false
        ? null
        : '잠시 후 다시 시도해주세요.';
  }
}

export function getApiErrorDisplayMessage(error: unknown) {
  const info = getApiErrorInfo(error);
  const codeMessage = getErrorMessageFromCode(info.serverCode, {
    fallbackToGeneric: false,
  });

  if (codeMessage) return codeMessage;

  const statusMessage = getErrorMessageFromStatus(info.status);
  if (statusMessage) return statusMessage;

  if (isTimeoutError(info)) {
    return '응답이 늦어지고 있습니다. 잠시 후 다시 시도해주세요.';
  }

  if (isNetworkErrorWithoutResponse(info)) {
    return '연결하지 못했습니다. 네트워크 연결을 확인하고 다시 시도해주세요.';
  }

  return '요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요.';
}

export function isRequoteRequiredError(code?: string | null) {
  return (
    code === ERROR_CODE.RATE_CHANGED_REQUOTE_REQUIRED ||
    code === ERROR_CODE.QUOTE_EXPIRED ||
    code === ERROR_CODE.QUOTE_NOT_ACTIVE ||
    code === ERROR_CODE.QUOTE_MISMATCH
  );
}

export function isQuoteExpiredError(code?: string | null) {
  return code === ERROR_CODE.QUOTE_EXPIRED;
}

export function isIdempotencyConflictError(code?: string | null) {
  return (
    code === ERROR_CODE.IDEMPOTENCY_CONFLICT ||
    code === ERROR_CODE.ORDER_IDEMPOTENCY_CONFLICT
  );
}

export function isAuthUserInactiveError(code?: string | null) {
  return code === ERROR_CODE.USER_NOT_ACTIVE;
}

export function mapOrderErrorCodeToBlockedReason(
  code?: string | null,
): BlockedReason | null {
  switch (code as ErrorCode | undefined) {
    case ERROR_CODE.MARKET_CLOSED:
      return 'blocked_market_closed';
    case ERROR_CODE.PRICE_STALE:
      return 'blocked_price_stale';
    case ERROR_CODE.INSUFFICIENT_BALANCE:
      return 'blocked_insufficient_balance';
    case ERROR_CODE.INSUFFICIENT_QUANTITY:
      return 'blocked_insufficient_quantity';
    case ERROR_CODE.SEASON_NOT_JOINED:
      return 'blocked_season_not_joined';
    case ERROR_CODE.SEASON_NOT_ACTIVE:
      return 'blocked_season_not_active';
    default:
      return null;
  }
}

export function mapFxErrorCodeToBlockedReason(
  code?: string | null,
): BlockedReason | null {
  switch (code as ErrorCode | undefined) {
    case ERROR_CODE.INSUFFICIENT_BALANCE:
      return 'blocked_fx_insufficient_balance';
    case ERROR_CODE.FX_RATE_STALE:
    case ERROR_CODE.FX_RATE_UNAVAILABLE:
      return 'blocked_fx_rate_stale';
    case ERROR_CODE.SEASON_NOT_JOINED:
      return 'blocked_season_not_joined';
    case ERROR_CODE.SEASON_NOT_ACTIVE:
      return 'blocked_fx_season_inactive';
    default:
      return null;
  }
}

/** Facts from the failed request only. Endpoints are call-site templates, never URLs from errors. */
export function requestFailureFacts(error: unknown, context: {
  endpoint: string;
  operation: string;
  contractFailure?: boolean;
  contractInvestigation?:
    | 'frontend/src/features/order/validateOrderQuote.ts'
    | 'frontend/src/features/order/mapper.ts'
    | 'frontend/src/features/wallet/walletTransfer.ts';
  outcome?: 'unknown' | 'not_submitted';
}): import('../ws/runtimeDiagnostics').RuntimeFacts {
  const info = getApiErrorInfo(error);
  const headers = (error as { response?: { headers?: Record<string, unknown> } } | null)?.response?.headers;
  const requestId = headers?.['x-request-id'];
  const timeout = !info.hasResponse && TIMEOUT_ERROR_CODES.has(info.clientCode ?? '');
  const network = !info.hasResponse && NETWORK_ERROR_CODES.has(info.clientCode ?? '');
  return {
    endpoint: context.endpoint,
    operation: context.operation,
    hasResponse: info.hasResponse || !!context.contractFailure,
    httpStatus: info.status !== null && Number.isInteger(info.status) && info.status >= 100 && info.status <= 599 ? info.status : 'not_observed',
    serverCode: isKnownErrorCode(info.serverCode) ? info.serverCode : info.serverCode ? 'unrecognized' : 'not_observed',
    clientCode: timeout || network || ['ERR_BAD_REQUEST', 'ERR_BAD_RESPONSE', 'ERR_CANCELED'].includes(info.clientCode ?? '') ? info.clientCode : 'not_observed',
    timeout, network,
    responseContract: context.contractFailure ? 'rejected' : 'not_observed',
    clientFailureStage: context.contractFailure ? 'response_validation' : info.hasResponse ? 'http_response' : 'request_transport',
    outcome: context.outcome ?? 'not_observed',
    requestId: typeof requestId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(requestId) ? requestId : 'not_observed',
    clientInvestigation: context.contractFailure
      ? context.contractInvestigation ?? 'frontend/src/features/tradingAccount/api.ts'
      : 'frontend/src/services/api/client.ts',
  };
}
