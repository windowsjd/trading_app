import { CANONICAL_CASH_WALLET_IDENTITIES } from './canonical-cash-wallets';
jest.mock('../generated/prisma/client', () => {
  const { Decimal } = jest.requireActual('@prisma/client/runtime/client');

  return {
    CurrencyCode: {
      KRW: 'KRW',
      USD: 'USD',
    },
    ParticipantStatus: {
      registered: 'registered',
      active: 'active',
      excluded: 'excluded',
      finished: 'finished',
      rewarded: 'rewarded',
    },
    Prisma: {
      Decimal,
    },
    PrismaClient: class PrismaClient {},
    SeasonStatus: {
      upcoming: 'upcoming',
      active: 'active',
      ended: 'ended',
      settled: 'settled',
    },
    TradingAccountMode: {
      season: 'season',
      general: 'general',
    },
    TradingAccountStatus: {
      active: 'active',
      suspended: 'suspended',
      closed: 'closed',
    },
    WalletTransactionType: {
      initial_grant: 'initial_grant',
      exchange_source: 'exchange_source',
      exchange_target: 'exchange_target',
      order_buy: 'order_buy',
      order_sell: 'order_sell',
      fee: 'fee',
      adjustment: 'adjustment',
      settlement: 'settlement',
      ad_reward: 'ad_reward',
      account_reset: 'account_reset',
      wallet_transfer: 'wallet_transfer',
    },
  };
});

import { HttpException, HttpStatus } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { WalletsService } from './wallets.service';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as generalIntegrity from '../trading-accounts/general-account-integrity';

const fixture = JSON.parse(
  readFileSync(
    join(__dirname, '../../docs/fixtures/wallet-ledger.json'),
    'utf8',
  ),
);

const NOW = new Date('2026-08-03T00:00:00.000Z');

const canonicalWallets = () =>
  CANONICAL_CASH_WALLET_IDENTITIES.map((identity, index) => ({
    ...identity,
    id: 'wallet-' + index,
    tradingAccountId: 'ta-1',
    balanceAmount: new Prisma.Decimal(index === 0 ? '10000000' : '0'),
    reservedAmount: new Prisma.Decimal(index === 0 ? '250000' : '0'),
    updatedAt: NOW,
  }));

const createServices = (accountStatus = 'active') => {
  const prisma = {
    order: { findMany: jest.fn().mockResolvedValue([]) },
    walletTransfer: { findMany: jest.fn().mockResolvedValue([]) },
    cashWallet: {
      findMany: jest
        .fn()
        .mockImplementation(() => Promise.resolve(canonicalWallets())),
      // Retained participant metadata agrees with the canonical account.
      findFirst: jest.fn().mockResolvedValue(null),
    },
    walletTransaction: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    exchangeTransaction: {
      findFirst: jest.fn().mockResolvedValue(null),
    },
    fxExecuteRequest: {
      findFirst: jest.fn().mockResolvedValue(null),
    },
  };
  const accessService = {
    getOwnedAccountOrThrow: jest.fn().mockResolvedValue({
      id: 'ta-1',
      userId: 'user-1',
      mode: 'season',
      status: accountStatus,
      seasonParticipant: { id: 'sp-1', userId: 'user-1' },
    }),
  };
  const service = new WalletsService(prisma as never, accessService as never);

  return { prisma, accessService, service };
};

const expectStatusAndCode = async (
  work: Promise<unknown>,
  status: number,
  code: string,
) => {
  let caught: unknown;
  try {
    await work;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(HttpException);
  expect((caught as HttpException).getStatus()).toBe(status);
  expect(
    ((caught as HttpException).getResponse() as { error: { code: string } })
      .error.code,
  ).toBe(code);
};

describe('WalletsService account-scoped reads', () => {
  it('rejects a missing user id with 401 before ownership lookup', async () => {
    const { accessService, service } = createServices();

    await expectStatusAndCode(
      service.getWalletsForTradingAccount(undefined, 'ta-1'),
      401,
      'UNAUTHORIZED',
    );
    expect(accessService.getOwnedAccountOrThrow).not.toHaveBeenCalled();
  });

  it('propagates the shared 404 for foreign/missing accounts', async () => {
    const { accessService, service } = createServices();
    accessService.getOwnedAccountOrThrow.mockRejectedValueOnce(
      new HttpException(
        {
          success: false,
          error: {
            code: 'TRADING_ACCOUNT_NOT_FOUND',
            message: 'Trading account not found',
          },
        },
        HttpStatus.NOT_FOUND,
      ),
    );

    await expectStatusAndCode(
      service.getWalletsForTradingAccount('user-1', 'ta-other'),
      404,
      'TRADING_ACCOUNT_NOT_FOUND',
    );
  });

  it('serializes four canonical wallets with explicit scope and stable IDs', async () => {
    const { prisma, service } = createServices();
    const response = await service.getWalletsForTradingAccount(
      'user-1',
      ' ta-1 ',
    );
    expect(prisma.cashWallet.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tradingAccountId: 'ta-1' },
        orderBy: [{ walletScope: 'asc' }, { currencyCode: 'asc' }],
      }),
    );
    expect(response.data.wallets).toEqual(
      canonicalWallets().map((wallet) => ({
        id: wallet.id,
        walletScope: wallet.walletScope,
        currencyCode: wallet.currencyCode,
        balanceAmount: wallet.balanceAmount.toFixed(8),
        reservedAmount: wallet.reservedAmount.toFixed(8),
        availableAmount: wallet.balanceAmount
          .sub(wallet.reservedAmount)
          .toFixed(8),
        updatedAt: NOW.toISOString(),
      })),
    );
    expect(response.data.summary).toEqual({
      totalWallets: 4,
      hasKrwWallet: true,
      hasUsdWallet: true,
    });
  });

  it('fails closed on missing or duplicate canonical wallets without a read-side repair', async () => {
    for (const wallets of [
      canonicalWallets().slice(0, 3),
      [...canonicalWallets(), canonicalWallets()[0]],
      [],
    ]) {
      const { prisma, service } = createServices();
      prisma.cashWallet.findMany.mockResolvedValueOnce(wallets);
      await expectStatusAndCode(
        service.getWalletsForTradingAccount('user-1', 'ta-1'),
        500,
        'FINANCIAL_SCOPE_REPAIR_REQUIRED',
      );
      expect(prisma.cashWallet.findMany).toHaveBeenCalledTimes(1);
    }
  });

  it('reads suspended and closed accounts (reads are never status-gated) without creating wallets', async () => {
    for (const status of ['suspended', 'closed']) {
      const { prisma, service } = createServices(status);

      const response = await service.getWalletsForTradingAccount(
        'user-1',
        'ta-1',
      );

      expect(response.data.wallets).toHaveLength(4);
      expect(response.data.summary.totalWallets).toBe(4);
      // A GET never creates wallets/accounts.
      expect(prisma.cashWallet.findMany).toHaveBeenCalledTimes(1);
    }
  });

  it('rejects transfer metadata with foreign wallet ownership, currency or a mismatched leg', async () => {
    for (const corruption of [
      'source-account',
      'destination-account',
      'destination-currency',
      'leg',
    ]) {
      const { prisma, service } = createServices();
      prisma.walletTransaction.count.mockResolvedValueOnce(1);
      prisma.walletTransaction.findMany.mockResolvedValueOnce([
        {
          id: 'leg-1',
          walletId: 'source-1',
          wallet: { walletScope: 'securities' },
          currencyCode: 'USD',
          direction: 'debit',
          txType: 'wallet_transfer',
          referenceType: 'wallet_transfer',
          referenceId: 'transfer-1',
          amount: new Prisma.Decimal('500'),
          balanceAfter: new Prisma.Decimal('500'),
          occurredAt: NOW,
          createdAt: NOW,
        },
      ]);
      const transfer = {
        id: 'transfer-1',
        amount: new Prisma.Decimal('500'),
        currencyCode: 'USD',
        sourceWalletId: corruption === 'leg' ? 'wrong-source' : 'source-1',
        destinationWalletId: 'destination-1',
        sourceWallet: {
          walletScope: 'securities',
          tradingAccountId:
            corruption === 'source-account' ? 'foreign' : 'ta-1',
          currencyCode: 'USD',
        },
        destinationWallet: {
          walletScope: 'crypto_spot',
          tradingAccountId:
            corruption === 'destination-account' ? 'foreign' : 'ta-1',
          currencyCode: corruption === 'destination-currency' ? 'KRW' : 'USD',
        },
      };
      prisma.walletTransfer.findMany.mockResolvedValueOnce([transfer]);
      await expectStatusAndCode(
        service.getWalletTransactionsForTradingAccount('user-1', 'ta-1'),
        500,
        'TRADING_ACCOUNT_INTEGRITY',
      );
    }
  });

  it('scopes wallet transactions by the account and serializes canonical ids and metadata', async () => {
    const { prisma, service } = createServices();
    prisma.walletTransaction.count.mockResolvedValueOnce(1);
    prisma.walletTransaction.findMany.mockResolvedValueOnce([
      {
        id: 'wtx-1',
        walletId: 'wallet-0',
        wallet: { walletScope: 'securities' },
        currencyCode: 'KRW',
        direction: 'debit',
        txType: 'order_buy',
        referenceType: 'order',
        referenceId: 'order-1',
        amount: new Prisma.Decimal('1000000.00000000'),
        balanceAfter: new Prisma.Decimal('9000000.00000000'),
        occurredAt: NOW,
        createdAt: NOW,
      },
    ]);
    prisma.order.findMany.mockResolvedValueOnce([
      {
        id: 'order-1',
        side: 'buy',
        status: 'executed',
        currencyCode: 'KRW',
        asset: {
          id: 'asset-1',
          name: '삼성전자',
          symbol: '005930',
          assetType: 'domestic_stock',
        },
        quantity: new Prisma.Decimal('10.00000000'),
      },
    ]);

    const response = await service.getWalletTransactionsForTradingAccount(
      'user-1',
      'ta-1',
      { currency: 'KRW', direction: 'debit' },
    );

    expect(prisma.walletTransaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tradingAccountId: 'ta-1',
          currencyCode: 'KRW',
          direction: 'debit',
          AND: [{ txType: { not: 'initial_grant' } }, {}],
        }),
        orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
      }),
    );
    expect(response.data.transactions[0]).toMatchObject({
      id: 'wtx-1',
      amount: '1000000.00000000',
      balanceAfter: '9000000.00000000',
      asset: { id: 'asset-1', name: '삼성전자', symbol: '005930' },
      occurredAt: NOW.toISOString(),
    });
    expect(response.data.pagination.total).toBe(1);
  });
});

// Evaluate the read predicates against a small in-memory ledger, including the
// hidden audit row. This catches count/where/offset mistakes that canned pages
// cannot catch. It does not simulate PostgreSQL transactions or writer logic.
function ledgerServices(mode: 'general' | 'season' = 'season') {
  const h = createServices();
  if (mode === 'general') {
    h.accessService.getOwnedAccountOrThrow.mockResolvedValue({
      id: 'ta-1',
      userId: 'user-1',
      mode,
      status: 'active',
      seasonParticipant: null,
    } as never);
    jest
      .spyOn(generalIntegrity, 'assertGeneralAccountFinancialIntegrity')
      .mockResolvedValue();
  }
  const all = [
    ...fixture.krw.data.transactions,
    ...fixture.usd.data.transactions,
  ];
  const opening = {
    id: 'opening',
    currencyCode: 'KRW',
    direction: 'credit',
    txType: 'initial_grant',
    referenceType: mode === 'general' ? 'general_account_open' : 'season_join',
    referenceId: mode === 'general' ? 'ta-1' : 'sp-1',
    amount: '10000000.00000000',
    balanceAfter: '10000000.00000000',
    occurredAt: '2026-09-01T00:00:00.000Z',
    createdAt: '2026-09-01T00:00:00.000Z',
  };
  const rows = [opening, ...all]
    .filter((row) => mode === 'general' || row.txType !== 'ad_reward')
    .map((row) => ({
      ...row,
      tradingAccountId: 'ta-1',
      amount: new Prisma.Decimal(row.amount),
      walletId: row.currencyCode === 'USD' ? 'wallet-1' : 'wallet-0',
      wallet: { walletScope: 'securities', tradingAccountId: 'ta-1' },
      balanceAfter: new Prisma.Decimal(row.balanceAfter),
      occurredAt: new Date(row.occurredAt),
      createdAt: new Date(row.createdAt),
    }));
  const matches = (row, where) =>
    Object.entries(where).every(([key, value]: [string, any]) => {
      if (key === 'AND')
        return value.every((condition) => matches(row, condition));
      if (key === 'wallet') return matches(row.wallet, value);
      if (value && typeof value === 'object') {
        if ('not' in value) return row[key] !== value.not;
        if ('in' in value) return value.in.includes(row[key]);
        if ('gte' in value || 'lt' in value) {
          const time = row[key].getTime();
          if ('gte' in value && time < value.gte.getTime()) return false;
          if ('lt' in value && time >= value.lt.getTime()) return false;
          return true;
        }
      }
      return row[key] === value;
    });
  h.prisma.walletTransaction.count.mockImplementation(
    async ({ where }) => rows.filter((row) => matches(row, where)).length,
  );
  h.prisma.walletTransaction.findMany.mockImplementation(
    async ({ where, skip, take }) =>
      rows
        .filter((row) => matches(row, where))
        .sort(
          (a, b) =>
            b.occurredAt.getTime() - a.occurredAt.getTime() ||
            a.id.localeCompare(b.id),
        )
        .slice(skip, skip + take),
  );
  h.prisma.order.findMany.mockImplementation(async ({ where }) =>
    all
      .filter((row) => row.asset && where.id.in.includes(row.referenceId))
      .map((row) => ({
        id: row.referenceId,
        side: row.txType === 'order_buy' ? 'buy' : 'sell',
        status: 'executed',
        currencyCode: row.currencyCode,
        asset: row.asset,
        quantity: new Prisma.Decimal(row.trade.quantity),
      })),
  );
  return { ...h, rows };
}

describe('user cash ledger read contract', () => {
  afterEach(() => jest.restoreAllMocks());

  it('serializes the exact fixture shared with frontend, without mutating financial rows', async () => {
    const h = ledgerServices('general');
    const before = JSON.stringify(h.rows);
    for (const currency of ['KRW', 'USD']) {
      const result = await h.service.getWalletTransactionsForTradingAccount(
        'user-1',
        'ta-1',
        { currency, limit: '20' },
      );
      expect(result).toEqual(fixture[currency.toLowerCase()]);
    }
    expect(JSON.stringify(h.rows)).toBe(before);
    expect(
      generalIntegrity.assertGeneralAccountFinancialIntegrity,
    ).toHaveBeenCalledTimes(2);
    expect(h.prisma.order.findMany).toHaveBeenCalledTimes(2);
    expect(h.prisma.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tradingAccountId: 'ta-1',
        }),
      }),
    );
  });

  it.each(['general', 'season'] as const)(
    'excludes only opening grants before count and pagination for %s',
    async (mode) => {
      const h = ledgerServices(mode);
      const ids: string[] = [];
      let offset: number | null = 0;
      while (offset !== null) {
        const result = await h.service.getWalletTransactionsForTradingAccount(
          'user-1',
          'ta-1',
          { currency: 'KRW', limit: '1', offset: String(offset) },
        );
        expect(result.data.transactions).toHaveLength(1);
        expect(result.data.pagination.total).toBe(mode === 'general' ? 3 : 2);
        ids.push(result.data.transactions[0].id);
        offset = result.data.pagination.nextOffset;
      }
      expect(ids.at(-1)).toBe('wtx-buy');
      expect(ids).not.toContain('opening');
      expect(
        h.rows.find((row) => row.id === 'opening')!.balanceAfter.toFixed(8),
      ).toBe('10000000.00000000');
      const explicit = await h.service.getWalletTransactionsForTradingAccount(
        'user-1',
        'ta-1',
        { txType: 'initial_grant' },
      );
      expect(explicit.data.transactions).toEqual([]);
      expect(explicit.data.pagination).toMatchObject({
        total: 0,
        returned: 0,
        nextOffset: null,
      });
    },
  );

  it('filters canonical buy/sell, currency, direction and both exchange legs', async () => {
    const h = ledgerServices('general');
    for (const [currency, direction, txType, expected] of [
      ['KRW', 'debit', 'order_buy', 'wtx-buy'],
      ['USD', 'credit', 'order_sell', 'wtx-sell'],
      ['KRW', 'debit', 'exchange', 'wtx-fx-source'],
      ['USD', 'credit', 'exchange', 'wtx-fx-target'],
      ['KRW', 'credit', 'ad_reward', 'wtx-ad'],
    ]) {
      const result = await h.service.getWalletTransactionsForTradingAccount(
        'user-1',
        'ta-1',
        { currency, direction, txType },
      );
      expect(result.data.transactions.map((row) => row.id)).toEqual([expected]);
      expect(result.data.filters).toEqual({ currency, direction, txType });
    }
  });

  it('batch-loads multiple trade assets in one account-scoped query for market and limit ledger shapes', async () => {
    const h = ledgerServices();
    const result = await h.service.getWalletTransactionsForTradingAccount(
      'user-1',
      'ta-1',
    );
    expect(result.data.transactions.filter((row) => row.asset)).toHaveLength(2);
    expect(h.prisma.order.findMany).toHaveBeenCalledTimes(1);
    expect(h.prisma.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tradingAccountId: 'ta-1',
          id: { in: expect.arrayContaining(['order-buy-1', 'order-sell-1']) },
        },
      }),
    );
  });

  it.each(['season_join', 'fx_execute', 'order', 'order_fill', 'nonsense'])(
    'rejects unsupported account filter %s before querying',
    async (txType) => {
      const h = ledgerServices();
      await expectStatusAndCode(
        h.service.getWalletTransactionsForTradingAccount('user-1', 'ta-1', {
          txType,
        }),
        400,
        'INVALID_TX_TYPE',
      );
      expect(h.prisma.walletTransaction.count).not.toHaveBeenCalled();
    },
  );

  it('fails closed for missing/foreign/mismatched order metadata instead of dropping a financial row', async () => {
    for (const override of [
      [],
      [
        {
          id: 'order-buy-1',
          side: 'sell',
          status: 'executed',
          currencyCode: 'KRW',
        },
      ],
    ]) {
      const h = ledgerServices();
      h.prisma.order.findMany.mockResolvedValueOnce(override);
      await expectStatusAndCode(
        h.service.getWalletTransactionsForTradingAccount('user-1', 'ta-1', {
          txType: 'order_buy',
        }),
        500,
        'TRADING_ACCOUNT_INTEGRITY',
      );
    }
  });

  it('rejects participant metadata scoped to a different account before listing rows', async () => {
    const h = ledgerServices();
    h.prisma.walletTransaction.findFirst.mockResolvedValueOnce({
      id: 'damaged-opening',
    } as never);
    await expectStatusAndCode(
      h.service.getWalletTransactionsForTradingAccount('user-1', 'ta-1'),
      500,
      'FINANCIAL_TRADING_ACCOUNT_SCOPE_MISMATCH',
    );
    expect(h.prisma.walletTransaction.count).not.toHaveBeenCalled();
    expect(h.prisma.walletTransaction.findMany).not.toHaveBeenCalled();
  });

  it('retains historical fee/adjustment/settlement rows without inventing writers or changing values', async () => {
    const h = ledgerServices();
    const base = h.rows.find((row) => row.id === 'opening')!;
    h.rows.push(
      ...['fee', 'adjustment', 'settlement'].map((txType) => ({
        ...base,
        id: txType,
        txType,
      })),
    );
    const result = await h.service.getWalletTransactionsForTradingAccount(
      'user-1',
      'ta-1',
      { currency: 'KRW' },
    );
    expect(result.data.transactions.map((row) => row.txType)).toEqual(
      expect.arrayContaining(['fee', 'adjustment', 'settlement']),
    );
  });
});

describe('executed trade quantity metadata', () => {
  it.each(['market', 'limit'])(
    '%s full fills serialize the referenced quantity, independent of wallet amount',
    async (orderType) => {
      const h = ledgerServices();
      h.prisma.order.findMany.mockResolvedValueOnce([
        {
          id: 'order-buy-1',
          orderType,
          status: 'executed',
          side: 'buy',
          currencyCode: 'KRW',
          quantity: new Prisma.Decimal('0.00001000'),
          asset: {
            id: 'btc',
            name: 'Bitcoin',
            symbol: 'BTC',
            assetType: 'crypto',
          },
        },
      ]);
      const result = await h.service.getWalletTransactionsForTradingAccount(
        'user-1',
        'ta-1',
        { txType: 'order_buy' },
      );
      expect(result.data.transactions[0]).toMatchObject({
        amount: '1000000.00000000',
        balanceAfter: '9000000.00000000',
        trade: { quantity: '0.00001000' },
        asset: { assetType: 'crypto' },
      });
      expect(h.prisma.order.findMany).toHaveBeenCalledTimes(1);
      expect(h.prisma.order.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          select: expect.objectContaining({ quantity: true }),
        }),
      );
    },
  );
  it.each([null, '0', '-1', 'NaN'])(
    'rejects invalid executed quantity %s',
    async (quantity) => {
      const h = ledgerServices();
      h.prisma.order.findMany.mockResolvedValueOnce([
        {
          id: 'order-buy-1',
          status: 'executed',
          side: 'buy',
          currencyCode: 'KRW',
          quantity: quantity === null ? null : new Prisma.Decimal(quantity),
        },
      ]);
      await expectStatusAndCode(
        h.service.getWalletTransactionsForTradingAccount('user-1', 'ta-1', {
          txType: 'order_buy',
        }),
        500,
        'TRADING_ACCOUNT_INTEGRITY',
      );
    },
  );
});

describe('extended fund history filters and backward compatibility', () => {
  afterEach(() => jest.restoreAllMocks());

  it('includes persisted initial_grant only when includeInitialGrant=true and distinguishes account_reset', async () => {
    const h = ledgerServices('general');
    const resetRow = {
      id: 'wtx-reset',
      tradingAccountId: 'ta-1',
      walletId: 'wallet-0',
      wallet: { walletScope: 'securities', tradingAccountId: 'ta-1' },
      currencyCode: 'KRW',
      direction: 'credit',
      txType: 'account_reset',
      referenceType: 'general_account_reset',
      referenceId: 'reset-1',
      amount: new Prisma.Decimal('2000000.00000000'),
      balanceAfter: new Prisma.Decimal('10000000.00000000'),
      occurredAt: new Date('2026-09-05T00:00:00.000Z'),
      createdAt: new Date('2026-09-05T00:00:00.000Z'),
    };
    h.rows.push(resetRow);

    // Legacy caller (no includeInitialGrant): excludes initial_grant and keeps legacy filters shape.
    const legacy = await h.service.getWalletTransactionsForTradingAccount(
      'user-1',
      'ta-1',
      { currency: 'KRW' },
    );
    expect(legacy.data.transactions.map((r) => r.txType)).not.toContain(
      'initial_grant',
    );
    expect(Object.keys(legacy.data.filters).sort()).toEqual([
      'currency',
      'direction',
      'txType',
    ]);

    // New caller (includeInitialGrant=true): includes persisted initial_grant.
    const all = await h.service.getWalletTransactionsForTradingAccount(
      'user-1',
      'ta-1',
      { currency: 'KRW', includeInitialGrant: 'true' },
    );
    expect(all.data.transactions.map((r) => r.id)).toContain('opening');
    expect(all.data.transactions.map((r) => r.id)).toContain('wtx-reset');
    expect(all.data.filters).toMatchObject({
      currency: 'KRW',
      includeInitialGrant: true,
    });

    // Filtering txType=initial_grant returns ONLY initial_grant, never account_reset.
    const onlyGrant = await h.service.getWalletTransactionsForTradingAccount(
      'user-1',
      'ta-1',
      { txType: 'initial_grant', includeInitialGrant: 'true' },
    );
    expect(onlyGrant.data.transactions.map((r) => r.id)).toEqual(['opening']);
    expect(onlyGrant.data.transactions[0]).toMatchObject({
      txType: 'initial_grant',
      amount: '10000000.00000000',
      balanceAfter: '10000000.00000000',
      walletScope: 'securities',
      currencyCode: 'KRW',
      direction: 'credit',
      occurredAt: '2026-09-01T00:00:00.000Z',
    });
    expect(onlyGrant.data.pagination.total).toBe(1);
  });

  it('applies exact KST inclusive date boundaries before count and pagination', async () => {
    const h = ledgerServices('general');
    const base = {
      tradingAccountId: 'ta-1',
      walletId: 'wallet-0',
      wallet: { walletScope: 'securities', tradingAccountId: 'ta-1' },
      currencyCode: 'KRW',
      direction: 'credit',
      txType: 'ad_reward',
      referenceType: 'ad_reward_claim',
      referenceId: 'claim-b',
      amount: new Prisma.Decimal('1000.00000000'),
      balanceAfter: new Prisma.Decimal('10001000.00000000'),
    };
    h.rows.length = 0;
    h.rows.push(
      // 2026-12-09 23:59:59.999 KST -> outside [2026-12-10, 2026-12-10]
      {
        ...base,
        id: 'before-kst-day',
        occurredAt: new Date('2026-12-09T14:59:59.999Z'),
        createdAt: new Date('2026-12-09T14:59:59.999Z'),
      },
      // 2026-12-10 00:00:00.000 KST -> inside
      {
        ...base,
        id: 'start-kst-day',
        occurredAt: new Date('2026-12-09T15:00:00.000Z'),
        createdAt: new Date('2026-12-09T15:00:00.000Z'),
      },
      // 2026-12-10 23:59:59.999 KST -> inside
      {
        ...base,
        id: 'end-kst-day',
        occurredAt: new Date('2026-12-10T14:59:59.999Z'),
        createdAt: new Date('2026-12-10T14:59:59.999Z'),
      },
      // 2026-12-11 00:00:00.000 KST -> outside
      {
        ...base,
        id: 'next-kst-day',
        occurredAt: new Date('2026-12-10T15:00:00.000Z'),
        createdAt: new Date('2026-12-10T15:00:00.000Z'),
      },
    );

    const page1 = await h.service.getWalletTransactionsForTradingAccount(
      'user-1',
      'ta-1',
      {
        fromDate: '2026-12-10',
        toDate: '2026-12-10',
        includeInitialGrant: 'true',
        limit: '1',
        offset: '0',
      },
    );
    expect(page1.data.pagination).toEqual({
      limit: 1,
      offset: 0,
      total: 2,
      returned: 1,
      nextOffset: 1,
    });
    expect(page1.data.transactions.map((r) => r.id)).toEqual(['end-kst-day']);

    const page2 = await h.service.getWalletTransactionsForTradingAccount(
      'user-1',
      'ta-1',
      {
        fromDate: '2026-12-10',
        toDate: '2026-12-10',
        includeInitialGrant: 'true',
        limit: '1',
        offset: '1',
      },
    );
    expect(page2.data.pagination).toEqual({
      limit: 1,
      offset: 1,
      total: 2,
      returned: 1,
      nextOffset: null,
    });
    expect(page2.data.transactions.map((r) => r.id)).toEqual(['start-kst-day']);
  });

  it('filters all 5 wallet scopes and blocks foreign walletId or conflicting filters', async () => {
    const h = ledgerServices('general');
    const spotRow = {
      id: 'wtx-spot',
      tradingAccountId: 'ta-1',
      walletId: 'wallet-2',
      wallet: { walletScope: 'crypto_spot', tradingAccountId: 'ta-1' },
      currencyCode: 'USD',
      direction: 'credit',
      txType: 'adjustment',
      referenceType: 'manual_adjustment',
      referenceId: null,
      amount: new Prisma.Decimal('50.00000000'),
      balanceAfter: new Prisma.Decimal('50.00000000'),
      occurredAt: new Date('2026-09-06T00:00:00.000Z'),
      createdAt: new Date('2026-09-06T00:00:00.000Z'),
    };
    const futuresRow = {
      ...spotRow,
      id: 'wtx-futures',
      walletId: 'wallet-3',
      wallet: { walletScope: 'crypto_futures', tradingAccountId: 'ta-1' },
      occurredAt: new Date('2026-09-07T00:00:00.000Z'),
      createdAt: new Date('2026-09-07T00:00:00.000Z'),
    };
    h.rows.push(spotRow, futuresRow);

    const spot = await h.service.getWalletTransactionsForTradingAccount(
      'user-1',
      'ta-1',
      { walletScope: 'crypto_spot', currency: 'USD', includeInitialGrant: 'true' },
    );
    expect(spot.data.transactions.map((r) => r.id)).toEqual(['wtx-spot']);

    const futures = await h.service.getWalletTransactionsForTradingAccount(
      'user-1',
      'ta-1',
      { walletScope: 'crypto_futures', currency: 'USD', includeInitialGrant: 'true' },
    );
    expect(futures.data.transactions.map((r) => r.id)).toEqual(['wtx-futures']);

    // Foreign or unknown walletId is rejected with 400 INVALID_WALLET_ID.
    h.prisma.cashWallet.findFirst.mockResolvedValueOnce(null);
    await expectStatusAndCode(
      h.service.getWalletTransactionsForTradingAccount('user-1', 'ta-1', {
        walletId: 'foreign-wallet',
      }),
      400,
      'INVALID_WALLET_ID',
    );

    // Valid owned walletId works and conflicts with mismatched currency/scope are rejected.
    h.prisma.cashWallet.findFirst.mockResolvedValueOnce({
      id: 'wallet-2',
      walletScope: 'crypto_spot',
      currencyCode: 'USD',
    });
    const byId = await h.service.getWalletTransactionsForTradingAccount(
      'user-1',
      'ta-1',
      { walletId: 'wallet-2', includeInitialGrant: 'true' },
    );
    expect(byId.data.transactions.map((r) => r.id)).toEqual(['wtx-spot']);

    h.prisma.cashWallet.findFirst.mockResolvedValueOnce({
      id: 'wallet-2',
      walletScope: 'crypto_spot',
      currencyCode: 'USD',
    });
    await expectStatusAndCode(
      h.service.getWalletTransactionsForTradingAccount('user-1', 'ta-1', {
        walletId: 'wallet-2',
        walletScope: 'crypto_futures',
      }),
      400,
      'INVALID_WALLET_FILTER',
    );

    // Rejects invalid filters before DB read.
    for (const [query, code] of [
      [{ walletScope: 'crypto_spot', currency: 'KRW' }, 'INVALID_WALLET_FILTER'],
      [{ walletScope: 'margin' }, 'INVALID_WALLET_SCOPE'],
      [{ fromDate: '2026-02-30' }, 'INVALID_DATE_RANGE'],
      [{ fromDate: '2026-12-20', toDate: '2026-12-10' }, 'INVALID_DATE_RANGE'],
      [{ includeInitialGrant: 'yes' }, 'INVALID_INCLUDE_INITIAL_GRANT'],
    ] as const) {
      await expectStatusAndCode(
        h.service.getWalletTransactionsForTradingAccount('user-1', 'ta-1', query),
        400,
        code,
      );
    }
  });

  it('fails closed if a persisted initial_grant row has invalid direction', async () => {
    const h = ledgerServices('general');
    h.rows.find((row) => row.id === 'opening')!.direction = 'debit';
    await expectStatusAndCode(
      h.service.getWalletTransactionsForTradingAccount('user-1', 'ta-1', {
        txType: 'initial_grant',
        includeInitialGrant: 'true',
      }),
      500,
      'TRADING_ACCOUNT_INTEGRITY',
    );
  });
});
