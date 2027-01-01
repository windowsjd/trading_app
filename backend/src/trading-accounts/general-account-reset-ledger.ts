import {
  CurrencyCode,
  Prisma,
  WalletTransactionDirection,
  WalletTransactionReferenceType,
  WalletTransactionType,
  type WalletScope,
} from '../generated/prisma/client';
import {
  carryLeagueReturnsOverReset,
  type EndedPerformanceEpoch,
} from '../friend-leagues/league-reset-carry';
import type { GeneralAccountPerformanceService } from '../portfolio/general-account-performance.service';
import { MONEY_SCALE } from '../portfolio/general-performance.policy';
import {
  throwGeneralAccountIntegrity,
  type GeneralAccountIntegrityTarget,
} from './general-account-integrity';
import { GENERAL_ACCOUNT_INITIAL_CAPITAL_KRW } from './general-account.policy';

/**
 * The money half of every general-account reset, whatever allowed it (one ad
 * completion since 2026-10-20, a general season since 2026-12-25): four
 * wallets to their targets through `account_reset` ledger rows, emptied
 * holdings' realized PnL to 0, and the epoch-origin snapshot; then the ended
 * epoch's return is carried into the account's friend leagues. The caller holds
 * the account row lock, has made sure nothing is held or pending, and has
 * written the GeneralAccountReset row this references.
 */

/** Canonical wallet order and each wallet's reset target. */
const RESET_WALLET_TARGETS: ReadonlyArray<{
  walletScope: WalletScope;
  currencyCode: CurrencyCode;
  target: string;
}> = [
  {
    walletScope: 'securities',
    currencyCode: CurrencyCode.KRW,
    target: GENERAL_ACCOUNT_INITIAL_CAPITAL_KRW,
  },
  { walletScope: 'securities', currencyCode: CurrencyCode.USD, target: '0' },
  { walletScope: 'crypto_spot', currencyCode: CurrencyCode.USD, target: '0' },
  {
    walletScope: 'crypto_futures',
    currencyCode: CurrencyCode.USD,
    target: '0',
  },
];

export type ResetWalletView = {
  walletScope: WalletScope;
  currencyCode: CurrencyCode;
  balanceAmount: string;
};

export type GeneralAccountResetPlan = Awaited<
  ReturnType<typeof readGeneralAccountResetPlan>
>;

/** What the reset will move, read under the account lock. */
export async function readGeneralAccountResetPlan(
  tx: Prisma.TransactionClient,
  tradingAccountId: string,
) {
  const rows = await tx.cashWallet.findMany({
    where: { tradingAccountId },
    select: {
      id: true,
      walletScope: true,
      currencyCode: true,
      balanceAmount: true,
      reservedAmount: true,
    },
  });
  const wallets = RESET_WALLET_TARGETS.map((spec) => {
    const matches = rows.filter(
      (wallet) =>
        wallet.walletScope === spec.walletScope &&
        wallet.currencyCode === spec.currencyCode,
    );
    if (matches.length !== 1) {
      throwGeneralAccountIntegrity(
        tradingAccountId,
        'a canonical wallet is missing or duplicated at reset',
      );
    }
    return {
      ...spec,
      wallet: matches[0],
      targetAmount: new Prisma.Decimal(spec.target),
    };
  });
  const positions = await tx.position.findMany({
    where: {
      tradingAccountId,
      OR: [{ realizedPnl: { not: 0 } }, { realizedPnlKrw: { not: 0 } }],
    },
    select: {
      id: true,
      assetId: true,
      quantity: true,
      reservedQuantity: true,
      realizedPnl: true,
      realizedPnlKrw: true,
    },
    orderBy: { id: 'asc' },
  });
  const previous = await tx.generalAccountReset.findFirst({
    where: { tradingAccountId },
    orderBy: { sequence: 'desc' },
    select: { sequence: true },
  });
  return { wallets, positions, sequence: (previous?.sequence ?? 0) + 1 };
}

/** The plan as the reset row's evidence columns. */
export function resetPlanEvidence(plan: GeneralAccountResetPlan) {
  return {
    sequence: plan.sequence,
    targetKrwBalance: GENERAL_ACCOUNT_INITIAL_CAPITAL_KRW,
    walletsBeforeJson: plan.wallets.map((step) => ({
      walletId: step.wallet.id,
      walletScope: step.walletScope,
      currencyCode: step.currencyCode,
      balanceAmount: step.wallet.balanceAmount.toFixed(MONEY_SCALE),
      targetAmount: step.targetAmount.toFixed(MONEY_SCALE),
    })),
    positionsRebasedJson: plan.positions.map((position) => ({
      positionId: position.id,
      assetId: position.assetId,
      realizedPnl: position.realizedPnl.toFixed(MONEY_SCALE),
      realizedPnlKrw: position.realizedPnlKrw.toFixed(MONEY_SCALE),
    })),
  };
}

export function resetWalletViews(
  plan: GeneralAccountResetPlan,
): ResetWalletView[] {
  return plan.wallets.map((step) => ({
    walletScope: step.walletScope,
    currencyCode: step.currencyCode,
    balanceAmount: step.targetAmount.toFixed(MONEY_SCALE),
  }));
}

export async function applyGeneralAccountReset(
  tx: Prisma.TransactionClient,
  input: {
    account: GeneralAccountIntegrityTarget;
    resetId: string;
    resetAt: Date;
    plan: GeneralAccountResetPlan;
    /** What the reset ends; friend leagues carry its return over. */
    endedEpoch: EndedPerformanceEpoch;
    performanceService: Pick<
      GeneralAccountPerformanceService,
      'buildResetOriginSnapshotData'
    >;
  },
): Promise<void> {
  const { account, resetId, resetAt, plan } = input;
  // Each wallet moves to its target with ONE ledger row, guarded by the
  // balance it was just read with and zero reservations.
  for (const step of plan.wallets) {
    const before = step.wallet.balanceAmount;
    if (before.equals(step.targetAmount)) continue;
    const moved = await tx.cashWallet.updateMany({
      where: {
        id: step.wallet.id,
        tradingAccountId: account.id,
        walletScope: step.walletScope,
        currencyCode: step.currencyCode,
        balanceAmount: before,
        reservedAmount: 0,
      },
      data: { balanceAmount: step.targetAmount },
    });
    if (moved.count !== 1) {
      throwGeneralAccountIntegrity(
        account.id,
        'a wallet changed while the reset held the account lock',
      );
    }
    await tx.walletTransaction.create({
      data: {
        tradingAccountId: account.id,
        walletId: step.wallet.id,
        currencyCode: step.currencyCode,
        direction: step.targetAmount.gt(before)
          ? WalletTransactionDirection.credit
          : WalletTransactionDirection.debit,
        txType: WalletTransactionType.account_reset,
        referenceType: WalletTransactionReferenceType.general_account_reset,
        referenceId: resetId,
        amount: step.targetAmount.sub(before).abs(),
        balanceAfter: step.targetAmount,
        occurredAt: resetAt,
      },
      select: { id: true },
    });
  }

  // Realized PnL of an emptied holding is the ended epoch's result: the
  // aggregate row is reused by the next buy, so it starts at 0 again.
  const { positions } = plan;
  if (positions.length > 0) {
    if (
      positions.some(
        (position) =>
          !position.quantity.isZero() || !position.reservedQuantity.isZero(),
      )
    ) {
      throwGeneralAccountIntegrity(
        account.id,
        'a held position reached the reset after the blocker check',
      );
    }
    const rebased = await tx.position.updateMany({
      where: {
        id: { in: positions.map((position) => position.id) },
        tradingAccountId: account.id,
        quantity: 0,
        reservedQuantity: 0,
      },
      data: { realizedPnl: 0, realizedPnlKrw: 0 },
    });
    if (rebased.count !== positions.length) {
      throwGeneralAccountIntegrity(
        account.id,
        'a position changed while the reset held the account lock',
      );
    }
  }

  await tx.equitySnapshot.create({
    data: input.performanceService.buildResetOriginSnapshotData({
      tradingAccountId: account.id,
      resetId,
      targetKrwBalance: GENERAL_ACCOUNT_INITIAL_CAPITAL_KRW,
      resetAt,
    }),
    select: { id: true },
  });

  // Never fails, blocks or slows the reset (league-reset-carry.ts).
  await carryLeagueReturnsOverReset(tx, {
    tradingAccountId: account.id,
    newEpochSequence: plan.sequence,
    ended: input.endedEpoch,
  });
}

/**
 * The state just written must already read as a continuous epoch: principal =
 * target, latest snapshot = the new origin.
 */
export async function verifyGeneralAccountReset(
  tx: Prisma.TransactionClient,
  input: {
    account: GeneralAccountIntegrityTarget;
    resetId: string;
    performanceService: Pick<
      GeneralAccountPerformanceService,
      'requireContinuousPerformanceState'
    >;
  },
): Promise<void> {
  const settled =
    await input.performanceService.requireContinuousPerformanceState({
      account: input.account,
      client: tx,
    });
  if (
    settled.funding.epoch.resetId !== input.resetId ||
    !settled.funding.cumulativeExternalFundingKrw.equals(
      new Prisma.Decimal(GENERAL_ACCOUNT_INITIAL_CAPITAL_KRW),
    )
  ) {
    throwGeneralAccountIntegrity(
      input.account.id,
      'the reset did not settle into a new performance epoch',
    );
  }
}
