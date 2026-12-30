/**
 * Financial regression & concurrency integration test for
 * AssetPriceSnapshotRetentionService + AssetPriceSnapshotRetentionWorker.
 *
 * Verifies on a disposable local *_test PostgreSQL database:
 *  1) Long-holiday closed-market carry-forward (KRX + US regular/extended +
 *     trailing price=0 invalid tick) before and after retention sweep;
 *  2) Delayed Season settlement valuation and idempotent re-execution before
 *     and after retention sweep using real PortfolioValuationService;
 *  3) Concurrent retention deletion alongside live Quote, Order, and
 *     Conditional Buy/Sell FK pinning (zero FK corruption, zero deadlocks,
 *     zero orphaned references);
 *  4) A general-mode season closed later than the retention: the prices its
 *     accounts are valued with are the same before and after the sweep.
 *
 * Usage:
 *   DATABASE_URL="postgresql://postgres@localhost:55917/retention_pg17_test?host=..." \
 *     pnpm exec tsx scripts/asset-price-snapshot-retention-financial-regression.ts
 */
import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import { PrismaService } from '../src/prisma/prisma.service';
import { OpsJobLockService } from '../src/ops/ops-job-lock.service';
import { OpsJobRunService } from '../src/ops/ops-job-run.service';
import {
  AssetPriceSnapshotRetentionService,
  type PriceSnapshotRetentionCursor,
} from '../src/providers/asset-price-snapshot-retention.service';
import { AssetPriceSnapshotRetentionWorker } from '../src/providers/asset-price-snapshot-retention.worker';
import { findMarketAwareAssetPriceCandidates } from '../src/providers/asset-price-snapshot-query';
import {
  isPositiveDecimal,
  PROVIDER_SOURCE_NAMES,
  resolveAssetProviderEligibility,
  selectMarketAwareAssetPriceSnapshotBySourcePriority,
} from '../src/providers/source-eligibility.policy';
import { PortfolioValuationService } from '../src/portfolio/portfolio-valuation.service';
import {
  applyMarketSessionOverrideSnapshot,
  resetMarketSessionOverrideStoreForTest,
} from '../src/orders/market-calendar/market-session-override.store';

const dbUrl = new URL(process.env.DATABASE_URL ?? 'postgresql://invalid');
assert.ok(
  ['localhost', '127.0.0.1', '[::1]'].includes(dbUrl.hostname) &&
    dbUrl.pathname.endsWith('_test'),
  'Use a disposable local *_test PostgreSQL database.',
);

const DAY = 24 * 60 * 60_000;
/** The policy: 48 hours. The worker below reads it from the configuration. */
const RETENTION_DAYS = 2;

async function main() {
  const prisma = new PrismaService();
  await prisma.$connect();
  const base = randomInt(810000, 899999);
  const cleanupIds = {
    assets: [] as string[],
    seasons: [] as string[],
    generalSeasons: [] as string[],
    users: [] as string[],
    accounts: [] as string[],
    fxIds: [] as string[],
  };
  const savedUsProvider = process.env.US_STOCK_PRICE_PROVIDER;
  const savedUsExt = process.env.US_STOCK_EXTENDED_HOURS_PRICE_ENABLED;
  const savedRetEnabled = process.env.ASSET_PRICE_SNAPSHOT_RETENTION_ENABLED;
  process.env.US_STOCK_PRICE_PROVIDER = 'tiingo';
  process.env.US_STOCK_EXTENDED_HOURS_PRICE_ENABLED = 'true';
  process.env.ASSET_PRICE_SNAPSHOT_RETENTION_ENABLED = 'true';

  try {
    const retention = new AssetPriceSnapshotRetentionService(prisma);
    const locks = new OpsJobLockService(prisma);
    const runs = new OpsJobRunService(prisma);
    const worker = new AssetPriceSnapshotRetentionWorker(prisma, locks, runs);
    const valuation = new PortfolioValuationService(prisma);

    // ------------------------------------------------------------------------
    // 1) Long-holiday closed-market carry-forward + trailing price=0 protection
    // ------------------------------------------------------------------------
    const krx = await prisma.asset.create({
      data: {
        symbol: String(base),
        name: 'fin-reg KRX',
        market: 'KRX',
        assetType: 'domestic_stock',
        currencyCode: 'KRW',
        priceCurrency: 'KRW',
        settlementCurrency: 'KRW',
        isActive: false,
      },
    });
    const us = await prisma.asset.create({
      data: {
        symbol: `FRUS${base}`,
        name: 'fin-reg US',
        market: 'NASDAQ',
        assetType: 'us_stock',
        currencyCode: 'USD',
        priceCurrency: 'USD',
        settlementCurrency: 'USD',
        isActive: false,
      },
    });
    const crypto = await prisma.asset.create({
      data: {
        symbol: `FRCR${base}USDT`,
        name: 'fin-reg CRYPTO',
        market: 'BINANCE',
        assetType: 'crypto',
        currencyCode: 'USD',
        priceCurrency: 'USD',
        settlementCurrency: 'USD',
        isActive: false,
      },
    });
    cleanupIds.assets.push(krx.id, us.id, crypto.id);

    // Pick a known regular trading day in 2026 (2026-07-10 Friday) long past the
    // retention, and evaluate closed-market carry-forward
    // on Sunday 2026-07-12 (or after a simulated holiday override on 2026-07-13)!
    const closedEvalNow = new Date('2026-07-13T09:00:00.000Z');
    applyMarketSessionOverrideSnapshot(
      [
        {
          market: 'KRX',
          localDate: '2026-07-13',
          overrideType: 'closed',
          openTime: null,
          closeTime: null,
          reason: 'holiday simulation',
        },
        {
          market: 'US',
          localDate: '2026-07-13',
          overrideType: 'closed',
          openTime: null,
          closeTime: null,
          reason: 'holiday simulation',
        },
      ],
      closedEvalNow,
    );

    // KRX 2026-07-10 regular session: 00:00..06:30 UTC (09:00..15:30 KST)
    // Add intraday ticks + valid close at 06:29 UTC + trailing invalid price=0 at 06:30 UTC!
    const krxRows = [
      { t: '2026-07-10T01:00:00.000Z', price: '71000' },
      { t: '2026-07-10T03:00:00.000Z', price: '72000' },
      { t: '2026-07-10T06:29:00.000Z', price: '73500' }, // valid close (must survive!)
      { t: '2026-07-10T06:30:00.000Z', price: '0' }, // invalid trailing price=0
    ];
    let expectedKrxCloseId = '';
    for (const r of krxRows) {
      const ts = new Date(r.t);
      const created = await prisma.assetPriceSnapshot.create({
        data: {
          assetId: krx.id,
          price: r.price,
          priceKrw: r.price,
          currencyCode: 'KRW',
          sourceType: 'provider_api',
          sourceName: PROVIDER_SOURCE_NAMES.domesticStockKrx,
          effectiveAt: ts,
          capturedAt: ts,
          createdAt: ts,
        },
        select: { id: true },
      });
      if (r.price === '73500') expectedKrxCloseId = created.id;
    }

    // US 2026-07-10 regular session (EDT): 13:30..20:00 UTC (09:30..16:00 ET)
    // Plus extended after-hours ticks (20:05..23:00 UTC) and trailing price=0 on regular source!
    const usRegRows = [
      { t: '2026-07-10T14:00:00.000Z', price: '210.00' },
      { t: '2026-07-10T19:59:00.000Z', price: '215.50' }, // valid regular close (must survive!)
      { t: '2026-07-10T19:59:59.000Z', price: '0' }, // invalid trailing price=0
    ];
    let expectedUsCloseId = '';
    for (const r of usRegRows) {
      const ts = new Date(r.t);
      const created = await prisma.assetPriceSnapshot.create({
        data: {
          assetId: us.id,
          price: r.price,
          currencyCode: 'USD',
          sourceType: 'provider_api',
          sourceName: PROVIDER_SOURCE_NAMES.usStockTiingo,
          effectiveAt: ts,
          capturedAt: ts,
          createdAt: ts,
        },
        select: { id: true },
      });
      if (r.price === '215.50') expectedUsCloseId = created.id;
    }
    for (let i = 0; i < 5; i++) {
      const ts = new Date(`2026-07-10T20:1${i}:00.000Z`);
      await prisma.assetPriceSnapshot.create({
        data: {
          assetId: us.id,
          price: '218.00',
          currencyCode: 'USD',
          sourceType: 'provider_api',
          sourceName: PROVIDER_SOURCE_NAMES.usStockTiingoExtended,
          effectiveAt: ts,
          capturedAt: ts,
          createdAt: ts,
        },
      });
    }

    // Add recent rows so Rule ②/④ don't accidentally protect the old intraday ticks
    const now = new Date();
    for (let i = 0; i < 25; i++) {
      const ts = new Date(now.getTime() - (DAY + i * 60_000));
      for (const [assetObj, src] of [
        [krx, PROVIDER_SOURCE_NAMES.domesticStockKrx],
        [us, PROVIDER_SOURCE_NAMES.usStockTiingo],
        [us, PROVIDER_SOURCE_NAMES.usStockTiingoExtended],
        [crypto, PROVIDER_SOURCE_NAMES.cryptoUsdWebSocket],
      ] as const) {
        await prisma.assetPriceSnapshot.create({
          data: {
            assetId: assetObj.id,
            price: '500',
            currencyCode: assetObj.currencyCode,
            sourceType: 'provider_api',
            sourceName: src,
            effectiveAt: ts,
            capturedAt: ts,
            createdAt: ts,
          },
        });
      }
    }

    // Run retention sweep with the 48-hour cutoff (deletes old intraday ticks, MUST keep closing rows!)
    for (const assetId of [krx.id, us.id]) {
      let after: PriceSnapshotRetentionCursor | null = null;
      for (;;) {
        const b = await retention.deleteBatch({
          retentionDays: RETENTION_DAYS,
          assetId,
          limit: 100,
          now,
          after,
        });
        after = b.next;
        if (b.scanned < 100) break;
      }
    }

    // Verify closed-market carry-forward across all carry-forward workflows!
    for (const workflow of [
      'assets_with_price',
      'home_live_valuation',
      'positions_live_valuation',
      'live_portfolio_valuation',
    ] as const) {
      for (const [assetObj, expectedId, expectedPrice] of [
        [krx, expectedKrxCloseId, '73500'],
        [us, expectedUsCloseId, '215.50'],
      ] as const) {
        const elig = resolveAssetProviderEligibility({
          workflow,
          asset: assetObj,
        });
        assert.equal(elig.eligible, true);
        if (!elig.eligible) continue;
        const candidates = await findMarketAwareAssetPriceCandidates(prisma, {
          asset: assetObj,
          workflow,
          now: closedEvalNow,
          sourceNames: elig.sourceNames,
        });
        const sel = selectMarketAwareAssetPriceSnapshotBySourcePriority({
          asset: assetObj,
          workflow,
          candidates,
          expectedSourceNames: elig.sourceNames,
          now: closedEvalNow,
          freshnessThresholdSeconds: elig.freshnessThresholdSeconds,
          isPositiveValue: (c) => isPositiveDecimal(c.price),
        });
        assert.equal(
          sel.state,
          'selected',
          `${workflow} ${assetObj.symbol} selected after retention`,
        );
        if (sel.state === 'selected') {
          assert.equal(sel.snapshot.id, expectedId);
          assert.equal(
            sel.snapshot.price.toFixed(assetObj.currencyCode === 'KRW' ? 0 : 2),
            expectedPrice,
          );
        }
      }
    }
    resetMarketSessionOverrideStoreForTest();
    console.log(
      'financial regression 1/4 ok: closed-market carry-forward + trailing price=0',
    );

    // ------------------------------------------------------------------------
    // 2) Delayed Season settlement valuation & re-execution after retention
    // ------------------------------------------------------------------------
    const seasonEnd = new Date(now.getTime() - 20 * DAY);
    const season = await prisma.season.create({
      data: {
        name: `fin-reg-season-${randomUUID()}`,
        status: 'ended',
        startAt: new Date(seasonEnd.getTime() - 10 * DAY),
        endAt: seasonEnd,
        initialCapitalKrw: '10000000',
        tradeFeeRate: '0.001',
        fxFeeRate: '0.001',
      },
    });
    cleanupIds.seasons.push(season.id);

    const user = await prisma.user.create({
      data: {
        email: `fin-reg-${randomUUID()}@example.com`,
        nickname: `fr-${randomUUID().slice(0, 8)}`,
        passwordHash: 'fixture',
      },
    });
    cleanupIds.users.push(user.id);
    const account = await prisma.tradingAccount.create({
      data: {
        userId: user.id,
        mode: 'season',
        initialCapitalKrw: '10000000',
        openedAt: new Date(seasonEnd.getTime() - 9 * DAY),
      },
    });
    cleanupIds.accounts.push(account.id);
    await prisma.seasonParticipant.create({
      data: {
        seasonId: season.id,
        userId: user.id,
        tradingAccountId: account.id,
        joinedAt: new Date(seasonEnd.getTime() - 9 * DAY),
        participantStatus: 'active',
        initialCapitalKrw: '10000000',
        totalAssetKrw: '10000000',
        totalReturnRate: '0',
        maxDrawdown: '0',
      },
    });

    // Cash wallets (all 4 canonical scopes) + positions in KRX, US, and Crypto
    await prisma.cashWallet.createMany({
      data: [
        {
          tradingAccountId: account.id,
          walletScope: 'securities',
          currencyCode: 'KRW',
          balanceAmount: '2000000',
        },
        {
          tradingAccountId: account.id,
          walletScope: 'securities',
          currencyCode: 'USD',
          balanceAmount: '1000',
        },
        {
          tradingAccountId: account.id,
          walletScope: 'crypto_spot',
          currencyCode: 'USD',
          balanceAmount: '500',
        },
        {
          tradingAccountId: account.id,
          walletScope: 'crypto_futures',
          currencyCode: 'USD',
          balanceAmount: '0',
        },
      ],
    });
    await prisma.position.createMany({
      data: [
        {
          tradingAccountId: account.id,
          assetId: krx.id,
          quantity: '10',
          averageCost: '70000',
          currencyCode: 'KRW',
        },
        {
          tradingAccountId: account.id,
          assetId: us.id,
          quantity: '5',
          averageCost: '200',
          currencyCode: 'USD',
        },
        {
          tradingAccountId: account.id,
          assetId: crypto.id,
          quantity: '2',
          averageCost: '3000',
          currencyCode: 'USD',
        },
      ],
    });

    // FX snapshot at or before seasonEnd
    const fx = await prisma.fxRateSnapshot.create({
      data: {
        baseCurrency: 'USD',
        quoteCurrency: 'KRW',
        rate: '1380.50',
        sourceType: 'provider_api',
        sourceName: PROVIDER_SOURCE_NAMES.fxUsdKrwKoreaExim,
        effectiveAt: new Date(seasonEnd.getTime() - 60_000),
        capturedAt: new Date(seasonEnd.getTime() - 60_000),
      },
      select: { id: true },
    });
    cleanupIds.fxIds.push(fx.id);

    // Seed 35 rows before seasonEnd + 25 rows after seasonEnd (still older than the cutoff!) for each asset
    for (let i = 0; i < 60; i++) {
      const ts = new Date(seasonEnd.getTime() + (i - 34) * 60_000);
      await prisma.assetPriceSnapshot.createMany({
        data: [
          {
            assetId: krx.id,
            price: String(70000 + i * 100),
            priceKrw: String(70000 + i * 100),
            currencyCode: 'KRW',
            sourceType: 'provider_api',
            sourceName: PROVIDER_SOURCE_NAMES.domesticStockKrx,
            effectiveAt: ts,
            capturedAt: ts,
            createdAt: ts,
          },
          {
            assetId: krx.id,
            price: String(69000 + i * 100),
            priceKrw: String(69000 + i * 100),
            currencyCode: 'KRW',
            sourceType: 'provider_api',
            sourceName: PROVIDER_SOURCE_NAMES.domesticStockLegacy,
            effectiveAt: new Date(ts.getTime() - 1000),
            capturedAt: new Date(ts.getTime() - 1000),
            createdAt: new Date(ts.getTime() - 1000),
          },
          {
            assetId: us.id,
            price: String(200 + i),
            currencyCode: 'USD',
            sourceType: 'provider_api',
            sourceName: PROVIDER_SOURCE_NAMES.usStockTiingo,
            effectiveAt: ts,
            capturedAt: ts,
            createdAt: ts,
          },
          {
            assetId: crypto.id,
            price: String(3000 + i * 10),
            currencyCode: 'USD',
            sourceType: 'provider_api',
            sourceName: PROVIDER_SOURCE_NAMES.cryptoUsdWebSocket,
            effectiveAt: ts,
            capturedAt: ts,
            createdAt: ts,
          },
        ],
      });
    }

    // 1) Valuation BEFORE retention
    const valBefore = await valuation.calculateTradingAccountValuation(
      account.id,
      seasonEnd,
      'season_settlement',
      prisma,
    );

    // 2) Full worker sweep (48-hour retention) — deletes non-evidence rows around seasonEnd!
    for (let pass = 0; pass < 10; pass++) {
      const res = await worker.run();
      if (res && !res.batchLimitReached) break;
    }

    // 3) Valuation AFTER retention (delayed settlement execution)
    const valAfter1 = await valuation.calculateTradingAccountValuation(
      account.id,
      seasonEnd,
      'season_settlement',
      prisma,
    );
    // 4) Second retention sweep + settlement re-execution (idempotency!)
    await worker.run();
    const valAfter2 = await valuation.calculateTradingAccountValuation(
      account.id,
      seasonEnd,
      'season_settlement',
      prisma,
    );

    assert.equal(valAfter1.totalAssetKrw, valBefore.totalAssetKrw);
    assert.equal(valAfter1.returnRate, valBefore.returnRate);
    assert.equal(
      valAfter1.domesticStockValueKrw,
      valBefore.domesticStockValueKrw,
    );
    assert.equal(valAfter1.usStockValueKrw, valBefore.usStockValueKrw);
    assert.equal(valAfter1.cryptoValueKrw, valBefore.cryptoValueKrw);
    assert.equal(valAfter2.totalAssetKrw, valBefore.totalAssetKrw);
    assert.equal(valAfter2.returnRate, valBefore.returnRate);
    console.log(
      `financial regression 2/4 ok: season settlement valuation exact before/after/re-run (totalAssetKrw=${valBefore.totalAssetKrw})`,
    );

    // ------------------------------------------------------------------------
    // 3) Concurrent retention deletion + Quote/Order/Conditional FK pinning
    // ------------------------------------------------------------------------
    const concAsset = await prisma.asset.create({
      data: {
        symbol: `FRCONC${base}USDT`,
        name: 'fin-reg concurrency',
        market: 'BINANCE',
        assetType: 'crypto',
        currencyCode: 'USD',
        priceCurrency: 'USD',
        settlementCurrency: 'USD',
        isActive: false,
      },
    });
    cleanupIds.assets.push(concAsset.id);

    const oldStart = new Date(now.getTime() - 25 * DAY);
    const concSnapIds: string[] = [];
    for (let i = 0; i < 120; i++) {
      const ts = new Date(oldStart.getTime() + i * 60_000);
      const row = await prisma.assetPriceSnapshot.create({
        data: {
          assetId: concAsset.id,
          price: String(100 + i),
          currencyCode: 'USD',
          sourceType: 'provider_api',
          sourceName: PROVIDER_SOURCE_NAMES.cryptoUsdWebSocket,
          effectiveAt: ts,
          capturedAt: ts,
          createdAt: ts,
        },
        select: { id: true },
      });
      concSnapIds.push(row.id);
    }
    // Recent rows so old rows aren't protected by Rule ④
    for (let i = 0; i < 25; i++) {
      const ts = new Date(now.getTime() - (DAY + i * 60_000));
      await prisma.assetPriceSnapshot.create({
        data: {
          assetId: concAsset.id,
          price: '250',
          currencyCode: 'USD',
          sourceType: 'provider_api',
          sourceName: PROVIDER_SOURCE_NAMES.cryptoUsdWebSocket,
          effectiveAt: ts,
          capturedAt: ts,
          createdAt: ts,
        },
      });
    }

    // Run 3 concurrent retention sweeps while simultaneously pinning Quotes & Orders
    // onto snapshots inside the sweep window (and recent window)!
    const pinnedTargets = [
      concSnapIds[10],
      concSnapIds[35],
      concSnapIds[70],
      concSnapIds[95],
    ];
    const committedPins: string[] = [];

    const pinTask = async () => {
      for (const snapId of pinnedTargets) {
        try {
          await prisma.$transaction(async (tx) => {
            const exists = await tx.assetPriceSnapshot.findUnique({
              where: { id: snapId },
              select: { id: true },
            });
            if (!exists) return;
            await tx.quote.create({
              data: {
                userId: user.id,
                tradingAccountId: account.id,
                quoteType: 'order',
                cashWalletScope: 'crypto_spot',
                assetId: concAsset.id,
                side: 'buy',
                orderType: 'market',
                quantity: '1',
                currencyCode: 'USD',
                quotedPrice: '150',
                assetPriceSnapshotId: snapId,
                maxChangeBps: '100',
                expiresAt: new Date(now.getTime() + 60_000),
                requestHash: `conc-pin-${snapId}`,
              },
            });
            committedPins.push(snapId);
          });
        } catch (err: unknown) {
          // If retention deleted the old row right before quote FK insert, 23503 on quote insert
          // is the expected RESTRICT fence; never a deadlock or orphan!
          const code =
            typeof err === 'object' && err !== null && 'code' in err
              ? String((err as { code?: unknown }).code)
              : '';
          if (!['P2003', 'P2025'].includes(code)) throw err;
        }
      }
    };

    const deleteTask = async () => {
      let after: PriceSnapshotRetentionCursor | null = null;
      for (;;) {
        try {
          const b = await retention.deleteBatch({
            retentionDays: RETENTION_DAYS,
            assetId: concAsset.id,
            limit: 15,
            now,
            after,
          });
          after = b.next;
          if (b.scanned < 15) break;
        } catch (err: unknown) {
          // If a quote committed mid-batch right before DELETE, RESTRICT FK 23503 rolls back
          // the batch safely; retrying the same cursor sees Rule ① and proceeds!
          const msg = err instanceof Error ? err.message : '';
          if (!msg.includes('23503') && !msg.includes('foreign key')) throw err;
        }
      }
    };

    await Promise.all([pinTask(), deleteTask(), deleteTask()]);
    // Final clean sweep to ensure every unreferenced deletable row is gone.
    await deleteTask();

    // Every committed quote pin MUST still exist in asset_price_snapshots!
    if (committedPins.length > 0) {
      const survivingPins = await prisma.assetPriceSnapshot.count({
        where: { id: { in: committedPins } },
      });
      assert.equal(
        survivingPins,
        committedPins.length,
        'every committed FK-referenced snapshot survived concurrent retention',
      );
    }
    const postConcDry = await retention.dryRun({
      retentionDays: RETENTION_DAYS,
      assetId: concAsset.id,
      now,
    });
    assert.equal(
      postConcDry.candidates,
      0,
      'zero unreferenced deletable rows remain after concurrent sweep',
    );
    console.log(
      `financial regression 3/4 ok: concurrent retention + FK pinning (committedPins=${committedPins.length}, remainingCandidates=0)`,
    );

    // ------------------------------------------------------------------------
    // 4) General-mode season closed later than the retention
    // ------------------------------------------------------------------------
    // Ends on a Tuesday at noon New York time: the US stock and the coin are
    // trading, KRX closed hours ago. Closing waits for days (a missing price
    // of another account, an outage).
    const boundary = new Date('2026-12-22T17:00:00.000Z');
    const generalSeason = await prisma.generalSeason.create({
      data: {
        name: `fin-reg-general-${randomUUID()}`,
        status: 'ended',
        startAt: new Date(boundary.getTime() - 14 * DAY),
        endAt: boundary,
        approvedAt: new Date(boundary.getTime() - 15 * DAY),
        activatedAt: new Date(boundary.getTime() - 14 * DAY),
        endedAt: boundary,
      },
    });
    cleanupIds.generalSeasons.push(generalSeason.id);
    const boundaryAssets = [
      {
        asset: krx,
        source: PROVIDER_SOURCE_NAMES.domesticStockKrx,
        from: '2026-12-22T05:30:00.000Z',
      },
      {
        asset: us,
        source: PROVIDER_SOURCE_NAMES.usStockTiingo,
        from: '2026-12-22T16:30:00.000Z',
      },
      {
        asset: crypto,
        source: PROVIDER_SOURCE_NAMES.cryptoUsdWebSocket,
        from: '2026-12-22T16:30:00.000Z',
      },
    ];
    const BOUNDARY_ROWS = 360;
    for (const { asset, source, from } of boundaryAssets)
      await prisma.assetPriceSnapshot.createMany({
        data: Array.from({ length: BOUNDARY_ROWS }, (_, i) => {
          const at = new Date(Date.parse(from) + i * 10_000);
          return {
            assetId: asset.id,
            price: String(1_000 + i),
            priceKrw: asset.id === krx.id ? String(1_000 + i) : null,
            currencyCode: asset.currencyCode,
            sourceType: 'provider_api' as const,
            sourceName: source,
            effectiveAt: at,
            capturedAt: at,
            createdAt: at,
          };
        }),
      });
    const closingPrices = () =>
      Promise.all(
        boundaryAssets.map(async ({ asset }) => {
          const selected = await valuation.selectAssetPriceAsOf(
            asset,
            boundary,
          );
          assert.ok(selected !== null, `${asset.symbol} has a closing price`);
          return [
            asset.symbol,
            selected.policy,
            String(selected.snapshot.price),
            selected.snapshot.effectiveAt.toISOString(),
          ];
        }),
      );
    const boundaryRows = () =>
      prisma.assetPriceSnapshot.count({
        where: {
          assetId: { in: boundaryAssets.map(({ asset }) => asset.id) },
          effectiveAt: {
            gte: new Date('2026-12-22T00:00:00.000Z'),
            lt: new Date('2026-12-23T00:00:00.000Z'),
          },
        },
      });
    const pricesBefore = await closingPrices();
    assert.deepEqual(
      pricesBefore.map(([, policy, , at]) => [policy, at]),
      [
        ['live', '2026-12-22T06:29:50.000Z'],
        ['live', '2026-12-22T17:00:00.000Z'],
        ['live', '2026-12-22T17:00:00.000Z'],
      ],
      'the prices shown at the boundary itself',
    );
    assert.equal(await boundaryRows(), 3 * BOUNDARY_ROWS);
    // Written after these assets' sweeps: only a full rescan sees them.
    await prisma.assetPriceSnapshotRetentionState.deleteMany({
      where: { assetId: { in: boundaryAssets.map(({ asset }) => asset.id) } },
    });
    for (let pass = 0; pass < 10; pass++) {
      const result = await worker.run();
      if (result && !result.batchLimitReached) break;
    }
    const boundaryKept = await boundaryRows();
    assert.ok(boundaryKept < 80, `the rest is deleted: ${boundaryKept} kept`);
    assert.deepEqual(await closingPrices(), pricesBefore);
    console.log(
      `financial regression 4/4 ok: general season closing prices unchanged (${boundaryKept} of ${3 * BOUNDARY_ROWS} rows kept)`,
    );
    console.log('asset price snapshot retention financial regression ok');
  } finally {
    resetMarketSessionOverrideStoreForTest();
    if (savedUsProvider === undefined)
      delete process.env.US_STOCK_PRICE_PROVIDER;
    else process.env.US_STOCK_PRICE_PROVIDER = savedUsProvider;
    if (savedUsExt === undefined)
      delete process.env.US_STOCK_EXTENDED_HOURS_PRICE_ENABLED;
    else process.env.US_STOCK_EXTENDED_HOURS_PRICE_ENABLED = savedUsExt;
    if (savedRetEnabled === undefined)
      delete process.env.ASSET_PRICE_SNAPSHOT_RETENTION_ENABLED;
    else process.env.ASSET_PRICE_SNAPSHOT_RETENTION_ENABLED = savedRetEnabled;

    await prisma.generalSeason.deleteMany({
      where: { id: { in: cleanupIds.generalSeasons } },
    });
    if (cleanupIds.seasons.length) {
      await prisma.seasonParticipant.deleteMany({
        where: { seasonId: { in: cleanupIds.seasons } },
      });
    }
    if (cleanupIds.accounts.length) {
      await prisma.quote.deleteMany({
        where: { tradingAccountId: { in: cleanupIds.accounts } },
      });
      await prisma.position.deleteMany({
        where: { tradingAccountId: { in: cleanupIds.accounts } },
      });
      await prisma.cashWallet.deleteMany({
        where: { tradingAccountId: { in: cleanupIds.accounts } },
      });
      await prisma.tradingAccount.deleteMany({
        where: { id: { in: cleanupIds.accounts } },
      });
    }
    if (cleanupIds.seasons.length) {
      await prisma.season.deleteMany({
        where: { id: { in: cleanupIds.seasons } },
      });
    }
    if (cleanupIds.assets.length) {
      await prisma.assetPriceSnapshot.deleteMany({
        where: { assetId: { in: cleanupIds.assets } },
      });
      await prisma.asset.deleteMany({
        where: { id: { in: cleanupIds.assets } },
      });
    }
    if (cleanupIds.fxIds.length) {
      await prisma.fxRateSnapshot.deleteMany({
        where: { id: { in: cleanupIds.fxIds } },
      });
    }
    if (cleanupIds.users.length) {
      await prisma.user.deleteMany({
        where: { id: { in: cleanupIds.users } },
      });
    }
    await prisma.opsJobRun.deleteMany({
      where: { jobName: 'asset_price_snapshot_retention' },
    });
    await prisma.$disconnect();
  }
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
