import 'dotenv/config';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { HttpException, Logger } from '@nestjs/common';
import { Client } from 'pg';
import type { PrismaService as PrismaServiceType } from '../src/prisma/prisma.service';

/**
 * USD/KRW policy on real PostgreSQL (docs/usd-krw-rate-system.md): Tiingo
 * ingestion, exchanges and crypto orders while the FX market is open, closed
 * and in an outage, and the past-instant lookups used by settlement.
 *
 * The clock is movable so every market state runs at any real time: `Date` is
 * shifted here, and `clock_timestamp()` — the DB clock of the financial
 * transactions — by a function of the same name in a private schema that only
 * this script's connections search first. No application code is replaced.
 */
const target = new URL(process.env.DATABASE_URL ?? 'http://invalid');
const adminUrl = target.toString();
if (
  process.env.NODE_ENV !== 'test' ||
  process.env.USD_KRW_RATE_DB_INTEGRATION !== '1' ||
  !['localhost', '127.0.0.1'].includes(target.hostname) ||
  !(target.pathname.endsWith('_test') || process.env.GITHUB_ACTIONS === 'true')
)
  throw new Error('Explicit local test DB opt-in is required.');

process.env.TIINGO_FX_ENABLED = 'true';
process.env.PROVIDER_INGESTION_ENABLED = 'true';
process.env.GENERAL_FX_FEE_RATE = '0.001000';
process.env.GENERAL_TRADE_FEE_RATE = '0.001000';

const CLOCK = 'usd_krw_clock';
const DATABASE = `usd_krw_${process.pid}_test`;
const RealDate = Date;
let offsetMs = 0;
class ShiftedDate extends RealDate {
  constructor(...args: unknown[]) {
    if (args.length === 0) super(RealDate.now() + offsetMs);
    else super(...(args as [number]));
  }
  static now() {
    return RealDate.now() + offsetMs;
  }
}
// `instanceof Date` stays true for dates made before and after the change.
Object.defineProperty(ShiftedDate, Symbol.hasInstance, {
  value: (value: unknown) =>
    Object.prototype.toString.call(value) === '[object Date]',
});

const TIINGO = 'tiingo_fx_usdkrw';
const EXIM = 'korea_exim_exchange_rate';
const seconds = (count: number) => new Date(Date.now() + count * 1000);

async function main() {
  // Its own database: the scenarios need no other USD/KRW row.
  const server = new Client({ connectionString: adminUrl });
  await server.connect();
  await server.query(`CREATE DATABASE ${DATABASE}`);
  target.pathname = `/${DATABASE}`;
  const emptyDir = mkdtempSync(join(tmpdir(), 'usd-krw-'));
  const migrated = spawnSync(
    resolve('node_modules/.bin/prisma'),
    ['migrate', 'deploy', '--config', resolve('prisma.config.ts')],
    {
      cwd: emptyDir, // no .env file can redirect the target
      env: { ...process.env, DATABASE_URL: target.toString() },
      encoding: 'utf8',
      timeout: 120_000,
    },
  );
  rmdirSync(emptyDir);
  assert.equal(migrated.status, 0, 'migrate deploy failed');
  const admin = new Client({ connectionString: target.toString() });
  await admin.connect();
  await admin.query(`CREATE SCHEMA ${CLOCK}`);
  await admin.query(`CREATE TABLE ${CLOCK}.shift (ms double precision)`);
  await admin.query(`INSERT INTO ${CLOCK}.shift VALUES (0)`);
  await admin.query(
    `CREATE FUNCTION ${CLOCK}.clock_timestamp() RETURNS timestamptz LANGUAGE sql VOLATILE
     AS $$ SELECT pg_catalog.clock_timestamp()
       + (SELECT ms FROM ${CLOCK}.shift) * interval '1 millisecond' $$`,
  );
  const travel = async (iso: string) => {
    offsetMs = RealDate.parse(iso) - RealDate.now();
    await admin.query(`UPDATE ${CLOCK}.shift SET ms = $1`, [offsetMs]);
  };
  globalThis.Date = ShiftedDate as DateConstructor;
  target.searchParams.set(
    'options',
    `-c search_path=${CLOCK},public,pg_catalog`,
  );
  process.env.DATABASE_URL = target.toString();
  Logger.overrideLogger(false);

  // Loaded only now: they must see the shifted clock and connection.
  const { Prisma } = await import('../src/generated/prisma/client.js');
  const { PrismaService } = await import('../src/prisma/prisma.service.js');
  const { TradingAccountAccessService } =
    await import('../src/trading-accounts/trading-account-access.service.js');
  const { GeneralAccountsService } =
    await import('../src/trading-accounts/general-accounts.service.js');
  const { GeneralAccountPerformanceService } =
    await import('../src/portfolio/general-account-performance.service.js');
  const { GeneralExternalFundingService } =
    await import('../src/portfolio/general-external-funding.service.js');
  const { PortfolioValuationService } =
    await import('../src/portfolio/portfolio-valuation.service.js');
  const { FxService } = await import('../src/fx/fx.service.js');
  const { OrdersService } = await import('../src/orders/orders.service.js');
  const { TiingoFxService } =
    await import('../src/providers/tiingo/tiingo-fx.service.js');
  const { findUsdKrwRatesAtOrBefore } =
    await import('../src/providers/fx-rate-snapshot-query.js');

  const db: PrismaServiceType = new PrismaService();
  const passed: string[] = [];
  const check = async (name: string, run: () => Promise<void>) => {
    await run();
    passed.push(name);
    console.log(`PASS ${name}`);
  };
  const rate = (
    sourceName: string,
    effectiveAt: Date,
    value: string,
    capturedAt = effectiveAt,
  ) =>
    db.fxRateSnapshot.create({
      data: {
        baseCurrency: 'USD',
        quoteCurrency: 'KRW',
        rate: value,
        sourceType: 'provider_api',
        sourceName,
        effectiveAt,
        capturedAt,
      },
    });
  const rejects = (run: Promise<unknown>, code: string) =>
    assert.rejects(run, (error) => {
      assert.ok(error instanceof HttpException, String(error));
      assert.equal(
        (error.getResponse() as { error: { code: string } }).error.code,
        code,
      );
      return true;
    });

  try {
    const access = new TradingAccountAccessService(db);
    const valuation = new PortfolioValuationService(db);
    const performance = new GeneralAccountPerformanceService(
      db,
      valuation,
      new GeneralExternalFundingService(db),
    );
    const fx = new FxService(
      db,
      undefined,
      undefined,
      access,
      performance,
      valuation,
    );
    const orders = new OrdersService(
      db,
      undefined,
      undefined,
      undefined,
      access,
      performance,
    );

    // --- Tuesday 10:00 New York: open ---------------------------------
    await travel('2026-12-22T15:00:00Z');
    const createUser = () =>
      db.user.create({
        data: {
          email: `usd-krw-${randomUUID()}@example.com`,
          nickname: randomUUID().slice(0, 16),
          passwordHash: 'test-only',
        },
      });
    const openAccount = async (userId?: string) =>
      (
        await new GeneralAccountsService(db, performance).openGeneralAccount(
          userId ?? (await createUser()).id,
        )
      ).data.account.id;
    const user = await createUser();
    await rate(TIINGO, seconds(-2), '1332.305', seconds(-1));
    const accountId = await openAccount(user.id);
    const wallets = async () =>
      Object.fromEntries(
        (
          await db.cashWallet.findMany({
            where: { tradingAccountId: accountId },
          })
        ).map((wallet) => [
          `${wallet.walletScope}:${wallet.currencyCode}`,
          wallet.balanceAmount.toFixed(8),
        ]),
      );
    const exchange = (from: 'KRW' | 'USD', amount: string) => {
      const command = {
        fromCurrency: from,
        toCurrency: from === 'KRW' ? 'USD' : 'KRW',
        sourceAmount: amount,
      };
      return {
        quote: () => fx.quoteForTradingAccount(user.id, accountId, command),
        execute: (
          quoteId: string | null,
          idempotencyKey: string = randomUUID(),
        ) =>
          fx.executeForTradingAccount(user.id, accountId, {
            ...command,
            quoteId: quoteId ?? '',
            idempotencyKey,
          }),
      };
    };
    const executedSource = async () => {
      const row = await db.exchangeTransaction.findFirstOrThrow({
        where: { tradingAccountId: accountId },
        orderBy: { executedAt: 'desc' },
        include: { fxRateSnapshot: true },
      });
      return {
        source: row.fxRateSnapshot?.sourceName,
        rate: row.fxRateSnapshot?.rate.toFixed(8),
      };
    };
    const buy = exchange('KRW', '133230.5');

    await check('open: exchange at the Tiingo mid price, once', async () => {
      const quote = await buy.quote();
      const key = randomUUID();
      // Repeated and concurrent sends of one command move money once.
      const results = await Promise.allSettled(
        Array.from({ length: 6 }, () => buy.execute(quote.data.quoteId, key)),
      );
      assert.ok(results.some(({ status }) => status === 'fulfilled'));
      await buy.execute(quote.data.quoteId, key);
      const after = await wallets();
      // 133,230.5 ÷ 1332.305 = 100 USD, less the unchanged 0.1% fee.
      assert.equal(after['securities:USD'], '99.90000000');
      assert.equal(
        await db.exchangeTransaction.count({
          where: { tradingAccountId: accountId },
        }),
        1,
      );
      assert.deepEqual(await executedSource(), {
        source: TIINGO,
        rate: '1332.30500000',
      });
    });

    await check(
      'open: a quote older than 60 s refuses the execution, whatever its receive time',
      async () => {
        await travel('2026-12-22T15:10:00Z');
        await rate(TIINGO, seconds(-57), '1332.305', seconds(-1));
        const quote = await buy.quote();
        await travel('2026-12-22T15:10:05Z');
        const before = await wallets();
        await rejects(buy.execute(quote.data.quoteId), 'PROVIDER_RATE_STALE');
        assert.deepEqual(await wallets(), before);
        await rate(TIINGO, seconds(-1), '1332.4');
        const requoted = await buy.quote();
        await buy.execute(requoted.data.quoteId);
      },
    );

    await check(
      'open: a source change between quote and execute needs a new quote or stays within the tolerance',
      async () => {
        await travel('2026-12-22T15:20:00Z');
        await rate(TIINGO, seconds(-1), '1332');
        const quote = await buy.quote();
        await rate(TIINGO, seconds(0), '1345', seconds(0));
        await new Promise((resolve) => setTimeout(resolve, 20));
        const before = await wallets();
        await rejects(
          buy.execute(quote.data.quoteId),
          'RATE_CHANGED_REQUOTE_REQUIRED',
        );
        assert.deepEqual(await wallets(), before);
        await rate(TIINGO, seconds(0), '1332');
      },
    );

    // --- Outage --------------------------------------------------------
    await check(
      'outage: the notice serves exchanges only within 20 bps, both ways at a loss',
      async () => {
        await travel('2026-12-22T15:40:00Z');
        const near = await rate(
          EXIM,
          new Date('2026-12-21T15:00:00Z'),
          '1334.6',
          new Date('2026-12-22T02:05:00Z'),
        );
        const before = await wallets();
        // The worst case for the policy: bought before, sold on the switch.
        const sell = exchange('USD', '10');
        const quote = await sell.quote();
        await sell.execute(quote.data.quoteId);
        assert.equal((await executedSource()).source, EXIM);
        const gained =
          Number((await wallets())['securities:KRW']) -
          Number(before['securities:KRW']);
        const cost = (10 / 0.999) * 1332;
        assert.ok(gained < cost, `no profit from the switch: ${gained}`);

        await db.fxRateSnapshot.update({
          where: { id: near.id },
          data: { rate: '1340' },
        });
        await rejects(sell.quote(), 'FX_RATE_UNAVAILABLE');
        // The same notice is still usable where no currency is exchanged.
        const live = await valuation.calculateTradingAccountValuation(
          accountId,
          new Date(),
          'live_portfolio_valuation',
        );
        assert.ok(Number(live.usdCashKrw) > 0);
      },
    );

    // --- Christmas weekend ----------------------------------------------
    const asset = await db.asset.create({
      data: {
        symbol: `FX${randomUUID().slice(0, 8)}`,
        name: 'USD/KRW integration',
        market: 'BINANCE',
        assetType: 'crypto',
        currencyCode: 'USD',
        priceCurrency: 'USD',
        settlementCurrency: 'USD',
      },
    });
    const close = await rate(
      TIINGO,
      new Date('2026-12-24T21:00:00.076Z'),
      '1332.305',
      new Date('2026-12-24T21:00:12Z'),
    );
    await check(
      'closed: exchange and crypto order on the closing rate, 40 h after it',
      async () => {
        await travel('2026-12-26T13:00:00Z');
        const quote = await buy.quote();
        await buy.execute(quote.data.quoteId);
        assert.equal((await executedSource()).source, TIINGO);

        await db.cashWallet.updateMany({
          where: {
            tradingAccountId: accountId,
            walletScope: 'crypto_spot',
            currencyCode: 'USD',
          },
          data: { balanceAmount: '1000' },
        });
        await db.assetPriceSnapshot.create({
          data: {
            assetId: asset.id,
            price: '100',
            currencyCode: 'USD',
            sourceType: 'provider_api',
            sourceName: 'binance_public_rest_24hr_ticker',
            effectiveAt: seconds(-1),
            capturedAt: seconds(-1),
          },
        });
        const command = {
          assetId: asset.id,
          side: 'buy',
          orderType: 'market',
          amount: '100',
        };
        const orderQuote = await orders.quoteOrderForTradingAccount(
          user.id,
          accountId,
          command,
        );
        const order = await orders.createOrderForTradingAccount(
          user.id,
          accountId,
          {
            ...command,
            quoteId: orderQuote.data.quoteId!,
            idempotencyKey: randomUUID(),
          },
        );
        assert.equal(order.data.order.status, 'executed');
        assert.equal(order.data.order.fxRateSnapshotId, close.id);

        const current = await fx.currentRate({
          baseCurrency: 'USD',
          quoteCurrency: 'KRW',
        });
        assert.deepEqual(current.data.market, {
          state: 'closed',
          usingClosingRate: true,
          reopensAt: '2026-12-28T01:00:00.000Z',
        });
        assert.equal(current.data.validUntil, '2026-12-28T01:15:00.000Z');
      },
    );

    await check(
      'reopened without a quote: the closing rate ends after 15 minutes',
      async () => {
        await travel('2026-12-28T01:14:57Z');
        const quote = await buy.quote();
        await travel('2026-12-28T01:15:02Z');
        const before = await wallets();
        await rejects(
          buy.execute(quote.data.quoteId),
          'PROVIDER_RATE_UNAVAILABLE',
        );
        assert.deepEqual(await wallets(), before);
      },
    );

    // --- Ingestion on the real table -------------------------------------
    await check(
      'ingestion: recovery needs three quotes, then repeats store nothing',
      async () => {
        await travel('2026-12-28T02:00:00Z');
        let quotedAt = new Date();
        const service = new TiingoFxService(
          db,
          {
            getJson: () =>
              Promise.resolve({
                receivedAt: new Date(),
                json: [
                  {
                    ticker: 'usdkrw',
                    quoteTimestamp: quotedAt.toISOString(),
                    bidPrice: 1333,
                    askPrice: 1334,
                    midPrice: 1333.5,
                  },
                ],
              }),
          } as never,
          {
            getConfig: () => ({
              token: 'test',
              restBaseUrl: 'https://api.tiingo.com',
              httpTimeoutMs: 1000,
            }),
          } as never,
        );
        const count = () =>
          db.fxRateSnapshot.count({ where: { sourceName: TIINGO } });
        const initial = await count();
        const outcomes: string[] = [];
        for (const second of [0, 10, 20, 50, 80]) {
          await travel(
            new RealDate(
              RealDate.parse('2026-12-28T02:00:00Z') + second * 1000,
            ).toISOString(),
          );
          if (second <= 20) quotedAt = new Date();
          outcomes.push(await service.poll());
        }
        assert.deepEqual(outcomes, [
          'confirming',
          'confirming',
          'stored',
          'unchanged',
          'unchanged',
        ]);
        assert.equal(await count(), initial + 1);
        // 60 s after its source time the repeated quote is stale.
        const quote = await buy.quote();
        await travel('2026-12-28T02:01:25Z');
        await rejects(buy.execute(quote.data.quoteId), 'PROVIDER_RATE_STALE');
      },
    );

    // --- Past instants (settlement, pinned evidence) -----------------------
    await check(
      'past instants: held rows only, old history unchanged, SQL = settlement policy',
      async () => {
        await db.fxRateSnapshot.updateMany({
          where: { sourceName: EXIM },
          data: { rate: '1334.6' },
        });
        // USD cash only: the settlement needs exactly one rate.
        const cashAccountId = await openAccount();
        await db.cashWallet.updateMany({
          where: { tradingAccountId: cashAccountId, currencyCode: 'USD' },
          data: { balanceAmount: '10' },
        });
        // Before Tiingo: the original priority (EXIM above ExchangeRate-API).
        await rate(EXIM, new Date('2026-11-02T15:00:00Z'), '1390');
        await rate('exchange_rate_api', new Date('2026-11-05T00:00:00Z'), '1');
        // Quoted before the instant, received after it.
        await rate(
          TIINGO,
          new Date('2026-12-24T12:00:00Z'),
          '9999',
          new Date('2026-12-24T12:00:30Z'),
        );
        await rate(TIINGO, new Date('2026-12-24T11:59:30Z'), '1331');
        const expected: Record<string, string | undefined> = {
          '2026-11-01T00:00:00.000Z': undefined,
          '2026-11-06T00:00:00.000Z': '1390',
          '2026-12-22T15:00:00.000Z': '1332.305',
          '2026-12-22T15:40:00.000Z': '1334.6',
          '2026-12-24T12:00:10.000Z': '1331',
          '2026-12-24T21:00:05.000Z': '9999',
          '2026-12-26T00:00:00.000Z': '1332.305',
          '2026-12-28T00:30:00.000Z': '1332.305',
        };
        const found = await findUsdKrwRatesAtOrBefore(
          db,
          Object.keys(expected),
        );
        for (const [at, value] of Object.entries(expected)) {
          assert.equal(
            found.get(at)?.rate.toFixed(),
            value && new Prisma.Decimal(value).toFixed(),
            at,
          );
          if (!value) continue;
          const settled = await valuation.calculateTradingAccountValuation(
            cashAccountId,
            new Date(at),
            'season_settlement',
          );
          assert.equal(
            settled.fxRateSourceDecision?.selectedSnapshotId,
            found.get(at)?.snapshotId,
          );
        }
        // Rolling back the switch re-prices nothing that is already past.
        process.env.TIINGO_FX_ENABLED = 'false';
        const rolledBack = await findUsdKrwRatesAtOrBefore(
          db,
          Object.keys(expected),
        );
        process.env.TIINGO_FX_ENABLED = 'true';
        assert.deepEqual(
          [...rolledBack].map(([at, row]) => [at, row.snapshotId]),
          [...found].map(([at, row]) => [at, row.snapshotId]),
        );
      },
    );
    console.log(`usd krw rate db integration ok (${passed.length} checks)`);
  } finally {
    globalThis.Date = RealDate;
    await db.$disconnect();
    await admin.end();
    await server.query(`DROP DATABASE ${DATABASE} WITH (FORCE)`);
    await server.end();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
