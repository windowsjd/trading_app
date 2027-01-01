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
import {
  GeneralSeasonEntryService,
  type SeasonEntryChoice,
} from '../src/general-seasons/general-season-entry.service';
import { assertGeneralSeasonEntered } from '../src/general-seasons/season-entry-gate';
import { GeneralSeasonCycleService } from '../src/general-seasons/general-season-cycle.service';
import { GeneralSeasonResetService } from '../src/general-seasons/general-season-reset.service';
import { GeneralSeasonResetWriter } from '../src/general-seasons/general-season-reset.writer';
import { GeneralSeasonWorker } from '../src/general-seasons/general-season.worker';
import { GeneralSeasonsService } from '../src/general-seasons/general-seasons.service';
import { SeasonBoundaryService } from '../src/general-seasons/season-boundary.service';
import { SeasonRankingService } from '../src/general-seasons/season-ranking.service';
import {
  CURRENT_RULE_COLUMNS,
  readGeneralSeasonStatus,
} from '../src/general-seasons/general-season.operations';
import { executeGeneralSeason, parseGeneralSeasonArgs } from './general-season';
import {
  assertDevelopmentTarget,
  cleanupDevelopmentSeasons,
  createDevelopmentSeasons,
} from './dev-general-season';

/**
 * The whole life of general seasons on actual PostgreSQL
 * (docs/general-season-contract.md): nothing before approval, start, the
 * member's own entry (이어가기/초기화), members who never enter, live ranking,
 * end, settlement, consecutive, missed and out-of-order seasons, waiting and
 * excluded accounts, crash recovery, ad closure, reads, the operator CLI and
 * the development seasons — next to a running season-mode season that must
 * not change by one byte.
 *
 * Accounts, entries, trades and prices are back-dated instead of waiting: a
 * season's instants are the only thing the product reads the clock against.
 * Needs its own empty database.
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
);
const entries = new GeneralSeasonEntryService(
  db,
  access,
  valuation,
  boundaries,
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
        symbol: `GS${randomUUID().replaceAll('-', '').slice(0, 10).toUpperCase()}USDT`,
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
  /** The USD/KRW a real fill pins; a season with a rule needs it. */
  fxRateSnapshotId: string | null = null,
) {
  const gross = quantity * price;
  // Every general order is backed by its own quote; a reset checks it.
  const { id: quoteId } = await db.quote.create({
    data: {
      userId: who.userId,
      tradingAccountId: who.accountId,
      quoteType: 'order',
      status: 'consumed',
      cashWalletScope: 'crypto_spot',
      assetId,
      side,
      orderType: 'market',
      quantity,
      currencyCode: 'USD',
      quotedPrice: price,
      maxChangeBps: 100,
      expiresAt: at,
      requestHash: randomUUID(),
      consumedAt: at,
      createdAt: at,
    },
    select: { id: true },
  });
  await db.order.create({
    data: {
      quoteId,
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
      fxRateSnapshotId,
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
/** Without a rule unless asked: a season from before 2026-12-30 ranks everyone. */
async function season(id: string, startAt: Date, endAt: Date, rule = false) {
  return db.generalSeason.create({
    data: {
      ...(rule ? CURRENT_RULE_COLUMNS : {}),
      id,
      name: `통합 시즌 ${id}`,
      status: 'scheduled',
      startAt,
      endAt,
      approvedAt: ago(200),
    },
  });
}
const enter = async (
  who: Member,
  seasonId: string,
  choice: SeasonEntryChoice,
) =>
  (await entries.enter(who.userId, who.accountId, { seasonId, choice })).data;
/** Confirms now, through the product, and moves the confirmation to `at`. */
async function enterAt(
  who: Member,
  seasonId: string,
  choice: SeasonEntryChoice,
  at: Date,
) {
  await enter(who, seasonId, choice);
  if (choice === 'reset') await backdateReset(who, seasonId, at);
  const { id } = await entryOf(seasonId, who);
  await db.generalSeasonEntry.update({
    where: { id },
    data: { baselineAt: at, reachedReturnAt: at, valuedAt: at, createdAt: at },
  });
}
/** Whether a new trade of this member would be accepted by the entry rule. */
const mayTrade = (who: Member) =>
  assertGeneralSeasonEntered(db, { id: who.accountId, mode: 'general' });
const entryCount = (seasonId: string, who?: Member) =>
  db.generalSeasonEntry.count({
    where: {
      generalSeasonId: seasonId,
      ...(who ? { tradingAccountId: who.accountId } : {}),
    },
  });
/** A row of the retired pre-season choice, as an old database still has it. */
const oldChoice = (seasonId: string, who: Member) =>
  db.generalSeasonChoice.create({
    data: {
      generalSeasonId: seasonId,
      tradingAccountId: who.accountId,
      userId: who.userId,
      choice: 'reset',
      chosenAt: ago(130),
    },
  });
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
    entry: null,
    reset: null,
    previous: null,
    latestSettled: null,
    adFundingClosed: false,
  });
  // A draft whose dates have come stays shut, however often the worker runs.
  await db.generalSeason.create({
    data: {
      id: 'it_draft',
      name: '승인 전',
      startAt: ago(30),
      endAt: ago(-30),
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
  await refuses(
    enter(quiet, 'it_draft', 'carry_over'),
    'GENERAL_SEASON_ENTRY_UNAVAILABLE',
  );
  await mayTrade(quiet);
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
      row.choiceOpensAt,
    ],
    [
      'draft',
      null,
      `${year - 1}-01-01T15:00:00.000Z`.replace(`${year - 1}`, `${year}`),
      `${year}-03-31T15:00:00.000Z`,
      null,
    ],
    'KST midnights stored as UTC',
  );
  const ruleOf = async () => {
    const stored = await db.generalSeason.findUniqueOrThrow({ where: { id } });
    return `${stored.finalRankingMinInstruments}:${stored.finalRankingMinInvestmentRatio?.toFixed(4)}`;
  };
  assert.equal(await ruleOf(), '3:0.0500', 'a new season carries the rule');
  // One prepared before the rule existed has none: not approved without it.
  await db.generalSeason.update({
    where: { id },
    data: {
      finalRankingMinInstruments: null,
      finalRankingMinInvestmentRatio: null,
    },
  });
  await refuses(cli('approve', '--id', id, ...apply), /set-rule/);
  await cli('set-rule', '--id', id, ...apply);
  assert.equal(await ruleOf(), '3:0.0500');
  await cli('approve', '--id', id, ...apply);
  assert.equal(
    (await db.generalSeason.findUniqueOrThrow({ where: { id } })).status,
    'scheduled',
  );
  assert.equal(await cycle.hasWork(), false, 'approved is not started');
  await refuses(cli('approve', '--id', id, ...apply), /draft/);
  // The season after it can be registered and approved long before, and no
  // season has a choice period any more.
  const following = 'it_official_next';
  const applyNext = [
    ...apply.slice(0, 3),
    '--confirm',
    confirm.replace(id, following),
  ];
  await cli(
    'prepare',
    '--id',
    following,
    '--name',
    '둘째 정규 시즌',
    '--start-at',
    `${year}-07-01T00:00:00+09:00`,
    '--end-at',
    `${year}-10-01T00:00:00+09:00`,
    ...applyNext,
  );
  await cli('approve', '--id', following, ...applyNext);
  assert.equal(
    await db.generalSeason.count({ where: { status: 'scheduled' } }),
    2,
  );
  assert.throws(() =>
    parseGeneralSeasonArgs([
      ...prepare,
      '--choice-opens-at',
      `${year - 1}-12-01T00:00:00+09:00`,
    ]),
  );
  await cli('cancel', '--id', following, ...applyNext);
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
      'general_season.set_rule',
      'general_season.approve',
      'general_season.reschedule',
      'general_season.cancel',
    ],
  );
  pass('operator CLI: plan, confirmation, actor, audit, several seasons ahead');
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

  // ---- Members of season 1. Season times: starts T0, entries at E1, ends T1.
  const T0 = ago(120);
  const E1 = ago(100);
  const T1 = ago(60);
  const coin = await crypto();
  const marketNow = async () => {
    await quoted(coin, '100', new Date());
    await usdKrw('1400', new Date());
  };
  await usdKrw('1400', ago(121));
  await quoted(coin, '100', ago(120, -2_000));
  const [winner, loser, edge, suspended, absent, restart, racer] =
    await Promise.all(Array.from({ length: 7 }, () => member()));
  const earlier = await member(); // +5M after the start, before its entry.
  await move(earlier, 5_000_000, ago(110));
  const holder = await member(); // Holds 10 coins, bought before the season.
  await move(holder, -1_400_000, ago(150));
  await move(holder, 1_000, ago(150), 'crypto_spot', 'USD');
  await fill(holder, coin, 'buy', 10, 100, ago(149));
  const chooser = await member(); // Carries over, then resets into season 2.
  await move(chooser, 3_000_000, ago(150));
  await move(restart, 3_000_000, ago(150)); // Resets into season 1.
  const broke = await member(); // Nothing left.
  await move(broke, -10_000_000, ago(150));

  // ---- Upcoming: its name and dates, and nothing to choose.
  await season('it_s1', ago(-60), ago(-120));
  let view = await current(chooser);
  assert.deepEqual(
    [view.state, Object.keys(view.next!), view.next!.season.id],
    ['upcoming', ['season'], 'it_s1'],
  );
  assert.deepEqual([view.me, view.entry, view.reset], [null, null, null]);
  await refuses(
    Promise.resolve().then(() => seasons.refuseChoice(chooser.userId)),
    'GENERAL_SEASON_CHOICE_CLOSED',
  );
  await refuses(
    enter(chooser, 'it_s1', 'reset'),
    'GENERAL_SEASON_ENTRY_UNAVAILABLE',
  );
  await oldChoice('it_s1', chooser);
  await oldChoice('it_s1', absent);
  await mayTrade(chooser);
  assert.equal(
    (await ads.getEligibility(quiet.userId, quiet.accountId)).data.eligible,
    true,
    'the ad top-up stays until the season is close',
  );
  pass('before the start there is nothing to choose and nothing is closed');

  // ---- Season 1 starts (its dates move into the past, as time would).
  await db.generalSeason.update({
    where: { id: 'it_s1' },
    data: { startAt: T0, endAt: ago(-60) },
  });
  const passes = await Promise.all([cycle.run(), cycle.run()]);
  assert.equal(
    passes.reduce((sum, result) => sum + result.started.length, 0),
    1,
    'two passes at once start a season once',
  );
  // Two accounts open during the season: one enters later, one never does.
  const joiner = await member(ago(80));
  const bystander = await member(ago(80));
  for (let tick = 0; tick < 3; tick += 1) await cycle.run();
  await worker().tick();
  assert.equal(await entryCount('it_s1'), 0, 'no worker ever enters anyone');
  assert.equal(
    (await seasons.getRanking(joiner.userId)).data.state,
    'unavailable',
    'nobody takes part yet',
  );
  // An entry an earlier version made by itself, as a development database may
  // still have it: read, ranked and settled like any other.
  const legacy = await member(ago(80));
  await db.generalSeasonEntry.create({
    data: {
      generalSeasonId: 'it_s1',
      tradingAccountId: legacy.accountId,
      userId: legacy.userId,
      baselineKrw: 10_000_000,
      baselineAt: ago(80),
      baselineReason: 'account_opened',
      totalAssetKrw: 10_000_000,
      returnRate: 0,
      valuedAt: ago(80),
      peakTotalKrw: 10_000_000,
      reachedReturnAt: ago(80),
      createdAt: ago(80),
    },
  });
  await mayTrade(legacy);
  assert.equal((await enter(legacy, 'it_s1', 'carry_over')).duplicate, true);
  await refuses(
    enter(legacy, 'it_s1', 'reset'),
    'GENERAL_SEASON_ALREADY_ENTERED',
  );
  await cycle.run();
  assert.equal(
    await db.generalAccountReset.count(),
    0,
    'an old choice row resets nobody',
  );
  // Reading is not entering, however often and wherever it happens.
  for (let read = 0; read < 2; read += 1) {
    view = await current(quiet);
    await seasons.getRanking(quiet.userId, { anchor: 'me' });
    await portfolio.getPortfolio(quiet.userId, quiet.accountId);
  }
  assert.equal(await entryCount('it_s1', quiet), 0);
  assert.deepEqual(
    [view.state, view.me!.state, view.me!.reason, view.previous, view.entry],
    [
      'active',
      'entry_required',
      'ENTRY_REQUIRED',
      null,
      {
        resetAvailable: true,
        resetReason: null,
        targetKrwBalance: '10000000.00000000',
      },
    ],
  );
  assert.deepEqual(
    [view.reset!.reason, view.reset!.used, view.me!.baselineKrw],
    ['ENTRY_REQUIRED', 0, null],
  );
  view = await current(legacy);
  assert.deepEqual([view.me!.state, view.entry], ['ranked', null]);
  // When the account was opened makes no difference.
  view = await current(joiner);
  assert.deepEqual(
    [view.me!.state, view.me!.entryId, view.entry!.targetKrwBalance],
    ['entry_required', null, '10000000.00000000'],
  );
  for (const who of [quiet, absent, broke, joiner, bystander])
    await refuses(mayTrade(who), 'GENERAL_SEASON_ENTRY_REQUIRED');
  for (const who of [quiet, joiner])
    await refuses(
      resets.reset(who.userId, who.accountId, {
        seasonId: 'it_s1',
        idempotencyKey: randomUUID(),
      }),
      'GENERAL_SEASON_RESET_UNAVAILABLE',
    );
  pass('the start enters nobody: every member has to confirm, new ones too');

  // A new account holds only KRW: it enters without any price or rate, at
  // 10,000,000 and 0%, and may trade from then on.
  await enterAt(joiner, 'it_s1', 'carry_over', ago(78));
  const joined = await entryOf('it_s1', joiner);
  assert.deepEqual(
    [
      joined.baselineReason,
      joined.baselineKrw!.toFixed(0),
      joined.returnRate!.toFixed(2),
    ],
    ['carry_over', '10000000', '0.00'],
  );
  await mayTrade(joiner);
  assert.equal((await enter(joiner, 'it_s1', 'carry_over')).duplicate, true);
  await refuses(
    enter(joiner, 'it_s1', 'reset'),
    'GENERAL_SEASON_ALREADY_ENTERED',
  );
  pass('an account opened during the season enters by the same confirmation');

  // ---- Entering: the baseline is the total at the member's confirmation.
  await marketNow();
  for (const who of [
    winner,
    loser,
    edge,
    suspended,
    earlier,
    holder,
    chooser,
    broke,
  ])
    await enterAt(who, 'it_s1', 'carry_over', E1);
  await enterAt(restart, 'it_s1', 'reset', E1);
  const baselineOf = async (who: Member, seasonId = 'it_s1') => {
    const entry = await entryOf(seasonId, who);
    return [entry.baselineReason, entry.baselineKrw!.toFixed(0)];
  };
  assert.deepEqual(await baselineOf(winner), ['carry_over', '10000000']);
  assert.deepEqual(await baselineOf(earlier), ['carry_over', '15000000']);
  assert.deepEqual(await baselineOf(holder), ['carry_over', '10000000']);
  assert.deepEqual(await baselineOf(chooser), ['carry_over', '13000000']);
  assert.deepEqual(await baselineOf(broke), ['carry_over', '0']);
  assert.deepEqual(await baselineOf(restart), ['transition_reset', '10000000']);
  await mayTrade(winner);
  // Four devices at once, two of each choice: one entry, one answer.
  const race = await Promise.allSettled(
    (['reset', 'carry_over', 'reset', 'carry_over'] as const).map((choice) =>
      enter(racer, 'it_s1', choice),
    ),
  );
  const won = race.flatMap((attempt) =>
    attempt.status === 'fulfilled' ? [attempt.value] : [],
  );
  assert.deepEqual(
    [won.filter((answer) => !answer.duplicate).length, won.length],
    [1, 2],
  );
  assert.equal(new Set(won.map((answer) => answer.choice)).size, 1);
  assert.deepEqual(
    race.flatMap((attempt) =>
      attempt.status === 'rejected' ? [codeOf(attempt.reason)] : [],
    ),
    ['GENERAL_SEASON_ALREADY_ENTERED', 'GENERAL_SEASON_ALREADY_ENTERED'],
  );
  assert.equal(await entryCount('it_s1', racer), 1);
  assert.equal(
    await db.generalAccountReset.count({
      where: { tradingAccountId: racer.accountId },
    }),
    won[0].choice === 'reset' ? 1 : 0,
  );
  pass(
    'one confirmation per member and season sets the baseline at that moment',
  );

  // ---- In-season results.
  await move(winner, 2_000_000, ago(90));
  await move(loser, -1_000_000, ago(90));
  await move(chooser, 1_300_000, ago(90));
  await move(edge, 1_000_000, ago(60, -1)); // One ms before the end…
  await move(edge, 9_000_000, T1); // …and exactly at it.
  await move(suspended, 7_000_000, ago(90));
  await move(absent, 30_000_000, ago(90)); // Never chose: not a participant.
  await move(joiner, 500_000, ago(70));
  await db.tradingAccount.update({
    where: { id: suspended.accountId },
    data: { status: 'suspended' },
  });
  await marketNow();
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
    [absent, 'a member who never chose'],
    [quiet, 'a member who has not chosen yet'],
    [bystander, 'a new member who never entered'],
  ] as const)
    assert.equal(
      order.some(([userId]) => userId === who.userId),
      false,
      `${why} is not ranked`,
    );
  // Twelve entries, less the zero baseline and the suspended account.
  assert.deepEqual([await entryCount('it_s1'), order.length], [12, 10]);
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
  const outside = (await seasons.getRanking(absent.userId, { anchor: 'me' }))
    .data;
  assert.deepEqual(
    [outside.state, outside.myRanking.state],
    ['available', 'unavailable'],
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
      view.me!.participantCount,
      D(view.me!.returnRate!).toFixed(2),
      D(view.me!.pnlKrw!).toFixed(0),
      view.reset!.remaining,
      view.entry,
      view.adFundingClosed,
    ],
    ['active', 'ranked', 2, 10, '20.00', '2000000', 1, null, true],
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
  // The gain before the entry stays in the personal return, 0% in season.
  const personal = (
    await portfolio.getPortfolio(earlier.userId, earlier.accountId)
  ).data.summary!;
  assert.equal(D(personal.returnRate).toFixed(2), '50.00');
  assert.equal(D((await current(earlier)).me!.returnRate!).toFixed(2), '0.00');
  assert.equal((await entryOf('it_s1', holder)).totalFillCount, 0);
  // A late choice joins the ranking at the next tick, not the next refresh.
  await enterAt(quiet, 'it_s1', 'carry_over', ago(70));
  assert.equal((await current(quiet)).me!.state, 'preparing');
  await cycle.run();
  view = await current(quiet);
  assert.deepEqual(
    [view.me!.state, D(view.me!.returnRate!).toFixed(2)],
    ['ranked', '0.00'],
  );
  pass('live ranking: participants only, season returns only, tiers, friends');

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
  // What happened just now is put inside season 1, where it belongs.
  await backdateReset(broke, 'it_s1', ago(75));
  if (won[0].choice === 'reset') await backdateReset(racer, 'it_s1', ago(75));
  await db.generalSeason.update({
    where: { id: 'it_s1' },
    data: { endAt: T1 },
  });
  await season('it_s2', T1, ago(-60));
  for (const who of [chooser, winner]) await oldChoice('it_s2', who);
  // Until it is settled: a notice, no half-made numbers — and the new season
  // can be entered.
  view = await current(winner);
  assert.deepEqual(
    [
      view.state,
      view.season!.id,
      view.me!.state,
      view.previous,
      view.entry,
      view.latestSettled,
    ],
    [
      'active',
      'it_s2',
      'entry_required',
      { season: view.previous!.season, state: 'settling', result: null },
      {
        resetAvailable: false,
        resetReason: 'PREVIOUS_SEASON_PENDING',
        targetKrwBalance: '10000000.00000000',
      },
      null,
    ],
  );
  assert.equal(view.previous!.season.id, 'it_s1');
  view = await current(absent);
  assert.deepEqual(
    [view.me!.state, view.previous!.state, view.entry!.resetAvailable],
    ['entry_required', 'not_entered', true],
  );
  const settling = (
    await seasons.getRanking(winner.userId, { seasonId: 'it_s1' })
  ).data;
  assert.deepEqual(
    [settling.state, 'reason' in settling && settling.reason],
    ['unavailable', 'SEASON_SETTLING'],
  );
  const resultsOf = async (who: Member) => {
    const { data } = await seasons.getResults(who.userId);
    return [
      data.results.map((row) => row.season.id),
      data.settling.map((row) => row.id),
    ];
  };
  assert.deepEqual(await resultsOf(winner), [[], ['it_s1']]);
  assert.deepEqual(await resultsOf(absent), [[], []]);

  // Entering season 2 before season 1 is settled, by either choice.
  const quoteNow = async () => {
    await quoted(coin, '150', new Date());
    await usdKrw('1300', new Date());
  };
  await quoteNow();
  await enterAt(winner, 'it_s2', 'carry_over', ago(45));
  await enterAt(chooser, 'it_s2', 'reset', ago(45));
  assert.deepEqual(await baselineOf(winner, 'it_s2'), [
    'carry_over',
    '62000000',
  ]);
  const secured = await entryOf('it_s1', chooser);
  assert.deepEqual(
    [secured.closingTotalKrw!.toFixed(0), secured.finalRank],
    ['14300000', null],
    'the reset secured this member’s own closing total first',
  );
  assert.equal((await entryOf('it_s1', winner)).closingTotalKrw, null);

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
  // The member whose total cannot be secured keeps everything, and can
  // still carry it into the new season.
  await refuses(
    enter(loser, 'it_s2', 'reset'),
    'GENERAL_SEASON_ENTRY_UNAVAILABLE',
  );
  assert.equal(await entryCount('it_s2', loser), 0);
  await enterAt(loser, 'it_s2', 'carry_over', ago(44));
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
  pass('an interrupted settlement resumes; no one waits for it to enter');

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
  // Reset into season 2 before the settlement: season 1 keeps its result.
  assert.deepEqual(await resultOf(chooser), [
    '14300000',
    '1300000',
    '10.00',
    true,
  ]);
  assert.deepEqual(await resultOf(loser), [
    '9000000',
    '-1000000',
    '-10.00',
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
  assert.deepEqual(await resultOf(legacy), ['10000000', '0', '0.00', true]);
  for (const who of [absent, bystander]) {
    assert.equal(await entryCount('it_s1', who), 0, 'no invented 0% result');
    assert.deepEqual(await resultsOf(who), [[], []]);
  }
  assert.equal(finals[0].userId, winner.userId);
  assert.deepEqual(
    finals.map((entry) => entry.finalRank),
    finals.map((_, index) => index + 1),
  );
  const settledRow = await db.generalSeason.findUniqueOrThrow({
    where: { id: 'it_s1' },
  });
  assert.equal(settledRow.rankedCount, finals.length);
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
  // The running season's id and state are what they were; what tells a
  // client that a past season was settled is this.
  view = await current(holder);
  assert.deepEqual(
    [view.state, view.season!.id, view.latestSettled, view.previous!.state],
    [
      'active',
      'it_s2',
      { seasonId: 'it_s1', settledAt: settledRow.settledAt!.toISOString() },
      'settled',
    ],
  );
  assert.deepEqual(
    view.previous!.result,
    (await seasons.getResults(holder.userId)).data.results[0],
  );
  assert.equal((await current(absent)).previous!.state, 'not_entered');
  // The new member who never entered held nothing up, and now has only the
  // running season to enter.
  view = await current(bystander);
  assert.deepEqual(
    [view.season!.id, view.me!.state, view.previous!.state],
    ['it_s2', 'entry_required', 'not_entered'],
  );
  pass('final results use only what happened between the entry and the end');

  // ---- Season 2: only those who chose are in, from their own moment.
  await quoteNow();
  for (const who of [quiet, holder, broke, absent])
    await enterAt(who, 'it_s2', 'carry_over', ago(40));
  assert.deepEqual(await baselineOf(holder, 'it_s2'), [
    'carry_over',
    '10550000',
  ]);
  // What season 1 never saw is not a result of season 2 either.
  assert.deepEqual(await baselineOf(absent, 'it_s2'), [
    'carry_over',
    '40000000',
  ]);
  assert.deepEqual(await baselineOf(chooser, 'it_s2'), [
    'transition_reset',
    '10000000',
  ]);
  assert.equal(await entryCount('it_s2', edge), 0);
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
  for (const who of [broke, chooser])
    assert.equal(
      (await current(who)).reset!.remaining,
      1,
      'a new season brings a new free reset; the entry reset spent none',
    );
  await cycle.run();
  const live = (await seasons.getRanking(quiet.userId)).data;
  assert.equal(live.season!.id, 'it_s2');
  assert.deepEqual(
    (live.rankings as Array<{ returnRate: string }>).map((row) =>
      D(row.returnRate).toFixed(2),
    ),
    Array.from({ length: 7 }, () => '0.00'),
    'everyone starts at 0%',
  );
  pass('the next season holds only its own participants, all from 0%');

  // ---- Nothing about a finished season ever changes again.
  const frozenRows = () =>
    db.generalSeasonEntry
      .findMany({
        where: { generalSeasonId: 'it_s1' },
        orderBy: { id: 'asc' },
      })
      .then((rows) => JSON.stringify(rows));
  const frozen = await frozenRows();
  await move(quiet, 123_456, ago(100)); // A late, back-dated ledger row.
  await cycle.run();
  await worker().tick();
  await ranking.refresh('it_s1');
  assert.equal(await ranking.finalize('it_s1'), null);
  await refuses(
    enter(edge, 'it_s1', 'reset'),
    'GENERAL_SEASON_ALREADY_ENTERED',
  );
  await refuses(
    enter(absent, 'it_s1', 'carry_over'),
    'GENERAL_SEASON_ENTRY_UNAVAILABLE',
  );
  await assert.rejects(
    db.generalSeasonEntry.updateMany({
      where: { generalSeasonId: 'it_s1' },
      data: { finalRank: 1 },
    }),
  );
  assert.equal((await frozenRows()) === frozen, true);
  pass('a settled season is immutable, in the code and in the database');

  // ---- Season 2 ends with no next season: it settles, nothing opens.
  const lost = await crypto(); // Never had a price.
  const stuck = await member(ago(55));
  const hopeless = await member(ago(55));
  for (const who of [stuck, hopeless])
    await enterAt(who, 'it_s2', 'carry_over', ago(55));
  await move(stuck, 1_000, ago(54), 'crypto_spot', 'USD');
  await fill(stuck, lost, 'buy', 10, 10, ago(53));
  await move(hopeless, 1_000, ago(54), 'crypto_spot', 'USD');
  const other = await crypto();
  await fill(hopeless, other, 'buy', 10, 10, ago(53));
  const T2 = ago(20);
  await usdKrw('1300', ago(20, -1_000));
  await quoted(coin, '150', ago(20, -1_000));
  const s2Apply = [
    ...applyBase,
    '--confirm',
    `${target.hostname}:${target.port}/${target.pathname.slice(1)}/it_s2`,
  ];
  const exclude = (who: Member) =>
    cli(
      'exclude-entry',
      '--id',
      'it_s2',
      '--account',
      who.accountId,
      '--reason',
      '가격 증거 없음',
      ...s2Apply,
    );
  await refuses(exclude(quiet), /종료되고 정산 전인/);
  await db.generalSeason.update({
    where: { id: 'it_s2' },
    data: { endAt: T2 },
  });
  assert.deepEqual(
    [(await current(quiet)).state, (await current(quiet)).me!.reason],
    ['settling', 'SEASON_SETTLING'],
  );
  assert.deepEqual(await resultsOf(quiet), [['it_s1'], ['it_s2']]);
  await mayTrade(edge); // No season runs: nobody has to choose anything.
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
  await refuses(exclude(quiet), /기다리고 있지 않습니다/);
  const pin = (id: string, boundary: Date, ref: string) =>
    cli(
      'pin-price',
      '--id',
      id,
      '--boundary-at',
      boundary.toISOString(),
      '--kind',
      'asset',
      '--ref',
      ref,
      '--price',
      '12.5',
      '--effective-at',
      new Date(boundary.getTime() - MINUTE).toISOString(),
      '--source',
      '거래소 종가 확인',
      ...applyBase,
      '--confirm',
      `${target.hostname}:${target.port}/${target.pathname.slice(1)}/${id}`,
    );
  await refuses(pin('it_s2', T0, lost), /종료 시각이 아닙니다/);
  await pin('it_s2', T2, lost);
  await exclude(hopeless);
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
    [
      view.state,
      view.season,
      view.entry,
      view.reset,
      view.previous,
      view.latestSettled!.seasonId,
      view.adFundingClosed,
    ],
    ['inactive', null, null, null, null, 'it_s2', true],
  );
  assert.deepEqual(await resultsOf(winner), [['it_s2', 'it_s1'], []]);
  assert.deepEqual(await resultsOf(edge), [['it_s1'], []]);
  pass('no next season: the last one settles and nothing opens by itself');

  // ---- A worker that missed whole seasons: one waits for a price, the next
  // had no participant at all, only a member who opened an account during it,
  // a third is running.
  const unknown = await crypto();
  const late = await member(ago(14, -30_000));
  await season('it_s3', ago(15), ago(-60));
  await enterAt(late, 'it_s3', 'carry_over', ago(14, -30_000));
  await db.generalSeason.update({
    where: { id: 'it_s3' },
    data: { endAt: ago(12) },
  });
  await move(late, 1_000, ago(14), 'crypto_spot', 'USD');
  await fill(late, unknown, 'buy', 10, 10, ago(13));
  await usdKrw('1300', ago(12, -1_000));
  await member(ago(11));
  await season('it_s4', ago(12), ago(9));
  await season('it_s5', ago(9), ago(-60));
  for (const id of ['it_s3', 'it_s4', 'it_s5']) await oldChoice(id, quiet);
  result = await cycle.run();
  assert.deepEqual(
    [result.ended, result.started, result.settledSeasons],
    [['it_s3', 'it_s4'], ['it_s5'], ['it_s4']],
    JSON.stringify(result),
  );
  assert.equal(
    (await db.generalSeason.findUniqueOrThrow({ where: { id: 'it_s4' } }))
      .rankedCount,
    0,
  );
  view = await current(late);
  assert.deepEqual(
    [
      view.latestSettled!.seasonId,
      view.previous!.season.id,
      view.previous!.state,
      view.entry!.resetReason,
    ],
    ['it_s4', 'it_s4', 'not_entered', 'PREVIOUS_SEASON_PENDING'],
  );
  assert.deepEqual(await resultsOf(late), [[], ['it_s3']]);
  await refuses(
    enter(late, 'it_s5', 'reset'),
    'GENERAL_SEASON_ENTRY_UNAVAILABLE',
  );
  await pin('it_s3', ago(12), unknown);
  // Its owner does not wait for the worker.
  await boundaries.closeAccountSeasons(late.accountId, new Date());
  assert.equal((await current(late)).entry!.resetAvailable, true);
  result = await cycle.run();
  assert.deepEqual(result.settledSeasons, ['it_s3']);
  view = await current(quiet);
  assert.deepEqual(
    [view.season!.id, view.latestSettled!.seasonId],
    ['it_s5', 'it_s3'],
    'an older season settled later is still noticed',
  );
  assert.deepEqual(await resultsOf(late), [['it_s3'], []]);
  assert.equal(
    (await entryOf('it_s3', late)).closingTotalKrw!.toFixed(0),
    '11332500',
  );
  assert.equal(
    await db.generalAccountReset.count({
      where: { tradingAccountId: quiet.accountId },
    }),
    0,
  );
  assert.equal(await entryCount('it_s5'), 0);
  pass('missed, empty and late seasons settle on their own; nobody is reset');

  // ---- Deleting a member removes their season rows and nobody else's.
  const others = await db.generalSeasonEntry.count({
    where: { userId: { not: chooser.userId } },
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
  assert.deepEqual(
    [
      await db.generalSeasonEntry.count({ where: { userId: chooser.userId } }),
      await db.generalSeasonChoice.count({ where: { userId: chooser.userId } }),
      await db.generalSeasonEntry.count(),
    ],
    [0, 0, others],
  );
  pass('account deletion removes the member’s season rows');

  // ---- Season mode never noticed.
  assert.equal(await seasonModeState(specialAccount.id), specialBefore);
  await assertGeneralSeasonEntered(db, {
    id: specialAccount.id,
    mode: 'season',
  });
  pass('season mode is byte-identical after five general seasons');

  await development();
  await finalRankingRule();
  console.log(`General season PostgreSQL PASS (${checks} checks)`);
}

/** Moves one season's reset and everything it wrote to a chosen instant. */
async function backdateReset(who: Member, seasonId: string, at: Date) {
  const { id, resetAt } = await db.generalAccountReset.findFirstOrThrow({
    where: { tradingAccountId: who.accountId, generalSeasonId: seasonId },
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
    where: { tradingAccountId: who.accountId, generalSeasonId: seasonId },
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
  const options = { minutes: 10, seasons: 3, lead: 2 };
  await assert.rejects(createDevelopmentSeasons(db, options), /it_s5/);
  await db.generalSeason.update({
    where: { id: 'it_s5' },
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

/** §5. The final-ranking rule: 3 instruments with 5% of the baseline each. */
async function finalRankingRule() {
  const id = 'it_rule';
  await usdKrw('1300', ago(10));
  const fx = (await usdKrw('1300', ago(8, -1_000))).id;
  const coins = [await crypto(), await crypto(), await crypto()];
  for (const coin of coins) await quoted(coin, '100', ago(10));
  const now = async () => {
    for (const coin of coins) await quoted(coin, '100', new Date());
    await usdKrw('1300', new Date());
  };
  // 10,000,000 KRW + 3,000 USD × 1300 = 13,900,000: 5% is 695,000 KRW,
  // which 600 USD (780,000) passes and 500 USD (650,000) does not.
  const names = [
    'buyer',
    'short',
    'carrier',
    'mixer',
    'reset',
    'idle',
  ] as const;
  const who = Object.fromEntries(
    await Promise.all(
      names.map(async (name) => {
        const each = await member();
        await move(each, 3_000, ago(20), 'crypto_spot', 'USD');
        return [name, each] as const;
      }),
    ),
  ) as Record<(typeof names)[number], Member>;
  const buy = (name: keyof typeof who, coin: number, usd: number, at: Date) =>
    fill(who[name], coins[coin], 'buy', usd / 100, 100, at, fx);
  for (const coin of [0, 1, 2]) await buy('carrier', coin, 600, ago(9));
  await buy('mixer', 0, 300, ago(9));
  await season(id, ago(8), ago(-60), true);
  assert.deepEqual((await cycle.run()).started, [id]);
  await now();
  for (const name of names) await enterAt(who[name], id, 'carry_over', ago(7));
  const carried = (await entryOf(id, who.carrier)).carriedInvestmentsJson;
  assert.deepEqual(
    carried,
    Object.fromEntries(
      coins.map((coin) => [`spot:${coin}`, '780000.00000000']),
    ),
    'what was carried in, at the value the baseline was taken at',
  );

  for (const coin of [0, 1, 2]) {
    await buy('buyer', coin, 200, ago(6));
    await buy('buyer', coin, 400, ago(5));
    await buy('reset', coin, 600, ago(5));
    await buy('short', coin, coin === 2 ? 500 : 600, ago(5));
  }
  // Selling a carried holding takes nothing back.
  await fill(who.carrier, coins[0], 'sell', 6, 100, ago(5), fx);
  await buy('mixer', 0, 300, ago(5)); // 300 carried + 300 bought.
  await buy('mixer', 1, 600, ago(5));
  await futuresEntry(who.mixer, coins[1], fx, ago(5)); // The same coin's contract.
  // Whoever starts over in the season keeps only what they buy afterwards.
  await now();
  await resets.reset(who.reset.userId, who.reset.accountId, {
    seasonId: id,
    idempotencyKey: randomUUID(),
  });
  await backdateReset(who.reset, id, ago(3));

  await now();
  await ranking.refresh(id);
  assert.equal(
    (await seasons.getRanking(who.idle.userId)).data.rankings.length,
    names.length,
    'the live ranking still holds everyone',
  );
  const verdict = async (name: keyof typeof who) => {
    const { data } = await seasons.getQualification(who[name].userId, {
      seasonId: id,
    });
    return `${data.basis}:${data.tradedInstrumentCount}:${data.qualified}`;
  };
  const verdicts = () => Promise.all(names.map(verdict));
  const counted = [
    '3:true',
    '2:false',
    '3:true',
    '3:true',
    '0:false',
    '0:false',
  ];
  assert.deepEqual(
    await verdicts(),
    counted.map((each) => `provisional:${each}`),
  );
  await assert.rejects(
    db.generalSeason.update({
      where: { id },
      data: { finalRankingMinInstruments: 1 },
    }),
    /fixed once the season has started/,
  );

  for (const coin of coins) await quoted(coin, '100', ago(2, -1_000));
  await usdKrw('1300', ago(2, -1_000));
  await db.generalSeason.update({ where: { id }, data: { endAt: ago(2) } });
  assert.deepEqual((await cycle.run()).settledSeasons, [id]);
  assert.deepEqual(
    await verdicts(),
    counted.map((each) => `final:${each}`),
  );
  const row = await db.generalSeason.findUniqueOrThrow({ where: { id } });
  assert.equal(row.rankedCount, 3, 'N is who met the rule');
  for (const name of names) {
    const entry = await entryOf(id, who[name]);
    const qualified = ['buyer', 'carrier', 'mixer'].includes(name);
    assert.deepEqual(
      [
        entry.finalQualified,
        entry.finalRank !== null,
        entry.finalTier !== null,
        entry.closingTotalKrw !== null && entry.finalPnlKrw !== null,
      ],
      [qualified, qualified, qualified, true],
      name,
    );
  }
  const [result] = (await seasons.getResults(who.short.userId)).data.results;
  assert.deepEqual(
    [result.rank, result.tier, result.finalQualified, result.participantCount],
    [null, null, false, 3],
  );
  const mine = (
    await seasons.getRanking(who.short.userId, { seasonId: id, anchor: 'me' })
  ).data.myRanking;
  assert.equal('reason' in mine && mine.reason, 'FINAL_RANKING_NOT_QUALIFIED');

  // Nobody met it: a normal settlement with an empty final ranking.
  await season('it_none', ago(2), ago(-60), true);
  await cycle.run();
  await now();
  await enterAt(who.idle, 'it_none', 'carry_over', ago(1.6));
  // An end is settled a minute after it, at the earliest.
  await usdKrw('1300', ago(1.2, -1_000));
  await db.generalSeason.update({
    where: { id: 'it_none' },
    data: { endAt: ago(1.2) },
  });
  assert.deepEqual((await cycle.run()).settledSeasons, ['it_none']);
  const none = (
    await seasons.getRanking(who.idle.userId, { seasonId: 'it_none' })
  ).data;
  assert.deepEqual(
    [none.state, 'reason' in none && none.reason, none.rankings.length],
    ['unavailable', 'NO_QUALIFIED_PARTICIPANTS', 0],
  );
  pass('the final-ranking rule: carried, bought, sold, reset, short, nobody');
}

/** A closed Futures lifetime of 600 USD at 20x; its executions must pin USD/KRW. */
async function futuresEntry(
  who: Member,
  assetId: string,
  fxRateSnapshotId: string,
  at: Date,
) {
  const { id: instrumentId } = await db.futuresInstrument.create({
    data: { underlyingAssetId: assetId },
  });
  const { symbol } = await db.asset.findUniqueOrThrow({
    where: { id: assetId },
  });
  const last = await db.futuresLastPriceSnapshot.create({
    data: {
      instrumentId,
      symbol,
      source: 'binance_usdm_agg_trade_ws',
      price: '100',
      effectiveAt: at,
      capturedAt: at,
    },
  });
  const shared = {
    tradingAccountId: who.accountId,
    instrumentId,
    direction: 'long',
    marginMode: 'isolated',
    leverage: 20,
  } as const;
  const position = await db.futuresPosition.create({
    data: {
      ...shared,
      status: 'closed',
      quantity: '0',
      averageEntryPrice: '100',
      entryNotional: '0',
      isolatedMargin: '0',
      closedAt: at,
    },
  });
  const execution = (operation: 'open' | 'close', fx: string | null) =>
    db.futuresExecution.create({
      data: {
        ...shared,
        positionId: position.id,
        operation,
        quantity: '6',
        executionPrice: '100',
        lastPriceSnapshotId: last.id,
        priceSourceType: 'provider_api',
        priceSourceName: last.source,
        priceEffectiveAt: last.effectiveAt,
        priceCapturedAt: last.capturedAt,
        notional: '600',
        feeRate: '0.001',
        feeAmount: '0',
        realizedPnl: '0',
        positionQuantityAfter: operation === 'open' ? '6' : '0',
        averageEntryPriceAfter: '100',
        isolatedMarginAfter: operation === 'open' ? '30' : '0',
        executedAt: at,
        fxRateSnapshotId: fx,
      },
    });
  await assert.rejects(execution('open', null), /requires USD\/KRW evidence/);
  await execution('open', fxRateSnapshotId);
  await execution('close', fxRateSnapshotId);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
