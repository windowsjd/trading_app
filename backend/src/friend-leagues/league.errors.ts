import type { HttpException } from '@nestjs/common';
import { createApiError } from '../common/api-error';

/**
 * Every friend-league error: fixed code, status and reviewed message (each
 * message is in common/public-error-message.ts). The app picks its copy by
 * code (docs/friend-league-contract.md §13).
 *
 * Someone who is not a member always gets FRIEND_LEAGUE_NOT_FOUND, whether the
 * league exists or not.
 */
const ERRORS = {
  UNAUTHORIZED: [401, 'Unauthorized'],
  INVALID_FRIEND_LEAGUE_NAME: [400, 'League name must be 1 to 20 characters.'],
  INVALID_FRIEND_LEAGUE_REQUEST: [400, 'Check the friend league request.'],
  INVALID_FRIEND_LEAGUE_MESSAGE: [
    400,
    'Check the message text, photos and request id.',
  ],
  INVALID_FRIEND_LEAGUE_REPORT: [400, 'Check the league report and reason.'],
  FRIEND_LEAGUE_ACCOUNT_NOT_ALLOWED: [
    409,
    'Choose your own general or beginner account.',
  ],
  FRIEND_LEAGUE_ACCOUNT_EMPTY: [
    409,
    'This account has no assets to compete with.',
  ],
  FRIEND_LEAGUE_ACCOUNT_NOT_VALUED: [
    503,
    'This account cannot be valued right now. Try again.',
  ],
  FRIEND_LEAGUE_ACCOUNT_FIXED: [
    409,
    'The league account cannot be changed during this round.',
  ],
  FRIEND_LEAGUE_OWNER_ONLY: [403, 'Only the league owner can do this.'],
  FRIEND_LEAGUE_REMOVED: [
    403,
    'The league owner has to allow you before you can join again.',
  ],
  FRIEND_LEAGUE_NOT_FOUND: [404, 'Friend league not found.'],
  FRIEND_LEAGUE_MEMBER_NOT_FOUND: [404, 'League member not found.'],
  FRIEND_LEAGUE_ROUND_NOT_FOUND: [404, 'League round not found.'],
  FRIEND_LEAGUE_MESSAGE_NOT_FOUND: [404, 'League message not found.'],
  FRIEND_LEAGUE_REPORT_NOT_FOUND: [404, 'League report not found.'],
  FRIEND_LEAGUE_CODE_NOT_FOUND: [404, 'No league has this invite code.'],
  FRIEND_LEAGUE_FULL: [409, 'This league is full.'],
  FRIEND_LEAGUE_LIMIT_REACHED: [409, 'You can take part in up to 3 leagues.'],
  FRIEND_LEAGUE_ALREADY_MEMBER: [409, 'You are already in this league.'],
  FRIEND_LEAGUE_ROUND_CHANGING: [
    409,
    'The league round is changing. Try again shortly.',
  ],
  FRIEND_LEAGUE_NOT_PAUSED: [409, 'This league is already running.'],
  FRIEND_LEAGUE_IDEMPOTENCY_CONFLICT: [
    409,
    'This request id was already used for different content.',
  ],
  APP_LINK_NOT_SET: [404, 'App links are not set up on this server.'],
  FRIEND_LEAGUE_NOT_FRIEND: [409, 'You can invite only your friends.'],
  FRIEND_LEAGUE_TRADE_NOT_SHAREABLE: [
    409,
    'This trade cannot be shared in this chat.',
  ],
  FRIEND_LEAGUE_TRADE_ALREADY_SHARED: [
    409,
    'This trade is already in this chat.',
  ],
  FRIEND_LEAGUE_SELF_REPORT: [
    409,
    'You cannot report yourself or your own message.',
  ],
  FRIEND_LEAGUE_INVITE_EXPIRED: [410, 'This league invite has ended.'],
  FRIEND_LEAGUE_TOO_MANY_CODES: [
    429,
    'Too many wrong invite codes. Try again in 10 minutes.',
  ],
} as const satisfies Record<string, readonly [number, string]>;

export type LeagueErrorCode = keyof typeof ERRORS;

export const LEAGUE_ERROR_MESSAGES: readonly string[] = Object.values(
  ERRORS,
).map(([, message]) => message);

export function leagueError(
  code: LeagueErrorCode,
  details?: Record<string, unknown>,
): HttpException {
  const [status, message] = ERRORS[code];
  return createApiError(code, message, status, details);
}
