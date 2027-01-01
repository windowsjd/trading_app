import { Injectable, Optional } from '@nestjs/common';
import { createApiError } from '../common/api-error';
import { PrismaService } from '../prisma/prisma.service';
import { BinanceSymbolMetadataService } from '../providers/binance/binance-symbol-metadata.service';
import { TradingAccountAccessService } from '../trading-accounts/trading-account-access.service';
import type { Prisma } from '../generated/prisma/client';
import {
  type CompletedTradeOptions,
  readOwnCompletedTrades,
} from './own-completed-trades';
import {
  parseTradeKey,
  readTradeResult,
  type TradeKey,
  type TradeResult,
} from './trade-result';

/**
 * 수익 공유: the owner's completed trades on one of their accounts, and the
 * result of one trade (docs/completed-trades-share-contract.md). Read only, status-blind like
 * every owner record read: an ended or settled season account still lists
 * its own trades. Nothing is written, cached or rendered on the server.
 */
@Injectable()
export class CompletedTradesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: TradingAccountAccessService,
    @Optional() private readonly symbols?: BinanceSymbolMetadataService,
  ) {}

  async list(userId: string | undefined, accountId: string) {
    const account = await this.owned(userId, accountId);
    const result = await this.snapshot(account.id, (tx, options) =>
      readOwnCompletedTrades(tx, account.id, options),
    );
    return {
      success: true as const,
      data: { tradingAccountId: account.id, ...result },
    };
  }

  /** One trade's result; `trade` is null when nothing under this key on this
   * account has a provable one. */
  async result(userId: string | undefined, accountId: string, key: string) {
    const account = await this.owned(userId, accountId);
    const parsed = parseTradeKey(key);
    if (!parsed)
      throw createApiError(
        'INVALID_COMPLETED_TRADE_KEY',
        'Check which trade to read.',
        400,
      );
    return {
      success: true as const,
      data: {
        tradingAccountId: account.id,
        trade: await this.read(account.id, parsed),
      },
    };
  }

  /** The same result for a caller that already knows whose account it is. */
  read(accountId: string, key: TradeKey): Promise<TradeResult | null> {
    return this.snapshot(accountId, (tx, options) =>
      readTradeResult(tx, accountId, key, options),
    );
  }

  private async owned(userId: string | undefined, accountId: string) {
    if (!userId) throw createApiError('UNAUTHORIZED', 'Unauthorized', 401);
    return this.access.getOwnedAccountOrThrow(userId, accountId);
  }

  private snapshot<T>(
    accountId: string,
    read: (
      tx: Prisma.TransactionClient,
      options: CompletedTradeOptions,
    ) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(
      async (tx) => {
        // A general reset re-bases Spot realized PnL to 0: the trades before
        // it are the ended epoch's and no longer part of any position.
        const reset = await tx.generalAccountReset.findFirst({
          where: { tradingAccountId: accountId },
          orderBy: { sequence: 'desc' },
          select: { resetAt: true },
        });
        return read(tx, {
          spotSince: reset?.resetAt ?? null,
          spotDisplayDecimals: (asset) =>
            this.symbols?.getDisplayPriceDecimals(asset) ?? null,
        });
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
}
