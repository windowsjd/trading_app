import { assertGeneralSeasonEntered } from '../general-seasons/season-entry-gate';
import { evidenceFloor } from '../common/pending-order-modification';
import { BINANCE_FUTURES_SYMBOLS } from '../providers/binance/binance-product-catalog';
import { isStandaloneAccountMode } from '../trading-accounts/account-mode-policy';
import { releaseFuturesEntryReservation } from './futures-limit-state';
import {
  assertFuturesConditionalEntryWindow,
  linkFuturesConditionalEntry,
  lockTriggeredFuturesConditionalEntry,
} from './futures-conditional-entry-state';
import {
  assertFuturesTpSlExecutionWindow,
  linkFuturesTpSlExecution,
  lockTriggeredFuturesTpSl,
} from './futures-tp-sl-state';
import { presentFuturesPerformance } from './futures-position-display';
import {
  positionChanged,
  refuseFuturesEntryFill,
  resolveFuturesEntryFill,
} from './futures-position-policy';
import { activateFuturesEntryTpSlPlans } from '../conditional/entry-tp-sl-state';
import { createApiError } from '../common/api-error';
import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import {
  assertPendingChild,
  finishFuturesProtection,
  liveProtection,
  protectionInclude,
} from '../conditional/conditional-state';
import { randomUUID } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  TradingAccountAccessService,
  type OwnedTradingAccount,
} from '../trading-accounts/trading-account-access.service';
import { GeneralAccountPerformanceService } from '../portfolio/general-account-performance.service';
import { assertAccountFinancialScopeIntegrity } from '../trading-accounts/trading-account-financial-integrity';
import { lockSeasonTradingContext } from '../seasons/season-trading-lock';
import { isSeasonSuspended } from '../seasons/season-availability.policy';
import { readGeneralTradeFeeRate } from '../orders/general-trading.config';
import { canonicalCashWalletSetIssue } from '../wallets/canonical-cash-wallets';
import { setAdminDiagnosticContext } from '../common/admin-diagnostics';
import { buildPagination } from '../common/pagination';
import {
  FUTURES_HISTORY_PHASES,
  readFuturesPositionHistory,
  type FuturesHistoryPhase,
} from './futures-position-history';
import { futuresError } from './futures-error';
import {
  futuresCommandHash,
  parseFuturesCommand,
  type FuturesExecuteBody,
} from './futures-input';
import { assertFuturesOperation, futuresTradingMode } from './futures.config';
import { verifiedFuturesInstrument } from './futures-instrument-coverage';
import { isGuestFuturesMarketDataEnabled } from '../assets/guest-market-data.config';
import { pinFuturesExecutionFxEvidence } from './futures-fx-evidence';
import { FuturesEntryCapService } from './futures-entry-cap.service';
import { settleFuturesCash } from './futures-settlement';
import { FuturesPerformanceService } from './futures-performance.service';
import { readFuturesMark } from './futures-mark';
import { readFuturesReferencePrices } from './futures-reference-prices';
import { FuturesMarketStatsStore } from './futures-market-stats.store';
import {
  currentFuturesMarketStats,
  presentFuturesMarketStats,
  type FuturesMarketStats,
} from './futures-market-data';
import {
  riskStrings,
  assertCrossSafe,
  loadCrossRisk,
  crossRisk,
  positionRisk,
  presentPositionRisk,
  accountFuturesFee,
} from './futures-risk';
import {
  assertFuturesMoney,
  futuresDecimal,
  futuresPnl,
  planFuturesExecution,
} from './futures-math';
import { futuresMarginUsed } from './futures-collateral';
import {
  presentFuturesLastEvidence,
  readFuturesLastPrice,
} from './futures-last-price';
import {
  futuresInstrumentInclude,
  presentFuturesExecution,
  presentFuturesInstrument,
  presentFuturesPosition,
  type FuturesExecuteResult,
  type InstrumentWithAsset,
} from './futures.presenter';

@Injectable()
export class FuturesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: TradingAccountAccessService,
    private readonly performance: GeneralAccountPerformanceService,
    private readonly history: FuturesPerformanceService = new FuturesPerformanceService(
      prisma,
    ),
    @Optional() private readonly marketStats?: FuturesMarketStatsStore,
    /** Shared with the limit entries: one check for every entry path. */
    readonly entryCap: FuturesEntryCapService = new FuturesEntryCapService(
      prisma,
      access,
    ),
  ) {}

  async execute(
    userId: string | undefined,
    accountId: string,
    body: FuturesExecuteBody,
    conditionalChildId?: string,
    limitEntryId?: string,
    conditionalEntryId?: string,
    tpSlSettingId?: string,
  ): Promise<FuturesExecuteResult> {
    requireUser(userId);
    stage('futures_ownership', accountId);
    const request = parseFuturesCommand(body);
    const account = await this.access.getOwnedAccountOrThrow(userId, accountId);
    const requestHash = futuresCommandHash(accountId, request);
    const where = {
      tradingAccountId_idempotencyKey: {
        tradingAccountId: accountId,
        idempotencyKey: request.idempotencyKey,
      },
    };
    const replay = (row: {
      requestHash: string;
      responsePayloadJson: Prisma.JsonValue;
    }) => {
      if (row.requestHash !== requestHash)
        futuresError(
          'FUTURES_IDEMPOTENCY_CONFLICT',
          'This request conflicts with an earlier Futures command.',
        );
      return row.responsePayloadJson as unknown as FuturesExecuteResult;
    };
    const entryReplay = limitEntryId
      ? await this.prisma.futuresLimitOrder.findFirst({
          where: { id: limitEntryId, tradingAccountId: accountId },
        })
      : null;
    if (entryReplay?.status === 'executed')
      return entryReplay.responsePayloadJson as unknown as FuturesExecuteResult;
    const committed = limitEntryId
      ? null
      : await this.prisma.futuresExecuteRequest.findUnique({ where });
    if (committed) return replay(committed);
    assertFuturesOperation(request.operation);
    await this.assertTradable(
      account,
      await this.dbNow(this.prisma),
      this.prisma,
    );
    const instrument = await this.instrument(this.prisma, request.instrumentId);
    // No network call in the command. Futures Last ingestion commits evidence
    // independently; preflight and the financial transaction both read the DB.
    await readFuturesLastPrice(
      this.prisma,
      instrument,
      await this.dbNow(this.prisma),
    );
    try {
      return await this.prisma.$transaction(async (tx) => {
        stage('futures_lifecycle_lock', accountId);
        if (isStandaloneAccountMode(account.mode)) {
          await tx.$queryRaw`SELECT "id" FROM "trading_accounts" WHERE "id" = ${accountId} AND "user_id" = ${userId} FOR UPDATE`;
        } else {
          const lifecycle = await lockSeasonTradingContext(tx, {
            userId,
            seasonParticipantId: account.seasonParticipant!.id,
            participantWrite: true,
          });
          if (lifecycle.account.id !== accountId)
            futuresError(
              'TRADING_ACCOUNT_SCOPE_MISMATCH',
              'Account information could not be verified. Please try again.',
              HttpStatus.INTERNAL_SERVER_ERROR,
            );
        }
        const raced = limitEntryId
          ? null
          : await tx.futuresExecuteRequest.findUnique({ where });
        if (raced) return replay(raced);
        await tx.$queryRaw`
          SELECT i."id" FROM "futures_instruments" i JOIN "assets" a ON a."id" = i."underlying_asset_id"
          WHERE i."id" = ${request.instrumentId} FOR SHARE OF i, a
        `;
        // All Futures instruments share this wallet fence; never upgrade Season
        // authorization locks. Existing outgoing transfers take the same wallet lock.
        await tx.$queryRaw`
          SELECT "id" FROM "cash_wallets" WHERE "trading_account_id" = ${accountId}
            AND "wallet_scope" = 'crypto_futures' AND "currency_code" = 'USD' FOR UPDATE
        `;
        const afterWait = limitEntryId
          ? null
          : await tx.futuresExecuteRequest.findUnique({ where });
        if (afterWait) return replay(afterWait);
        // Both directions' open lifetimes of the instrument (two-way), by id.
        await tx.$queryRaw`
          SELECT "id" FROM "futures_positions" WHERE "trading_account_id" = ${accountId}
            AND "instrument_id" = ${request.instrumentId} AND "status" = 'open'
          ORDER BY "id" FOR UPDATE
        `;
        const entry = limitEntryId
          ? await tx.futuresLimitOrder.findFirst({
              where: { id: limitEntryId, tradingAccountId: accountId },
            })
          : null;
        if (entry?.status === 'executed')
          return entry.responsePayloadJson as unknown as FuturesExecuteResult;
        if (limitEntryId && (!entry || entry.status !== 'submitted'))
          futuresError(
            'FUTURES_ENTRY_NOT_PENDING',
            'The entry is no longer pending.',
          );
        if (
          entry &&
          (request.operation !== 'open' ||
            request.instrumentId !== entry.instrumentId ||
            request.direction !== entry.direction ||
            request.marginMode !== entry.marginMode ||
            request.leverage !== entry.leverage ||
            !entry.quantity.eq(request.quantity))
        )
          futuresError(
            'FUTURES_IDEMPOTENCY_CONFLICT',
            'This request conflicts with an earlier Futures command.',
          );
        // A pending entry no longer blocks a market trade (two-way, 2026-11-06):
        // it resolves against the position it meets at its own fill.
        if (entry) await releaseFuturesEntryReservation(tx, entry);
        // A triggered Futures conditional entry (market execution) is locked
        // after every existing fence and linked below in this transaction.
        if (conditionalEntryId && request.operation !== 'open')
          futuresError(
            'FUTURES_CONDITIONAL_ENTRY_CHANGED',
            'The conditional entry changed before execution.',
          );
        const conditional = conditionalEntryId
          ? await lockTriggeredFuturesConditionalEntry(
              tx,
              conditionalEntryId,
              accountId,
              {
                executionType: 'market',
                instrumentId: request.instrumentId,
                direction: request.direction,
                marginMode: request.marginMode ?? 'isolated',
                leverage: request.leverage,
                quantity: request.quantity,
                limitPrice: null,
              },
            )
          : null;
        const executeNow = await this.dbNow(tx);
        assertFuturesOperation(request.operation);
        const lockedAccount = await this.access.getOwnedAccountOrThrow(
          userId,
          accountId,
          tx,
        );
        if (lockedAccount.mode !== account.mode)
          futuresError(
            'TRADING_ACCOUNT_SCOPE_MISMATCH',
            'Account information could not be verified. Please try again.',
            HttpStatus.INTERNAL_SERVER_ERROR,
          );
        await this.assertTradable(lockedAccount, executeNow, tx);
        // Only the member's own command that adds exposure waits for the
        // season entry. A reduce or close lowers the liquidation risk of a
        // position they already hold; a triggered or pending order was
        // registered before the season (docs/general-season-contract.md §6).
        if (
          ['open', 'increase'].includes(request.operation) &&
          !limitEntryId &&
          !conditionalEntryId &&
          !conditionalChildId &&
          !tpSlSettingId
        )
          await assertGeneralSeasonEntered(tx, lockedAccount);
        const lockedInstrument = await this.instrument(
          tx,
          request.instrumentId,
        );
        if (
          ['open', 'increase'].includes(request.operation) &&
          !verifiedFuturesInstrument(lockedInstrument, executeNow)
        )
          futuresError(
            'FUTURES_INSTRUMENT_UNVERIFIED',
            'This Futures instrument is not yet available for new trades.',
          );
        const wallet = await this.wallet(tx, accountId);
        stage('futures_execution_price_selection', accountId);
        const price = (await readFuturesLastPrice(
          tx,
          lockedInstrument,
          executeNow,
        ))!;
        if (
          entry &&
          // A trade after registration (or the entry's latest 설정 변경).
          (price.effectiveAt < evidenceFloor(entry, entry.createdAt) ||
            price.capturedAt < evidenceFloor(entry, entry.createdAt) ||
            (entry.direction === 'long'
              ? price.price.gt(entry.limitPrice)
              : price.price.lt(entry.limitPrice)))
        )
          futuresError(
            'FUTURES_ENTRY_LIMIT_NOT_REACHED',
            'The entry limit is not executable.',
          );
        // An open names the open lifetime of its direction (none, or the add
        // an entry's fill becomes); every other command pins its lifetime.
        const current = await tx.futuresPosition.findFirst({
          where:
            request.operation === 'open'
              ? {
                  tradingAccountId: accountId,
                  instrumentId: request.instrumentId,
                  direction: request.direction,
                  status: 'open',
                }
              : {
                  id: request.positionId!,
                  tradingAccountId: accountId,
                  instrumentId: request.instrumentId,
                  status: 'open',
                },
        });
        // A pending entry (Limit, or a conditional entry's market execution)
        // fills into the open lifetime of its direction: a new one, an add, or
        // an add with the leverage change its user approved — never another
        // margin mode or an unapproved change.
        const entryTerms = entry ?? conditional;
        let command = request;
        if (entryTerms && current) {
          const fill = resolveFuturesEntryFill(entryTerms, current);
          if (fill.kind === 'refused') refuseFuturesEntryFill(fill.code);
          if (
            fill.kind === 'increase' &&
            entry &&
            (await tx.protectionGroup.count({
              where: { parentFuturesOrderId: entry.id, status: 'holding' },
            }))
          )
            // A legacy whole-lifetime OCO of the entry never extends to an
            // existing lifetime.
            positionChanged();
          if (fill.kind === 'increase')
            command = {
              ...request,
              operation: 'increase',
              positionId: fill.positionId,
              ...(fill.fromLeverage === undefined
                ? {}
                : { fromLeverage: fill.fromLeverage }),
            };
        }
        // A triggered independent stop-loss/take-profit (reduce or close of
        // its own lifetime) is locked after every existing fence and linked
        // to the execution below in this transaction.
        const tpSl = tpSlSettingId
          ? await lockTriggeredFuturesTpSl(tx, tpSlSettingId, accountId, {
              positionId: current?.id ?? null,
              operation: command.operation,
              direction: command.direction,
              quantity: command.quantity,
            })
          : null;
        const protection = current
          ? await tx.protectionGroup.findFirst({
              where: { futuresPositionId: current.id, ...liveProtection },
              include: protectionInclude,
            })
          : null;
        if (conditionalChildId) {
          const child = await assertPendingChild(
            tx,
            conditionalChildId,
            accountId,
            'futures',
          );
          if (
            !current ||
            child.group.futuresPositionId !== current.id ||
            request.operation !== 'close' ||
            !current.quantity.eq(request.quantity)
          )
            throw createApiError(
              'PROTECTION_CHILD_CHANGED',
              'The protected Futures lifetime changed.',
              409,
            );
          if (
            child.leg.childOrderType === 'limit' &&
            (current.direction === 'long'
              ? price.price.lt(child.leg.childLimitPrice!)
              : price.price.gt(child.leg.childLimitPrice!))
          )
            throw createApiError(
              'CONDITIONAL_LIMIT_NOT_REACHED',
              'The exit limit is not executable.',
              409,
            );
        } else if (protection?.children.length) {
          if (command.operation === 'increase')
            throw createApiError(
              'PROTECTION_CHILD_PENDING',
              'Cancel the pending exit before increasing.',
              409,
            );
          await tx.protectionChild.updateMany({
            where: { groupId: protection.id, status: 'pending' },
            data: {
              status: 'canceled',
              endedAt: executeNow,
              terminalReason: 'conditional_manual_reduce',
            },
          });
        }
        const usedBefore = await futuresMarginUsed(tx, accountId);
        stage('futures_collateral_calculation', accountId);
        const feeRate = isStandaloneAccountMode(lockedAccount.mode)
          ? readGeneralTradeFeeRate()
          : lockedAccount.seasonParticipant!.season.tradeFeeRate;
        const plan = planFuturesExecution(
          command,
          current,
          price.price,
          feeRate,
        );
        const usedAfter = usedBefore
          .sub(current?.isolatedMargin ?? '0')
          .add(plan.isolatedMargin);
        const balanceAfter = assertFuturesMoney(
          futuresDecimal(wallet.balanceAmount)
            .add(plan.realizedPnl)
            .sub(plan.feeAmount),
        );
        let freeAfter = balanceAfter.sub(wallet.reservedAmount).sub(usedAfter);
        let reportedFreeAfter: Prisma.Decimal | null = freeAfter;
        // The Mark an open/increase was checked on (leverage change evidence).
        let riskMark: Awaited<ReturnType<typeof readFuturesMark>> = null;
        if (['open', 'increase'].includes(command.operation)) {
          const mark = (await readFuturesMark(
            tx,
            lockedInstrument,
            executeNow,
          ))!;
          riskMark = mark;
          const nextRisk = positionRisk(
            {
              ...plan,
              direction: request.direction,
              leverage: request.leverage,
              marginMode: request.marginMode ?? 'isolated',
            },
            mark.price,
            feeRate,
          );
          if (
            request.marginMode !== 'cross' &&
            nextRisk.liquidationBuffer.lte(0)
          ) {
            setAdminDiagnosticContext({
              evidence: {
                financialGuard: {
                  financialOperation: 'market_execute',
                  guardName: 'futures_maintenance',
                  observation: 'mutation_plan',
                  mutationResult: 'rejected',
                  walletScope: 'crypto_futures',
                  currencyCode: 'USD',
                  marginMode: 'isolated',
                  maintenanceSufficient: false,
                  failureReason: 'maintenance_unsafe',
                },
              },
            });
            futuresError(
              'FUTURES_MAINTENANCE_UNSAFE',
              'The position would not meet maintenance requirements.',
            );
          }
          const cross = await loadCrossRisk(
            tx,
            wallet,
            executeNow,
            usedAfter,
            feeRate,
          );
          const risks = cross.rows
            .filter((r) => r.position.id !== current?.id)
            .map((r) => r.risk!);
          if (request.marginMode === 'cross') risks.push(nextRisk);
          const after = crossRisk(
            { ...wallet, balanceAmount: balanceAfter },
            usedAfter,
            risks,
          );
          assertCrossSafe(after, risks.length > 0);
          freeAfter = after.crossFreeCollateral;
          reportedFreeAfter = freeAfter;
        } else {
          const cross = await loadCrossRisk(
            tx,
            wallet,
            executeNow,
            usedAfter,
            feeRate,
            false,
          );
          if (
            current?.marginMode === 'isolated' &&
            plan.realizedPnl
              .sub(plan.feeAmount)
              .lt(
                futuresDecimal(current.isolatedMargin)
                  .sub(plan.isolatedMargin)
                  .neg(),
              )
          ) {
            setAdminDiagnosticContext({
              evidence: {
                financialGuard: {
                  financialOperation: 'market_execute',
                  guardName: 'isolated_allocation',
                  observation: 'mutation_plan',
                  mutationResult: 'rejected',
                  walletScope: 'crypto_futures',
                  currencyCode: 'USD',
                  marginMode: 'isolated',
                  crossPositionsPresent: cross.rows.length > 0,
                  isolatedAllocationSufficient: false,
                  failureReason: 'isolated_allocation_exceeded',
                },
              },
            });
            futuresError(
              'FUTURES_LIQUIDATION_REQUIRED',
              'Loss and fee cannot settle safely without liquidation.',
            );
          }
          const remaining = cross.rows.filter(
            (row) => row.position.id !== current?.id || plan.status === 'open',
          );
          const risks = remaining.map((row) =>
            !row.mark
              ? null
              : positionRisk(
                  row.position.id === current?.id
                    ? { ...row.position, ...plan }
                    : row.position,
                  row.mark.price,
                  feeRate,
                ),
          );
          // Risk-reducing commands do not require marks. Never label raw cash as Cross free collateral.
          reportedFreeAfter = risks.every((r) => r !== null)
            ? crossRisk(
                { ...wallet, balanceAmount: balanceAfter },
                usedAfter,
                risks.filter((r) => r !== null),
              ).crossFreeCollateral
            : null;
        }
        setAdminDiagnosticContext({
          evidence: {
            financialGuard: {
              financialOperation: 'market_execute',
              guardName: 'futures_collateral',
              observation: 'mutation_plan',
              walletScope: 'crypto_futures',
              currencyCode: 'USD',
              walletFound: true,
              scopeValid: wallet.tradingAccountId === accountId,
              currencyMatched: wallet.currencyCode === 'USD',
              reservedCashPresent: wallet.reservedAmount.gt(0),
              isolatedAllocationsPresent: usedAfter.gt(0),
              balanceSufficient: balanceAfter.gte(0),
              collateralSufficient: freeAfter.gte(0),
              mutationResult:
                freeAfter.lt(0) || balanceAfter.lt(0)
                  ? 'rejected'
                  : 'guard_satisfied',
              failureReason: balanceAfter.lt(0)
                ? 'insufficient_balance'
                : freeAfter.lt(0)
                  ? 'insufficient_free_collateral'
                  : 'none',
            },
          },
        });
        if (freeAfter.lt(0) || balanceAfter.lt(0))
          futuresError(
            ['reduce', 'close'].includes(request.operation)
              ? 'FUTURES_LIQUIDATION_REQUIRED'
              : 'INSUFFICIENT_FUTURES_FREE_COLLATERAL',
            ['reduce', 'close'].includes(request.operation)
              ? 'Loss and fee cannot settle safely without liquidation.'
              : 'Available Futures collateral is insufficient for margin and fees.',
          );
        // Only new exposure is capped, and only it waits for the valuation
        // of the account. A fill is judged on the positions it meets; every
        // other entry also counts the limit entries still pending.
        if (riskMark) {
          stage('futures_effective_leverage', accountId);
          await this.entryCap.assertEntry(tx, {
            account: lockedAccount,
            at: executeNow,
            addedUsd: futuresDecimal(command.quantity).mul(riskMark.price),
            pending: limitEntryId ? 'ignored' : 'counted',
            marks: new Map([[lockedInstrument.id, Promise.resolve(riskMark)]]),
          });
        }
        // A season with a final-ranking eligibility rule converts this
        // execution to KRW: its USD/KRW evidence is pinned now, before any
        // write, or the whole command is refused (null elsewhere).
        stage('futures_fx_evidence_selection', accountId);
        const fxRateSnapshotId = await pinFuturesExecutionFxEvidence(tx, {
          mode: lockedAccount.mode,
          seasonId: lockedAccount.seasonParticipant?.season.id ?? null,
          tradingAccountId: accountId,
          executedAt: executeNow,
        });
        // Cash settlement below keeps reporting under its existing stage.
        stage('futures_collateral_calculation', accountId);
        const executionId = randomUUID();
        const commandId = randomUUID();
        const { ledger } = await settleFuturesCash(
          tx,
          wallet,
          'futures_execution',
          executionId,
          plan.realizedPnl,
          plan.feeAmount,
          executeNow,
        );
        const positionData = {
          quantity: plan.quantity.toFixed(8),
          averageEntryPrice: plan.averageEntryPrice.toFixed(8),
          entryNotional: plan.entryNotional.toFixed(16),
          leverage: request.leverage,
          isolatedMargin: plan.isolatedMargin.toFixed(8),
          realizedPnl: plan.cumulativeRealizedPnl.toFixed(8),
          status: plan.status,
          closedAt: plan.status === 'closed' ? executeNow : null,
          updatedAt: executeNow,
        };
        stage('futures_position_write', accountId);
        const position = current
          ? await tx.futuresPosition.update({
              where: { id: current.id },
              data: positionData,
            })
          : await tx.futuresPosition.create({
              data: {
                ...positionData,
                tradingAccountId: accountId,
                instrumentId: lockedInstrument.id,
                direction: request.direction,
                marginMode: request.marginMode,
                createdAt: executeNow,
              },
            });
        stage('futures_execution_evidence_write', accountId);
        const execution = await tx.futuresExecution.create({
          data: {
            id: executionId,
            tradingAccountId: accountId,
            instrumentId: lockedInstrument.id,
            positionId: position.id,
            operation: plan.status === 'closed' ? 'close' : command.operation,
            direction: request.direction,
            marginMode: request.marginMode,
            quantity: request.quantity,
            leverage: request.leverage,
            executionPrice: price.price,
            lastPriceSnapshotId: price.id,
            priceSourceType: 'provider_api',
            priceSourceName: price.source,
            priceEffectiveAt: price.effectiveAt,
            priceCapturedAt: price.capturedAt,
            notional: plan.notional.toFixed(8),
            feeRate,
            feeAmount: plan.feeAmount.toFixed(8),
            realizedPnl: plan.realizedPnl.toFixed(8),
            positionQuantityAfter: position.quantity,
            averageEntryPriceAfter: position.averageEntryPrice,
            isolatedMarginAfter: position.isolatedMargin,
            executedAt: executeNow,
            createdAt: executeNow,
            fxRateSnapshotId,
          },
        });
        // An approved leverage change of the add, recorded with its execution
        // in this transaction (the position guard checks it at commit).
        const leverageChange =
          current && current.leverage !== command.leverage
            ? await tx.futuresLeverageChange.create({
                data: {
                  tradingAccountId: accountId,
                  instrumentId: lockedInstrument.id,
                  positionId: position.id,
                  fromLeverage: current.leverage,
                  toLeverage: command.leverage,
                  isolatedMarginBefore: current.isolatedMargin,
                  isolatedMarginAfter: position.isolatedMargin,
                  markPrice: riskMark!.price,
                  markEffectiveAt: riskMark!.effectiveAt,
                  markCapturedAt: riskMark!.capturedAt,
                  executionId: execution.id,
                  createdAt: executeNow,
                },
              })
            : null;
        stage('futures_ledger_write', accountId);
        if (conditionalChildId)
          await tx.protectionChild.update({
            where: { id: conditionalChildId },
            data: {
              status: 'filled',
              futuresExecutionId: execution.id,
              endedAt: executeNow,
              terminalReason: 'executed',
            },
          });
        // Linked before the lifetime-close hook below, which ends every
        // OTHER live setting of a lifetime this execution closed.
        if (tpSl) {
          await assertFuturesTpSlExecutionWindow(tx, tpSl.triggeredAt);
          await linkFuturesTpSlExecution(
            tx,
            tpSl.id,
            accountId,
            execution.id,
            executeNow,
          );
        }
        if (position.status === 'closed')
          await finishFuturesProtection(
            tx,
            position.id,
            'position_closed',
            executeNow,
          );
        await tx.walletTransaction.createMany({ data: ledger });
        // Count committed USER executions even when fresh valuation evidence is
        // unavailable. Replay returns before this transaction; system liquidation
        // and Season final exits never traverse this user execution path.
        if (lockedAccount.mode === 'season') {
          await tx.seasonParticipant.update({
            where: { tradingAccountId: accountId },
            data: { totalFillCount: { increment: 1 } },
          });
        }
        await this.history.capture(tx, lockedAccount, executeNow);
        const result: FuturesExecuteResult = {
          success: true,
          data: {
            tradingAccountId: accountId,
            commandId,
            instrument: presentFuturesInstrument(lockedInstrument),
            execution: presentFuturesExecution(execution),
            position: presentFuturesPosition(position),
            leverageChange: leverageChange
              ? {
                  fromLeverage: leverageChange.fromLeverage,
                  toLeverage: leverageChange.toLeverage,
                  isolatedMarginBefore:
                    leverageChange.isolatedMarginBefore.toFixed(8),
                  isolatedMarginAfter:
                    leverageChange.isolatedMarginAfter.toFixed(8),
                }
              : null,
            collateral: {
              walletId: wallet.id,
              currencyCode: 'USD',
              balanceAmount: balanceAfter.toFixed(8),
              totalMarginUsed: usedAfter.toFixed(8),
              freeCollateral: reportedFreeAfter?.toFixed(8) ?? null,
            },
          },
        };
        stage('futures_idempotency_write', accountId);
        if (entry) {
          await tx.futuresLimitOrder.update({
            where: { id: entry.id },
            data: {
              status: 'executed',
              executionId,
              responsePayloadJson: result as unknown as Prisma.InputJsonValue,
              endedAt: executeNow,
              terminalReason: 'executed',
            },
          });
          await tx.protectionGroup.updateMany({
            where: { parentFuturesOrderId: entry.id, status: 'holding' },
            data: {
              status: 'active',
              futuresPositionId: position.id,
              activatedAt: executeNow,
            },
          });
          // The entry's stop-loss/take-profit plans (or its conditional
          // entry's) become settings on the new lifetime for their share of
          // the executed quantity.
          await activateFuturesEntryTpSlPlans(tx, {
            accountId,
            position,
            executionId,
            executedQuantity: new Prisma.Decimal(request.quantity),
            entry: { limitOrderId: entry.id },
            now: executeNow,
          });
        } else {
          await tx.futuresExecuteRequest.create({
            data: {
              id: commandId,
              tradingAccountId: accountId,
              executionId,
              idempotencyKey: request.idempotencyKey,
              requestHash,
              responsePayloadJson: result as unknown as Prisma.InputJsonValue,
              executedAt: executeNow,
              createdAt: executeNow,
            },
          });
          if (conditional) {
            await assertFuturesConditionalEntryWindow(
              tx,
              conditional.triggeredAt,
            );
            await linkFuturesConditionalEntry(
              tx,
              conditional.id,
              accountId,
              { executionId },
              executeNow,
            );
            await activateFuturesEntryTpSlPlans(tx, {
              accountId,
              position,
              executionId,
              executedQuantity: new Prisma.Decimal(request.quantity),
              entry: { conditionalEntryId: conditional.id },
              now: executeNow,
            });
          }
        }
        return result;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002' &&
        !limitEntryId
      ) {
        const winner = await this.prisma.futuresExecuteRequest.findUnique({
          where,
        });
        if (winner) return replay(winner);
      }
      throw error;
    }
  }

  async instruments(userId: string | undefined, accountId: string) {
    requireUser(userId);
    const account = await this.access.getOwnedAccountOrThrow(userId, accountId);
    const now = await this.dbNow(this.prisma);
    return {
      success: true,
      data: {
        tradingAccountId: accountId,
        capabilities: futuresCapabilities(account, now),
        evaluatedAt: now.toISOString(),
        instruments: await this.marketInstrumentRows(now),
      },
    };
  }

  /**
   * The contract list as market data (guest browsing, 2026-10-30): the same
   * verified instruments, Futures Last/Mark evidence and 24h statistics as
   * the account route, without its account, capability or position fields.
   * Anonymous only with the `crypto_futures` guest scope.
   */
  async marketInstruments(userId: string | undefined) {
    if (!userId && !isGuestFuturesMarketDataEnabled())
      futuresError('UNAUTHORIZED', 'Unauthorized', HttpStatus.UNAUTHORIZED);
    const now = await this.dbNow(this.prisma);
    return {
      success: true,
      data: {
        evaluatedAt: now.toISOString(),
        instruments: await this.marketInstrumentRows(now),
      },
    };
  }

  private async marketInstrumentRows(now: Date) {
    const rows = await this.prisma.futuresInstrument.findMany({
      where: {
        isActive: true,
        underlyingAsset: {
          isActive: true,
          symbol: { in: [...BINANCE_FUTURES_SYMBOLS] },
        },
      },
      include: futuresInstrumentInclude,
      orderBy: { id: 'asc' },
    });
    const verified = rows.filter((row) => verifiedFuturesInstrument(row, now));
    const [references, stats] = await Promise.all([
      readFuturesReferencePrices(this.prisma, verified, now),
      // Display only; an unreadable shared cache is "unavailable", never 0.
      this.marketStats?.read() ??
        Promise.resolve(new Map<string, FuturesMarketStats>()),
    ]);
    return verified.map((row) => {
      const { mark, last: price } = references.get(row.id)!;
      return {
        ...presentFuturesInstrument(row),
        // Rolling 24h ticker of this USDⓈ-M contract (never Spot, never
        // derived from Mark or Last).
        marketStats: presentFuturesMarketStats(
          currentFuturesMarketStats(stats.get(row.underlyingAsset.symbol), now),
        ),
        markPrice: mark?.price.toFixed(8) ?? null,
        referencePrice: price?.price.toFixed(8) ?? null,
        markState: mark ? 'fresh' : 'unavailable_or_stale',
        markCapturedAt: mark?.capturedAt.toISOString() ?? null,
        markEvidence: mark
          ? {
              snapshotId: mark.id,
              source: mark.source,
              effectiveAt: mark.effectiveAt.toISOString(),
              capturedAt: mark.capturedAt.toISOString(),
            }
          : null,
        referencePriceEvidence: price
          ? presentFuturesLastEvidence(price)
          : null,
        coverageVerifiedAt: row.markVerifiedAt!.toISOString(),
      };
    });
  }

  async positions(userId: string | undefined, accountId: string) {
    requireUser(userId);
    await this.access.getOwnedAccountOrThrow(userId, accountId);
    return this.prisma.$transaction(
      async (tx) => {
        const account = await this.access.getOwnedAccountOrThrow(
          userId,
          accountId,
          tx,
        );
        const wallet = await this.wallet(tx, accountId);
        const now = await this.dbNow(tx);
        const fee = await accountFuturesFee(tx, accountId);
        const rows = await tx.futuresPosition.findMany({
          where: { tradingAccountId: accountId, status: 'open' },
          include: { instrument: { include: futuresInstrumentInclude } },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        });
        const positions = await Promise.all(
          rows.map(async (row) => {
            const price = await readFuturesLastPrice(
              tx,
              row.instrument,
              now,
              false,
            );
            const mark = await readFuturesMark(tx, row.instrument, now, false);
            const risk = mark ? positionRisk(row, mark.price, fee) : null;
            return {
              ...presentFuturesPosition(row),
              ...presentFuturesPerformance(row, risk),
              markPrice: mark?.price.toFixed(8) ?? null,
              markUnrealizedPnl: risk?.unrealizedPnl.toFixed(8) ?? null,
              markEvidence: mark
                ? {
                    snapshotId: mark.id,
                    source: mark.source,
                    effectiveAt: mark.effectiveAt.toISOString(),
                    capturedAt: mark.capturedAt.toISOString(),
                  }
                : null,
              markState: mark ? 'fresh' : 'unavailable_or_stale',
              risk: risk ? presentPositionRisk(row, risk, fee) : null,
              instrument: presentFuturesInstrument(row.instrument),
              referencePrice: price?.price.toFixed(8) ?? null,
              unrealizedPnl: price
                ? futuresPnl(
                    row.direction,
                    row.averageEntryPrice,
                    price.price,
                    row.quantity,
                  ).toFixed(8)
                : null,
              referencePriceEvidence: price
                ? presentFuturesLastEvidence(price)
                : null,
            };
          }),
        );
        const used = await futuresMarginUsed(tx, accountId);
        const cross = await loadCrossRisk(tx, wallet, now, used, fee, false);
        return {
          success: true,
          data: {
            tradingAccountId: accountId,
            positions,
            capabilities: futuresCapabilities(account, now),
            cross: {
              positionIds: cross.rows.map((r) => r.position.id),
              evaluatedAt: now.toISOString(),
              markState: cross.risk ? 'fresh' : 'unavailable_or_stale',
              metrics: cross.risk ? riskStrings(cross.risk) : null,
            },
            collateral: {
              walletId: wallet.id,
              currencyCode: 'USD',
              balanceAmount: wallet.balanceAmount.toFixed(8),
              totalMarginUsed: used.toFixed(8),
              freeCollateral:
                cross.risk?.crossFreeCollateral.toFixed(8) ?? null,
            },
            evaluatedAt: now.toISOString(),
          },
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  async executions(
    userId: string | undefined,
    accountId: string,
    query: { limit?: string; offset?: string } = {},
  ) {
    requireUser(userId);
    const limit = pageNumber(query.limit, 20, 1, 100);
    const offset = pageNumber(query.offset, 0, 0, 1_000_000);
    await this.access.getOwnedAccountOrThrow(userId, accountId);
    return this.prisma.$transaction(
      async (tx) => {
        await this.access.getOwnedAccountOrThrow(userId, accountId, tx);
        const where = { tradingAccountId: accountId };
        const total = await tx.futuresExecution.count({ where });
        const rows = await tx.futuresExecution.findMany({
          where,
          include: { instrument: { include: futuresInstrumentInclude } },
          orderBy: [{ executedAt: 'desc' }, { id: 'desc' }],
          take: limit,
          skip: offset,
        });
        return {
          success: true,
          data: {
            tradingAccountId: accountId,
            executions: rows.map((row) => ({
              ...presentFuturesExecution(row),
              instrument: presentFuturesInstrument(row.instrument),
            })),
            pagination: buildPagination({
              limit,
              offset,
              total,
              returned: rows.length,
            }),
          },
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  async liquidations(
    userId: string | undefined,
    accountId: string,
    query: { limit?: string; offset?: string } = {},
  ) {
    requireUser(userId);
    const limit = pageNumber(query.limit, 20, 1, 100),
      offset = pageNumber(query.offset, 0, 0, 1_000_000);
    await this.access.getOwnedAccountOrThrow(userId, accountId);
    return this.prisma.$transaction(
      async (tx) => {
        await this.access.getOwnedAccountOrThrow(userId, accountId, tx);
        const where = { tradingAccountId: accountId };
        const total = await tx.futuresLiquidation.count({ where });
        const rows = await tx.futuresLiquidation.findMany({
          where,
          include: {
            closes: {
              include: { markSnapshot: true },
              orderBy: { positionId: 'asc' },
            },
          },
          orderBy: [{ executedAt: 'desc' }, { id: 'desc' }],
          take: limit,
          skip: offset,
        });
        return {
          success: true,
          data: {
            tradingAccountId: accountId,
            liquidations: JSON.parse(JSON.stringify(rows)) as Prisma.JsonValue,
            pagination: buildPagination({
              limit,
              offset,
              total,
              returned: rows.length,
            }),
          },
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  /** 포지션 진입 / 포지션 종료 records of one account (futures-position-history.ts). */
  async positionHistory(
    userId: string | undefined,
    accountId: string,
    query: { phase?: string; limit?: string; offset?: string } = {},
  ) {
    requireUser(userId);
    const phase = historyPhase(query.phase);
    const limit = pageNumber(query.limit, 20, 1, 100);
    const offset = pageNumber(query.offset, 0, 0, 1_000_000);
    await this.access.getOwnedAccountOrThrow(userId, accountId);
    return this.prisma.$transaction(
      async (tx) => {
        await this.access.getOwnedAccountOrThrow(userId, accountId, tx);
        const page = await readFuturesPositionHistory(tx, accountId, phase, {
          limit,
          offset,
        });
        return {
          success: true,
          data: { tradingAccountId: accountId, phase, ...page },
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  async finalSettlement(userId: string | undefined, accountId: string) {
    requireUser(userId);
    await this.access.getOwnedAccountOrThrow(userId, accountId);
    const row = await this.prisma.futuresSeasonSettlement.findUnique({
      where: { tradingAccountId: accountId },
      include: {
        closes: {
          include: {
            price: {
              include: {
                // Legacy pins hold Spot evidence; new pins hold Futures Last.
                snapshot: {
                  select: {
                    id: true,
                    assetId: true,
                    price: true,
                    currencyCode: true,
                    sourceType: true,
                    sourceName: true,
                    effectiveAt: true,
                    capturedAt: true,
                  },
                },
                lastPriceSnapshot: {
                  select: {
                    id: true,
                    instrumentId: true,
                    symbol: true,
                    price: true,
                    currencyCode: true,
                    source: true,
                    effectiveAt: true,
                    capturedAt: true,
                  },
                },
              },
            },
          },
          orderBy: { positionId: 'asc' },
        },
      },
    });
    return {
      success: true,
      data: {
        tradingAccountId: accountId,
        settlement: row
          ? (JSON.parse(JSON.stringify(row)) as Prisma.JsonValue)
          : null,
      },
    };
  }

  /** How much position amount still fits (order screen guidance). */
  async entryLimit(
    userId: string | undefined,
    accountId: string,
    query: Parameters<FuturesEntryCapService['read']>[2],
  ) {
    return this.entryCap.read(
      userId,
      accountId,
      query,
      await this.dbNow(this.prisma),
    );
  }

  async instrument(
    client: PrismaService | Prisma.TransactionClient,
    id: string,
  ): Promise<InstrumentWithAsset> {
    const row = await client.futuresInstrument.findUnique({
      where: { id },
      include: futuresInstrumentInclude,
    });
    if (!row)
      futuresError(
        'FUTURES_INSTRUMENT_NOT_FOUND',
        'Futures instrument was not found.',
        HttpStatus.NOT_FOUND,
      );
    const asset = row.underlyingAsset;
    if (
      !row.isActive ||
      !asset.isActive ||
      row.productType !== 'synthetic_perpetual' ||
      row.settlementCurrency !== 'USD' ||
      asset.assetType !== 'crypto' ||
      asset.market !== 'BINANCE' ||
      asset.currencyCode !== 'USD' ||
      asset.priceCurrency !== 'USD' ||
      asset.settlementCurrency !== 'USD'
    )
      futuresError(
        'FUTURES_INSTRUMENT_UNSUPPORTED',
        'This Futures instrument is not available for trading.',
      );
    return row;
  }

  async wallet(
    client: PrismaService | Prisma.TransactionClient,
    accountId: string,
  ) {
    const rows = await client.cashWallet.findMany({
      where: { tradingAccountId: accountId },
    });
    const walletSetIssue = canonicalCashWalletSetIssue(rows);
    if (walletSetIssue) {
      setAdminDiagnosticContext({
        evidence: {
          financialGuard: {
            guardName: 'wallet_scope',
            observation: 'existing_read',
            mutationResult: 'rejected',
            walletScope: 'crypto_futures',
            currencyCode: 'USD',
            canonicalWalletSetValid: false,
            failureReason: walletSetIssue,
          },
        },
      });
      futuresError(
        'FINANCIAL_SCOPE_REPAIR_REQUIRED',
        'Futures wallet information could not be verified.',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
    return rows.find(
      (row) =>
        row.walletScope === 'crypto_futures' && row.currencyCode === 'USD',
    )!;
  }

  async assertTradable(
    account: OwnedTradingAccount,
    now: Date,
    client: PrismaService | Prisma.TransactionClient,
  ) {
    if (account.status !== 'active')
      futuresError(
        'TRADING_ACCOUNT_NOT_ACTIVE',
        'Trading account is not active.',
      );
    if (isStandaloneAccountMode(account.mode)) {
      await this.performance.assertGeneralAccountReady(account, client);
      return;
    }
    const participant = account.seasonParticipant!;
    if (participant.participantStatus === 'excluded')
      futuresError(
        'PARTICIPANT_EXCLUDED',
        'Season participant is excluded.',
        HttpStatus.FORBIDDEN,
      );
    if (participant.participantStatus !== 'active')
      futuresError(
        'PARTICIPANT_NOT_ACTIVE',
        'Season participant is not active.',
      );
    const season = participant.season;
    if (isSeasonSuspended(season, now) || season.status !== 'active')
      futuresError('SEASON_NOT_ACTIVE', 'Season is not active.');
    if (now < season.startAt)
      futuresError('SEASON_NOT_STARTED', 'Season has not started.');
    if (now >= season.endAt) futuresError('SEASON_ENDED', 'Season has ended.');
    await this.wallet(client, account.id);
    await assertAccountFinancialScopeIntegrity(client, {
      tradingAccountId: account.id,
    });
  }

  async dbNow(client: PrismaService | Prisma.TransactionClient) {
    return (
      await client.$queryRaw<
        Array<{ now: Date }>
      >`SELECT clock_timestamp() AS "now"`
    )[0].now;
  }
}

function requireUser(userId: string | undefined): asserts userId is string {
  if (!userId)
    futuresError('UNAUTHORIZED', 'Unauthorized', HttpStatus.UNAUTHORIZED);
}
function stage(failureStage: string, accountId: string) {
  setAdminDiagnosticContext({
    domain: 'futures',
    operation: 'market_execute',
    failureStage,
    entities: { tradingAccountId: accountId },
    nextInvestigation: ['backend/src/futures/futures.service.ts'],
  });
}
function historyPhase(raw: string | undefined): FuturesHistoryPhase {
  if (!FUTURES_HISTORY_PHASES.includes(raw as FuturesHistoryPhase))
    futuresError(
      'INVALID_FUTURES_HISTORY_PHASE',
      'The history phase must be entry or exit.',
      HttpStatus.BAD_REQUEST,
    );
  return raw as FuturesHistoryPhase;
}
function pageNumber(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
) {
  if (raw === undefined) return fallback;
  if (
    typeof raw !== 'string' ||
    !/^\d+$/.test(raw) ||
    !Number.isSafeInteger(Number(raw)) ||
    Number(raw) < min ||
    Number(raw) > max
  )
    futuresError(
      'INVALID_PAGINATION',
      'Pagination is outside the supported range.',
      HttpStatus.BAD_REQUEST,
    );
  return Number(raw);
}

export function futuresCapabilities(account: OwnedTradingAccount, now: Date) {
  const mode = futuresTradingMode();
  const p = account.seasonParticipant;
  const lifecycle =
    account.status === 'active' &&
    (isStandaloneAccountMode(account.mode) ||
      (!!p &&
        p.participantStatus === 'active' &&
        p.season.status === 'active' &&
        now >= p.season.startAt &&
        now < p.season.endAt));
  return {
    tradingMode: mode,
    canOpen: lifecycle && mode === 'ENABLED',
    canIncrease: lifecycle && mode === 'ENABLED',
    canReduce: lifecycle && mode !== 'DISABLED',
    canClose: lifecycle && mode !== 'DISABLED',
    reason: !lifecycle
      ? 'ACCOUNT_NOT_TRADABLE'
      : mode === 'DISABLED'
        ? 'FUTURES_TRADING_DISABLED'
        : mode === 'REDUCE_ONLY'
          ? 'FUTURES_REDUCE_ONLY'
          : null,
  };
}
