import { HttpStatus, Injectable } from '@nestjs/common';
import { setAdminDiagnosticContext } from '../common/admin-diagnostics';
import { createApiError } from '../common/api-error';
import type {
  FuturesDirection,
  FuturesLimitOrder,
  Prisma,
} from '../generated/prisma/client';
import { PortfolioValuationError } from '../portfolio/portfolio-valuation.policy';
import {
  PortfolioValuationService,
  type PortfolioValuationSourceReads,
} from '../portfolio/portfolio-valuation.service';
import { valuedFuturesPositions } from '../portfolio/valued-futures';
import { PrismaService } from '../prisma/prisma.service';
import {
  TradingAccountAccessService,
  type OwnedTradingAccount,
} from '../trading-accounts/trading-account-access.service';
import {
  assessExposure,
  limitEntryCancelNotice,
  limitEntryNotional,
  MAX_EFFECTIVE_LEVERAGE,
  type FuturesExposure,
  type LimitEntryCancelNotice,
  type LimitEntryTerms,
} from './futures-effective-leverage';
import {
  EFFECTIVE_LEVERAGE_CANCEL_REASON,
  FUTURES_EFFECTIVE_LEVERAGE_EXCEEDED,
  FUTURES_EFFECTIVE_LEVERAGE_UNAVAILABLE,
} from './futures-entry-cap.codes';
import { futuresError } from './futures-error';
import { readFuturesMark } from './futures-mark';
import { futuresDecimal } from './futures-math';
import { futuresInstrumentInclude } from './futures.presenter';

type Client = PrismaService | Prisma.TransactionClient;

/**
 * General accounts always, also between seasons: a position built up while no
 * season runs could otherwise be carried into the next one. Season accounts
 * from the first season created with the investment rule. Never beginner.
 */
export function effectiveLeverageCapApplies(
  account: Pick<OwnedTradingAccount, 'mode' | 'seasonParticipant'>,
): boolean {
  return (
    account.mode === 'general' ||
    (account.mode === 'season' &&
      (account.seasonParticipant?.season.finalRankingMinInvestmentRatio ??
        null) !== null)
  );
}

/**
 * Reads one account's exposure and applies the cap (futures-effective-leverage
 * holds the arithmetic). Total assets are the ranking's own live valuation of
 * the whole account; when that is not possible nothing is estimated and the
 * entry is refused. Reductions, closes, TP/SL, liquidations and leverage
 * changes never come here.
 */
@Injectable()
export class FuturesEntryCapService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: TradingAccountAccessService,
    private readonly valuation: PortfolioValuationService = new PortfolioValuationService(
      prisma,
    ),
  ) {}

  /**
   * Refuses `addedUsd` more position amount. Inside the entry's own
   * transaction, under the account lock, so two concurrent entries cannot
   * pass together. `pending` counts the submitted limit entries too, except
   * the one being changed; a fill does not count them.
   */
  async assertEntry(
    tx: Prisma.TransactionClient,
    input: {
      account: OwnedTradingAccount;
      at: Date;
      addedUsd: Prisma.Decimal;
      pending: 'counted' | 'ignored';
      exceptOrderId?: string;
      /** Marks this transaction already selected, by instrument. */
      marks?: PortfolioValuationSourceReads['futuresMarks'];
    },
  ): Promise<void> {
    const { account, at } = input;
    if (!effectiveLeverageCapApplies(account)) return;
    const exposure = await this.readExposure(tx, account.id, at, input.marks);
    if (!exposure)
      futuresError(
        FUTURES_EFFECTIVE_LEVERAGE_UNAVAILABLE,
        'Total assets could not be verified, so a new Futures entry is unavailable. Please try again.',
      );
    const pendingUsd =
      input.pending === 'counted'
        ? sumNotional(
            await readPending(tx, account.id),
            (row) => row.id !== input.exceptOrderId,
          )
        : futuresDecimal('0');
    if (!assessExposure(exposure, pendingUsd.add(input.addedUsd)).exceeded)
      return;
    setAdminDiagnosticContext({
      failureStage: 'futures_effective_leverage',
      evidence: {
        financialGuard: {
          guardName: 'futures_effective_leverage',
          observation: 'mutation_plan',
          mutationResult: 'rejected',
          failureReason: EFFECTIVE_LEVERAGE_CANCEL_REASON,
        },
      },
    });
    throw createApiError(
      FUTURES_EFFECTIVE_LEVERAGE_EXCEEDED,
      'Futures positions cannot exceed 5 times the total assets.',
      HttpStatus.CONFLICT,
      {
        maxEffectiveLeverage: MAX_EFFECTIVE_LEVERAGE,
        remainingNotionalUsd: assessExposure(
          exposure,
          pendingUsd,
        ).remainingUsd.toFixed(8),
      },
    );
  }

  /** The cancel notice of each given submitted entry; none when the cap does
   * not apply or the total assets cannot be valued now. */
  async cancelNotices(
    account: OwnedTradingAccount,
    rows: readonly FuturesLimitOrder[],
    at: Date,
  ): Promise<Map<string, LimitEntryCancelNotice>> {
    if (rows.length === 0 || !effectiveLeverageCapApplies(account))
      return new Map();
    const [exposure, pending] = await Promise.all([
      this.readExposure(this.prisma, account.id, at),
      readPending(this.prisma, account.id),
    ]);
    if (!exposure) return new Map();
    return new Map(
      rows.map((row) => [
        row.id,
        limitEntryCancelNotice(
          exposure,
          row,
          sumNotional(pending, (other) => other.id !== row.id),
          exposure.positions.find(
            (position) => position.instrumentId === row.instrumentId,
          )?.markPrice,
        ),
      ]),
    );
  }

  /**
   * What the order screen shows before an order is sent: how much position
   * amount still fits and, for a limit entry, its cancel notice. Guidance
   * only; the command checks again under its locks.
   */
  async read(
    userId: string | undefined,
    accountId: string,
    query: EntryLimitQuery,
    now: Date,
  ) {
    if (!userId)
      futuresError('UNAUTHORIZED', 'Unauthorized', HttpStatus.UNAUTHORIZED);
    const account = await this.access.getOwnedAccountOrThrow(userId, accountId);
    const order = previewedOrder(query);
    const respond = (
      state: 'available' | 'not_applicable' | 'unavailable',
      remainingNotionalUsd: string | null = null,
      cancelNotice: LimitEntryCancelNotice = null,
    ) => ({
      success: true as const,
      data: {
        tradingAccountId: accountId,
        state,
        maxEffectiveLeverage:
          state === 'not_applicable' ? null : MAX_EFFECTIVE_LEVERAGE,
        remainingNotionalUsd,
        /** Echoed, so an answer is never shown for other terms. */
        order,
        cancelNotice,
        evaluatedAt: now.toISOString(),
      },
    });
    if (!effectiveLeverageCapApplies(account)) return respond('not_applicable');
    const [exposure, pending] = await Promise.all([
      this.readExposure(this.prisma, accountId, now),
      readPending(this.prisma, accountId),
    ]);
    if (!exposure) return respond('unavailable');
    const pendingUsd = sumNotional(pending);
    return respond(
      'available',
      assessExposure(exposure, pendingUsd).remainingUsd.toFixed(8),
      order &&
        limitEntryCancelNotice(
          exposure,
          order,
          pendingUsd,
          await this.currentMark(order.instrumentId, now),
        ),
    );
  }

  private async currentMark(instrumentId: string, now: Date) {
    const instrument = await this.prisma.futuresInstrument.findUnique({
      where: { id: instrumentId },
      include: futuresInstrumentInclude,
    });
    const mark =
      instrument &&
      (await readFuturesMark(this.prisma, instrument, now, false));
    return mark ? mark.price : null;
  }

  /** Null when the account cannot be valued now: nothing is estimated. */
  private async readExposure(
    client: Client,
    accountId: string,
    at: Date,
    marks?: PortfolioValuationSourceReads['futuresMarks'],
  ): Promise<FuturesExposure | null> {
    const workflow = 'live_portfolio_valuation';
    try {
      const valuation = await this.valuation.calculateTradingAccountValuation(
        accountId,
        at,
        workflow,
        client,
        {
          client,
          valuationAtMs: at.getTime(),
          workflow,
          assetPrices: new Map(),
          ...(marks ? { futuresMarks: marks } : {}),
        },
      );
      const usdKrwRate =
        valuation.usdKrwRate ?? (await this.liveUsdKrw(client, at));
      return usdKrwRate
        ? {
            totalAssetKrw: futuresDecimal(valuation.totalAssetKrw),
            usdKrwRate: futuresDecimal(usdKrwRate),
            positions: valuedFuturesPositions(valuation),
          }
        : null;
    } catch (caught) {
      if (!(caught instanceof PortfolioValuationError)) throw caught;
      setAdminDiagnosticContext({
        failureStage: 'futures_effective_leverage_valuation',
        entities: { tradingAccountId: accountId },
        evidence: { valuationCode: caught.code },
      });
      return null;
    }
  }

  /** An account without any USD value was valued without a rate; its limit is
   * still an amount in USD. Only the rate that valuation would accept now. */
  private async liveUsdKrw(client: Client, at: Date) {
    const selected = await this.valuation.selectUsdKrwAsOf(at, client);
    return selected?.policy === 'live'
      ? selected.snapshot.rate.toString()
      : null;
  }
}

type EntryLimitQuery = Partial<
  Record<'instrumentId' | 'direction' | 'quantity' | 'limitPrice', string>
>;

/** The limit entry being written on the screen, all four terms or none. */
function previewedOrder(
  query: EntryLimitQuery,
): (LimitEntryTerms & { quantity: string; limitPrice: string }) | null {
  const { instrumentId, direction, quantity, limitPrice } = query;
  if ([instrumentId, direction, quantity, limitPrice].every((v) => !v))
    return null;
  const positive = (value: string | undefined): value is string =>
    /^\d{1,16}(\.\d{1,8})?$/u.test(value ?? '') && futuresDecimal(value!).gt(0);
  if (
    !instrumentId ||
    instrumentId.length > 200 ||
    !['long', 'short'].includes(direction ?? '') ||
    !positive(quantity) ||
    !positive(limitPrice)
  )
    futuresError(
      'INVALID_FUTURES_ENTRY_LIMIT_QUERY',
      'Invalid Futures entry.',
      HttpStatus.BAD_REQUEST,
    );
  return {
    instrumentId,
    direction: direction as FuturesDirection,
    quantity: futuresDecimal(quantity).toFixed(8),
    limitPrice: futuresDecimal(limitPrice).toFixed(8),
  };
}

type PendingEntry = Pick<FuturesLimitOrder, 'id' | 'quantity' | 'limitPrice'>;

function readPending(
  client: Client,
  tradingAccountId: string,
): Promise<PendingEntry[]> {
  return client.futuresLimitOrder.findMany({
    where: { tradingAccountId, status: 'submitted' },
    select: { id: true, quantity: true, limitPrice: true },
  });
}

function sumNotional(
  rows: readonly PendingEntry[],
  counted: (row: PendingEntry) => boolean = () => true,
) {
  return rows
    .filter(counted)
    .reduce(
      (sum, row) => sum.add(limitEntryNotional(row)),
      futuresDecimal('0'),
    );
}
