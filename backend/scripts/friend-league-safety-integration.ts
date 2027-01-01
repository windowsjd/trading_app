import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { UserBlockService } from '../src/blocks/user-block.service';
import { CommunityReadService } from '../src/community/community-read.service';
import { CommunityTierReader } from '../src/community/community-tier.reader';
import { CommunityWriteService } from '../src/community/community-write.service';
import { LeagueReportAdminService } from '../src/friend-leagues/league-report-admin.service';
import {
  LeagueReportService,
  type LeagueReportEvidence,
} from '../src/friend-leagues/league-report.service';
import { LeagueRetentionService } from '../src/friend-leagues/league-retention.service';
import { OperatorAuditService } from '../src/operator/operator-audit.service';
import {
  agree,
  befriend,
  chatReads,
  chatWrites,
  createLeague,
  db,
  events,
  finish,
  friends,
  invest,
  join,
  type Member,
  member,
  memberIdOf,
  membership,
  memoryStorage,
  objects,
  pass,
  photoCleanups,
  photoWrites,
  published,
  reads,
  refresh,
  refuses,
  room,
  say,
  sendPhoto,
  user,
  worth,
} from './lib/friend-league-fixture';

/**
 * Reports and blocks on PostgreSQL (docs/friend-league-contract.md §11,
 * docs/community-api-contract.md §3.7): what a block hides and what it leaves
 * alone, that a block never tells who wrote something anonymously, evidence
 * of a report, and the administrator's side.
 *   FRIEND_LEAGUE_DB_INTEGRATION=1 NODE_ENV=test DATABASE_URL=…_test \
 *     tsx scripts/friend-league-safety-integration.ts
 */
const DAY = 24 * 3_600_000;
const blocks = new UserBlockService(db);
const communityReads = new CommunityReadService(
  db,
  new CommunityTierReader(),
  memoryStorage,
);
const community = new CommunityWriteService(
  db,
  communityReads,
  photoCleanups,
  memoryStorage,
);
const reports = new LeagueReportService(db);
const console_ = new LeagueReportAdminService(
  db,
  new OperatorAuditService(db),
  memoryStorage,
  photoCleanups,
  photoWrites,
  events,
);

type Who = Pick<Member, 'userId' | 'nickname'>;
const as = (who: Who) => ({ userId: who.userId, role: 'user' as const });

const blockMember = async (who: Who, leagueId: string, target: Who) =>
  (
    await blocks.block(who.userId, {
      leagueId,
      memberId: await memberIdOf(leagueId, target),
    })
  ).block;
const friendsOf = async (who: Who) =>
  (await friends.list(who.userId, {})).data.users.length;
const shareTrade = async (who: Who, leagueId: string) =>
  (
    await chatWrites.send(who.userId, leagueId, {
      kind: 'trade',
      clientRequestId: randomUUID(),
      body: null,
      trade: {
        key: `order:${randomUUID()}`,
        data: {
          market: 'spot',
          asset: {
            market: 'KRX',
            symbol: '005930',
            name: 'Samsung Electronics',
          },
          action: '매도',
          returnRate: '2.43',
        },
      },
    })
  ).message;
const states = async (who: Who, leagueId: string) =>
  (await chatReads.page(who.userId, leagueId, {})).messages.flatMap((m) =>
    m.kind === 'system' ? [] : [`${m.kind}:${m.state}`],
  );

async function memberBlock() {
  const {
    leagueId,
    members: [a, b, c],
  } = await room();
  await befriend(a, b);
  await invest(a);
  await worth(a, '11000000');
  await refresh(leagueId);
  await say(a, leagueId, '리딩방으로 오세요');
  await sendPhoto(a, leagueId);
  await shareTrade(a, leagueId);
  // Invitations between the two, both ways, and one of somebody else.
  const outside = await createLeague(b, '다른 방');
  const invite = (inviter: Who, invitee: Who, league: string) =>
    db.friendLeagueInvite.create({
      data: {
        leagueId: league,
        inviterUserId: inviter.userId,
        inviteeUserId: invitee.userId,
        expiresAt: new Date(Date.now() + 7 * DAY),
      },
    });
  const invites = [
    await invite(a, b, leagueId),
    await invite(b, a, outside),
    await invite(b, c, outside),
  ];
  const before = JSON.stringify(
    (await reads.overview(b.userId, leagueId)).standings,
  );

  const block = await blockMember(b, leagueId, a);
  assert.equal(block.kind, 'member');
  assert.equal(block.nickname, a.nickname);
  assert.match(block.blockedOn, /^\d{4}-\d{2}-\d{2}$/u);
  assert.deepEqual(await states(b, leagueId), [
    'text:blocked',
    'photo:blocked',
    'trade:blocked',
  ]);
  for (const other of [a, c])
    assert.deepEqual(await states(other, leagueId), [
      'text:shown',
      'photo:shown',
      'trade:shown',
    ]);
  assert.equal(
    JSON.stringify((await reads.overview(b.userId, leagueId)).standings),
    before,
    'the ranking is the same',
  );
  assert.equal(before.includes(a.nickname), true);
  pass('a block hides text, photos and trades from the blocker only');

  assert.equal(await friendsOf(b), 0);
  assert.equal(await friendsOf(a), 0);
  await refuses(
    friends.request(a.userId, { userId: b.userId }),
    'FRIEND_REQUEST_UNAVAILABLE',
  );
  await refuses(
    friends.request(b.userId, { userId: a.userId }),
    'FRIEND_REQUEST_TO_BLOCKED_USER',
  );
  // The other side sees an ordinary stranger.
  assert.equal(
    (await friends.relationship(a.userId, b.userId)).data.relationship,
    'none',
  );
  assert.deepEqual((await blocks.list(a.userId)).blocks, []);
  assert.deepEqual(
    (
      await db.friendLeagueInvite.findMany({
        where: { id: { in: invites.map((row) => row.id) } },
        orderBy: { id: 'asc' },
        select: { status: true },
      })
    ).map((row) => row.status),
    ['declined', 'declined', 'pending'],
  );
  pass('friendship and invites end, and neither side can ask again');

  assert.equal((await blockMember(b, leagueId, a)).blockId, block.blockId);
  const listed = await blocks.list(b.userId);
  assert.deepEqual(listed.blocks, [block]);
  const view = (await reads.members(b.userId, leagueId)).members;
  assert.equal(
    view.find((row) => row.nickname === a.nickname)?.blockId,
    block.blockId,
  );
  assert.equal(
    (await reads.members(c.userId, leagueId)).members.some(
      (row) => row.blockId !== null,
    ),
    false,
  );
  await refuses(
    blocks.unblock(c.userId, block.blockId),
    'USER_BLOCK_NOT_FOUND',
  );
  await blocks.unblock(b.userId, block.blockId);
  assert.deepEqual(await states(b, leagueId), [
    'text:shown',
    'photo:shown',
    'trade:shown',
  ]);
  assert.equal(await friendsOf(b), 0);
  await friends.request(a.userId, { userId: b.userId });
  pass('unblocking shows the messages again but not the friendship');

  // A request that is waiting ends with the block as well.
  await blockMember(b, leagueId, a);
  assert.equal(
    await db.friendship.count({ where: { requesterUserId: a.userId } }),
    0,
  );
  const outsider = await member();
  await refuses(blockMember(outsider, leagueId, a), 'FRIEND_LEAGUE_NOT_FOUND');
  await refuses(blockMember(b, leagueId, b), 'USER_BLOCK_SELF');
  for (const input of [
    {},
    { memberId: await memberIdOf(leagueId, a) },
    { postId: 1 },
    { postId: 'a', commentId: 'b' },
  ])
    await refuses(blocks.block(b.userId, input), 'INVALID_USER_BLOCK');
  // Somebody who left still has their messages in the room.
  await membership.leave(c.userId, leagueId);
  assert.equal((await blockMember(b, leagueId, c)).nickname, c.nickname);
  pass('only members of the league can be blocked from it, and never oneself');
}

const writePost = async (who: Who, body: string, anonymous = false) =>
  (
    await community.createPost(
      as(who),
      {
        payload: JSON.stringify({
          clientRequestId: randomUUID(),
          category: 'free',
          body,
          anonymous,
        }),
      },
      undefined,
    )
  ).data.post.id;
const writeComment = async (
  who: Who,
  postId: string,
  body: string,
  options: { anonymous?: boolean; parentCommentId?: string } = {},
) =>
  (
    await community.createComment(as(who), postId, {
      clientRequestId: randomUUID(),
      body,
      anonymous: options.anonymous ?? false,
      ...(options.parentCommentId
        ? { parentCommentId: options.parentCommentId }
        : {}),
    })
  ).data.comment.id;
const feed = async (who: Who, category = 'all') =>
  (await communityReads.feed(as(who), { category })).data;
const bodiesOf = async (who: Who, category?: string) =>
  (await feed(who, category)).posts.map((post) => post.body);
const thread = async (who: Who, postId: string, query = {}) =>
  (await communityReads.comments(as(who), postId, query)).data;
const lines = async (who: Who, postId: string) =>
  (await thread(who, postId)).comments.map((comment) =>
    comment.blocked ? '(차단)' : comment.deleted ? '(삭제)' : comment.body,
  );
const plain = async () => {
  const row = await user();
  await db.user.update({
    where: { id: row.id },
    data: { profileImageUrl: `https://cdn.test/profile-images/${row.id}.jpg` },
  });
  const who = { userId: row.id, nickname: row.nickname };
  await agree(who);
  return who;
};

/** The heart of SPEC §7: the two kinds of block never touch each other. */
async function anonymousWriting() {
  const {
    leagueId,
    members: [a, b, c],
  } = await room();
  await befriend(a, b);
  await say(a, leagueId, '채팅');
  const signed = await writePost(a, '공개 글');
  const hidden = await writePost(a, '익명 글', true);
  const others = await writePost(c, '다른 사람의 글');
  await writeComment(a, others, '공개 댓글');
  const quiet = await writeComment(a, others, '익명 댓글', { anonymous: true });
  await writeComment(c, others, '내 댓글');
  const all = ['다른 사람의 글', '익명 글', '공개 글'];
  assert.deepEqual(await bodiesOf(b), all);

  // By nickname: signed writing goes, anonymous writing must stay.
  const named = await blockMember(b, leagueId, a);
  assert.deepEqual(await bodiesOf(b), ['다른 사람의 글', '익명 글']);
  assert.equal((await feed(b)).pagination.total, 2);
  assert.deepEqual(await lines(b, others), ['내 댓글', '익명 댓글']);
  assert.equal((await thread(b, others)).pagination.total, 2);
  assert.equal(
    (await communityReads.post(as(b), others)).data.post.commentCount,
    2,
  );
  await refuses(communityReads.post(as(b), signed), 'COMMUNITY_POST_NOT_FOUND');
  await refuses(
    communityReads.comments(as(b), signed, {}),
    'COMMUNITY_POST_NOT_FOUND',
  );
  assert.equal(
    (await communityReads.post(as(b), hidden)).data.post.body,
    '익명 글',
  );
  for (const other of [a, c]) assert.deepEqual(await bodiesOf(other), all);
  pass('a nickname block hides signed writing and leaves anonymous writing');

  await blocks.unblock(b.userId, named.blockId);
  assert.deepEqual(await bodiesOf(b), all);
  await friends.request(a.userId, { userId: b.userId });
  const pending = await db.friendship.findFirstOrThrow({
    where: { requesterUserId: a.userId },
  });
  await friends.respond(b.userId, pending.id, true);

  // From an anonymous comment: only anonymous writing goes, everywhere.
  const secret = await blocks.block(b.userId, { commentId: quiet });
  assert.deepEqual(secret.block, {
    blockId: secret.block.blockId,
    kind: 'anonymous',
    nickname: null,
    profileImageUrl: null,
    blockedOn: secret.block.blockedOn,
  });
  assert.deepEqual(await bodiesOf(b), ['다른 사람의 글', '공개 글']);
  assert.deepEqual(await lines(b, others), ['내 댓글', '공개 댓글']);
  await refuses(communityReads.post(as(b), hidden), 'COMMUNITY_POST_NOT_FOUND');
  assert.deepEqual(await states(b, leagueId), ['text:shown']);
  assert.equal(await friendsOf(b), 1);
  assert.equal(
    (await reads.members(b.userId, leagueId)).members.some(
      (row) => row.blockId !== null,
    ),
    false,
    'the member list does not know about it',
  );
  await friends.remove(a.userId, pending.id);
  await friends.request(a.userId, { userId: b.userId });
  pass('an anonymous block hides anonymous writing and touches nothing else');

  // Both at once: two rows with nothing in common, and never a hint.
  const both = await blockMember(b, leagueId, a);
  const list = await blocks.list(b.userId);
  assert.deepEqual(
    list.blocks.map((row) => row.kind),
    ['member', 'anonymous'],
  );
  assert.deepEqual(Object.keys(list.blocks[0]), Object.keys(list.blocks[1]));
  const responses = JSON.stringify([secret, list.blocks[1]]);
  for (const identity of [a.userId, a.nickname, both.blockId])
    assert.equal(responses.includes(identity), false);
  assert.deepEqual(await bodiesOf(b), ['다른 사람의 글']);
  await blocks.unblock(b.userId, both.blockId);
  assert.deepEqual(await bodiesOf(b), ['다른 사람의 글', '공개 글']);
  // The same answer whether the other kind of block is there or not.
  const again = await blocks.block(b.userId, { postId: hidden });
  assert.deepEqual(again, secret);
  await blocks.unblock(b.userId, secret.block.blockId);
  assert.deepEqual(await bodiesOf(b), all);
  await refuses(blocks.block(a.userId, { postId: hidden }), 'USER_BLOCK_SELF');
  await refuses(
    blocks.block(b.userId, { postId: randomUUID() }),
    'COMMUNITY_POST_NOT_FOUND',
  );
  assert.equal(
    (await blocks.block(b.userId, { postId: signed })).block.nickname,
    a.nickname,
  );
  pass('no answer connects the anonymous author with the nickname');
}

async function threads() {
  const [author, noisy, reader, other] = [
    await plain(),
    await plain(),
    await plain(),
    await plain(),
  ];
  const post = await writePost(author, '댓글이 많은 글');
  const first = await writeComment(noisy, post, '차단될 댓글');
  await writeComment(other, post, '남은 답글', { parentCommentId: first });
  await writeComment(noisy, post, '차단될 답글', { parentCommentId: first });
  const alone = await writeComment(noisy, post, '답글도 차단');
  await writeComment(noisy, post, '차단된 답글만', { parentCommentId: alone });
  const erased = await writeComment(noisy, post, '지운 댓글');
  await community.deleteComment(as(noisy), erased);
  await writeComment(other, post, '보통 댓글');
  const before = await lines(reader, post);
  assert.deepEqual(before, [
    '보통 댓글',
    '(삭제)',
    '답글도 차단',
    '차단된 답글만',
    '차단될 댓글',
    '남은 답글',
    '차단될 답글',
  ]);
  await blocks.block(reader.userId, { commentId: first });
  assert.deepEqual(await lines(reader, post), [
    '보통 댓글',
    '(삭제)',
    '(차단)',
    '남은 답글',
  ]);
  const page = await thread(reader, post, { limit: '3' });
  assert.equal(page.pagination.total, 4);
  const rest = await thread(reader, post, { limit: '3', offset: '3' });
  assert.deepEqual(
    [...page.comments, ...rest.comments].map((row) => row.id).length,
    4,
  );
  assert.deepEqual(
    (await thread(reader, post, { sort: 'likes' })).comments.map((c) => c.id),
    [...page.comments, ...rest.comments].map((row) => row.id),
  );
  const place = page.comments[2];
  assert.deepEqual(
    [place.deleted, place.author, place.body, place.likeCount, place.mine],
    [true, null, null, 0, false],
  );
  assert.equal(JSON.stringify(place).includes(noisy.userId), false);
  assert.equal(
    (await communityReads.post(as(reader), post)).data.post.commentCount,
    2,
  );
  assert.deepEqual(await lines(other, post), before);
  pass('a thread keeps a place for blocked comments others answered');

  // HOT is everyone's: a block hides the author's post, not other posts'
  // popularity that the blocked member helped to make.
  const hot = await writePost(author, '인기 글');
  const loud = await writePost(noisy, '차단된 사람의 인기 글');
  const crowd = [await plain(), await plain(), await plain(), await plain()];
  for (const who of [...crowd, noisy]) {
    await community.setPostLike(as(who), hot, true);
    await writeComment(who, hot, `응원 ${randomUUID()}`);
  }
  for (const who of [...crowd, author]) {
    await community.setPostLike(as(who), loud, true);
    await writeComment(who, loud, `응원 ${randomUUID()}`);
  }
  assert.equal((await bodiesOf(other, 'hot')).includes('인기 글'), true);
  assert.equal(
    (await bodiesOf(other, 'hot')).includes('차단된 사람의 인기 글'),
    true,
  );
  const mine = await feed(reader, 'hot');
  assert.deepEqual(
    mine.posts.map((row) => row.body),
    (await bodiesOf(other, 'hot')).filter(
      (body) => body !== '차단된 사람의 인기 글',
    ),
  );
  assert.equal(mine.pagination.total, mine.posts.length);
  const shown = mine.posts.find((row) => row.id === hot)!;
  assert.deepEqual([shown.isHot, shown.commentCount], [true, 4]);
  pass('HOT stays the same list without the blocked authors');
}

const reportInput = (over: Record<string, unknown> = {}) => ({
  reason: 'AD_SPAM',
  ...over,
});
const openReports = (leagueId: string) =>
  db.friendLeagueReport.findMany({
    where: { leagueId, resolvedAt: null },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
const evidenceOf = (row: { evidence: unknown }) =>
  row.evidence as LeagueReportEvidence;

async function reporting() {
  const {
    leagueId,
    members: [a, b, c],
  } = await room();
  const text = await say(a, leagueId, '리딩방 오세요 카톡 ID');
  const photo = await sendPhoto(a, leagueId, 2);
  const trade = await shareTrade(a, leagueId);
  const report = (who: Who, over: Record<string, unknown>) =>
    reports.report(who.userId, leagueId, reportInput(over));

  assert.deepEqual(
    await report(b, {
      messageId: text.messageId,
      note: '  광고예요  ',
      block: true,
    }),
    { replayed: false, blocked: true },
  );
  await report(c, { messageId: text.messageId, reason: 'FLOOD' });
  await report(b, { messageId: photo.messageId });
  await report(b, { messageId: trade.messageId });
  assert.deepEqual(await states(b, leagueId), [
    'text:blocked',
    'photo:blocked',
    'trade:blocked',
  ]);
  const rows = await openReports(leagueId);
  assert.deepEqual(
    rows.map((row) => row.target),
    ['message', 'message', 'photo', 'trade'],
  );
  assert.equal(rows[0].note, '광고예요');
  assert.deepEqual(evidenceOf(rows[0]), {
    leagueName: '주식 처음방',
    nickname: a.nickname,
    messages: [
      {
        sentAt: text.sentAt,
        body: '리딩방 오세요 카톡 ID',
        photos: [],
        trade: null,
      },
    ],
  });
  assert.equal(evidenceOf(rows[2]).messages[0].photos.length, 2);
  assert.equal(evidenceOf(rows[3]).messages[0].trade?.returnRate, '2.43');
  // Deleting afterwards does not reach the evidence.
  await photoWrites.removeOwn(a.userId, leagueId, text.messageId);
  assert.equal(
    evidenceOf((await openReports(leagueId))[0]).messages[0].body,
    '리딩방 오세요 카톡 ID',
  );
  pass('a report keeps what the message said, and can block in one step');

  await refuses(
    report(b, { messageId: text.messageId }),
    'FRIEND_LEAGUE_MESSAGE_NOT_FOUND',
  );
  assert.deepEqual(await report(b, { messageId: photo.messageId }), {
    replayed: true,
    blocked: false,
  });
  await refuses(
    report(a, { messageId: photo.messageId }),
    'FRIEND_LEAGUE_SELF_REPORT',
  );
  await refuses(
    report(await member(), { messageId: photo.messageId }),
    'FRIEND_LEAGUE_NOT_FOUND',
  );
  const system = await db.friendLeagueMessage.findFirstOrThrow({
    where: { leagueId, kind: 'system' },
  });
  await refuses(
    report(b, { messageId: system.id }),
    'FRIEND_LEAGUE_MESSAGE_NOT_FOUND',
  );
  for (const input of [
    {},
    { messageId: photo.messageId, memberId: 'x' },
    { messageId: photo.messageId, reason: 'NOPE' },
    { messageId: photo.messageId, note: 'ㅁ'.repeat(201) },
    { messageId: photo.messageId, block: 'yes' },
  ])
    await refuses(report(b, input), 'INVALID_FRIEND_LEAGUE_REPORT');
  // A refused report blocks nobody.
  const stranger = await room(2);
  await refuses(
    reports.report(
      c.userId,
      leagueId,
      reportInput({
        memberId: await memberIdOf(stranger.leagueId, stranger.members[0]),
        block: true,
      }),
    ),
    'FRIEND_LEAGUE_MEMBER_NOT_FOUND',
  );
  assert.deepEqual((await blocks.list(c.userId)).blocks, []);
  pass('only what a member can see and did not write themselves is reported');

  // A person: their latest messages the reporter can read, without photos.
  const late = await member();
  await join(late, leagueId);
  for (const index of [1, 2, 3, 4, 5, 6, 7])
    await say(a, leagueId, `도배 ${index}`);
  await sendPhoto(a, leagueId);
  await report(late, {
    memberId: await memberIdOf(leagueId, a),
    reason: 'FLOOD',
  });
  await report(b, { memberId: await memberIdOf(leagueId, late) });
  const people = (await openReports(leagueId)).filter(
    (row) => row.target === 'member',
  );
  assert.deepEqual(
    evidenceOf(people[0]).messages.map((row) => row.body),
    ['도배 4', '도배 5', '도배 6', '도배 7', null],
  );
  assert.deepEqual(evidenceOf(people[0]).messages.at(-1)?.photos, []);
  assert.deepEqual(evidenceOf(people[1]).messages, []);
  assert.equal(
    (await report(late, { memberId: await memberIdOf(leagueId, a) })).replayed,
    true,
    'one open report per person',
  );
  await refuses(
    report(late, { messageId: photo.messageId }),
    'FRIEND_LEAGUE_MESSAGE_NOT_FOUND',
  );
  pass('a report about a person shows only what the reporter could read');

  // Without the writing consent, while restricted, twice at once, ten an hour.
  const newcomer = await member();
  await join(newcomer, leagueId);
  const target = await say(a, leagueId, '동의 없이도 신고');
  await db.communitySanction.create({
    data: {
      userId: newcomer.userId,
      reason: 'FLOOD',
      hideContent: false,
      createdByUserId: c.userId,
    },
  });
  const racing = await Promise.all(
    Array.from({ length: 5 }, () =>
      report(newcomer, { messageId: target.messageId, block: true }),
    ),
  );
  assert.equal(racing.filter((row) => !row.replayed).length, 1);
  assert.equal((await blocks.list(newcomer.userId)).blocks.length, 1);
  for (let index = 0; index < 9; index += 1)
    await report(newcomer, {
      messageId: (await say(c, leagueId, `말 ${index}`)).messageId,
    });
  const last = await say(c, leagueId, '열한 번째');
  await refuses(
    report(newcomer, { messageId: last.messageId, block: true }),
    'COMMUNITY_RATE_LIMITED',
  );
  assert.equal((await blocks.list(newcomer.userId)).blocks.length, 1);
  pass('anyone in the room can report, once per message, ten times an hour');
}

async function administration() {
  const {
    leagueId,
    members: [a, b, c],
  } = await room();
  const admin = {
    userId: (await user('관리자')).id,
    role: 'admin' as const,
  };
  objects.clear();
  await db.friendLeagueReport.deleteMany();
  const photo = await sendPhoto(a, leagueId, 2);
  const text = await say(a, leagueId, '두 번 신고된 말');
  const report = (who: Who, over: Record<string, unknown>) =>
    reports.report(who.userId, leagueId, reportInput(over));
  await report(b, { messageId: photo.messageId, note: '사진' });
  await report(c, { messageId: photo.messageId, reason: 'ABUSE' });
  await report(b, { messageId: text.messageId });
  await report(b, { memberId: await memberIdOf(leagueId, a) });

  let list = (await console_.list(admin)).data;
  assert.equal(list.openCount, 4);
  assert.deepEqual(
    list.reports.map((row) => [
      row.target,
      row.targetReportCount,
      row.photoCount,
      row.excerpt,
      row.messageState,
    ]),
    [
      ['member', 1, 0, null, null],
      ['message', 1, 0, '두 번 신고된 말', 'active'],
      ['photo', 2, 2, null, 'active'],
      ['photo', 2, 2, null, 'active'],
    ],
  );
  const [person, words, second, first] = list.reports;
  const detail = (await console_.get(admin, first.id)).data;
  assert.equal(detail.member?.userId, a.userId);
  assert.equal(detail.report.note, '사진');
  assert.equal(detail.messages[0].photos.length, 2);
  assert.match(
    detail.messages[0].photos[0].url,
    /^https:\/\/cdn\.test\/league-images\//u,
  );
  assert.deepEqual(
    detail.otherReports.map((row) => row.reason.label),
    ['욕설·비방'],
  );
  assert.equal((await console_.get(admin, person.id)).data.messages.length, 2);
  // Who reported is not in any answer.
  for (const row of [detail, list, (await console_.get(admin, words.id)).data])
    for (const reporter of [b, c]) {
      assert.equal(JSON.stringify(row).includes(reporter.userId), false);
      assert.equal(JSON.stringify(row).includes(reporter.nickname), false);
    }
  await refuses(
    console_.get(admin, randomUUID()),
    'FRIEND_LEAGUE_REPORT_NOT_FOUND',
  );
  pass('the console lists reports with their evidence and never the reporter');

  published.length = 0;
  assert.deepEqual((await console_.removeMessage(admin, first.id)).data, {
    reportId: first.id,
    replayed: false,
  });
  assert.deepEqual(published, [
    { type: 'message_deleted', leagueId, messageId: photo.messageId },
  ]);
  for (const reader of [a, b, c])
    assert.equal((await states(reader, leagueId))[0], 'photo:deleted');
  assert.equal(objects.size, 2, 'evidence until the report is settled');
  assert.equal(
    (await console_.get(admin, second.id)).data.messages[0].photos.length,
    2,
  );
  assert.equal(
    (await console_.removeMessage(admin, second.id)).data.replayed,
    true,
  );
  await refuses(
    console_.removeMessage(admin, person.id),
    'INVALID_FRIEND_LEAGUE_REPORT',
  );
  pass('a removed message is gone from the room, not yet from the report');

  assert.deepEqual((await console_.resolve(admin, first.id)).data, {
    reportId: first.id,
    settled: 2,
    replayed: false,
  });
  assert.equal(objects.size, 0);
  assert.equal((await console_.resolve(admin, second.id)).data.replayed, true);
  const settled = (await console_.get(admin, first.id)).data;
  assert.equal(settled.report.messageState, 'deleted');
  assert.deepEqual(settled.messages[0].photos, []);
  assert.equal(settled.messages[0].photoCount, 2);
  await console_.resolve(admin, words.id);
  list = (await console_.list(admin, { limit: '2' })).data;
  assert.equal(list.openCount, 1);
  assert.equal(list.reports[0].id, person.id);
  assert.equal(list.pagination.nextOffset, 2);
  const audits = await db.operatorAuditLog.findMany({
    where: { actorUserId: admin.userId },
    select: { action: true, metadataJson: true },
  });
  for (const action of ['message.remove', 'report.resolve'])
    assert.equal(
      audits.some((row) => row.action === `operator.friend_league.${action}`),
      true,
    );
  assert.equal(JSON.stringify(audits).includes('두 번 신고된 말'), false);
  pass('settling a report lets go of the photos and of every report beside it');

  // The settled one follows the 60 days: the message and its copy.
  const old = new Date(Date.now() - 61 * DAY);
  await db.friendLeagueMessage.updateMany({
    where: { leagueId },
    data: { createdAt: old },
  });
  await db.$executeRaw`
    UPDATE friend_league_reports SET evidence = jsonb_set(evidence,
      '{messages,0,sentAt}', to_jsonb(${old.toISOString()}::text))
    WHERE league_id = ${leagueId}`;
  await new LeagueRetentionService(db).run(() => false);
  const gone = (await console_.get(admin, words.id)).data;
  assert.equal(gone.report.messageState, 'gone');
  assert.deepEqual(gone.messages, []);
  assert.equal(
    (await console_.list(admin)).data.reports.find((r) => r.id === words.id)
      ?.excerpt,
    null,
  );
  const open = (await console_.get(admin, person.id)).data;
  assert.equal(open.messages.length, 2, 'an open report keeps its evidence');
  await console_.resolve(admin, person.id);
  await new LeagueRetentionService(db).run(() => false);
  assert.deepEqual(
    (await console_.get(admin, person.id)).data.messages.map((m) => m.body),
    ['두 번 신고된 말'],
    'only what is past the 60 days leaves the copy',
  );
  assert.equal(await db.friendLeagueMessage.count({ where: { leagueId } }), 0);
  pass('once settled, nothing of a report outlives the 60 days');
}

async function races() {
  const {
    leagueId,
    members: [a, b],
  } = await room(2);
  for (let round = 0; round < 25; round += 1) {
    const [, request] = await Promise.allSettled([
      blockMember(b, leagueId, a),
      friends.request(a.userId, { userId: b.userId }),
    ]);
    if (request.status === 'rejected')
      await refuses(
        Promise.reject(request.reason as Error),
        'FRIEND_REQUEST_UNAVAILABLE',
      );
    assert.equal(
      await db.friendship.count({
        where: { OR: [{ lowUserId: a.userId }, { highUserId: a.userId }] },
      }),
      0,
      'a request never survives the block beside it',
    );
    const [block] = (await blocks.list(b.userId)).blocks;
    await blocks.unblock(b.userId, block.blockId);
  }
  // Both block each other at the same moment.
  await Promise.all([blockMember(a, leagueId, b), blockMember(b, leagueId, a)]);
  assert.equal((await blocks.list(a.userId)).blocks.length, 1);
  assert.equal((await blocks.list(b.userId)).blocks.length, 1);
  pass('a block and a friend request at once never leave both');

  // Its author deletes a message while it is reported: either the report has
  // the content, or the message was already gone.
  const other = await room(2);
  const seen = { reported: 0, gone: 0 };
  for (let round = 0; round < 40; round += 1) {
    const message = await sendPhoto(other.members[0], other.leagueId);
    // Either one may start first.
    const late = round % 4;
    const after = (ms: number) => new Promise((done) => setTimeout(done, ms));
    const [filed] = await Promise.allSettled([
      after(late).then(() =>
        reports.report(
          other.members[1].userId,
          other.leagueId,
          reportInput({ messageId: message.messageId }),
        ),
      ),
      after(3 - late).then(() =>
        photoWrites.removeOwn(
          other.members[0].userId,
          other.leagueId,
          message.messageId,
        ),
      ),
    ]);
    if (filed.status === 'rejected')
      await refuses(
        Promise.reject(filed.reason as Error),
        'FRIEND_LEAGUE_MESSAGE_NOT_FOUND',
      );
    seen[filed.status === 'fulfilled' ? 'reported' : 'gone'] += 1;
    const photos = await db.friendLeagueMessagePhoto.count({
      where: { messageId: message.messageId },
    });
    assert.equal(photos, filed.status === 'fulfilled' ? 1 : 0);
    await db.friendLeagueReport.deleteMany({
      where: { reporterUserId: other.members[1].userId },
    });
  }
  assert.equal(seen.reported > 0 && seen.gone > 0, true, JSON.stringify(seen));
  pass('a report and a deletion at once never lose the evidence');
}

void finish({
  memberBlock,
  anonymousWriting,
  threads,
  reporting,
  administration,
  races,
});
