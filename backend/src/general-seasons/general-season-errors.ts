import { HttpStatus } from '@nestjs/common';
import { createApiError } from '../common/api-error';

/** Why a season reset is refused; the client reads `details.reason`. */
export type SeasonResetRefusal =
  | 'SEASON_NOT_ACTIVE'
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
  seasonNotFound: () =>
    createApiError(
      'GENERAL_SEASON_NOT_FOUND',
      'General season not found.',
      HttpStatus.NOT_FOUND,
    ),
  generalAccountRequired: () =>
    createApiError(
      'GENERAL_ACCOUNT_NOT_FOUND',
      'A general-mode account is required.',
      HttpStatus.NOT_FOUND,
    ),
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
