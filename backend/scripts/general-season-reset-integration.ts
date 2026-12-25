import { tradingSessions } from '../test/support/trading-session-fixture';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  app,
  code,
  db,
  fixture,
  fxEvidence,
  holdRowLock,
  now,
  price as futuresLastPrice,
  spotPrice,
  untilLockWaiting,
  type Scenario,
} from './futures-integration';
import { Prisma } from '../src/generated/prisma/client';
import { TradingAccountAccessService } from '../src/trading-accounts/trading-account-access.service';
import {
  OrdersService,
  type OrderRequestBody,
} from '../src/orders/orders.service';
import { OrderReservationService } from '../src/orders/order-reservation.service';
import { LimitOrderCreateService } from '../src/orders/limit-order-create.service';
import { LimitOrderCancelService } from '../src/orders/limit-order-cancel.service';
import { LimitOrderCandidateRepository } from '../src/orders/limit-order-candidate.repository';
import { LimitOrderCandleEvidenceService } from '../src/orders/limit-order-candle-evidence.service';
import { LimitOrderExecutionService } from '../src/orders/limit-order-execution.service';
import { LimitOrderMatchingService } from '../src/orders/limit-order-matching.service';
import { PortfolioValuationService } from '../src/portfolio/portfolio-valuation.service';
import { GeneralAccountPerformanceService } from '../src/portfolio/general-account-performance.service';
import { GeneralExternalFundingService } from '../src/portfolio/general-external-funding.service';
import { TradingAccountPortfolioService } from '../src/portfolio/trading-account-portfolio.service';
import { ConditionalBuyService } from '../src/conditional/conditional-buy.service';
import { ConditionalSellService } from '../src/conditional/conditional-sell.service';
import { EntryTpSlService } from '../src/conditional/entry-tp-sl.service';
import { FuturesLimitService } from '../src/futures/futures-limit.service';
import { FuturesConditionalEntryService } from '../src/futures/futures-conditional-entry.service';
import { FuturesTpSlService } from '../src/futures/futures-tp-sl.service';
import { FxService } from '../src/fx/fx.service';
import { BoundaryPriceService } from '../src/general-seasons/boundary-price.service';
import { GeneralSeasonResetService } from '../src/general-seasons/general-season-reset.service';
import { GeneralSeasonResetWriter } from '../src/general-seasons/general-season-reset.writer';
import { SeasonBoundaryService } from '../src/general-seasons/season-boundary.service';
import { SeasonRankingService } from '../src/general-seasons/season-ranking.service';
import { auditGeneralAccounts } from './lib/audit-general-accounts';

/**
 * General season boundary and resets on an account that holds EVERYTHING —
 * KR/US stocks, crypto, isolated and cross Futures, every pending order type —
 * on actual PostgreSQL, through the product's own order and Futures services
 * (docs/general-season-contract.md §3, §6, §7). Needs its own empty database:
 * a season takes in every general account it finds.
 */
if (
  process.env.NODE_ENV !== 'test' ||
  process.env.GENERAL_SEASON_DB_INTEGRATION !== '1'
)
  throw new Error('Explicit disposable general-season PG opt-in required');
for (const flag of [
  'CONDITIONAL_BUY_ORDERS_ENABLED',
  'CONDITIONAL_SELL_ORDERS_ENABLED',
  'INDEPENDENT_TP_SL_ORDERS_ENABLED',
  'FUTURES_TP_SL_ORDERS_ENABLED',
  'FUTURES_CONDITIONAL_ENTRY_ENABLED',
  'LIMIT_ORDER_ENABLED',
  'SCHEDULER_LIMIT_ORDER_MATCHING_ENABLED',
])
  process.env[flag] = 'true';
process.env.FUTURES_TRADING_MODE = 'ENABLED';
process.env.CONDITIONAL_ORDERS_ENABLED = 'false';
process.env.LEGACY_OCO_REGISTRATION_ENABLED = 'false';
process.env.GENERAL_FX_FEE_RATE = '0.001000';

const D = (value: string | number | Prisma.Decimal) =>
  new Prisma.Decimal(value);
const access = new TradingAccountAccessService(db);
const valuation = new PortfolioValuationService(db);
const performance = new GeneralAccountPerformanceService(
  db,
  valuation,
  new GeneralExternalFundingService(db),
);
const portfolio = new TradingAccountPortfolioService(
  db,
  access,
  performance,
  valuation,
);
const reservation = new OrderReservationService();
const cancel = new LimitOrderCancelService(db, reservation);
const orders = new OrdersService(
  db,
  undefined,
  new LimitOrderCreateService(db, reservation),
  cancel,
  access,
  performance,
);
const candles = new LimitOrderCandleEvidenceService(db);
const matcher = new LimitOrderMatchingService(
  db,
  new LimitOrderCandidateRepository(db),
  candles,
  new LimitOrderExecutionService(db, candles, orders, performance),
);
const conditionalBuy = new ConditionalBuyService(db, access, orders);
const conditionalSell = new ConditionalSellService(db, access, orders);
const plans = new EntryTpSlService(db, access);
const futuresLimits = new FuturesLimitService(db, access, app.futures);
const futuresEntries = new FuturesConditionalEntryService(
  db,
  access,
  app.futures,
  futuresLimits,
);
const futuresTpSl = new FuturesTpSlService(db, access, app.futures);
const fx = new FxService(
  db,
  undefined,
  undefined,
  access,
  performance,
  valuation,
);
const writer = new GeneralSeasonResetWriter(performance, valuation, cancel);
const ranking = new SeasonRankingService(db, valuation);
const boundaries = new SeasonBoundaryService(
  db,
  new BoundaryPriceService(db, valuation),
  writer,
);
const resets = new GeneralSeasonResetService(db, access, writer, ranking);

let checks = 0;
function pass(label: string) {
  checks += 1;
  console.log(`PASS GeneralSeasonReset ${label}`);
}
async function refuses(work: Promise<unknown>, expected: string) {
  let observed = 'RESOLVED';
  try {
    await work;
  } catch (error) {
    observed = code(error);
  }
  assert.equal(observed, expected);
}
const settle = <T>(work: Promise<T>) =>
  work.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, code: code(error) }),
  );
const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

/** Every row the account owns, to prove that nothing — or only the past — is
 * left as it was. */
async function dump(accountId: string) {
  const where = { tradingAccountId: accountId };
  const orderBy = { id: 'asc' } as const;
  const rows = {
    wallets: await db.cashWallet.findMany({ where, orderBy }),
    ledger: await db.walletTransaction.findMany({ where, orderBy }),
    positions: await db.position.findMany({ where, orderBy }),
    orders: await db.order.findMany({ where, orderBy }),
    limitOnClose: await db.limitOnCloseOrder.findMany({
      where,
      orderBy: { orderId: 'asc' },
    }),
    futuresPositions: await db.futuresPosition.findMany({ where, orderBy }),
    futuresExecutions: await db.futuresExecution.findMany({ where, orderBy }),
    futuresLimits: await db.futuresLimitOrder.findMany({ where, orderBy }),
    futuresEntries: await db.futuresConditionalEntry.findMany({
      where,
      orderBy,
    }),
    futuresTpSl: await db.futuresTpSlSetting.findMany({ where, orderBy }),
    conditionalBuys: await db.conditionalBuyOrder.findMany({ where, orderBy }),
    conditionalSells: await db.conditionalSellOrder.findMany({
      where,
      orderBy,
    }),
    plans: await db.entryTpSlPlan.findMany({ where, orderBy }),
    equity: await db.equitySnapshot.findMany({ where, orderBy }),
    fx: await db.exchangeTransaction.findMany({ where, orderBy }),
    resets: await db.generalAccountReset.count({ where }),
  };
  return JSON.parse(JSON.stringify(rows)) as Record<
    keyof typeof rows,
    Array<Record<string, unknown>>
  >;
}

const stocks: Record<'us_stock' | 'domestic_stock', string> = {
  us_stock: '',
  domestic_stock: '',
};
async function stock(type: 'us_stock' | 'domestic_stock') {
  const currency = type === 'us_stock' ? 'USD' : 'KRW';
  const asset = await db.asset.create({
    data: {
      symbol: `GS${randomUUID().replaceAll('-', '').slice(0, 12)}`,
      name: 'general season fixture',
      market: type === 'us_stock' ? 'NASDAQ' : 'KRX',
      assetType: type,
      currencyCode: currency,
      priceCurrency: currency,
      settlementCurrency: currency,
      isActive: true,
    },
  });
  stocks[type] = asset.id;
}
async function stockPrice(type: 'us_stock' | 'domestic_stock', value: string) {
  const at = await now();
  tradingSessions.set(at, undefined, ['KRX', 'US']);
  await db.assetPriceSnapshot.create({
    data: {
      assetId: stocks[type],
      price: value,
      currencyCode: type === 'us_stock' ? 'USD' : 'KRW',
      sourceType: 'provider_api',
      sourceName:
        type === 'us_stock'
          ? 'kis_us_delayed_trade'
          : 'koscom_krx_realtime_price',
      effectiveAt: at,
      capturedAt: at,
    },
  });
}
/** Fresh observations of everything held or watched, at chosen prices. */
async function prices(
  s: Scenario,
  at: { crypto: string; mark: string; kr: string; us: string },
) {
  await fxEvidence();
  await spotPrice(s, at.crypto, 0, 0);
  for (const index of [0, 1]) {
    await futuresLastPrice(s, at.mark, index, 0);
    const clock = await now();
    await db.futuresMarkSnapshot.create({
      data: {
        instrumentId: s.instruments[index].instrument.id,
        symbol: s.instruments[index].asset.symbol,
        price: at.mark,
        source: 'binance_usdm_mark_ws',
        effectiveAt: clock,
        capturedAt: clock,
      },
    });
  }
  await stockPrice('domestic_stock', at.kr);
  await stockPrice('us_stock', at.us);
}

async function trade(s: Scenario, body: OrderRequestBody) {
  const quoted = await orders.quoteOrderForTradingAccount(
    s.userId,
    s.accountId,
    body,
  );
  const result = await orders.createOrderForTradingAccount(
    s.userId,
    s.accountId,
    {
      ...body,
      ...(body.side === 'sell' || !('amount' in body)
        ? { quantity: quoted.data.quantity }
        : {}),
      quoteId: quoted.data.quoteId,
      idempotencyKey: randomUUID(),
    },
  );
  return result.data.order.orderId;
}

const FLAT = { crypto: '100', mark: '100', kr: '70000', us: '50' };

/** A general account holding and waiting on one of everything. */
async function fullAccount() {
  const s = await fixture('general', '10000');
  await prices(s, FLAT);
  const usd = await db.cashWallet.findFirstOrThrow({
    where: {
      tradingAccountId: s.accountId,
      walletScope: 'securities',
      currencyCode: 'USD',
    },
  });
  const quote = {
    fromCurrency: 'KRW',
    toCurrency: 'USD',
    sourceAmount: '2800000',
  };
  const quoted = await fx.quoteForTradingAccount(s.userId, s.accountId, quote);
  await fx.executeForTradingAccount(s.userId, s.accountId, {
    ...quote,
    quoteId: quoted.data.quoteId,
    idempotencyKey: randomUUID(),
  });
  const crypto = s.instruments[0].asset.id;
  await trade(s, {
    assetId: stocks.domestic_stock,
    side: 'buy',
    orderType: 'market',
    quantity: '10',
  });
  await trade(s, {
    assetId: stocks.us_stock,
    side: 'buy',
    orderType: 'market',
    quantity: '5',
  });
  await trade(s, {
    assetId: crypto,
    side: 'buy',
    orderType: 'market',
    amount: '500',
  });
  // Pending: a limit BUY with its entry plan, a limit SELL, a stock limit.
  const limitBuy = await trade(s, {
    assetId: crypto,
    side: 'buy',
    orderType: 'limit',
    amount: '100',
    limitPrice: '90',
  });
  await plans.create(s.userId, s.accountId, {
    entryType: 'spot_limit_order',
    entryId: limitBuy,
    stopLoss: { triggerPrice: '80', ratio: 50 },
    idempotencyKey: randomUUID(),
  });
  await trade(s, {
    assetId: crypto,
    side: 'sell',
    orderType: 'limit',
    quantity: '1',
    limitPrice: '120',
  });
  await trade(s, {
    assetId: stocks.domestic_stock,
    side: 'buy',
    orderType: 'limit',
    quantity: '3',
    limitPrice: '60000',
  });
  await conditionalBuy.create(s.userId, s.accountId, {
    assetId: crypto,
    triggerCondition: 'at_or_below',
    triggerPrice: '95',
    executionType: 'market',
    amount: '50',
    idempotencyKey: randomUUID(),
  });
  await conditionalSell.create(s.userId, s.accountId, {
    assetId: crypto,
    kind: 'protection',
    stopLoss: { triggerPrice: '85', executionType: 'market', quantity: '1' },
    idempotencyKey: randomUUID(),
  });
  // Futures: an isolated long with a stop, a cross short, a pending limit
  // entry and a conditional entry.
  const open = (index: number, body: Record<string, unknown>) =>
    app.futures.execute(s.userId, s.accountId, {
      instrumentId: s.instruments[index].instrument.id,
      operation: 'open',
      idempotencyKey: randomUUID(),
      ...body,
    });
  await prices(s, FLAT);
  await open(0, { direction: 'long', quantity: '2', leverage: 5 });
  await open(1, {
    direction: 'short',
    quantity: '3',
    leverage: 4,
    marginMode: 'cross',
  });
  const long = await db.futuresPosition.findFirstOrThrow({
    where: { tradingAccountId: s.accountId, direction: 'long' },
  });
  await futuresTpSl.create(s.userId, s.accountId, {
    positionId: long.id,
    stopLoss: { triggerPrice: '70', quantity: '1' },
    idempotencyKey: randomUUID(),
  });
  await futuresLimits.create(s.userId, s.accountId, {
    instrumentId: s.instruments[0].instrument.id,
    direction: 'long',
    marginMode: 'isolated',
    quantity: '1',
    leverage: 5,
    limitPrice: '80',
    idempotencyKey: randomUUID(),
  });
  await futuresEntries.create(s.userId, s.accountId, {
    instrumentId: s.instruments[1].instrument.id,
    direction: 'short',
    marginMode: 'cross',
    leverage: 4,
    quantity: '1',
    triggerCondition: 'at_or_above',
    triggerPrice: '140',
    executionType: 'market',
    idempotencyKey: randomUUID(),
  });
  return { ...s, usdWalletId: usd.id, crypto, limitBuy, long };
}
type Full = Awaited<ReturnType<typeof fullAccount>>;

let seasonNumber = 0;
async function season(startAt: Date, endAt: Date) {
  seasonNumber += 1;
  return db.generalSeason.create({
    data: {
      id: `it_reset_${seasonNumber}`,
      name: `통합 테스트 ${seasonNumber}`,
      status: 'active',
      startAt,
      endAt,
      choiceOpensAt: startAt,
      approvedAt: startAt,
      activatedAt: startAt,
    },
  });
}
/** Ends a season at `at` (tests only; an operator cannot). */
async function endSeason(id: string, at: Date) {
  await db.generalSeason.update({
    where: { id },
    data: { status: 'ended', endAt: at, endedAt: at },
  });
}
const entryOf = (seasonId: string, accountId: string) =>
  db.generalSeasonEntry.findUniqueOrThrow({
    where: {
      generalSeasonId_tradingAccountId: {
        generalSeasonId: seasonId,
        tradingAccountId: accountId,
      },
    },
  });
const liveTotal = async (accountId: string, at: Date) =>
  D(
    (
      await valuation.calculateTradingAccountValuation(
        accountId,
        at,
        'live_portfolio_valuation',
      )
    ).totalAssetKrw,
  );
const HOUR = 3_600_000;

/** The account after any season reset: 10,000,000 KRW and nothing else. */
async function assertReset(s: Full, before: Awaited<ReturnType<typeof dump>>) {
  const after = await dump(s.accountId);
  assert.deepEqual(
    after.wallets
      .map((wallet) => [
        wallet.walletScope,
        wallet.currencyCode,
        D(wallet.balanceAmount as string).toFixed(2),
        D(wallet.reservedAmount as string).toFixed(2),
      ])
      .sort(),
    [
      ['crypto_futures', 'USD', '0.00', '0.00'],
      ['crypto_spot', 'USD', '0.00', '0.00'],
      ['securities', 'KRW', '10000000.00', '0.00'],
      ['securities', 'USD', '0.00', '0.00'],
    ],
  );
  assert.equal(
    after.positions.every(
      (row) =>
        D(row.quantity as string).isZero() &&
        D(row.reservedQuantity as string).isZero() &&
        D(row.realizedPnl as string).isZero(),
    ),
    true,
  );
  assert.deepEqual(
    [...new Set(after.futuresPositions.map((row) => row.status))],
    ['closed'],
  );
  for (const [table, live] of [
    ['orders', ['submitted']],
    ['futuresLimits', ['submitted']],
    ['conditionalBuys', ['watching', 'triggered']],
    ['conditionalSells', ['watching', 'triggered']],
    ['futuresEntries', ['watching', 'triggered']],
    ['futuresTpSl', ['watching', 'triggered']],
    ['plans', ['pending']],
  ] as const) {
    const wasLive = before[table].filter((row) =>
      (live as readonly string[]).includes(row.status as string),
    );
    assert.equal(wasLive.length > 0, true, `${table} had something pending`);
    for (const row of wasLive) {
      const now = after[table].find((next) => next.id === row.id)!;
      assert.equal(now.status, 'canceled', `${table} is canceled`);
      if (table !== 'plans')
        assert.equal(now.cancelReason ?? now.terminalReason, 'account_reset');
    }
  }
  // No fill, liquidation, FX or grant was invented for what was cleared.
  assert.deepEqual(
    after.orders.filter((row) => row.status === 'executed'),
    before.orders.filter((row) => row.status === 'executed'),
  );
  assert.deepEqual(after.futuresExecutions, before.futuresExecutions);
  assert.deepEqual(after.fx, before.fx);
  assert.equal(
    await db.futuresLiquidation.count({
      where: { tradingAccountId: s.accountId },
    }),
    0,
  );
  const added = after.ledger.filter(
    (row) => !before.ledger.some((old) => old.id === row.id),
  );
  assert.deepEqual(
    [...new Set(added.map((row) => row.txType))],
    ['account_reset'],
  );
  assert.equal(added.length, 4, 'one ledger row per moved wallet');
  assert.deepEqual(
    after.ledger.filter((row) => before.ledger.some((o) => o.id === row.id)),
    before.ledger,
    'the past ledger is untouched',
  );
  assert.equal(
    after.ledger.filter((row) => row.txType === 'initial_grant').length,
    1,
  );
  const read = (await portfolio.getPortfolio(s.userId, s.accountId)).data
    .summary!;
  assert.deepEqual(
    [
      read.totalAssetKrw,
      read.cumulativeExternalFundingKrw,
      read.investmentPnlKrw,
      read.returnRate,
    ],
    ['10000000.00000000', '10000000.00000000', '0.00000000', '0.00000000'],
  );
  return after;
}

/** C. Carry-over: nothing about the account changes; T decides the baseline. */
async function carryOver() {
  const s = await fullAccount();
  await prices(s, { crypto: '130', mark: '112', kr: '81000', us: '44' });
  await tick();
  const at = await now();
  const expected = await liveTotal(s.accountId, at);
  const personal = (await portfolio.getPortfolio(s.userId, s.accountId)).data
    .summary!;
  await tick();
  // Everything after T belongs to the season: a sale, an FX, a Futures
  // reduction, a new holding and different prices.
  await prices(s, { crypto: '90.5', mark: '95', kr: '60500', us: '61' });
  await trade(s, {
    assetId: stocks.domestic_stock,
    side: 'sell',
    orderType: 'market',
    quantity: '10',
  });
  await trade(s, {
    assetId: s.instruments[1].asset.id,
    side: 'buy',
    orderType: 'market',
    amount: '100',
  }).catch(async (error: unknown) => {
    // The second fixture asset has no Spot price yet.
    assert.equal(typeof code(error), 'string');
    await spotPrice(s, '10', 1, 0);
    await trade(s, {
      assetId: s.instruments[1].asset.id,
      side: 'buy',
      orderType: 'market',
      amount: '100',
    });
  });
  await prices(s, { crypto: '90.5', mark: '95', kr: '60500', us: '61' });
  await app.futures.execute(s.userId, s.accountId, {
    instrumentId: s.instruments[0].instrument.id,
    operation: 'reduce',
    positionId: s.long.id,
    direction: 'long',
    quantity: '1',
    leverage: 5,
    idempotencyKey: randomUUID(),
  });
  const S1 = await season(at, new Date(at.getTime() + HOUR));
  const before = await dump(s.accountId);
  const boundary = { at, ending: null, starting: S1 };
  assert.deepEqual(await boundaries.pendingAccounts(boundary), [s.accountId]);
  const settled = await boundaries.settleAccount(boundary, s.accountId);
  assert.equal(settled.done, true);
  const entry = await entryOf(S1.id, s.accountId);
  assert.equal(entry.baselineKrw!.toFixed(8), expected.toFixed(8));
  assert.deepEqual(
    [
      entry.baselineReason,
      entry.baselineAt.getTime(),
      entry.returnRate!.toFixed(8),
    ],
    ['season_start', at.getTime(), '0.00000000'],
  );
  assert.deepEqual(
    await dump(s.accountId),
    before,
    'carry-over writes nothing to the account',
  );
  assert.equal(
    (await portfolio.getPortfolio(s.userId, s.accountId)).data.summary!
      .cumulativeExternalFundingKrw,
    personal.cumulativeExternalFundingKrw,
    'the personal principal goes on',
  );
  // Repeats and later prices never move a stored baseline or pinned price.
  await boundaries.settleAccount(boundary, s.accountId);
  assert.equal(
    (await entryOf(S1.id, s.accountId)).updatedAt.getTime(),
    entry.updatedAt.getTime(),
  );
  await assert.rejects(
    db.generalSeasonBoundaryPrice.updateMany({ data: { price: '1' } }),
  );
  pass('carry-over keeps every row; the baseline is the total at T');
  return { s, S1, at, expected };
}

/** E. The free reset of an account that holds everything. */
async function freeReset({ s, S1 }: Awaited<ReturnType<typeof carryOver>>) {
  const idempotencyKey = randomUUID();
  const body = { seasonId: S1.id, idempotencyKey };
  await refuses(
    resets.reset(randomUUID(), s.accountId, body),
    'TRADING_ACCOUNT_NOT_FOUND',
  );
  await refuses(
    resets.reset(s.userId, s.accountId, { ...body, seasonId: 'other' }),
    'GENERAL_SEASON_RESET_UNAVAILABLE',
  );

  // A failure on the last write restores everything, the free reset included.
  const before = await dump(s.accountId);
  await db.$executeRawUnsafe(`
    CREATE FUNCTION it_reset_fault() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'injected'; END $$`);
  await db.$executeRawUnsafe(`
    CREATE TRIGGER it_reset_fault BEFORE UPDATE ON general_season_entries
    FOR EACH ROW EXECUTE FUNCTION it_reset_fault()`);
  await assert.rejects(resets.reset(s.userId, s.accountId, body));
  await db.$executeRawUnsafe(
    `DROP TRIGGER it_reset_fault ON general_season_entries`,
  );
  await db.$executeRawUnsafe(`DROP FUNCTION it_reset_fault()`);
  assert.deepEqual(await dump(s.accountId), before);
  pass(
    'a failure on the last write leaves the account and the count as they were',
  );

  // A quote issued before the reset, and an order waiting on the account
  // lock while the reset commits.
  await prices(s, { crypto: '90.5', mark: '95', kr: '60500', us: '61' });
  const staleBody = {
    assetId: s.crypto,
    side: 'buy',
    orderType: 'market',
    amount: '50',
  };
  const stale = await orders.quoteOrderForTradingAccount(
    s.userId,
    s.accountId,
    staleBody,
  );
  const pending = await dump(s.accountId);
  const hold = await holdRowLock(
    (tx) =>
      tx.$queryRaw`SELECT id FROM trading_accounts WHERE id = ${s.accountId} FOR UPDATE`,
  );
  // Two different commands and one duplicate, all waiting together.
  const racing = [
    settle(resets.reset(s.userId, s.accountId, body)),
    settle(resets.reset(s.userId, s.accountId, body)),
    settle(
      resets.reset(s.userId, s.accountId, {
        seasonId: S1.id,
        idempotencyKey: randomUUID(),
      }),
    ),
  ];
  await untilLockWaiting();
  await hold.release();
  const results = await Promise.all(racing);
  const committed = results.flatMap((result) =>
    result.ok && !result.value.data.duplicate ? [result.value.data] : [],
  );
  assert.equal(committed.length, 1, 'exactly one reset');
  assert.equal(
    results.every(
      (result) =>
        result.ok || result.code === 'GENERAL_SEASON_RESET_ALREADY_USED',
    ),
    true,
    JSON.stringify(results),
  );
  const after = await assertReset(s, pending);
  assert.equal(after.resets, 1);
  const row = await db.generalAccountReset.findFirstOrThrow({
    where: { tradingAccountId: s.accountId },
  });
  const cleared = row.clearedJson as {
    positions: unknown[];
    futuresPositions: unknown[];
    reservedWallets: unknown[];
    canceled: Record<string, string[]>;
  };
  assert.deepEqual(
    [row.source, row.generalSeasonId, row.adRewardClaimId],
    ['season_free', S1.id, null],
  );
  assert.equal(row.closingTotalAssetKrw !== null, true);
  assert.equal(cleared.futuresPositions.length, 2);
  assert.equal(cleared.positions.length >= 2, true);
  assert.equal(cleared.reservedWallets.length >= 2, true);
  assert.equal(cleared.canceled.orders.length, 3);
  pass('one reset clears every holding, position and pending order together');

  const entry = await entryOf(S1.id, s.accountId);
  assert.deepEqual(
    [
      entry.baselineReason,
      entry.baselineKrw!.toFixed(0),
      entry.returnRate!.toFixed(0),
      entry.maxDrawdown.toFixed(0),
      entry.totalFillCount,
      entry.baselineResetId,
      entry.baselineAt.getTime(),
    ],
    ['season_reset', '10000000', '0', '0', 0, row.id, row.resetAt.getTime()],
  );
  await refuses(
    orders.createOrderForTradingAccount(s.userId, s.accountId, {
      ...staleBody,
      quoteId: stale.data.quoteId,
      idempotencyKey: randomUUID(),
    }),
    'QUOTE_NOT_ACTIVE',
  );
  // The canceled limit BUY never fills, however far the price falls.
  await prices(s, { crypto: '10', mark: '10', kr: '10000', us: '5' });
  await matcher.matchDueLimitOrders({ now: await now() });
  assert.equal(
    (await db.order.findUniqueOrThrow({ where: { id: s.limitBuy } })).status,
    'canceled',
  );
  await assertReset(s, pending);
  await refuses(
    resets.reset(s.userId, s.accountId, {
      seasonId: S1.id,
      idempotencyKey: randomUUID(),
    }),
    'GENERAL_SEASON_RESET_ALREADY_USED',
  );
  const winner = results.findIndex(
    (result) => result.ok && !result.value.data.duplicate,
  );
  if (winner < 2) {
    const replay = await resets.reset(s.userId, s.accountId, body);
    assert.deepEqual(
      [replay.data.duplicate, replay.data.resetId],
      [true, row.id],
    );
  }
  pass(
    'second resets, stale quotes and old orders cannot touch the new assets',
  );

  // The account trades on, and its performance starts from the reset.
  await prices(s, FLAT);
  await trade(s, {
    assetId: stocks.domestic_stock,
    side: 'buy',
    orderType: 'market',
    quantity: '10',
  });
  await prices(s, { ...FLAT, kr: '84000' });
  const read = (await portfolio.getPortfolio(s.userId, s.accountId)).data
    .summary!;
  assert.equal(read.cumulativeExternalFundingKrw, '10000000.00000000');
  assert.equal(D(read.returnRate).gt(1), true);
  assert.equal(D(read.returnRate).lt(1.5), true);
}

/** D. Transition reset: the old season's result first, then a new start. */
async function transitionReset({
  s,
  S1,
}: Awaited<ReturnType<typeof carryOver>>) {
  await tick();
  const at = await now();
  const expected = await liveTotal(s.accountId, at);
  await tick();
  await endSeason(S1.id, at);
  const S2 = await season(at, new Date(at.getTime() + HOUR));
  await db.generalSeasonChoice.create({
    data: {
      generalSeasonId: S2.id,
      tradingAccountId: s.accountId,
      userId: s.userId,
      choice: 'reset',
      chosenAt: at,
    },
  });
  // Until its boundary is settled the account cannot be reset by hand.
  await refuses(
    resets.reset(s.userId, s.accountId, {
      seasonId: S2.id,
      idempotencyKey: randomUUID(),
    }),
    'GENERAL_SEASON_RESET_UNAVAILABLE',
  );
  // Prices move and vanish after T: the closing total does not care.
  await prices(s, { ...FLAT, kr: '40000' });
  const boundary = { at, ending: S1, starting: S2 };
  const outcomes = await Promise.all([
    boundaries.settleAccount(boundary, s.accountId),
    boundaries.settleAccount(boundary, s.accountId),
  ]);
  assert.deepEqual(
    outcomes.map((outcome) => outcome.done),
    [true, true],
  );
  const closed = await entryOf(S1.id, s.accountId);
  assert.equal(closed.closingTotalKrw!.toFixed(8), expected.toFixed(8));
  assert.equal(closed.closingAt!.getTime(), at.getTime());
  const next = await entryOf(S2.id, s.accountId);
  assert.deepEqual(
    [next.baselineReason, next.baselineKrw!.toFixed(0)],
    ['transition_reset', '10000000'],
  );
  const rows = await db.generalAccountReset.findMany({
    where: { tradingAccountId: s.accountId },
    orderBy: { sequence: 'asc' },
  });
  assert.deepEqual(
    rows.map((row) => [row.source, row.sequence, row.generalSeasonId]),
    [
      ['season_free', 1, S1.id],
      ['season_transition', 2, S2.id],
    ],
  );
  // The transition reset did not spend the new season's own free reset.
  await prices(s, FLAT);
  await trade(s, {
    assetId: stocks.domestic_stock,
    side: 'buy',
    orderType: 'market',
    quantity: '1',
  });
  const free = await resets.reset(s.userId, s.accountId, {
    seasonId: S2.id,
    idempotencyKey: randomUUID(),
  });
  assert.deepEqual([free.data.duplicate, free.data.sequence], [false, 3]);
  assert.equal(
    (await entryOf(S1.id, s.accountId)).closingTotalKrw!.toFixed(8),
    expected.toFixed(8),
    'a later reset never changes the finished season',
  );
  pass(
    'transition reset settles the old season first and keeps the free reset',
  );
  return S2;
}

/** E/F. Nothing can be valued: the reset still works, with no made-up total. */
async function resetWithoutPrices(seasonId: string) {
  const s = await fullAccount();
  await db.generalSeasonEntry.create({
    data: {
      generalSeasonId: seasonId,
      tradingAccountId: s.accountId,
      userId: s.userId,
      baselineAt: await now(),
      baselineReason: 'season_start',
      excludedAt: await now(),
      excludedReason: 'no price',
    },
  });
  await db.futuresMarkSnapshot.deleteMany({
    where: { instrumentId: { in: s.instruments.map((i) => i.instrument.id) } },
  });
  tradingSessions.reset();
  const before = await dump(s.accountId);
  await resets.reset(s.userId, s.accountId, {
    seasonId,
    idempotencyKey: randomUUID(),
  });
  await assertReset(s, before);
  const row = await db.generalAccountReset.findFirstOrThrow({
    where: { tradingAccountId: s.accountId },
  });
  assert.deepEqual(
    [row.closingTotalAssetKrw, row.closingInvestmentPnlKrw],
    [null, null],
  );
  const entry = await entryOf(seasonId, s.accountId);
  assert.deepEqual(
    [entry.baselineReason, entry.excludedAt],
    ['season_reset', null],
    'a reset re-admits an account that could not be valued',
  );
  pass('missing prices never block a reset and never become a total');
}

/** C. A price nobody has at T keeps the account waiting, never at zero. */
async function missingPriceWaits(starting: { id: string }) {
  void starting;
  const s = await fullAccount();
  await tick();
  const at = await now();
  await db.futuresMarkSnapshot.deleteMany({
    where: { instrumentId: s.instruments[1].instrument.id },
  });
  await db.generalSeason.updateMany({
    where: { status: 'active' },
    data: { status: 'ended', endAt: at, endedAt: at },
  });
  const S3 = await season(at, new Date(at.getTime() + HOUR));
  const boundary = { at, ending: null, starting: S3 };
  const waiting = await boundaries.settleAccount(boundary, s.accountId);
  assert.equal(waiting.done, false);
  assert.deepEqual(waiting.missing, [
    { kind: 'futures_mark', refId: s.instruments[1].instrument.id },
  ]);
  assert.equal(
    await db.generalSeasonEntry.count({
      where: { generalSeasonId: S3.id, tradingAccountId: s.accountId },
    }),
    0,
    'no baseline is invented',
  );
  // A Mark that arrives with a later time never becomes the price at T.
  await tick();
  await prices(s, { ...FLAT, mark: '250' });
  assert.equal(
    (await boundaries.settleAccount(boundary, s.accountId)).done,
    false,
  );
  await db.generalSeasonBoundaryPrice.create({
    data: {
      boundaryAt: at,
      kind: 'futures_mark',
      refId: s.instruments[1].instrument.id,
      price: '101',
      policy: 'operator',
      sourceName: 'integration test',
      effectiveAt: at,
      capturedAt: await now(),
    },
  });
  assert.equal(
    (await boundaries.settleAccount(boundary, s.accountId)).done,
    true,
  );
  assert.equal(
    (await entryOf(S3.id, s.accountId)).baselineKrw!.gt(10_000_000),
    true,
  );
  pass('a missing boundary price waits for evidence instead of guessing');
}

async function main() {
  await stock('us_stock');
  await stock('domestic_stock');
  const carried = await carryOver();
  await freeReset(carried);
  const S2 = await transitionReset(carried);
  await resetWithoutPrices(S2.id);
  await missingPriceWaits(S2);
  const audit = await auditGeneralAccounts(db);
  const resetFindings = audit.findings.filter((finding) =>
    finding.code.includes('RESET'),
  );
  assert.deepEqual(resetFindings, [], 'the read-only audit agrees');
  console.log(`General season reset PostgreSQL PASS (${checks} checks)`);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
