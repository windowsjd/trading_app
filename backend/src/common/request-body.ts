import type { AuthenticatedRequest } from '../auth/auth.types';
import { createApiError } from './api-error';

/** The signed-in member of a request behind the global access-token guard. */
export function userIdOf(request: AuthenticatedRequest): string {
  const userId = request.user?.userId;
  if (!userId) throw createApiError('UNAUTHORIZED', 'Unauthorized', 401);
  return userId;
}

/** A JSON object body; anything else fails the field checks that follow. */
export function bodyOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export const ok = <T>(data: T) => ({ success: true as const, data });
