import {
  access,
  agree,
  cancelOrders,
  createLeague,
  D,
  db,
  endRound,
  entryOf,
  finish,
  index,
  invest,
  join,
  losePrice,
  type Member,
  member,
  membership,
  openAccount,
  pass,
  performance,
  price,
  reads,
  refresh,
  refuses,
  repair,
  rounds,
  runningRound,
  say,
  shiftRound,
  standings,
  systemLines,
  trade,
  valuation,
  valuedAccounts,
  worth,
} from './lib/friend-league-fixture';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '../src/generated/prisma/client';
import {
  AdRewardVerificationRegistry,
  type AdRewardVerifier,
} from '../src/ad-rewards/ad-reward-verifier';
import { AdRewardService } from '../src/ad-rewards/ad-reward.service';
import { GeneralAccountResetService } from '../src/ad-rewards/general-account-reset.service';
import { LeagueReportService } from '../src/friend-leagues/league-report.service';
import {
  appendSystemLines,
  lockLeague,
  lockRunningRound,
} from '../src/friend-leagues/league-store';
import { BoundaryPriceService } from '../src/general-seasons/boundary-price.service';
import { GeneralSeasonEntryService } from '../src/general-seasons/general-season-entry.service';
import { GeneralSeasonResetService } from '../src/general-seasons/general-season-reset.service';
import { GeneralSeasonResetWriter } from '../src/general-seasons/general-season-reset.writer';
import { SeasonBoundaryService } from '../src/general-seasons/season-boundary.service';
import { SeasonRankingService } from '../src/general-seasons/season-ranking.service';

/**
 * Friend leagues on actual PostgreSQL: starting values, returns, the three
 * resets, ad rewards, the five-minute refresh, daily records, ends, pauses,
 * the owner's powers and concurrent joins (docs/friend-league-contract.md §3-7).
 * Trades, valuations and resets run through the product's own services.
 */
const PROVIDER = 'league-test';
Object.assign(process.env, {
  AD_REWARD_ENABLED: 'true',
  AD_REWARD_PROVIDER: PROVIDER,
  AD_REWARD_AMOUNT_KRW: '5000000',
  AD_REWARD_DAILY_MAX_COUNT: '50',
  AD_REWARD_DAILY_MAX_AMOUNT_KRW: '250000000',
  AD_REWARD_COOLDOWN_SECONDS: '0',
  AD_REWARD_DAY_TIME_ZONE: 'Asia/Seoul',
});
const verifier: AdRewardVerifier = {
  provider: PROVIDER,
  verify: (request) =>
    Promise.resolve({
      ok: true,
      provider: PROVIDER,
      purpose: request.expectedPurpose,
      providerEventId: request.proof,
      occurredAt: new Date(),
      metadata: { source: 'fake' },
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
const boundaries = new SeasonBoundaryService(
  db,
  new BoundaryPriceService(db, valuation),
);
const writer = new GeneralSeasonResetWriter(
  performance,
  valuation,
  cancelOrders,
);
const seasonEntries = new GeneralSeasonEntryService(
  db,
  access,
  valuation,
  boundaries,
  writer,
);
const seasonResets = new GeneralSeasonResetService(
  db,
  access,
  writer,
  new SeasonRankingService(db, valuation),
);

const adCommand = () => ({
  provider: PROVIDER,
  proof: `evt-${randomUUID()}`,
  idempotencyKey: randomUUID(),
});
const rate = (value: Prisma.Decimal | null) => value?.toFixed(2) ?? null;
const rateOf = async (leagueId: string, who: Member) =>
  rate((await entryOf((await runningRound(leagueId)).id, who)).returnRate);
const sellAll = (who: Member) => trade(who, 'sell', '100');

/** Down 40%, reset, up 10%: 0.6 x 1.1 - 1 = -34%. */
async function lossSurvives(
  label: string,
  who: Member,
  reset: () => Promise<unknown>,
) {
  const leagueId = await createLeague(who);
  await invest(who);
  await worth(who, 6_000_000);
  await sellAll(who);
  await refresh(leagueId);
  // Sold everything: 0.1% of the sale is gone too.
  const before = D((await rateOf(leagueId, who))!);
  assert.equal(before.lt('-40') && before.gt('-40.1'), true);
  await reset();
  const entry = await entryOf((await runningRound(leagueId)).id, who);
  assert.equal(entry.epochSequence, 1);
  assert.equal(entry.baseIndex!.toString(), '1');
  assert.equal(entry.lastIndex!.toString(), '1');
  await refresh(leagueId);
  assert.equal(await rateOf(leagueId, who), before.toFixed(2));
  await invest(who);
  await worth(who, 11_000_000);
  await refresh(leagueId);
  const after = before.div(100).add(1).mul('1.1').sub(1).mul(100);
  assert.equal(
    D((await rateOf(leagueId, who))!)
      .sub(after)
      .abs()
      .lte('0.01'),
    true,
  );
  // The reset notice of the app reads the same return from the league list.
  const listed = (await reads.list(who.userId)).leagues;
  assert.equal(
    listed.find((row) => row.leagueId === leagueId)?.returnRate,
    await rateOf(leagueId, who),
  );
  pass(`${label}: the loss before the reset stays (${after.toFixed(2)}%)`);
}

async function startsAndReturns() {
  const [a, b] = [await member('민수'), await member('유진')];
  await invest(a);
  const requestId = randomUUID();
  const body = {
    name: '  주식   처음방 ',
    tradingAccountId: a.accountId,
    clientRequestId: requestId,
  };
  const [first, second] = await Promise.all([
    membership.create(a.userId, body),
    membership.create(a.userId, body),
  ]);
  assert.equal(first.leagueId, second.leagueId);
  assert.equal(Number(first.created) + Number(second.created), 1);
  await refuses(
    membership.create(a.userId, { ...body, name: '다른 이름' }),
    'FRIEND_LEAGUE_IDEMPOTENCY_CONFLICT',
  );
  await refuses(
    membership.create(a.userId, { ...body, name: ' ' }),
    'INVALID_FRIEND_LEAGUE_NAME',
  );
  const { leagueId } = first;
  assert.equal(
    (await db.friendLeague.findUniqueOrThrow({ where: { id: leagueId } })).name,
    '주식 처음방',
  );
  assert.deepEqual(await systemLines(leagueId), ['round_started']);
  pass('one creation per request, with a trimmed name');

  await refuses(
    membership.create(b.userId, {
      ...body,
      clientRequestId: randomUUID(),
    }),
    'FRIEND_LEAGUE_ACCOUNT_NOT_ALLOWED',
  );
  pass("another member's account is refused");

  // Someone joining after a 20% rise starts at 0% all the same.
  await worth(a, 12_000_000);
  await invest(b);
  await worth(b, 12_000_000);
  await join(b, leagueId);
  assert.deepEqual(await systemLines(leagueId), ['round_started', 'joined']);
  await refresh(leagueId);
  const round = await runningRound(leagueId);
  // A held shares before the league; without a trade in it nobody is ranked.
  assert.equal((await entryOf(round.id, a)).currentRank, null);
  assert.equal((await entryOf(round.id, b)).firstTradedAt, null);
  assert.equal(rate((await entryOf(round.id, b)).returnRate), '0.00');
  await trade(b, 'buy', '1');
  await worth(b, 13_200_000);
  await refresh(leagueId);
  const ranked = await entryOf(round.id, b);
  assert.equal(rate(ranked.returnRate), '10.00');
  assert.equal(ranked.currentRank, 1);
  assert.equal((await entryOf(round.id, a)).currentRank, null);
  pass('a mid-round join starts at 0% and only trades rank a member');

  // The league index is the account's own time-weighted factor.
  const at = new Date();
  const live = await performance.resolveLivePerformance({
    account: await db.tradingAccount.findUniqueOrThrow({
      where: { id: b.accountId },
      include: { seasonParticipant: { select: { id: true } } },
    }),
    valuationAt: at,
  });
  const batch = await index.valueMany([a.accountId, b.accountId], at);
  assert.equal(
    batch.get(b.accountId)!.index.toFixed(18),
    live.advance.timeWeightedReturnFactor.toFixed(18),
  );
  pass("the batch index equals the member's own portfolio index");

  // An ad reward is money, not a return.
  const before = await rateOf(leagueId, b);
  await ads.claim(b.userId, b.accountId, adCommand());
  await worth(b, 18_200_000);
  await refresh(leagueId);
  assert.equal(await rateOf(leagueId, b), before);
  pass('an ad reward does not raise the return');

  // Ordering a trade is not enough; exchanging money is not a trade.
  const view = await reads.overview(b.userId, leagueId);
  assert.deepEqual(
    view.standings.map((row) => [row.isMe, row.rank, row.returnRate]),
    [
      [true, 1, '10.00'],
      [false, null, null],
    ],
  );
  const text = JSON.stringify(view);
  for (const secret of [a.userId, a.accountId, a.assetId, '@league.example'])
    assert.equal(text.includes(secret), false);
  assert.equal(view.headline?.kind, 'leading');
  assert.equal(
    (await reads.overview(a.userId, leagueId)).headline?.kind,
    'not_traded',
  );
  const outsider = await member();
  await refuses(
    reads.overview(outsider.userId, leagueId),
    'FRIEND_LEAGUE_NOT_FOUND',
  );
  await refuses(
    reads.overview(outsider.userId, randomUUID()),
    'FRIEND_LEAGUE_NOT_FOUND',
  );
  pass('members see ranks and returns only; outsiders get the same 404');

  // An account worth nothing, or one that cannot be valued, never starts.
  const broke = await member();
  await invest(broke);
  await losePrice(broke);
  await refuses(join(broke, leagueId), 'FRIEND_LEAGUE_ACCOUNT_NOT_VALUED');
  assert.equal(
    await db.friendLeagueMember.count({ where: { userId: broke.userId } }),
    0,
  );
  pass('an account that cannot be valued now is not guessed at 0%');
}

async function resetsKeepLosses() {
  // Before any approved general season the ad-based reset is open.
  const ad = await member();
  await lossSurvives('ad reset', ad, () =>
    adResets.reset(ad.userId, ad.accountId, adCommand()),
  );

  const now = Date.now();
  const season = await db.generalSeason.create({
    data: {
      id: 'it_friend_league',
      name: '통합 테스트',
      status: 'active',
      startAt: new Date(now - 86_400_000),
      endAt: new Date(now + 20 * 86_400_000),
      approvedAt: new Date(now - 86_400_000),
      activatedAt: new Date(now - 86_400_000),
    },
  });
  const enter = (who: Member, choice: 'carry_over' | 'reset') =>
    seasonEntries.enter(who.userId, who.accountId, {
      seasonId: season.id,
      choice,
    });
  const freeReset = (who: Member) =>
    seasonResets.reset(who.userId, who.accountId, {
      seasonId: season.id,
      idempotencyKey: randomUUID(),
    });

  const free = await member();
  await enter(free, 'carry_over');
  await lossSurvives('free season reset', free, () => freeReset(free));

  // Entering with a reset: the trades came before the season started.
  const transition = await member();
  await db.generalSeason.update({
    where: { id: season.id },
    data: { startAt: new Date(now + 3_600_000) },
  });
  const leagueId = await createLeague(transition);
  await invest(transition);
  await worth(transition, 6_000_000);
  await refresh(leagueId);
  assert.equal(await rateOf(leagueId, transition), '-40.00');
  await db.generalSeason.update({
    where: { id: season.id },
    data: { startAt: new Date(now - 86_400_000) },
  });
  await enter(transition, 'reset');
  await refresh(leagueId);
  assert.equal(await rateOf(leagueId, transition), '-40.00');
  await invest(transition);
  await worth(transition, 11_000_000);
  await refresh(leagueId);
  assert.equal(await rateOf(leagueId, transition), '-34.00');
  pass('season entry reset: -40% then +10% is -34%');

  // The assets cannot be valued: the reset goes through, the last stored
  // index closes the epoch.
  const blind = await member();
  await enter(blind, 'carry_over');
  const blindLeague = await createLeague(blind);
  await invest(blind);
  await worth(blind, 6_000_000);
  await refresh(blindLeague);
  await losePrice(blind);
  await freeReset(blind);
  const row = await db.generalAccountReset.findFirstOrThrow({
    where: { tradingAccountId: blind.accountId },
  });
  assert.equal(row.closingTotalAssetKrw, null);
  await refresh(blindLeague);
  assert.equal(await rateOf(blindLeague, blind), '-40.00');
  pass('a reset without a closing total uses the last stored index');

  // The league rows are locked: the reset does not wait for them, and the
  // next refresh rebuilds what it could not write.
  const busy = await member();
  await enter(busy, 'carry_over');
  const busyLeague = await createLeague(busy);
  await invest(busy);
  await worth(busy, 6_000_000);
  await refresh(busyLeague);
  const busyRound = await runningRound(busyLeague);
  const entry = await entryOf(busyRound.id, busy);
  let release!: () => void;
  let locked!: () => void;
  const isLocked = new Promise<void>((resolve) => (locked = resolve));
  const holder = db.$transaction(
    async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM friend_league_entries WHERE id = ${entry.id} FOR UPDATE`;
      locked();
      await new Promise<void>((resolve) => (release = resolve));
    },
    { timeout: 20_000 },
  );
  await isLocked;
  const startedAt = performance_now();
  await freeReset(busy);
  const waited = performance_now() - startedAt;
  assert.equal(waited < 5_000, true);
  release();
  await holder;
  assert.equal((await entryOf(busyRound.id, busy)).epochSequence, 0);
  assert.equal(
    await db.generalAccountReset.count({
      where: { tradingAccountId: busy.accountId },
    }),
    1,
  );
  const repaired = await refresh(busyLeague);
  assert.equal(repaired.repaired, 1);
  await refresh(busyLeague);
  assert.equal(await rateOf(busyLeague, busy), '-40.00');
  assert.equal((await entryOf(busyRound.id, busy)).epochSequence, 1);
  assert.equal(await repair.repair([entry.id]), 0);
  pass('a locked league never holds up a reset; the carry is rebuilt after');
  await db.generalSeason.delete({ where: { id: season.id } }).catch(() => {
    // Entries reference it: it stays, and later members trade outside it.
  });
  await db.generalSeason.updateMany({
    where: { id: season.id },
    data: { status: 'ended', endAt: new Date(), endedAt: new Date() },
  });
}
const performance_now = () => globalThis.performance.now();

async function endsOnce() {
  const [a, b, c, idle] = [
    await member('일등'),
    await member('이등'),
    await member('나간사람'),
    await member('구경꾼'),
  ];
  const leagueId = await createLeague(a, '마감 리그');
  for (const who of [b, c, idle]) await join(who, leagueId);
  for (const who of [a, b, c]) await invest(who);
  await worth(a, 11_000_000);
  await worth(b, 10_500_000);
  await worth(c, 9_000_000);
  await refresh(leagueId);
  await membership.leave(c.userId, leagueId);
  await worth(c, 20_000_000);
  // The last day: yesterday's record had b first.
  await shiftRound((await runningRound(leagueId)).id, 13 * 86_400_000);
  await worth(b, 11_500_000);
  await refresh(leagueId);
  const live = await runningRound(leagueId);
  const day = await db.friendLeagueDailyRecord.findMany({
    where: { roundId: live.id },
    orderBy: { rank: 'asc' },
    select: { rank: true, rankedCount: true, returnRate: true },
  });
  assert.deepEqual(
    day.map((row) => [row.rank, row.rankedCount, row.returnRate.toFixed(2)]),
    [
      [1, 3, '15.00'],
      [2, 3, '10.00'],
      [3, 3, '-10.00'],
    ],
  );
  await refresh(leagueId);
  assert.equal(
    await db.friendLeagueDailyRecord.count({ where: { roundId: live.id } }),
    3,
  );
  pass('one daily record per member and KST day, leavers at their last return');

  await worth(a, 12_000_000);
  const ended = await endRound(leagueId);
  valuedAccounts.length = 0;
  const [firstPass, secondPass] = await Promise.all([
    rounds.run(),
    rounds.run(),
  ]);
  assert.equal(firstPass.failed + secondPass.failed, 0);
  assert.equal(firstPass.rolled + secondPass.rolled, 1);
  await rounds.run();
  const old = await db.friendLeagueRound.findUniqueOrThrow({
    where: { id: ended.id },
    include: { entries: true },
  });
  assert.equal(old.status, 'finalized');
  const next = await runningRound(leagueId);
  assert.equal(next.roundNo, 2);
  assert.equal(next.startAt.getTime(), old.endAt.getTime());
  assert.equal(
    next.endAt.getTime() - next.startAt.getTime() > 13 * 86_400_000,
    true,
  );
  for (const who of [a, b, idle]) {
    const [closing, base] = [
      old.entries.find((entry) => entry.userId === who.userId)!,
      await entryOf(next.id, who),
    ];
    assert.equal(
      closing.closingIndex!.toFixed(18),
      base.baseIndex!.toFixed(18),
    );
    assert.equal(rate(base.returnRate), '0.00');
  }
  assert.equal(
    await db.friendLeagueEntry.count({
      where: { roundId: next.id, userId: c.userId },
    }),
    0,
  );
  assert.deepEqual(
    [a, b, c, idle].map((who) => {
      const entry = old.entries.find((row) => row.userId === who.userId)!;
      return [entry.finalRank, rate(entry.finalReturnRate)];
    }),
    [
      [1, '20.00'],
      [2, '15.00'],
      [3, '-10.00'],
      [null, null],
    ],
  );
  assert.equal(old.winnerText, '마지막 날 역전으로 1위에 올랐어요');
  pass('the closing value is the next base; two passes at once end it once');

  // Later prices never touch a finished result.
  await worth(a, 5_000_000);
  await rounds.run();
  await refresh(leagueId);
  await assert.rejects(
    db.friendLeagueEntry.update({
      where: { id: old.entries[0].id },
      data: { finalRank: 9 },
    }),
  );
  await assert.rejects(
    db.friendLeagueRound.update({
      where: { id: old.id },
      data: { winnerText: '바꾼 문구' },
    }),
  );
  const result = await reads.result(a.userId, leagueId, old.id);
  assert.deepEqual(
    result.standings.map((row) => [row.rank, row.returnRate, row.left]),
    [
      [1, '20.00', false],
      [2, '15.00', false],
      [3, '-10.00', true],
      [null, null, false],
    ],
  );
  // The leaver keeps reading the round they took part in, not the next one.
  assert.equal(
    (await reads.result(c.userId, leagueId, old.id)).league.isMember,
    false,
  );
  await refuses(reads.overview(c.userId, leagueId), 'FRIEND_LEAGUE_NOT_FOUND');
  assert.equal((await reads.results(c.userId)).rounds.length, 1);
  assert.deepEqual(
    (await reads.unseenResults(a.userId)).map((row) => row.roundId),
    [old.id],
  );
  assert.deepEqual(await reads.unseenResults(c.userId), []);
  assert.equal((await reads.home(a.userId)).result?.roundId, old.id);
  assert.equal(result.resultSeen, false);
  await membership.markResultSeen(a.userId, leagueId, old.id);
  assert.equal(
    (await reads.result(a.userId, leagueId, old.id)).resultSeen,
    true,
  );
  assert.deepEqual(await reads.unseenResults(a.userId), []);
  assert.equal((await reads.home(a.userId)).result, null);
  // Results of a league one has left are listed apart from its own screen.
  assert.equal((await reads.list(c.userId)).hasFormerResults, true);
  assert.equal((await reads.list(a.userId)).hasFormerResults, false);
  pass('a finished result never changes and is shown once');
  return { a, b, leagueId };
}

async function lateValues() {
  const [a, b] = [await member(), await member()];
  const leagueId = await createLeague(a, '늦은 리그');
  await join(b, leagueId);
  await invest(a);
  await invest(b);
  await worth(a, 11_000_000);
  await worth(b, 10_300_000);
  await refresh(leagueId);
  const ended = await endRound(leagueId);
  await losePrice(b);
  const waiting = await rounds.run();
  assert.equal(waiting.waiting, 1);
  assert.equal(
    (await db.friendLeagueRound.findUniqueOrThrow({ where: { id: ended.id } }))
      .status,
    'closing',
  );
  // The next round already runs for everyone.
  const next = await runningRound(leagueId);
  assert.equal(next.roundNo, 2);
  assert.notEqual((await entryOf(next.id, a)).baseIndex, null);
  await shiftRound(ended.id, 31 * 60_000);
  await db.friendLeagueRound.update({
    where: { id: next.id },
    data: { startAt: new Date(ended.endAt.getTime() - 31 * 60_000) },
  });
  const done = await rounds.run();
  assert.equal(done.closedWithLastValue, 1);
  assert.equal(done.finalized, 1);
  const closed = await entryOf(ended.id, b);
  assert.equal(rate(closed.finalReturnRate), '3.00');
  assert.equal(
    (await entryOf(next.id, b)).baseIndex!.toFixed(18),
    closed.closingIndex!.toFixed(18),
  );
  pass('one member without a price delays the result by 30 minutes at most');
}

/** Orders and messages never wait for a league that is busy. */
async function givesWay() {
  const [a, b] = [await member(), await member()];
  await agree(a, b);
  const leagueId = await createLeague(a, '바쁜 리그');
  await join(b, leagueId);
  await invest(a);
  await invest(b);
  await refresh(leagueId);
  const ended = await endRound(leagueId);
  const lockAccount = (tx: Prisma.TransactionClient, who: Member) =>
    tx.$queryRaw`
      SELECT id FROM trading_accounts WHERE id = ${who.accountId}
      FOR UPDATE NOWAIT`;
  // An order is taking its time on a's account at midnight.
  await db.$transaction(
    async (order) => {
      await lockAccount(order, a);
      const before = process.uptime();
      const busy = await rounds.run();
      assert.deepEqual([busy.failed, busy.rolled], [1, 0]);
      assert.equal(process.uptime() - before < 3, true);
      await db.$transaction((tx) => lockAccount(tx, b));
      assert.equal((await runningRound(leagueId)).id, ended.id);
    },
    { timeout: 20_000 },
  );
  assert.equal((await rounds.run()).rolled, 1);
  const next = await runningRound(leagueId);
  assert.equal(next.startAt.getTime(), ended.endAt.getTime());
  pass('a new round gives way to an order and starts on the next pass');

  // While the league itself is being changed, its room goes on.
  await db.$transaction(
    async (tx) => {
      await lockLeague(tx, leagueId);
      await lockRunningRound(tx, leagueId);
      const message = await say(a, leagueId, '마감 중에 보낸 말');
      await new LeagueReportService(db).report(b.userId, leagueId, {
        messageId: message.messageId,
        reason: 'OTHER',
      });
      const seq = await appendSystemLines(
        tx,
        leagueId,
        [{ event: 'paused' }],
        new Date(),
      );
      assert.equal(seq, message.seq + 1);
    },
    { timeout: 20_000 },
  );
  pass('a message is stored while the league is locked');
}

async function pausesAndRestarts() {
  const [a, b] = [await member(), await member()];
  const leagueId = await createLeague(a, '조용한 리그');
  await join(b, leagueId);
  await endRound(leagueId);
  await rounds.run();
  const second = await runningRound(leagueId);
  assert.equal(second.roundNo, 2);
  await endRound(leagueId);
  const paused = await rounds.run();
  assert.equal(paused.paused, 1);
  const league = await db.friendLeague.findUniqueOrThrow({
    where: { id: leagueId },
  });
  assert.equal(league.status, 'paused');
  assert.equal(
    await db.friendLeagueRound.count({
      where: { leagueId, status: 'running' },
    }),
    0,
  );
  const view = await reads.overview(b.userId, leagueId);
  assert.equal(view.round, null);
  await refuses(
    membership.restart(b.userId, leagueId),
    'FRIEND_LEAGUE_OWNER_ONLY',
  );
  // A paused league still takes members; they start with its next round.
  const late = await member();
  await join(late, leagueId);
  await membership.restart(a.userId, leagueId);
  await refuses(
    membership.restart(a.userId, leagueId),
    'FRIEND_LEAGUE_NOT_PAUSED',
  );
  const third = await runningRound(leagueId);
  assert.equal(third.roundNo, 3);
  await refresh(leagueId);
  assert.notEqual((await entryOf(third.id, late)).baseIndex, null);
  // Nobody chose an account for this round either.
  const other = await openAccount(a.userId, 'beginner');
  assert.equal(
    (await reads.overview(a.userId, leagueId)).me.canChangeAccount,
    true,
  );
  await membership.changeAccount(a.userId, leagueId, other);
  assert.equal((await entryOf(third.id, a)).tradingAccountId, other);
  await membership.changeAccount(a.userId, leagueId, a.accountId);
  assert.deepEqual((await systemLines(leagueId)).slice(-4), [
    'round_ended',
    'paused',
    'joined',
    'round_started',
  ]);
  pass('two idle rounds pause a league and its owner restarts it');

  // The account can be changed until the first trade of a continued round.
  await endRound(leagueId);
  await rounds.run();
  await rounds.run();
  const beginner = await openAccount(b.userId, 'beginner');
  await refuses(
    membership.changeAccount(late.userId, leagueId, beginner),
    'FRIEND_LEAGUE_ACCOUNT_NOT_ALLOWED',
  );
  await membership.changeAccount(b.userId, leagueId, beginner);
  const fourth = await runningRound(leagueId);
  const moved = await entryOf(fourth.id, b);
  assert.equal(moved.tradingAccountId, beginner);
  assert.equal(moved.accountMode, 'beginner');
  await membership.changeAccount(b.userId, leagueId, b.accountId);
  await invest(b);
  await refuses(
    membership.changeAccount(b.userId, leagueId, beginner),
    'FRIEND_LEAGUE_ACCOUNT_FIXED',
  );
  pass('the account changes only before the first trade of a new round');
}

/** The league starts again while its last round still waits for a price. */
async function restartsWhileClosing() {
  const [a, b] = [await member(), await member()];
  await invest(b);
  const leagueId = await createLeague(a, '다시 연 리그');
  await join(b, leagueId);
  await endRound(leagueId);
  await rounds.run();
  const last = await endRound(leagueId);
  await losePrice(b);
  const ended = await rounds.run();
  assert.deepEqual([ended.paused, ended.waiting], [1, 1]);
  await membership.restart(a.userId, leagueId);
  await refresh(leagueId);
  const round = await runningRound(leagueId);
  assert.notEqual((await entryOf(round.id, a)).baseIndex, null);
  assert.equal((await entryOf(round.id, b)).baseIndex, null);
  await worth(b, 12_000_000);
  assert.equal((await rounds.run()).finalized, 1);
  assert.equal(
    (await entryOf(last.id, b)).closingIndex!.toDecimalPlaces(4).toString(),
    '1.2',
  );
  assert.equal((await entryOf(round.id, b)).baseIndex, null);
  await worth(b, 12_600_000);
  await refresh(leagueId);
  assert.equal(
    (await entryOf(round.id, b)).baseIndex!.toDecimalPlaces(4).toString(),
    '1.26',
  );
  pass('a restarted league starts from its own values, not the last closing');
}

async function ownersAndLeavers() {
  const [a, b, c] = [await member(), await member(), await member()];
  const leagueId = await createLeague(a, '방장 리그');
  await join(b, leagueId);
  await join(c, leagueId);
  await invest(b);
  await worth(b, 6_000_000);
  await refresh(leagueId);
  const round = await runningRound(leagueId);

  // Leaving and coming back keeps the loss, with the same account only.
  await membership.leave(b.userId, leagueId);
  const left = await entryOf(round.id, b);
  assert.equal(rate(left.returnRate), '-40.00');
  await worth(b, 6_600_000);
  await refresh(leagueId);
  assert.equal(await rateOf(leagueId, b), '-40.00');
  const beginner = await openAccount(b.userId, 'beginner');
  await refuses(join(b, leagueId, beginner), 'FRIEND_LEAGUE_ACCOUNT_FIXED');
  await join(b, leagueId);
  await refresh(leagueId);
  assert.equal(await rateOf(leagueId, b), '-34.00');
  assert.equal(
    (await entryOf(round.id, b)).baseIndex!.toString(),
    left.baseIndex!.toString(),
  );
  pass('leaving and rejoining keeps the same base, account and loss');

  const list = await reads.members(a.userId, leagueId);
  const idOf = (who: Member) =>
    list.members.find((row) => row.nickname === who.nickname)!.memberId;
  await refuses(
    membership.remove(c.userId, leagueId, idOf(b)),
    'FRIEND_LEAGUE_OWNER_ONLY',
  );
  await refuses(
    membership.remove(a.userId, leagueId, idOf(a)),
    'FRIEND_LEAGUE_MEMBER_NOT_FOUND',
  );
  await membership.remove(a.userId, leagueId, idOf(b));
  assert.equal(
    await db.friendLeagueEntry.count({
      where: { roundId: round.id, userId: b.userId },
    }),
    0,
  );
  await refuses(reads.overview(b.userId, leagueId), 'FRIEND_LEAGUE_NOT_FOUND');
  await refuses(join(b, leagueId), 'FRIEND_LEAGUE_REMOVED');
  assert.equal((await reads.members(c.userId, leagueId)).removed.length, 0);
  assert.equal((await reads.members(a.userId, leagueId)).removed.length, 1);
  await membership.allow(a.userId, leagueId, idOf(b));
  await join(b, leagueId);
  const again = await entryOf(round.id, b);
  assert.equal(rate(again.returnRate), '0.00');
  assert.equal(again.firstTradedAt, null);
  pass('a removed member loses the round and returns only when allowed');

  await membership.transferOwner(a.userId, leagueId, idOf(c));
  await refuses(
    membership.transferOwner(a.userId, leagueId, idOf(c)),
    'FRIEND_LEAGUE_OWNER_ONLY',
  );
  // The owner leaves: the earliest joined member (a) takes over again.
  await membership.leave(c.userId, leagueId);
  assert.equal(
    (await db.friendLeague.findUniqueOrThrow({ where: { id: leagueId } }))
      .ownerUserId,
    a.userId,
  );
  await membership.leave(b.userId, leagueId);
  assert.equal((await membership.leave(a.userId, leagueId)).closed, true);
  const closed = await db.friendLeague.findUniqueOrThrow({
    where: { id: leagueId },
    include: { rounds: true },
  });
  assert.equal(closed.status, 'closed');
  assert.equal(closed.rounds[0].status, 'canceled');
  await refuses(join(a, leagueId), 'FRIEND_LEAGUE_INVITE_EXPIRED');
  pass('the earliest member succeeds an owner; the last one closes the league');
}

async function limits() {
  const owner = await member();
  const leagueId = await createLeague(owner, '정원 리그');
  const people: Member[] = [];
  for (let start = 0; start < 54; start += 9)
    people.push(
      ...(await Promise.all(Array.from({ length: 9 }, () => member()))),
    );
  const outcomes: string[] = [];
  // Six at a time race for the last places.
  for (let start = 0; start < people.length; start += 6)
    outcomes.push(
      ...(await Promise.all(
        people.slice(start, start + 6).map((who) =>
          join(who, leagueId).then(
            () => 'joined',
            (error: { getResponse: () => { error: { code: string } } }) =>
              error.getResponse().error.code,
          ),
        ),
      )),
    );
  assert.equal(outcomes.filter((row) => row === 'joined').length, 49);
  assert.equal(
    outcomes.filter((row) => row === 'FRIEND_LEAGUE_FULL').length,
    5,
  );
  assert.equal(
    await db.friendLeagueMember.count({
      where: { leagueId, status: 'active' },
    }),
    50,
  );
  pass('concurrent joins never pass 50 members');

  const eager = people[53];
  await db.friendLeagueMember.deleteMany({ where: { userId: eager.userId } });
  const others = await Promise.all(
    people
      .slice(0, 5)
      .map((who, position) => createLeague(who, `리그${position}`)),
  );
  const joins = await Promise.all(
    others.map((id) =>
      join(eager, id).then(
        () => 'joined',
        (error: { getResponse: () => { error: { code: string } } }) =>
          error.getResponse().error.code,
      ),
    ),
  );
  assert.equal(joins.filter((row) => row === 'joined').length, 3);
  assert.equal(
    joins.filter((row) => row === 'FRIEND_LEAGUE_LIMIT_REACHED').length,
    2,
  );
  pass('concurrent joins never pass 3 leagues per member');

  // One account in three leagues is valued once per refresh.
  await invest(eager);
  valuedAccounts.length = 0;
  await refresh(...others);
  assert.equal(valuedAccounts.filter((id) => id === eager.accountId).length, 1);
  assert.equal(
    await db.friendLeagueEntry.count({
      where: { userId: eager.userId, currentRank: 1 },
    }),
    3,
  );
  pass('an account in three leagues is valued once');
}

async function leadersAndOvertakes() {
  const [a, b] = [await member('선두'), await member('추격')];
  const leagueId = await createLeague(a, '선두 리그');
  await join(b, leagueId);
  await invest(a);
  await invest(b);
  await worth(a, 11_000_000);
  await worth(b, 10_500_000);
  assert.deepEqual((await refresh(leagueId)).overtakes, []);
  // The home card: my line and the line of whoever its sentence names.
  for (const [who, kind, mine, rival] of [
    [a, 'leading', '10.00', '5.00'],
    [b, 'chasing', '5.00', '10.00'],
  ] as const) {
    const { league, result } = await reads.home(who.userId);
    assert.equal(result, null);
    assert.equal(league?.leagueId, leagueId);
    assert.equal(league?.headline?.kind, kind);
    assert.equal(league?.points.at(-1)?.returnRate, mine);
    assert.equal(league?.rivalPoints.at(-1)?.returnRate, rival);
  }
  const outsider = await member();
  assert.deepEqual(await reads.home(outsider.userId), {
    result: null,
    league: null,
  });
  pass('the home card draws me and the one its sentence names');

  await refresh(leagueId);
  await worth(b, 11_500_000);
  const [overtake] = (await refresh(leagueId)).overtakes;
  assert.deepEqual(
    [overtake.userId, overtake.rank, overtake.overtakenByUserIds],
    [a.userId, 2, [b.userId]],
  );
  assert.equal((await systemLines(leagueId)).includes('leader_changed'), false);
  await refresh(leagueId);
  assert.equal((await systemLines(leagueId)).at(-1), 'leader_changed');
  await refresh(leagueId);
  assert.equal(
    (await systemLines(leagueId)).filter((row) => row === 'leader_changed')
      .length,
    1,
  );
  pass('a new leader is announced once, after two refreshes in a row');

  // A price that disappears keeps the last value.
  await losePrice(b);
  const kept = await refresh(leagueId);
  assert.equal(kept.unvalued, 1);
  assert.equal(await rateOf(leagueId, b), '15.00');
  await price(b.assetId, '70000');
  assert.equal(await standings.isDue(new Date(Date.now() - 60_000)), false);
  assert.equal(await standings.isDue(new Date(Date.now() + 6 * 60_000)), true);
  pass('a member who cannot be valued keeps the last return');
}

void finish({
  startsAndReturns,
  leadersAndOvertakes,
  endsOnce,
  lateValues,
  givesWay,
  pausesAndRestarts,
  restartsWhileClosing,
  ownersAndLeavers,
  limits,
  // Last: a general season exists from here on.
  resetsKeepLosses,
});
