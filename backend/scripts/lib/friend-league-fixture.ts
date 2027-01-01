import { tradingSessions } from '../../test/support/trading-session-fixture';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { HttpException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '../../src/generated/prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import { RedisService } from '../../src/redis/redis.service';
import { GeneralAccountsService } from '../../src/trading-accounts/general-accounts.service';
import { TradingAccountAccessService } from '../../src/trading-accounts/trading-account-access.service';
import { PortfolioValuationService } from '../../src/portfolio/portfolio-valuation.service';
import { GeneralExternalFundingService } from '../../src/portfolio/general-external-funding.service';
import { GeneralAccountPerformanceService } from '../../src/portfolio/general-account-performance.service';
import { OrdersService } from '../../src/orders/orders.service';
import { OrderReservationService } from '../../src/orders/order-reservation.service';
import { LimitOrderCreateService } from '../../src/orders/limit-order-create.service';
import { LimitOrderCancelService } from '../../src/orders/limit-order-cancel.service';
import { ProfileImageStorageService } from '../../src/auth/profile-image-storage.service';
import { COMMUNITY_RULES_VERSION } from '../../src/community/community.policy';
import { CommunityPhotoCleanupService } from '../../src/community/community-photo-cleanup.service';
import { CompletedTradesService } from '../../src/completed-trades/completed-trades.service';
import { LeagueChatReadService } from '../../src/friend-leagues/chat-read.service';
import { LeagueChatWriteService } from '../../src/friend-leagues/chat-write.service';
import { LeagueEpochRepairService } from '../../src/friend-leagues/league-epoch-repair.service';
import { LeagueEventsService } from '../../src/friend-leagues/league-events.service';
import { LeagueIndexService } from '../../src/friend-leagues/league-index.service';
import { LeagueInviteService } from '../../src/friend-leagues/league-invite.service';
import { LeagueMembershipService } from '../../src/friend-leagues/league-membership.service';
import { LeagueReadService } from '../../src/friend-leagues/league-read.service';
import { LeagueRoundService } from '../../src/friend-leagues/league-round.service';
import { LeagueStandingsService } from '../../src/friend-leagues/league-standings.service';
import { FriendsService } from '../../src/friends/friends.service';

/**
 * Members, accounts and trades for the friend-league PostgreSQL runners, made
 * through the product's own services. Each runner needs its own empty database.
 */
const target = new URL(process.env.DATABASE_URL ?? 'http://invalid');
if (
  process.env.NODE_ENV !== 'test' ||
  process.env.FRIEND_LEAGUE_DB_INTEGRATION !== '1' ||
  !['127.0.0.1', 'localhost'].includes(target.hostname) ||
  !target.pathname.endsWith('_test')
)
  throw new Error(
    'Explicit opt-in and a local disposable test database are required.',
  );
process.env.GENERAL_TRADE_FEE_RATE = '0.001000';

export const D = (value: Prisma.Decimal | string | number) =>
  new Prisma.Decimal(value);
export const db = new PrismaService();
export const access = new TradingAccountAccessService(db);
export const valuation = new PortfolioValuationService(db);
export const performance = new GeneralAccountPerformanceService(
  db,
  valuation,
  new GeneralExternalFundingService(db),
);
const opens = new GeneralAccountsService(db, performance);
const reservation = new OrderReservationService();
export const cancelOrders = new LimitOrderCancelService(db, reservation);
export const orders = new OrdersService(
  db,
  undefined,
  new LimitOrderCreateService(db, reservation),
  cancelOrders,
  access,
  performance,
);

export const events = new LeagueEventsService(new RedisService());
/** Every event the services published, oldest first. */
export const published: unknown[] = [];
events.subscribe((event) => published.push(event));

/** Accounts valued since the last look: one league pass values each once. */
export const valuedAccounts: string[] = [];
class CountedValuation extends PortfolioValuationService {
  override calculateTradingAccountValuation(
    ...args: Parameters<
      PortfolioValuationService['calculateTradingAccountValuation']
    >
  ) {
    valuedAccounts.push(args[0]);
    return super.calculateTradingAccountValuation(...args);
  }
}
export const index = new LeagueIndexService(
  db,
  new CountedValuation(db),
  performance,
);
export const repair = new LeagueEpochRepairService(db);
export const standings = new LeagueStandingsService(db, index, repair, events);
export const rounds = new LeagueRoundService(db, index, repair, events);
export const membership = new LeagueMembershipService(
  db,
  index,
  standings,
  events,
);
export const storage = new ProfileImageStorageService(new ConfigService());
export const chatReads = new LeagueChatReadService(db, storage);
export const trades = new CompletedTradesService(db, access);
export const chatWrites = new LeagueChatWriteService(
  db,
  chatReads,
  events,
  new CommunityPhotoCleanupService(db, storage),
  storage,
  trades,
);
/** Photos kept in memory instead of the object storage. */
export const objects = new Set<string>();
export const memoryStorage = {
  isConfigured: () => true,
  publicUrl: (key: string) => `https://cdn.test/${key}`,
  managedKey: () => null,
  upload: (key: string) => {
    objects.add(key);
    return Promise.resolve();
  },
  delete: (key: string) => {
    objects.delete(key);
    return Promise.resolve();
  },
} as unknown as ProfileImageStorageService;
export const photoCleanups = new CommunityPhotoCleanupService(
  db,
  memoryStorage,
);
export const photoWrites = new LeagueChatWriteService(
  db,
  new LeagueChatReadService(db, memoryStorage),
  events,
  photoCleanups,
  memoryStorage,
  trades,
);
export const reads = new LeagueReadService(db, chatReads);
export const invites = new LeagueInviteService(db, membership);
export const friends = new FriendsService(db);

let checks = 0;
export function pass(label: string) {
  checks += 1;
  console.log(`PASS FriendLeague ${label}`);
}
export const passed = () => checks;

export function codeOf(error: unknown): string {
  if (!(error instanceof HttpException)) return `NOT_HTTP ${String(error)}`;
  return (
    (error.getResponse() as { error?: { code?: string } }).error?.code ?? ''
  );
}
export async function refuses(work: Promise<unknown>, expected: string) {
  let observed = 'RESOLVED';
  try {
    await work;
  } catch (error) {
    observed = codeOf(error);
  }
  assert.equal(observed, expected);
}

export type Member = {
  userId: string;
  nickname: string;
  accountId: string;
  /** This member's own stock: its price moves nobody else's return. */
  assetId: string;
};

let memberNumber = 0;
export async function user(nickname = `멤버${++memberNumber}`) {
  const row = await db.user.create({
    data: {
      email: `${randomUUID()}@league.example`,
      nickname: `${nickname}-${randomUUID().slice(0, 4)}`,
      passwordHash: 'test-only',
    },
    select: { id: true, nickname: true },
  });
  return row;
}

export async function openAccount(
  userId: string,
  mode: 'general' | 'beginner' = 'general',
) {
  const opened = await (mode === 'general'
    ? opens.openGeneralAccount(userId)
    : opens.openBeginnerAccount(userId));
  return opened.data.account.id;
}

export async function member(
  nickname?: string,
  mode: 'general' | 'beginner' = 'general',
): Promise<Member> {
  const { id: userId, nickname: name } = await user(nickname);
  const accountId = await openAccount(userId, mode);
  const asset = await db.asset.create({
    data: {
      symbol: `FL${randomUUID().replaceAll('-', '').slice(0, 12)}`,
      name: 'friend league fixture',
      market: 'KRX',
      assetType: 'domestic_stock',
      currencyCode: 'KRW',
      priceCurrency: 'KRW',
      settlementCurrency: 'KRW',
      isActive: true,
    },
    select: { id: true },
  });
  return { userId, nickname: name, accountId, assetId: asset.id };
}

export async function price(assetId: string, value: Prisma.Decimal | string) {
  const at = new Date();
  tradingSessions.set(at);
  await db.assetPriceSnapshot.create({
    data: {
      assetId,
      price: value,
      currencyCode: 'KRW',
      sourceType: 'provider_api',
      sourceName: 'koscom_krx_realtime_price',
      effectiveAt: at,
      capturedAt: at,
    },
  });
}

/** No usable price of the member's stock remains: the account cannot be
 * valued. (Fills reference the rows, so they stay.) */
export async function losePrice(who: Member) {
  await db.assetPriceSnapshot.updateMany({
    where: { assetId: who.assetId },
    data: { sourceName: 'unusable_fixture' },
  });
}

export async function trade(
  who: Member,
  side: 'buy' | 'sell',
  quantity: string,
) {
  const request = {
    assetId: who.assetId,
    side,
    orderType: 'market',
    quantity,
  };
  const quote = await orders.quoteOrderForTradingAccount(
    who.userId,
    who.accountId,
    request,
  );
  const result = await orders.createOrderForTradingAccount(
    who.userId,
    who.accountId,
    {
      ...request,
      quoteId: quote.data.quoteId,
      idempotencyKey: randomUUID(),
    },
  );
  return result.data.order.orderId;
}

/** Holds 100 shares bought at 70,000: 7,000,000 of the 10,000,000. */
export async function invest(who: Member) {
  await price(who.assetId, '70000');
  await trade(who, 'buy', '100');
}

/** Moves the member's stock so the whole account is worth exactly `total`. */
export async function worth(who: Member, total: string | number) {
  const [cash, position] = await Promise.all([
    db.cashWallet.aggregate({
      where: { tradingAccountId: who.accountId, currencyCode: 'KRW' },
      _sum: { balanceAmount: true },
    }),
    db.position.findFirstOrThrow({
      where: {
        tradingAccountId: who.accountId,
        assetId: who.assetId,
        quantity: { gt: 0 },
      },
      select: { quantity: true },
    }),
  ]);
  await price(
    who.assetId,
    D(total).sub(cash._sum.balanceAmount!).div(position.quantity),
  );
}

export const admitted = () => Promise.resolve();
export const join = (
  who: Member,
  leagueId: string,
  accountId = who.accountId,
) =>
  membership.join({
    userId: who.userId,
    leagueId,
    tradingAccountId: accountId,
    admit: admitted,
  });

export async function createLeague(owner: Member, name = '주식 처음방') {
  const { leagueId } = await membership.create(owner.userId, {
    name,
    tradingAccountId: owner.accountId,
    clientRequestId: randomUUID(),
  });
  return leagueId;
}

export const runningRound = (leagueId: string) =>
  db.friendLeagueRound.findFirstOrThrow({
    where: { leagueId, status: 'running' },
  });

export const entryOf = (roundId: string, who: Pick<Member, 'userId'>) =>
  db.friendLeagueEntry.findUniqueOrThrow({
    where: { roundId_userId: { roundId, userId: who.userId } },
  });

/** Moves a running round `ms` into the past, everything in it included. */
export async function shiftRound(roundId: string, ms: number) {
  const by = `${ms} milliseconds`;
  await db.$executeRaw`
    UPDATE friend_league_rounds SET start_at = start_at - ${by}::interval,
      end_at = end_at - ${by}::interval,
      ranking_captured_at = ranking_captured_at - ${by}::interval
    WHERE id = ${roundId}`;
  await db.$executeRaw`
    UPDATE friend_league_entries SET started_at = started_at - ${by}::interval,
      first_traded_at = first_traded_at - ${by}::interval
    WHERE round_id = ${roundId}`;
}

/** Makes the running round of a league end `ms` ago. */
export async function endRound(leagueId: string, ms = 61_000) {
  const round = await runningRound(leagueId);
  await shiftRound(round.id, round.endAt.getTime() - (Date.now() - ms));
  return db.friendLeagueRound.findUniqueOrThrow({ where: { id: round.id } });
}

/** The next refresh is due now. */
export async function refresh(...leagueIds: string[]) {
  const running = await db.friendLeagueRound.findMany({
    where: { leagueId: { in: leagueIds }, status: 'running' },
    select: { id: true },
  });
  return standings.refresh({ roundIds: running.map((round) => round.id) });
}

export async function befriend(
  a: Pick<Member, 'userId'>,
  b: Pick<Member, 'userId'>,
) {
  const { data } = await friends.request(a.userId, { userId: b.userId });
  await friends.respond(b.userId, data.requestId, true);
}

/** The community rules every chat member accepted. */
export async function agree(...who: Array<Pick<Member, 'userId'>>) {
  await db.communityRuleConsent.createMany({
    data: who.map(({ userId }) => ({
      userId,
      rulesVersion: COMMUNITY_RULES_VERSION,
      acceptedAt: new Date(),
    })),
    skipDuplicates: true,
  });
}

export const say = async (
  who: Pick<Member, 'userId'>,
  leagueId: string,
  body: string,
) =>
  (
    await chatWrites.sendText(who.userId, leagueId, {
      clientRequestId: randomUUID(),
      body,
    })
  ).message;

const jpeg = readFileSync(
  resolve(__dirname, '../../test/fixtures/profile-image.jpg'),
);
export const sendPhoto = async (
  who: Pick<Member, 'userId'>,
  leagueId: string,
  count = 1,
) =>
  (
    await photoWrites.sendPhotos(
      who.userId,
      leagueId,
      JSON.stringify({ clientRequestId: randomUUID() }),
      Array.from({ length: count }, () => ({
        buffer: jpeg,
        size: jpeg.length,
        mimetype: 'image/jpeg',
      })),
    )
  ).message;

/** A league of `size` members who may write in its chat; the first owns it. */
export async function room(size = 3, name?: string) {
  const members: Member[] = [];
  for (let index = 0; index < size; index += 1) members.push(await member());
  await agree(...members);
  const leagueId = await createLeague(members[0], name);
  for (const other of members.slice(1)) await join(other, leagueId);
  return { leagueId, members };
}

export const memberIdOf = async (
  leagueId: string,
  who: Pick<Member, 'userId'>,
) =>
  (
    await db.friendLeagueMember.findUniqueOrThrow({
      where: { leagueId_userId: { leagueId, userId: who.userId } },
      select: { id: true },
    })
  ).id;

export const systemLines = async (leagueId: string) =>
  (
    await db.friendLeagueMessage.findMany({
      where: { leagueId, kind: 'system' },
      orderBy: { seq: 'asc' },
      select: { systemEvent: true },
    })
  ).map((row) => row.systemEvent);

/**
 * Runs the parts in order, or only those named in `FRIEND_LEAGUE_ONLY`. A
 * WSL clock jumps back by a second now and then: an order is then older than
 * the joining before it, and a check fails that is right on a steady clock.
 */
export async function finish(parts: Record<string, () => Promise<unknown>>) {
  const only = (process.env.FRIEND_LEAGUE_ONLY || null)?.split(',');
  const offset = () => Date.now() - process.uptime() * 1000;
  const started = offset();
  let earliest = started;
  const clock = setInterval(() => {
    earliest = Math.min(earliest, offset());
  }, 20);
  try {
    await db.$connect();
    for (const [name, part] of Object.entries(parts))
      if (!only || only.includes(name)) await part();
    assert.equal(checks > 0, true, 'no part has one of these names');
    console.log(`Friend league integration: ${checks} checks passed`);
  } catch (error) {
    console.error(error);
    const back = Math.round(started - Math.min(earliest, offset()));
    if (back > 100)
      console.error(
        `The system clock went back ${back} ms during this run. Run it again.`,
      );
    process.exitCode = 1;
  } finally {
    clearInterval(clock);
    await db.$disconnect();
  }
}
