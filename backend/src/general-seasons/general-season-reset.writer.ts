import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { LimitOrderCancelService } from '../orders/limit-order-cancel.service';
import { GeneralAccountPerformanceService } from '../portfolio/general-account-performance.service';
import { MONEY_SCALE } from '../portfolio/general-performance.policy';
import { PortfolioValuationError } from '../portfolio/portfolio-valuation.policy';
import { PortfolioValuationService } from '../portfolio/portfolio-valuation.service';
import {
  throwGeneralAccountIntegrity,
  type GeneralAccountIntegrityTarget,
} from '../trading-accounts/general-account-integrity';
import { readGeneralAccountResetBlockers } from '../trading-accounts/general-account-reset-blockers';
import {
  applyGeneralAccountReset,
  readGeneralAccountResetPlan,
  resetPlanEvidence,
  resetWalletViews,
  verifyGeneralAccountReset,
  type ResetWalletView,
} from '../trading-accounts/general-account-reset-ledger';

/**
 * The season reset (docs/general-season-contract.md §7): unlike the ad reset,
 * which waits for an empty account, this one clears holdings, Futures and
 * every pending order itself, then moves the wallets to 10,000,000 KRW.
 *
 * It writes no fill, liquidation or PnL for what it clears: the reset row
 * keeps the exact prior state instead. The caller's transaction holds the
 * account row lock, so nothing can fill, be placed or be paid in between, and
 * any failure restores all of it.
 */

/** A holding or price that cannot be valued now. */
const UNVALUABLE_CODES: ReadonlySet<string> = new Set([
  'FX_RATE_UNAVAILABLE',
  'FX_RATE_STALE',
  'ASSET_PRICE_UNAVAILABLE',
  'FUTURES_MARK_UNAVAILABLE',
  'FUTURES_MARK_STALE',
]);

export function isUnvaluableNow(caught: unknown): boolean {
  return (
    caught instanceof PortfolioValuationError &&
    UNVALUABLE_CODES.has(caught.code)
  );
}

export type SeasonResetResult = {
  resetId: string;
  sequence: number;
  resetAt: Date;
  wallets: ResetWalletView[];
};

@Injectable()
export class GeneralSeasonResetWriter {
  constructor(
    private readonly performanceService: GeneralAccountPerformanceService,
    private readonly valuationService: PortfolioValuationService,
    private readonly orderCancel: LimitOrderCancelService,
  ) {}

  async write(
    tx: Prisma.TransactionClient,
    input: {
      account: GeneralAccountIntegrityTarget & { userId: string };
      seasonId: string;
      source: 'season_free' | 'season_transition';
      /** season_free only. */
      idempotencyKey: string | null;
    },
  ): Promise<SeasonResetResult> {
    const { account } = input;
    const { snapshot, state, funding } =
      await this.performanceService.requireContinuousPerformanceState({
        account,
        client: tx,
      });
    // Strictly after every stored state of the ended epoch.
    const resetAt = new Date(
      Math.max(Date.now(), snapshot.capturedAt.getTime() + 1),
    );
    const closing = await this.valueClosingEpoch(account.id, resetAt, tx);
    const cleared = await this.clearAccount(tx, account.id, resetAt);

    const blockers = await readGeneralAccountResetBlockers(tx, account.id);
    if (blockers.length > 0)
      throwGeneralAccountIntegrity(
        account.id,
        'something was still held or pending after the season reset cleared it',
      );

    const plan = await readGeneralAccountResetPlan(tx, account.id);
    const reset = await tx.generalAccountReset.create({
      data: {
        tradingAccountId: account.id,
        userId: account.userId,
        source: input.source,
        generalSeasonId: input.seasonId,
        idempotencyKey: input.idempotencyKey,
        resetAt,
        ...resetPlanEvidence(plan),
        clearedJson: cleared,
        lifetimeExternalFundingKrw:
          funding.lifetimeExternalFundingKrw.toFixed(MONEY_SCALE),
        closingTotalAssetKrw: closing?.toFixed(MONEY_SCALE) ?? null,
        closingExternalFundingKrw:
          funding.cumulativeExternalFundingKrw.toFixed(MONEY_SCALE),
        closingInvestmentPnlKrw:
          closing
            ?.sub(funding.cumulativeExternalFundingKrw)
            .toFixed(MONEY_SCALE) ?? null,
      },
      select: { id: true },
    });
    await applyGeneralAccountReset(tx, {
      account,
      resetId: reset.id,
      resetAt,
      plan,
      endedEpoch: { state, closingTotalKrw: closing },
      performanceService: this.performanceService,
    });
    await verifyGeneralAccountReset(tx, {
      account,
      resetId: reset.id,
      performanceService: this.performanceService,
    });
    return {
      resetId: reset.id,
      sequence: plan.sequence,
      resetAt,
      wallets: resetWalletViews(plan),
    };
  }

  /** The ended epoch's total, or null when it cannot be valued now. */
  private async valueClosingEpoch(
    accountId: string,
    resetAt: Date,
    tx: Prisma.TransactionClient,
  ): Promise<Prisma.Decimal | null> {
    try {
      const valuation =
        await this.valuationService.calculateTradingAccountValuation(
          accountId,
          resetAt,
          'home_live_valuation',
          tx,
        );
      return new Prisma.Decimal(valuation.totalAssetKrw);
    } catch (caught) {
      // Never blocks a reset: the row records an unknown closing instead.
      if (isUnvaluableNow(caught)) return null;
      throw caught;
    }
  }

  /**
   * Cancels everything pending (releasing its reservations), ends every open
   * Futures lifetime and Spot holding, and voids quotes issued before the
   * reset. Returns what was there, for the reset row.
   */
  private async clearAccount(
    tx: Prisma.TransactionClient,
    tradingAccountId: string,
    resetAt: Date,
  ) {
    const live = { in: ['watching' as const, 'triggered' as const] };
    const id = { id: true } as const;
    const reservedWallets = await tx.cashWallet.findMany({
      where: { tradingAccountId, reservedAmount: { gt: 0 } },
      select: { id: true, reservedAmount: true },
      orderBy: { id: 'asc' },
    });
    const orders = await tx.order.findMany({
      where: { tradingAccountId, status: 'submitted' },
      select: id,
      orderBy: { id: 'asc' },
    });
    const futuresLimitOrders = await tx.futuresLimitOrder.findMany({
      where: { tradingAccountId, status: 'submitted' },
      select: id,
      orderBy: { id: 'asc' },
    });
    const conditionalBuyOrders = await tx.conditionalBuyOrder.findMany({
      where: { tradingAccountId, status: live },
      select: id,
      orderBy: { id: 'asc' },
    });
    const conditionalSellOrders = await tx.conditionalSellOrder.findMany({
      where: { tradingAccountId, status: live },
      select: id,
      orderBy: { id: 'asc' },
    });
    const futuresConditionalEntries = await tx.futuresConditionalEntry.findMany(
      {
        where: { tradingAccountId, status: live },
        select: id,
        orderBy: { id: 'asc' },
      },
    );
    const futuresTpSlSettings = await tx.futuresTpSlSetting.findMany({
      where: { tradingAccountId, status: live },
      select: id,
      orderBy: { id: 'asc' },
    });
    const holdings = await tx.position.findMany({
      where: {
        tradingAccountId,
        OR: [{ quantity: { not: 0 } }, { reservedQuantity: { not: 0 } }],
      },
      select: {
        id: true,
        assetId: true,
        currencyCode: true,
        quantity: true,
        reservedQuantity: true,
        averageCost: true,
      },
      orderBy: { id: 'asc' },
    });
    const futures = await tx.futuresPosition.findMany({
      where: { tradingAccountId, status: 'open' },
      select: {
        id: true,
        instrumentId: true,
        direction: true,
        marginMode: true,
        leverage: true,
        quantity: true,
        averageEntryPrice: true,
        entryNotional: true,
        isolatedMargin: true,
        realizedPnl: true,
      },
      orderBy: { id: 'asc' },
    });

    await this.orderCancel.cancelOpenLimitBuysForParticipantInTransaction(tx, {
      tradingAccountId,
      reason: 'account_reset',
      canceledAt: resetAt,
    });
    await tx.futuresPosition.updateMany({
      where: { tradingAccountId, status: 'open' },
      data: {
        status: 'closed',
        quantity: 0,
        entryNotional: 0,
        isolatedMargin: 0,
        closedAt: resetAt,
      },
    });
    await tx.position.updateMany({
      where: { tradingAccountId, quantity: { not: 0 }, reservedQuantity: 0 },
      data: { quantity: 0 },
    });
    // Order, FX and wallet-transfer quotes are all `quotes` rows.
    const quotes = await tx.quote.updateMany({
      where: { tradingAccountId, status: 'active' },
      data: { status: 'canceled' },
    });

    const ids = (rows: Array<{ id: string }>) => rows.map((row) => row.id);
    return {
      reservedWallets: reservedWallets.map((wallet) => ({
        walletId: wallet.id,
        reservedAmount: wallet.reservedAmount.toFixed(MONEY_SCALE),
      })),
      positions: holdings.map((position) => ({
        positionId: position.id,
        assetId: position.assetId,
        currencyCode: position.currencyCode,
        quantity: position.quantity.toFixed(MONEY_SCALE),
        reservedQuantity: position.reservedQuantity.toFixed(MONEY_SCALE),
        averageCost: position.averageCost.toFixed(MONEY_SCALE),
      })),
      futuresPositions: futures.map((position) => ({
        positionId: position.id,
        instrumentId: position.instrumentId,
        direction: position.direction,
        marginMode: position.marginMode,
        leverage: position.leverage,
        quantity: position.quantity.toFixed(MONEY_SCALE),
        averageEntryPrice: position.averageEntryPrice.toFixed(MONEY_SCALE),
        entryNotional: position.entryNotional.toFixed(),
        isolatedMargin: position.isolatedMargin.toFixed(MONEY_SCALE),
        realizedPnl: position.realizedPnl.toFixed(MONEY_SCALE),
      })),
      canceled: {
        orders: ids(orders),
        futuresLimitOrders: ids(futuresLimitOrders),
        conditionalBuyOrders: ids(conditionalBuyOrders),
        conditionalSellOrders: ids(conditionalSellOrders),
        futuresConditionalEntries: ids(futuresConditionalEntries),
        futuresTpSlSettings: ids(futuresTpSlSettings),
        quotes: quotes.count,
      },
    } satisfies Prisma.InputJsonObject;
  }
}
