import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { tiingoFxEnabled } from './usd-krw-provider.config';

export const USD_KRW_MODE_PAIR = 'USD/KRW';
const MODE_HISTORY_LOCK_KEY = 'fx_provider_mode_history:USD/KRW';

type ModeHistoryReader = {
  fxProviderModeHistory?: {
    findFirst: (args: {
      where: {
        pair: string;
        effectiveAt: { lte: Date };
        recordedAt: { lte: Date };
      };
      orderBy: Array<{ effectiveAt?: 'desc'; recordedAt?: 'desc' }>;
      select: { tiingoEnabled: true };
    }) => Promise<{ tiingoEnabled: boolean } | null>;
  };
};

/**
 * Returns the recorded `TIINGO_FX_ENABLED` state in effect at `at` (using only
 * records already written at or before `at`), or `null` when no mode history
 * row exists yet (pre-history data or minimal test mocks).
 */
export async function findUsdKrwTiingoModeAt(
  client: PrismaService | Prisma.TransactionClient | ModeHistoryReader,
  at: Date,
): Promise<boolean | null> {
  const delegate = (client as ModeHistoryReader).fxProviderModeHistory;
  if (!delegate || typeof delegate.findFirst !== 'function') return null;
  const row = await delegate.findFirst({
    where: {
      pair: USD_KRW_MODE_PAIR,
      effectiveAt: { lte: at },
      recordedAt: { lte: at },
    },
    orderBy: [{ effectiveAt: 'desc' }, { recordedAt: 'desc' }],
    select: { tiingoEnabled: true },
  });
  return row ? row.tiingoEnabled : null;
}

/**
 * Appends a transition row only when the current `TIINGO_FX_ENABLED` flag
 * differs from the latest recorded state (or when Tiingo is enabled for the
 * first time). Pre-Tiingo deployments with `TIINGO_FX_ENABLED=false` write
 * nothing, keeping the table empty until Tiingo FX is first activated.
 */
export async function recordUsdKrwProviderMode(
  prisma: PrismaService,
  enabled: boolean,
  at = new Date(),
  note?: string,
): Promise<boolean> {
  if (
    typeof prisma.$transaction !== 'function' ||
    !prisma.fxProviderModeHistory
  ) {
    return false;
  }
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${MODE_HISTORY_LOCK_KEY}))`;
    const latest = await tx.fxProviderModeHistory.findFirst({
      where: { pair: USD_KRW_MODE_PAIR },
      orderBy: [{ effectiveAt: 'desc' }, { recordedAt: 'desc' }],
      select: { tiingoEnabled: true },
    });
    if (!latest && !enabled) return false;
    if (latest && latest.tiingoEnabled === enabled) return false;
    await tx.fxProviderModeHistory.create({
      data: {
        pair: USD_KRW_MODE_PAIR,
        tiingoEnabled: enabled,
        effectiveAt: at,
        recordedAt: at,
        note:
          note ??
          (enabled ? 'TIINGO_FX_ENABLED=true' : 'TIINGO_FX_ENABLED=false'),
      },
      select: { id: true },
    });
    return true;
  });
}

@Injectable()
export class UsdKrwModeHistoryService implements OnModuleInit {
  private readonly logger = new Logger(UsdKrwModeHistoryService.name);

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    if (
      typeof this.prisma?.$transaction !== 'function' ||
      !this.prisma?.fxProviderModeHistory
    ) {
      return;
    }
    void this.recordCurrentMode().catch(() => {
      this.logger.warn(
        'Failed to record USD/KRW provider mode transition on startup.',
      );
    });
  }

  recordCurrentMode(at = new Date()): Promise<boolean> {
    return recordUsdKrwProviderMode(this.prisma, tiingoFxEnabled(), at);
  }
}
