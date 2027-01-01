import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { AccountDeletionService } from '../src/auth/account-deletion.service';
import type { AuthService } from '../src/auth/auth.service';
import { ProfileImageCleanupService } from '../src/auth/profile-image-cleanup.service';
import { UserBlockService } from '../src/blocks/user-block.service';
import { LeagueReportAdminService } from '../src/friend-leagues/league-report-admin.service';
import {
  type LeagueReportEvidence,
  LeagueReportService,
} from '../src/friend-leagues/league-report.service';
import { LeagueRetentionService } from '../src/friend-leagues/league-retention.service';
import { startNextRound } from '../src/friend-leagues/league-round.service';
import { lockLeague } from '../src/friend-leagues/league-store';
import {
  announceLeagueMessages,
  announceLeagueOvertakes,
  readLeagueInvites,
} from '../src/notifications/push-league-sources';
import { insertPushCandidates } from '../src/notifications/push-sources';
import { OperatorAuditService } from '../src/operator/operator-audit.service';
import type { PrismaService } from '../src/prisma/prisma.service';
import { authEmailFixture } from './lib/auth-email-fixture';
import {
  chatReads,
  createLeague,
  db,
  endRound,
  entryOf,
  events,
  finish,
  invest,
  invites,
  join,
  type Member,
  member,
  memberIdOf,
  membership,
  memoryStorage,
  objects,
  openAccount,
  pass,
  photoCleanups,
  photoWrites,
  published,
  reads,
  refresh,
  refuses,
  room,
  rounds,
  runningRound,
  say,
  sendPhoto,
  systemLines,
  trade,
  user,
  worth,
} from './lib/friend-league-fixture';

/**
 * Account deletion of league members on PostgreSQL
 * (docs/friend-league-contract.md §15): what goes, what the others keep
 * without a name, evidence of an open report until it is settled, and a
 * deletion beside a new round or a message being sent.
 *   FRIEND_LEAGUE_DB_INTEGRATION=1 NODE_ENV=test DATABASE_URL=…_test \
 *     tsx scripts/friend-league-deletion-integration.ts
 */
const DAY = 24 * 3_600_000;
const deletionWith = (client: PrismaService) =>
  new AccountDeletionService(
    client,
    // Signing in is covered by the account-deletion runner.
    {
      verifyPassword: () => Promise.resolve(true),
    } as unknown as AuthService,
    authEmailFixture(client).verification,
    memoryStorage,
    new ProfileImageCleanupService(client, memoryStorage),
    events,
  );
const deletion = deletionWith(db);
const hex = () => randomBytes(2).toString('hex');
const deleteAccount = async (who: Pick<Member, 'userId'>) =>
  (
    await deletion.deleteFromApp(
      who.userId,
      {
        password: 'any',
        requestKey: randomBytes(32).toString('base64url'),
        confirm: true,
      },
      { ipAddress: `2001:db8:${hex()}:${hex()}::1` },
    )
  ).data.deletion;

const blocks = new UserBlockService(db);
const reports = new LeagueReportService(db);
const console_ = new LeagueReportAdminService(
  db,
  new OperatorAuditService(db),
  memoryStorage,
  photoCleanups,
  photoWrites,
  events,
);
const evidenceOf = (row: { evidence: unknown }) =>
  row.evidence as LeagueReportEvidence;
const bodies = async (who: Member, leagueId: string) =>
  (await chatReads.page(who.userId, leagueId, {})).messages.flatMap((m) =>
    m.kind === 'system' ? [] : [`${m.sender?.nickname} ${m.body ?? m.kind}`],
  );

/** Every table with a row that still contains `text` anywhere. */
async function tablesWith(text: string): Promise<string[]> {
  const tables = await db.$queryRaw<Array<{ name: string }>>`
    SELECT table_name AS name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      AND table_name <> '_prisma_migrations' ORDER BY 1`;
  const found: string[] = [];
  for (const { name } of tables) {
    const [row] = await db.$queryRawUnsafe<Array<{ found: boolean }>>(
      `SELECT EXISTS (SELECT 1 FROM "${name}" x
        WHERE position($1 in x::text) > 0) AS found`,
      text,
    );
    if (row.found) found.push(name);
  }
  return found;
}

const device = (who: Member) =>
  db.pushDevice.create({
    data: {
      userId: who.userId,
      token: `ExponentPushToken[${randomUUID()}]`,
      platform: 'android',
      registeredAt: new Date(),
    },
  });
const pushTexts = async (who: Member) =>
  (
    await db.pushNotification.findMany({
      where: { userId: who.userId },
      orderBy: { createdAt: 'asc' },
      select: { body: true },
    })
  ).map((row) => row.body);

async function owner() {
  const {
    leagueId,
    members: [a, b, c],
  } = await room(3, '주식 처음방');
  for (const who of [a, b, c]) await invest(who);
  await worth(a, 12_000_000);
  await worth(b, 11_000_000);
  await worth(c, 9_000_000);
  await refresh(leagueId);
  const ended = await endRound(leagueId);
  assert.equal((await rounds.run()).failed, 0);
  await rounds.run();
  const before = await reads.result(b.userId, leagueId, ended.id);
  assert.deepEqual(
    before.standings.map((row) => [row.nickname, row.rank, row.returnRate]),
    [
      [a.nickname, 1, '20.00'],
      [b.nickname, 2, '10.00'],
      [c.nickname, 3, '-10.00'],
    ],
  );
  // The next round: a leads again, on a stored day and today.
  const live = await runningRound(leagueId);
  for (const who of [a, b, c]) await trade(who, 'sell', '1');
  await worth(a, 15_000_000);
  await worth(b, 11_550_000);
  await worth(c, 9_900_000);
  await refresh(leagueId);
  await db.friendLeagueDailyRecord.createMany({
    data: await Promise.all(
      [a, b, c].map(async (who, index) => ({
        entryId: (await entryOf(live.id, who)).id,
        recordDate: new Date(Date.UTC(2026, 11, 30)),
        roundId: live.id,
        rank: index + 1,
        rankedCount: 3,
        returnRate: 20 - index,
        capturedAt: new Date(),
      })),
    ),
  });
  await db.friendLeagueRound.update({
    where: { id: live.id },
    data: { announcedLeaderEntryId: (await entryOf(live.id, a)).id },
  });

  // Their chat, reports in every state, and what others did about them.
  await say(b, leagueId, '방장이 떠나기 전');
  const words = await say(a, leagueId, '신고된 말');
  const photo = await sendPhoto(a, leagueId, 2);
  const erased = await sendPhoto(a, leagueId);
  const loose = await sendPhoto(a, leagueId);
  const settledOne = await say(a, leagueId, '이미 처리된 말');
  const others = await say(b, leagueId, '방장이 신고한 말');
  await say(c, leagueId, '남는 말');
  const evidenceKeys = new Set(
    (
      await db.friendLeagueMessagePhoto.findMany({
        where: { messageId: { in: [photo.messageId, erased.messageId] } },
      })
    ).map((row) => row.objectKey),
  );
  assert.equal(objects.size, evidenceKeys.size + 1);
  const report = (who: Member, over: Record<string, unknown>) =>
    reports.report(who.userId, leagueId, { reason: 'ABUSE', ...over });
  await report(b, { messageId: words.messageId, note: '욕이에요' });
  await report(c, { messageId: words.messageId });
  await report(b, { messageId: photo.messageId });
  await report(b, { messageId: erased.messageId });
  await photoWrites.removeOwn(a.userId, leagueId, erased.messageId);
  await report(c, { memberId: await memberIdOf(leagueId, a) });
  await report(b, { messageId: settledOne.messageId });
  await report(a, { messageId: others.messageId, note: '내 이야기예요' });
  await report(a, { memberId: await memberIdOf(leagueId, c), note: '끝난 일' });
  const admin = { userId: (await user('관리자')).id, role: 'admin' as const };
  const all = await db.friendLeagueReport.findMany({ where: { leagueId } });
  for (const row of all)
    if (
      row.messageId === settledOne.messageId ||
      (row.reporterUserId === a.userId && row.target === 'member')
    )
      await console_.resolve(admin, row.id);
  await db.userBlock.createMany({
    data: [
      { blockerUserId: b.userId, blockedUserId: a.userId, kind: 'member' },
      { blockerUserId: b.userId, blockedUserId: a.userId, kind: 'anonymous' },
      { blockerUserId: a.userId, blockedUserId: c.userId, kind: 'member' },
    ],
  });
  const blockedBefore = (await blocks.list(b.userId)).blocks;

  // Invitations and pushes that carry the name.
  const [invitee, inviter] = [await member(), await member()];
  const elsewhere = await createLeague(inviter, '다른 방');
  for (const [league, from, to] of [
    [leagueId, a, invitee],
    [elsewhere, inviter, a],
  ] as const)
    await db.friendLeagueInvite.create({
      data: {
        leagueId: league,
        inviterUserId: from.userId,
        inviteeUserId: to.userId,
        expiresAt: new Date(Date.now() + 7 * DAY),
      },
    });
  const link = await invites.link(a.userId, leagueId);
  await db.friendLeagueCodeAttempt.create({
    data: { userId: a.userId, windowStartedAt: new Date(), failures: 2 },
  });
  for (const who of [c, invitee]) await device(who);
  await db.friendLeagueMember.updateMany({
    where: { leagueId, userId: c.userId },
    data: { lastReadSeq: others.seq - 1 },
  });
  const after = await say(a, leagueId, '알림으로 간 말');
  await db.friendLeagueMember.updateMany({
    where: { leagueId, userId: c.userId },
    data: { lastReadSeq: after.seq - 1 },
  });
  const now = new Date(Date.now() + 10_000);
  await announceLeagueMessages(db, now);
  const noon = new Date('2026-12-31T03:00:00.000Z');
  await announceLeagueOvertakes(
    db,
    [
      {
        leagueId,
        leagueName: '주식 처음방',
        userId: c.userId,
        rank: 3,
        overtakenByUserIds: [a.userId],
      },
    ],
    noon,
  );
  await insertPushCandidates(
    db,
    (
      await readLeagueInvites(db, {
        window: { from: new Date(Date.now() - 60_000), to: now },
        after: null,
        now,
      })
    ).candidates.filter((row) => row.userId === invitee.userId),
    now,
  );
  assert.deepEqual(await pushTexts(c), [
    `${a.nickname}님의 새 메시지`,
    `${a.nickname}님이 나를 제쳤어요. 지금 3위예요.`,
  ]);
  assert.equal((await pushTexts(invitee))[0].startsWith(a.nickname), true);

  published.length = 0;
  const receipt = await deleteAccount(a);
  assert.equal(receipt.status, 'completed');
  assert.deepEqual(published, [
    { type: 'updated', leagueId },
    { type: 'member_removed', leagueId, userId: a.userId },
    { type: 'message', leagueId, seq: after.seq + 2 },
    { type: 'resync', leagueId },
  ]);
  for (const trace of [a.userId, a.accountId, a.nickname])
    assert.deepEqual(await tablesWith(trace), []);
  assert.deepEqual(await pushTexts(c), []);
  assert.deepEqual(await pushTexts(invitee), []);
  pass('no table names a deleted member, their account or their nickname');

  // The league goes on under the member who joined first.
  const league = await db.friendLeague.findUniqueOrThrow({
    where: { id: leagueId },
  });
  assert.deepEqual(
    [league.status, league.ownerUserId, league.createdByUserId],
    ['active', b.userId, null],
  );
  assert.deepEqual((await systemLines(leagueId)).slice(-2), [
    'left',
    'owner_changed',
  ]);
  const page = await chatReads.page(b.userId, leagueId, {});
  assert.deepEqual(
    page.messages.slice(-2).map((row) => row.system),
    [
      { event: 'left', subject: '탈퇴한 회원', object: null, endDate: null },
      {
        event: 'owner_changed',
        subject: b.nickname,
        object: null,
        endDate: null,
      },
    ],
  );
  const view = await reads.overview(b.userId, leagueId);
  assert.deepEqual(
    view.standings.map((row) => [row.nickname, row.rank, row.returnRate]),
    [
      [c.nickname, 1, '10.00'],
      [b.nickname, 2, '5.00'],
    ],
  );
  const round = await runningRound(leagueId);
  assert.deepEqual(
    [round.rankedCount, round.announcedLeaderEntryId],
    [2, null],
  );
  assert.deepEqual(
    (
      await db.friendLeagueDailyRecord.findMany({
        where: { roundId: live.id },
        orderBy: { rank: 'asc' },
      })
    ).map((row) => [row.rank, row.rankedCount]),
    [
      [1, 2],
      [2, 2],
    ],
  );
  await refuses(
    invites.preview(invitee.userId, { code: link.code }),
    'FRIEND_LEAGUE_CODE_NOT_FOUND',
  );
  pass('the unfinished round forgets them and the league has a new owner');

  // A finished round is everyone's: same rank and return, no person.
  const result = await reads.result(b.userId, leagueId, ended.id);
  assert.deepEqual(
    result.standings.map((row) => [row.nickname, row.rank, row.returnRate]),
    [
      ['탈퇴한 회원', 1, '20.00'],
      [b.nickname, 2, '10.00'],
      [c.nickname, 3, '-10.00'],
    ],
  );
  assert.deepEqual(result.graph, before.graph);
  assert.equal(result.round.winnerText, before.round.winnerText);
  const nameless = await db.friendLeagueEntry.findFirstOrThrow({
    where: { roundId: ended.id, userId: null },
  });
  assert.deepEqual(
    [
      nameless.tradingAccountId,
      nameless.baseIndex,
      nameless.lastIndex,
      nameless.closingIndex,
      nameless.firstTradedAt,
      nameless.carryIndex.toString(),
      nameless.finalRank,
    ],
    [null, null, null, null, null, '1', 1],
  );
  pass('a finished result keeps the rank and the return without the member');

  // The room has nothing of theirs, and nothing tells that a report is open.
  assert.deepEqual(await bodies(b, leagueId), [
    `${b.nickname} 방장이 떠나기 전`,
    `${b.nickname} 방장이 신고한 말`,
    `${c.nickname} 남는 말`,
  ]);
  assert.deepEqual(new Set(objects), evidenceKeys);
  assert.equal(objects.size > 0 && loose.photos.length === 1, true);
  const kept = await db.friendLeagueReport.findMany({
    where: { leagueId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  assert.deepEqual(
    kept.map((row) => [
      row.target,
      row.note,
      row.reporterUserId === null,
      row.reportedUserId === null,
      evidenceOf(row).nickname,
      evidenceOf(row).messages.length > 0,
    ]),
    [
      ['message', '욕이에요', false, true, '탈퇴한 회원', true],
      ['message', null, false, true, '탈퇴한 회원', true],
      ['photo', null, false, true, '탈퇴한 회원', true],
      ['photo', null, false, true, '탈퇴한 회원', true],
      ['member', null, false, true, '탈퇴한 회원', true],
      ['message', '내 이야기예요', true, false, b.nickname, true],
    ],
  );
  const [talk, , picture, removed, person, mine] = kept;
  const detail = (await console_.get(admin, picture.id)).data;
  assert.deepEqual(
    [
      detail.member,
      detail.report.nickname,
      detail.report.messageState,
      detail.messages[0].photos.length,
    ],
    [null, '탈퇴한 회원', 'gone', 2],
  );
  assert.equal(
    (await console_.removeMessage(admin, picture.id)).data.replayed,
    true,
  );
  assert.equal(
    (await console_.get(admin, talk.id)).data.messages[0].body,
    '신고된 말',
  );
  pass('an open report keeps nameless evidence that the room cannot see');

  await console_.resolve(admin, talk.id);
  await console_.resolve(admin, picture.id);
  await console_.resolve(admin, removed.id);
  await console_.resolve(admin, person.id);
  await console_.resolve(admin, mine.id);
  assert.equal(objects.size, 0);
  assert.equal(
    await db.friendLeagueMessage.count({
      where: { leagueId, senderUserId: null, kind: { not: 'system' } },
    }),
    0,
  );
  const settled = await db.friendLeagueReport.findMany({ where: { leagueId } });
  assert.equal(settled.length, 6);
  for (const row of settled) {
    assert.equal(row.resolvedAt === null, false);
    assert.equal(
      evidenceOf(row).messages.length,
      row.reportedUserId === null ? 0 : 1,
    );
    if (row.reporterUserId === null) assert.equal(row.note, null);
  }
  assert.equal((await console_.get(admin, talk.id)).data.messages.length, 0);
  assert.equal(
    (await console_.list(admin)).data.reports.length >= 6,
    true,
    'settled reports without a member can still be listed',
  );
  pass('settling a report removes what the deleted account left for it');

  const blockedAfter = (await blocks.list(b.userId)).blocks;
  assert.deepEqual(
    blockedAfter,
    blockedBefore.filter((row) => row.kind === 'anonymous'),
  );
  await blocks.unblock(b.userId, blockedAfter[0].blockId);
  assert.deepEqual((await blocks.list(b.userId)).blocks, []);
  pass('an anonymous block stays in the list and can still be undone');
}

async function lastMember() {
  const [a, b] = [await member(), await member()];
  const leagueId = await createLeague(a, '둘이 하는 리그');
  await join(b, leagueId);
  await invest(a);
  await invest(b);
  await worth(a, 12_000_000);
  await refresh(leagueId);
  const ended = await endRound(leagueId);
  await rounds.run();
  await rounds.run();
  await membership.leave(b.userId, leagueId);
  await deleteAccount(a);
  const league = await db.friendLeague.findUniqueOrThrow({
    where: { id: leagueId },
    include: { rounds: { orderBy: { roundNo: 'asc' } } },
  });
  assert.deepEqual(
    [league.status, league.ownerUserId, league.rounds.map((row) => row.status)],
    ['closed', null, ['finalized', 'canceled']],
  );
  // The other one still has the result, so the league stays.
  const retention = new LeagueRetentionService(db);
  await retention.run(() => false);
  assert.deepEqual(
    (await reads.result(b.userId, leagueId, ended.id)).standings.map(
      (row) => row.nickname,
    ),
    ['탈퇴한 회원', b.nickname],
  );
  await deleteAccount(b);
  const swept = await retention.run(() => false);
  assert.equal(swept!.leagues >= 1, true);
  assert.deepEqual(await tablesWith(leagueId), []);
  assert.deepEqual(await tablesWith('둘이 하는 리그'), []);
  pass('the last member closes the league; it goes once nobody is left');

  // The last member leaves while the round before still waits for its close.
  const alone = await member();
  const quiet = await createLeague(alone, '혼자 하는 리그');
  await invest(alone);
  await refresh(quiet);
  const waiting = await endRound(quiet);
  await db.assetPriceSnapshot.updateMany({
    where: { assetId: alone.assetId },
    data: { sourceName: 'unusable_fixture' },
  });
  assert.equal((await rounds.run()).waiting, 1);
  await deleteAccount(alone);
  await retention.run(() => false);
  assert.equal(await db.friendLeague.count({ where: { id: quiet } }), 1);
  const pass_ = await rounds.run();
  assert.deepEqual([pass_.failed, pass_.finalized], [0, 1]);
  assert.equal(
    (
      await db.friendLeagueRound.findUniqueOrThrow({
        where: { id: waiting.id },
      })
    ).status,
    'finalized',
  );
  await retention.run(() => false);
  assert.equal(await db.friendLeague.count({ where: { id: quiet } }), 0);
  pass('a round that was closing still ends after its last member is gone');
}

/** Out of the league, or never in one. */
async function former() {
  const {
    leagueId,
    members: [a, b, c, d],
  } = await room(4);
  for (const who of [a, b, c, d]) await invest(who);
  await worth(c, 14_000_000);
  await worth(d, 13_000_000);
  await worth(b, 12_000_000);
  await refresh(leagueId);
  await say(c, leagueId, '나가기 전의 말');
  await membership.leave(c.userId, leagueId);
  await membership.remove(a.userId, leagueId, await memberIdOf(leagueId, d));
  assert.equal((await reads.members(a.userId, leagueId)).removed.length, 1);
  published.length = 0;
  await deleteAccount(c);
  assert.deepEqual(published, [
    { type: 'updated', leagueId },
    { type: 'resync', leagueId },
  ]);
  await deleteAccount(d);
  const view = await reads.overview(b.userId, leagueId);
  assert.deepEqual(
    view.standings.map((row) => [row.nickname, row.rank]),
    [
      [b.nickname, 1],
      [a.nickname, 2],
    ],
  );
  assert.deepEqual(await bodies(b, leagueId), []);
  assert.equal((await reads.members(a.userId, leagueId)).removed.length, 0);
  assert.equal(
    (await chatReads.page(b.userId, leagueId, {})).messages.filter(
      (row) => row.system?.subject === '탈퇴한 회원',
    ).length >= 2,
    true,
  );
  pass('someone who left or was removed earlier leaves nothing behind either');

  const [plain, reader] = [await member(), await member()];
  await openAccount(plain.userId, 'beginner');
  await db.userBlock.create({
    data: {
      blockerUserId: reader.userId,
      blockedUserId: plain.userId,
      kind: 'anonymous',
    },
  });
  published.length = 0;
  assert.equal((await deleteAccount(plain)).status, 'completed');
  assert.deepEqual(published, []);
  assert.equal((await blocks.list(reader.userId)).blocks.length, 1);

  const operator = await member();
  const filed = await say(a, leagueId, '운영자가 처리한 말');
  await reports.report(b.userId, leagueId, {
    messageId: filed.messageId,
    reason: 'FLOOD',
  });
  const row = await db.friendLeagueReport.findFirstOrThrow({
    where: { messageId: filed.messageId },
  });
  await console_.resolve({ userId: operator.userId, role: 'admin' }, row.id);
  await db.operatorAuditLog.deleteMany({
    where: { actorUserId: operator.userId },
  });
  await refuses(deleteAccount(operator), 'ACCOUNT_DELETION_REQUIRES_SUPPORT');
  pass('a member without a league, and one who once settled a report');
}

async function lockWaiters(): Promise<number> {
  const [row] = await db.$queryRaw<Array<{ waiting: number }>>`
    SELECT count(*)::int AS waiting FROM pg_stat_activity
    WHERE datname = current_database() AND wait_event_type = 'Lock'`;
  return row.waiting;
}

async function races() {
  // A new round refers to the member's account while it holds the league: the
  // deletion waits for the league before it locks the account.
  const {
    leagueId,
    members: [a],
  } = await room(2);
  const ended = await endRound(leagueId);
  const attempts: string[] = [];
  const counted = new Proxy(db, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key, target);
      if (key === '$transaction')
        return (...args: unknown[]) => {
          attempts.push('deletion');
          return Reflect.apply(
            value as (...a: unknown[]) => unknown,
            target,
            args,
          );
        };
      return typeof value === 'function'
        ? (value.bind(target) as unknown)
        : value;
    },
  });
  let deleting: Promise<unknown> = Promise.resolve();
  await db.$transaction(
    async (tx) => {
      const league = await lockLeague(tx, leagueId);
      deleting = deletionWith(counted).deleteFromApp(
        a.userId,
        {
          password: 'any',
          requestKey: randomBytes(32).toString('base64url'),
          confirm: true,
        },
        { ipAddress: `2001:db8:${hex()}:${hex()}::1` },
      );
      for (let tries = 0; (await lockWaiters()) === 0; tries += 1) {
        assert.equal(tries < 400, true, 'the deletion never waited');
        await delay(10);
      }
      await tx.friendLeagueRound.update({
        where: { id: ended.id },
        data: { status: 'closing' },
      });
      await startNextRound(tx, league!, ended.endAt);
      await tx.friendLeague.update({
        where: { id: leagueId },
        data: { currentRoundNo: 2 },
      });
    },
    { timeout: 20_000 },
  );
  await deleting;
  // One for the IP budget, one that deletes: nothing was tried again.
  assert.equal(attempts.length <= 2, true, attempts.join());
  assert.equal(
    await db.friendLeagueEntry.count({ where: { round: { leagueId } } }),
    2,
    'both rounds have only the other member',
  );
  pass('a deletion waits for a round that is starting, without a deadlock');

  // Messages, a refresh and the midnight pass beside deletions.
  for (let turn = 0; turn < 6; turn += 1) {
    const { leagueId: busy, members } = await room(3);
    for (const who of members) await invest(who);
    await refresh(busy);
    if (turn % 2) await endRound(busy);
    const [first, second] = members;
    const outcome = await Promise.allSettled([
      deleteAccount(first),
      say(first, busy, '떠나면서'),
      sendPhoto(first, busy),
      say(second, busy, '남은 사람의 말'),
      turn % 2 ? rounds.run() : refresh(busy),
      turn % 3 ? membership.leave(first.userId, busy) : deleteAccount(second),
    ]);
    assert.equal(outcome[0].status, 'fulfilled', String(turn));
    if (turn % 3 === 0) assert.equal(outcome[5].status, 'fulfilled');
    if (outcome[4].status === 'fulfilled' && turn % 2)
      assert.equal((outcome[4].value as { failed: number }).failed, 0);
    assert.deepEqual(await tablesWith(first.userId), []);
    const league = await db.friendLeague.findUniqueOrThrow({
      where: { id: busy },
    });
    assert.equal(league.status, 'active');
    assert.equal(league.ownerUserId, members[turn % 3 ? 1 : 2].userId);
  }
  assert.equal(objects.size, 0);
  assert.equal(await db.communityPhotoCleanup.count(), 0);
  pass('messages, rounds and two deletions at once leave nothing behind');
}

void finish({ owner, lastMember, former, races });
