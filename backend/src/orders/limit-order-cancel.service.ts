import { isStandaloneAccountMode } from '../trading-accounts/account-mode-policy';
import { cancelFuturesEntriesInTransaction } from '../futures/futures-limit-state';
import {
  cancelLiveFuturesConditionalEntriesInTransaction,
  liveFuturesConditionalEntry,
} from '../futures/futures-conditional-entry-state';
import { setAdminDiagnosticContext } from '../common/admin-diagnostics';
import { diagnosePositionMutationFailure } from './position-failure-diagnosis';
import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  finishProtection,
  liveProtection,
  protectionOrderCanceled,
} from '../conditional/conditional-state';
import {
  lockSeasonTradingContext,
  assertLockedSeasonAvailable,
} from '../seasons/season-trading-lock';
import {
  cancelLiveConditionalBuysInTransaction,
  liveConditionalBuy,
  type ConditionalBuyLifecycleReason,
} from '../conditional/conditional-buy-state';
import {
  cancelLiveConditionalSellsInTransaction,
  liveConditionalSell,
} from '../conditional/conditional-sell-state';
import {
  endEntryTpSlPlansForSpotOrder,
  endEntryTpSlPlansOfEndedEntries,
} from '../conditional/entry-tp-sl-state';
import {
  cancelLiveFuturesTpSlInTransaction,
  liveFuturesTpSl,
} from '../futures/futures-tp-sl-state';
import { limitOnCloseOrderCanceled } from './limit-on-close-state';
import {
  CurrencyCode,
  WalletScope,
  OrderSide,
  OrderStatus,
  OrderType,
  Prisma,
  SeasonStatus,
  TradingAccountMode,
} from '../generated/prisma/client';
import { formatDecimalScale, monetaryScale } from '../fx/fx-decimal-policy';
import { PrismaService } from '../prisma/prisma.service';
import { assertCashWalletTradingAccountScope } from '../wallets/cash-wallet-scope';
import {
  limitOrderErrorCodes,
  limitOrderErrorHttpStatus,
  type LimitOrderErrorCode,
} from './limit-order-error-policy';
import {
  LIMIT_ORDER_CANCEL_REASONS,
  type LimitOrderCancelReason,
} from './limit-order-policy';
import { requireOrderCashWalletScope } from './order-cash-wallet-policy';
import { OrderReservationService } from './order-reservation.service';
import { releaseReservedPositionQuantity } from './position-reservation-atomic';
import {
  formatOrderResponse,
  type OrderResponsePayload,
} from './order-response.presenter';

const CANCEL_ORDER_SELECT = {
  id: true,
  tradingAccountId: true,
  tradingAccount: {
    select: {
      id: true,
      userId: true,
      mode: true,
      seasonParticipant: { select: { id: true, tradingAccountId: true } },
    },
  },
  quoteId: true,
  assetId: true,
  side: true,
  orderType: true,
  status: true,
  quantity: true,
  limitPrice: true,
  executedPrice: true,
  currencyCode: true,
  cashWalletScope: true,
  grossAmount: true,
  feeAmount: true,
  netAmount: true,
  assetPriceSnapshotId: true,
  fxRateSnapshotId: true,
  reservedAmount: true,
  reservedQuantity: true,
  reservationReleasedAt: true,
  cancelReason: true,
  submittedAt: true,
  executedAt: true,
  canceledAt: true,
  rejectedAt: true,
  rejectReason: true,
  createdAt: true,
  updatedAt: true,
  asset: {
    select: {
      id: true,
      symbol: true,
      name: true,
      market: true,
      currencyCode: true,
    },
  },
} as const;

export type CancelLimitOrderResponse = {
  success: true;
  data: {
    order: OrderResponsePayload;
    execution: {
      state: 'not_executed';
      reason: 'ORDER_CANCELED_BEFORE_EXECUTION';
      message: string;
      /** True when this call found the order already canceled. */
      alreadyCanceled: boolean;
      reservedAmountReleased: string | null;
      reservedQuantityReleased: string | null;
    };
  };
};

export type LimitReservationCleanupResult = {
  canceledOrderCount: number;
  releasedReservationCount: number;
};

type CancelTransactionClient = Prisma.TransactionClient;

/**
 * Cancel + lifecycle-release paths for submitted limit-order reservations.
 * Lock order is always Order row (FOR UPDATE) → reservation owner
 * (CashWallet for buy, Position for sell), and a release happens at most once
 * per order because the order leaves `submitted` in the same transaction that
 * releases its reservation.
 *
 * Deliberately NOT gated by LIMIT_ORDER_ENABLED: already-reserved cash or
 * quantity must always be releasable even when the feature flag is turned off.
 */
@Injectable()
export class LimitOrderCancelService {
  /** Account/lifecycle fence precedes this existing Order → reservation lock. */
  async cancelConditionalChildInTransaction(
    tx: CancelTransactionClient,
    orderId: string,
    reason: LimitOrderCancelReason,
    now: Date,
  ) {
    await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE`;
    const order = await tx.order.findUnique({ where: { id: orderId } });
    if (!order || order.status !== 'submitted' || order.orderType !== 'limit')
      return;
    await this.releaseAndCancelLockedOrder(tx, {
      orderId,
      side: order.side,
      assetId: order.assetId,
      tradingAccountId: order.tradingAccountId,
      currencyCode: order.currencyCode,
      cashWalletScope: order.cashWalletScope,
      reservedAmount: order.reservedAmount,
      reservedQuantity: order.reservedQuantity,
      cancelReason: reason,
      canceledAt: now,
    });
  }

  /**
   * LOC session decision without a fill (close above limit, evidence missing
   * by the deadline, invalid session, or a blocked fill at the deadline).
   * Order lock → LOC decision → the shared release core, exactly like any
   * other cancel. Returns false when the order already left `submitted`.
   */
  async decideLimitOnCloseWithoutFillInTransaction(
    tx: CancelTransactionClient,
    input: {
      orderId: string;
      status: 'unfilled' | 'expired';
      reason: LimitOrderCancelReason;
      now: Date;
      evidence?: { id: string; closePrice: Prisma.Decimal } | null;
    },
  ): Promise<boolean> {
    await this.lockAvailableOrderSeason(tx, input.orderId);
    await tx.$queryRaw`SELECT id FROM orders WHERE id = ${input.orderId} FOR UPDATE`;
    const order = await tx.order.findUnique({
      where: { id: input.orderId },
      include: {
        limitOnClose: true,
        tradingAccount: {
          select: {
            id: true,
            mode: true,
            seasonParticipant: { select: { id: true, tradingAccountId: true } },
          },
        },
      },
    });
    if (
      !order ||
      order.status !== 'submitted' ||
      order.orderType !== 'limit' ||
      order.limitOnClose?.status !== 'pending'
    )
      return false;
    const decided = await tx.limitOnCloseOrder.updateMany({
      where: { orderId: input.orderId, status: 'pending' },
      data: {
        status: input.status,
        decisionReason: input.reason,
        decidedAt: input.now,
        closeEvidenceId: input.evidence?.id ?? null,
        closePrice: input.evidence?.closePrice ?? null,
      },
    });
    if (decided.count !== 1)
      this.throwLimitOrderError(
        limitOrderErrorCodes.ORDER_CANCEL_CONFLICT,
        'Order state changed while canceling.',
      );
    await this.releaseAndCancelLockedOrder(tx, {
      orderId: order.id,
      side: order.side,
      assetId: order.assetId,
      tradingAccountId: this.requireOrderTradingScopeForRelease(order),
      currencyCode: order.currencyCode,
      cashWalletScope: order.cashWalletScope,
      reservedAmount: order.reservedAmount,
      reservedQuantity: order.reservedQuantity,
      cancelReason: input.reason,
      canceledAt: input.now,
    });
    return true;
  }

  private readonly logger = new Logger(LimitOrderCancelService.name);

  /** A private development season is frozen; ordinary ended-season cancellation remains allowed. */
  private async lockAvailableOrderSeason(
    tx: CancelTransactionClient,
    orderId: string,
    userId?: string,
  ) {
    const rows = await tx.$queryRaw<
      Array<{ suspendedAt: Date | null; tradingCutoffAt: Date | null }>
    >`
      SELECT s.suspended_at AS "suspendedAt", s.trading_cutoff_at AS "tradingCutoffAt"
      FROM seasons s JOIN season_participants p ON p.season_id = s.id
      JOIN trading_accounts a ON a.id = p.trading_account_id JOIN orders o ON o.trading_account_id = a.id
      WHERE o.id = ${orderId} AND (${userId ?? null}::text IS NULL OR a.user_id = ${userId ?? null})
      FOR SHARE OF s`;
    if (rows[0]) await assertLockedSeasonAvailable(tx, rows[0]);
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly reservation: OrderReservationService,
  ) {}

  /**
   * User-facing cancel of an owned submitted limit order. Idempotent:
   * canceling an already-canceled order returns the current state without a
   * second release. Market orders keep the historical
   * ORDER_CANCEL_NOT_SUPPORTED (410) meaning.
   */
  async cancelOwnedLimitBuyOrder(input: {
    userId: string;
    orderId: string;
    canceledAt: Date;
    /**
     * Account-scoped cancel only: the resolved, owned account this cancel is
     * addressed to. It is NOT part of the locking WHERE (see
     * assertRequestedAccountScope) — filtering on it there would turn the
     * caller's OWN corrupted order into an indistinguishable 404.
     */
    expectedTradingAccountId?: string;
  }): Promise<CancelLimitOrderResponse> {
    return this.prisma.$transaction(async (tx) => {
      await this.lockAvailableOrderSeason(tx, input.orderId, input.userId);
      // Lock the order row first (Order → CashWallet lock order). The locking
      // statement enforces ONLY orderId + user ownership — deliberately not
      // the requested account. Account membership is classified afterwards
      // against the loaded row, so "someone else's order" (404) stays
      // distinguishable from "my own order with a broken account scope"
      // (500), which the old account-filtered lock could not do.
      const lockedRows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT o."id"
        FROM "orders" o
        JOIN "trading_accounts" ta ON ta."id" = o."trading_account_id"
        WHERE o."id" = ${input.orderId}
          AND ta."user_id" = ${input.userId}
        FOR UPDATE OF o
      `;

      if (lockedRows.length !== 1) {
        throw new HttpException(
          {
            success: false,
            error: {
              code: 'ORDER_NOT_FOUND',
              message: 'Order not found.',
            },
          },
          HttpStatus.NOT_FOUND,
        );
      }

      const order = await tx.order.findUnique({
        where: { id: input.orderId },
        select: CANCEL_ORDER_SELECT,
      });

      if (!order) {
        throw new HttpException(
          {
            success: false,
            error: {
              code: 'ORDER_NOT_FOUND',
              message: 'Order not found.',
            },
          },
          HttpStatus.NOT_FOUND,
        );
      }

      // Account membership / scope classification runs before ANY cancel work
      // so a scope error can never change order status or reservedAmount.
      if (input.expectedTradingAccountId) {
        this.assertRequestedAccountScope(order, input.expectedTradingAccountId);
      }

      if (order.orderType === OrderType.market) {
        // Historical MVP market-order meaning, unchanged.
        throw new HttpException(
          {
            success: false,
            error: {
              code: 'ORDER_CANCEL_NOT_SUPPORTED',
              message: 'Order cancel is not supported for MVP market orders.',
            },
          },
          HttpStatus.GONE,
        );
      }

      if (order.status === OrderStatus.canceled) {
        // Idempotent replay: the reservation was already released exactly
        // once when the order left `submitted`.
        return this.buildCancelResponse(order, {
          alreadyCanceled: true,
          reservedAmountReleased: null,
          reservedQuantityReleased: null,
        });
      }

      if (order.status !== OrderStatus.submitted) {
        setAdminDiagnosticContext({
          failureStage: 'cancel_order_state',
          evidence: {
            financialGuard: {
              financialOperation: 'limit_cancel',
              guardName: 'submitted_order',
              status: order.status,
              failureReason: 'order_not_submitted',
            },
          },
        });

        this.throwLimitOrderError(
          limitOrderErrorCodes.ORDER_NOT_CANCELABLE,
          'Only submitted limit orders can be canceled.',
        );
      }

      const released = await this.releaseAndCancelLockedOrder(tx, {
        orderId: order.id,
        side: order.side,
        assetId: order.assetId,
        tradingAccountId: this.requireOrderTradingScopeForRelease(order),
        currencyCode: order.currencyCode,
        cashWalletScope: order.cashWalletScope,
        reservedAmount: order.reservedAmount,
        reservedQuantity: order.reservedQuantity,
        cancelReason: LIMIT_ORDER_CANCEL_REASONS.userCanceled,
        canceledAt: input.canceledAt,
      });

      setAdminDiagnosticContext({
        failureStage: 'cancel_read_back',
        evidence: {
          financialGuard: {
            financialOperation: 'limit_cancel',
            guardName: 'order_read_back',
          },
        },
      });
      const canceledOrder = await tx.order.findUnique({
        where: { id: order.id },
        select: CANCEL_ORDER_SELECT,
      });

      if (!canceledOrder) {
        setAdminDiagnosticContext({
          failureStage: 'cancel_read_back',
          evidence: {
            financialGuard: {
              financialOperation: 'limit_cancel',
              guardName: 'order_read_back',
              failureReason: 'order_read_back_failed',
            },
          },
        });

        this.throwLimitOrderError(
          limitOrderErrorCodes.ORDER_CANCEL_CONFLICT,
          'Canceled order could not be read back.',
        );
      }

      return this.buildCancelResponse(canceledOrder, {
        alreadyCanceled: false,
        reservedAmountReleased: released.reservedAmount,
        reservedQuantityReleased: released.reservedQuantity,
      });
    });
  }

  /**
   * Cancels every submitted limit order of one participant inside the
   * caller's transaction (participant exclusion path). Orders are locked
   * in a stable id order before wallets are touched.
   */
  async cancelOpenLimitBuysForParticipantInTransaction(
    tx: CancelTransactionClient,
    input: {
      tradingAccountId: string;
      reason: LimitOrderCancelReason;
      canceledAt: Date;
    },
  ): Promise<LimitReservationCleanupResult> {
    const lockedRows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id"
      FROM "orders"
      WHERE "trading_account_id" = ${input.tradingAccountId}
        AND "status" = 'submitted'
        AND "order_type" = 'limit'
      ORDER BY "id"
      FOR UPDATE
    `;

    let canceledOrderCount = 0;
    for (const row of lockedRows) {
      const order = await tx.order.findUnique({
        where: { id: row.id },
        select: {
          id: true,
          assetId: true,
          tradingAccountId: true,
          tradingAccount: {
            select: {
              id: true,
              mode: true,
              seasonParticipant: {
                select: { id: true, tradingAccountId: true },
              },
            },
          },
          currencyCode: true,
          cashWalletScope: true,
          status: true,
          orderType: true,
          side: true,
          reservedAmount: true,
          reservedQuantity: true,
        },
      });

      if (
        !order ||
        order.tradingAccountId !== input.tradingAccountId ||
        order.status !== OrderStatus.submitted ||
        order.orderType !== OrderType.limit ||
        (order.side !== OrderSide.buy && order.side !== OrderSide.sell)
      ) {
        continue;
      }

      await this.releaseAndCancelLockedOrder(tx, {
        orderId: order.id,
        side: order.side,
        assetId: order.assetId,
        tradingAccountId: this.requireOrderTradingScopeForRelease(order),
        currencyCode: order.currencyCode,
        cashWalletScope: order.cashWalletScope,
        reservedAmount: order.reservedAmount,
        reservedQuantity: order.reservedQuantity,
        cancelReason: input.reason,
        canceledAt: input.canceledAt,
      });
      canceledOrderCount += 1;
    }

    canceledOrderCount += await cancelFuturesEntriesInTransaction(
      tx,
      input.tradingAccountId,
      input.reason,
      input.canceledAt,
    );
    const protections = await tx.protectionGroup.findMany({
      where: { tradingAccountId: input.tradingAccountId, ...liveProtection },
      select: { id: true },
    });
    for (const group of protections)
      await finishProtection(
        tx,
        group.id,
        'canceled',
        input.reason,
        input.canceledAt,
      );
    // Conditional BUY watches and SELL intents reserve nothing; the same
    // fence terminalizes them.
    await cancelLiveConditionalBuysInTransaction(
      tx,
      input.tradingAccountId,
      conditionalBuyLifecycleReason(input.reason),
      input.canceledAt,
    );
    await cancelLiveConditionalSellsInTransaction(
      tx,
      input.tradingAccountId,
      conditionalBuyLifecycleReason(input.reason),
      input.canceledAt,
    );
    await cancelLiveFuturesConditionalEntriesInTransaction(
      tx,
      input.tradingAccountId,
      conditionalBuyLifecycleReason(input.reason),
      input.canceledAt,
    );
    // Reservation-free Futures stop-loss/take-profit settings, same fence;
    // then any entry plan whose entry ended above.
    await cancelLiveFuturesTpSlInTransaction(
      tx,
      input.tradingAccountId,
      conditionalBuyLifecycleReason(input.reason),
      input.canceledAt,
    );
    await endEntryTpSlPlansOfEndedEntries(
      tx,
      input.tradingAccountId,
      input.canceledAt,
    );
    return {
      canceledOrderCount,
      releasedReservationCount: canceledOrderCount,
    };
  }

  /**
   * Season-end safety net: cancels submitted limit orders belonging to ended
   * (or settled) seasons and releases their reservations, in bounded
   * batches. Idempotent and re-runnable — it re-selects open orders every
   * pass, so a crash mid-way is healed by the next run.
   */
  async cleanupEndedSeasonLimitReservations(input: {
    now: Date;
    batchSize?: number;
    isLockOwned?: () => boolean;
  }): Promise<LimitReservationCleanupResult> {
    const batchSize = input.batchSize ?? 100;
    let canceledOrderCount = 0;

    for (;;) {
      if (input.isLockOwned && !input.isLockOwned()) {
        throw new Error('Ops job lock ownership was lost.');
      }
      const batch = await this.prisma.order.findMany({
        where: {
          status: OrderStatus.submitted,
          orderType: OrderType.limit,
          tradingAccount: {
            mode: TradingAccountMode.season,
            seasonParticipant: {
              season: {
                suspendedAt: null,
                status: { in: [SeasonStatus.ended, SeasonStatus.settled] },
              },
            },
          },
        },
        select: { id: true },
        orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
        take: batchSize,
      });

      if (batch.length === 0) {
        break;
      }

      const batchIds = batch.map((row) => row.id);
      // Selection may have waited past lease loss. Once the transaction
      // starts, release + cancel completes atomically without lease checks.
      if (input.isLockOwned && !input.isLockOwned()) {
        throw new Error('Ops job lock ownership was lost.');
      }
      const batchCanceled = await this.prisma.$transaction(async (tx) => {
        // Re-lock and re-validate inside the transaction: a user cancel may
        // have raced the selection above.
        const lockedRows = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id"
          FROM "orders"
          WHERE "id" = ANY(${batchIds})
            AND "status" = 'submitted'
            AND "order_type" = 'limit'
          ORDER BY "id"
          FOR UPDATE
        `;

        let canceled = 0;
        for (const row of lockedRows) {
          const order = await tx.order.findUnique({
            where: { id: row.id },
            select: {
              id: true,
              assetId: true,
              side: true,
              tradingAccountId: true,
              tradingAccount: {
                select: {
                  id: true,
                  mode: true,
                  seasonParticipant: {
                    select: { id: true, tradingAccountId: true },
                  },
                },
              },
              currencyCode: true,
              cashWalletScope: true,
              reservedAmount: true,
              reservedQuantity: true,
            },
          });
          if (!order) continue;

          await this.releaseAndCancelLockedOrder(tx, {
            orderId: order.id,
            side: order.side,
            assetId: order.assetId,
            tradingAccountId: this.requireOrderTradingScopeForRelease(order),
            currencyCode: order.currencyCode,
            cashWalletScope: order.cashWalletScope,
            reservedAmount: order.reservedAmount,
            reservedQuantity: order.reservedQuantity,
            cancelReason: LIMIT_ORDER_CANCEL_REASONS.seasonEnded,
            canceledAt: input.now,
          });
          canceled += 1;
        }
        return canceled;
      });

      canceledOrderCount += batchCanceled;
      if (batch.length < batchSize) {
        break;
      }
    }

    if (input.isLockOwned && !input.isLockOwned())
      // @diagnosticSurface internal: Existing Ops runner records lease loss before another cleanup query.
      throw new Error('Ops job lock ownership was lost.');
    const entries = await this.prisma.futuresLimitOrder.findMany({
      where: {
        status: 'submitted',
        tradingAccount: {
          mode: 'season',
          seasonParticipant: {
            season: { suspendedAt: null, status: { in: ['ended', 'settled'] } },
          },
        },
      },
      select: {
        tradingAccountId: true,
        tradingAccount: {
          select: { seasonParticipant: { select: { id: true } } },
        },
      },
      orderBy: { id: 'asc' },
      take: batchSize,
    });
    for (const entry of entries) {
      if (input.isLockOwned && !input.isLockOwned())
        // @diagnosticSurface internal: Existing Ops runner owns lifecycle lease loss and retry.
        throw new Error('Ops job lock ownership was lost.');
      canceledOrderCount += await this.prisma.$transaction(async (tx) => {
        await lockSeasonTradingContext(tx, {
          seasonParticipantId: entry.tradingAccount.seasonParticipant!.id,
          participantWrite: true,
        });
        return cancelFuturesEntriesInTransaction(
          tx,
          entry.tradingAccountId,
          'season_ended',
          input.now,
        );
      });
    }
    // The same lifecycle cleanup also handles armed groups with no submitted
    // Order (including Futures intents). Bounded work resumes next lifecycle tick.
    const protections = await this.prisma.protectionGroup.findMany({
      where: {
        ...liveProtection,
        tradingAccount: {
          mode: 'season',
          seasonParticipant: {
            season: { suspendedAt: null, status: { in: ['ended', 'settled'] } },
          },
        },
      },
      select: {
        tradingAccountId: true,
        tradingAccount: {
          select: { seasonParticipant: { select: { id: true } } },
        },
      },
      orderBy: { id: 'asc' },
      take: batchSize,
    });
    for (const group of protections) {
      if (input.isLockOwned && !input.isLockOwned())
        // @diagnosticSurface internal: Existing Ops runner records lease loss and retries lifecycle cleanup.
        throw new Error('Ops job lock ownership was lost.');
      await this.prisma.$transaction(async (tx) => {
        await lockSeasonTradingContext(tx, {
          seasonParticipantId: group.tradingAccount.seasonParticipant!.id,
          participantWrite: true,
        });
        await this.cancelOpenLimitBuysForParticipantInTransaction(tx, {
          tradingAccountId: group.tradingAccountId,
          reason: 'season_ended',
          canceledAt: input.now,
        });
      });
    }
    // Reservation-less conditional BUY watches of ended seasons, same fence.
    const watches = await this.prisma.conditionalBuyOrder.findMany({
      where: {
        ...liveConditionalBuy,
        tradingAccount: {
          mode: 'season',
          seasonParticipant: {
            season: { suspendedAt: null, status: { in: ['ended', 'settled'] } },
          },
        },
      },
      distinct: ['tradingAccountId'],
      select: {
        tradingAccountId: true,
        tradingAccount: {
          select: { seasonParticipant: { select: { id: true } } },
        },
      },
      orderBy: { tradingAccountId: 'asc' },
      take: batchSize,
    });
    for (const watch of watches) {
      if (input.isLockOwned && !input.isLockOwned())
        // @diagnosticSurface internal: Existing Ops runner records lease loss and retries lifecycle cleanup.
        throw new Error('Ops job lock ownership was lost.');
      await this.prisma.$transaction(async (tx) => {
        await lockSeasonTradingContext(tx, {
          seasonParticipantId: watch.tradingAccount.seasonParticipant!.id,
          participantWrite: true,
        });
        await cancelLiveConditionalBuysInTransaction(
          tx,
          watch.tradingAccountId,
          'season_ended',
          input.now,
        );
      });
    }
    // Reservation-less SELL intents of ended seasons, same fence.
    const intents = await this.prisma.conditionalSellOrder.findMany({
      where: {
        ...liveConditionalSell,
        tradingAccount: {
          mode: 'season',
          seasonParticipant: {
            season: { suspendedAt: null, status: { in: ['ended', 'settled'] } },
          },
        },
      },
      distinct: ['tradingAccountId'],
      select: {
        tradingAccountId: true,
        tradingAccount: {
          select: { seasonParticipant: { select: { id: true } } },
        },
      },
      orderBy: { tradingAccountId: 'asc' },
      take: batchSize,
    });
    for (const intent of intents) {
      if (input.isLockOwned && !input.isLockOwned())
        // @diagnosticSurface internal: Existing Ops runner records lease loss and retries lifecycle cleanup.
        throw new Error('Ops job lock ownership was lost.');
      await this.prisma.$transaction(async (tx) => {
        await lockSeasonTradingContext(tx, {
          seasonParticipantId: intent.tradingAccount.seasonParticipant!.id,
          participantWrite: true,
        });
        await cancelLiveConditionalSellsInTransaction(
          tx,
          intent.tradingAccountId,
          'season_ended',
          input.now,
        );
      });
    }
    // Reservation-free Futures conditional entries of ended seasons, same fence.
    const futuresWatches = await this.prisma.futuresConditionalEntry.findMany({
      where: {
        ...liveFuturesConditionalEntry,
        tradingAccount: {
          mode: 'season',
          seasonParticipant: {
            season: { suspendedAt: null, status: { in: ['ended', 'settled'] } },
          },
        },
      },
      distinct: ['tradingAccountId'],
      select: {
        tradingAccountId: true,
        tradingAccount: {
          select: { seasonParticipant: { select: { id: true } } },
        },
      },
      orderBy: { tradingAccountId: 'asc' },
      take: batchSize,
    });
    for (const watch of futuresWatches) {
      if (input.isLockOwned && !input.isLockOwned())
        // @diagnosticSurface internal: Existing Ops runner records lease loss and retries lifecycle cleanup.
        throw new Error('Ops job lock ownership was lost.');
      await this.prisma.$transaction(async (tx) => {
        await lockSeasonTradingContext(tx, {
          seasonParticipantId: watch.tradingAccount.seasonParticipant!.id,
          participantWrite: true,
        });
        await cancelLiveFuturesConditionalEntriesInTransaction(
          tx,
          watch.tradingAccountId,
          'season_ended',
          input.now,
        );
      });
    }
    // Reservation-free Futures stop-loss/take-profit settings of ended
    // seasons, same fence.
    const tpSlSettings = await this.prisma.futuresTpSlSetting.findMany({
      where: {
        ...liveFuturesTpSl,
        tradingAccount: {
          mode: 'season',
          seasonParticipant: {
            season: { suspendedAt: null, status: { in: ['ended', 'settled'] } },
          },
        },
      },
      distinct: ['tradingAccountId'],
      select: {
        tradingAccountId: true,
        tradingAccount: {
          select: { seasonParticipant: { select: { id: true } } },
        },
      },
      orderBy: { tradingAccountId: 'asc' },
      take: batchSize,
    });
    for (const setting of tpSlSettings) {
      if (input.isLockOwned && !input.isLockOwned())
        // @diagnosticSurface internal: Existing Ops runner records lease loss and retries lifecycle cleanup.
        throw new Error('Ops job lock ownership was lost.');
      await this.prisma.$transaction(async (tx) => {
        await lockSeasonTradingContext(tx, {
          seasonParticipantId: setting.tradingAccount.seasonParticipant!.id,
          participantWrite: true,
        });
        await cancelLiveFuturesTpSlInTransaction(
          tx,
          setting.tradingAccountId,
          'season_ended',
          input.now,
        );
      });
    }
    if (canceledOrderCount > 0) {
      this.logger.log(
        JSON.stringify({
          event: 'limit_order_season_end_cleanup',
          canceledOrderCount,
        }),
      );
    }

    return {
      canceledOrderCount,
      releasedReservationCount: canceledOrderCount,
    };
  }

  /**
   * Settlement precondition input: open submitted limit-buy orders and
   * wallets still carrying a reservation for the season. Settlement must
   * not proceed while either is non-zero.
   */
  async getOpenLimitReservationSummary(seasonId: string): Promise<{
    openLimitBuyOrderCount: number;
    reservedWalletCount: number;
  }> {
    const [openLimitBuyOrderCount, reservedWalletCount] = await Promise.all([
      this.prisma.order.count({
        where: {
          status: OrderStatus.submitted,
          orderType: OrderType.limit,
          side: OrderSide.buy,
          tradingAccount: { seasonParticipant: { seasonId } },
        },
      }),
      this.prisma.cashWallet.count({
        where: {
          tradingAccount: { seasonParticipant: { seasonId } },
          reservedAmount: { gt: 0 },
        },
      }),
    ]);

    return { openLimitBuyOrderCount, reservedWalletCount };
  }

  /**
   * Shared release+cancel step. Caller must hold the order row lock and
   * have verified status === submitted. Its cash/quantity reservation is
   * released via the corresponding atomic guard, then the order is flipped
   * out of `submitted` with a guarded updateMany — so release and cancel are
   * inseparable within the transaction.
   */
  private async releaseAndCancelLockedOrder(
    tx: CancelTransactionClient,
    input: {
      orderId: string;
      side: OrderSide;
      assetId: string;
      /** VERIFIED canonical account scope. */
      tradingAccountId: string;
      currencyCode: CurrencyCode;
      cashWalletScope: WalletScope;
      reservedAmount: Prisma.Decimal | null;
      reservedQuantity: Prisma.Decimal | null;
      cancelReason: LimitOrderCancelReason;
      canceledAt: Date;
    },
  ): Promise<{
    reservedAmount: string | null;
    reservedQuantity: string | null;
  }> {
    setAdminDiagnosticContext({
      failureStage: 'order_reservation_validation',
      evidence: {
        financialGuard: {
          financialOperation:
            input.side === OrderSide.buy
              ? 'limit_buy_release'
              : 'limit_sell_release',
          guardName: 'recorded_order_reservation',
        },
      },
    });
    if (
      input.side === OrderSide.buy &&
      (!input.reservedAmount || input.reservedAmount.lte(0))
    ) {
      setAdminDiagnosticContext({
        failureStage: 'order_reservation_validation',
        evidence: {
          financialGuard: {
            financialOperation: 'limit_buy_release',
            guardName: 'recorded_order_reservation',
            reservationPresent: false,
            failureReason: 'order_reservation_missing_or_non_positive',
          },
        },
      });
      this.throwLimitOrderError(
        limitOrderErrorCodes.ORDER_RESERVATION_INCONSISTENT,
        'Submitted limit order has no recorded reservation.',
      );
    }
    if (
      input.side === OrderSide.sell &&
      (!input.reservedQuantity || input.reservedQuantity.lte(0))
    ) {
      setAdminDiagnosticContext({
        failureStage: 'order_reservation_validation',
        evidence: {
          financialGuard: {
            financialOperation: 'limit_sell_release',
            guardName: 'recorded_order_reservation',
            reservationPresent: false,
            failureReason: 'order_reservation_missing_or_non_positive',
          },
        },
      });
      this.throwLimitOrderError(
        limitOrderErrorCodes.ORDER_RESERVATION_INCONSISTENT,
        'Submitted limit sell has no recorded quantity reservation.',
      );
    }

    let releasedAmountText: string | null = null;
    let releasedQuantityText: string | null = null;
    if (input.side === OrderSide.buy) {
      setAdminDiagnosticContext({
        failureStage: 'wallet_release_lookup',
        evidence: {
          financialGuard: {
            financialOperation: 'limit_buy_release',
            guardName: 'wallet_scope',
            reservationPresent: true,
          },
        },
      });
      const wallet = await tx.cashWallet.findUnique({
        where: {
          tradingAccountId_walletScope_currencyCode: {
            walletScope: requireOrderCashWalletScope(
              input.cashWalletScope,
              input.currencyCode,
            ),
            tradingAccountId: input.tradingAccountId,
            currencyCode: input.currencyCode,
          },
        },
        select: { walletScope: true, id: true, tradingAccountId: true },
      });

      if (!wallet) {
        setAdminDiagnosticContext({
          failureStage: 'wallet_release_lookup',
          evidence: {
            financialGuard: {
              financialOperation: 'limit_buy_release',
              guardName: 'wallet_scope',
              reservationPresent: true,
              walletFound: false,
              failureReason: 'wallet_not_found',
            },
          },
        });
        this.throwLimitOrderError(
          limitOrderErrorCodes.ORDER_RESERVATION_INCONSISTENT,
          'Cash wallet for the order reservation was not found.',
        );
      }

      // Wallet scope must match the ORDER's verified account exactly before
      // any reservation is decreased: a null-scope wallet is repair-required,
      // a foreign wallet is never touched (both structured 500s).
      assertCashWalletTradingAccountScope(wallet, {
        tradingAccountId: input.tradingAccountId,
        walletScope: input.cashWalletScope,
      });

      releasedAmountText = formatDecimalScale(
        input.reservedAmount as Prisma.Decimal,
        monetaryScale,
      );

      await this.reservation.releaseLimitBuyReservation(tx, {
        walletId: wallet.id,
        walletScope: input.cashWalletScope,
        tradingAccountId: input.tradingAccountId,
        currencyCode: input.currencyCode,
        amount: releasedAmountText,
      });
    } else {
      setAdminDiagnosticContext({
        failureStage: 'position_release_lookup',
        evidence: {
          financialGuard: {
            financialOperation: 'limit_sell_release',
            guardName: 'position_scope',
            reservationPresent: true,
          },
        },
      });
      const position = await tx.position.findUnique({
        where: {
          tradingAccountId_assetId: {
            tradingAccountId: input.tradingAccountId,
            assetId: input.assetId,
          },
        },
        select: {
          id: true,
          tradingAccountId: true,
        },
      });
      if (!position || position.tradingAccountId !== input.tradingAccountId) {
        setAdminDiagnosticContext({
          failureStage: 'position_release_lookup',
          evidence: {
            financialGuard: {
              financialOperation: 'limit_sell_release',
              guardName: 'position_scope',
              reservationPresent: true,
              positionFound: !!position,
              scopeValid: position ? false : undefined,
              failureReason: !position
                ? 'position_not_found'
                : position.tradingAccountId == null
                  ? 'null_scope'
                  : 'account_scope_mismatch',
            },
          },
        });

        this.throwLimitOrderError(
          limitOrderErrorCodes.ORDER_RESERVATION_INCONSISTENT,
          'Position for the order reservation was not found or mis-scoped.',
        );
      }
      releasedQuantityText = formatDecimalScale(
        input.reservedQuantity as Prisma.Decimal,
        monetaryScale,
      );
      setAdminDiagnosticContext({
        failureStage: 'position_reservation_release',
        evidence: {
          financialGuard: {
            financialOperation: 'limit_sell_release',
            guardName: 'reserved_position_quantity',
            reservationPresent: true,
            positionFound: true,
            scopeValid: true,
          },
        },
      });
      const released = await releaseReservedPositionQuantity(tx, {
        positionId: position.id,
        tradingAccountId: input.tradingAccountId,
        assetId: input.assetId,
        quantity: releasedQuantityText,
      });
      if (released !== 1) {
        await diagnosePositionMutationFailure(tx, {
          positionId: position.id,
          tradingAccountId: input.tradingAccountId,
          assetId: input.assetId,
          currencyCode: input.currencyCode,
          quantity: input.reservedQuantity as Prisma.Decimal,
          guard: 'reserved_position_quantity',
          financialOperation: 'limit_sell_release',
          failureStage: 'position_reservation_release',
          mutationAffected: released,
        });
        this.throwLimitOrderError(
          limitOrderErrorCodes.ORDER_RESERVATION_INCONSISTENT,
          'Position reservation does not cover the order quantity.',
        );
      }
    }

    setAdminDiagnosticContext({
      failureStage: 'cancel_order_finalization',
      evidence: {
        financialGuard: {
          financialOperation: 'limit_cancel',
          guardName: 'submitted_order_in_account',
        },
      },
    });
    const flipped = await tx.order.updateMany({
      where: {
        id: input.orderId,
        tradingAccountId: input.tradingAccountId,
        status: OrderStatus.submitted,
      },
      data: {
        status: OrderStatus.canceled,
        canceledAt: input.canceledAt,
        cancelReason: input.cancelReason,
        reservationReleasedAt: input.canceledAt,
      },
    });

    if (flipped.count !== 1) {
      setAdminDiagnosticContext({
        failureStage: 'cancel_order_finalization',
        evidence: {
          financialGuard: {
            financialOperation: 'limit_cancel',
            guardName: 'submitted_order_in_account',
            mutationAffected: flipped.count,
            mutationResult: 'rejected',
            failureReason: 'order_cancel_guard_rejected',
          },
        },
      });

      this.throwLimitOrderError(
        limitOrderErrorCodes.ORDER_CANCEL_CONFLICT,
        'Order state changed while canceling.',
      );
    }

    await protectionOrderCanceled(
      tx,
      input.orderId,
      input.cancelReason,
      input.canceledAt,
    );
    // An entry that ends unfilled ends its stop-loss/take-profit plans
    // (also those of the conditional BUY that created it).
    await endEntryTpSlPlansForSpotOrder(tx, input.orderId, input.canceledAt);
    await limitOnCloseOrderCanceled(
      tx,
      input.orderId,
      input.cancelReason,
      input.canceledAt,
    );
    return {
      reservedAmount: releasedAmountText,
      reservedQuantity: releasedQuantityText,
    };
  }

  /**
   * Account-scoped cancel: the ownership lock already proved the caller owns
   * the order. The requested account must be the order's canonical account;
   * another account remains indistinguishable from an unknown order.
   */
  private assertRequestedAccountScope(
    order: {
      tradingAccountId: string | null;
      tradingAccount: {
        id: string;
        mode: TradingAccountMode;
        seasonParticipant: {
          id: string;
          tradingAccountId: string | null;
        } | null;
      } | null;
    },
    requestedTradingAccountId: string,
  ): void {
    const orderAccountId = order.tradingAccountId;

    if (
      orderAccountId === requestedTradingAccountId &&
      (!order.tradingAccount || order.tradingAccount.id !== orderAccountId)
    ) {
      this.throwScopeIntegrity(
        'TRADING_ACCOUNT_SCOPE_MISMATCH',
        'Order trading-account relation is inconsistent.',
      );
    }

    if (orderAccountId === requestedTradingAccountId) return;

    // A normal order of another account of the same user: same 404 as an
    // unknown orderId, so no other account's contents are disclosed.
    throw new HttpException(
      {
        success: false,
        error: {
          code: 'ORDER_NOT_FOUND',
          message: 'Order not found.',
        },
      },
      HttpStatus.NOT_FOUND,
    );
  }

  private throwScopeIntegrity(code: string, message: string): never {
    setAdminDiagnosticContext({
      failureStage: 'cancel_order_scope_validation',
      evidence: {
        financialScope: {
          entityType: 'order',
          check: 'canonical_account_relation',
          scopeValid: false,
          failureReason: code,
        },
      },
    });
    throw new HttpException(
      {
        success: false,
        error: { code, message },
      },
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  }

  /**
   * A release may only move the reservation of the ORDER's own account.
   * The order and its TradingAccount relation must agree. A season account
   * must still have its normal SeasonParticipant domain link.
   */
  private requireOrderTradingScopeForRelease(order: {
    tradingAccountId: string | null;
    tradingAccount: {
      id: string;
      mode: TradingAccountMode;
      seasonParticipant: { id: string; tradingAccountId: string | null } | null;
    } | null;
  }): string {
    if (!order.tradingAccountId) {
      this.throwScopeIntegrity(
        'TRADING_SCOPE_REPAIR_REQUIRED',
        'Order has no canonical trading account scope.',
      );
    }

    if (
      !order.tradingAccount ||
      order.tradingAccount.id !== order.tradingAccountId
    ) {
      this.throwScopeIntegrity(
        'TRADING_ACCOUNT_SCOPE_MISMATCH',
        'Order trading-account relation is inconsistent.',
      );
    }

    if (isStandaloneAccountMode(order.tradingAccount.mode)) {
      if (order.tradingAccount.seasonParticipant !== null) {
        this.throwScopeIntegrity(
          'TRADING_ACCOUNT_SCOPE_MISMATCH',
          'General order carries a season participant link.',
        );
      }
      return order.tradingAccountId;
    }

    if (
      !order.tradingAccount.seasonParticipant ||
      order.tradingAccountId !==
        order.tradingAccount.seasonParticipant.tradingAccountId
    ) {
      this.throwScopeIntegrity(
        'TRADING_ACCOUNT_SCOPE_MISMATCH',
        'Order is scoped to a different trading account than its participant.',
      );
    }

    return order.tradingAccountId;
  }

  private buildCancelResponse(
    order: Parameters<typeof formatOrderResponse>[0],
    execution: {
      alreadyCanceled: boolean;
      reservedAmountReleased: string | null;
      reservedQuantityReleased: string | null;
    },
  ): CancelLimitOrderResponse {
    return {
      success: true,
      data: {
        order: formatOrderResponse(order),
        execution: {
          state: 'not_executed',
          reason: 'ORDER_CANCELED_BEFORE_EXECUTION',
          message: execution.alreadyCanceled
            ? 'Order was already canceled; the reservation was released when it was first canceled.'
            : 'Limit order was canceled and its reservation was released.',
          alreadyCanceled: execution.alreadyCanceled,
          reservedAmountReleased: execution.reservedAmountReleased,
          reservedQuantityReleased: execution.reservedQuantityReleased,
        },
      },
    };
  }

  private throwLimitOrderError(
    code: LimitOrderErrorCode,
    message: string,
  ): never {
    throw new HttpException(
      {
        success: false,
        error: {
          code,
          message,
        },
      },
      limitOrderErrorHttpStatus[code],
    );
  }
}

function conditionalBuyLifecycleReason(
  reason: LimitOrderCancelReason,
): Extract<
  ConditionalBuyLifecycleReason,
  | 'season_ended'
  | 'participant_excluded'
  | 'account_reset'
  | 'account_not_tradable'
> {
  return reason === 'season_ended' ||
    reason === 'participant_excluded' ||
    reason === 'account_reset'
    ? reason
    : 'account_not_tradable';
}
