import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { Prisma, TradingAccountMode } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { publicTradingAccountWhere } from '../seasons/season-availability.policy';

/**
 * Ownership-checked TradingAccount lookup shared by the trading-accounts API
 * today and by future accountId-based wallet/order/position/portfolio APIs.
 *
 * Policy:
 *  - Ownership is part of the query WHERE, so "does not exist" and "owned by
 *    another user" are indistinguishable to the caller: both are the same
 *    404 TRADING_ACCOUNT_NOT_FOUND (no account-existence oracle).
 *  - Status never gates reads: an owner can read active, suspended, and
 *    closed accounts alike. Asset-mutation gating stays with the existing
 *    season order/fx policies and is NOT decided here.
 *  - The server keeps no "currently selected account" state anywhere; every
 *    request must name its accountId and is re-checked here.
 */

const OWNED_ACCOUNT_SELECT = {
  id: true,
  userId: true,
  mode: true,
  status: true,
  initialCapitalKrw: true,
  openedAt: true,
  closedAt: true,
  createdAt: true,
  updatedAt: true,
  seasonParticipant: {
    select: {
      id: true,
      userId: true,
      participantStatus: true,
      joinedAt: true,
      finalResultViewedAt: true,
      season: {
        select: {
          id: true,
          name: true,
          launchKind: true,
          suspendedAt: true,
          tradingCutoffAt: true,
          status: true,
          startAt: true,
          endAt: true,
          tradeFeeRate: true,
          fxFeeRate: true,
          // The season's Futures effective-leverage cap follows this rule.
          finalRankingMinInvestmentRatio: true,
        },
      },
    },
  },
} satisfies Prisma.TradingAccountSelect;

export type OwnedTradingAccount = Prisma.TradingAccountGetPayload<{
  select: typeof OWNED_ACCOUNT_SELECT;
}>;

@Injectable()
export class TradingAccountAccessService {
  private readonly logger = new Logger(TradingAccountAccessService.name);

  constructor(private readonly prisma: PrismaService) {}

  async listOwnedAccounts(userId: string): Promise<OwnedTradingAccount[]> {
    const accounts = await this.prisma.tradingAccount.findMany({
      where: {
        userId,
        ...publicTradingAccountWhere(),
      },
      orderBy: [{ openedAt: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
      select: OWNED_ACCOUNT_SELECT,
    });

    for (const account of accounts) {
      this.validateAccountShape(account);
    }

    return accounts;
  }

  /**
   * `client` lets a caller re-resolve the account INSIDE its own transaction
   * (작업 6·7 보완 1). A general portfolio read checks ownership once to answer
   * 401/404 fast, then re-reads the account under RepeatableRead so the row it
   * values is the same one its wallets, ledger, and snapshots come from — a
   * stale copy could otherwise be valued after the account was closed or
   * re-scoped.
   */
  async getOwnedAccountOrThrow(
    userId: string,
    accountId: string,
    client: PrismaService | Prisma.TransactionClient = this.prisma,
  ): Promise<OwnedTradingAccount> {
    const account = await client.tradingAccount.findFirst({
      where: {
        id: accountId,
        userId,
        ...publicTradingAccountWhere(),
      },
      select: OWNED_ACCOUNT_SELECT,
    });

    if (!account) {
      throw new HttpException(
        this.errorBody(
          'TRADING_ACCOUNT_NOT_FOUND',
          'Trading account not found',
        ),
        HttpStatus.NOT_FOUND,
      );
    }

    this.validateAccountShape(account);

    return account;
  }

  /**
   * season accounts must have exactly their owner's participant attached;
   * general and beginner accounts must have none. A violation is server-side data
   * corruption: log it and fail closed with a structured 500 instead of
   * hiding it behind a 404.
   */
  private validateAccountShape(account: OwnedTradingAccount) {
    if (account.mode === TradingAccountMode.season) {
      if (!account.seasonParticipant) {
        this.throwIntegrity(account.id, 'season account has no participant');
      }

      if (account.seasonParticipant.userId !== account.userId) {
        this.throwIntegrity(
          account.id,
          'season account participant belongs to a different user',
        );
      }

      return;
    }

    if (account.seasonParticipant) {
      this.throwIntegrity(
        account.id,
        'non-season account has a season participant attached',
      );
    }
  }

  private throwIntegrity(accountId: string, reason: string): never {
    this.logger.error(
      `Trading account integrity violation (account=${accountId}): ${reason}`,
    );

    throw new HttpException(
      this.errorBody(
        'TRADING_ACCOUNT_INTEGRITY',
        'Trading account data is inconsistent.',
      ),
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  }

  private errorBody(code: string, message: string) {
    return {
      success: false,
      error: {
        code,
        message,
      },
    };
  }
}
