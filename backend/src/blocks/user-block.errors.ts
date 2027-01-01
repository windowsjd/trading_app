import type { HttpException } from '@nestjs/common';
import { createApiError } from '../common/api-error';

/** Every error of blocking (each message is in
 * common/public-error-message.ts; docs/friend-league-contract.md §11). */
const ERRORS = {
  INVALID_USER_BLOCK: [400, 'Choose one member, post or comment to block.'],
  USER_BLOCK_NOT_FOUND: [404, 'Block not found.'],
  USER_BLOCK_TARGET_NOT_FOUND: [404, 'This member is no longer here.'],
  USER_BLOCK_SELF: [409, 'You cannot block yourself.'],
} as const satisfies Record<string, readonly [number, string]>;

export type UserBlockErrorCode = keyof typeof ERRORS;

export const USER_BLOCK_ERROR_MESSAGES: readonly string[] = Object.values(
  ERRORS,
).map(([, message]) => message);

export function userBlockError(code: UserBlockErrorCode): HttpException {
  const [status, message] = ERRORS[code];
  return createApiError(code, message, status);
}
