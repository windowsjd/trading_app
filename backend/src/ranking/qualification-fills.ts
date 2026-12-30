import { HttpStatus } from '@nestjs/common';
import {
  CurrencyCode,
  OrderSide,
  OrderStatus,
  Prisma,
  type FuturesOperation,
} from '../generated/prisma/client';
import { createApiError } from '../common/api-error';
import { setAdminDiagnosticContext } from '../common/admin-diagnostics';
import { findUsdKrwRatesAtOrBefore } from '../providers/fx-rate-snapshot-query';
import {
  rankingSourceScopeErrorCodes,
  throwRankingSourceScope,
} from './ranking-source-scope';

/**
 * The verified fills a final-ranking rule is judged from, in either mode
 * (docs/season-final-ranking-eligibility.md §3). Every amount comes with the
 * USD/KRW rate that belongs to the fill itself: a Spot order's execution-time
 * snapshot, or the snapshot a Futures execution pinned. Only a Futures
 * execution committed before that pin existed is looked up by its instant.
 * Missing or contradictory evidence is an integrity error, never "not
 * qualified" and never a guess.
 */

export const finalQualificationErrorCodes = {
  FX_EVIDENCE_MISSING: 'RANKING_QUALIFICATION_FX_EVIDENCE_MISSING',
  FX_EVIDENCE_MISMATCH: 'RANKING_QUALIFICATION_FX_EVIDENCE_MISMATCH',
  EXECUTION_EVIDENCE_INVALID:
    'RANKING_QUALIFICATION_EXECUTION_EVIDENCE_INVALID',
  CRITERIA_INVALID: 'RANKING_QUALIFICATION_CRITERIA_INVALID',
} as const;

export type QualificationFillClient = Pick<
  Prisma.TransactionClient,
  'order' | 'futuresExecution' | '$queryRaw'
>;

export type QualificationFill = {
  tradingAccountId: string;
  instrument: string;
  executedAt: Date;
  /** Spot `grossAmount` or Futures `notional`, in the fill's own currency. */
  amount: Prisma.Decimal;
  /** Futures only; 1 for Spot. */
  leverage: number;
  /** KRW per unit of `amount`; null for a KRW fill. */
  krwRate: Prisma.Decimal | null;
};

export const spotInstrumentKey = (assetId: string) => `spot:${assetId}`;
export const futuresInstrumentKey = (instrumentId: string) =>
  `futures:${instrumentId}`;

/** Fills that put money INTO an instrument: Futures side of the rule. */
export const FUTURES_ENTRY_OPERATIONS: readonly FuturesOperation[] = [
  'open',
  'increase',
];

export async function readQualificationFills(
  client: QualificationFillClient,
  input: {
    tradingAccountIds: readonly string[];
    /** Refuses an account the caller's scope does not own. */
    tradingAccount: Prisma.TradingAccountWhereInput;
    window: { startAt: Date; endAt: Date };
    /** Buys and Futures entries only: nothing else is even read. */
    investmentsOnly: boolean;
    /** Undated fills submitted earlier than this are outside the scope. */
    undatedSince?: Date;
    /** Ids for the operator's diagnostics. */
    scope: Record<string, string>;
  },
): Promise<QualificationFill[]> {
  const accountIds = new Set(input.tradingAccountIds);
  const accountScope = {
    tradingAccountId: { in: [...accountIds] },
    tradingAccount: input.tradingAccount,
  };
  const executedAt = { gte: input.window.startAt, lt: input.window.endAt };
  const spotSide = input.investmentsOnly ? { side: OrderSide.buy } : {};
  const [orders, undatedFillCount, executions] = await Promise.all([
    client.order.findMany({
      where: {
        ...accountScope,
        ...spotSide,
        status: OrderStatus.executed,
        executedAt,
      },
      orderBy: [{ tradingAccountId: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        tradingAccountId: true,
        assetId: true,
        currencyCode: true,
        grossAmount: true,
        executedAt: true,
        fxRateSnapshot: {
          select: {
            id: true,
            baseCurrency: true,
            quoteCurrency: true,
            rate: true,
          },
        },
      },
    }),
    // An executed fill without a time cannot be placed inside or outside the
    // window; skipping it would silently under-count.
    client.order.count({
      where: {
        ...accountScope,
        ...spotSide,
        status: OrderStatus.executed,
        executedAt: null,
        ...(input.undatedSince
          ? { submittedAt: { gte: input.undatedSince } }
          : {}),
      },
    }),
    client.futuresExecution.findMany({
      where: {
        ...accountScope,
        executedAt,
        ...(input.investmentsOnly
          ? { operation: { in: [...FUTURES_ENTRY_OPERATIONS] } }
          : {}),
      },
      orderBy: [{ tradingAccountId: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        tradingAccountId: true,
        instrumentId: true,
        notional: true,
        leverage: true,
        executedAt: true,
        fxRateSnapshot: {
          select: {
            id: true,
            baseCurrency: true,
            quoteCurrency: true,
            rate: true,
            effectiveAt: true,
            capturedAt: true,
          },
        },
      },
    }),
  ]);

  if (undatedFillCount > 0) {
    failQualificationEvidence(
      finalQualificationErrorCodes.EXECUTION_EVIDENCE_INVALID,
      'An executed season fill has no execution time.',
      input.scope,
    );
  }
  for (const { tradingAccountId } of [...orders, ...executions]) {
    if (!accountIds.has(tradingAccountId)) {
      throwRankingSourceScope(
        rankingSourceScopeErrorCodes.SEASON_RANKING_SOURCE_SCOPE_MISMATCH,
        `A fill of account ${tradingAccountId} was read for another account set.`,
      );
    }
  }

  const fills: QualificationFill[] = [];
  for (const order of orders) {
    const entities = {
      ...input.scope,
      tradingAccountId: order.tradingAccountId,
      orderId: order.id,
    };
    if (order.grossAmount === null || !order.grossAmount.gt(0)) {
      failQualificationEvidence(
        finalQualificationErrorCodes.EXECUTION_EVIDENCE_INVALID,
        'An executed season order has no positive executed amount.',
        entities,
      );
    }
    const fill = {
      tradingAccountId: order.tradingAccountId,
      instrument: spotInstrumentKey(order.assetId),
      executedAt: order.executedAt!,
      amount: order.grossAmount,
      leverage: 1,
    };

    if (order.currencyCode === CurrencyCode.KRW) {
      fills.push({ ...fill, krwRate: null });
      continue;
    }

    if (order.currencyCode !== CurrencyCode.USD) {
      failQualificationEvidence(
        finalQualificationErrorCodes.EXECUTION_EVIDENCE_INVALID,
        'An executed season order has an unsupported currency.',
        entities,
      );
    }

    const fx = order.fxRateSnapshot;
    if (!fx) {
      failQualificationEvidence(
        finalQualificationErrorCodes.FX_EVIDENCE_MISSING,
        'A USD season order has no execution-time USD/KRW evidence.',
        entities,
      );
    }
    if (
      fx.baseCurrency !== CurrencyCode.USD ||
      fx.quoteCurrency !== CurrencyCode.KRW ||
      !fx.rate.gt(0)
    ) {
      failQualificationEvidence(
        finalQualificationErrorCodes.FX_EVIDENCE_MISMATCH,
        'A USD season order references FX evidence that is not a positive USD/KRW rate.',
        { ...entities, fxRateSnapshotId: fx.id },
      );
    }

    fills.push({ ...fill, krwRate: fx.rate });
  }

  // Only executions without a pin (committed before executions pinned their
  // evidence) are looked up by instant; a pinned rate is never re-derived.
  const unpinnedInstants = [
    ...new Set(
      executions
        .filter((execution) => !execution.fxRateSnapshot)
        .map((execution) => execution.executedAt.toISOString()),
    ),
  ];
  const rates =
    unpinnedInstants.length > 0
      ? await findUsdKrwRatesAtOrBefore(client, unpinnedInstants)
      : new Map<string, { snapshotId: string; rate: Prisma.Decimal }>();

  for (const execution of executions) {
    const entities = {
      ...input.scope,
      tradingAccountId: execution.tradingAccountId,
      futuresExecutionId: execution.id,
    };
    if (
      !execution.notional.gt(0) ||
      !Number.isSafeInteger(execution.leverage) ||
      execution.leverage < 1
    ) {
      failQualificationEvidence(
        finalQualificationErrorCodes.EXECUTION_EVIDENCE_INVALID,
        'A season Futures execution has no positive notional or leverage.',
        entities,
      );
    }

    const pinned = execution.fxRateSnapshot;
    if (
      pinned &&
      (pinned.baseCurrency !== CurrencyCode.USD ||
        pinned.quoteCurrency !== CurrencyCode.KRW ||
        !pinned.rate.gt(0) ||
        pinned.effectiveAt.getTime() > execution.executedAt.getTime() ||
        pinned.capturedAt.getTime() > execution.executedAt.getTime())
    ) {
      failQualificationEvidence(
        finalQualificationErrorCodes.FX_EVIDENCE_MISMATCH,
        'A season Futures execution pins FX evidence that is not a positive USD/KRW rate held at its execution time.',
        { ...entities, fxRateSnapshotId: pinned.id },
      );
    }

    const rate =
      pinned?.rate ?? rates.get(execution.executedAt.toISOString())?.rate;
    if (!rate) {
      failQualificationEvidence(
        finalQualificationErrorCodes.FX_EVIDENCE_MISSING,
        'A season Futures execution has no USD/KRW evidence at or before its execution time.',
        entities,
      );
    }

    fills.push({
      tradingAccountId: execution.tradingAccountId,
      instrument: futuresInstrumentKey(execution.instrumentId),
      executedAt: execution.executedAt,
      amount: execution.notional,
      leverage: execution.leverage,
      krwRate: rate,
    });
  }

  return fills;
}

export function failQualificationEvidence(
  code: string,
  message: string,
  entities: Record<string, unknown>,
): never {
  setAdminDiagnosticContext({
    domain: 'RANKING',
    operation: 'SEASON_FINAL_QUALIFICATION',
    failureStage: 'trading_activity_evidence',
    entities,
    nextInvestigation: ['backend/docs/season-final-ranking-eligibility.md'],
  });
  throw createApiError(code, message, HttpStatus.INTERNAL_SERVER_ERROR);
}
