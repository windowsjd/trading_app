import { getSessionGeneration } from '../../services/api/sessionOwnership.ts';
import type { FxQuoteDto } from './api';
import type { WalletFxTransferQuoteDto } from '../tradingAccount/api';
import type { UsdWalletScope } from './walletFunding';

/**
 * In-memory per-account retention for FX execute requests whose outcome is
 * uncertain (network drop, timeout, 5xx, malformed response, or server-side
 * pending idempotency).
 *
 * Scoped by both `sessionGeneration` and `accountId` so:
 * - Closing and reopening the FX sheet on the same account restores the exact
 *   pinned quote and idempotency key instead of letting the user submit a new
 *   duplicate exchange.
 * - Switching accounts A → B never leaks A's unresolved command into B, while
 *   returning B → A still protects A until the server confirms success or
 *   definitive non-execution.
 * - Ending or replacing the auth session invalidates all retained entries.
 */
export type UncertainFxCommand = {
  readonly sessionGeneration: number;
  readonly accountId: string;
  readonly idempotencyKey: string;
  readonly quote: FxQuoteDto | WalletFxTransferQuoteDto;
  readonly usdScope: UsdWalletScope;
  readonly fromCurrency: 'KRW' | 'USD';
  readonly toCurrency: 'KRW' | 'USD';
  readonly sourceAmount: string;
  readonly sourceWalletId?: string;
  readonly destinationWalletId?: string;
  readonly isGeneral: boolean;
  readonly seasonUi: boolean;
  readonly lastError?: unknown;
};

const commandsByAccount = new Map<string, UncertainFxCommand>();

export function getUncertainFxCommand(accountId: string): UncertainFxCommand | null {
  if (!accountId) return null;
  const entry = commandsByAccount.get(accountId);
  if (!entry) return null;
  if (entry.sessionGeneration !== getSessionGeneration()) {
    commandsByAccount.delete(accountId);
    return null;
  }
  return entry;
}

export function setUncertainFxCommand(
  input: Omit<UncertainFxCommand, 'sessionGeneration'>,
): UncertainFxCommand {
  const entry: UncertainFxCommand = {
    ...input,
    sessionGeneration: getSessionGeneration(),
  };
  commandsByAccount.set(entry.accountId, entry);
  return entry;
}

export function clearUncertainFxCommand(
  accountId: string,
  idempotencyKey?: string,
): void {
  if (!accountId) return;
  const existing = commandsByAccount.get(accountId);
  if (!existing) return;
  if (!idempotencyKey || existing.idempotencyKey === idempotencyKey) {
    commandsByAccount.delete(accountId);
  }
}

export function clearAllUncertainFxCommands(): void {
  commandsByAccount.clear();
}
