jest.mock('../generated/prisma/client', () => ({
  ...jest.requireActual<object>('../generated/prisma/enums'),
  PrismaClient: class PrismaClient {},
  Prisma: jest.requireActual<object>('@prisma/client/runtime/client'),
}));

import { HttpException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { PortfolioValuationService } from '../portfolio/portfolio-valuation.service';
import {
  GeneralSeasonEntryService,
  type SeasonEntryChoice,
} from './general-season-entry.service';
import { GeneralSeasonResetService } from './general-season-reset.service';

const D = (value: string | number) => new Prisma.Decimal(value);
const MINUTE = 60_000;
const from = (minutes: number) => new Date(Date.now() + minutes * MINUTE);
const market = () => {
  throw new Error('no price, rate or Mark exists');
};

type Row = Record<string, unknown> & { id: string };

/**
 * One general account opened DURING the running season, still as it was
 * opened: 10,000,000 KRW and nothing else. The valuation is the product's
 * own, and every read of a price, a rate or a Mark fails.
 */
function harness({ start = -10, end = 10, entry = null as Row | null } = {}) {
  const account = {
    id: 'account',
    userId: 'user',
    mode: 'general',
    status: 'active',
    openedAt: from(-5),
  };
  const wallet = (
    walletScope: string,
    currencyCode: string,
    amount: number,
  ) => ({
    walletScope,
    currencyCode,
    balanceAmount: D(amount),
  });
  const stored: { entry: Row | null } = { entry };
  const resetWrites = jest.fn();
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ status: 'active' }]),
    $executeRaw: jest.fn().mockResolvedValue(1),
    tradingAccount: {
      findUnique: jest.fn().mockResolvedValue({
        ...account,
        initialCapitalKrw: D(10_000_000),
        seasonParticipant: null,
        cashWallets: [
          wallet('securities', 'KRW', 10_000_000),
          wallet('securities', 'USD', 0),
          wallet('crypto_spot', 'USD', 0),
          wallet('crypto_futures', 'USD', 0),
        ],
        positions: [],
        futuresPositions: [],
      }),
    },
    assetPriceSnapshot: { findFirst: market, findMany: market },
    fxRateSnapshot: { findFirst: market, findMany: market },
    futuresMarkSnapshot: { findFirst: market, findMany: market },
    generalSeason: {
      findUnique: jest.fn().mockResolvedValue({
        id: 's1',
        status: 'active',
        startAt: from(start),
        endAt: from(end),
      }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    generalSeasonEntry: {
      findUnique: jest.fn(() => Promise.resolve(stored.entry)),
      findUniqueOrThrow: jest.fn(() => Promise.resolve(stored.entry)),
      create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        stored.entry = { ...data, id: 'entry', createdAt: new Date() };
        return Promise.resolve({ id: 'entry' });
      }),
    },
    generalAccountReset: {
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn().mockResolvedValue(null),
    },
  };
  const prisma = {
    $transaction: (work: (client: typeof tx) => unknown) => work(tx),
  };
  const access = {
    getOwnedAccountOrThrow: jest.fn().mockResolvedValue(account),
  };
  const service = new GeneralSeasonEntryService(
    prisma as never,
    access as never,
    new PortfolioValuationService(prisma as never),
    { closeAccountSeasons: jest.fn().mockResolvedValue(undefined) } as never,
    { write: resetWrites } as never,
  );
  const resets = new GeneralSeasonResetService(
    prisma as never,
    access as never,
    { write: resetWrites } as never,
    { republish: jest.fn() } as never,
  );
  return {
    stored,
    create: tx.generalSeasonEntry.create,
    resetWrites,
    enter: async (choice: SeasonEntryChoice) =>
      (await service.enter('user', 'account', { seasonId: 's1', choice })).data,
    reset: () =>
      resets.reset('user', 'account', { seasonId: 's1', idempotencyKey: 'k' }),
  };
}
const refusal = async (work: Promise<unknown>) => {
  const caught = await work.then(
    () => null,
    (error: unknown) => error,
  );
  const { error } = (caught as HttpException).getResponse() as {
    error: { code: string; details?: { reason?: string } };
  };
  return [error.code, error.details?.reason ?? null];
};

describe('entering with an account opened during the season', () => {
  it('confirms 10,000,000 at 0% from cash alone, without any market data', async () => {
    const h = harness();
    const confirmed = await h.enter('carry_over');
    expect([confirmed.duplicate, confirmed.baselineKrw]).toEqual([
      false,
      '10000000.00000000',
    ]);
    // Cash is not an investment: nothing was carried into any instrument.
    expect(h.stored.entry?.carriedInvestmentsJson).toEqual({});
    const { baselineReason, returnRate, baselineAt } = h.stored.entry as Row & {
      baselineReason: string;
      returnRate: Prisma.Decimal;
      baselineAt: Date;
    };
    expect([baselineReason, returnRate.toFixed(2)]).toEqual([
      'carry_over',
      '0.00',
    ]);
    // The confirmation instant, not the opening five minutes ago.
    expect(Date.now() - baselineAt.getTime() < MINUTE).toBe(true);
  });

  it('answers a retry with the first result and refuses the other choice', async () => {
    const h = harness();
    await h.enter('carry_over');
    expect((await h.enter('carry_over')).duplicate).toBe(true);
    expect(await refusal(h.enter('reset'))).toEqual([
      'GENERAL_SEASON_ALREADY_ENTERED',
      null,
    ]);
    expect(h.create).toHaveBeenCalledTimes(1);
    expect(h.resetWrites).not.toHaveBeenCalled();
  });

  it('reads an automatic entry of an old version as carried over', async () => {
    const h = harness({
      entry: {
        id: 'old',
        baselineReason: 'account_opened',
        baselineKrw: D(10_000_000),
        baselineAt: from(-5),
        createdAt: from(-5),
      },
    });
    expect((await h.enter('carry_over')).duplicate).toBe(true);
    expect(await refusal(h.enter('reset'))).toEqual([
      'GENERAL_SEASON_ALREADY_ENTERED',
      null,
    ]);
    expect(h.create).not.toHaveBeenCalled();
  });

  it.each([
    ['before the start', 1, 10],
    ['after the end', -10, -1],
  ])('is refused %s', async (_label, start, end) => {
    const h = harness({ start, end });
    expect(await refusal(h.enter('carry_over'))).toEqual([
      'GENERAL_SEASON_ENTRY_UNAVAILABLE',
      'SEASON_NOT_ACTIVE',
    ]);
    expect(h.stored.entry).toBeNull();
  });

  it('has no free reset before the entry', async () => {
    const h = harness();
    expect(await refusal(h.reset())).toEqual([
      'GENERAL_SEASON_RESET_UNAVAILABLE',
      'ENTRY_REQUIRED',
    ]);
    expect(h.resetWrites).not.toHaveBeenCalled();
    expect(h.stored.entry).toBeNull();
  });
});
