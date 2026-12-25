import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../src/prisma/prisma.service';
import { Prisma } from '../src/generated/prisma/client';
import type { WalletScope } from '../src/generated/prisma/client';
import { GeneralAccountsService } from '../src/trading-accounts/general-accounts.service';
import { TradingAccountAccessService } from '../src/trading-accounts/trading-account-access.service';
import { PortfolioValuationService } from '../src/portfolio/portfolio-valuation.service';
import { GeneralExternalFundingService } from '../src/portfolio/general-external-funding.service';
import { GeneralAccountPerformanceService } from '../src/portfolio/general-account-performance.service';
import { TradingAccountPortfolioService } from '../src/portfolio/trading-account-portfolio.service';
import { OrderReservationService } from '../src/orders/order-reservation.service';
import { LimitOrderCancelService } from '../src/orders/limit-order-cancel.service';
import { RankingService } from '../src/ranking/ranking.service';
import { AdRewardService } from '../src/ad-rewards/ad-reward.service';
import {
  AdRewardVerificationRegistry,
  type AdRewardVerifier,
} from '../src/ad-rewards/ad-reward-verifier';
import { GeneralAccountResetService } from '../src/ad-rewards/general-account-reset.service';
import { OpsJobLockService } from '../src/ops/ops-job-lock.service';
import { OpsJobRunService } from '../src/ops/ops-job-run.service';
import { purgeDeletionScope } from '../src/auth/account-deletion.purge';
import { BoundaryPriceService } from '../src/general-seasons/boundary-price.service';
import { GeneralSeasonCycleService } from '../src/general-seasons/general-season-cycle.service';
import { GeneralSeasonResetService } from '../src/general-seasons/general-season-reset.service';
import { GeneralSeasonResetWriter } from '../src/general-seasons/general-season-reset.writer';
import { GeneralSeasonWorker } from '../src/general-seasons/general-season.worker';
import { GeneralSeasonsService } from '../src/general-seasons/general-seasons.service';
import { SeasonBoundaryService } from '../src/general-seasons/season-boundary.service';
import { SeasonRankingService } from '../src/general-seasons/season-ranking.service';
import { readGeneralSeasonStatus } from '../src/general-seasons/general-season.operations';
import { executeGeneralSeason, parseGeneralSeasonArgs } from './general-season';
import {
  assertDevelopmentTarget,
  cleanupDevelopmentSeasons,
  createDevelopmentSeasons,
} from './dev-general-season';

/**
 * The whole life of general seasons on actual PostgreSQL
 * (docs/general-season-contract.md): nothing before approval, start, live
 * ranking, end, settlement, consecutive and missed seasons, choices, waiting
 * and excluded accounts, crash recovery, ad closure, reads, the operator CLI
 * and the development seasons — next to a running season-mode season that
 * must not change by one byte.
 *
 * Accounts, trades and prices are back-dated instead of waiting: a season's
 * instants are the only thing the product reads the clock against. Needs its
 * own empty database: a season takes in every general account it finds.
 */
const target = new URL(process.env.DATABASE_URL ?? 'http://invalid');
if (
  process.env.NODE_ENV !== 'test' ||
  process.env.GENERAL_SEASON_DB_INTEGRATION !== '1' ||
  !['127.0.0.1', 'localhost'].includes(target.hostname) ||
  !target.pathname.endsWith('_test')
)
  throw new Error('Explicit disposable general-season PG opt-in required');

const D = (value: string | number | Prisma.Decimal) =>
  new Prisma.Decimal(value);
const db = new PrismaService();
const access = new TradingAccountAccessService(db);
const valuation = new PortfolioValuationService(db);
const performance = new GeneralAccountPerformanceService(
  db,
  valuation,
  new GeneralExternalFundingService(db),
);
const opens = new GeneralAccountsService(db, performance);
const portfolio = new TradingAccountPortfolioService(
  db,
  access,
  performance,
  valuation,
);
const writer = new GeneralSeasonResetWriter(
  performance,
  valuation,
  new LimitOrderCancelService(db, new OrderReservationService()),
);
const ranking = new SeasonRankingService(db, valuation);
const boundaries = new SeasonBoundaryService(
  db,
  new BoundaryPriceService(db, valuation),
  writer,
);
const cycle = new GeneralSeasonCycleService(db, boundaries, ranking);
const worker = () =>
  new GeneralSeasonWorker(
    cycle,
    new OpsJobLockService(db),
    new OpsJobRunService(db),
  );
const resets = new GeneralSeasonResetService(db, access, writer, ranking);
const seasons = new GeneralSeasonsService(db, new RankingService(db));

const PROVIDER = 'season-test';
const verifier: AdRewardVerifier = {
  provider: PROVIDER,
  verify: (request) =>
    Promise.resolve({
      ok: true,
      provider: PROVIDER,
      purpose: request.expectedPurpose,
      providerEventId: request.proof,
      occurredAt: new Date(),
      metadata: {},
    }),
};
const registry = new AdRewardVerificationRegistry([verifier]);
const ads = new AdRewardService(db, access, registry, performance);
const adResets = new GeneralAccountResetService(
  db,
  access,
  registry,
  performance,
  valuation,
);

let checks = 0;
function pass(label: string) {
  checks += 1;
  console.log(`PASS GeneralSeason ${label}`);
}
function codeOf(error: unknown): string {
  const body = (
    error as { getResponse?: () => { error?: { code?: string } } }
  ).getResponse?.();
  return body?.error?.code ?? (error as Error).message;
}
async function refuses(work: Promise<unknown>, expected: string | RegExp) {
  let observed = 'RESOLVED';
  try {
    await work;
  } catch (error) {
    observed = codeOf(error);
  }
  if (typeof expected === 'string') assert.equal(observed, expected);
  else assert.match(observed, expected);
}

const MINUTE = 60_000;
const ago = (minutes: number, extraMs = 0) =>
  new Date(base.getTime() - minutes * MINUTE + extraMs);
const base = new Date();

type Member = { userId: string; accountId: string; email: string };
/** A real general account, opened through the product and then back-dated. */
async function member(openedAt = ago(180)): Promise<Member> {
  const user = await db.user.create({
    data: {
      email: `gs-${randomUUID()}@example.com`,
      nickname: randomUUID().slice(0, 16),
      passwordHash: 'test-only',
    },
  });
  const accountId = (await opens.openGeneralAccount(user.id)).data.account.id;
  await db.tradingAccount.update({
    where: { id: accountId },
    data: { openedAt },
  });
  await db.walletTransaction.updateMany({
    where: { tradingAccountId: accountId },
    data: { occurredAt: openedAt, createdAt: openedAt },
  });
  await db.equitySnapshot.updateMany({
    where: { tradingAccountId: accountId },
    data: { capturedAt: openedAt },
  });
  return { userId: user.id, accountId, email: user.email };
}
/** A back-dated trading result: one ledger row and the wallet it moved. */
async function move(
  who: Member,
  amount: number,
  at: Date,
  walletScope: WalletScope = 'securities',
  currencyCode: 'KRW' | 'USD' = 'KRW',
) {
  const wallet = await db.cashWallet.findFirstOrThrow({
    where: { tradingAccountId: who.accountId, walletScope, currencyCode },
  });
  const balance = wallet.balanceAmount.add(amount);
  await db.cashWallet.update({
    where: { id: wallet.id },
    data: { balanceAmount: balance },
  });
  await db.walletTransaction.create({
    data: {
      tradingAccountId: who.accountId,
      walletId: wallet.id,
      currencyCode,
      direction: amount >= 0 ? 'credit' : 'debit',
      txType: 'adjustment',
      referenceType: 'manual_adjustment',
      amount: D(amount).abs(),
      balanceAfter: balance,
      occurredAt: at,
    },
  });
}
async function crypto() {
  return (
    await db.asset.create({
      data: {
        symbol: `GS${randomUUID().replaceAll('-', '').slice(0, 10)}USDT`,
        name: 'general season fixture',
        market: 'BINANCE',
        assetType: 'crypto',
        currencyCode: 'USD',
        priceCurrency: 'USD',
        settlementCurrency: 'USD',
        isActive: true,
      },
    })
  ).id;
}
const quoted = (assetId: string, price: string, at: Date) =>
  db.assetPriceSnapshot.create({
    data: {
      assetId,
      price,
      currencyCode: 'USD',
      sourceType: 'provider_api',
      sourceName: 'binance_public_rest_24hr_ticker',
      effectiveAt: at,
      capturedAt: at,
    },
  });
const usdKrw = (rate: string, at: Date) =>
  db.fxRateSnapshot.create({
    data: {
      baseCurrency: 'USD',
      quoteCurrency: 'KRW',
      rate,
      sourceType: 'provider_api',
      sourceName: 'exchange_rate_api',
      effectiveAt: at,
      capturedAt: at,
    },
  });
/** A back-dated fill: the order, its cash and the position. */
async function fill(
  who: Member,
  assetId: string,
  side: 'buy' | 'sell',
  quantity: number,
  price: number,
  at: Date,
) {
  const gross = quantity * price;
  await db.order.create({
    data: {
      tradingAccountId: who.accountId,
      assetId,
      side,
      orderType: 'market',
      status: 'executed',
      quantity,
      executedPrice: price,
      currencyCode: 'USD',
      cashWalletScope: 'crypto_spot',
      grossAmount: gross,
      feeAmount: 0,
      netAmount: gross,
      submittedAt: at,
      executedAt: at,
      createdAt: at,
    },
  });
  await move(who, side === 'buy' ? -gross : gross, at, 'crypto_spot', 'USD');
  const key = { tradingAccountId: who.accountId, assetId };
  const held = await db.position.findFirst({ where: key });
  const signed = side === 'buy' ? quantity : -quantity;
  if (held)
    await db.position.update({
      where: { id: held.id },
      data: { quantity: { increment: signed } },
    });
  else
    await db.position.create({
      data: {
        ...key,
        quantity: signed,
        averageCost: price,
        currencyCode: 'USD',
      },
    });
}

const SEASON_MODE_TABLES = [
  'seasons',
  'season_participants',
  'daily_portfolio_snapshots',
  'season_rankings',
] as const;
async function seasonModeState(accountId: string) {
  const rows: unknown[] = [];
  for (const table of SEASON_MODE_TABLES)
    rows.push(
      await db.$queryRawUnsafe(`SELECT * FROM "${table}" ORDER BY "id"`),
    );
  rows.push(
    await db.cashWallet.findMany({ where: { tradingAccountId: accountId } }),
    await db.tradingAccount.findUnique({ where: { id: accountId } }),
  );
  return JSON.stringify(rows);
}

const entryOf = (seasonId: string, who: Member) =>
  db.generalSeasonEntry.findUniqueOrThrow({
    where: {
      generalSeasonId_tradingAccountId: {
        generalSeasonId: seasonId,
        tradingAccountId: who.accountId,
      },
    },
  });
async function season(id: string, startAt: Date, endAt: Date) {
  return db.generalSeason.create({
    data: {
      id,
      name: `통합 시즌 ${id}`,
      status: 'scheduled',
      startAt,
      endAt,
      choiceOpensAt: new Date(startAt.getTime() - MINUTE),
      approvedAt: ago(200),
    },
  });
}
const current = async (who: Member) =>
  (await seasons.getCurrent(who.userId)).data;
const cli = (...argv: string[]) =>
  executeGeneralSeason(db, parseGeneralSeasonArgs(argv), {
    host: target.hostname,
    port: target.port,
    database: target.pathname.slice(1),
  });

/** A. Nothing exists, or only a draft: general mode is what it always was. */
async function inactive(quiet: Member) {
  assert.equal(await cycle.hasWork(), false);
  assert.equal(await worker().tick(), null);
  assert.deepEqual(await current(quiet), {
    state: 'inactive',
    season: null,
    next: null,
    me: null,
    reset: null,
    adFundingClosed: false,
  });
  // A draft whose dates have come stays shut, however often the worker runs.
  await db.generalSeason.create({
    data: {
      id: 'it_draft',
      name: '승인 전',
      startAt: ago(30),
      endAt: ago(-30),
      choiceOpensAt: ago(60),
    },
  });
  assert.equal(await cycle.hasWork(), false);
  await cycle.run();
  assert.equal((await current(quiet)).state, 'inactive');
  assert.equal(await db.generalSeasonEntry.count(), 0);
  await refuses(
    resets.reset(quiet.userId, quiet.accountId, {
      seasonId: 'it_draft',
      idempotencyKey: randomUUID(),
    }),
    'GENERAL_SEASON_RESET_UNAVAILABLE',
  );
  // The database itself refuses a start nobody approved.
  await assert.rejects(
    db.generalSeason.update({
      where: { id: 'it_draft' },
      data: { status: 'active', activatedAt: new Date() },
    }),
  );
  const read = (await seasons.getRanking(quiet.userId)).data;
  assert.deepEqual(
    [read.state, 'reason' in read && read.reason],
    ['unavailable', 'CURRENT_SEASON_NOT_FOUND'],
  );
  // The ad top-up still pays exactly as before.
  const before = (await portfolio.getPortfolio(quiet.userId, quiet.accountId))
    .data.summary!;
  assert.equal(before.totalAssetKrw, '10000000.00000000');
  assert.equal(
    (await ads.getEligibility(quiet.userId, quiet.accountId)).data.eligible,
    true,
  );
  await db.generalSeason.delete({ where: { id: 'it_draft' } });
  pass('no approved season: nothing starts and general mode is unchanged');
}

/** Operator CLI: plan by default, one audited transaction to apply. */
async function operator() {
  const actor = await db.user.create({
    data: {
      email: `gs-op-${randomUUID()}@example.com`,
      nickname: randomUUID().slice(0, 16),
      passwordHash: 'test-only',
      role: 'admin',
    },
  });
  const plain = await db.user.create({
    data: {
      email: `gs-no-${randomUUID()}@example.com`,
      nickname: randomUUID().slice(0, 16),
      passwordHash: 'test-only',
    },
  });
  const id = 'it_official_plan';
  const confirm = `${target.hostname}:${target.port}/${target.pathname.slice(1)}/${id}`;
  const apply = ['--apply', '--actor', actor.id, '--confirm', confirm];
  const year = base.getUTCFullYear() + 3;
  const prepare = [
    'prepare',
    '--id',
    id,
    '--name',
    '첫 정규 시즌',
    '--start-at',
    `${year}-01-02T00:00:00+09:00`,
    '--end-at',
    `${year}-04-01T00:00:00+09:00`,
  ];
  await cli(...prepare);
  assert.equal(await db.generalSeason.count(), 0, 'a plan writes nothing');
  await refuses(
    cli(...prepare, '--apply', '--actor', actor.id, '--confirm', 'wrong'),
    /--confirm/,
  );
  await refuses(
    cli(...prepare, '--apply', '--actor', plain.id, '--confirm', confirm),
    /--actor/,
  );
  assert.equal(await db.generalSeason.count(), 0);
  await cli(...prepare, ...apply);
  const row = await db.generalSeason.findUniqueOrThrow({ where: { id } });
  assert.deepEqual(
    [
      row.status,
      row.approvedAt,
      row.startAt.toISOString(),
      row.endAt.toISOString(),
      row.choiceOpensAt.toISOString(),
    ],
    [
      'draft',
      null,
      `${year - 1}-01-01T15:00:00.000Z`.replace(`${year - 1}`, `${year}`),
      `${year}-03-31T15:00:00.000Z`,
      `${year - 1}-12-18T15:00:00.000Z`,
    ],
    'KST midnights stored as UTC',
  );
  await cli('approve', '--id', id, ...apply);
  assert.equal(
    (await db.generalSeason.findUniqueOrThrow({ where: { id } })).status,
    'scheduled',
  );
  assert.equal(await cycle.hasWork(), false, 'approved is not started');
  await refuses(cli('approve', '--id', id, ...apply), /draft/);
  await refuses(
    cli(
      'prepare',
      '--id',
      'it_overlap',
      '--name',
      '겹침',
      '--start-at',
      `${year}-03-01T00:00:00+09:00`,
      '--end-at',
      `${year}-07-01T00:00:00+09:00`,
    ),
    /겹칩니다/,
  );
  await refuses(
    cli(
      'prepare',
      '--id',
      'it_past',
      '--name',
      '과거',
      '--start-at',
      '2020-01-01T00:00:00+09:00',
      '--end-at',
      '2020-02-01T00:00:00+09:00',
    ),
    /이미 지났습니다/,
  );
  await cli(
    'reschedule',
    '--id',
    id,
    '--end-at',
    `${year}-05-01T00:00:00+09:00`,
    ...apply,
  );
  assert.equal(
    (
      await db.generalSeason.findUniqueOrThrow({ where: { id } })
    ).endAt.toISOString(),
    `${year}-04-30T15:00:00.000Z`,
  );
  await cli('cancel', '--id', id, ...apply);
  assert.equal(
    (await db.generalSeason.findUniqueOrThrow({ where: { id } })).status,
    'canceled',
  );
  await refuses(cli('approve', '--id', id, ...apply), /draft/);
  assert.deepEqual(
    (
      await db.operatorAuditLog.findMany({
        where: { targetId: id },
        orderBy: { createdAt: 'asc' },
      })
    ).map((log) => log.action),
    [
      'general_season.prepare',
      'general_season.approve',
      'general_season.reschedule',
      'general_season.cancel',
    ],
  );
  pass('operator CLI: read-only plan, confirmation, actor and audit');
  return apply.slice(0, 3);
}

async function main() {
  Object.assign(process.env, {
    AD_REWARD_ENABLED: 'true',
    AD_REWARD_PROVIDER: PROVIDER,
    AD_REWARD_AMOUNT_KRW: '5000000',
    AD_REWARD_DAILY_MAX_COUNT: '50',
    AD_REWARD_DAILY_MAX_AMOUNT_KRW: '250000000',
    AD_REWARD_COOLDOWN_SECONDS: '0',
    AD_REWARD_DAY_TIME_ZONE: 'Asia/Seoul',
  });

  // A season-mode season runs the whole time.
  const outsider = await member();
  const special = await db.season.create({
    data: {
      name: `특별시즌 ${randomUUID()}`,
      status: 'active',
      startAt: ago(600),
      endAt: ago(-600),
      initialCapitalKrw: '10000000',
      tradeFeeRate: '0.002',
      fxFeeRate: '0.001',
    },
  });
  const specialAccount = await db.tradingAccount.create({
    data: {
      userId: outsider.userId,
      mode: 'season',
      initialCapitalKrw: '10000000',
      openedAt: ago(500),
    },
  });
  await db.seasonParticipant.create({
    data: {
      userId: outsider.userId,
      seasonId: special.id,
      tradingAccountId: specialAccount.id,
      participantStatus: 'active',
      joinedAt: ago(500),
      initialCapitalKrw: '10000000',
      totalAssetKrw: '12345678',
      totalReturnRate: '23.45678',
      maxDrawdown: '0',
    },
  });
  await db.cashWallet.create({
    data: {
      tradingAccountId: specialAccount.id,
      walletScope: 'securities',
      currencyCode: 'KRW',
      balanceAmount: '12345678',
    },
  });
  const specialBefore = await seasonModeState(specialAccount.id);

  const quiet = await member();
  await inactive(quiet);
  const applyBase = await operator();

  // ---- Members of season 1, back-dated around its start and end.
  const T0 = ago(120);
  const T1 = ago(60);
  const coin = await crypto();
  await usdKrw('1400', ago(121));
  await quoted(coin, '100', ago(120, -2_000));
  const earlier = await member(); // +5M before the season: not its result.
  await move(earlier, 5_000_000, ago(150));
  const winner = await member();
  await move(winner, 2_000_000, ago(90));
  const loser = await member();
  await move(loser, -1_000_000, ago(90));
  const holder = await member(); // Never opens the app; holds 10 coins.
  await move(holder, -1_400_000, ago(150));
  await move(holder, 1_000, ago(150), 'crypto_spot', 'USD');
  await fill(holder, coin, 'buy', 10, 100, ago(149));
  const chooser = await member(); // Resets into season 2.
  await move(chooser, 3_000_000, ago(150));
  await move(chooser, 1_300_000, ago(90));
  const edge = await member(); // +1M one ms before the end, +9M exactly at it.
  await move(edge, 1_000_000, ago(60, -1));
  await move(edge, 9_000_000, T1);
  const broke = await member(); // Nothing left when the season starts.
  await move(broke, -10_000_000, ago(150));
  const suspended = await member();
  await move(suspended, 7_000_000, ago(90));

  // ---- Upcoming, with the choice open before the FIRST season too.
  await season('it_s1', ago(-60), ago(-120));
  let view = await current(chooser);
  assert.deepEqual(
    [view.state, view.next!.choiceOpen, view.next!.choice, view.me, view.reset],
    ['upcoming', false, 'carry_over', null, null],
  );
  await refuses(
    seasons.putChoice(chooser.userId, 'it_s1', { choice: 'reset' }),
    'GENERAL_SEASON_CHOICE_CLOSED',
  );
  await db.generalSeason.update({
    where: { id: 'it_s1' },
    data: { choiceOpensAt: ago(1) },
  });
  view = await current(chooser);
  assert.deepEqual(
    [view.next!.choiceOpen, view.next!.choice, view.next!.chosenAt],
    [true, 'carry_over', null],
  );
  await seasons.putChoice(chooser.userId, 'it_s1', { choice: 'reset' });
  assert.equal((await current(chooser)).next!.choice, 'reset');
  await seasons.putChoice(chooser.userId, 'it_s1', { choice: 'carry_over' });
  assert.equal((await current(chooser)).next!.choice, 'carry_over');
  assert.equal((await current(quiet)).next!.choice, 'carry_over');
  await refuses(
    seasons.putChoice(chooser.userId, 'it_s1', { choice: 'other' }),
    'GENERAL_SEASON_INVALID_REQUEST',
  );
  await refuses(
    seasons.putChoice(chooser.userId, 'nowhere', { choice: 'reset' }),
    'GENERAL_SEASON_NOT_FOUND',
  );
  assert.equal(
    (await ads.getEligibility(quiet.userId, quiet.accountId)).data.eligible,
    true,
    'the ad top-up stays until the season is close',
  );
  pass('the choice is stored, changeable and only open in its period');

  // ---- Season 1 starts (its dates move into the past, as time would).
  await db.generalSeason.update({
    where: { id: 'it_s1' },
    data: { startAt: T0, endAt: ago(-60), choiceOpensAt: T0 },
  });
  const passes = await Promise.all([cycle.run(), cycle.run()]);
  assert.equal(
    passes.reduce((sum, result) => sum + result.started.length, 0),
    1,
    'two passes at once start a season once',
  );
  const joiner = await member(ago(80)); // Opens during the season.
  await move(joiner, 500_000, ago(70));
  await cycle.run();
  const baselineOf = async (who: Member) => {
    const entry = await entryOf('it_s1', who);
    return [entry.baselineReason, entry.baselineKrw!.toFixed(0)];
  };
  assert.deepEqual(await baselineOf(quiet), ['season_start', '10000000']);
  assert.deepEqual(await baselineOf(earlier), ['season_start', '15000000']);
  assert.deepEqual(await baselineOf(winner), ['season_start', '10000000']);
  assert.deepEqual(await baselineOf(holder), ['season_start', '10000000']);
  assert.deepEqual(await baselineOf(chooser), ['season_start', '13000000']);
  assert.deepEqual(await baselineOf(broke), ['season_start', '0']);
  assert.deepEqual(await baselineOf(joiner), ['account_opened', '10000000']);
  assert.equal(
    await db.generalSeasonEntry.count({ where: { generalSeasonId: 'it_s1' } }),
    await db.tradingAccount.count({ where: { mode: 'general' } }),
    'every general account takes part, once',
  );
  assert.equal(
    await db.generalAccountReset.count(),
    0,
    'the changed choice (carry over) reset nothing',
  );
  await refuses(
    seasons.putChoice(quiet.userId, 'it_s1', { choice: 'reset' }),
    'GENERAL_SEASON_CHOICE_CLOSED',
  );
  pass('the start takes in every account at its total as of T, once');

  // ---- Live ranking of season 1 only.
  await db.tradingAccount.update({
    where: { id: suspended.accountId },
    data: { status: 'suspended' },
  });
  await quoted(coin, '100', new Date());
  await usdKrw('1400', new Date());
  assert.equal((await ranking.refresh('it_s1'))!.unvalued, 0);
  const board = (await seasons.getRanking(winner.userId)).data;
  assert.equal(board.state, 'available');
  const order = board.rankings.map((row) => [
    row.userId,
    D(row.returnRate).toFixed(2),
  ]);
  // Later moves count: `edge` holds its +10M live.
  assert.deepEqual(order.slice(0, 3), [
    [edge.userId, '100.00'],
    [winner.userId, '20.00'],
    [chooser.userId, '10.00'],
  ]);
  assert.equal(order.at(-1)![0], loser.userId);
  for (const [who, why] of [
    [broke, 'a zero baseline'],
    [suspended, 'a suspended account'],
  ] as const)
    assert.equal(
      order.some(([userId]) => userId === who.userId),
      false,
      `${why} is not ranked`,
    );
  assert.deepEqual(
    board.rankings.map((row) => row.rank),
    board.rankings.map((_, index) => index + 1),
  );
  assert.equal(board.rankings[0].provisionalTier, 'master');
  const mine = (await seasons.getRanking(loser.userId, { anchor: 'me' })).data;
  assert.equal(mine.rankings[0].userId, loser.userId);
  assert.equal(
    mine.myRanking.state === 'available' && mine.myRanking.rank,
    order.length,
  );
  const [low, high] = [quiet.userId, winner.userId].sort();
  await db.friendship.create({
    data: {
      lowUserId: low,
      highUserId: high,
      requesterUserId: low,
      status: 'accepted',
    },
  });
  const friends = (await seasons.getRanking(quiet.userId, { scope: 'friends' }))
    .data;
  assert.equal(friends.state, 'available');
  assert.deepEqual(
    friends.rankings.map((row) => [row.userId, row.rank]),
    [[winner.userId, 2]],
  );
  view = await current(winner);
  assert.deepEqual(
    [
      view.state,
      view.me!.state,
      view.me!.rank,
      D(view.me!.returnRate!).toFixed(2),
      D(view.me!.pnlKrw!).toFixed(0),
      view.reset!.remaining,
      view.adFundingClosed,
    ],
    ['active', 'ranked', 2, '20.00', '2000000', 1, true],
  );
  view = await current(broke);
  assert.deepEqual(
    [view.me!.state, view.me!.reason],
    ['unranked', 'BASELINE_NOT_POSITIVE'],
  );
  const summary = (await seasons.getUserSummary(quiet.userId, winner.userId))
    .data;
  assert.deepEqual(
    [summary.state, summary.season?.rank, summary.portfolio],
    ['available', 2, null],
  );
  // The personal return of the pre-season gain is still there, 0% in season.
  const personal = (
    await portfolio.getPortfolio(earlier.userId, earlier.accountId)
  ).data.summary!;
  assert.equal(D(personal.returnRate).toFixed(2), '50.00');
  assert.equal(D((await current(earlier)).me!.returnRate!).toFixed(2), '0.00');
  pass('live ranking: season returns only, tiers, friends, own row, no mixing');

  // ---- The ad top-up and the ad reset are closed, also to old requests.
  const closed = await ads.getEligibility(quiet.userId, quiet.accountId);
  assert.deepEqual(
    [closed.data.eligible, closed.data.reason, closed.data.enabled],
    [false, 'AD_REWARD_CLOSED_FOR_SEASON', false],
  );
  const command = () => ({
    provider: PROVIDER,
    proof: randomUUID(),
    idempotencyKey: randomUUID(),
  });
  await refuses(
    ads.claim(quiet.userId, quiet.accountId, command()),
    'AD_REWARD_CLOSED_FOR_SEASON',
  );
  await refuses(
    adResets.reset(quiet.userId, quiet.accountId, command()),
    'AD_REWARD_CLOSED_FOR_SEASON',
  );
  assert.equal(await db.adRewardClaim.count(), 0);
  pass('no ad money and no ad reset during a season, whatever the app version');

  // ---- An account with nothing can start again and then ranks.
  await resets.reset(broke.userId, broke.accountId, {
    seasonId: 'it_s1',
    idempotencyKey: randomUUID(),
  });
  view = await current(broke);
  assert.deepEqual(
    [
      view.me!.state,
      D(view.me!.returnRate!).toFixed(2),
      view.reset!.remaining,
      view.reset!.reason,
    ],
    ['ranked', '0.00', 0, 'RESET_ALREADY_USED'],
  );
  pass('a zero-asset member re-enters the ranking through the free reset');

  // ---- Season 1 ends; season 2 follows at the same instant. The worker was
  // down for an hour: prices and trades after T1 must not leak in.
  await quoted(coin, '150', ago(60, -3_000));
  await quoted(coin, '900', ago(60, 5));
  await usdKrw('1300', ago(60, -1_000));
  await usdKrw('2000', ago(59));
  await move(winner, 50_000_000, ago(50));
  // The reset above happened now; the season's end is moved behind it, so
  // this account's own history says "after": put its reset inside season 1.
  await backdateReset(broke, ago(75));
  await db.generalSeason.update({
    where: { id: 'it_s1' },
    data: { endAt: T1 },
  });
  await season('it_s2', T1, ago(-60));
  await db.generalSeasonChoice.create({
    data: {
      generalSeasonId: 'it_s2',
      tradingAccountId: chooser.accountId,
      userId: chooser.userId,
      choice: 'reset',
      chosenAt: ago(70),
    },
  });
  // Until then: settling, with no half-made numbers.
  view = await current(winner);
  assert.deepEqual(
    [view.state, view.me!.state, view.me!.reason, view.reset!.reason],
    ['active', 'preparing', 'BASELINE_PENDING', 'TRANSITION_PENDING'],
  );
  const settling = (
    await seasons.getRanking(winner.userId, { seasonId: 'it_s1' })
  ).data;
  assert.deepEqual(
    [settling.state, 'reason' in settling && settling.reason],
    ['unavailable', 'SEASON_SETTLING'],
  );
  assert.deepEqual((await seasons.getResults(winner.userId)).data.results, []);

  // One account fails on the way; the others settle, the season waits.
  await db.$executeRawUnsafe(`
    CREATE FUNCTION it_fault() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW."trading_account_id" = '${loser.accountId}' THEN
        RAISE EXCEPTION 'injected';
      END IF;
      RETURN NEW;
    END $$`);
  await db.$executeRawUnsafe(`
    CREATE TRIGGER it_fault BEFORE UPDATE ON general_season_entries
    FOR EACH ROW WHEN (NEW.closing_total_krw IS NOT NULL)
    EXECUTE FUNCTION it_fault()`);
  const interrupted = await worker().tick();
  assert.deepEqual(
    [
      interrupted!.settledSeasons,
      interrupted!.failedAccounts.map((row) => row.tradingAccountId),
      interrupted!.boundaryAccountsWaiting,
    ],
    [[], [loser.accountId], 1],
  );
  const recorded = await db.opsJobRun.findFirstOrThrow({
    where: { jobName: 'general_season_cycle' },
    orderBy: { startedAt: 'desc' },
  });
  assert.deepEqual(
    [recorded.status, recorded.errorCode],
    ['failed', 'GENERAL_SEASON_ACCOUNTS_WAITING'],
  );
  const kept = await entryOf('it_s1', winner);
  await db.$executeRawUnsafe(`DROP TRIGGER it_fault ON general_season_entries`);
  await db.$executeRawUnsafe(`DROP FUNCTION it_fault()`);
  const finished = await Promise.all([cycle.run(), cycle.run()]);
  assert.equal(
    finished.reduce((sum, result) => sum + result.settledSeasons.length, 0),
    1,
    'two passes settle a season once',
  );
  assert.equal(
    (await entryOf('it_s1', winner)).closingTotalKrw!.toFixed(8),
    kept.closingTotalKrw!.toFixed(8),
  );
  pass('an interrupted settlement resumes where it stopped');

  const finals = await db.generalSeasonEntry.findMany({
    where: { generalSeasonId: 'it_s1', finalRank: { not: null } },
    orderBy: { finalRank: 'asc' },
  });
  const resultOf = async (who: Member) => {
    const entry = await entryOf('it_s1', who);
    return [
      entry.closingTotalKrw!.toFixed(0),
      entry.finalPnlKrw!.toFixed(0),
      entry.finalReturnRate?.toFixed(2) ?? null,
      entry.finalRank !== null,
    ];
  };
  // 10 coins × 150 USD × 1300 + 8,600,000: the prices as of T1, not after.
  assert.deepEqual(await resultOf(holder), [
    '10550000',
    '550000',
    '5.50',
    true,
  ]);
  assert.deepEqual(await resultOf(winner), [
    '12000000',
    '2000000',
    '20.00',
    true,
  ]);
  assert.deepEqual(await resultOf(edge), [
    '11000000',
    '1000000',
    '10.00',
    true,
  ]);
  assert.deepEqual(await resultOf(joiner), [
    '10500000',
    '500000',
    '5.00',
    true,
  ]);
  assert.deepEqual(await resultOf(earlier), ['15000000', '0', '0.00', true]);
  assert.deepEqual(await resultOf(broke), ['10000000', '0', '0.00', true]);
  assert.deepEqual(await resultOf(suspended), [
    '17000000',
    '7000000',
    '70.00',
    false,
  ]);
  assert.equal(finals[0].userId, winner.userId);
  assert.deepEqual(
    finals.map((entry) => entry.finalRank),
    finals.map((_, index) => index + 1),
  );
  assert.equal(
    (await db.generalSeason.findUniqueOrThrow({ where: { id: 'it_s1' } }))
      .rankedCount,
    finals.length,
  );
  const results = (await seasons.getResults(winner.userId)).data.results;
  assert.deepEqual(
    results.map((row) => [
      row.season.id,
      row.rank,
      row.tier,
      D(row.returnRate!).toFixed(2),
      D(row.baselineKrw!).toFixed(0),
      D(row.totalAssetKrw!).toFixed(0),
      D(row.pnlKrw!).toFixed(0),
      row.participantCount,
    ]),
    [
      [
        'it_s1',
        1,
        'master',
        '20.00',
        '10000000',
        '12000000',
        '2000000',
        finals.length,
      ],
    ],
  );
  const past = (await seasons.getRanking(loser.userId, { seasonId: 'it_s1' }))
    .data;
  assert.deepEqual(
    [past.rankType, past.rankings.length, past.rankings[0].finalTier],
    ['final', finals.length, 'master'],
  );
  pass('final results use only what happened before the end');

  // ---- Season 2 began at the same instant with the same totals.
  for (const who of [quiet, winner, loser, holder, edge, joiner, earlier])
    assert.equal(
      (await entryOf('it_s2', who)).baselineKrw!.toFixed(8),
      (await entryOf('it_s1', who)).closingTotalKrw!.toFixed(8),
      'the closing total is the next baseline',
    );
  const fresh = await entryOf('it_s2', chooser);
  assert.deepEqual(
    [fresh.baselineReason, fresh.baselineKrw!.toFixed(0)],
    ['transition_reset', '10000000'],
  );
  assert.deepEqual(await resultOf(chooser), [
    '14300000',
    '1300000',
    '10.00',
    true,
  ]);
  const freshView = (
    await portfolio.getPortfolio(chooser.userId, chooser.accountId)
  ).data.summary!;
  assert.deepEqual(
    [
      D(freshView.totalAssetKrw).toFixed(0),
      D(freshView.cumulativeExternalFundingKrw!).toFixed(0),
      D(freshView.returnRate).toFixed(2),
    ],
    ['10000000', '10000000', '0.00'],
  );
  assert.equal(
    (await current(broke)).reset!.remaining,
    1,
    'a new season brings a new free reset',
  );
  const live = (await seasons.getRanking(quiet.userId)).data;
  assert.equal(live.season!.id, 'it_s2');
  assert.equal(live.rankings[0].userId, winner.userId);
  pass(
    'the next season starts from the closing totals; the reset choice from 10M',
  );

  // ---- Nothing about a finished season ever changes again.
  const frozen = JSON.stringify(
    await db.generalSeasonEntry.findMany({
      where: { generalSeasonId: 'it_s1' },
      orderBy: { id: 'asc' },
    }),
  );
  await move(quiet, 123_456, ago(100)); // A late, back-dated ledger row.
  await cycle.run();
  await worker().tick();
  await ranking.refresh('it_s1');
  assert.equal(await ranking.finalize('it_s1'), null);
  await assert.rejects(
    db.generalSeasonEntry.updateMany({
      where: { generalSeasonId: 'it_s1' },
      data: { finalRank: 1 },
    }),
  );
  assert.equal(
    JSON.stringify(
      await db.generalSeasonEntry.findMany({
        where: { generalSeasonId: 'it_s1' },
        orderBy: { id: 'asc' },
      }),
    ),
    frozen,
  );
  pass('a settled season is immutable, in the code and in the database');

  // ---- Season 2 ends with no next season: it settles, nothing opens.
  const lost = await crypto(); // Never had a price.
  const stuck = await member(ago(55));
  await move(stuck, 1_000, ago(54), 'crypto_spot', 'USD');
  await fill(stuck, lost, 'buy', 10, 10, ago(53));
  const hopeless = await member(ago(55));
  await move(hopeless, 1_000, ago(54), 'crypto_spot', 'USD');
  const other = await crypto();
  await fill(hopeless, other, 'buy', 10, 10, ago(53));
  const T2 = ago(20);
  await usdKrw('1300', ago(20, -1_000));
  await quoted(coin, '150', ago(20, -1_000));
  await db.generalSeason.update({
    where: { id: 'it_s2' },
    data: { endAt: T2 },
  });
  assert.deepEqual(
    [(await current(quiet)).state, (await current(quiet)).me!.reason],
    ['settling', 'SEASON_SETTLING'],
  );
  let result = await cycle.run();
  assert.deepEqual(result.settledSeasons, []);
  assert.deepEqual(
    result.missingPrices.map((price) => price.refId).sort(),
    [lost, other].sort(),
  );
  assert.equal(
    (await entryOf('it_s2', stuck)).closingTotalKrw,
    null,
    'an unknown value is not zero',
  );
  const status = await readGeneralSeasonStatus(db, new Date());
  assert.equal(status.waitingAccounts, 2);
  const s2Apply = [
    ...applyBase,
    '--confirm',
    `${target.hostname}:${target.port}/${target.pathname.slice(1)}/it_s2`,
  ];
  await refuses(
    cli(
      'exclude-entry',
      '--id',
      'it_s2',
      '--account',
      quiet.accountId,
      '--reason',
      'x',
      ...s2Apply,
    ),
    /기다리고 있지 않습니다/,
  );
  await cli(
    'pin-price',
    '--id',
    'it_s2',
    '--boundary-at',
    T2.toISOString(),
    '--kind',
    'asset',
    '--ref',
    lost,
    '--price',
    '12.5',
    '--effective-at',
    ago(21).toISOString(),
    '--source',
    '거래소 종가 확인',
    ...s2Apply,
  );
  await cli(
    'exclude-entry',
    '--id',
    'it_s2',
    '--account',
    hopeless.accountId,
    '--reason',
    '가격 증거 없음',
    ...s2Apply,
  );
  result = await cycle.run();
  assert.deepEqual(result.settledSeasons, ['it_s2']);
  // (1000 − 100 + 10 × 12.5) × 1300 + 10,000,000
  assert.equal(
    (await entryOf('it_s2', stuck)).closingTotalKrw!.toFixed(0),
    '11332500',
  );
  const out = await entryOf('it_s2', hopeless);
  assert.deepEqual(
    [out.finalRank, out.closingTotalKrw, out.finalReturnRate],
    [null, null, null],
  );
  assert.equal(await cycle.hasWork(), false);
  view = await current(quiet);
  assert.deepEqual(
    [view.state, view.season, view.reset, view.adFundingClosed],
    ['inactive', null, null, true],
  );
  assert.equal(
    (await seasons.getResults(winner.userId)).data.results.length,
    2,
  );
  pass('no next season: the last one settles and nothing opens by itself');

  // ---- A worker that missed whole seasons settles them all, in order.
  await usdKrw('1300', ago(12, -1_000));
  await quoted(coin, '150', ago(12, -1_000));
  await quoted(lost, '12.5', ago(12, -1_000));
  await quoted(other, '10', ago(12, -1_000));
  await season('it_s3', ago(15), ago(12));
  await season('it_s4', ago(12), ago(-60));
  await db.generalSeasonChoice.createMany({
    data: ['it_s3', 'it_s4'].map((generalSeasonId) => ({
      generalSeasonId,
      tradingAccountId: quiet.accountId,
      userId: quiet.userId,
      choice: 'reset' as const,
      chosenAt: ago(16),
    })),
  });
  // The prices of T3's start are those of a moment before it.
  await usdKrw('1300', ago(15, -1_000));
  await quoted(coin, '150', ago(15, -1_000));
  await quoted(lost, '12.5', ago(15, -1_000));
  await quoted(other, '10', ago(15, -1_000));
  result = await cycle.run();
  assert.deepEqual(
    [result.ended, result.started, result.settledSeasons],
    [['it_s3'], ['it_s4'], ['it_s3']],
    JSON.stringify(result),
  );
  assert.deepEqual(
    (
      await db.generalAccountReset.findMany({
        where: { tradingAccountId: quiet.accountId },
      })
    ).map((row) => [row.source, row.generalSeasonId]),
    [['season_transition', 'it_s4']],
    'only the season that is running is reset into',
  );
  assert.equal((await entryOf('it_s3', quiet)).baselineReason, 'season_start');
  pass('missed seasons settle in order; no reset into a finished one');

  // ---- Deleting a member removes their season rows and nobody else's.
  const others = await db.generalSeasonEntry.count({
    where: { userId: { not: winner.userId } },
  });
  await db.friendship.deleteMany({});
  await db.$transaction((tx) =>
    purgeDeletionScope(tx, {
      userId: chooser.userId,
      email: chooser.email,
      scope: {
        accountIds: [chooser.accountId],
        participants: [],
        seasonStatus: new Map(),
      },
    }),
  );
  assert.equal(
    await db.generalSeasonEntry.count({ where: { userId: chooser.userId } }),
    0,
  );
  assert.equal(
    await db.generalSeasonEntry.count({
      where: { userId: { not: winner.userId } },
    }),
    others - 4,
  );
  pass('account deletion removes the member’s season rows');

  // ---- Season mode never noticed.
  assert.equal(await seasonModeState(specialAccount.id), specialBefore);
  pass('season mode is byte-identical after five general-season transitions');

  await development();
  console.log(`General season PostgreSQL PASS (${checks} checks)`);
}

/** Moves one reset and everything it wrote to a chosen instant. */
async function backdateReset(who: Member, at: Date) {
  const { id, resetAt } = await db.generalAccountReset.findFirstOrThrow({
    where: { tradingAccountId: who.accountId },
  });
  await db.generalAccountReset.update({ where: { id }, data: { resetAt: at } });
  await db.walletTransaction.updateMany({
    where: { tradingAccountId: who.accountId, occurredAt: resetAt },
    data: { occurredAt: at },
  });
  await db.equitySnapshot.updateMany({
    where: { tradingAccountId: who.accountId, capturedAt: resetAt },
    data: { capturedAt: at },
  });
  await db.generalSeasonEntry.updateMany({
    where: { tradingAccountId: who.accountId },
    data: { baselineAt: at, reachedReturnAt: at },
  });
}

/** §15. Development seasons: this machine only, removable. */
async function development() {
  for (const url of [
    'postgresql://u:p@db.example.com:5432/app',
    'postgresql://u:p@10.0.0.4:5432/app_test',
  ])
    assert.throws(() => assertDevelopmentTarget(url, {}));
  assert.throws(() =>
    assertDevelopmentTarget(process.env.DATABASE_URL!, {
      NODE_ENV: 'production',
    }),
  );
  assertDevelopmentTarget(process.env.DATABASE_URL!, {});
  const options = { minutes: 10, seasons: 3, lead: 2, choice: 1 };
  await assert.rejects(createDevelopmentSeasons(db, options), /it_s4/);
  await db.generalSeason.update({
    where: { id: 'it_s4' },
    data: { status: 'canceled', canceledAt: new Date() },
  });
  const rows = await createDevelopmentSeasons(db, options);
  assert.equal(rows.length, 3);
  assert.deepEqual(
    rows.slice(1).map((row) => row.startAt.getTime()),
    rows.slice(0, 2).map((row) => row.endAt.getTime()),
    'consecutive seasons share their boundary',
  );
  assert.equal(await cycle.hasWork(), false);
  assert.deepEqual(await cleanupDevelopmentSeasons(db), {
    deleted: 3,
    canceled: [],
  });
  pass('development seasons only on a loopback database, and removable');
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
