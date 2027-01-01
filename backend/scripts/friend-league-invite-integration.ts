import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { UserBlockService } from '../src/blocks/user-block.service';
import { LeagueRetentionService } from '../src/friend-leagues/league-retention.service';
import {
  invalidLeagueSources,
  readLeagueInvites,
} from '../src/notifications/push-league-sources';
import {
  befriend,
  createLeague,
  db,
  finish,
  friends,
  invites,
  join,
  type Member,
  member,
  membership,
  openAccount,
  pass,
  reads,
  refuses,
  systemLines,
  user,
} from './lib/friend-league-fixture';

/**
 * Invitations on PostgreSQL (docs/friend-league-contract.md §9): links and
 * codes, the limit on wrong codes, invites straight to app friends, and who
 * is let in by none of them.
 *   FRIEND_LEAGUE_DB_INTEGRATION=1 NODE_ENV=test DATABASE_URL=…_test \
 *     tsx scripts/friend-league-invite-integration.ts
 */
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const blocks = new UserBlockService(db);

type Who = Pick<Member, 'userId'>;
/** Starts two things at nearly the same moment: round by round from the first
 * well ahead to the second well ahead. */
const nearly = <A, B>(
  round: number,
  first: () => Promise<A>,
  second: () => Promise<B>,
) => {
  const after = (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, ms)));
  const lead = (7 - round) * 2;
  return Promise.allSettled([
    after(-lead).then(first),
    after(lead).then(second),
  ]);
};
const tokenOf = (url: string) => url.slice(url.lastIndexOf('/') + 1);
type By = { code: string } | { token: string } | { inviteId: string };
const joinBy = (who: Member, by: By) =>
  invites.join(who.userId, { ...by, tradingAccountId: who.accountId });
const linkRow = (code: string) =>
  db.friendLeagueInviteLink.findUniqueOrThrow({ where: { code } });
/** As if the link had been made `ms` earlier. */
const ageLink = (code: string, ms: number) => db.$executeRaw`
  UPDATE friend_league_invite_links
  SET created_at = created_at - ${`${ms} milliseconds`}::interval,
    expires_at = expires_at - ${`${ms} milliseconds`}::interval
  WHERE code = ${code}`;
const ageInvite = (id: string, ms: number) => db.$executeRaw`
  UPDATE friend_league_invites
  SET created_at = created_at - ${`${ms} milliseconds`}::interval,
    expires_at = expires_at - ${`${ms} milliseconds`}::interval
  WHERE id = ${id}`;
const inviteRow = (leagueId: string, inviter: Who, invitee: Who) =>
  db.friendLeagueInvite.findUniqueOrThrow({
    where: {
      leagueId_inviterUserId_inviteeUserId: {
        leagueId,
        inviterUserId: inviter.userId,
        inviteeUserId: invitee.userId,
      },
    },
  });
const waiting = async (who: Who) => (await reads.list(who.userId)).invites;
const stateFor = async (inviter: Who, leagueId: string, friend: Who) =>
  (await invites.friends(inviter.userId, leagueId)).friends.find(
    (row) => row.userId === friend.userId,
  )?.state ?? 'not listed';
const memberIdOf = async (leagueId: string, who: Who) =>
  (
    await db.friendLeagueMember.findUniqueOrThrow({
      where: { leagueId_userId: { leagueId, userId: who.userId } },
      select: { id: true },
    })
  ).id;

async function links() {
  const [owner, second, guest] = [
    await member('민수'),
    await member(),
    await member(),
  ];
  const leagueId = await createLeague(owner);
  await join(second, leagueId);

  const [first, again] = await Promise.all([
    invites.link(owner.userId, leagueId),
    invites.link(owner.userId, leagueId),
  ]);
  assert.equal(first.url, again.url);
  assert.equal(first.code, again.code);
  assert.match(
    first.url,
    /^https:\/\/trading-app-qtsw\.onrender\.com\/l\/[A-Za-z0-9_-]{43}$/,
  );
  assert.match(first.code, /^[A-HJKMNP-Z2-9]{6}$/);
  const lasts = first.expiresInSeconds * 1_000;
  assert.equal(lasts > DAY - 60_000 && lasts <= DAY, true, String(lasts));
  const other = await invites.link(second.userId, leagueId);
  assert.notEqual(other.code, first.code);
  await refuses(
    invites.link(guest.userId, leagueId),
    'FRIEND_LEAGUE_NOT_FOUND',
  );
  pass('each member has one link and code while they run; a stranger has none');

  const token = tokenOf(first.url);
  const expected = {
    league: {
      leagueId,
      name: '주식 처음방',
      status: 'active',
      memberCount: 2,
    },
    daysLeft: 13,
    inviterNickname: owner.nickname,
    isMember: false,
    lockedTradingAccountId: null,
  };
  assert.deepEqual(await invites.preview(guest.userId, { token }), expected);
  assert.deepEqual(
    await invites.preview(guest.userId, {
      code: ` ${first.code.toLowerCase()} `,
    }),
    expected,
  );
  assert.equal(
    (await invites.preview(second.userId, { token })).isMember,
    true,
  );
  assert.equal(await invites.leagueNameOf(token), '주식 처음방');
  for (const body of [
    {},
    { token, code: first.code },
    { code: 123456 },
    { inviteId: null },
  ])
    await refuses(
      invites.preview(guest.userId, body),
      'INVALID_FRIEND_LEAGUE_REQUEST',
    );
  assert.equal(
    await db.friendLeagueMember.count({ where: { userId: guest.userId } }),
    0,
  );
  pass('an opened invitation only shows the league; it joins nobody');

  assert.deepEqual(await joinBy(guest, { code: first.code }), {
    leagueId,
    joined: true,
  });
  assert.deepEqual(await joinBy(guest, { token }), { leagueId, joined: false });
  assert.deepEqual(await systemLines(leagueId), [
    'round_started',
    'joined',
    'joined',
  ]);
  pass('a code and a link let someone in once');

  // Left the round: only the same account may come back into it.
  const beginner = await openAccount(guest.userId, 'beginner');
  await membership.leave(guest.userId, leagueId);
  assert.equal(
    (await invites.preview(guest.userId, { token })).lockedTradingAccountId,
    guest.accountId,
  );
  await refuses(
    invites.join(guest.userId, { token, tradingAccountId: beginner }),
    'FRIEND_LEAGUE_ACCOUNT_FIXED',
  );
  await joinBy(guest, { token });
  pass('someone who left this round is shown the account they come back with');

  const late = await member();
  await ageLink(first.code, DAY - 1_000);
  const almost = await linkRow(first.code);
  assert.equal(almost.expiresAt.getTime() > Date.now(), true);
  assert.equal(
    (await invites.link(owner.userId, leagueId)).code,
    first.code,
    'the time that is left is used',
  );
  await ageLink(first.code, 2_000);
  for (const by of [{ token }, { code: first.code }]) {
    await refuses(
      invites.preview(late.userId, by),
      'FRIEND_LEAGUE_INVITE_EXPIRED',
    );
    await refuses(joinBy(late, by), 'FRIEND_LEAGUE_INVITE_EXPIRED');
  }
  await refuses(
    invites.preview(late.userId, { token: 'x'.repeat(43) }),
    'FRIEND_LEAGUE_INVITE_EXPIRED',
  );
  assert.equal(await invites.leagueNameOf(token), null);
  assert.equal(
    (await invites.preview(second.userId, { token })).isMember,
    true,
    'a member still gets to the league',
  );
  assert.equal(
    await db.friendLeagueCodeAttempt.count({ where: { userId: late.userId } }),
    0,
    'an ended code is not a wrong one',
  );
  const renewed = await invites.link(owner.userId, leagueId);
  assert.notEqual(renewed.code, first.code);
  assert.notEqual(renewed.url, first.url);
  pass('after 24 hours the pair has ended and a new one is made');
}

async function codes() {
  const [owner, guest] = [await member(), await member()];
  const leagueId = await createLeague(owner);
  const { code } = await invites.link(owner.userId, leagueId);
  const wrong = code === 'AAAAAA' ? 'BBBBBB' : 'AAAAAA';
  const enter = (typed: string) =>
    invites.preview(guest.userId, { code: typed });

  await enter(code);
  for (let index = 0; index < 4; index += 1)
    await refuses(enter(wrong), 'FRIEND_LEAGUE_CODE_NOT_FOUND');
  await enter(code);
  // Many at once buy no extra tries: six are left.
  const answers = await Promise.allSettled(
    Array.from({ length: 24 }, () => enter(wrong)),
  );
  const codesOf = await Promise.all(
    answers.map(async (answer) => {
      assert.equal(answer.status, 'rejected');
      const { reason } = answer as { reason: Error };
      return refuses(
        Promise.reject(reason),
        'FRIEND_LEAGUE_CODE_NOT_FOUND',
      ).then(
        () => 'wrong',
        () =>
          refuses(Promise.reject(reason), 'FRIEND_LEAGUE_TOO_MANY_CODES').then(
            () => 'refused',
          ),
      );
    }),
  );
  assert.equal(codesOf.filter((kind) => kind === 'wrong').length, 6);
  assert.equal(codesOf.filter((kind) => kind === 'refused').length, 18);
  await refuses(enter(code), 'FRIEND_LEAGUE_TOO_MANY_CODES');
  await refuses(joinBy(guest, { code }), 'FRIEND_LEAGUE_TOO_MANY_CODES');
  pass('ten wrong codes in ten minutes, however fast, and none is tried after');

  const token = tokenOf((await invites.link(owner.userId, leagueId)).url);
  assert.equal(
    (await invites.preview(guest.userId, { token })).isMember,
    false,
    'a link still opens',
  );
  await db.friendLeagueCodeAttempt.update({
    where: { userId: guest.userId },
    data: { windowStartedAt: new Date(Date.now() - 10 * 60_000) },
  });
  await refuses(enter('0O1IL!'), 'FRIEND_LEAGUE_CODE_NOT_FOUND');
  assert.equal(
    (
      await db.friendLeagueCodeAttempt.findUniqueOrThrow({
        where: { userId: guest.userId },
      })
    ).failures,
    1,
  );
  await enter(code);
  pass('ten minutes later the count starts again; links are not limited');
}

async function limits() {
  const [owner, busy] = [await member(), await member()];
  const leagueId = await createLeague(owner);
  const { url, code } = await invites.link(owner.userId, leagueId);
  const token = tokenOf(url);
  for (let index = 0; index < 3; index += 1)
    await createLeague(busy, `방${index}`);
  await refuses(
    invites.preview(busy.userId, { token }),
    'FRIEND_LEAGUE_LIMIT_REACHED',
  );
  await refuses(joinBy(busy, { token }), 'FRIEND_LEAGUE_LIMIT_REACHED');
  pass('someone in three leagues is told so');

  // 49 more members, as rows: only their number matters here.
  const crowd = await Promise.all(
    Array.from({ length: 49 }, async () => (await user()).id),
  );
  await db.friendLeagueMember.createMany({
    data: crowd.map((userId) => ({
      leagueId,
      userId,
      tradingAccountId: owner.accountId,
      joinedAt: new Date(),
    })),
  });
  const friend = await member();
  await befriend(owner, friend);
  await refuses(invites.preview(friend.userId, { code }), 'FRIEND_LEAGUE_FULL');
  await refuses(joinBy(friend, { code }), 'FRIEND_LEAGUE_FULL');
  await refuses(
    invites.invite(owner.userId, leagueId, friend.userId),
    'FRIEND_LEAGUE_FULL',
  );
  pass('a full league takes nobody and invites nobody');
}

async function removed() {
  const [owner, troll, guest] = [
    await member(),
    await member(),
    await member(),
  ];
  const leagueId = await createLeague(owner);
  await join(troll, leagueId);
  await befriend(owner, troll);
  await befriend(troll, guest);
  const own = await invites.link(owner.userId, leagueId);
  const theirs = await invites.link(troll.userId, leagueId);
  await invites.invite(troll.userId, leagueId, guest.userId);
  assert.equal((await waiting(guest)).length, 1);

  await membership.remove(
    owner.userId,
    leagueId,
    await memberIdOf(leagueId, troll),
  );
  for (const by of [{ token: tokenOf(own.url) }, { code: own.code }]) {
    await refuses(invites.preview(troll.userId, by), 'FRIEND_LEAGUE_REMOVED');
    await refuses(joinBy(troll, by), 'FRIEND_LEAGUE_REMOVED');
  }
  assert.equal(await stateFor(owner, leagueId, troll), 'removed');
  assert.deepEqual(await invites.invite(owner.userId, leagueId, troll.userId), {
    userId: troll.userId,
    state: 'removed',
  });
  assert.deepEqual(await waiting(troll), []);
  pass('no link, code or invite lets a removed member back in');

  await refuses(
    invites.preview(guest.userId, { code: theirs.code }),
    'FRIEND_LEAGUE_INVITE_EXPIRED',
  );
  assert.equal(await invites.leagueNameOf(tokenOf(theirs.url)), null);
  assert.deepEqual(await waiting(guest), []);
  await refuses(
    invites.link(troll.userId, leagueId),
    'FRIEND_LEAGUE_NOT_FOUND',
  );
  await refuses(
    invites.friends(troll.userId, leagueId),
    'FRIEND_LEAGUE_NOT_FOUND',
  );
  await refuses(
    invites.invite(troll.userId, leagueId, guest.userId),
    'FRIEND_LEAGUE_NOT_FOUND',
  );
  pass('what a removed member sent out has ended, and nothing new goes out');

  await membership.allow(
    owner.userId,
    leagueId,
    await memberIdOf(leagueId, troll),
  );
  assert.equal(await stateFor(owner, leagueId, troll), 'none');
  assert.deepEqual(await joinBy(troll, { code: own.code }), {
    leagueId,
    joined: true,
  });
  pass('once allowed, they join like anyone else');

  // The last members leave: nothing leads into a closed league.
  await membership.leave(troll.userId, leagueId);
  await membership.leave(owner.userId, leagueId);
  await refuses(
    invites.preview(guest.userId, { code: own.code }),
    'FRIEND_LEAGUE_INVITE_EXPIRED',
  );
  assert.equal(await invites.leagueNameOf(tokenOf(own.url)), null);
  pass('a closed league has no invitations left');
}

async function directInvites() {
  const [owner, second, friend, stranger] = [
    await member('민수'),
    await member(),
    await member(),
    await member(),
  ];
  const leagueId = await createLeague(owner);
  await join(second, leagueId);
  await befriend(owner, friend);
  await befriend(second, friend);
  await befriend(owner, second);

  assert.deepEqual((await invites.friends(owner.userId, leagueId)).friends, [
    {
      userId: friend.userId,
      nickname: friend.nickname,
      profileImageUrl: null,
      state: 'none',
    },
  ]);
  for (const target of [stranger.userId, owner.userId, 'nobody', 7, undefined])
    await refuses(
      invites.invite(owner.userId, leagueId, target),
      'FRIEND_LEAGUE_NOT_FRIEND',
    );
  await refuses(
    invites.invite(friend.userId, leagueId, owner.userId),
    'FRIEND_LEAGUE_NOT_FOUND',
  );
  assert.equal(
    (await invites.invite(owner.userId, leagueId, second.userId)).state,
    'member',
  );
  pass('only app friends outside the league can be invited, by members');

  await Promise.all([
    invites.invite(owner.userId, leagueId, friend.userId),
    invites.invite(owner.userId, leagueId, friend.userId),
  ]);
  const sent = await inviteRow(leagueId, owner, friend);
  assert.equal(sent.expiresAt.getTime() - sent.createdAt.getTime(), 7 * DAY);
  await invites.invite(owner.userId, leagueId, friend.userId);
  assert.deepEqual(await inviteRow(leagueId, owner, friend), sent);
  assert.equal(await stateFor(owner, leagueId, friend), 'invited');
  assert.equal(await stateFor(second, leagueId, friend), 'none');
  assert.deepEqual(await waiting(friend), [
    {
      inviteId: sent.id,
      leagueName: '주식 처음방',
      inviterNickname: owner.nickname,
    },
  ]);
  await invites.invite(second.userId, leagueId, friend.userId);
  assert.equal((await waiting(friend)).length, 1, 'one row per league');
  pass('an invite waits a week; asking again changes nothing');

  await refuses(
    invites.preview(stranger.userId, { inviteId: sent.id }),
    'FRIEND_LEAGUE_INVITE_EXPIRED',
  );
  await refuses(
    invites.decline(stranger.userId, sent.id),
    'FRIEND_LEAGUE_INVITE_EXPIRED',
  );
  const shown = await invites.preview(friend.userId, { inviteId: sent.id });
  assert.equal(shown.inviterNickname, owner.nickname);
  assert.equal(shown.league.leagueId, leagueId);
  await invites.decline(friend.userId, sent.id);
  assert.deepEqual(await waiting(friend), []);
  assert.equal(await stateFor(owner, leagueId, friend), 'invited');
  assert.equal(await stateFor(second, leagueId, friend), 'invited');
  assert.equal(
    (await invites.invite(owner.userId, leagueId, friend.userId)).state,
    'invited',
  );
  assert.deepEqual(await waiting(friend), []);
  await refuses(
    joinBy(friend, { inviteId: sent.id }),
    'FRIEND_LEAGUE_INVITE_EXPIRED',
  );
  assert.deepEqual(await systemLines(leagueId), ['round_started', 'joined']);
  pass('declining the league is seen by nobody else and cannot be undone');

  await ageInvite(sent.id, 7 * DAY);
  assert.equal(await stateFor(owner, leagueId, friend), 'none');
  await invites.invite(owner.userId, leagueId, friend.userId);
  const renewed = await inviteRow(leagueId, owner, friend);
  assert.equal(renewed.id, sent.id);
  assert.equal(renewed.status, 'pending');
  assert.equal(renewed.respondedAt, null);
  assert.equal(renewed.expiresAt > sent.expiresAt, true);
  await ageInvite(sent.id, 7 * DAY + 1_000);
  await refuses(
    invites.preview(friend.userId, { inviteId: sent.id }),
    'FRIEND_LEAGUE_INVITE_EXPIRED',
  );
  assert.deepEqual(await waiting(friend), []);
  pass('after its week an invite has ended and can be sent again');

  await invites.invite(owner.userId, leagueId, friend.userId);
  await db.friendLeagueInvite.updateMany({
    where: { leagueId, inviterUserId: second.userId },
    data: { status: 'pending', respondedAt: null },
  });
  assert.deepEqual(await joinBy(friend, { inviteId: sent.id }), {
    leagueId,
    joined: true,
  });
  assert.equal(
    await db.friendLeagueInvite.count({
      where: { inviteeUserId: friend.userId, status: 'accepted' },
    }),
    2,
  );
  assert.equal(await stateFor(owner, leagueId, friend), 'not listed');
  assert.equal(
    (await invites.preview(friend.userId, { inviteId: sent.id })).isMember,
    true,
  );
  await membership.leave(friend.userId, leagueId);
  assert.equal(await stateFor(owner, leagueId, friend), 'none');
  pass('accepting joins, answers every invite to the league, and is over');

  await invites.invite(owner.userId, leagueId, friend.userId);
  await invites.invite(second.userId, leagueId, friend.userId);
  await membership.leave(owner.userId, leagueId);
  assert.equal((await waiting(friend))[0].inviterNickname, second.nickname);
  await refuses(
    joinBy(friend, { inviteId: sent.id }),
    'FRIEND_LEAGUE_INVITE_EXPIRED',
  );
  pass('someone who leaves takes their invites with them');
}

async function pushes() {
  const [owner, friend, other] = [
    await member('민수'),
    await member(),
    await member(),
  ];
  const leagueId = await createLeague(owner);
  await befriend(owner, friend);
  await befriend(owner, other);
  const scan = async (who: Who) =>
    (
      await readLeagueInvites(db, {
        now: new Date(),
        window: { from: new Date(Date.now() - HOUR), to: new Date() },
        after: null,
      })
    ).candidates.filter((row) => row.userId === who.userId);
  await invites.invite(owner.userId, leagueId, friend.userId);
  const [push] = await scan(friend);
  assert.equal(
    `${push.copy.title} ${push.copy.body}`.includes(
      `${owner.nickname}님이 '주식 처음방'에 초대했어요.`,
    ),
    true,
  );
  const row = await inviteRow(leagueId, owner, friend);
  assert.equal(push.data.inviteId, row.id);
  const claimed = {
    id: 'claimed',
    userId: friend.userId,
    type: push.type,
    sourceKey: push.sourceKey,
    data: push.data as unknown as Record<string, unknown>,
  };
  assert.deepEqual(await invalidLeagueSources(db, [claimed], new Date()), []);
  await invites.invite(owner.userId, leagueId, friend.userId);
  assert.deepEqual(
    (await scan(friend)).map((next) => next.sourceKey),
    [push.sourceKey],
    'the same invite is the same push',
  );
  await invites.decline(friend.userId, row.id);
  assert.deepEqual(await scan(friend), []);
  assert.deepEqual(await invalidLeagueSources(db, [claimed], new Date()), [
    'claimed',
  ]);
  await invites.invite(owner.userId, leagueId, other.userId);
  assert.equal((await scan(other)).length, 1);
  await membership.leave(owner.userId, leagueId);
  assert.deepEqual(await scan(other), []);
  pass('a waiting invite is one push; an answered or ended one is none');
}

async function blocked() {
  const [owner, friend] = [await member(), await member()];
  const leagueId = await createLeague(owner);
  await befriend(owner, friend);
  await invites.invite(owner.userId, leagueId, friend.userId);
  await join(friend, leagueId);
  await blocks.block(friend.userId, {
    leagueId,
    memberId: await memberIdOf(leagueId, owner),
  });
  await membership.leave(friend.userId, leagueId);
  await refuses(
    invites.invite(owner.userId, leagueId, friend.userId),
    'FRIEND_LEAGUE_NOT_FRIEND',
  );
  assert.equal(await stateFor(owner, leagueId, friend), 'not listed');
  await refuses(
    friends.request(owner.userId, { userId: friend.userId }),
    'FRIEND_REQUEST_UNAVAILABLE',
  );
  pass('a block ends the friendship an invite needs, and does not say so');

  // At the same moment, either may be first; both can never remain.
  const seen = { invited: 0, refused: 0 };
  for (let round = 0; round < 16; round += 1) {
    const [a, b] = [await user(), await user()];
    await befriend({ userId: a.id }, { userId: b.id });
    const post = await db.communityPost.create({
      data: {
        userId: a.id,
        anonymous: false,
        body: '글',
        category: 'free',
        clientRequestId: randomUUID(),
      },
      select: { id: true },
    });
    await db.friendLeagueMember.create({
      data: {
        leagueId,
        userId: a.id,
        tradingAccountId: owner.accountId,
        joinedAt: new Date(),
      },
    });
    const [sent] = await nearly(
      round,
      () => invites.invite(a.id, leagueId, b.id),
      () => blocks.block(b.id, { postId: post.id }),
    );
    if (sent.status === 'rejected')
      await refuses(
        Promise.reject(sent.reason as Error),
        'FRIEND_LEAGUE_NOT_FRIEND',
      );
    seen[sent.status === 'fulfilled' ? 'invited' : 'refused'] += 1;
    assert.deepEqual(await waiting({ userId: b.id }), []);
    assert.equal(
      await db.userBlock.count({ where: { blockerUserId: b.id } }),
      1,
    );
  }
  assert.equal(
    seen.invited > 0 && seen.refused > 0,
    true,
    JSON.stringify(seen),
  );
  pass('an invite and a block at once never leave the invite waiting');
}

async function races() {
  // The owner removes someone while they send out invitations.
  const owner = await member();
  const leagueId = await createLeague(owner);
  const seen = { sent: 0, refused: 0 };
  for (let round = 0; round < 16; round += 1) {
    const [troll, guest] = [await member(), await user()];
    await join(troll, leagueId);
    await befriend(troll, { userId: guest.id });
    const memberId = await memberIdOf(leagueId, troll);
    const [sent] = await nearly(
      round,
      () =>
        Promise.all([
          invites.link(troll.userId, leagueId),
          invites.invite(troll.userId, leagueId, guest.id),
        ]),
      () => membership.remove(owner.userId, leagueId, memberId),
    );
    seen[sent.status === 'fulfilled' ? 'sent' : 'refused'] += 1;
    const now = new Date();
    assert.equal(
      await db.friendLeagueInviteLink.count({
        where: { createdByUserId: troll.userId, expiresAt: { gt: now } },
      }),
      0,
    );
    assert.deepEqual(await waiting({ userId: guest.id }), []);
  }
  assert.equal(seen.sent > 0 && seen.refused > 0, true, JSON.stringify(seen));
  pass('nothing a member sends while being removed stays open');

  // One place left, two people with the same link.
  const crowd = await Promise.all(
    Array.from({ length: 48 }, async () => (await user()).id),
  );
  await db.friendLeagueMember.createMany({
    data: crowd.map((userId) => ({
      leagueId,
      userId,
      tradingAccountId: owner.accountId,
      joinedAt: new Date(),
    })),
  });
  const token = tokenOf((await invites.link(owner.userId, leagueId)).url);
  const pair = [await member(), await member()];
  const results = await Promise.allSettled(
    pair.map((who) => joinBy(who, { token })),
  );
  assert.equal(
    results.filter((result) => result.status === 'fulfilled').length,
    1,
  );
  assert.equal(
    await db.friendLeagueMember.count({
      where: { leagueId, status: 'active' },
    }),
    50,
  );
  pass('the fiftieth place is given once');
}

async function retention() {
  const [owner, friend] = [await member(), await member()];
  const leagueId = await createLeague(owner);
  await befriend(owner, friend);
  const { code } = await invites.link(owner.userId, leagueId);
  await invites.invite(owner.userId, leagueId, friend.userId);
  const { id } = await inviteRow(leagueId, owner, friend);
  await ageLink(code, 32 * DAY);
  await ageInvite(id, 38 * DAY);
  const fresh = await invites.link(owner.userId, leagueId);
  await new LeagueRetentionService(db).run(() => false);
  assert.equal(await db.friendLeagueInviteLink.count({ where: { code } }), 0);
  assert.equal(await db.friendLeagueInvite.count({ where: { id } }), 0);
  assert.equal(
    await db.friendLeagueInviteLink.count({ where: { code: fresh.code } }),
    1,
  );
  pass('ended invitations are gone a month later');
}

void finish({
  links,
  codes,
  limits,
  removed,
  directInvites,
  pushes,
  blocked,
  races,
  retention,
});
