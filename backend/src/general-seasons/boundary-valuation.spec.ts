jest.mock('../generated/prisma/client', () => ({
  ...jest.requireActual<object>('../generated/prisma/enums'),
  PrismaClient: class PrismaClient {},
  Prisma: jest.requireActual<object>('@prisma/client/runtime/client'),
}));

import { Prisma } from '../generated/prisma/client';
import {
  needsUsdKrw,
  readHoldingsAsOf,
  totalAssetAt,
  type BoundaryAsset,
  type BoundaryHoldings,
} from './boundary-valuation';

const D = (value: string | number) => new Prisma.Decimal(value);
const asset = (id: string, currency: 'KRW' | 'USD'): BoundaryAsset => ({
  id,
  assetType: currency === 'KRW' ? 'domestic_stock' : 'us_stock',
  market: currency === 'KRW' ? 'KRX' : 'NASDAQ',
  currencyCode: currency,
  priceCurrency: currency,
  settlementCurrency: currency,
});
const KR = asset('kr', 'KRW');
const US = asset('us', 'USD');
const T = new Date('2027-04-01T00:00:00+09:00');

const holdings: BoundaryHoldings = {
  wallets: [
    { walletScope: 'securities', currencyCode: 'KRW', balance: D(1_000_000) },
    { walletScope: 'crypto_futures', currencyCode: 'USD', balance: D(100) },
  ],
  positions: [
    { asset: KR, quantity: D(10) },
    { asset: US, quantity: D(2) },
  ],
  futures: [
    {
      instrumentId: 'btc',
      direction: 'short',
      quantity: D(2),
      averageEntryPrice: D(50),
    },
  ],
};
const prices = {
  assets: new Map([
    ['kr', D(70_000)],
    ['us', D(30)],
  ]),
  marks: new Map([['btc', D(60)]]),
  usdKrw: D(1_400),
};

describe('totalAssetAt', () => {
  it('adds cash, holdings and Futures unrealized PnL at one FX rate', () => {
    // 1,000,000 + 700,000 + (100 + 60 − 20) × 1400
    expect(totalAssetAt(holdings, prices)?.toFixed(0)).toBe('1896000');
  });

  it('is unknown, never smaller, when any single price is missing', () => {
    expect(
      totalAssetAt(holdings, { ...prices, assets: new Map([['kr', D(1)]]) }),
    ).toBeNull();
    expect(totalAssetAt(holdings, { ...prices, marks: new Map() })).toBeNull();
    expect(totalAssetAt(holdings, { ...prices, usdKrw: null })).toBeNull();
  });

  it('needs no FX rate for a KRW-only account', () => {
    const krw = {
      wallets: [holdings.wallets[0], { ...holdings.wallets[1], balance: D(0) }],
      positions: [holdings.positions[0]],
      futures: [],
    };
    expect(needsUsdKrw(krw)).toBe(false);
    expect(totalAssetAt(krw, { ...prices, usdKrw: null })?.toFixed(0)).toBe(
      '1700000',
    );
  });
});

describe('readHoldingsAsOf', () => {
  it('takes back every ledger row and fill at or after the boundary', async () => {
    const executions = jest.fn();
    const tx = {
      cashWallet: {
        findMany: () =>
          Promise.resolve([
            {
              id: 'w',
              walletScope: 'securities',
              currencyCode: 'KRW',
              balanceAmount: D(900),
            },
          ]),
      },
      walletTransaction: {
        groupBy: () =>
          Promise.resolve([
            { walletId: 'w', direction: 'credit', _sum: { amount: D(50) } },
            { walletId: 'w', direction: 'debit', _sum: { amount: D(150) } },
          ]),
      },
      position: {
        // KR bought 3 more after T; US sold out after T.
        findMany: () => Promise.resolve([{ assetId: 'kr', quantity: D(5) }]),
      },
      order: {
        findMany: () =>
          Promise.resolve([
            {
              assetId: 'kr',
              side: 'buy',
              quantity: D(4),
              executedQuantity: D(3),
            },
            {
              assetId: 'us',
              side: 'sell',
              quantity: D(7),
              executedQuantity: null,
            },
          ]),
      },
      asset: { findMany: () => Promise.resolve([KR, US]) },
      futuresPosition: {
        findMany: (args: unknown) => {
          executions(args);
          return Promise.resolve([
            {
              instrumentId: 'btc',
              direction: 'long',
              executions: [
                {
                  positionQuantityAfter: D(2),
                  averageEntryPriceAfter: D(50),
                },
              ],
            },
            // Opened after T: no execution before it.
            { instrumentId: 'eth', direction: 'long', executions: [] },
          ]);
        },
      },
    };
    const result = await readHoldingsAsOf(tx as never, 'account', T);
    expect(result.wallets[0].balance.toFixed(0)).toBe('1000');
    expect(
      result.positions.map((row) => [row.asset.id, row.quantity.toFixed(0)]),
    ).toEqual([
      ['kr', '2'],
      ['us', '7'],
    ]);
    expect(result.futures.map((row) => row.instrumentId)).toEqual(['btc']);
    expect(executions).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          executions: expect.objectContaining({
            where: { executedAt: { lt: T } },
          }) as unknown,
        }) as unknown,
      }),
    );
  });
});
