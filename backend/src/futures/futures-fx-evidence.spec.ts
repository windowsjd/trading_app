jest.mock('../generated/prisma/client', () => {
  const { Decimal } = jest.requireActual<
    typeof import('@prisma/client/runtime/client')
  >('@prisma/client/runtime/client');

  return {
    ...jest.requireActual<object>('../generated/prisma/enums'),
    Prisma: { Decimal },
  };
});

import { HttpException } from '@nestjs/common';
import { pinFuturesExecutionFxEvidence } from './futures-fx-evidence';

const executedAt = new Date('2026-11-03T01:00:00.000Z');

const RULES = {
  none: [null, null, null],
  turnover: [5, '3', null],
  investment: [3, null, '0.05'],
} as const;

function createTx(input: {
  rule: keyof typeof RULES;
  evidence?: { source: string; id: string; rate: string };
  /** The rule season the general account has entered, if any. */
  entered?: { startAt: Date; endAt: Date };
}) {
  const [count, turnover, investment] = RULES[input.rule];
  return {
    season: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({
        finalRankingMinTradedInstruments: count,
        finalRankingMinTurnoverRatio: turnover,
        finalRankingMinInvestmentRatio: investment,
      }),
    },
    generalSeasonEntry: {
      findFirst: jest.fn(
        ({
          where: { generalSeason },
        }: {
          where: {
            generalSeason: { startAt: { lte: Date }; endAt: { gt: Date } };
          };
        }) =>
          Promise.resolve(
            input.entered &&
              input.entered.startAt <= generalSeason.startAt.lte &&
              input.entered.endAt > generalSeason.endAt.gt
              ? { generalSeasonId: 'general-1' }
              : null,
          ),
      ),
    },
    $queryRaw: jest.fn(
      (strings: TemplateStringsArray, ...values: unknown[]) => {
        const instants = values[0] as string[];
        const source = strings.join('?').includes("'admin_manual'")
          ? 'admin_manual'
          : (values[1] as string);
        return Promise.resolve(
          input.evidence && input.evidence.source === source
            ? instants.map((at) => ({
                at,
                id: input.evidence!.id,
                rate: input.evidence!.rate,
              }))
            : [],
        );
      },
    ),
  };
}

/** Reduces a thrown error to primitives (never compares the error object). */
async function failureOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    const isHttp = error instanceof HttpException;
    const body = isHttp
      ? (error.getResponse() as { error?: { code?: string } })
      : undefined;
    return {
      status: isHttp ? error.getStatus() : null,
      code: body?.error?.code ?? null,
    };
  }
  return { status: null, code: 'NO_ERROR' };
}

describe('pinFuturesExecutionFxEvidence', () => {
  it('pins nothing for a beginner account', async () => {
    const tx = createTx({ rule: 'investment' });

    const pinned = await pinFuturesExecutionFxEvidence(tx as never, {
      mode: 'beginner',
      seasonId: null,
      tradingAccountId: 'account-1',
      executedAt,
    });

    expect(pinned === null).toBe(true);
    expect(tx.season.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(tx.generalSeasonEntry.findFirst).not.toHaveBeenCalled();
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it.each([
    ['during the entered season', -1, 1, 'fx-era'],
    ['at its start', 0, 1, 'fx-era'],
    ['at its end', -1, 0, null],
    ['before it', 1, 2, null],
    ['without an entry', null, null, null],
  ])(
    'pins a general execution %s of a season with a rule',
    async (_label, start, end, expected) => {
      const minutes = (value: number) =>
        new Date(executedAt.getTime() + value * 60_000);
      const tx = createTx({
        rule: 'none',
        evidence: { source: 'exchange_rate_api', id: 'fx-era', rate: '1385' },
        entered:
          start === null
            ? undefined
            : { startAt: minutes(start), endAt: minutes(end) },
      });

      const pinned = await pinFuturesExecutionFxEvidence(tx as never, {
        mode: 'general',
        seasonId: null,
        tradingAccountId: 'account-1',
        executedAt,
      });

      expect(pinned).toBe(expected);
      expect(tx.$queryRaw.mock.calls.length > 0).toBe(expected !== null);
      // Only a season with a rule is asked for.
      expect(tx.generalSeasonEntry.findFirst.mock.calls[0][0]).toMatchObject({
        where: {
          tradingAccountId: 'account-1',
          generalSeason: { finalRankingMinInstruments: { not: null } },
        },
      });
    },
  );

  it('pins nothing in a season without an eligibility rule, even without any FX', async () => {
    const tx = createTx({ rule: 'none' });

    const pinned = await pinFuturesExecutionFxEvidence(tx as never, {
      mode: 'season',
      seasonId: 'season-1',
      tradingAccountId: 'account-1',
      executedAt,
    });

    expect(pinned === null).toBe(true);
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it.each(['turnover' as const, 'investment' as const])(
    'pins the settlement-rule USD/KRW evidence held at the execution instant (%s rule)',
    async (rule) => {
      const tx = createTx({
        rule,
        evidence: {
          source: 'exchange_rate_api',
          id: 'fx-era',
          rate: '1385.12',
        },
      });

      const pinned = await pinFuturesExecutionFxEvidence(tx as never, {
        mode: 'season',
        seasonId: 'season-1',
        tradingAccountId: 'account-1',
        executedAt,
      });

      expect(pinned).toBe('fx-era');
      // Tiingo, Korea EXIM, then exchange_rate_api; the exact execution instant.
      expect(tx.$queryRaw).toHaveBeenCalledTimes(3);
      expect(tx.$queryRaw.mock.calls[0][1]).toEqual([executedAt.toISOString()]);
    },
  );

  it('refuses the execution in a rule season when no USD/KRW evidence was held', async () => {
    const tx = createTx({ rule: 'investment' });

    const failure = await failureOf(
      pinFuturesExecutionFxEvidence(tx as never, {
        mode: 'season',
        seasonId: 'season-1',
        tradingAccountId: 'account-1',
        executedAt,
      }),
    );

    expect(failure.status).toBe(409);
    expect(failure.code).toBe('FUTURES_FX_EVIDENCE_UNAVAILABLE');
    // Provider sources, then the approved manual fallback, all consulted.
    expect(tx.$queryRaw).toHaveBeenCalledTimes(4);
  });
});
