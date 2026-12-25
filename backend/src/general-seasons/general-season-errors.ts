import { HttpStatus } from '@nestjs/common';
import { createApiError } from '../common/api-error';

/** Why an entry is refused; the client reads `details.reason`. Nothing about
 * the account changed, and the same request may be sent again. */
export type SeasonEntryRefusal =
  | 'SEASON_NOT_ACTIVE'
  /** 초기화 only: an ended season's closing total is not secured yet. */
  | 'PREVIOUS_SEASON_PENDING'
  /** 이어가기 only: a price, rate or Mark is missing now. */
  | 'VALUATION_UNAVAILABLE'
  | 'TRADING_ACCOUNT_NOT_ACTIVE'
  | 'GENERAL_ACCOUNT_ONLY';

/** Why a season reset is refused; the client reads `details.reason`. */
export type SeasonResetRefusal =
  | 'SEASON_NOT_ACTIVE'
  | 'ENTRY_REQUIRED'
  | 'TRANSITION_PENDING'
  | 'RESET_ALREADY_USED'
  | 'TRADING_ACCOUNT_NOT_ACTIVE'
  | 'GENERAL_ACCOUNT_ONLY';

export const generalSeasonErrors = {
  unauthorized: () =>
    createApiError('UNAUTHORIZED', 'Unauthorized', HttpStatus.UNAUTHORIZED),
  invalidRequest: (message: string) =>
    createApiError(
      'GENERAL_SEASON_INVALID_REQUEST',
      message,
      HttpStatus.BAD_REQUEST,
    ),
  /** A new trade, transfer or exchange before the member entered the season. */
  entryRequired: (seasonId: string) =>
    createApiError(
      'GENERAL_SEASON_ENTRY_REQUIRED',
      'Choose how to start this season before trading.',
      HttpStatus.CONFLICT,
      { seasonId },
    ),
  entryUnavailable: (reason: SeasonEntryRefusal) =>
    createApiError(
      'GENERAL_SEASON_ENTRY_UNAVAILABLE',
      'The season entry is not available now.',
      HttpStatus.CONFLICT,
      { reason },
    ),
  alreadyEntered: () =>
    createApiError(
      'GENERAL_SEASON_ALREADY_ENTERED',
      'This account already entered the season.',
      HttpStatus.CONFLICT,
    ),
  /** The retired choice before a season's start: old apps only. */
  choiceClosed: () =>
    createApiError(
      'GENERAL_SEASON_CHOICE_CLOSED',
      'The season transition choice is not open.',
      HttpStatus.CONFLICT,
    ),
  resetUnavailable: (reason: SeasonResetRefusal) =>
    createApiError(
      'GENERAL_SEASON_RESET_UNAVAILABLE',
      'The season reset is not available now.',
      HttpStatus.CONFLICT,
      { reason },
    ),
  resetAlreadyUsed: () =>
    createApiError(
      'GENERAL_SEASON_RESET_ALREADY_USED',
      'The free reset of this season was already used.',
      HttpStatus.CONFLICT,
      { reason: 'RESET_ALREADY_USED' },
    ),
  resetKeyConflict: () =>
    createApiError(
      'IDEMPOTENCY_CONFLICT',
      'Same idempotencyKey was used with a different season reset request.',
      HttpStatus.CONFLICT,
    ),
};

const MAX_TEXT_LENGTH = 255;

/** A required string of a season command (`seasonId`, `idempotencyKey`). */
export function requiredText(value: unknown, message: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (
    !text ||
    text.length > MAX_TEXT_LENGTH ||
    // Control characters would make the value unloggable.
    // eslint-disable-next-line no-control-regex
    /[\u0000-\u001f\u007f]/u.test(text)
  )
    throw generalSeasonErrors.invalidRequest(message);
  return text;
}
