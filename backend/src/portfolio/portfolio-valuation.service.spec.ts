jest.mock('../generated/prisma/client', () => {
  const { Decimal } = jest.requireActual('@prisma/client/runtime/client');

  return {
    AssetPriceSourceType: {
      admin_manual: 'admin_manual',
      official_batch: 'official_batch',
      provider_api: 'provider_api',
    },
    AssetType: {
      domestic_stock: 'domestic_stock',
      us_stock: 'us_stock',
      crypto: 'crypto',
    },
    CurrencyCode: {
      KRW: 'KRW',
      USD: 'USD',
    },
    FxRateSourceType: {
      admin_manual: 'admin_manual',
      official_batch: 'official_batch',
      provider_api: 'provider_api',
    },
    Prisma: {
      Decimal,
    },
    PrismaClient: class PrismaClient {},
    TradingAccountMode: {
      general: 'general',
      season: 'season',
    },
  };
});

import {
  AssetPriceSourceType,
  AssetType,
  CurrencyCode,
  FxRateSourceType,
  Prisma,
} from '../generated/prisma/client';
import { PortfolioValuationError } from './portfolio-valuation.policy';
import { PortfolioValuationService } from './portfolio-valuation.service';

describe('PortfolioValuationService source eligibility', () => {
  const valuationAt = new Date('2026-06-03T00:00:00.000Z');

  it('uses the latest completed US session price after market close', async () => {
    const prisma = createPrismaMock();
    prisma.seasonParticipant.findUnique.mockResolvedValueOnce(
      canonicalParticipant({
      id: 'sp-1',
      initialCapitalKrw: new Prisma.Decimal('1000000.00000000'),
      cashWallets: [
        {
          walletScope: 'securities' as const,
          currencyCode: CurrencyCode.KRW,
          balanceAmount: new Prisma.Decimal('0.00000000'),
        },
        {
          walletScope: 'securities' as const,
          currencyCode: CurrencyCode.USD,
          balanceAmount: new Prisma.Decimal('0.00000000'),
        },
        { walletScope: 'crypto_spot' as const, currencyCode: CurrencyCode.USD, balanceAmount: new Prisma.Decimal('0.00000000') },
        { walletScope: 'crypto_futures' as const, currencyCode: CurrencyCode.USD, balanceAmount: new Prisma.Decimal('0.00000000') },
      ],
      positions: [
        {
          assetId: 'asset-us',
          quantity: new Prisma.Decimal('2.00000000'),
          averageCost: new Prisma.Decimal('80.00000000'),
          currencyCode: CurrencyCode.USD,
          realizedPnl: new Prisma.Decimal('0.00000000'),
          realizedPnlKrw: new Prisma.Decimal('0.00000000'),
          asset: {
            id: 'asset-us',
            assetType: AssetType.us_stock,
            market: 'NAS',
            currencyCode: CurrencyCode.USD,
          },
        },
      ],
    }),
    );
    prisma.assetPriceSnapshot.findMany.mockResolvedValueOnce([
      {
        id: 'provider-price-us',
        assetId: 'asset-us',
        price: new Prisma.Decimal('110.00000000'),
        currencyCode: CurrencyCode.USD,
        sourceType: AssetPriceSourceType.provider_api,
        sourceName: 'kis_us_delayed_trade',
        effectiveAt: new Date('2026-06-02T19:59:30.000Z'),
        capturedAt: new Date('2026-06-02T19:59:40.000Z'),
        createdAt: new Date('2026-06-02T19:59:41.000Z'),
      },
    ]);
    prisma.fxRateSnapshot.findMany.mockResolvedValueOnce([
      {
        id: 'provider-fx-exchange',
        baseCurrency: CurrencyCode.USD,
        quoteCurrency: CurrencyCode.KRW,
        rate: new Prisma.Decimal('1500.00000000'),
        sourceType: FxRateSourceType.provider_api,
        sourceName: 'exchange_rate_api',
        effectiveAt: new Date('2026-06-02T23:59:30.000Z'),
        capturedAt: new Date('2026-06-02T23:59:40.000Z'),
        createdAt: new Date('2026-06-02T23:59:41.000Z'),
        approvedByUserId: null,
      },
      {
        id: 'provider-fx-korea-exim',
        baseCurrency: CurrencyCode.USD,
        quoteCurrency: CurrencyCode.KRW,
        rate: new Prisma.Decimal('1490.00000000'),
        sourceType: FxRateSourceType.provider_api,
        sourceName: 'korea_exim_exchange_rate',
        effectiveAt: new Date('2026-06-02T23:59:20.000Z'),
        capturedAt: new Date('2026-06-02T23:59:35.000Z'),
        createdAt: new Date('2026-06-02T23:59:36.000Z'),
        approvedByUserId: null,
      },
    ]);
    const service = new PortfolioValuationService(prisma as never);

    const result = await service.calculateSeasonParticipantValuation(
      'sp-1',
      valuationAt,
      'live_portfolio_valuation',
    );

    expect(result).toMatchObject({
      totalAssetKrw: '327800.00000000',
      assetValueKrw: '327800.00000000',
      usStockValueKrw: '327800.00000000',
      returnRate: '-67.22000000',
      sourceSummary: {
        providerApiUsed: true,
        adminManualUsed: false,
        fallbackUsed: false,
        fallbackReasons: [],
        rejectedProviderReasons: [],
      },
      assetPriceSourceDecisions: [
        {
          assetId: 'asset-us',
          sourceDecision: {
            selectedSourceType: 'provider_api',
            selectedSourceName: 'kis_us_delayed_trade',
            selectedSnapshotId: 'provider-price-us',
          },
        },
      ],
      fxRateSourceDecision: {
        selectedSourceType: 'provider_api',
        selectedSourceName: 'korea_exim_exchange_rate',
        selectedSnapshotId: 'provider-fx-korea-exim',
      },
    });
    expect(prisma.assetPriceSnapshot.findFirst).not.toHaveBeenCalled();
    expect(prisma.fxRateSnapshot.findFirst).not.toHaveBeenCalled();
  });

  it('uses the latest completed US session price for a daily snapshot', async () => {
    const prisma = createPrismaMock();
    prisma.seasonParticipant.findUnique.mockResolvedValueOnce(
      canonicalParticipant({
      id: 'sp-1',
      initialCapitalKrw: new Prisma.Decimal('1000000.00000000'),
      cashWallets: [
        {
          walletScope: 'securities' as const,
          currencyCode: CurrencyCode.KRW,
          balanceAmount: new Prisma.Decimal('0.00000000'),
        },
        {
          walletScope: 'securities' as const,
          currencyCode: CurrencyCode.USD,
          balanceAmount: new Prisma.Decimal('0.00000000'),
        },
        { walletScope: 'crypto_spot' as const, currencyCode: CurrencyCode.USD, balanceAmount: new Prisma.Decimal('0.00000000') },
        { walletScope: 'crypto_futures' as const, currencyCode: CurrencyCode.USD, balanceAmount: new Prisma.Decimal('0.00000000') },
      ],
      positions: [
        {
          assetId: 'asset-us',
          quantity: new Prisma.Decimal('2.00000000'),
          averageCost: new Prisma.Decimal('80.00000000'),
          currencyCode: CurrencyCode.USD,
          realizedPnl: new Prisma.Decimal('0.00000000'),
          realizedPnlKrw: new Prisma.Decimal('0.00000000'),
          asset: {
            id: 'asset-us',
            assetType: AssetType.us_stock,
            market: 'NYS',
            currencyCode: CurrencyCode.USD,
          },
        },
      ],
    }),
    );
    prisma.assetPriceSnapshot.findMany.mockResolvedValueOnce([
      {
        id: 'provider-price-us',
        assetId: 'asset-us',
        price: new Prisma.Decimal('110.00000000'),
        currencyCode: CurrencyCode.USD,
        sourceType: AssetPriceSourceType.provider_api,
        sourceName: 'kis_us_delayed_trade',
        effectiveAt: new Date('2026-06-02T19:59:30.000Z'),
        capturedAt: new Date('2026-06-02T19:59:40.000Z'),
        createdAt: new Date('2026-06-02T19:59:41.000Z'),
      },
    ]);
    prisma.fxRateSnapshot.findMany.mockResolvedValueOnce([
      {
        id: 'provider-fx-1',
        baseCurrency: CurrencyCode.USD,
        quoteCurrency: CurrencyCode.KRW,
        rate: new Prisma.Decimal('1500.00000000'),
        sourceType: FxRateSourceType.provider_api,
        sourceName: 'exchange_rate_api',
        effectiveAt: new Date('2026-06-02T23:59:30.000Z'),
        capturedAt: new Date('2026-06-02T23:59:40.000Z'),
        createdAt: new Date('2026-06-02T23:59:41.000Z'),
        approvedByUserId: null,
      },
    ]);
    const service = new PortfolioValuationService(prisma as never);

    const result = await service.calculateSeasonParticipantValuation(
      'sp-1',
      valuationAt,
      'daily_portfolio_snapshot',
    );

    expect(result).toMatchObject({
      totalAssetKrw: '330000.00000000',
      sourceSummary: {
        providerApiUsed: true,
        adminManualUsed: false,
        fallbackUsed: false,
        fallbackReasons: [],
        rejectedProviderReasons: [],
      },
      assetPriceSourceDecisions: [
        {
          assetId: 'asset-us',
          sourceDecision: {
            selectedSourceType: 'provider_api',
            selectedSourceName: 'kis_us_delayed_trade',
            selectedSnapshotId: 'provider-price-us',
          },
        },
      ],
      fxRateSourceDecision: {
        selectedSourceType: 'provider_api',
        selectedSourceName: 'exchange_rate_api',
        selectedSnapshotId: 'provider-fx-1',
      },
    });
    expect(prisma.assetPriceSnapshot.findFirst).not.toHaveBeenCalled();
    expect(prisma.fxRateSnapshot.findFirst).not.toHaveBeenCalled();
  });

  it('retains admin_manual fallback when the provider price is outside the required session', async () => {
    const prisma = createPrismaMock();
    prisma.seasonParticipant.findUnique.mockResolvedValueOnce(
      canonicalParticipant({
      id: 'sp-1',
      initialCapitalKrw: new Prisma.Decimal('1000000.00000000'),
      cashWallets: [
        {
          walletScope: 'securities' as const,
          currencyCode: CurrencyCode.KRW,
          balanceAmount: new Prisma.Decimal('900000.00000000'),
        },
        {
          walletScope: 'securities' as const,
          currencyCode: CurrencyCode.USD,
          balanceAmount: new Prisma.Decimal('0.00000000'),
        },
        { walletScope: 'crypto_spot' as const, currencyCode: CurrencyCode.USD, balanceAmount: new Prisma.Decimal('0.00000000') },
        { walletScope: 'crypto_futures' as const, currencyCode: CurrencyCode.USD, balanceAmount: new Prisma.Decimal('0.00000000') },
      ],
      positions: [
        {
          assetId: 'asset-krx',
          quantity: new Prisma.Decimal('1.00000000'),
          averageCost: new Prisma.Decimal('100.00000000'),
          currencyCode: CurrencyCode.KRW,
          realizedPnl: new Prisma.Decimal('0.00000000'),
          realizedPnlKrw: new Prisma.Decimal('0.00000000'),
          asset: {
            id: 'asset-krx',
            assetType: AssetType.domestic_stock,
            market: 'KRX',
            currencyCode: CurrencyCode.KRW,
          },
        },
      ],
    }),
    );
    prisma.assetPriceSnapshot.findMany.mockResolvedValueOnce([
      {
        id: 'provider-price-stale',
        assetId: 'asset-krx',
        price: new Prisma.Decimal('999.00000000'),
        currencyCode: CurrencyCode.KRW,
        sourceType: AssetPriceSourceType.provider_api,
        sourceName: 'koscom_krx_realtime_price',
        effectiveAt: new Date('2026-06-02T23:58:30.000Z'),
        capturedAt: new Date('2026-06-02T23:58:59.000Z'),
        createdAt: new Date('2026-06-02T23:59:00.000Z'),
      },
    ]);
    prisma.assetPriceSnapshot.findFirst.mockResolvedValueOnce({
      id: 'admin-price-krx',
      assetId: 'asset-krx',
      price: new Prisma.Decimal('120.00000000'),
      currencyCode: CurrencyCode.KRW,
      sourceType: AssetPriceSourceType.admin_manual,
      sourceName: 'manual-price',
      effectiveAt: new Date('2026-06-02T06:30:00.000Z'),
      capturedAt: new Date('2026-06-02T06:30:02.000Z'),
      createdAt: new Date('2026-06-02T06:30:03.000Z'),
    });
    const service = new PortfolioValuationService(prisma as never);

    const result = await service.calculateSeasonParticipantValuation(
      'sp-1',
      valuationAt,
      'daily_portfolio_snapshot',
    );

    expect(result).toMatchObject({
      totalAssetKrw: '900120.00000000',
      sourceSummary: {
        providerApiUsed: false,
        adminManualUsed: true,
        fallbackUsed: true,
        fallbackReasons: ['provider_rejected'],
        rejectedProviderReasons: [
          'effective_at_outside_last_completed_session',
        ],
      },
      assetPriceSourceDecisions: [
        {
          assetId: 'asset-krx',
          sourceDecision: {
            selectedSourceType: 'admin_manual',
            selectedSnapshotId: 'admin-price-krx',
            fallbackReason: 'provider_rejected',
            rejectedProviderReason:
              'effective_at_outside_last_completed_session',
          },
        },
      ],
    });
    expect(prisma.assetPriceSnapshot.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          assetId: 'asset-krx',
          currencyCode: CurrencyCode.KRW,
          sourceType: AssetPriceSourceType.admin_manual,
          effectiveAt: {
            gte: new Date('2026-06-02T00:00:00.000Z'),
            lte: new Date('2026-06-02T06:30:00.000Z'),
          },
          price: {
            gt: 0,
          },
        }),
      }),
    );
  });

  it('carries the provider matrix through a manual FX stale rejection in valuation', async () => {
    const prisma = createPrismaMock();
    prisma.seasonParticipant.findUnique.mockResolvedValue(
      canonicalParticipant({
        id: 'sp-1',
        initialCapitalKrw: new Prisma.Decimal('1000000'),
        cashWallets: [
          {
            walletScope: 'securities' as const,
            currencyCode: CurrencyCode.KRW,
            balanceAmount: new Prisma.Decimal(1),
          },
          {
            walletScope: 'securities' as const,
            currencyCode: CurrencyCode.USD,
            balanceAmount: new Prisma.Decimal(1),
          },
          { walletScope: 'crypto_spot' as const, currencyCode: CurrencyCode.USD, balanceAmount: new Prisma.Decimal('0.00000000') },
          { walletScope: 'crypto_futures' as const, currencyCode: CurrencyCode.USD, balanceAmount: new Prisma.Decimal('0.00000000') },
        ],
        positions: [],
      }),
    );
    prisma.fxRateSnapshot.findMany.mockResolvedValue([]);
    prisma.fxRateSnapshot.findFirst.mockResolvedValue({
      id: 'manual-stale',
      baseCurrency: CurrencyCode.USD,
      quoteCurrency: CurrencyCode.KRW,
      sourceType: FxRateSourceType.admin_manual,
      sourceName: 'manual',
      approvedByUserId: 'admin-1',
      rate: new Prisma.Decimal('1379.12345678'),
      effectiveAt: new Date(valuationAt.getTime() - 61000),
      capturedAt: valuationAt,
      createdAt: valuationAt,
    });
    const service = new PortfolioValuationService(prisma as never);
    const error = await service
      .calculateSeasonParticipantValuation(
        'sp-1',
        valuationAt,
        'live_portfolio_valuation',
      )
      .catch((error: unknown) => error);
    expect(error).toMatchObject({
      code: 'FX_RATE_STALE',
      diagnosticContext: {
        evidence: {
          workflow: 'live_portfolio_valuation',
          freshnessThresholdSeconds: 7200,
          providerCandidates: [
            { candidateFound: false },
            { candidateFound: false },
          ],
          manualFallback: {
            snapshotId: 'manual-stale',
            reason: 'effective_at_stale',
            ageSeconds: 61,
            freshnessThresholdSeconds: 60,
          },
        },
      },
    });
    expect(JSON.stringify(error)).not.toContain('1379.12345678');
    expect(prisma.fxRateSnapshot.findMany).toHaveBeenCalledTimes(3);
    expect(prisma.fxRateSnapshot.findFirst).toHaveBeenCalledTimes(1);
  });

  it('falls back to admin_manual when daily snapshot provider USD/KRW is stale', async () => {
    const prisma = createPrismaMock();
    prisma.seasonParticipant.findUnique.mockResolvedValueOnce(
      canonicalParticipant({
      id: 'sp-1',
      initialCapitalKrw: new Prisma.Decimal('1000000.00000000'),
      cashWallets: [
        {
          walletScope: 'securities' as const,
          currencyCode: CurrencyCode.KRW,
          balanceAmount: new Prisma.Decimal('900000.00000000'),
        },
        {
          walletScope: 'securities' as const,
          currencyCode: CurrencyCode.USD,
          balanceAmount: new Prisma.Decimal('10.00000000'),
        },
        { walletScope: 'crypto_spot' as const, currencyCode: CurrencyCode.USD, balanceAmount: new Prisma.Decimal('0.00000000') },
        { walletScope: 'crypto_futures' as const, currencyCode: CurrencyCode.USD, balanceAmount: new Prisma.Decimal('0.00000000') },
      ],
      positions: [],
    }),
    );
    prisma.fxRateSnapshot.findMany.mockResolvedValueOnce([
      {
        id: 'provider-fx-stale',
        baseCurrency: CurrencyCode.USD,
        quoteCurrency: CurrencyCode.KRW,
        rate: new Prisma.Decimal('1500.00000000'),
        sourceType: FxRateSourceType.provider_api,
        sourceName: 'exchange_rate_api',
        effectiveAt: new Date('2026-06-02T21:50:00.000Z'),
        capturedAt: new Date('2026-06-02T21:59:59.000Z'),
        createdAt: new Date('2026-06-02T22:00:00.000Z'),
        approvedByUserId: null,
      },
    ]);
    prisma.fxRateSnapshot.findFirst.mockResolvedValueOnce({
      id: 'admin-fx-1',
      baseCurrency: CurrencyCode.USD,
      quoteCurrency: CurrencyCode.KRW,
      rate: new Prisma.Decimal('1400.00000000'),
      sourceType: FxRateSourceType.admin_manual,
      sourceName: 'manual-fx',
      effectiveAt: new Date('2026-06-02T23:59:30.000Z'),
      capturedAt: new Date('2026-06-02T23:59:40.000Z'),
      createdAt: new Date('2026-06-02T23:59:41.000Z'),
      approvedByUserId: 'operator-1',
    });
    const service = new PortfolioValuationService(prisma as never);

    const result = await service.calculateSeasonParticipantValuation(
      'sp-1',
      valuationAt,
      'daily_portfolio_snapshot',
    );

    expect(result).toMatchObject({
      totalAssetKrw: '914000.00000000',
      sourceSummary: {
        providerApiUsed: false,
        adminManualUsed: true,
        fallbackUsed: true,
        fallbackReasons: ['provider_rejected'],
        rejectedProviderReasons: ['captured_at_stale'],
      },
      fxRateSourceDecision: {
        selectedSourceType: 'admin_manual',
        selectedSnapshotId: 'admin-fx-1',
        fallbackReason: 'provider_rejected',
        rejectedProviderReason: 'captured_at_stale',
      },
    });
  });

  it('fails daily snapshot valuation when provider and admin_manual sources are unavailable', async () => {
    const prisma = createPrismaMock();
    prisma.seasonParticipant.findUnique.mockResolvedValueOnce(
      canonicalParticipant({
      id: 'sp-1',
      initialCapitalKrw: new Prisma.Decimal('1000000.00000000'),
      cashWallets: [
        {
          walletScope: 'securities' as const,
          currencyCode: CurrencyCode.KRW,
          balanceAmount: new Prisma.Decimal('900000.00000000'),
        },
        {
          walletScope: 'securities' as const,
          currencyCode: CurrencyCode.USD,
          balanceAmount: new Prisma.Decimal('0.00000000'),
        },
        { walletScope: 'crypto_spot' as const, currencyCode: CurrencyCode.USD, balanceAmount: new Prisma.Decimal('0.00000000') },
        { walletScope: 'crypto_futures' as const, currencyCode: CurrencyCode.USD, balanceAmount: new Prisma.Decimal('0.00000000') },
      ],
      positions: [
        {
          assetId: 'asset-krx',
          quantity: new Prisma.Decimal('1.00000000'),
          averageCost: new Prisma.Decimal('100.00000000'),
          currencyCode: CurrencyCode.KRW,
          realizedPnl: new Prisma.Decimal('0.00000000'),
          realizedPnlKrw: new Prisma.Decimal('0.00000000'),
          asset: {
            id: 'asset-krx',
            assetType: AssetType.domestic_stock,
            market: 'KRX',
            currencyCode: CurrencyCode.KRW,
          },
        },
      ],
    }),
    );
    prisma.assetPriceSnapshot.findMany.mockResolvedValueOnce([]);
    prisma.assetPriceSnapshot.findFirst.mockResolvedValueOnce(null);
    const service = new PortfolioValuationService(prisma as never);

    await expect(
      service.calculateSeasonParticipantValuation(
        'sp-1',
        valuationAt,
        'daily_portfolio_snapshot',
      ),
    ).rejects.toMatchObject({
      code: 'ASSET_PRICE_UNAVAILABLE',
    } satisfies Partial<PortfolioValuationError>);
  });

  it('keeps parallel asset failure evidence local to the position that becomes the final error', async () => {
    const prisma = createPrismaMock();
    const assetA = deferred<unknown[]>();
    const assetB = deferred<unknown[]>();
    prisma.seasonParticipant.findUnique.mockResolvedValueOnce(
      canonicalParticipant({
        id: 'sp-parallel-failure',
        initialCapitalKrw: new Prisma.Decimal('1000000'),
        cashWallets: [
          {
            walletScope: 'securities' as const,
            currencyCode: CurrencyCode.KRW,
            balanceAmount: new Prisma.Decimal('0'),
          },
          {
            walletScope: 'securities' as const,
            currencyCode: CurrencyCode.USD,
            balanceAmount: new Prisma.Decimal('0'),
          },
          { walletScope: 'crypto_spot' as const, currencyCode: CurrencyCode.USD, balanceAmount: new Prisma.Decimal('0.00000000') },
          { walletScope: 'crypto_futures' as const, currencyCode: CurrencyCode.USD, balanceAmount: new Prisma.Decimal('0.00000000') },
        ],
        positions: [
          position(
            'asset-a',
            AssetType.domestic_stock,
            'KRX',
            CurrencyCode.KRW,
          ),
          position(
            'asset-b',
            AssetType.domestic_stock,
            'KRX',
            CurrencyCode.KRW,
          ),
        ],
      }),
    );
    prisma.assetPriceSnapshot.findMany.mockImplementation(
      (query: { where: { assetId: string } }) =>
        query.where.assetId === 'asset-a' ? assetA.promise : assetB.promise,
    );
    prisma.assetPriceSnapshot.findFirst.mockResolvedValue(null);
    const valuation = new PortfolioValuationService(
      prisma as never,
    ).calculateSeasonParticipantValuation(
      'sp-parallel-failure',
      valuationAt,
      'live_portfolio_valuation',
    );

    // Complete B first to reproduce the old last-writer-wins context race.
    assetB.resolve([
      providerPrice(
        'snapshot-b',
        'asset-b',
        'koscom_krx_realtime_price',
        '2026-06-01T00:00:00.000Z',
        CurrencyCode.KRW,
      ),
    ]);
    await Promise.resolve();
    assetA.resolve([
      providerPrice(
        'snapshot-a',
        'asset-a',
        'koscom_krx_realtime_price',
        '2026-06-01T00:00:00.000Z',
        CurrencyCode.KRW,
      ),
    ]);

    const error = await valuation.catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(PortfolioValuationError);
    expect(error).toMatchObject({
      code: 'ASSET_PRICE_UNAVAILABLE',
      diagnosticContext: {
        entities: {
          assetId: 'asset-a',
          snapshotId: 'snapshot-a',
        },
        evidence: {
          providerCandidates: [
            {
              snapshotId: 'snapshot-a',
              sourceName: 'koscom_krx_realtime_price',
            },
          ],
          selectionResult: 'REJECTED',
        },
      },
    });
    expect(JSON.stringify(error)).not.toContain('asset-b');
    expect(JSON.stringify(error)).not.toContain('snapshot-b');
  });

  it('applies independent KRX, US, and crypto freshness in one portfolio', async () => {
    const prisma = createPrismaMock();
    const mixedAt = new Date('2026-07-17T15:00:00.000Z');
    prisma.seasonParticipant.findUnique.mockResolvedValueOnce(
      canonicalParticipant({
      id: 'sp-mixed',
      initialCapitalKrw: new Prisma.Decimal('1000000'),
      cashWallets: [
        {
          walletScope: 'securities' as const,
          currencyCode: CurrencyCode.KRW,
          balanceAmount: new Prisma.Decimal('0'),
        },
        {
          walletScope: 'securities' as const,
          currencyCode: CurrencyCode.USD,
          balanceAmount: new Prisma.Decimal('0'),
        },
        { walletScope: 'crypto_spot' as const, currencyCode: CurrencyCode.USD, balanceAmount: new Prisma.Decimal('0.00000000') },
        { walletScope: 'crypto_futures' as const, currencyCode: CurrencyCode.USD, balanceAmount: new Prisma.Decimal('0.00000000') },
      ],
      positions: [
        position(
          'asset-krx',
          AssetType.domestic_stock,
          'KRX',
          CurrencyCode.KRW,
        ),
        position('asset-us', AssetType.us_stock, 'NAS', CurrencyCode.USD),
        position('asset-crypto', AssetType.crypto, 'BINANCE', CurrencyCode.USD),
      ],
    }),
    );
    prisma.assetPriceSnapshot.findMany
      .mockResolvedValueOnce([
        providerPrice(
          'price-krx-last-session',
          'asset-krx',
          'koscom_krx_realtime_price',
          '2026-07-16T06:29:00.000Z',
          CurrencyCode.KRW,
        ),
      ])
      // Legacy domestic source is also read only for historical valuation.
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        providerPrice(
          'price-us-current',
          'asset-us',
          'kis_us_delayed_trade',
          '2026-07-17T14:59:30.000Z',
          CurrencyCode.USD,
        ),
      ])
      .mockResolvedValueOnce([
        providerPrice(
          'price-crypto-current',
          'asset-crypto',
          'binance_spot_ws_ticker',
          '2026-07-17T14:59:30.000Z',
          CurrencyCode.USD,
        ),
      ]);
    prisma.fxRateSnapshot.findMany.mockResolvedValueOnce([
      {
        id: 'fx-current',
        baseCurrency: CurrencyCode.USD,
        quoteCurrency: CurrencyCode.KRW,
        rate: new Prisma.Decimal('1400'),
        sourceType: FxRateSourceType.provider_api,
        sourceName: 'exchange_rate_api',
        effectiveAt: new Date('2026-07-17T14:59:30.000Z'),
        capturedAt: new Date('2026-07-17T14:59:30.000Z'),
        createdAt: new Date('2026-07-17T14:59:30.000Z'),
        approvedByUserId: null,
      },
    ]);

    const result = await new PortfolioValuationService(
      prisma as never,
    ).calculateSeasonParticipantValuation(
      'sp-mixed',
      mixedAt,
      'daily_portfolio_snapshot',
    );

    expect(
      result.assetPriceSourceDecisions.map(
        (decision) => decision.sourceDecision.selectedSnapshotId,
      ),
    ).toEqual([
      'price-krx-last-session',
      'price-us-current',
      'price-crypto-current',
    ]);
    expect(result.sourceSummary).toMatchObject({
      providerApiUsed: true,
      adminManualUsed: false,
      fallbackUsed: false,
    });
  });

  it('uses latest provider_api rows at or before Season.endAt for settlement without capturedAt freshness', async () => {
    const prisma = createPrismaMock();
    const settlementAt = new Date('2026-06-07T14:59:00.000Z');
    prisma.seasonParticipant.findUnique.mockResolvedValueOnce(
      canonicalParticipant({
      id: 'sp-1',
      initialCapitalKrw: new Prisma.Decimal('1000000.00000000'),
      cashWallets: [
        {
          walletScope: 'securities' as const,
          currencyCode: CurrencyCode.KRW,
          balanceAmount: new Prisma.Decimal('0.00000000'),
        },
        {
          walletScope: 'securities' as const,
          currencyCode: CurrencyCode.USD,
          balanceAmount: new Prisma.Decimal('0.00000000'),
        },
        { walletScope: 'crypto_spot' as const, currencyCode: CurrencyCode.USD, balanceAmount: new Prisma.Decimal('0.00000000') },
        { walletScope: 'crypto_futures' as const, currencyCode: CurrencyCode.USD, balanceAmount: new Prisma.Decimal('0.00000000') },
      ],
      positions: [
        {
          assetId: 'asset-us',
          quantity: new Prisma.Decimal('2.00000000'),
          averageCost: new Prisma.Decimal('80.00000000'),
          currencyCode: CurrencyCode.USD,
          realizedPnl: new Prisma.Decimal('0.00000000'),
          realizedPnlKrw: new Prisma.Decimal('0.00000000'),
          asset: {
            id: 'asset-us',
            assetType: AssetType.us_stock,
            market: 'NAS',
            currencyCode: CurrencyCode.USD,
          },
        },
      ],
    }),
    );
    prisma.assetPriceSnapshot.findMany.mockResolvedValueOnce([
      {
        id: 'settlement-provider-price-us',
        assetId: 'asset-us',
        price: new Prisma.Decimal('110.00000000'),
        currencyCode: CurrencyCode.USD,
        sourceType: AssetPriceSourceType.provider_api,
        sourceName: 'kis_us_delayed_trade',
        effectiveAt: new Date('2026-06-05T20:00:00.000Z'),
        capturedAt: new Date('2026-06-05T20:00:05.000Z'),
        createdAt: new Date('2026-06-05T20:00:06.000Z'),
      },
    ]);
    prisma.fxRateSnapshot.findMany.mockResolvedValueOnce([
      {
        id: 'settlement-provider-fx-exchange',
        baseCurrency: CurrencyCode.USD,
        quoteCurrency: CurrencyCode.KRW,
        rate: new Prisma.Decimal('1500.00000000'),
        sourceType: FxRateSourceType.provider_api,
        sourceName: 'exchange_rate_api',
        effectiveAt: new Date('2026-06-05T20:00:00.000Z'),
        capturedAt: new Date('2026-06-05T20:00:05.000Z'),
        createdAt: new Date('2026-06-05T20:00:06.000Z'),
        approvedByUserId: null,
      },
      {
        id: 'settlement-provider-fx-korea-exim',
        baseCurrency: CurrencyCode.USD,
        quoteCurrency: CurrencyCode.KRW,
        rate: new Prisma.Decimal('1490.00000000'),
        sourceType: FxRateSourceType.provider_api,
        sourceName: 'korea_exim_exchange_rate',
        effectiveAt: new Date('2026-06-04T00:00:00.000Z'),
        capturedAt: new Date('2026-06-04T00:00:05.000Z'),
        createdAt: new Date('2026-06-04T00:00:06.000Z'),
        approvedByUserId: null,
      },
    ]);
    const service = new PortfolioValuationService(prisma as never);

    const result = await service.calculateSeasonParticipantValuation(
      'sp-1',
      settlementAt,
      'season_settlement',
    );

    expect(result).toMatchObject({
      totalAssetKrw: '327800.00000000',
      assetValueKrw: '327800.00000000',
      sourceSummary: {
        providerApiUsed: true,
        adminManualUsed: false,
        fallbackUsed: false,
      },
      assetPriceSourceDecisions: [
        {
          assetId: 'asset-us',
          sourceDecision: {
            selectedSourceType: 'provider_api',
            selectedSnapshotId: 'settlement-provider-price-us',
            freshnessAgeSeconds: null,
          },
        },
      ],
      fxRateSourceDecision: {
        selectedSourceType: 'provider_api',
        selectedSourceName: 'korea_exim_exchange_rate',
        selectedSnapshotId: 'settlement-provider-fx-korea-exim',
        freshnessAgeSeconds: null,
      },
    });
    expect(prisma.assetPriceSnapshot.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          assetId: 'asset-us',
          sourceType: AssetPriceSourceType.provider_api,
          sourceName: {
            in: ['kis_us_delayed_trade'],
          },
          effectiveAt: {
            lte: settlementAt,
          },
          price: {
            gt: 0,
          },
        }),
        take: 10,
      }),
    );
    expect(prisma.fxRateSnapshot.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          sourceType: FxRateSourceType.provider_api,
          sourceName: {
            in: ['korea_exim_exchange_rate', 'exchange_rate_api'],
          },
          effectiveAt: {
            lte: settlementAt,
          },
          rate: {
            gt: 0,
          },
        }),
        take: 10,
      }),
    );
    expect(prisma.assetPriceSnapshot.findFirst).not.toHaveBeenCalled();
    expect(prisma.fxRateSnapshot.findFirst).not.toHaveBeenCalled();
  });

  it('reproduces historical Tiingo enablement/rollback via fxProviderModeHistory and bounds admin_manual by capturedAt', async () => {
    const at = new Date('2026-12-22T15:00:00.000Z');
    const tiingoRow = {
      id: 'tiingo-outage',
      baseCurrency: CurrencyCode.USD,
      quoteCurrency: CurrencyCode.KRW,
      rate: new Prisma.Decimal('1400.00000000'),
      sourceType: FxRateSourceType.provider_api,
      sourceName: 'tiingo_fx_usdkrw',
      effectiveAt: new Date('2026-12-22T14:50:00.000Z'),
      capturedAt: new Date('2026-12-22T14:50:01.000Z'),
      createdAt: new Date('2026-12-22T14:50:01.000Z'),
      approvedByUserId: null,
    };
    const deviatingExim = {
      id: 'exim-deviating',
      baseCurrency: CurrencyCode.USD,
      quoteCurrency: CurrencyCode.KRW,
      rate: new Prisma.Decimal('1500.00000000'),
      sourceType: FxRateSourceType.provider_api,
      sourceName: 'korea_exim_exchange_rate',
      effectiveAt: new Date('2026-12-21T15:00:00.000Z'),
      capturedAt: new Date('2026-12-22T02:05:00.000Z'),
      createdAt: new Date('2026-12-22T02:05:00.000Z'),
      approvedByUserId: null,
    };

    // Case 1: Mode history says Tiingo WAS enabled at `at` (even if current env switch is OFF).
    // Outaged Tiingo (10 min <= 7200s) + deviating EXIM (> 200 bps) -> rejects EXIM, keeps Tiingo!
    const prismaTiingo = {
      ...createPrismaMock(),
      fxProviderModeHistory: {
        findFirst: jest.fn().mockResolvedValue({ tiingoEnabled: true }),
      },
    };
    prismaTiingo.fxRateSnapshot.findMany.mockImplementation(
      ({ where }: { where: { sourceName: string | { in: string[] } } }) =>
        Promise.resolve(
          typeof where.sourceName === 'string'
            ? [tiingoRow]
            : [deviatingExim],
        ),
    );
    const serviceTiingo = new PortfolioValuationService(prismaTiingo as never);
    const asOfTiingo = await serviceTiingo.selectUsdKrwAsOf(at);
    expect(asOfTiingo?.snapshot.id).toBe('tiingo-outage');

    // Case 2: Mode history says Tiingo was ROLLED BACK (false) at `at`.
    // Legacy priority picks EXIM without querying Tiingo or applying 200 bps deviation!
    const prismaRollback = {
      ...createPrismaMock(),
      fxProviderModeHistory: {
        findFirst: jest.fn().mockResolvedValue({ tiingoEnabled: false }),
      },
    };
    prismaRollback.fxRateSnapshot.findMany.mockResolvedValue([deviatingExim]);
    const serviceRollback = new PortfolioValuationService(
      prismaRollback as never,
    );
    const asOfRollback = await serviceRollback.selectUsdKrwAsOf(at);
    expect(asOfRollback?.snapshot.id).toBe('exim-deviating');

    // Case 3: Missing valid provider -> admin_manual fallback enforces capturedAt <= valuationAt.
    const prismaManual = {
      ...createPrismaMock(),
      fxProviderModeHistory: {
        findFirst: jest.fn().mockResolvedValue({ tiingoEnabled: true }),
      },
    };
    prismaManual.fxRateSnapshot.findMany.mockResolvedValue([]);
    prismaManual.fxRateSnapshot.findFirst.mockResolvedValue(null);
    const serviceManual = new PortfolioValuationService(prismaManual as never);
    expect(await serviceManual.selectUsdKrwAsOf(at)).toBeNull();
    expect(prismaManual.fxRateSnapshot.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          effectiveAt: { lte: at },
          capturedAt: { lte: at },
        }),
      }),
    );

    // Case 4: Delayed mode-history row (effectiveAt <= at < recordedAt) -> unverified!
    // Must fail closed (null) and MUST NOT fall back to an existing admin_manual row.
    const prismaUnverified = {
      ...createPrismaMock(),
      fxProviderModeHistory: {
        findFirst: jest.fn().mockResolvedValue({
          tiingoEnabled: false,
          effectiveAt: new Date('2026-12-22T14:55:00.000Z'),
          recordedAt: new Date('2026-12-22T15:05:00.000Z'),
        }),
      },
    };
    prismaUnverified.fxRateSnapshot.findFirst.mockResolvedValue({
      id: 'manual-should-not-be-used',
      baseCurrency: CurrencyCode.USD,
      quoteCurrency: CurrencyCode.KRW,
      rate: new Prisma.Decimal('1350.00000000'),
      sourceType: FxRateSourceType.admin_manual,
      sourceName: null,
      effectiveAt: new Date('2026-12-20T00:00:00.000Z'),
      capturedAt: new Date('2026-12-20T00:00:00.000Z'),
      createdAt: new Date('2026-12-20T00:00:00.000Z'),
      approvedByUserId: 'admin-1',
    });
    const serviceUnverified = new PortfolioValuationService(
      prismaUnverified as never,
    );
    expect(await serviceUnverified.selectUsdKrwAsOf(at)).toBeNull();
    expect(prismaUnverified.fxRateSnapshot.findMany).not.toHaveBeenCalled();
    expect(prismaUnverified.fxRateSnapshot.findFirst).not.toHaveBeenCalled();
  });
});

function canonicalParticipant(input: {
  id: string;
  initialCapitalKrw: Prisma.Decimal;
  cashWallets: unknown[];
  positions: unknown[];
}) {
  const userId = `user-of-${input.id}`;
  const tradingAccountId = `account-of-${input.id}`;

  return {
    id: input.id,
    userId,
    initialCapitalKrw: input.initialCapitalKrw,
    tradingAccountId,
    tradingAccount: {
      id: tradingAccountId,
      userId,
      mode: 'season',
      initialCapitalKrw: input.initialCapitalKrw,
      cashWallets: input.cashWallets,
      positions: input.positions,
    },
  };
}

function createPrismaMock() {
  return {
    seasonParticipant: {
      findUnique: jest.fn(),
    },
    assetPriceSnapshot: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn(),
    },
    fxRateSnapshot: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn(),
    },
  };
}

function position(
  assetId: string,
  assetType: AssetType,
  market: string,
  currencyCode: CurrencyCode,
) {
  return {
    assetId,
    quantity: new Prisma.Decimal('1'),
    averageCost: new Prisma.Decimal('1'),
    currencyCode,
    realizedPnl: new Prisma.Decimal('0'),
    realizedPnlKrw: new Prisma.Decimal('0'),
    asset: { id: assetId, assetType, market, currencyCode },
  };
}

function providerPrice(
  id: string,
  assetId: string,
  sourceName: string,
  timestamp: string,
  currencyCode: CurrencyCode,
) {
  const time = new Date(timestamp);
  return {
    id,
    assetId,
    price: new Prisma.Decimal('100'),
    priceKrw:
      currencyCode === CurrencyCode.KRW ? new Prisma.Decimal('100') : null,
    currencyCode,
    sourceType: AssetPriceSourceType.provider_api,
    sourceName,
    effectiveAt: time,
    capturedAt: time,
    createdAt: time,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}
