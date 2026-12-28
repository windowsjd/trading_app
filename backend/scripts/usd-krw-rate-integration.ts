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
 * ingestion, 3-minute outage failover, decoupled 15-minute closing/reopen
 * windows, official weekly hours (no unconfirmed recurring holidays),
 * cross-workflow consistency, historical mode rollback, and single/batch
 * past-instant parity.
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
const ERA = 'exchange_rate_api';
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
  const { recordUsdKrwProviderMode, syncUsdKrwProviderMode } =
    await import('../src/providers/usd-krw-mode-history.service.js');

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
    await recordUsdKrwProviderMode(db, true, new Date('2026-12-22T00:00:00Z'));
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
      'open: a quote older than 60 s (<= 3 min) refuses execution without switching source',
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
      'open: a source change between quote and execute needs a new quote or stays within tolerance',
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

    // --- 3-minute Outage & Cross-Workflow Consistency ------------------
    await check(
      'outage (> 3 min): switches to notice within 20 bps for FX, blocks > 20 bps without jumping to ERA, never serves outaged Tiingo to quotes',
      async () => {
        // 3 minutes 10 seconds after 15:20:00Z -> outage confirmed!
        await travel('2026-12-22T15:23:10Z');
        // Without any backup, even at 3m10s (< 5m quote limit), fx_quote MUST reject (never fallback to outaged Tiingo).
        const sell = exchange('USD', '10');
        await rejects(sell.quote(), 'FX_RATE_UNAVAILABLE');

        const near = await rate(
          EXIM,
          new Date('2026-12-21T15:00:00Z'),
          '1334.6',
          new Date('2026-12-22T02:05:00Z'),
        );
        const before = await wallets();
        // Worst case for arbitrage: bought before switch, sold after switch.
        const quote = await sell.quote();
        await sell.execute(quote.data.quoteId);
        assert.equal((await executedSource()).source, EXIM);
        const gained =
          Number((await wallets())['securities:KRW']) -
          Number(before['securities:KRW']);
        const cost = (10 / 0.999) * 1332;
        assert.ok(gained < cost, `no profit from the switch: ${gained}`);

        // Move EXIM to +60 bps (valid <= 200 bps for valuation, fails 20 bps for FX)
        // AND insert a fresh ERA within 10 bps: valuation uses EXIM, FX blocks instead of jumping to ERA!
        await db.fxRateSnapshot.update({
          where: { id: near.id },
          data: { rate: '1340' },
        });
        const eraRow = await rate(ERA, seconds(-5), '1332.5', seconds(-5));
        await rejects(sell.quote(), 'FX_RATE_UNAVAILABLE');
        const live = await valuation.calculateTradingAccountValuation(
          accountId,
          new Date(),
          'live_portfolio_valuation',
        );
        assert.equal(live.fxRateSourceDecision?.selectedSnapshotId, near.id);
        await db.fxRateSnapshot.delete({ where: { id: eraRow.id } });
      },
    );

    // --- Unconfirmed holiday (Dec 24 21:00Z / Dec 25 15:00Z) -----------
    await check(
      'unconfirmed holiday: Dec 25 before Friday 17:00 EST is open and triggers outage after 3 min',
      async () => {
        await travel('2026-12-25T15:00:00Z');
        await rate(
          TIINGO,
          new Date('2026-12-24T21:00:00Z'),
          '1332.305',
          new Date('2026-12-24T21:00:05Z'),
        );
        // Without Dec 24 notice, fails closed (NOT treated as a guessed Christmas closure).
        await rejects(
          fx.currentRate({ baseCurrency: 'USD', quoteCurrency: 'KRW' }),
          'FX_RATE_UNAVAILABLE',
        );
        // With Dec 24 notice (valid on Christmas Day), falls back to EXIM while market stays open.
        const eximDec24 = await rate(
          EXIM,
          new Date('2026-12-23T15:00:00Z'),
          '1334.6',
          new Date('2026-12-24T02:05:00Z'),
        );
        const current = await fx.currentRate({
          baseCurrency: 'USD',
          quoteCurrency: 'KRW',
        });
        assert.equal(current.data.sourceName, EXIM);
        assert.equal(current.data.fallbackUsed, true);
        assert.equal(current.data.market?.state, 'open');
        assert.equal(current.data.market?.usingClosingRate, false);
        // Move Dec 24 EXIM beyond the 20 bps FX-exchange guard so reopen expiry
        // below verifies safe refusal when no exchange-eligible backup exists.
        await db.fxRateSnapshot.update({
          where: { id: eximDec24.id },
          data: { rate: '1340' },
        });
      },
    );

    // --- Official Friday-Sunday weekend (Fri Dec 25 22:00Z -> Mon Dec 28 01:00Z) ---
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
    // Pre-close outage at Fri 16:50 EST (21:50Z): enters outage at 16:55 EST (21:55Z)
    // and MUST NOT auto-reactivate when official closure starts at 17:00 EST (22:00Z)!
    await rate(
      TIINGO,
      new Date('2026-12-25T21:50:00Z'),
      '1332.305',
      new Date('2026-12-25T21:50:05Z'),
    );
    await check(
      'pre-close outage: 16:50 quote in outage at 16:55 does NOT reactivate on 17:00 close',
      async () => {
        await travel('2026-12-25T21:55:00Z');
        await rejects(buy.quote(), 'FX_RATE_UNAVAILABLE');
        // After 17:00 EST (22:00Z) close: still NOT reactivated! Falls over to EXIM (valuation) and blocks FX (> 20 bps).
        await travel('2026-12-25T22:01:00Z');
        await rejects(buy.quote(), 'FX_RATE_UNAVAILABLE');
        const current = await fx.currentRate({
          baseCurrency: 'USD',
          quoteCurrency: 'KRW',
        });
        assert.equal(current.data.sourceName, EXIM);
        assert.equal(current.data.fallbackUsed, true);
        assert.equal(current.data.market?.state, 'closed');
        assert.equal(current.data.market?.usingClosingRate, false);
      },
    );

    // Delayed delivery after close: genuine pre-close tick generated at 16:58:30 EST (21:58:30Z)
    // received 2 minutes after close at 22:02:00Z (non-retroactive before 22:02Z, valid from 22:02Z onward).
    const close = await rate(
      TIINGO,
      new Date('2026-12-25T21:58:30Z'),
      '1332.305',
      new Date('2026-12-25T22:02:00Z'),
    );
    // Anomalous post-close quote stamped during the weekend must NEVER override the closing rate.
    const postCloseInvalid = await rate(
      TIINGO,
      new Date('2026-12-26T05:00:00Z'),
      '1999.000',
      new Date('2026-12-26T05:00:01Z'),
    );
    await check(
      'closed: exchange and crypto order use pre-close rate (ignoring post-close data) across weekend',
      async () => {
        await travel('2026-12-26T13:00:00Z');
        const quote = await buy.quote();
        await buy.execute(quote.data.quoteId);
        assert.deepEqual(await executedSource(), {
          source: TIINGO,
          rate: '1332.30500000',
        });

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
      'reopened without a quote: full 15-minute reopen grace holds past 3 min, then fails safe',
      async () => {
        // 5 minutes after reopen (> 3m outage threshold): closing rate STILL active!
        await travel('2026-12-28T01:05:00Z');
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
        const midGraceQuote = await buy.quote();
        await buy.execute(midGraceQuote.data.quoteId);
        assert.deepEqual(await executedSource(), {
          source: TIINGO,
          rate: '1332.30500000',
        });

        // Clean up invalid post-close row before testing reopen expiry.
        await db.fxRateSnapshot.delete({ where: { id: postCloseInvalid.id } });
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
      'ingestion: recovery needs three fresh quotes, then repeats store nothing',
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

    // --- Past instants: Live = Past AsOf = Settlement = Batch SQL + Mode History ---
    await check(
      'past instants: held rows only, deviation parity, live = asOf = settlement = SQL, mode rollback preserved',
      async () => {
        await db.fxRateSnapshot.updateMany({
          where: { sourceName: EXIM },
          data: { rate: '1334.6' },
        });
        const cashAccountId = await openAccount();
        await db.cashWallet.updateMany({
          where: { tradingAccountId: cashAccountId, currencyCode: 'USD' },
          data: { balanceAmount: '10' },
        });
        // Pre-Tiingo era: legacy priority (EXIM above ExchangeRate-API).
        await rate(EXIM, new Date('2026-11-02T15:00:00Z'), '1390');
        await rate(ERA, new Date('2026-11-05T00:00:00Z'), '1');
        // Quoted before the instant, received after it.
        await rate(
          TIINGO,
          new Date('2026-12-24T12:00:00Z'),
          '9999',
          new Date('2026-12-24T12:00:30Z'),
        );
        await rate(TIINGO, new Date('2026-12-24T11:59:30Z'), '1331');

        // Tiingo outage + EXIM deviating (> 200 bps) + fresh ERA -> ALL paths pick ERA!
        await rate(TIINGO, new Date('2026-12-29T14:50:00Z'), '1330');
        await rate(
          EXIM,
          new Date('2026-12-28T15:00:00Z'),
          '1450', // +902 bps deviation!
          new Date('2026-12-29T02:05:00Z'),
        );
        await rate(ERA, new Date('2026-12-29T14:59:00Z'), '1332');

        // Explicit rollback recorded on 2026-12-30 00:00Z -> legacy priority ignores Tiingo & deviation!
        await recordUsdKrwProviderMode(
          db,
          false,
          new Date('2026-12-30T00:00:00Z'),
        );
        await rate(
          EXIM,
          new Date('2026-12-29T15:00:00Z'),
          '1480',
          new Date('2026-12-30T02:05:00Z'),
        );

        const expected: Record<string, string | undefined> = {
          '2026-11-01T00:00:00.000Z': undefined,
          '2026-11-06T00:00:00.000Z': '1390',
          '2026-12-22T15:00:00.000Z': '1332.305',
          '2026-12-22T15:23:10.000Z': '1334.6',
          '2026-12-24T12:00:10.000Z': '1331',
          // Before 22:02Z delayed capture of 21:58:30Z close: 21:50Z is pre-close outage -> EXIM!
          '2026-12-25T22:01:00.000Z': '1334.6',
          // After 22:02Z delayed capture: valid 21:58:30Z closing rate applies!
          '2026-12-26T00:00:00.000Z': '1332.305',
          '2026-12-28T00:30:00.000Z': '1332.305',
          '2026-12-29T15:00:00.000Z': '1332', // outage + deviating EXIM -> ERA
          '2026-12-29T19:00:00.000Z': undefined, // long outage (>7200s) + deviating EXIM + stale ERA -> fail closed!
          '2026-12-30T15:00:00.000Z': '1480', // rolled back -> legacy EXIM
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
          const asOf = await valuation.selectUsdKrwAsOf(new Date(at));
          assert.equal(
            asOf?.snapshot.id ?? null,
            found.get(at)?.snapshotId ?? null,
            `selectUsdKrwAsOf parity at ${at}`,
          );
          if (!value) {
            await assert.rejects(
              valuation.calculateTradingAccountValuation(
                cashAccountId,
                new Date(at),
                'season_settlement',
              ),
            );
            continue;
          }
          const settled = await valuation.calculateTradingAccountValuation(
            cashAccountId,
            new Date(at),
            'season_settlement',
          );
          assert.equal(
            settled.fxRateSourceDecision?.selectedSnapshotId,
            found.get(at)?.snapshotId,
            `season_settlement parity at ${at}`,
          );
        }

        // Live valuation at 2026-12-29T15:00:00Z (Tiingo enabled) matches settlement & SQL identically!
        await travel('2026-12-29T15:00:00Z');
        const liveOutage = await valuation.calculateTradingAccountValuation(
          cashAccountId,
          new Date('2026-12-29T15:00:00Z'),
          'live_portfolio_valuation',
        );
        assert.equal(
          liveOutage.fxRateSourceDecision?.selectedSnapshotId,
          found.get('2026-12-29T15:00:00.000Z')?.snapshotId,
        );

        // Toggling the current env switch re-prices NOTHING that is already past.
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

        // Delayed mode-history recovery gap [effectiveAt, recordedAt) fails closed in ALL paths
        // (even when an approved admin_manual row exists!).
        await db.fxRateSnapshot.create({
          data: {
            baseCurrency: 'USD',
            quoteCurrency: 'KRW',
            rate: '1350',
            sourceType: 'admin_manual',
            sourceName: null,
            effectiveAt: new Date('2026-12-30T12:00:00Z'),
            capturedAt: new Date('2026-12-30T12:00:00Z'),
            approvedByUserId: user.id,
          },
        });
        await rate(TIINGO, new Date('2026-12-31T00:04:00Z'), '1335');
        await syncUsdKrwProviderMode(db, true, {
          effectiveAt: new Date('2026-12-31T00:00:00Z'),
          recordedAt: new Date('2026-12-31T00:05:00Z'),
        });
        const tGap = '2026-12-31T00:02:00.000Z';
        const tConfirmed = '2026-12-31T00:05:00.000Z';
        const gapBatch = await findUsdKrwRatesAtOrBefore(db, [tGap, tConfirmed]);
        assert.equal(gapBatch.has(tGap), false, 'batch fails closed inside delayed mode gap');
        assert.equal(gapBatch.get(tConfirmed)?.rate.toFixed(), '1335');
        assert.equal(
          (await valuation.selectUsdKrwAsOf(new Date(tGap))) === null,
          true,
          'selectUsdKrwAsOf fails closed inside delayed mode gap',
        );
        await assert.rejects(
          valuation.calculateTradingAccountValuation(
            cashAccountId,
            new Date(tGap),
            'season_settlement',
          ),
        );
        const settledAfterGap = await valuation.calculateTradingAccountValuation(
          cashAccountId,
          new Date(tConfirmed),
          'season_settlement',
        );
        assert.equal(
          settledAfterGap.fxRateSourceDecision?.selectedSnapshotId,
          gapBatch.get(tConfirmed)?.snapshotId,
        );
      },
    );

    await check(
      'mode history: concurrent startup writes once, rolling-deploy stale retry yields, and empty history with Tiingo rows records initial false',
      async () => {
        const concurrentAt = new Date('2027-01-02T00:00:00Z');
        const beforeCount = await db.fxProviderModeHistory.count();
        const concurrent = await Promise.all(
          Array.from({ length: 4 }, () =>
            syncUsdKrwProviderMode(db, false, {
              effectiveAt: concurrentAt,
              recordedAt: concurrentAt,
              instanceStartedAt: concurrentAt,
            }),
          ),
        );
        assert.equal(
          await db.fxProviderModeHistory.count(),
          beforeCount + 1,
          'advisory lock inserts exactly one row across concurrent instances',
        );
        assert.equal(
          concurrent.filter((r) => r.action === 'inserted').length,
          1,
        );
        assert.equal(
          concurrent.filter((r) => r.action === 'unchanged').length,
          3,
        );

        // Stale instance started earlier (01-01) retrying true must yield (superseded) to 01-02 false.
        const superseded = await syncUsdKrwProviderMode(db, true, {
          effectiveAt: new Date('2027-01-01T23:59:00Z'),
          recordedAt: new Date('2027-01-02T00:01:00Z'),
          instanceStartedAt: new Date('2027-01-01T23:59:00Z'),
        });
        assert.equal(superseded.action, 'superseded');
        assert.equal(await db.fxProviderModeHistory.count(), beforeCount + 1);

        // Empty history table + existing Tiingo rows in fx_rate_snapshots + disabled server -> records initial false baseline!
        await db.fxProviderModeHistory.deleteMany({});
        const baselineAt = new Date('2027-01-03T00:00:00Z');
        const baseline = await syncUsdKrwProviderMode(db, false, {
          effectiveAt: baselineAt,
          recordedAt: baselineAt,
        });
        assert.equal(baseline.action, 'inserted');
        assert.equal(baseline.recordedEnabled, false);
        const historyRows = await db.fxProviderModeHistory.findMany({});
        assert.equal(historyRows.length, 1);
        assert.equal(historyRows[0].tiingoEnabled, false);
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
