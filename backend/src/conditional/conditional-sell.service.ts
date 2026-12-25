import { assertGeneralSeasonEntered } from '../general-seasons/season-entry-gate';
import { isSeasonSuspended } from '../seasons/season-availability.policy';
import {
  conditionalMarkets,
  conditionalOffSessionMarkets,
  usConditionalOrdersSupported,
} from './conditional-markets';
import { Injectable } from '@nestjs/common';
import { createApiError } from '../common/api-error';
import { apiErrorCode } from '../common/api-error-code';
import { setAdminDiagnosticContext } from '../common/admin-diagnostics';
import { buildPagination } from '../common/pagination';
import { formatDecimalScale, monetaryScale } from '../fx/fx-decimal-policy';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { isFuturesOnlyAsset } from '../providers/binance/binance-product-catalog';
import { lockSeasonTradingContext } from '../seasons/season-trading-lock';
import { isStandaloneAccountMode } from '../trading-accounts/account-mode-policy';
import { assertBeginnerLearningAccess } from '../trading-accounts/beginner-learning-policy';
import { TradingAccountAccessService } from '../trading-accounts/trading-account-access.service';
import { OrdersService } from '../orders/orders.service';
import { assertOrderInputPolicy } from '../orders/order-input-policy';
import { isLimitOrderEnabled } from '../orders/limit-order.config';
import { readLimitOrderMatchingConfig } from '../orders/limit-order-matching.config';
import { conditionalTradable } from './conditional-policy';
import {
  conditionalPrice,
  conditionalRegistrationReference,
} from './conditional-price';
import { liveProtection } from './conditional-state';
import {
  assertConditionalSellKindEnabled,
  CONDITIONAL_SELL_MAX_ATTEMPTS,
  CONDITIONAL_SELL_MAX_LIVE_PER_ACCOUNT,
  conditionalSellEnabled,
  conditionalSellHash,
  conditionalSellKindEnabled,
  conditionalSellWindowExpired,
  findProtectionSettingConflict,
  independentTpSlEnabled,
  isConditionalSellMet,
  isRetryableConditionalSellFailure,
  conditionalSellTerms,
  parseConditionalSellBody,
  parseConditionalSellModify,
  resolveSellExecutionQuantity,
  type ConditionalSellBody,
  type ConditionalSellInput,
  type ConditionalSellIntentInput,
  type ConditionalSellModifyBody,
} from './conditional-sell-policy';
import {
  assertExpectedRevision,
  assertTermsChanged,
  evidenceFloor,
  isReplayedModification,
  modificationHash,
  notModifiable,
  parseModificationEnvelope,
  recordModification,
} from '../common/pending-order-modification';
import {
  liveConditionalSell,
  openConditionalSell,
  type ConditionalSellLifecycleReason,
} from './conditional-sell-state';

const CONDITIONAL_SELL_INCLUDE = {
  asset: {
    select: {
      id: true,
      symbol: true,
      name: true,
      market: true,
      assetType: true,
    },
  },
  order: {
    select: {
      id: true,
      orderType: true,
      status: true,
      quantity: true,
      executedQuantity: true,
      canceledQuantity: true,
      limitPrice: true,
      executedPrice: true,
      grossAmount: true,
      feeAmount: true,
      netAmount: true,
      reservedQuantity: true,
      cancelReason: true,
      assetPriceSnapshotId: true,
      limitOrderCandleEvidenceId: true,
      submittedAt: true,
      executedAt: true,
      canceledAt: true,
    },
  },
  // Only to tell a fill-time entry-plan activation (no registration price)
  // from an off-session registration (registeredOffSession).
  entryTpSlPlan: { select: { id: true } },
} as const;

type ConditionalSellRecord = Prisma.ConditionalSellOrderGetPayload<{
  include: typeof CONDITIONAL_SELL_INCLUDE;
}>;

type PositionFacts = {
  id: string;
  quantity: Prisma.Decimal;
  reservedQuantity: Prisma.Decimal;
};

type ConditionalSellListQuery = {
  limit?: string;
  offset?: string;
  assetId?: string;
  history?: string;
  /** `open` | `ended`; not combined with `history`. */
  state?: string;
  /** `condition` | `protection` (stop-loss and take-profit). */
  kind?: string;
};

/**
 * SELL intents on an open Spot holding (KRX stocks, crypto Spot): a user
 * condition, independent stop-losses and independent take-profits. None
 * reserves quantity; the live stop-losses (and, separately, take-profits) of
 * a holding target at most the holding at registration, while conditions and
 * the two families may together target more. New stop-loss/take-profit
 * settings sell at market. Once its eligible trigger is recorded, an intent submits ONE
 * ordinary market or limit SELL through OrdersService, sized there and then
 * to min(target, holding − other orders' reservations). Lifecycle
 * authorization uses the existing Season → Account → Participant / General
 * Account fence; the created Order is settled entirely by existing cores
 * (market execute or the limit matcher).
 */
@Injectable()
export class ConditionalSellService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: TradingAccountAccessService,
    private readonly orders: OrdersService,
  ) {}

  async create(
    userId: string | undefined,
    accountId: string,
    body: ConditionalSellBody,
  ) {
    this.user(userId);
    const input = parseConditionalSellBody(body);
    const hash = conditionalSellHash(input);
    await this.access.getOwnedAccountOrThrow(userId, accountId);
    return this.prisma.$transaction(async (tx) => {
      await this.lockAccount(tx, accountId, userId);
      const committed = await tx.conditionalSellOrder.findMany({
        where: {
          tradingAccountId: accountId,
          idempotencyKey: input.idempotencyKey,
        },
        include: CONDITIONAL_SELL_INCLUDE,
        orderBy: { kind: 'asc' },
      });
      if (committed.length) {
        if (committed.some((row) => row.requestHash !== hash))
          throw createApiError(
            'CONDITIONAL_IDEMPOTENCY_CONFLICT',
            'The command differs from the committed request.',
            409,
          );
        return this.response(accountId, committed, true, null);
      }
      for (const intent of input.intents)
        assertConditionalSellKindEnabled(intent.kind);
      if (
        input.intents.some((intent) => intent.executionType === 'limit') &&
        (!isLimitOrderEnabled() ||
          !readLimitOrderMatchingConfig().matchingEnabled)
      )
        throw createApiError(
          'CONDITIONAL_LIMIT_UNAVAILABLE',
          'Spot Limit registration and matching must be available.',
          409,
        );
      const now = await this.now(tx);
      const account = await this.access.getOwnedAccountOrThrow(
        userId,
        accountId,
        tx,
      );
      if (!conditionalTradable(account, now))
        throw createApiError(
          'CONDITIONAL_ACCOUNT_NOT_TRADABLE',
          'The account trading window ended.',
          409,
        );
      await assertGeneralSeasonEntered(tx, account);
      const asset = await this.sellAsset(tx, input);
      // Registering automation is an advanced action on a beginner account;
      // the resulting SELL itself stays risk reduction. A crypto stop-loss/
      // take-profit is the TP/SL practice (QUEST 04), opened at the same step
      // as the whole-position protection it replaces there; a user condition
      // and every other market keep full trading access.
      await assertBeginnerLearningAccess(
        tx,
        account,
        input.intents[0].kind !== 'condition' && asset.assetType === 'crypto'
          ? 'spotProtection'
          : 'allTrading',
      );
      const live = await tx.conditionalSellOrder.count({
        where: { tradingAccountId: accountId, ...liveConditionalSell },
      });
      if (live + input.intents.length > CONDITIONAL_SELL_MAX_LIVE_PER_ACCOUNT)
        throw createApiError(
          'CONDITIONAL_SELL_LIMIT_EXCEEDED',
          'Too many active conditional sell orders.',
          409,
        );
      // Whole-position OCO protection and independent SELL intents never
      // share a holding: an OCO child sells and reserves the whole position.
      const protection = await tx.protectionGroup.count({
        where: {
          tradingAccountId: accountId,
          assetId: asset.id,
          domain: 'spot',
          ...liveProtection,
        },
      });
      if (protection)
        throw createApiError(
          'PROTECTION_CONFLICT',
          'Cancel the existing TP/SL protection before adding sell conditions.',
          409,
        );
      // Every writer of the holding quantity takes the same fence, so this
      // read is the holding the intents are registered against.
      const position = await tx.position.findUnique({
        where: {
          tradingAccountId_assetId: {
            tradingAccountId: accountId,
            assetId: asset.id,
          },
        },
        select: { id: true, quantity: true, reservedQuantity: true },
      });
      if (!position || position.quantity.lte(0))
        throw createApiError(
          'CONDITIONAL_SELL_POSITION_UNAVAILABLE',
          'An open position is required.',
          409,
        );
      // Each target is checked alone: a condition and the stop-loss and
      // take-profit families may together add up to more than this.
      if (input.intents.some((intent) => intent.quantity.gt(position.quantity)))
        throw createApiError(
          'CONDITIONAL_SELL_QUANTITY_EXCEEDS_HOLDING',
          'The quantity exceeds the current holding.',
          409,
        );
      // Within one stop-loss or take-profit family the live targets stay
      // within the holding and use distinct prices (same fence as every
      // registration of this account, so concurrent creates serialize here).
      const protectionKinds = input.intents
        .map((intent) => intent.kind)
        .filter((kind) => kind !== 'condition');
      if (protectionKinds.length) {
        const conflict = findProtectionSettingConflict({
          intents: input.intents,
          live: await tx.conditionalSellOrder.findMany({
            where: {
              tradingAccountId: accountId,
              assetId: asset.id,
              positionId: position.id,
              kind: { in: protectionKinds },
              ...liveConditionalSell,
            },
            select: { kind: true, triggerPrice: true, quantity: true },
          }),
          holding: position.quantity,
        });
        if (conflict === 'duplicate_price')
          throw createApiError(
            'CONDITIONAL_SELL_DUPLICATE_PRICE',
            'An active setting of the same kind already uses this price.',
            409,
          );
        if (conflict === 'total_exceeds_holding')
          throw createApiError(
            'CONDITIONAL_SELL_TOTAL_EXCEEDS_HOLDING',
            'Active settings of the same kind would exceed the current holding.',
            409,
          );
      }
      const price = await this.sellReference(
        tx,
        accountId,
        asset,
        input.intents,
        now,
        'CONDITIONAL_SELL_CREATE',
      );
      const rows: ConditionalSellRecord[] = [];
      for (const intent of input.intents)
        rows.push(
          await tx.conditionalSellOrder.create({
            data: {
              tradingAccountId: accountId,
              assetId: asset.id,
              positionId: position.id,
              kind: intent.kind,
              triggerCondition: intent.triggerCondition,
              triggerPrice: intent.triggerPrice,
              executionType: intent.executionType,
              limitPrice: intent.limitPrice,
              quantity: intent.quantity,
              currencyCode: asset.settlementCurrency,
              // Null exactly for an off-session registration (no price referenced).
              registrationSnapshotId: price === 'off_session' ? null : price.id,
              idempotencyKey: input.idempotencyKey,
              requestHash: hash,
              createdAt: now,
            },
            include: CONDITIONAL_SELL_INCLUDE,
          }),
        );
      if (!conditionalTradable(account, await this.now(tx)))
        throw createApiError(
          'CONDITIONAL_ACCOUNT_NOT_TRADABLE',
          'The account trading window ended.',
          409,
        );
      return this.response(accountId, rows, false, position);
    });
  }

  /**
   * 설정 변경 (docs/pending-order-modification-contract.md) of one watching
   * SELL intent, in place under the trigger's fence (account, then the row).
   * Its kind and holding stay; the new terms meet every registration rule —
   * stop-loss/take-profit still execute at market, and the per-kind totals and
   * distinct prices are checked against the OTHER live settings of the
   * holding. Nothing is reserved while watching, so nothing is released or
   * reserved here; the evidence floor moves to the change.
   */
  async modify(
    userId: string | undefined,
    accountId: string,
    id: string,
    body: ConditionalSellModifyBody,
  ) {
    this.user(userId);
    const envelope = parseModificationEnvelope(body);
    await this.access.getOwnedAccountOrThrow(userId, accountId);
    return this.prisma.$transaction(async (tx) => {
      await this.lockAccount(tx, accountId, userId);
      await tx.$queryRaw`SELECT "id" FROM "conditional_sell_orders" WHERE "id" = ${id} AND "trading_account_id" = ${accountId} FOR UPDATE`;
      const row = await tx.conditionalSellOrder.findFirst({
        where: { id, tradingAccountId: accountId },
        include: CONDITIONAL_SELL_INCLUDE,
      });
      if (!row)
        throw createApiError(
          'CONDITIONAL_SELL_NOT_FOUND',
          'Conditional order not found.',
          404,
        );
      const input = parseConditionalSellModify(
        body,
        row,
        envelope.idempotencyKey,
      );
      const intent = input.intents[0];
      const terms = conditionalSellTerms(intent);
      const requestHash = modificationHash(
        'conditional_sell',
        id,
        envelope.expectedRevision,
        terms,
      );
      if (
        await isReplayedModification(tx, {
          accountId,
          target: 'conditional_sell',
          targetId: id,
          idempotencyKey: envelope.idempotencyKey,
          requestHash,
        })
      )
        return this.single(accountId, row, true);
      if (row.status !== 'watching') notModifiable();
      assertExpectedRevision(row.revision, envelope.expectedRevision);
      const before = conditionalSellTerms(row);
      assertTermsChanged(before, terms);
      assertConditionalSellKindEnabled(intent.kind);
      if (
        intent.executionType === 'limit' &&
        (!isLimitOrderEnabled() ||
          !readLimitOrderMatchingConfig().matchingEnabled)
      )
        throw createApiError(
          'CONDITIONAL_LIMIT_UNAVAILABLE',
          'Spot Limit registration and matching must be available.',
          409,
        );
      const now = await this.now(tx);
      const account = await this.access.getOwnedAccountOrThrow(
        userId,
        accountId,
        tx,
      );
      if (!conditionalTradable(account, now))
        throw createApiError(
          'CONDITIONAL_ACCOUNT_NOT_TRADABLE',
          'The account trading window ended.',
          409,
        );
      await assertGeneralSeasonEntered(tx, account);
      const asset = await this.sellAsset(tx, input);
      await assertBeginnerLearningAccess(
        tx,
        account,
        intent.kind !== 'condition' && asset.assetType === 'crypto'
          ? 'spotProtection'
          : 'allTrading',
      );
      // The holding the intent was registered against (a flat holding ends
      // its live intents, so a watching row's position is the current one).
      const position = await tx.position.findUnique({
        where: {
          tradingAccountId_assetId: {
            tradingAccountId: accountId,
            assetId: asset.id,
          },
        },
        select: { id: true, quantity: true, reservedQuantity: true },
      });
      if (
        !position ||
        position.quantity.lte(0) ||
        position.id !== row.positionId
      )
        throw createApiError(
          'CONDITIONAL_SELL_POSITION_UNAVAILABLE',
          'An open position is required.',
          409,
        );
      if (intent.quantity.gt(position.quantity))
        throw createApiError(
          'CONDITIONAL_SELL_QUANTITY_EXCEEDS_HOLDING',
          'The quantity exceeds the current holding.',
          409,
        );
      if (intent.kind !== 'condition') {
        const conflict = findProtectionSettingConflict({
          intents: [intent],
          live: await tx.conditionalSellOrder.findMany({
            where: {
              tradingAccountId: accountId,
              assetId: asset.id,
              positionId: position.id,
              kind: intent.kind,
              id: { not: id },
              ...liveConditionalSell,
            },
            select: { kind: true, triggerPrice: true, quantity: true },
          }),
          holding: position.quantity,
        });
        if (conflict === 'duplicate_price')
          throw createApiError(
            'CONDITIONAL_SELL_DUPLICATE_PRICE',
            'An active setting of the same kind already uses this price.',
            409,
          );
        if (conflict === 'total_exceeds_holding')
          throw createApiError(
            'CONDITIONAL_SELL_TOTAL_EXCEEDS_HOLDING',
            'Active settings of the same kind would exceed the current holding.',
            409,
          );
      }
      const price = await this.sellReference(
        tx,
        accountId,
        asset,
        [intent],
        now,
        'CONDITIONAL_SELL_MODIFY',
      );
      const updated = await tx.conditionalSellOrder.update({
        where: { id },
        data: {
          triggerCondition: intent.triggerCondition,
          triggerPrice: intent.triggerPrice,
          executionType: intent.executionType,
          limitPrice: intent.limitPrice,
          quantity: intent.quantity,
          registrationSnapshotId: price === 'off_session' ? null : price.id,
          revisedAt: now,
          revision: { increment: 1 },
        },
        include: CONDITIONAL_SELL_INCLUDE,
      });
      await recordModification(tx, {
        accountId,
        target: 'conditional_sell',
        targetId: id,
        idempotencyKey: envelope.idempotencyKey,
        requestHash,
        revision: updated.revision,
        before,
        after: terms,
        at: now,
      });
      return this.single(
        accountId,
        updated,
        false,
        new Map([[asset.id, position]]),
      );
    });
  }

  async cancel(userId: string | undefined, accountId: string, id: string) {
    this.user(userId);
    await this.access.getOwnedAccountOrThrow(userId, accountId);
    return this.prisma.$transaction(async (tx) => {
      await this.lockAccount(tx, accountId, userId);
      await tx.$queryRaw`SELECT "id" FROM "conditional_sell_orders" WHERE "id" = ${id} AND "trading_account_id" = ${accountId} FOR UPDATE`;
      const row = await tx.conditionalSellOrder.findFirst({
        where: { id, tradingAccountId: accountId },
        include: CONDITIONAL_SELL_INCLUDE,
      });
      if (!row)
        throw createApiError(
          'CONDITIONAL_SELL_NOT_FOUND',
          'Conditional order not found.',
          404,
        );
      if (row.status === 'ordered')
        throw createApiError(
          'CONDITIONAL_SELL_ALREADY_ORDERED',
          'The order was already submitted; manage it as an ordinary order.',
          409,
        );
      if (row.status === 'watching' || row.status === 'triggered') {
        const now = await this.now(tx);
        const updated = await tx.conditionalSellOrder.update({
          where: { id },
          data: {
            status: 'canceled',
            terminalReason: 'user_canceled',
            endedAt: now,
          },
          include: CONDITIONAL_SELL_INCLUDE,
        });
        return this.single(accountId, updated, false);
      }
      return this.single(accountId, row, true);
    });
  }

  async get(userId: string | undefined, accountId: string, id: string) {
    this.user(userId);
    await this.access.getOwnedAccountOrThrow(userId, accountId);
    const row = await this.prisma.conditionalSellOrder.findFirst({
      where: { id, tradingAccountId: accountId },
      include: CONDITIONAL_SELL_INCLUDE,
    });
    if (!row)
      throw createApiError(
        'CONDITIONAL_SELL_NOT_FOUND',
        'Conditional order not found.',
        404,
      );
    const positions = await this.positions(accountId, [row]);
    return this.single(accountId, row, false, positions);
  }

  async list(
    userId: string | undefined,
    accountId: string,
    query: ConditionalSellListQuery,
  ) {
    this.user(userId);
    const account = await this.access.getOwnedAccountOrThrow(userId, accountId);
    const limit = Number(query.limit ?? 30),
      offset = Number(query.offset ?? 0);
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100 ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset > 100000 ||
      (query.history !== undefined &&
        !['true', 'false'].includes(query.history)) ||
      (query.state !== undefined &&
        (!['open', 'ended'].includes(query.state) ||
          query.history !== undefined)) ||
      (query.kind !== undefined &&
        !['condition', 'protection'].includes(query.kind))
    )
      throw createApiError('INVALID_PAGINATION', 'Invalid history query.', 400);
    const where: Prisma.ConditionalSellOrderWhereInput = {
      tradingAccountId: accountId,
      ...(query.assetId ? { assetId: query.assetId } : {}),
      ...(query.kind === 'condition'
        ? { kind: 'condition' }
        : query.kind === 'protection'
          ? { kind: { in: ['stop_loss', 'take_profit'] } }
          : {}),
      ...(query.state === 'open'
        ? openConditionalSell
        : query.state === 'ended'
          ? { NOT: openConditionalSell }
          : query.history === 'true'
            ? {}
            : liveConditionalSell),
    };
    const [rows, total, clock] = await Promise.all([
      this.prisma.conditionalSellOrder.findMany({
        where,
        include: CONDITIONAL_SELL_INCLUDE,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: offset,
        take: limit,
      }),
      this.prisma.conditionalSellOrder.count({ where }),
      this.now(this.prisma),
    ]);
    const positions = await this.positions(accountId, rows);
    const tradable = conditionalTradable(account, clock);
    const canUseLimit =
      isLimitOrderEnabled() && readLimitOrderMatchingConfig().matchingEnabled;
    const conditionEnabled = conditionalSellEnabled();
    const protectionEnabled = independentTpSlEnabled();
    return {
      success: true as const,
      data: {
        tradingAccountId: accountId,
        capabilities: {
          enabled: conditionEnabled || protectionEnabled,
          condition: {
            enabled: conditionEnabled,
            canCreate: conditionEnabled && tradable,
            canUseLimit: conditionEnabled && canUseLimit,
            // Additive (2026-10-18): stock markets where a condition may also
            // be registered while the market is closed, with a chosen
            // direction. Stop-loss/take-profit settings list theirs below.
            offSessionMarkets: conditionalOffSessionMarkets(),
          },
          protection: {
            enabled: protectionEnabled,
            canCreate: protectionEnabled && tradable,
            // New stop-loss/take-profit settings execute at market only.
            canUseLimit: false,
            // Additive (2026-11-07): stock markets where a stop-loss/
            // take-profit may also be registered or changed while the market
            // is closed (watched from the next regular session).
            offSessionMarkets: conditionalOffSessionMarkets(),
          },
          canCancel: true,
          markets: conditionalMarkets(),
          maxLivePerAccount: CONDITIONAL_SELL_MAX_LIVE_PER_ACCOUNT,
        },
        conditionalOrders: rows.map((row) =>
          presentConditionalSell(row, positions),
        ),
        pagination: buildPagination({
          limit,
          offset,
          total,
          returned: rows.length,
        }),
      },
    };
  }

  /**
   * Worker step for one intent. Trigger evidence commits under the lifecycle
   * fence before any order attempt; the attempt itself runs through the
   * ordinary quote/create core with no lock held here.
   */
  async evaluate(id: string): Promise<{ state: string }> {
    const target = await this.prisma.conditionalSellOrder.findUnique({
      where: { id },
      select: {
        tradingAccountId: true,
        tradingAccount: { select: { userId: true } },
      },
    });
    if (!target) return { state: 'terminal' };
    const accountId = target.tradingAccountId,
      userId = target.tradingAccount.userId;
    const decision = await this.prisma.$transaction(async (tx) => {
      await this.lockAccount(tx, accountId, userId);
      await tx.$queryRaw`SELECT "id" FROM "conditional_sell_orders" WHERE "id" = ${id} FOR UPDATE`;
      const row = await tx.conditionalSellOrder.findUnique({
        where: { id },
        include: { asset: true },
      });
      if (!row || (row.status !== 'watching' && row.status !== 'triggered'))
        return { state: 'terminal' };
      const now = await this.now(tx);
      const account = await this.access.getOwnedAccountOrThrow(
        userId,
        accountId,
        tx,
      );
      if (
        account.mode === 'season' &&
        account.seasonParticipant &&
        isSeasonSuspended(account.seasonParticipant.season, now)
      )
        return { state: 'paused' };
      if (!conditionalTradable(account, now)) {
        await this.terminate(
          tx,
          id,
          'canceled',
          isStandaloneAccountMode(account.mode)
            ? 'account_not_tradable'
            : account.seasonParticipant?.participantStatus === 'excluded'
              ? 'participant_excluded'
              : 'season_ended',
          now,
        );
        return { state: 'lifecycle_canceled' };
      }
      if (!row.asset.isActive || isFuturesOnlyAsset(row.asset)) {
        await this.terminate(tx, id, 'canceled', 'asset_not_tradable', now);
        return { state: 'lifecycle_canceled' };
      }
      // Safety net: the flat-making SELL already ended the intent in its
      // own transaction; a holding gone by other means ends it here.
      const position = await tx.position.findUnique({
        where: {
          tradingAccountId_assetId: {
            tradingAccountId: accountId,
            assetId: row.assetId,
          },
        },
        select: { id: true, quantity: true },
      });
      if (
        !position ||
        position.id !== row.positionId ||
        position.quantity.lte(0)
      ) {
        await this.terminate(tx, id, 'canceled', 'position_closed', now);
        return { state: 'position_closed' };
      }
      const enabled = conditionalSellKindEnabled(row.kind);
      if (row.status === 'triggered') {
        if (
          !row.triggeredAt ||
          conditionalSellWindowExpired(row.triggeredAt, now) ||
          row.attemptCount >= CONDITIONAL_SELL_MAX_ATTEMPTS
        ) {
          await this.terminate(
            tx,
            id,
            'failed',
            'execution_window_expired',
            now,
            row.failureCode ?? 'CONDITIONAL_SELL_EXECUTION_WINDOW_EXPIRED',
          );
          return { state: 'failed' };
        }
        return enabled ? { state: 'execute' } : { state: 'disabled' };
      }
      if (!enabled) return { state: 'disabled' };
      const price = await conditionalPrice(tx, row.asset, 'spot', now);
      if (!price) return { state: 'price_unavailable' };
      // Only evidence of a trade after registration may trigger the intent.
      if (price.effectiveAt < evidenceFloor(row, row.createdAt))
        return { state: 'awaiting_price' };
      if (
        !isConditionalSellMet(
          row.triggerCondition,
          price.price,
          row.triggerPrice,
        )
      )
        return { state: 'watching' };
      await tx.conditionalSellOrder.update({
        where: { id },
        data: {
          status: 'triggered',
          triggeredAt: now,
          triggerSnapshotId: price.id,
          triggerEvidenceJson: {
            assetId: row.assetId,
            symbol: row.asset.symbol,
            kind: row.kind,
            positionId: row.positionId,
            triggerCondition: row.triggerCondition,
            triggerPrice: row.triggerPrice.toFixed(8),
            price: price.price.toFixed(8),
            currencyCode: price.currencyCode,
            priceBasis: price.kind,
            sourceType: price.sourceType,
            sourceName: price.sourceName,
            effectiveAt: price.effectiveAt.toISOString(),
            capturedAt: price.capturedAt.toISOString(),
            snapshotId: price.id,
          },
        },
      });
      return { state: 'triggered' };
    });
    if (decision.state !== 'triggered' && decision.state !== 'execute')
      return decision;
    try {
      const created = await this.orders.executeConditionalSell(
        userId,
        accountId,
        id,
      );
      return { state: created ? 'ordered' : 'terminal' };
    } catch (error) {
      const code = apiErrorCode(error, 'CONDITIONAL_SELL_EXECUTION_FAILED');
      await this.recordAttemptFailure(id, accountId, userId, code);
      return { state: code };
    }
  }

  private async recordAttemptFailure(
    id: string,
    accountId: string,
    userId: string,
    code: string,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await this.lockAccount(tx, accountId, userId);
      await tx.$queryRaw`SELECT "id" FROM "conditional_sell_orders" WHERE "id" = ${id} FOR UPDATE`;
      const row = await tx.conditionalSellOrder.findUnique({ where: { id } });
      if (row?.status !== 'triggered' || !row.triggeredAt) return;
      const now = await this.now(tx);
      const attempts = row.attemptCount + 1;
      const terminal =
        !isRetryableConditionalSellFailure(code) ||
        attempts >= CONDITIONAL_SELL_MAX_ATTEMPTS ||
        conditionalSellWindowExpired(row.triggeredAt, now);
      // The create refused a trigger past its window: the same end as the
      // evaluation pre-check, keeping an earlier attempt's root cause.
      const windowExpired =
        code === 'CONDITIONAL_SELL_EXECUTION_WINDOW_EXPIRED';
      await tx.conditionalSellOrder.update({
        where: { id },
        data: {
          attemptCount: attempts,
          lastAttemptAt: now,
          failureCode: windowExpired ? (row.failureCode ?? code) : code,
          ...(terminal
            ? {
                status: 'failed',
                terminalReason: windowExpired
                  ? 'execution_window_expired'
                  : code === 'CONDITIONAL_SELL_QUANTITY_UNAVAILABLE'
                    ? 'quantity_unavailable'
                    : 'execution_failed',
                endedAt: now,
              }
            : {}),
        },
      });
    });
  }

  private async terminate(
    tx: Prisma.TransactionClient,
    id: string,
    status: 'canceled' | 'failed',
    reason: ConditionalSellLifecycleReason | 'execution_window_expired',
    now: Date,
    failureCode?: string,
  ) {
    await tx.conditionalSellOrder.updateMany({
      where: { id, ...liveConditionalSell },
      data: {
        status,
        terminalReason: reason,
        endedAt: now,
        ...(failureCode ? { failureCode } : {}),
      },
    });
  }

  /** Current holding facts for the live rows (display only, never money). */
  private async positions(
    accountId: string,
    rows: Array<Pick<ConditionalSellRecord, 'assetId' | 'status'>>,
    client: Pick<Prisma.TransactionClient, 'position'> = this.prisma,
  ) {
    const assetIds = [
      ...new Set(
        rows
          .filter(
            (row) => row.status === 'watching' || row.status === 'triggered',
          )
          .map((row) => row.assetId),
      ),
    ];
    if (!assetIds.length) return new Map<string, PositionFacts>();
    const positions = await client.position.findMany({
      where: { tradingAccountId: accountId, assetId: { in: assetIds } },
      select: {
        id: true,
        assetId: true,
        quantity: true,
        reservedQuantity: true,
      },
    });
    return new Map(positions.map((row) => [row.assetId, row]));
  }

  private response(
    accountId: string,
    rows: ConditionalSellRecord[],
    duplicate: boolean,
    position: PositionFacts | null,
  ) {
    const positions = new Map<string, PositionFacts>();
    if (position && rows[0]) positions.set(rows[0].assetId, position);
    return {
      success: true as const,
      data: {
        tradingAccountId: accountId,
        conditionalOrders: rows.map((row) =>
          presentConditionalSell(row, positions),
        ),
        duplicate,
      },
    };
  }

  private single(
    accountId: string,
    row: ConditionalSellRecord,
    duplicate: boolean,
    positions = new Map<string, PositionFacts>(),
  ) {
    return {
      success: true as const,
      data: {
        tradingAccountId: accountId,
        conditionalOrder: presentConditionalSell(row, positions),
        duplicate,
      },
    };
  }

  /** A SELL intent's asset rules, for a registration and a change alike. */
  private async sellAsset(
    tx: Prisma.TransactionClient,
    input: Pick<ConditionalSellInput, 'assetId' | 'currencyCode' | 'intents'>,
  ) {
    const asset = await tx.asset.findUnique({
      where: { id: input.assetId },
    });
    if (!asset)
      throw createApiError('ASSET_NOT_FOUND', 'Asset not found.', 404);
    if (!asset.isActive || isFuturesOnlyAsset(asset))
      throw createApiError(
        'ASSET_NOT_TRADABLE',
        'Asset is not a Spot product.',
        400,
      );
    // US stocks need the approved US price source (Tiingo, 2026-10-17).
    if (asset.assetType === 'us_stock' && !usConditionalOrdersSupported())
      throw createApiError(
        'CONDITIONAL_SELL_MARKET_NOT_SUPPORTED',
        'Conditional sell orders are not available for this market.',
        409,
      );
    if (input.currencyCode && input.currencyCode !== asset.settlementCurrency)
      throw createApiError(
        'ASSET_CURRENCY_MISMATCH',
        'currencyCode must match asset settlementCurrency.',
        400,
      );
    for (const intent of input.intents)
      assertOrderInputPolicy({
        assetType: asset.assetType,
        side: 'sell',
        orderType: intent.executionType,
        quantity: intent.quantity,
        amount: null,
      });
    return asset;
  }

  /**
   * The price intents are registered against. On a confirmed-closed stock
   * market a user condition (2026-10-18) and, since 2026-11-07, a stock
   * stop-loss/take-profit register without a price: a condition keeps its
   * direction as sent, a stop-loss/take-profit its fixed one (이하/이상), and
   * every one is watched from the next regular session only — evaluation
   * reads no closed market and no evidence older than the registration (or
   * the change), so an opening gap triggers on the first eligible price. A
   * crypto Spot stop-loss/take-profit keeps requiring fresh evidence; an
   * undecidable session refuses (MARKET_CALENDAR_UNAVAILABLE) and a price
   * failure during the session stays CONDITIONAL_PRICE_UNAVAILABLE. No
   * intent may already be met against a referenced price.
   */
  private async sellReference(
    tx: Prisma.TransactionClient,
    accountId: string,
    asset: Awaited<ReturnType<ConditionalSellService['sellAsset']>>,
    intents: ConditionalSellIntentInput[],
    now: Date,
    operation: 'CONDITIONAL_SELL_CREATE' | 'CONDITIONAL_SELL_MODIFY',
  ) {
    const offSessionAllowed =
      intents.every((intent) => intent.kind === 'condition') ||
      asset.assetType === 'domestic_stock' ||
      asset.assetType === 'us_stock';
    const price = offSessionAllowed
      ? await conditionalRegistrationReference(tx, asset, now)
      : await conditionalPrice(tx, asset, 'spot', now);
    if (!price) {
      setAdminDiagnosticContext({
        domain: 'CONDITIONAL',
        operation,
        failureStage: 'conditional_registration_price_selection',
        entities: { tradingAccountId: accountId, assetId: asset.id },
        evidence: {
          evaluationState: 'reference_unavailable',
          priceEvidenceAvailable: false,
        },
      });
      throw createApiError(
        'CONDITIONAL_PRICE_UNAVAILABLE',
        'A fresh eligible reference price is required.',
        409,
      );
    }
    if (
      price !== 'off_session' &&
      intents.some((intent) =>
        isConditionalSellMet(
          intent.triggerCondition,
          price.price,
          intent.triggerPrice,
        ),
      )
    )
      throw createApiError(
        'CONDITIONAL_SELL_ALREADY_MET',
        'The current price already meets this condition.',
        409,
      );
    return price;
  }

  private user(userId: string | undefined): asserts userId is string {
    if (!userId) throw createApiError('UNAUTHORIZED', 'Unauthorized', 401);
  }

  /** Existing financial writer fence (same as protection commands). */
  private async lockAccount(
    tx: Prisma.TransactionClient,
    accountId: string,
    userId: string,
  ) {
    const account = await this.access.getOwnedAccountOrThrow(
      userId,
      accountId,
      tx,
    );
    if (account.mode === 'season')
      await lockSeasonTradingContext(tx, {
        seasonParticipantId: account.seasonParticipant!.id,
        userId,
        participantWrite: true,
      });
    else
      await tx.$queryRaw`SELECT id FROM trading_accounts WHERE id = ${accountId} AND user_id = ${userId} FOR UPDATE`;
  }

  private async now(client: Pick<Prisma.TransactionClient, '$queryRaw'>) {
    const [row] = await client.$queryRaw<
      Array<{ now: Date }>
    >`SELECT clock_timestamp() AS now`;
    return row.now;
  }
}

/**
 * Intent state is distinct from the actual Order's execution state: `filled`
 * exists only when the linked Order executed. `quantity` is the user's
 * target; `order.quantity` is what was really submitted (it may be smaller:
 * other orders held part of the holding), and `order.executedQuantity` what
 * really filled. `position` (live rows only) is the current holding and what
 * a trigger now would size to — informational, the order core decides.
 */
export function presentConditionalSell(
  row: ConditionalSellRecord,
  positions: Map<string, PositionFacts>,
) {
  const order = row.order;
  const money = (value: Prisma.Decimal | null) =>
    value ? formatDecimalScale(value, monetaryScale) : null;
  const live = row.status === 'watching' || row.status === 'triggered';
  const position = live ? positions.get(row.assetId) : undefined;
  const sizing =
    position && position.id === row.positionId
      ? resolveSellExecutionQuantity({
          target: row.quantity,
          holding: position.quantity,
          reserved: position.reservedQuantity,
          assetType: row.asset.assetType,
          orderType: row.executionType,
        })
      : null;
  return {
    id: row.id,
    assetId: row.assetId,
    asset: row.asset,
    side: 'sell' as const,
    kind: row.kind,
    positionId: row.positionId,
    triggerCondition: row.triggerCondition,
    triggerPrice: formatDecimalScale(row.triggerPrice, monetaryScale),
    executionType: row.executionType,
    limitPrice: money(row.limitPrice),
    quantity: formatDecimalScale(row.quantity, monetaryScale),
    currencyCode: row.currencyCode,
    status: row.status,
    state:
      row.status !== 'ordered'
        ? row.status
        : order?.status === 'executed'
          ? 'filled'
          : order?.status === 'submitted'
            ? 'order_pending'
            : order?.status === 'canceled'
              ? 'order_canceled'
              : 'order_rejected',
    // Registered (or last changed) while its stock market was closed, no
    // price referenced: watching starts in the next regular session. A
    // condition (2026-10-18) or a stock stop-loss/take-profit (2026-11-07).
    // Settings an entry plan activated at its fill have no registration
    // price either; they count only once changed off-session.
    registeredOffSession:
      row.registrationSnapshotId === null &&
      (row.kind === 'condition' ||
        row.entryTpSlPlan === null ||
        row.revisedAt !== null),
    position:
      position && sizing
        ? {
            holdingQuantity: money(position.quantity),
            reservedQuantity: money(position.reservedQuantity),
            availableQuantity: money(sizing.available),
            executableQuantity: money(sizing.quantity),
          }
        : null,
    executionAvailableQuantity: money(row.executionAvailableQuantity),
    quantityLimited: !!order && order.quantity.lt(row.quantity),
    trigger: row.triggeredAt
      ? {
          triggeredAt: row.triggeredAt.toISOString(),
          snapshotId: row.triggerSnapshotId,
          evidence: row.triggerEvidenceJson,
        }
      : null,
    order: order
      ? {
          orderId: order.id,
          orderType: order.orderType,
          status: order.status,
          quantity: formatDecimalScale(order.quantity, monetaryScale),
          executedQuantity: money(order.executedQuantity),
          canceledQuantity: money(order.canceledQuantity),
          limitPrice: money(order.limitPrice),
          executedPrice: money(order.executedPrice),
          grossAmount: money(order.grossAmount),
          feeAmount: money(order.feeAmount),
          netAmount: money(order.netAmount),
          reservedQuantity: money(order.reservedQuantity),
          cancelReason: order.cancelReason,
          assetPriceSnapshotId: order.assetPriceSnapshotId,
          limitOrderCandleEvidenceId: order.limitOrderCandleEvidenceId,
          submittedAt: order.submittedAt.toISOString(),
          executedAt: order.executedAt?.toISOString() ?? null,
          canceledAt: order.canceledAt?.toISOString() ?? null,
        }
      : null,
    attemptCount: row.attemptCount,
    lastAttemptAt: row.lastAttemptAt?.toISOString() ?? null,
    failureCode: row.failureCode,
    terminalReason: row.terminalReason,
    createdAt: row.createdAt.toISOString(),
    // 설정 변경: the revision a change names, and when the terms last changed.
    revision: row.revision,
    revisedAt: row.revisedAt?.toISOString() ?? null,
    endedAt: row.endedAt?.toISOString() ?? null,
    updatedAt: row.updatedAt.toISOString(),
  };
}
