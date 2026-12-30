jest.mock('../generated/prisma/client', () => ({
  ...jest.requireActual<object>('../generated/prisma/enums'),
  PrismaClient: class PrismaClient {},
  Prisma: jest.requireActual<object>('@prisma/client/runtime/client'),
}));
jest.mock('./futures-instrument-coverage', () => ({
  verifiedFuturesInstrument: () => true,
}));
jest.mock('./futures-last-price', () => ({ readFuturesLastPrice: jest.fn() }));
jest.mock('./futures-mark', () => ({ readFuturesMark: jest.fn() }));

import { HttpException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { PortfolioValuationError } from '../portfolio/portfolio-valuation.policy';
import { FuturesEntryCapService } from './futures-entry-cap.service';
import { readFuturesLastPrice } from './futures-last-price';
import { FuturesLimitService } from './futures-limit.service';
import { readFuturesMark } from './futures-mark';

const D = (value: string | number) => new Prisma.Decimal(value);
const NOW = new Date('2027-01-10T00:00:00Z');
const RATE = 1_000;

type Held = {
  instrumentId?: string;
  direction?: string;
  quantity: string;
  mark?: string;
  entry?: string;
};
type Order = {
  id: string;
  instrumentId?: string;
  direction?: 'long' | 'short';
  quantity: string;
  limitPrice: string;
};
type Mode = 'general' | 'beginner' | 'season' | 'old_season';

/**
 * One account with total assets of 10,000,000 KRW at 1,000 KRW per USD, so
 * 50,000 USD of positions fit. `btc` trades at 100 unless `price` says so.
 */
function harness({
  mode = 'general' as Mode,
  totalKrw = '10000000',
  held = [] as Held[],
  pending = [] as Order[],
  valuable = true,
  price = '100',
} = {}) {
  const state = { held, totalKrw, valuable, price };
  const orders = pending.map((order) => row(order));
  function row(order: Order) {
    return {
      instrumentId: 'btc',
      direction: 'long' as const,
      ...order,
      tradingAccountId: 'account',
      marginMode: 'isolated' as const,
      leverage: 10,
      quantity: D(order.quantity),
      limitPrice: D(order.limitPrice),
      reservedAmount: D(1),
      status: 'submitted' as string,
      idempotencyKey: order.id,
      requestHash: '',
      executionId: null,
      responsePayloadJson: null,
      terminalReason: null as string | null,
      leverageChangePositionId: null,
      leverageChangeFrom: null,
      createdAt: new Date(+NOW - 60_000),
      revisedAt: null,
      revision: 0,
      endedAt: null as Date | null,
      instrument: { id: order.instrumentId ?? 'btc', underlyingAsset: {} },
      tradingAccount: { userId: 'user' },
      conditionalEntry: null,
      protection: null,
    };
  }
  const account = {
    id: 'account',
    userId: 'user',
    status: 'active',
    mode: mode === 'old_season' ? 'season' : mode,
    seasonParticipant:
      mode === 'season' || mode === 'old_season'
        ? {
            season: {
              finalRankingMinInvestmentRatio:
                mode === 'season' ? D('0.05') : null,
            },
          }
        : null,
  };
  const wallet = {
    id: 'wallet',
    tradingAccountId: 'account',
    walletScope: 'crypto_futures',
    currencyCode: 'USD',
    balanceAmount: D(1_000_000),
    reservedAmount: D(0),
  };
  const matches = (
    order: ReturnType<typeof row>,
    where: Record<string, unknown>,
  ) =>
    Object.entries(where).every(
      ([key, value]) => order[key as keyof typeof order] === value,
    );
  const tx = {
    // Only the clock answers; no general season is running.
    $queryRaw: jest.fn((sql: TemplateStringsArray) =>
      Promise.resolve(
        sql.join('').includes('general_season_entries') ? [] : [{ now: NOW }],
      ),
    ),
    $executeRaw: jest.fn().mockResolvedValue(1),
    tradingAccount: {
      findUniqueOrThrow: jest.fn().mockResolvedValue(account),
    },
    cashWallet: {
      findFirst: jest.fn().mockResolvedValue(wallet),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    futuresPosition: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      aggregate: jest
        .fn()
        .mockResolvedValue({ _sum: { isolatedMargin: D(0) } }),
    },
    futuresInstrument: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve({ id: where.id, underlyingAsset: {} }),
      ),
    },
    futuresLimitOrder: {
      findUnique: jest.fn(
        ({ where }: { where: { id?: string } }) =>
          Promise.resolve(orders.find((order) => order.id === where.id)) ??
          null,
      ),
      findUniqueOrThrow: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(orders.find((order) => order.id === where.id)),
      ),
      findFirst: jest.fn(({ where }: { where: Record<string, unknown> }) =>
        Promise.resolve(orders.find((order) => matches(order, where)) ?? null),
      ),
      findMany: jest.fn(({ where }: { where: Record<string, unknown> }) =>
        Promise.resolve(orders.filter((order) => matches(order, where))),
      ),
      count: jest.fn().mockResolvedValue(orders.length),
      create: jest.fn(({ data }: { data: Order }) => {
        const created = row({ ...data, id: 'created' });
        orders.push(created);
        return Promise.resolve(created);
      }),
      update: jest.fn(
        ({ where, data }: { where: { id: string }; data: object }) => {
          const order = orders.find((each) => each.id === where.id)!;
          return Promise.resolve(Object.assign(order, data));
        },
      ),
    },
    pendingOrderModification: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn(),
    },
    protectionGroup: {
      findUnique: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
    },
    entryTpSlPlan: {
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
  };
  const prisma = {
    ...tx,
    $transaction: jest.fn((work: (client: typeof tx) => unknown) => work(tx)),
  };
  const valuate = jest.fn(() =>
    state.valuable
      ? Promise.resolve({
          totalAssetKrw: state.totalKrw,
          usdKrwRate: String(RATE),
          positionValues: [],
          futuresValuationJson: {
            positions: state.held.map((position) => ({
              instrumentId: 'btc',
              direction: 'long',
              averageEntryPrice: position.entry ?? '100',
              markPrice: position.mark ?? '100',
              ...position,
            })),
          },
        })
      : Promise.reject(
          new PortfolioValuationError('ASSET_PRICE_UNAVAILABLE', 'none'),
        ),
  );
  const access = {
    getOwnedAccountOrThrow: jest.fn().mockResolvedValue(account),
  };
  const cap = new FuturesEntryCapService(
    prisma as never,
    access as never,
    {
      calculateTradingAccountValuation: valuate,
      selectUsdKrwAsOf: jest.fn().mockResolvedValue(null),
    } as never,
  );
  /** Stands in for the execution core: its cap check, then a fill. */
  const execute = jest.fn(
    async (
      _user: string,
      _account: string,
      body: { quantity: string },
      _child: undefined,
      limitEntryId?: string,
    ) => {
      await cap.assertEntry(tx as never, {
        account: account as never,
        at: NOW,
        addedUsd: D(body.quantity).mul(state.price),
        pending: limitEntryId ? 'ignored' : 'counted',
      });
      const order = orders.find((each) => each.id === limitEntryId);
      if (order) order.status = 'executed';
    },
  );
  const limits = new FuturesLimitService(
    prisma as never,
    access as never,
    {
      entryCap: cap,
      dbNow: jest.fn().mockResolvedValue(NOW),
      assertTradable: jest.fn(),
      instrument: (_client: unknown, id: string) =>
        Promise.resolve({ id, underlyingAsset: {} }),
      wallet: jest.fn().mockResolvedValue(wallet),
      execute,
    } as never,
  );
  const quote = () =>
    Promise.resolve({
      id: 'price',
      price: D(state.price),
      effectiveAt: NOW,
      capturedAt: NOW,
    } as never);
  jest.mocked(readFuturesLastPrice).mockImplementation(quote);
  jest.mocked(readFuturesMark).mockImplementation(quote);
  return {
    state,
    orders,
    cap,
    limits,
    account,
    valuate,
    tx,
    assert: (
      addedUsd: string,
      pendingOrders: 'counted' | 'ignored' = 'counted',
    ) =>
      outcome(
        cap.assertEntry(tx as never, {
          account: account as never,
          at: NOW,
          addedUsd: D(addedUsd),
          pending: pendingOrders,
        }),
      ),
    register: (quantity: string, limitPrice: string, instrumentId = 'eth') =>
      outcome(
        limits.create('user', 'account', {
          instrumentId,
          direction: 'long',
          marginMode: 'isolated',
          leverage: 10,
          quantity,
          limitPrice,
          idempotencyKey: `k-${quantity}`,
        }),
      ),
    notices: async () => {
      const { data } = await limits.read('user', 'account');
      return data.orders.map((order) => order.cancelNotice);
    },
  };
}

/** 'ok', or the code and the remaining amount of a refusal. */
async function outcome(work: Promise<unknown>) {
  try {
    await work;
    return 'ok';
  } catch (caught) {
    if (!(caught instanceof HttpException)) throw caught;
    const { error } = caught.getResponse() as {
      error: { code: string; details?: { remainingNotionalUsd?: string } };
    };
    return [
      caught.getStatus(),
      error.code,
      error.details?.remainingNotionalUsd ?? null,
    ];
  }
}
const exceeded = (remaining: string) => [
  409,
  'FUTURES_EFFECTIVE_LEVERAGE_EXCEEDED',
  remaining,
];

beforeAll(() => {
  process.env.FUTURES_TRADING_MODE = 'ENABLED';
  process.env.GENERAL_TRADE_FEE_RATE = '0.001000';
});

describe('the cap of one account', () => {
  it('allows exactly 5 times the total assets', async () => {
    const h = harness();
    expect(await h.assert('50000')).toBe('ok');
    expect(await h.assert('50000.00000001')).toEqual(
      exceeded('50000.00000000'),
    );
  });

  it('counts long, short, other contracts and what is pending', async () => {
    const h = harness({
      held: [
        { quantity: '100' },
        { quantity: '50', direction: 'short' },
        { quantity: '10', instrumentId: 'eth', mark: '1000' },
      ],
      pending: [{ id: 'a', quantity: '100', limitPrice: '90' }],
    });
    // 10,000 + 5,000 + 10,000 open and 9,000 pending leave 16,000.
    expect(await h.assert('16000')).toBe('ok');
    expect(await h.assert('16001')).toEqual(exceeded('16000.00000000'));
    expect(await h.assert('25000', 'ignored')).toBe('ok');
  });

  it('refuses any addition past the cap', async () => {
    const h = harness({ totalKrw: '1000000', held: [{ quantity: '60' }] });
    expect(await h.assert('0.01')).toEqual(exceeded('0.00000000'));
  });

  it('refuses when the total assets cannot be valued, without a guess', async () => {
    const h = harness({ valuable: false });
    expect(await h.assert('1')).toEqual([
      409,
      'FUTURES_EFFECTIVE_LEVERAGE_UNAVAILABLE',
      null,
    ]);
  });

  it.each([
    ['general', true],
    ['season', true],
    ['old_season', false],
    ['beginner', false],
  ] as Array<[Mode, boolean]>)(
    'applies to a %s account: %s',
    async (mode, applies) => {
      const h = harness({ mode });
      const result = await h.assert('60000');
      expect(result === 'ok').toBe(!applies);
      expect(h.valuate.mock.calls.length).toBe(applies ? 1 : 0);
    },
  );
});

describe('limit entries', () => {
  it('is refused at registration with the pending ones counted', async () => {
    const h = harness({
      pending: [{ id: 'a', quantity: '300', limitPrice: '100' }],
    });
    expect(await h.register('200.1', '100')).toEqual(
      exceeded('20000.00000000'),
    );
    expect(h.tx.futuresLimitOrder.create).not.toHaveBeenCalled();
    expect(await h.register('200', '100')).toBe('ok');
    // Two that fit one by one do not fit together.
    expect(await h.register('1', '100', 'sol')).toEqual(exceeded('0.00000000'));
  });

  it('answers a retried registration before the cap', async () => {
    const h = harness();
    expect(await h.register('100', '100')).toBe('ok');
    const [first] = h.orders;
    h.tx.futuresLimitOrder.findUnique.mockResolvedValue(first as never);
    first.requestHash = (
      h.tx.futuresLimitOrder.create.mock.calls[0] as unknown as [
        { data: { requestHash: string } },
      ]
    )[0].data.requestHash;
    h.state.totalKrw = '1';
    expect(await h.register('100', '100')).toBe('ok');
    expect(h.orders).toHaveLength(1);
  });

  it('fills on the positions and total assets of that moment', async () => {
    const h = harness({
      pending: [
        { id: 'a', quantity: '400', limitPrice: '100' },
        { id: 'b', instrumentId: 'eth', quantity: '400', limitPrice: '90' },
      ],
    });
    // The other pending entry does not hold it back.
    expect(await h.limits.evaluate('a')).toEqual({ state: 'executed' });
  });

  it('ends instead of filling past the cap, releases and says why', async () => {
    const h = harness({
      held: [{ quantity: '300' }],
      pending: [{ id: 'a', quantity: '201', limitPrice: '100' }],
    });
    expect(await h.limits.evaluate('a')).toEqual({
      state: 'effective_leverage_exceeded',
    });
    expect(h.orders[0]).toMatchObject({
      status: 'canceled',
      terminalReason: 'effective_leverage_exceeded',
      endedAt: NOW,
    });
    // The reservation went back once.
    expect(h.tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(await h.limits.evaluate('a')).toEqual({ state: 'terminal' });
  });

  it('stays pending when it fits again before the cancel', async () => {
    const h = harness({
      held: [{ quantity: '300' }],
      pending: [{ id: 'a', quantity: '201', limitPrice: '100' }],
    });
    // The execution refuses; the position is then reduced before the lock.
    h.valuate.mockImplementationOnce(() => {
      const refused = {
        totalAssetKrw: '10000000',
        usdKrwRate: '1000',
        positionValues: [],
        futuresValuationJson: {
          positions: [
            {
              instrumentId: 'btc',
              direction: 'long',
              quantity: '300',
              averageEntryPrice: '100',
              markPrice: '100',
            },
          ],
        },
      };
      h.state.held = [{ quantity: '100' }];
      return Promise.resolve(refused);
    });
    expect(await h.limits.evaluate('a')).toEqual({ state: 'retry' });
    expect(h.orders[0].status).toBe('submitted');
    expect(await h.limits.evaluate('a')).toEqual({ state: 'executed' });
  });

  it('waits when the total assets cannot be valued at the fill', async () => {
    const h = harness({
      pending: [{ id: 'a', quantity: '1', limitPrice: '100' }],
    });
    h.state.valuable = false;
    expect(await outcome(h.limits.evaluate('a'))).toEqual([
      409,
      'FUTURES_EFFECTIVE_LEVERAGE_UNAVAILABLE',
      null,
    ]);
    expect(h.orders[0].status).toBe('submitted');
  });

  it('keeps an older season and a beginner account as they were', async () => {
    for (const mode of ['old_season', 'beginner'] as const) {
      const h = harness({
        mode,
        pending: [{ id: 'a', quantity: '9000', limitPrice: '100' }],
      });
      expect(await h.notices()).toEqual([null]);
      expect(h.valuate).not.toHaveBeenCalled();
    }
  });
});

describe('the pending list', () => {
  it('names a notice that follows the positions and the price', async () => {
    const h = harness({
      held: [{ quantity: '300' }],
      pending: [{ id: 'a', quantity: '154.63917526', limitPrice: '97' }],
    });
    expect(await h.notices()).toEqual(['possible']);
    h.state.held = [{ quantity: '350' }];
    expect(await h.notices()).toEqual(['immediate']);
    h.state.held = [{ quantity: '50' }];
    expect(await h.notices()).toEqual([null]);
    h.state.valuable = false;
    expect(await h.notices()).toEqual([null]);
  });

  it('cancels at its price what it announced as canceled', async () => {
    const h = harness({
      held: [{ quantity: '300' }],
      pending: [{ id: 'a', quantity: '166.66666667', limitPrice: '90' }],
    });
    expect(await h.notices()).toEqual(['immediate']);
    // The price reaches 90: −3,000 USD on the long, everything else as it was.
    h.state.price = '90';
    h.state.totalKrw = '7000000';
    h.state.held = [{ quantity: '300', mark: '90' }];
    expect(await h.limits.evaluate('a')).toEqual({
      state: 'effective_leverage_exceeded',
    });
  });

  it('values the account once, whatever the number of orders', async () => {
    const h = harness({
      pending: [
        { id: 'a', quantity: '1', limitPrice: '90' },
        { id: 'b', instrumentId: 'eth', quantity: '1', limitPrice: '90' },
      ],
    });
    expect(await h.notices()).toEqual([null, null]);
    expect(h.valuate).toHaveBeenCalledTimes(1);
    const empty = harness();
    await empty.notices();
    expect(empty.valuate).not.toHaveBeenCalled();
  });
});

describe('the order screen', () => {
  const read = async (
    h: ReturnType<typeof harness>,
    query: Record<string, string> = {},
  ) => (await h.cap.read('user', 'account', query, NOW)).data;
  const order = {
    instrumentId: 'btc',
    direction: 'long',
    quantity: '166.66666667',
    limitPrice: '90',
  };

  it('answers the room that is left and the notice of the entry', async () => {
    const h = harness({
      held: [{ quantity: '300' }],
      pending: [
        { id: 'a', instrumentId: 'eth', quantity: '10', limitPrice: '100' },
      ],
    });
    expect(await read(h)).toMatchObject({
      state: 'available',
      maxEffectiveLeverage: 5,
      remainingNotionalUsd: '19000.00000000',
      order: null,
      cancelNotice: null,
    });
    expect(await read(h, order)).toMatchObject({
      order: { ...order, limitPrice: '90.00000000' },
      cancelNotice: 'immediate',
    });
  });

  it('says when it does not apply and when it cannot tell', async () => {
    expect(await read(harness({ mode: 'beginner' }), order)).toMatchObject({
      state: 'not_applicable',
      remainingNotionalUsd: null,
      cancelNotice: null,
    });
    expect(await read(harness({ valuable: false }), order)).toMatchObject({
      state: 'unavailable',
      remainingNotionalUsd: null,
      cancelNotice: null,
    });
  });

  it('refuses half an order', async () => {
    const h = harness();
    for (const damaged of [
      { ...order, limitPrice: '' },
      { ...order, quantity: '0' },
      { ...order, direction: 'up' },
    ])
      expect(
        await outcome(h.cap.read('user', 'account', damaged, NOW)),
      ).toEqual([400, 'INVALID_FUTURES_ENTRY_LIMIT_QUERY', null]);
  });
});
