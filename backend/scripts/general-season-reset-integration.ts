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
import { FuturesLiquidationService } from '../src/futures/futures-liquidation.service';
import { FuturesConditionalEntryService } from '../src/futures/futures-conditional-entry.service';
import { FuturesTpSlService } from '../src/futures/futures-tp-sl.service';
import { FuturesLeverageService } from '../src/futures/futures-leverage.service';
import { TradingAccountWalletTransferService } from '../src/wallets/trading-account-wallet-transfer.service';
import { TradingAccountWalletFxTransferService } from '../src/wallets/trading-account-wallet-fx-transfer.service';
import {
  GeneralSeasonEntryService,
  type SeasonEntryChoice,
} from '../src/general-seasons/general-season-entry.service';
import { FxService } from '../src/fx/fx.service';
import { BoundaryPriceService } from '../src/general-seasons/boundary-price.service';
import { GeneralSeasonResetService } from '../src/general-seasons/general-season-reset.service';
import { GeneralSeasonResetWriter } from '../src/general-seasons/general-season-reset.writer';
import { SeasonBoundaryService } from '../src/general-seasons/season-boundary.service';
import { SeasonRankingService } from '../src/general-seasons/season-ranking.service';
import { auditGeneralAccounts } from './lib/audit-general-accounts';

/**
 * General season entry, trade gate, closings and resets on accounts that hold
 * EVERYTHING — KR/US stocks, crypto, isolated and cross Futures, every pending
 * order type — on actual PostgreSQL, through the product's own order, Futures,
 * FX and transfer services (docs/general-season-contract.md §3, §6, §7).
 * Needs its own empty database.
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
  'LOC_SELL_ORDERS_ENABLED',
  'SCHEDULER_LIMIT_ORDER_MATCHING_ENABLED',
])
  process.env[flag] = 'true';
process.env.FUTURES_TRADING_MODE = 'ENABLED';
process.env.FUTURES_RISK_ENGINE_ENABLED = 'true';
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
const leverage = new FuturesLeverageService(db, access, app.futures);
const fx = new FxService(
  db,
  undefined,
  undefined,
  access,
  performance,
  valuation,
);
const transfers = new TradingAccountWalletTransferService(
  db,
  access,
  performance,
);
const fxTransfers = new TradingAccountWalletFxTransferService(
  db,
  access,
  fx,
  transfers,
);
const writer = new GeneralSeasonResetWriter(performance, valuation, cancel);
const ranking = new SeasonRankingService(db, valuation);
const boundaries = new SeasonBoundaryService(
  db,
  new BoundaryPriceService(db, valuation),
);
const entries = new GeneralSeasonEntryService(
  db,
  access,
  valuation,
  boundaries,
  writer,
);
const enter = (
  who: { userId: string; accountId: string },
  seasonId: string,
  choice: SeasonEntryChoice,
) => entries.enter(who.userId, who.accountId, { seasonId, choice });
const resets = new GeneralSeasonResetService(db, access, writer, ranking);

let checks = 0;
function pass(label: string) {
  checks += 1;
  console.log(`PASS GeneralSeasonReset ${label}`);
}
async function refuses(
  work: Promise<unknown>,
  expected: string,
  label?: string,
) {
  let observed = 'RESOLVED';
  try {
    await work;
  } catch (error) {
    observed = code(error);
  }
  assert.equal(observed, expected, label);
}
/** `details.reason` of an entry or reset refusal. */
async function reasonOf(work: Promise<unknown>): Promise<unknown> {
  try {
    await work;
  } catch (error) {
    const body = (
      error as {
        getResponse?: () => { error?: { details?: { reason?: unknown } } };
      }
    ).getResponse?.();
    return body?.error?.details?.reason ?? code(error);
  }
  return 'RESOLVED';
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
    stopLoss: { triggerPrice: '78', quantity: '1' },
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

const hasEntry = async (seasonId: string, accountId: string) =>
  (await db.generalSeasonEntry.count({
    where: { generalSeasonId: seasonId, tradingAccountId: accountId },
  })) === 1;

/** Commands of `s` sent and quoted before a season: replays and stale quotes. */
async function commandsBeforeSeason(s: Full) {
  await prices(s, FLAT);
  const buy: OrderRequestBody = {
    assetId: s.crypto,
    side: 'buy',
    orderType: 'market',
    amount: '20',
  };
  const quoteOf = async (body: OrderRequestBody) =>
    (await orders.quoteOrderForTradingAccount(s.userId, s.accountId, body)).data
      .quoteId!;
  const committed = {
    ...buy,
    quoteId: await quoteOf(buy),
    idempotencyKey: randomUUID(),
  };
  const order = await orders.createOrderForTradingAccount(
    s.userId,
    s.accountId,
    committed,
  );
  const wallets = await db.cashWallet.findMany({
    where: { tradingAccountId: s.accountId },
  });
  const wallet = (walletScope: string, currencyCode: string) =>
    wallets.find(
      (row) =>
        row.walletScope === walletScope && row.currencyCode === currencyCode,
    )!.id;
  const transfer = {
    sourceWalletId: wallet('securities', 'USD'),
    destinationWalletId: wallet('crypto_spot', 'USD'),
    amount: '1',
  };
  const moved = { ...transfer, idempotencyKey: randomUUID() };
  await transfers.transfer(s.userId, s.accountId, moved);
  const limit: OrderRequestBody = {
    ...buy,
    orderType: 'limit',
    limitPrice: '90',
  };
  const exchange = {
    fromCurrency: 'KRW',
    toCurrency: 'USD',
    sourceAmount: '14000',
  };
  const fxRoute = {
    sourceWalletId: wallet('securities', 'KRW'),
    destinationWalletId: wallet('crypto_spot', 'USD'),
    amount: '14000',
  };
  return {
    orderId: order.data.order.orderId,
    committed,
    moved,
    transfer,
    buy,
    limit,
    exchange,
    fxRoute,
    quotes: {
      market: await quoteOf(buy),
      limit: await quoteOf(limit),
      fx: (await fx.quoteForTradingAccount(s.userId, s.accountId, exchange))
        .data.quoteId,
      fxTransfer: (await fxTransfers.quote(s.userId, s.accountId, fxRoute)).data
        .quoteId,
    },
  };
}

/** D. Every NEW financial command waits for the entry — by whichever service,
 * with an old quote, from any client — and changes nothing. */
async function tradeGate(
  s: Full,
  sent: Awaited<ReturnType<typeof commandsBeforeSeason>>,
) {
  await prices(s, FLAT);
  const { userId, accountId } = s;
  const key = () => ({ idempotencyKey: randomUUID() });
  const quote = (body: OrderRequestBody) =>
    orders.quoteOrderForTradingAccount(userId, accountId, body);
  const create = (body: OrderRequestBody, quoteId: string) =>
    orders.createOrderForTradingAccount(userId, accountId, {
      ...body,
      quoteId,
      ...key(),
    });
  const where = { where: { tradingAccountId: accountId } };
  const one = {
    buy: await db.conditionalBuyOrder.findFirstOrThrow(where),
    sell: await db.conditionalSellOrder.findFirstOrThrow(where),
    plan: await db.entryTpSlPlan.findFirstOrThrow(where),
    limit: await db.futuresLimitOrder.findFirstOrThrow(where),
    entry: await db.futuresConditionalEntry.findFirstOrThrow(where),
    tpSl: await db.futuresTpSlSetting.findFirstOrThrow(where),
  };
  const change = () => ({ ...key(), expectedRevision: 0 });
  const instrumentId = s.instruments[0].instrument.id;
  const position = {
    instrumentId,
    direction: 'long',
    quantity: '1',
    leverage: 5,
    ...key(),
  };
  const sell = { assetId: s.crypto, side: 'sell', quantity: '1' };
  const before = await dump(accountId);
  const commands: Array<[string, () => Promise<unknown>]> = [
    ['market BUY quote', () => quote(sent.buy)],
    ['market SELL quote', () => quote({ ...sell, orderType: 'market' })],
    ['limit BUY quote', () => quote(sent.limit)],
    [
      'limit SELL quote',
      () => quote({ ...sell, orderType: 'limit', limitPrice: '120' }),
    ],
    [
      'stock BUY quote',
      () =>
        quote({
          assetId: stocks.domestic_stock,
          side: 'buy',
          orderType: 'market',
          quantity: '1',
        }),
    ],
    [
      'LOC SELL quote',
      () =>
        quote({
          assetId: stocks.domestic_stock,
          side: 'sell',
          orderType: 'limit',
          limitPrice: '70000',
          quantity: '1',
          limitOnClose: true,
        }),
    ],
    ['market order, old quote', () => create(sent.buy, sent.quotes.market)],
    ['limit order, old quote', () => create(sent.limit, sent.quotes.limit)],
    [
      'limit order change',
      () =>
        orders.modifyOrderForTradingAccount(userId, accountId, s.limitBuy, {
          ...change(),
          limitPrice: '91',
          amount: '90',
        }),
    ],
    [
      'conditional BUY',
      () =>
        conditionalBuy.create(userId, accountId, {
          assetId: s.crypto,
          triggerCondition: 'at_or_below',
          triggerPrice: '94',
          executionType: 'market',
          amount: '10',
          ...key(),
        }),
    ],
    [
      'conditional BUY change',
      () =>
        conditionalBuy.modify(userId, accountId, one.buy.id, {
          ...change(),
          triggerCondition: 'at_or_below',
          executionType: 'market',
          triggerPrice: '93',
          amount: '50',
        }),
    ],
    [
      'stop-loss',
      () =>
        conditionalSell.create(userId, accountId, {
          assetId: s.crypto,
          kind: 'protection',
          stopLoss: {
            triggerPrice: '84',
            executionType: 'market',
            quantity: '1',
          },
          ...key(),
        }),
    ],
    [
      'stop-loss change',
      () =>
        conditionalSell.modify(userId, accountId, one.sell.id, {
          ...change(),
          executionType: 'market',
          triggerPrice: '83',
          quantity: '1',
        }),
    ],
    [
      'entry plan',
      () =>
        plans.create(userId, accountId, {
          entryType: 'spot_limit_order',
          entryId: s.limitBuy,
          takeProfit: { triggerPrice: '130', ratio: 50 },
          ...key(),
        }),
    ],
    [
      'entry plan change',
      () =>
        plans.modify(userId, accountId, one.plan.id, {
          ...change(),
          triggerPrice: '79',
          ratio: 50,
        }),
    ],
    [
      'Futures open',
      () =>
        app.futures.execute(userId, accountId, {
          ...position,
          operation: 'open',
          direction: 'short',
          ...key(),
        }),
    ],
    [
      'Futures add',
      () =>
        app.futures.execute(userId, accountId, {
          ...position,
          operation: 'increase',
          positionId: s.long.id,
          ...key(),
        }),
    ],
    [
      'Futures limit entry',
      () =>
        futuresLimits.create(userId, accountId, {
          instrumentId: s.instruments[1].instrument.id,
          direction: 'long',
          marginMode: 'isolated',
          quantity: '1',
          leverage: 5,
          limitPrice: '80',
          ...key(),
        }),
    ],
    [
      'Futures limit entry change',
      () =>
        futuresLimits.modify(userId, accountId, one.limit.id, {
          ...change(),
          limitPrice: '81',
          quantity: '1',
        }),
    ],
    [
      'Futures conditional entry',
      () =>
        futuresEntries.create(userId, accountId, {
          instrumentId: s.instruments[1].instrument.id,
          direction: 'long',
          marginMode: 'isolated',
          leverage: 4,
          quantity: '1',
          triggerCondition: 'at_or_above',
          triggerPrice: '150',
          executionType: 'market',
          ...key(),
        }),
    ],
    [
      'Futures conditional entry change',
      () =>
        futuresEntries.modify(userId, accountId, one.entry.id, {
          ...change(),
          triggerCondition: 'at_or_above',
          executionType: 'market',
          triggerPrice: '141',
          quantity: '1',
        }),
    ],
    [
      'Futures TP/SL',
      () =>
        futuresTpSl.create(userId, accountId, {
          positionId: s.long.id,
          takeProfit: { triggerPrice: '150', quantity: '1' },
          ...key(),
        }),
    ],
    [
      'Futures TP/SL change',
      () =>
        futuresTpSl.modify(userId, accountId, one.tpSl.id, {
          ...change(),
          triggerPrice: '77',
          quantity: '1',
        }),
    ],
    [
      'leverage change',
      () =>
        leverage.change(userId, accountId, s.long.id, {
          leverage: 10,
          fromLeverage: 5,
          ...key(),
        }),
    ],
    [
      'FX quote',
      () => fx.quoteForTradingAccount(userId, accountId, sent.exchange),
    ],
    [
      'FX, old quote',
      () =>
        fx.executeForTradingAccount(userId, accountId, {
          ...sent.exchange,
          quoteId: sent.quotes.fx,
          ...key(),
        }),
    ],
    [
      'transfer',
      () =>
        transfers.transfer(userId, accountId, { ...sent.transfer, ...key() }),
    ],
    [
      'FX transfer quote',
      () => fxTransfers.quote(userId, accountId, sent.fxRoute),
    ],
    [
      'FX transfer, old quote',
      () =>
        fxTransfers.execute(userId, accountId, {
          quoteId: sent.quotes.fxTransfer,
          ...key(),
        }),
    ],
  ];
  for (const [label, run] of commands)
    await refuses(run(), 'GENERAL_SEASON_ENTRY_REQUIRED', label);
  assert.deepEqual(await dump(accountId), before, 'refusals write nothing');
  // A command that already succeeded still answers its own retry.
  const replay = await orders.createOrderForTradingAccount(
    userId,
    accountId,
    sent.committed,
  );
  assert.equal(replay.data.order.orderId, sent.orderId);
  await transfers.transfer(userId, accountId, sent.moved);
  assert.deepEqual(await dump(accountId), before, 'replays write nothing');
  pass(
    `${commands.length} new commands wait for the entry; finished ones still replay`,
  );
}

/** D. What was registered before the season goes on without its owner. */
async function automationContinues(s: Full, seasonId: string) {
  const { userId, accountId } = s;
  const where = { where: { tradingAccountId: accountId } };
  // A cancellation releases its reservation.
  const stockLimit = await db.order.findFirstOrThrow({
    where: {
      tradingAccountId: accountId,
      assetId: stocks.domestic_stock,
      status: 'submitted',
    },
  });
  const krw = () =>
    db.cashWallet.findFirstOrThrow({
      where: { tradingAccountId: accountId, currencyCode: 'KRW' },
    });
  assert.equal((await krw()).reservedAmount.gt(0), true);
  await orders.cancelOrderForTradingAccount(userId, accountId, stockLimit.id);
  assert.equal((await krw()).reservedAmount.isZero(), true);

  // A conditional BUY, a limit BUY and a stop-loss, as the price falls.
  await prices(s, { ...FLAT, crypto: '94' });
  const watch = await db.conditionalBuyOrder.findFirstOrThrow(where);
  assert.equal((await conditionalBuy.evaluate(watch.id)).state, 'ordered');
  await tick();
  await prices(s, { ...FLAT, crypto: '84' });
  await matcher.matchDueLimitOrders({ now: await now() });
  assert.equal(
    (await db.order.findUniqueOrThrow({ where: { id: s.limitBuy } })).status,
    'executed',
  );
  const stop = await db.conditionalSellOrder.findFirstOrThrow({
    where: { tradingAccountId: accountId, triggerPrice: '85' },
  });
  assert.equal((await conditionalSell.evaluate(stop.id)).state, 'ordered');

  // Futures: the member's own reduce and close, a limit entry, a stop-loss.
  await prices(s, FLAT);
  const lower = (operation: 'reduce' | 'close', id: string, terms: object) =>
    app.futures.execute(userId, accountId, {
      operation,
      positionId: id,
      idempotencyKey: randomUUID(),
      ...terms,
    });
  const short = await db.futuresPosition.findFirstOrThrow({
    where: { tradingAccountId: accountId, direction: 'short' },
  });
  await lower('reduce', short.id, {
    instrumentId: short.instrumentId,
    direction: 'short',
    marginMode: 'cross',
    quantity: '1',
    leverage: 4,
  });
  await lower('close', short.id, {
    instrumentId: short.instrumentId,
    direction: 'short',
    marginMode: 'cross',
    quantity: '2',
    leverage: 4,
  });
  await futuresLastPrice(s, '79', 0, 0);
  const pending = await db.futuresLimitOrder.findFirstOrThrow(where);
  await futuresLimits.evaluate(pending.id);
  assert.equal(
    (
      await db.futuresLimitOrder.findUniqueOrThrow({
        where: { id: pending.id },
      })
    ).status,
    'executed',
  );
  await futuresLastPrice(s, '77.9', 0, 0);
  const setting = await db.futuresTpSlSetting.findFirstOrThrow(where);
  assert.equal((await futuresTpSl.evaluate(setting.id)).state, 'ordered');
  // And the liquidation of what is left, when its Mark falls through.
  await prices(s, { ...FLAT, mark: '40' });
  const left = await db.futuresPosition.findFirstOrThrow({
    where: { tradingAccountId: accountId, status: 'open' },
  });
  assert.equal(
    (await new FuturesLiquidationService(db).liquidate(accountId, left.id))
      .state,
    'liquidated',
  );
  assert.equal(await hasEntry(seasonId, accountId), false);
  assert.equal(
    await db.generalAccountReset.count(where),
    0,
    'nobody is reset for staying away',
  );
  pass(
    'earlier orders, stops, cancellations, Futures exits and liquidation go on before the entry',
  );
}

/** B. 이어가기: nothing about the account changes; its total at the
 * confirmation, not at the season's start, is the baseline. */
async function carryOver() {
  const s = await fullAccount();
  const idle = await fullAccount();
  const sent = await commandsBeforeSeason(s);
  await tick();
  const at = await now();
  const S1 = await season(at, new Date(at.getTime() + HOUR));
  // A choice left from the retired pre-season period never does anything.
  await db.generalSeasonChoice.create({
    data: {
      generalSeasonId: S1.id,
      tradingAccountId: s.accountId,
      userId: s.userId,
      choice: 'reset',
      chosenAt: at,
    },
  });
  await tradeGate(s, sent);
  await automationContinues(idle, S1.id);

  // The market moved while the member was away.
  await prices(s, { crypto: '130', mark: '112', kr: '81000', us: '44' });
  const atStart = await liveTotal(s.accountId, at);
  await prices(s, { crypto: '90.5', mark: '95', kr: '60500', us: '61' });
  const personal = (await portfolio.getPortfolio(s.userId, s.accountId)).data
    .summary!;
  const before = await dump(s.accountId);
  const sentAt = await now();
  const first = await enter(s, S1.id, 'carry_over');
  const expected = await liveTotal(s.accountId, await now());
  const entry = await entryOf(S1.id, s.accountId);
  assert.equal(entry.baselineKrw!.toFixed(8), expected.toFixed(8));
  assert.equal(entry.baselineKrw!.eq(atStart), false);
  assert.deepEqual(
    [
      entry.baselineReason,
      entry.returnRate!.toFixed(8),
      entry.maxDrawdown.toFixed(8),
      entry.totalFillCount,
      entry.baselineAt >= sentAt,
      first.data.duplicate,
      first.data.baselineKrw,
    ],
    [
      'carry_over',
      '0.00000000',
      '0.00000000',
      0,
      true,
      false,
      expected.toFixed(8),
    ],
  );
  assert.deepEqual(
    await dump(s.accountId),
    before,
    'carry-over writes nothing to the account',
  );
  const after = (await portfolio.getPortfolio(s.userId, s.accountId)).data
    .summary!;
  assert.deepEqual(
    [after.cumulativeExternalFundingKrw, after.returnRate],
    [personal.cumulativeExternalFundingKrw, personal.returnRate],
    'the personal principal and return go on',
  );
  pass('carry-over keeps every row; the baseline is the total when confirmed');

  // Once is once: a retry finds its own result, the other choice is refused.
  const again = await enter(s, S1.id, 'carry_over');
  assert.deepEqual(
    [again.data.duplicate, again.data.enteredAt, again.data.baselineKrw],
    [true, first.data.enteredAt, first.data.baselineKrw],
  );
  await refuses(enter(s, S1.id, 'reset'), 'GENERAL_SEASON_ALREADY_ENTERED');
  assert.deepEqual(await dump(s.accountId), before);
  await refuses(
    entries.enter(randomUUID(), s.accountId, {
      seasonId: S1.id,
      choice: 'carry_over',
    }),
    'TRADING_ACCOUNT_NOT_FOUND',
  );
  assert.equal(
    await reasonOf(enter(idle, 'nowhere', 'carry_over')),
    'SEASON_NOT_ACTIVE',
  );
  // Trading is open again.
  await trade(s, {
    assetId: stocks.domestic_stock,
    side: 'sell',
    orderType: 'market',
    quantity: '1',
  });
  await app.futures.execute(s.userId, s.accountId, {
    instrumentId: s.instruments[0].instrument.id,
    operation: 'reduce',
    positionId: s.long.id,
    direction: 'long',
    quantity: '1',
    leverage: 5,
    idempotencyKey: randomUUID(),
  });
  assert.equal(
    (await entryOf(S1.id, s.accountId)).baselineKrw!.toFixed(8),
    expected.toFixed(8),
  );
  pass('a confirmed entry is final, replayable and reopens trading');
  return { s, idle, S1 };
}

/** C. The free reset of an account that holds everything. */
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

/** C/E. 초기화 at entry: the old season's result first, then a new start. */
async function entryReset({
  s,
  idle,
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
  // Right after the end the closing total is not secured: no reset of any
  // kind may clear what it is rebuilt from.
  const before = await dump(s.accountId);
  const free = () => ({ seasonId: S2.id, idempotencyKey: randomUUID() });
  assert.equal(
    await reasonOf(resets.reset(s.userId, s.accountId, free())),
    'ENTRY_REQUIRED',
  );
  assert.equal(
    await reasonOf(enter(s, S2.id, 'reset')),
    'PREVIOUS_SEASON_PENDING',
  );
  assert.deepEqual(await dump(s.accountId), before);
  assert.equal(await hasEntry(S2.id, s.accountId), false);
  // Who never took part has nothing to secure, and may reset at once.
  const idleBefore = await dump(idle.accountId);
  await enter(idle, S2.id, 'reset');
  assert.equal(
    (await dump(idle.accountId)).ledger.length,
    4 + idleBefore.ledger.length,
  );
  assert.equal(await hasEntry(S1.id, idle.accountId), false);

  // Prices move after the end: the closing total does not care.
  const ended = { ...S1, endAt: at };
  await prices(s, { ...FLAT, kr: '40000' });
  const outcomes = await Promise.all([
    boundaries.closeAccount(ended, s.accountId),
    boundaries.closeAccount(ended, s.accountId),
  ]);
  assert.deepEqual(
    outcomes.map((outcome) => outcome.done),
    [true, true],
  );
  const closed = await entryOf(S1.id, s.accountId);
  assert.equal(closed.closingTotalKrw!.toFixed(8), expected.toFixed(8));
  assert.equal(closed.closingAt!.getTime(), at.getTime());
  pass('a reset at entry waits until the ended season’s closing is secured');

  // A pre-confirmation order and transfer wait behind the reset, with a
  // second reset, the other choice and an old quote.
  await db.$executeRaw`
    UPDATE "cash_wallets" SET "updated_at" = now()
    WHERE "trading_account_id" = ${s.accountId}
  `;
  const pending = await dump(s.accountId);
  const hold = await holdRowLock(
    (tx) =>
      tx.$queryRaw`SELECT id FROM trading_accounts WHERE id = ${s.accountId} FOR UPDATE`,
  );
  const winner = settle(enter(s, S2.id, 'reset'));
  await untilLockWaiting();
  const others = [
    settle(enter(s, S2.id, 'reset')),
    settle(enter(s, S2.id, 'carry_over')),
  ];
  const wallets = await db.cashWallet.findMany({
    where: { tradingAccountId: s.accountId, currencyCode: 'USD' },
  });
  const usd = (scope: string) =>
    wallets.find((wallet) => wallet.walletScope === scope)!.id;
  const late = [
    settle(
      conditionalBuy.create(s.userId, s.accountId, {
        assetId: s.crypto,
        triggerCondition: 'at_or_below',
        triggerPrice: '94',
        executionType: 'market',
        amount: '10',
        idempotencyKey: randomUUID(),
      }),
    ),
    settle(
      transfers.transfer(s.userId, s.accountId, {
        sourceWalletId: usd('securities'),
        destinationWalletId: usd('crypto_spot'),
        amount: '1',
        idempotencyKey: randomUUID(),
      }),
    ),
  ];
  await new Promise((resolve) => setTimeout(resolve, 300));
  await hold.release();
  const results = await Promise.all([winner, ...others]);
  assert.deepEqual(
    results.map((result) =>
      result.ok ? result.value.data.duplicate : result.code,
    ),
    [false, true, 'GENERAL_SEASON_ALREADY_ENTERED'],
  );
  assert.deepEqual(
    (await Promise.all(late)).map((result) => result.ok || result.code),
    ['GENERAL_SEASON_ENTRY_REQUIRED', 'GENERAL_SEASON_ENTRY_REQUIRED'],
    'a command sent before the confirmation never uses the new assets',
  );
  const next = await entryOf(S2.id, s.accountId);
  assert.deepEqual(
    [
      next.baselineReason,
      next.baselineKrw!.toFixed(0),
      next.returnRate!.toFixed(0),
    ],
    ['transition_reset', '10000000', '0'],
  );
  const cleared = await dump(s.accountId);
  assert.equal(cleared.orders.length, pending.orders.length);
  assert.equal(
    cleared.conditionalBuys.every((row) => row.status !== 'watching'),
    true,
  );
  const read = (await portfolio.getPortfolio(s.userId, s.accountId)).data
    .summary!;
  assert.deepEqual(
    [read.totalAssetKrw, read.cumulativeExternalFundingKrw, read.returnRate],
    ['10000000.00000000', '10000000.00000000', '0.00000000'],
  );
  pass('one confirmation wins; requests sent before it never touch new assets');

  // It did not spend the season's own free reset, and trading is open.
  await prices(s, FLAT);
  await trade(s, {
    assetId: stocks.domestic_stock,
    side: 'buy',
    orderType: 'market',
    quantity: '1',
  });
  const spent = await resets.reset(s.userId, s.accountId, free());
  assert.deepEqual(
    [spent.data.duplicate, spent.data.sequence, spent.data.remaining],
    [false, 3, 0],
  );
  assert.deepEqual(
    (
      await db.generalAccountReset.findMany({
        where: { tradingAccountId: s.accountId },
        orderBy: { sequence: 'asc' },
      })
    ).map((row) => [row.source, row.sequence, row.generalSeasonId]),
    [
      ['season_free', 1, S1.id],
      ['season_transition', 2, S2.id],
      ['season_free', 3, S2.id],
    ],
  );
  // A lost answer is still found after a later reset moved the baseline.
  assert.equal((await enter(s, S2.id, 'reset')).data.duplicate, true);
  await refuses(
    enter(s, S2.id, 'carry_over'),
    'GENERAL_SEASON_ALREADY_ENTERED',
  );
  assert.equal(
    (await entryOf(S1.id, s.accountId)).closingTotalKrw!.toFixed(8),
    expected.toFixed(8),
    'a later reset never changes the finished season',
  );
  pass('the entry reset is separate from the free reset and keeps old results');
  return S2;
}

/**
 * An account opened during the running season, holding and waiting on one of
 * everything, whose owner has not entered. Nobody can trade before the entry,
 * so the season's start steps behind these trades and back.
 */
async function fullAccountDuring(seasonId: string) {
  const where = { id: seasonId };
  const { startAt, endAt } = await db.generalSeason.findUniqueOrThrow({
    where,
  });
  await db.generalSeason.update({
    where,
    data: { startAt: new Date(endAt.getTime() - 1) },
  });
  const s = await fullAccount();
  await db.generalSeason.update({ where, data: { startAt } });
  const { openedAt } = await db.tradingAccount.findUniqueOrThrow({
    where: { id: s.accountId },
  });
  assert.equal(openedAt >= startAt, true);
  assert.equal(await hasEntry(seasonId, s.accountId), false);
  return s;
}

/** D. An earlier limit order fills in the very moment of the reset. */
async function fillAgainstReset(seasonId: string) {
  const outcomes = new Set<string>();
  for (const first of ['fill', 'reset'] as const) {
    const s = await fullAccountDuring(seasonId);
    await tick();
    await prices(s, { ...FLAT, crypto: '84' });
    const before = await dump(s.accountId);
    const hold = await holdRowLock(
      (tx) =>
        tx.$queryRaw`SELECT id FROM trading_accounts WHERE id = ${s.accountId} FOR UPDATE`,
    );
    const steps = {
      fill: async () => matcher.matchDueLimitOrders({ now: await now() }),
      reset: () => enter(s, seasonId, 'reset'),
    };
    const one = steps[first]();
    await untilLockWaiting();
    const two = steps[first === 'fill' ? 'reset' : 'fill']();
    await new Promise((resolve) => setTimeout(resolve, 200));
    await hold.release();
    await Promise.all([one, two]);
    const order = await db.order.findUniqueOrThrow({
      where: { id: s.limitBuy },
    });
    outcomes.add(order.status);
    if (order.status === 'canceled') await assertReset(s, before);
    const after = await dump(s.accountId);
    assert.equal(
      after.positions.every((row) => D(row.quantity as string).isZero()),
      true,
      'what the order bought was cleared too',
    );
    assert.equal(
      after.wallets.every(
        (row) =>
          D(row.reservedAmount as string).isZero() &&
          D(row.balanceAmount as string).eq(
            row.currencyCode === 'KRW' ? 10_000_000 : 0,
          ),
      ),
      true,
    );
  }
  assert.deepEqual([...outcomes].sort(), ['canceled', 'executed']);
  pass('a fill racing the entry reset is settled before it or canceled by it');
}

/** B/C. Nothing can be valued: 이어가기 waits, 초기화 still works, and no
 * total is made up; a failed reset leaves everything as it was. */
async function withoutPrices(seasonId: string) {
  const s = await fullAccountDuring(seasonId);
  // While its waiting limit order fills, a reset waits for that fill — or
  // cancels the order first. Never both, never half.
  await fillAgainstReset(seasonId);
  await db.futuresMarkSnapshot.deleteMany({
    where: { instrumentId: { in: s.instruments.map((i) => i.instrument.id) } },
  });
  tradingSessions.reset();
  const before = await dump(s.accountId);
  assert.equal(
    await reasonOf(enter(s, seasonId, 'carry_over')),
    'VALUATION_UNAVAILABLE',
  );
  assert.equal(await hasEntry(seasonId, s.accountId), false);
  assert.deepEqual(await dump(s.accountId), before);
  pass('an account that cannot be valued gets no baseline and loses nothing');

  await db.$executeRawUnsafe(`
    CREATE FUNCTION it_entry_fault() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'injected'; END $$`);
  await db.$executeRawUnsafe(`
    CREATE TRIGGER it_entry_fault BEFORE INSERT ON general_season_entries
    FOR EACH ROW EXECUTE FUNCTION it_entry_fault()`);
  await assert.rejects(enter(s, seasonId, 'reset'));
  await db.$executeRawUnsafe(
    `DROP TRIGGER it_entry_fault ON general_season_entries`,
  );
  await db.$executeRawUnsafe(`DROP FUNCTION it_entry_fault()`);
  assert.deepEqual(await dump(s.accountId), before);
  assert.equal(await hasEntry(seasonId, s.accountId), false);
  pass('a reset that fails on its last write restores every row');

  await enter(s, seasonId, 'reset');
  await assertReset(s, before);
  const row = await db.generalAccountReset.findFirstOrThrow({
    where: { tradingAccountId: s.accountId },
  });
  assert.deepEqual(
    [row.source, row.closingTotalAssetKrw, row.closingInvestmentPnlKrw],
    ['season_transition', null, null],
  );
  // Its orders and watches stay dead, however far the price goes.
  await prices(s, { crypto: '10', mark: '10', kr: '10000', us: '5' });
  await matcher.matchDueLimitOrders({ now: await now() });
  await assertReset(s, before);
  pass('missing prices never block a reset and never become a total');
}

/** E. A price nobody has at the end keeps the closing open: the member may
 * carry over, but not clear what the closing is rebuilt from. */
async function missingPriceWaits(S2: { id: string }) {
  const s = await fullAccountDuring(S2.id);
  await prices(s, FLAT);
  await enter(s, S2.id, 'carry_over');
  await tick();
  const at = await now();
  await db.futuresMarkSnapshot.deleteMany({
    where: { instrumentId: s.instruments[1].instrument.id },
  });
  await endSeason(S2.id, at);
  const S3 = await season(at, new Date(at.getTime() + HOUR));
  const ended = await db.generalSeason.findUniqueOrThrow({
    where: { id: S2.id },
  });
  const waiting = await boundaries.closeAccount(ended, s.accountId);
  assert.equal(waiting.done, false);
  assert.deepEqual(waiting.missing, [
    { kind: 'futures_mark', refId: s.instruments[1].instrument.id },
  ]);
  assert.equal((await entryOf(S2.id, s.accountId)).closingTotalKrw, null);
  // A Mark that arrives with a later time never becomes the price at the end.
  await tick();
  await prices(s, { ...FLAT, mark: '250' });
  assert.equal((await boundaries.closeAccount(ended, s.accountId)).done, false);
  const before = await dump(s.accountId);
  assert.equal(
    await reasonOf(enter(s, S3.id, 'reset')),
    'PREVIOUS_SEASON_PENDING',
  );
  assert.deepEqual(await dump(s.accountId), before);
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
  // Carried over meanwhile, the account trades on; the closing is still T's.
  await enter(s, S3.id, 'carry_over');
  await prices(s, FLAT);
  await trade(s, {
    assetId: stocks.domestic_stock,
    side: 'sell',
    orderType: 'market',
    quantity: '10',
  });
  assert.equal((await boundaries.closeAccount(ended, s.accountId)).done, true);
  const closing = (await entryOf(S2.id, s.accountId)).closingTotalKrw!;
  const baseline = (await entryOf(S2.id, s.accountId)).baselineKrw!;
  // One contract of a 3-contract short, 1 USD against it at 1,400 KRW.
  assert.equal(closing.sub(baseline).abs().lt(10_000), true);
  await resets.reset(s.userId, s.accountId, {
    seasonId: S3.id,
    idempotencyKey: randomUUID(),
  });
  assert.equal(
    (await entryOf(S2.id, s.accountId)).closingTotalKrw!.eq(closing),
    true,
  );
  pass('a missing closing price waits for evidence and blocks only a reset');
}

async function main() {
  await stock('us_stock');
  await stock('domestic_stock');
  const carried = await carryOver();
  await freeReset(carried);
  const S2 = await entryReset(carried);
  await withoutPrices(S2.id);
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
