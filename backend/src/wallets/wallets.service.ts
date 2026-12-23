import {
  publicSeasonWhere,
  seasonDisplayFields,
} from '../seasons/season-availability.policy';
import { isStandaloneAccountMode } from '../trading-accounts/account-mode-policy';
import {
  canonicalCashWalletSetIssue,
  type CashWalletIdentity,
} from './canonical-cash-wallets';
import {
  HttpException,
  HttpStatus,
  Injectable,
  Optional,
} from '@nestjs/common';
import {
  CurrencyCode,
  ParticipantStatus,
  Prisma,
  SeasonStatus,
  TradingAccountMode,
  type WalletScope,
  WalletTransactionType,
} from '../generated/prisma/client';
import { buildPagination, type Pagination } from '../common/pagination';
import { PrismaService } from '../prisma/prisma.service';
import { TradingAccountAccessService } from '../trading-accounts/trading-account-access.service';
import { assertGeneralAccountFinancialIntegrity } from '../trading-accounts/general-account-integrity';
import { assertAccountFinancialScopeIntegrity } from '../trading-accounts/trading-account-financial-integrity';

export type WalletTransactionsQuery = {
  currency?: string;
  direction?: string;
  txType?: string;
  limit?: string;
  offset?: string;
};

export type TradingAccountWalletTransactionsQuery = WalletTransactionsQuery & {
  walletScope?: string;
  walletId?: string;
  fromDate?: string;
  toDate?: string;
  includeInitialGrant?: string;
};

type WalletsState = 'available' | 'not_joined' | 'unavailable';

type WalletsSeason = {
  id: string;
  name: string;
  launchKind?: string | null;
  displayBadge?: 'beta';
  status: SeasonStatus;
  startAt: Date;
  endAt: Date;
};

type WalletsParticipant = {
  id: string;
  tradingAccountId: string;
  participantStatus: ParticipantStatus;
  joinedAt: Date;
};

type WalletsResponse = {
  success: true;
  data: {
    state: WalletsState;
    season: ReturnType<WalletsService['formatSeason']> | null;
    participant: ReturnType<WalletsService['formatParticipant']> | null;
    wallets: Array<{
      currencyCode: CurrencyCode;
      /** Total owned cash (valuation input; unchanged by reservations). */
      balanceAmount: string;
      /** Cash locked by submitted limit-buy orders. */
      reservedAmount: string;
      /** balanceAmount - reservedAmount: spendable for new orders/FX. */
      availableAmount: string;
      updatedAt: string;
    }>;
    summary: {
      totalWallets: number;
      hasKrwWallet: boolean;
      hasUsdWallet: boolean;
    };
    reason?: string;
    message?: string;
  };
};

type ParsedWalletTransactionsQuery = {
  currency?: CurrencyCode;
  direction?: 'credit' | 'debit';
  txType?: string;
  limit: number;
  offset: number;
};

type ParsedTradingAccountWalletTransactionsQuery =
  ParsedWalletTransactionsQuery & {
    walletScope?: WalletScope;
    walletId?: string;
    fromDate?: string;
    toDate?: string;
    fromUtc?: Date;
    toExclusiveUtc?: Date;
    includeInitialGrant: boolean;
    hasExtendedFilters: boolean;
  };

const VALID_WALLET_SCOPES: readonly WalletScope[] = [
  'securities',
  'crypto_spot',
  'crypto_futures',
];
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const CALENDAR_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

type WalletTransactionsResponse = {
  success: true;
  data: {
    state: WalletsState;
    season: ReturnType<WalletsService['formatSeason']> | null;
    participant: ReturnType<WalletsService['formatParticipant']> | null;
    filters: {
      currency: CurrencyCode | null;
      direction: 'credit' | 'debit' | null;
      txType: string | null;
    };
    transactions: Array<{
      id: string;
      currencyCode: CurrencyCode;
      direction: string;
      txType: string;
      referenceType: string;
      referenceId: string | null;
      amount: string;
      balanceAfter: string;
      occurredAt: string;
      createdAt: string;
    }>;
    pagination: Pagination;
    reason?: string;
    message?: string;
  };
};

const CURRENT_SEASON_STATUS_PRIORITY: readonly SeasonStatus[] = [
  SeasonStatus.active,
  SeasonStatus.upcoming,
  SeasonStatus.ended,
  SeasonStatus.settled,
];
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

@Injectable()
export class WalletsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    private readonly tradingAccountAccessService?: TradingAccountAccessService,
  ) {}

  /**
   * Account-scoped wallet view. Same balance/reserved/available math and
   * serialization as the legacy /wallets response — only the scoping
   * changes: the owned account named in the path replaces the implicit
   * current-season participant. Read-only for active, suspended, and closed
   * accounts alike; a GET never creates wallets or accounts, so an account
   * with an incomplete canonical wallet set fails closed.
   */
  async getWalletsForTradingAccount(
    userId: string | undefined,
    tradingAccountId: string,
  ) {
    const account = await this.resolveOwnedAccount(userId, tradingAccountId);

    // Verify account-local child relationships before presenting an empty or
    // partial financial view. General accounts additionally get the fixed
    // general-shape probe.
    await this.assertAccountFinancialReadIntegrity(account);

    const wallets = await this.prisma.cashWallet.findMany({
      where: { tradingAccountId: account.id },
      orderBy: [{ walletScope: 'asc' }, { currencyCode: 'asc' }],
      select: {
        id: true,
        tradingAccountId: true,
        walletScope: true,
        currencyCode: true,
        balanceAmount: true,
        reservedAmount: true,
        updatedAt: true,
      },
    });

    this.assertCanonicalWalletSet(wallets);

    return {
      success: true as const,
      data: {
        tradingAccountId: account.id,
        wallets: wallets.map((wallet) => ({
          id: wallet.id,
          walletScope: wallet.walletScope,
          currencyCode: wallet.currencyCode,
          balanceAmount: this.formatDecimal(wallet.balanceAmount, 8),
          reservedAmount: this.formatDecimal(wallet.reservedAmount, 8),
          // Derived server-side with Prisma Decimal; never stored in DB.
          availableAmount: this.formatDecimal(
            wallet.balanceAmount.sub(wallet.reservedAmount),
            8,
          ),
          updatedAt: wallet.updatedAt.toISOString(),
        })),
        summary: {
          totalWallets: wallets.length,
          hasKrwWallet: wallets.some(
            (wallet) => wallet.currencyCode === CurrencyCode.KRW,
          ),
          hasUsdWallet: wallets.some(
            (wallet) => wallet.currencyCode === CurrencyCode.USD,
          ),
        },
      },
    };
  }

  /**
   * User cash ledger scoped by the ledger rows' own tradingAccountId (never a
   * client-provided participant id).
   *
   * Backward compatibility: opening grants (`initial_grant`) stay excluded
   * before count/pagination unless the caller opts in with
   * `includeInitialGrant=true`, so older clients whose response parser rejects
   * `initial_grant` keep working unchanged.
   */
  async getWalletTransactionsForTradingAccount(
    userId: string | undefined,
    tradingAccountId: string,
    query: TradingAccountWalletTransactionsQuery = {},
  ) {
    const parsedQuery = this.parseTradingAccountWalletTransactionsQuery(query);
    if (
      parsedQuery.txType &&
      parsedQuery.txType !== 'exchange' &&
      !Object.values(WalletTransactionType).includes(
        parsedQuery.txType as WalletTransactionType,
      )
    ) {
      this.throwApiError(
        HttpStatus.BAD_REQUEST,
        'INVALID_TX_TYPE',
        'Invalid txType.',
      );
    }
    const account = await this.resolveOwnedAccount(userId, tradingAccountId);

    // Same fail-closed rule as the wallet view: unscoped/mis-scoped ledger
    // rows must never be silently dropped from an account-scoped read.
    await this.assertAccountFinancialReadIntegrity(account);

    if (parsedQuery.walletId) {
      const wallet = await this.prisma.cashWallet.findFirst({
        where: {
          id: parsedQuery.walletId,
          tradingAccountId: account.id,
        },
        select: {
          id: true,
          walletScope: true,
          currencyCode: true,
        },
      });
      if (!wallet) {
        this.throwApiError(
          HttpStatus.BAD_REQUEST,
          'INVALID_WALLET_ID',
          'Wallet does not belong to this trading account.',
        );
      }
      if (
        (parsedQuery.walletScope &&
          wallet.walletScope !== parsedQuery.walletScope) ||
        (parsedQuery.currency && wallet.currencyCode !== parsedQuery.currency)
      ) {
        this.throwApiError(
          HttpStatus.BAD_REQUEST,
          'INVALID_WALLET_FILTER',
          'Wallet filter conflicts with currency or walletScope.',
        );
      }
    }

    const occurredAtWhere: Prisma.DateTimeFilter = {
      ...(parsedQuery.fromUtc ? { gte: parsedQuery.fromUtc } : {}),
      ...(parsedQuery.toExclusiveUtc ? { lt: parsedQuery.toExclusiveUtc } : {}),
    };
    const where: Prisma.WalletTransactionWhereInput = {
      tradingAccountId: account.id,
      ...(parsedQuery.currency ? { currencyCode: parsedQuery.currency } : {}),
      ...(parsedQuery.direction ? { direction: parsedQuery.direction } : {}),
      ...(parsedQuery.walletId ? { walletId: parsedQuery.walletId } : {}),
      ...(parsedQuery.walletScope
        ? {
            wallet: {
              tradingAccountId: account.id,
              walletScope: parsedQuery.walletScope,
            },
          }
        : {}),
      ...(Object.keys(occurredAtWhere).length > 0
        ? { occurredAt: occurredAtWhere }
        : {}),
      AND: [
        ...(parsedQuery.includeInitialGrant
          ? []
          : [{ txType: { not: WalletTransactionType.initial_grant } }]),
        this.walletTransactionTxTypeWhere(parsedQuery.txType),
      ],
    };
    const [total, transactions] = await Promise.all([
      this.prisma.walletTransaction.count({ where }),
      this.prisma.walletTransaction.findMany({
        where,
        orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
        skip: parsedQuery.offset,
        take: parsedQuery.limit,
        select: {
          id: true,
          walletId: true,
          wallet: { select: { walletScope: true } },
          currencyCode: true,
          direction: true,
          txType: true,
          referenceType: true,
          referenceId: true,
          amount: true,
          balanceAfter: true,
          occurredAt: true,
          createdAt: true,
        },
      }),
    ]);

    if (
      transactions.some(
        (row) =>
          row.txType === WalletTransactionType.initial_grant &&
          (row.direction !== 'credit' ||
            row.currencyCode !== CurrencyCode.KRW ||
            row.wallet.walletScope !== 'securities'),
      )
    ) {
      this.throwApiError(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'TRADING_ACCOUNT_INTEGRITY',
        'Invalid initial grant ledger record.',
      );
    }

    // WalletTransaction has a polymorphic reference, not an Order relation.
    // Resolve executed quantities and assets in ONE read. Both execution paths
    // fill the entire Order.quantity and write one ledger row per order.
    const orderRows = transactions.filter(
      (row) => row.txType === 'order_buy' || row.txType === 'order_sell',
    );
    if (
      orderRows.some((row) => row.referenceType !== 'order' || !row.referenceId)
    ) {
      this.throwApiError(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'TRADING_ACCOUNT_INTEGRITY',
        'Invalid ledger order reference.',
      );
    }
    const orders = orderRows.length
      ? await this.prisma.order.findMany({
          where: {
            id: { in: [...new Set(orderRows.map((row) => row.referenceId!))] },
            tradingAccountId: account.id,
          },
          select: {
            id: true,
            side: true,
            status: true,
            currencyCode: true,
            quantity: true,
            asset: {
              select: { id: true, name: true, symbol: true, assetType: true },
            },
          },
        })
      : [];
    const ordersById = new Map(orders.map((order) => [order.id, order]));
    for (const row of orderRows) {
      const order = ordersById.get(row.referenceId!);
      const buy = row.txType === 'order_buy';
      if (
        !order ||
        order.status !== 'executed' ||
        !order.quantity?.isFinite() ||
        !order.quantity.gt(0) ||
        order.side !== (buy ? 'buy' : 'sell') ||
        row.direction !== (buy ? 'debit' : 'credit') ||
        order.currencyCode !== row.currencyCode
      ) {
        this.throwApiError(
          HttpStatus.INTERNAL_SERVER_ERROR,
          'TRADING_ACCOUNT_INTEGRITY',
          'Ledger order reference is missing or inconsistent.',
        );
      }
    }

    const transferRows = transactions.filter(
      (row) => row.txType === 'wallet_transfer',
    );
    if (
      transferRows.some(
        (row) => row.referenceType !== 'wallet_transfer' || !row.referenceId,
      )
    ) {
      this.throwApiError(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'TRADING_ACCOUNT_INTEGRITY',
        'Invalid wallet transfer reference.',
      );
    }
    const transfers = transferRows.length
      ? await this.prisma.walletTransfer.findMany({
          where: {
            tradingAccountId: account.id,
            id: {
              in: [...new Set(transferRows.map((row) => row.referenceId!))],
            },
          },
          select: {
            id: true,
            amount: true,
            currencyCode: true,
            sourceWalletId: true,
            destinationWalletId: true,
            sourceWallet: {
              select: {
                walletScope: true,
                tradingAccountId: true,
                currencyCode: true,
              },
            },
            destinationWallet: {
              select: {
                walletScope: true,
                tradingAccountId: true,
                currencyCode: true,
              },
            },
          },
        })
      : [];
    const transfersById = new Map(
      transfers.map((transfer) => [transfer.id, transfer]),
    );
    for (const row of transferRows) {
      const transfer = transfersById.get(row.referenceId!);
      if (
        !transfer ||
        transfer.sourceWalletId === transfer.destinationWalletId ||
        transfer.currencyCode !== CurrencyCode.USD ||
        transfer.sourceWallet.tradingAccountId !== account.id ||
        transfer.destinationWallet.tradingAccountId !== account.id ||
        transfer.sourceWallet.currencyCode !== CurrencyCode.USD ||
        transfer.destinationWallet.currencyCode !== CurrencyCode.USD ||
        row.currencyCode !== transfer.currencyCode ||
        !row.amount.eq(transfer.amount) ||
        row.walletId !==
          (row.direction === 'debit'
            ? transfer.sourceWalletId
            : transfer.destinationWalletId)
      ) {
        this.throwApiError(
          HttpStatus.INTERNAL_SERVER_ERROR,
          'TRADING_ACCOUNT_INTEGRITY',
          'Ledger wallet transfer reference is missing or inconsistent.',
        );
      }
    }

    return {
      success: true as const,
      data: {
        tradingAccountId: account.id,
        filters: this.tradingAccountWalletTransactionFilters(parsedQuery),
        transactions: transactions.map((transaction) => ({
          id: transaction.id,
          walletId: transaction.walletId,
          walletScope: transaction.wallet.walletScope,
          transfer:
            transaction.txType === 'wallet_transfer'
              ? {
                  sourceWalletId: transfersById.get(transaction.referenceId!)!
                    .sourceWalletId,
                  sourceWalletScope: transfersById.get(
                    transaction.referenceId!,
                  )!.sourceWallet.walletScope,
                  destinationWalletId: transfersById.get(
                    transaction.referenceId!,
                  )!.destinationWalletId,
                  destinationWalletScope: transfersById.get(
                    transaction.referenceId!,
                  )!.destinationWallet.walletScope,
                }
              : null,
          currencyCode: transaction.currencyCode,
          direction: transaction.direction,
          txType: transaction.txType,
          referenceType: transaction.referenceType,
          referenceId: transaction.referenceId,
          amount: this.formatDecimal(transaction.amount, 8),
          balanceAfter: this.formatDecimal(transaction.balanceAfter, 8),
          occurredAt: transaction.occurredAt.toISOString(),
          createdAt: transaction.createdAt.toISOString(),
          trade:
            transaction.txType === 'order_buy' ||
            transaction.txType === 'order_sell'
              ? {
                  quantity: ordersById
                    .get(transaction.referenceId!)!
                    .quantity.toFixed(8),
                }
              : null,
          asset:
            transaction.txType === 'order_buy' ||
            transaction.txType === 'order_sell'
              ? ordersById.get(transaction.referenceId!)!.asset
              : null,
        })),
        pagination: this.pagination(parsedQuery, total, transactions.length),
      },
    };
  }

  /**
   * Read-integrity gate for account-scoped financial views, split by mode:
   *
   *  - season account → verify the account's required participant link and
   *    account-local wallet/ledger relationships.
   *  - general account → there is no participant, so verify the same
   *    account-local wallet/ledger relationships plus the general-account
   *    funding/origin invariants. Any violation is fail-closed.
   *
   * Neither branch repairs anything; a GET never writes.
   */
  private async assertAccountFinancialReadIntegrity(account: {
    id: string;
    mode: TradingAccountMode;
    initialCapitalKrw: Prisma.Decimal;
    seasonParticipant: { id: string } | null;
  }) {
    if (isStandaloneAccountMode(account.mode)) {
      // 작업 6 보완 2: the FULL structural check, not just row scope. The
      // previous row-only probe passed an account whose USD wallet or initial
      // grant had vanished, and answered 200 with a normal-looking payload.
      await assertGeneralAccountFinancialIntegrity(this.prisma, account);
      return;
    }

    await assertAccountFinancialScopeIntegrity(this.prisma, {
      tradingAccountId: account.id,
    });
  }

  private async resolveOwnedAccount(
    userId: string | undefined,
    tradingAccountId: string,
  ) {
    if (!userId) {
      this.throwApiError(
        HttpStatus.UNAUTHORIZED,
        'UNAUTHORIZED',
        'Unauthorized',
      );
    }

    if (!this.tradingAccountAccessService) {
      this.throwApiError(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'INTERNAL_ERROR',
        'Trading account access service unavailable',
      );
    }

    return this.tradingAccountAccessService.getOwnedAccountOrThrow(
      userId,
      typeof tradingAccountId === 'string'
        ? tradingAccountId.trim()
        : tradingAccountId,
    );
  }

  async getWalletTransactions(
    userId: string | undefined,
    query: WalletTransactionsQuery = {},
  ): Promise<WalletTransactionsResponse> {
    if (!userId) {
      this.throwApiError(
        HttpStatus.UNAUTHORIZED,
        'UNAUTHORIZED',
        'Unauthorized',
      );
    }

    const parsedQuery = this.parseWalletTransactionsQuery(query);
    const season = await this.findCurrentSeason();
    if (!season) {
      return this.emptyTransactionsResponse({
        state: 'unavailable',
        season: null,
        participant: null,
        query: parsedQuery,
        reason: 'CURRENT_SEASON_NOT_FOUND',
        message: 'Current season is not configured.',
      });
    }

    const participant = await this.prisma.seasonParticipant.findUnique({
      where: {
        seasonId_userId: {
          seasonId: season.id,
          userId,
        },
      },
      select: {
        id: true,
        tradingAccountId: true,
        participantStatus: true,
        joinedAt: true,
      },
    });

    if (!participant) {
      return this.emptyTransactionsResponse({
        state: 'not_joined',
        season,
        participant: null,
        query: parsedQuery,
        reason: 'SEASON_NOT_JOINED',
        message: 'Wallet transactions are available after joining the season.',
      });
    }

    const where = {
      tradingAccountId: participant.tradingAccountId,
      wallet: { walletScope: 'securities' as const },
      ...(parsedQuery.currency ? { currencyCode: parsedQuery.currency } : {}),
      ...(parsedQuery.direction ? { direction: parsedQuery.direction } : {}),
      ...this.walletTransactionTxTypeWhere(parsedQuery.txType),
    };
    const [total, transactions] = await Promise.all([
      this.prisma.walletTransaction.count({ where }),
      this.prisma.walletTransaction.findMany({
        where,
        orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
        skip: parsedQuery.offset,
        take: parsedQuery.limit,
        select: {
          id: true,
          currencyCode: true,
          direction: true,
          txType: true,
          referenceType: true,
          referenceId: true,
          amount: true,
          balanceAfter: true,
          occurredAt: true,
          createdAt: true,
        },
      }),
    ]);

    return {
      success: true,
      data: {
        state: 'available',
        season: this.formatSeason(season),
        participant: this.formatParticipant(participant),
        filters: this.walletTransactionFilters(parsedQuery),
        transactions: transactions.map((transaction) => ({
          id: transaction.id,
          currencyCode: transaction.currencyCode,
          direction: transaction.direction,
          txType: transaction.txType,
          referenceType: transaction.referenceType,
          referenceId: transaction.referenceId,
          amount: this.formatDecimal(transaction.amount, 8),
          balanceAfter: this.formatDecimal(transaction.balanceAfter, 8),
          occurredAt: transaction.occurredAt.toISOString(),
          createdAt: transaction.createdAt.toISOString(),
        })),
        pagination: this.pagination(parsedQuery, total, transactions.length),
      },
    };
  }

  async getWallets(userId?: string): Promise<WalletsResponse> {
    if (!userId) {
      this.throwApiError(
        HttpStatus.UNAUTHORIZED,
        'UNAUTHORIZED',
        'Unauthorized',
      );
    }

    const season = await this.findCurrentSeason();
    if (!season) {
      return this.unavailableResponse(
        null,
        'CURRENT_SEASON_NOT_FOUND',
        'Current season is not configured.',
      );
    }

    const participant = await this.prisma.seasonParticipant.findUnique({
      where: {
        seasonId_userId: {
          seasonId: season.id,
          userId,
        },
      },
      select: {
        id: true,
        tradingAccountId: true,
        participantStatus: true,
        joinedAt: true,
      },
    });

    if (!participant) {
      return {
        success: true,
        data: {
          state: 'not_joined',
          season: this.formatSeason(season),
          participant: null,
          wallets: [],
          summary: this.emptySummary(),
          reason: 'SEASON_NOT_JOINED',
          message: 'Wallets are available after joining the season.',
        },
      };
    }

    const wallets = await this.prisma.cashWallet.findMany({
      where: {
        tradingAccountId: participant.tradingAccountId,
      },
      orderBy: {
        currencyCode: 'asc',
      },
      select: {
        walletScope: true,
        currencyCode: true,
        balanceAmount: true,
        reservedAmount: true,
        updatedAt: true,
      },
    });

    this.assertCanonicalWalletSet(wallets);
    const securitiesWallets = wallets.filter(
      (wallet) => wallet.walletScope === 'securities',
    );

    return {
      success: true,
      data: {
        state: 'available',
        season: this.formatSeason(season),
        participant: this.formatParticipant(participant),
        wallets: securitiesWallets.map((wallet) => ({
          currencyCode: wallet.currencyCode,
          balanceAmount: this.formatDecimal(wallet.balanceAmount, 8),
          reservedAmount: this.formatDecimal(wallet.reservedAmount, 8),
          // Derived server-side with Prisma Decimal; never stored in DB.
          availableAmount: this.formatDecimal(
            wallet.balanceAmount.sub(wallet.reservedAmount),
            8,
          ),
          updatedAt: wallet.updatedAt.toISOString(),
        })),
        summary: {
          totalWallets: securitiesWallets.length,
          hasKrwWallet: securitiesWallets.some(
            (wallet) => wallet.currencyCode === CurrencyCode.KRW,
          ),
          hasUsdWallet: securitiesWallets.some(
            (wallet) => wallet.currencyCode === CurrencyCode.USD,
          ),
        },
      },
    };
  }

  private assertCanonicalWalletSet(wallets: readonly CashWalletIdentity[]) {
    if (canonicalCashWalletSetIssue(wallets)) {
      this.throwApiError(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'FINANCIAL_SCOPE_REPAIR_REQUIRED',
        'The canonical cash wallet set is incomplete or invalid; investigate explicitly. Reads never create wallets.',
      );
    }
  }

  private unavailableResponse(
    season: WalletsSeason | null,
    reason: string,
    message: string,
  ): WalletsResponse {
    return {
      success: true,
      data: {
        state: 'unavailable',
        season: season ? this.formatSeason(season) : null,
        participant: null,
        wallets: [],
        summary: this.emptySummary(),
        reason,
        message,
      },
    };
  }

  private emptySummary() {
    return {
      totalWallets: 0,
      hasKrwWallet: false,
      hasUsdWallet: false,
    };
  }

  private emptyTransactionsResponse(input: {
    state: WalletsState;
    season: WalletsSeason | null;
    participant: WalletsParticipant | null;
    query: ParsedWalletTransactionsQuery;
    reason: string;
    message: string;
  }): WalletTransactionsResponse {
    return {
      success: true,
      data: {
        state: input.state,
        season: input.season ? this.formatSeason(input.season) : null,
        participant: input.participant
          ? this.formatParticipant(input.participant)
          : null,
        filters: this.walletTransactionFilters(input.query),
        transactions: [],
        pagination: this.pagination(input.query, 0, 0),
        reason: input.reason,
        message: input.message,
      },
    };
  }

  private async findCurrentSeason(): Promise<WalletsSeason | null> {
    for (const status of CURRENT_SEASON_STATUS_PRIORITY) {
      const season = await this.prisma.season.findFirst({
        where: {
          ...publicSeasonWhere(),
          status,
        },
        select: {
          id: true,
          name: true,
          status: true,
          launchKind: true,
          suspendedAt: true,
          tradingCutoffAt: true,
          startAt: true,
          endAt: true,
        },
        orderBy: this.getSeasonOrderBy(status),
      });

      if (season) {
        return season;
      }
    }

    return null;
  }

  private getSeasonOrderBy(
    status: SeasonStatus,
  ): Prisma.SeasonFindFirstArgs['orderBy'] {
    switch (status) {
      case SeasonStatus.upcoming:
        return [{ startAt: 'asc' }, { createdAt: 'asc' }];
      case SeasonStatus.ended:
      case SeasonStatus.settled:
        return [{ endAt: 'desc' }, { createdAt: 'desc' }];
      case SeasonStatus.active:
      default:
        return [{ startAt: 'desc' }, { createdAt: 'desc' }];
    }
  }

  private formatSeason(season: WalletsSeason) {
    return {
      id: season.id,
      name: season.name,
      ...seasonDisplayFields(season),
      status: season.status,
      startAt: season.startAt.toISOString(),
      endAt: season.endAt.toISOString(),
    };
  }

  private formatParticipant(participant: WalletsParticipant) {
    return {
      id: participant.id,
      status: participant.participantStatus,
      joinedAt: participant.joinedAt.toISOString(),
    };
  }

  private formatDecimal(value: Prisma.Decimal, scale: number) {
    return value.toFixed(scale);
  }

  private parseWalletTransactionsQuery(
    query: WalletTransactionsQuery,
  ): ParsedWalletTransactionsQuery {
    return {
      currency: this.parseCurrency(query.currency),
      direction: this.parseDirection(query.direction),
      txType: this.parseTxType(query.txType),
      limit: this.parseLimit(query.limit),
      offset: this.parseOffset(query.offset),
    };
  }

  private parseTradingAccountWalletTransactionsQuery(
    query: TradingAccountWalletTransactionsQuery,
  ): ParsedTradingAccountWalletTransactionsQuery {
    const base = this.parseWalletTransactionsQuery(query);
    const walletScope = this.parseWalletScope(query.walletScope);
    const walletId = this.parseWalletId(query.walletId);
    const fromDate = this.parseCalendarDate(query.fromDate);
    const toDate = this.parseCalendarDate(query.toDate);
    const includeInitialGrant = this.parseIncludeInitialGrant(
      query.includeInitialGrant,
    );

    if (
      walletScope &&
      walletScope !== 'securities' &&
      base.currency === CurrencyCode.KRW
    ) {
      this.throwApiError(
        HttpStatus.BAD_REQUEST,
        'INVALID_WALLET_FILTER',
        'Crypto wallets support USD only.',
      );
    }

    if (fromDate && toDate && fromDate > toDate) {
      this.throwApiError(
        HttpStatus.BAD_REQUEST,
        'INVALID_DATE_RANGE',
        'fromDate must not be after toDate.',
      );
    }

    const hasExtendedFilters =
      this.parseOptionalText(query.walletScope) !== undefined ||
      this.parseOptionalText(query.walletId) !== undefined ||
      this.parseOptionalText(query.fromDate) !== undefined ||
      this.parseOptionalText(query.toDate) !== undefined ||
      this.parseOptionalText(query.includeInitialGrant) !== undefined;

    return {
      ...base,
      walletScope,
      walletId,
      fromDate,
      toDate,
      fromUtc: fromDate ? this.kstDateStartUtc(fromDate) : undefined,
      toExclusiveUtc: toDate ? this.kstNextDateStartUtc(toDate) : undefined,
      includeInitialGrant,
      hasExtendedFilters,
    };
  }

  private parseWalletScope(value: string | undefined): WalletScope | undefined {
    const text = this.parseOptionalText(value);
    if (!text) {
      return undefined;
    }

    if (VALID_WALLET_SCOPES.includes(text as WalletScope)) {
      return text as WalletScope;
    }

    this.throwApiError(
      HttpStatus.BAD_REQUEST,
      'INVALID_WALLET_SCOPE',
      'Invalid walletScope.',
    );
  }

  private parseWalletId(value: string | undefined): string | undefined {
    const text = this.parseOptionalText(value);
    if (!text) {
      return undefined;
    }

    if (text.length > 64) {
      this.throwApiError(
        HttpStatus.BAD_REQUEST,
        'INVALID_WALLET_ID',
        'Invalid walletId.',
      );
    }

    return text;
  }

  private parseCalendarDate(value: string | undefined): string | undefined {
    const text = this.parseOptionalText(value);
    if (!text) {
      return undefined;
    }

    const match = CALENDAR_DATE_PATTERN.exec(text);
    if (!match) {
      this.throwApiError(
        HttpStatus.BAD_REQUEST,
        'INVALID_DATE_RANGE',
        'Dates must use YYYY-MM-DD format.',
      );
    }

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const probe = new Date(Date.UTC(year, month - 1, day));
    if (
      !Number.isFinite(probe.getTime()) ||
      probe.getUTCFullYear() !== year ||
      probe.getUTCMonth() !== month - 1 ||
      probe.getUTCDate() !== day
    ) {
      this.throwApiError(
        HttpStatus.BAD_REQUEST,
        'INVALID_DATE_RANGE',
        'Invalid calendar date.',
      );
    }

    return text;
  }

  private parseIncludeInitialGrant(value: string | undefined): boolean {
    const text = this.parseOptionalText(value);
    if (!text || text === 'false') {
      return false;
    }
    if (text === 'true') {
      return true;
    }

    this.throwApiError(
      HttpStatus.BAD_REQUEST,
      'INVALID_INCLUDE_INITIAL_GRANT',
      'includeInitialGrant must be true or false.',
    );
  }

  private kstDateStartUtc(dateText: string): Date {
    const [year, month, day] = dateText.split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, day) - KST_OFFSET_MS);
  }

  private kstNextDateStartUtc(dateText: string): Date {
    const [year, month, day] = dateText.split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, day + 1) - KST_OFFSET_MS);
  }

  private tradingAccountWalletTransactionFilters(
    query: ParsedTradingAccountWalletTransactionsQuery,
  ) {
    const base = this.walletTransactionFilters(query);
    if (!query.hasExtendedFilters) {
      return base;
    }
    return {
      ...base,
      walletScope: query.walletScope ?? null,
      walletId: query.walletId ?? null,
      fromDate: query.fromDate ?? null,
      toDate: query.toDate ?? null,
      includeInitialGrant: query.includeInitialGrant,
    };
  }

  private parseCurrency(value: string | undefined): CurrencyCode | undefined {
    const text = this.parseOptionalText(value);
    if (!text) {
      return undefined;
    }

    if (text === CurrencyCode.KRW || text === CurrencyCode.USD) {
      return text;
    }

    this.throwApiError(
      HttpStatus.BAD_REQUEST,
      'INVALID_CURRENCY',
      'Invalid currency.',
    );
  }

  private parseDirection(
    value: string | undefined,
  ): 'credit' | 'debit' | undefined {
    const text = this.parseOptionalText(value);
    if (!text) {
      return undefined;
    }

    if (text === 'credit' || text === 'debit') {
      return text;
    }

    this.throwApiError(
      HttpStatus.BAD_REQUEST,
      'INVALID_DIRECTION',
      'Invalid direction.',
    );
  }

  private parseTxType(value: string | undefined): string | undefined {
    const text = this.parseOptionalText(value);
    if (!text) {
      return undefined;
    }

    if (text.length > 64) {
      this.throwApiError(
        HttpStatus.BAD_REQUEST,
        'INVALID_TX_TYPE',
        'Invalid txType.',
      );
    }

    return text;
  }

  private walletTransactionFilters(query: ParsedWalletTransactionsQuery) {
    return {
      currency: query.currency ?? null,
      direction: query.direction ?? null,
      txType: query.txType ?? null,
    };
  }

  private walletTransactionTxTypeWhere(
    txType: string | undefined,
  ): Prisma.WalletTransactionWhereInput {
    if (!txType) {
      return {};
    }

    switch (txType) {
      case 'season_join':
        return { txType: WalletTransactionType.initial_grant };
      case 'fx_execute':
      case 'exchange':
        return {
          txType: {
            in: [
              WalletTransactionType.exchange_source,
              WalletTransactionType.exchange_target,
            ],
          },
        };
      case 'order':
      case 'order_fill':
        return {
          txType: {
            in: [
              WalletTransactionType.order_buy,
              WalletTransactionType.order_sell,
            ],
          },
        };
      default:
        return { txType: txType as WalletTransactionType };
    }
  }

  private parseLimit(value: string | undefined): number {
    if (value === undefined) {
      return DEFAULT_LIMIT;
    }

    const limit = this.parseNonNegativeInteger(value, 'INVALID_LIMIT', 'limit');
    if (limit < 1) {
      this.throwApiError(
        HttpStatus.BAD_REQUEST,
        'INVALID_LIMIT',
        'limit must be greater than 0.',
      );
    }

    return Math.min(limit, MAX_LIMIT);
  }

  private parseOffset(value: string | undefined): number {
    if (value === undefined) {
      return 0;
    }

    return this.parseNonNegativeInteger(value, 'INVALID_OFFSET', 'offset');
  }

  private parseNonNegativeInteger(
    value: string,
    code: string,
    fieldName: string,
  ): number {
    if (!/^\d+$/.test(value.trim())) {
      this.throwApiError(
        HttpStatus.BAD_REQUEST,
        code,
        `${fieldName} must be a non-negative integer.`,
      );
    }

    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed)) {
      this.throwApiError(
        HttpStatus.BAD_REQUEST,
        code,
        `${fieldName} must be a safe integer.`,
      );
    }

    return parsed;
  }

  private parseOptionalText(value: string | undefined): string | undefined {
    if (typeof value !== 'string') {
      return undefined;
    }

    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
  }

  private pagination(
    query: ParsedWalletTransactionsQuery,
    total: number,
    returned: number,
  ) {
    return buildPagination({
      limit: query.limit,
      offset: query.offset,
      total,
      returned,
    });
  }

  private createErrorBody(code: string, message: string) {
    return {
      success: false,
      error: {
        code,
        message,
      },
    };
  }

  private throwApiError(
    status: HttpStatus,
    code: string,
    message: string,
  ): never {
    throw new HttpException(this.createErrorBody(code, message), status);
  }
}
