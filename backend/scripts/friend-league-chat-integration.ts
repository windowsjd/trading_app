import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { WebSocket } from 'ws';
import type { ProfileImageStorageService } from '../src/auth/profile-image-storage.service';
import { CommunityPhotoCleanupService } from '../src/community/community-photo-cleanup.service';
import { LeagueChatReadService } from '../src/friend-leagues/chat-read.service';
import { LeagueChatWriteService } from '../src/friend-leagues/chat-write.service';
import { LeagueChannelService } from '../src/friend-leagues/league-channel.service';
import { LeagueEventsService } from '../src/friend-leagues/league-events.service';
import { LeagueRetentionService } from '../src/friend-leagues/league-retention.service';
import {
  announceLeagueMessages,
  announceLeagueOvertakes,
  readLeagueInvites,
  readLeagueRemovals,
  readLeagueResults,
} from '../src/notifications/push-league-sources';
import { RedisService } from '../src/redis/redis.service';
import {
  agree,
  chatReads,
  chatWrites,
  createLeague,
  db,
  endRound,
  events,
  finish,
  join,
  type Member,
  member,
  membership,
  pass,
  published,
  reads,
  refuses,
  rounds,
  say,
  trades,
} from './lib/friend-league-fixture';

/**
 * The league chat on PostgreSQL (docs/friend-league-contract.md §8-§10):
 * who may read and write, one message per request, photos, 60-day deletion,
 * pushes, and the socket channel across two servers when REDIS_URL is set.
 *   FRIEND_LEAGUE_DB_INTEGRATION=1 NODE_ENV=test DATABASE_URL=…_test \
 *     tsx scripts/friend-league-chat-integration.ts
 */
const DAY = 24 * 3_600_000;
const MINUTE = 60_000;

const jpeg = readFileSync(
  resolve(__dirname, '../test/fixtures/profile-image.jpg'),
);
const file = (buffer = jpeg) => ({
  buffer,
  size: buffer.length,
  mimetype: 'image/jpeg',
});
const objects = new Set<string>();
let storageFails = false;
const storage = {
  isConfigured: () => true,
  publicUrl: (key: string) => `https://cdn.test/${key}`,
  upload: (key: string) => {
    if (storageFails && objects.size > 0)
      return Promise.reject(new Error('storage'));
    objects.add(key);
    return Promise.resolve();
  },
  delete: (key: string) => {
    objects.delete(key);
    return Promise.resolve();
  },
} as unknown as ProfileImageStorageService;
const photoReads = new LeagueChatReadService(db, storage);
const cleanups = new CommunityPhotoCleanupService(db, storage);
const photoWrites = new LeagueChatWriteService(
  db,
  photoReads,
  events,
  cleanups,
  storage,
  trades,
);
const sendPhotos = (
  who: Member,
  leagueId: string,
  count: number,
  clientRequestId = randomUUID(),
) =>
  photoWrites.sendPhotos(
    who.userId,
    leagueId,
    JSON.stringify({ clientRequestId }),
    Array.from({ length: count }, () => file()),
  );

const pageOf = (who: Member, leagueId: string, query = {}) =>
  chatReads.page(who.userId, leagueId, query);
const bodies = async (who: Member, leagueId: string, query = {}) =>
  (await pageOf(who, leagueId, query)).messages.flatMap((message) =>
    message.kind === 'system' ? [] : (message.body ?? message.state),
  );
const chatOf = async (who: Member, leagueId: string) =>
  (await reads.overview(who.userId, leagueId)).chat;

async function room(size = 2, name?: string) {
  const members: Member[] = [];
  for (let index = 0; index < size; index += 1) members.push(await member());
  await agree(...members);
  const leagueId = await createLeague(members[0], name);
  for (const other of members.slice(1)) await join(other, leagueId);
  return { leagueId, members };
}

async function membersOnly() {
  const [owner, late, outsider] = [
    await member(),
    await member(),
    await member(),
  ];
  await agree(owner, late, outsider);
  const leagueId = await createLeague(owner);
  await say(owner, leagueId, '먼저 온 사람만 보는 말');
  await join(late, leagueId);
  await say(late, leagueId, '안녕하세요');

  assert.deepEqual(await bodies(owner, leagueId), [
    '먼저 온 사람만 보는 말',
    '안녕하세요',
  ]);
  assert.deepEqual(await bodies(late, leagueId), ['안녕하세요']);
  const seen = await pageOf(late, leagueId);
  assert.equal(seen.messages[0].system?.event, 'joined');
  // Asking for older pages does not reach past the join either.
  assert.deepEqual(
    (await pageOf(late, leagueId, { before: String(seen.messages[0].seq) }))
      .messages,
    [],
  );
  pass('a member never sees what was said before they joined');

  for (const work of [
    () => pageOf(outsider, leagueId),
    () => chatReads.media(outsider.userId, leagueId, {}),
    () => say(outsider, leagueId, '들어가도 될까요'),
    () => sendPhotos(outsider, leagueId, 1),
    () => chatWrites.markRead(outsider.userId, leagueId, 1),
    () =>
      chatWrites.setNotifications(outsider.userId, leagueId, { rank: false }),
  ])
    await refuses(work(), 'FRIEND_LEAGUE_NOT_FOUND');
  assert.equal(objects.size, 0);
  await membership.leave(late.userId, leagueId);
  await refuses(pageOf(late, leagueId), 'FRIEND_LEAGUE_NOT_FOUND');
  await refuses(say(late, leagueId, '나간 뒤'), 'FRIEND_LEAGUE_NOT_FOUND');
  await say(owner, leagueId, '떠난 뒤의 말');
  await join(late, leagueId);
  assert.deepEqual(await bodies(late, leagueId), []);
  pass('outsiders and former members can neither read nor write');
}

async function onceEach() {
  const {
    leagueId,
    members: [a, b],
  } = await room();
  const clientRequestId = randomUUID();
  const before = published.length;
  const same = await Promise.all(
    Array.from({ length: 6 }, () =>
      chatWrites.sendText(a.userId, leagueId, {
        clientRequestId,
        body: '한 번만',
      }),
    ),
  );
  assert.equal(new Set(same.map((row) => row.message.messageId)).size, 1);
  assert.equal(same.filter((row) => !row.replayed).length, 1);
  assert.equal(same[0].message.clientRequestId, clientRequestId);
  assert.deepEqual(await bodies(b, leagueId), ['한 번만']);
  assert.equal(published.length, before + 1);
  await refuses(
    chatWrites.sendText(a.userId, leagueId, {
      clientRequestId,
      body: '다른 말',
    }),
    'FRIEND_LEAGUE_IDEMPOTENCY_CONFLICT',
  );
  // Everyone may use the same id of their own.
  await chatWrites.sendText(b.userId, leagueId, {
    clientRequestId,
    body: '나도',
  });
  pass('the same request is one message, however often it arrives');

  const many = await Promise.all(
    Array.from({ length: 40 }, (_, index) =>
      say(index % 2 ? a : b, leagueId, `빠르게 ${index}`),
    ),
  );
  assert.equal(new Set(many.map((message) => message.seq)).size, 40);
  const all = await db.friendLeagueMessage.findMany({
    where: { leagueId },
    orderBy: { seq: 'asc' },
    select: { seq: true },
  });
  assert.deepEqual(
    all.map((row) => row.seq),
    all.map((_, index) => index + 1),
  );
  pass('many messages at once are all kept, numbered without a gap');

  // Older pages join up; `after` returns exactly what was missed.
  const newest = await pageOf(a, leagueId, { limit: '10' });
  assert.equal(newest.messages.length, 10);
  assert.equal(newest.hasMore, true);
  const older = await pageOf(a, leagueId, {
    before: String(newest.messages[0].seq),
    limit: '50',
  });
  assert.equal(
    older.messages.at(-1)?.seq,
    newest.messages[0].seq - 1,
    'pages join up',
  );
  assert.equal(older.hasMore, false);
  const missed = await pageOf(a, leagueId, {
    after: String(newest.lastSeq - 3),
  });
  assert.deepEqual(
    missed.messages.map((message) => message.seq),
    [newest.lastSeq - 2, newest.lastSeq - 1, newest.lastSeq],
  );
  for (const query of [
    { before: '-1' },
    { before: 'x' },
    { limit: '51' },
    { limit: '0' },
    { before: '1', after: '1' },
  ])
    await refuses(pageOf(a, leagueId, query), 'INVALID_FRIEND_LEAGUE_REQUEST');
  pass('pages before and after a message join up exactly');

  for (const body of ['', '   ', 'x'.repeat(501), 5, null])
    await refuses(
      chatWrites.sendText(a.userId, leagueId, {
        clientRequestId: randomUUID(),
        body,
      }),
      'INVALID_FRIEND_LEAGUE_MESSAGE',
    );
  await refuses(
    say(a, leagueId, 'open.kakao.com/o/abc 로 오세요'),
    'COMMUNITY_LINK_NOT_ALLOWED',
  );
  assert.equal(
    [...(await say(a, leagueId, '가'.repeat(500))).body!].length,
    500,
  );
  pass('a message is 1-500 characters without a link');
}

async function readingAndDeleting() {
  const {
    leagueId,
    members: [a, b, c],
  } = await room(3);
  const first = await say(a, leagueId, '하나');
  await say(a, leagueId, '둘');
  const last = await say(c, leagueId, '셋');
  const chat = await chatOf(b, leagueId);
  assert.equal(chat.unread, 3);
  assert.deepEqual(
    chat.messages.map((message) => message.body),
    ['둘', '셋'],
  );
  assert.equal((await chatOf(a, leagueId)).unread, 1, 'own messages are read');
  await chatWrites.markRead(b.userId, leagueId, first.seq);
  assert.equal((await chatOf(b, leagueId)).unread, 2);
  await chatWrites.markRead(b.userId, leagueId, 9_999);
  assert.equal(
    (await pageOf(b, leagueId)).lastReadSeq,
    last.seq,
    'never past the newest message',
  );
  await chatWrites.markRead(b.userId, leagueId, first.seq);
  assert.equal((await chatOf(b, leagueId)).unread, 0);
  await refuses(
    chatWrites.markRead(b.userId, leagueId, '3'),
    'INVALID_FRIEND_LEAGUE_REQUEST',
  );
  pass('unread counts what others wrote and only ever goes down by reading');

  const secret = await say(a, leagueId, '지울 말');
  await refuses(
    chatWrites.removeOwn(b.userId, leagueId, secret.messageId),
    'FRIEND_LEAGUE_MESSAGE_NOT_FOUND',
  );
  await chatWrites.removeOwn(a.userId, leagueId, secret.messageId);
  await chatWrites.removeOwn(a.userId, leagueId, secret.messageId);
  const gone = (await pageOf(b, leagueId)).messages.find(
    (message) => message.messageId === secret.messageId,
  );
  assert.equal(gone?.state, 'deleted');
  assert.equal(gone?.body, null);
  const stored = await db.friendLeagueMessage.findUniqueOrThrow({
    where: { id: secret.messageId },
  });
  assert.equal(stored.body, null);
  assert.equal((await chatOf(b, leagueId)).unread, 0);
  // Its request id still names it: a late retry does not bring it back.
  const retry = await chatWrites.sendText(a.userId, leagueId, {
    clientRequestId: stored.clientRequestId,
    body: '지울 말',
  });
  assert.equal(retry.message.state, 'deleted');
  pass('a member deletes only their own message; its text is gone at once');

  await db.userBlock.create({
    data: { blockerUserId: b.userId, blockedUserId: a.userId, kind: 'member' },
  });
  await say(a, leagueId, '차단된 사람의 말');
  await say(c, leagueId, '보이는 말');
  assert.equal((await chatOf(b, leagueId)).unread, 1);
  const masked = await pageOf(b, leagueId);
  assert.equal(
    JSON.stringify(masked).includes('차단된 사람의 말'),
    false,
    'the content never leaves the server',
  );
  assert.deepEqual(
    masked.messages.filter((m) => m.state === 'blocked').map((m) => m.sender),
    masked.messages.filter((m) => m.state === 'blocked').map(() => null),
  );
  assert.equal((await bodies(c, leagueId)).includes('차단된 사람의 말'), true);
  // A block made on an anonymous post says nothing here.
  await db.userBlock.create({
    data: {
      blockerUserId: b.userId,
      blockedUserId: c.userId,
      kind: 'anonymous',
    },
  });
  assert.equal((await bodies(b, leagueId)).includes('보이는 말'), true);
  pass('a blocked member is hidden from the reader who blocked them only');
}

async function rulesAndSanctions() {
  const [a, b] = [await member(), await member()];
  const leagueId = await createLeague(a);
  await join(b, leagueId);
  await refuses(say(a, leagueId, '동의 전'), 'COMMUNITY_RULES_NOT_ACCEPTED');
  await agree(a, b);
  await say(a, leagueId, '동의 후');
  await db.communitySanction.create({
    data: {
      userId: b.userId,
      reason: 'FLOOD',
      hideContent: false,
      endsAt: new Date(Date.now() + DAY),
      createdByUserId: a.userId,
    },
  });
  await refuses(say(b, leagueId, '제한 중'), 'COMMUNITY_RESTRICTED');
  await refuses(sendPhotos(b, leagueId, 1), 'COMMUNITY_RESTRICTED');
  assert.deepEqual(await bodies(b, leagueId), ['동의 후']);
  assert.equal(objects.size, 0);
  pass('rules come before the first message; a restricted member only reads');
}

async function photos() {
  const {
    leagueId,
    members: [a, b],
  } = await room();
  objects.clear();
  const clientRequestId = randomUUID();
  const sent = await sendPhotos(a, leagueId, 4, clientRequestId);
  assert.equal(sent.message.photos.length, 4);
  assert.equal(objects.size, 4);
  for (const key of objects)
    assert.match(key, /^league-images\/[0-9a-f-]{36}\.jpg$/u);
  const again = await sendPhotos(a, leagueId, 4, clientRequestId);
  assert.equal(again.replayed, true);
  assert.equal(objects.size, 4);
  await refuses(
    sendPhotos(a, leagueId, 3, clientRequestId),
    'FRIEND_LEAGUE_IDEMPOTENCY_CONFLICT',
  );
  await refuses(sendPhotos(a, leagueId, 5), 'COMMUNITY_TOO_MANY_PHOTOS');
  await refuses(sendPhotos(a, leagueId, 0), 'INVALID_FRIEND_LEAGUE_MESSAGE');
  await refuses(
    photoWrites.sendPhotos(
      a.userId,
      leagueId,
      JSON.stringify({ clientRequestId: randomUUID() }),
      [file(Buffer.from('not a photo'))],
    ),
    'INVALID_COMMUNITY_PHOTO',
  );
  await refuses(
    chatWrites.sendPhotos(
      a.userId,
      leagueId,
      JSON.stringify({ clientRequestId: randomUUID() }),
      [file()],
    ),
    'COMMUNITY_PHOTO_STORAGE_UNAVAILABLE',
  );
  storageFails = true;
  await refuses(sendPhotos(a, leagueId, 2), 'COMMUNITY_PHOTO_UPLOAD_FAILED');
  storageFails = false;
  assert.equal(objects.size, 4, 'a failed upload leaves nothing behind');
  assert.equal(await db.communityPhotoCleanup.count(), 0);
  pass('photos are validated, stored once and never left behind');

  // The gallery of the settings screen.
  const two = await sendPhotos(b, leagueId, 1);
  const media = await photoReads.media(a.userId, leagueId, { limit: '1' });
  assert.equal(media.messages[0].messageId, two.message.messageId);
  assert.equal(media.hasMore, true);
  const rest = await photoReads.media(a.userId, leagueId, {
    before: String(media.messages[0].seq),
  });
  assert.equal(rest.messages[0].messageId, sent.message.messageId);
  assert.equal(rest.hasMore, false);

  await photoWrites.removeOwn(a.userId, leagueId, sent.message.messageId);
  assert.equal(objects.size, 1);
  assert.equal(
    await db.friendLeagueMessagePhoto.count({
      where: { messageId: sent.message.messageId },
    }),
    0,
  );
  // Evidence of an open report stays until the report is settled.
  await db.friendLeagueReport.create({
    data: {
      leagueId,
      reporterUserId: a.userId,
      reportedUserId: b.userId,
      target: 'photo',
      messageId: two.message.messageId,
      reason: 'INAPPROPRIATE_MEDIA',
      evidence: {},
    },
  });
  await photoWrites.removeOwn(b.userId, leagueId, two.message.messageId);
  assert.equal(objects.size, 1);
  assert.deepEqual(
    (await photoReads.media(a.userId, leagueId, {})).messages,
    [],
  );
  pass('a deleted photo goes from the room and the storage, unless reported');
}

async function sixtyDays() {
  const {
    leagueId,
    members: [a, b],
  } = await room();
  objects.clear();
  const old = [
    await say(a, leagueId, '61일 전의 말'),
    (await sendPhotos(a, leagueId, 2)).message,
    await say(b, leagueId, '신고된 61일 전의 말'),
  ];
  const kept = await say(a, leagueId, '59일 전의 말');
  const age = (messageId: string, days: number) =>
    db.friendLeagueMessage.update({
      where: { id: messageId },
      data: { createdAt: new Date(Date.now() - days * DAY) },
    });
  for (const { messageId } of old) await age(messageId, 61);
  await age(kept.messageId, 59);
  const report = await db.friendLeagueReport.create({
    data: {
      leagueId,
      reporterUserId: a.userId,
      reportedUserId: b.userId,
      target: 'message',
      messageId: old[2].messageId,
      reason: 'ABUSE',
      evidence: { body: '신고된 61일 전의 말' },
    },
  });
  // Not shown any more even before the deletion has run.
  assert.deepEqual(await bodies(a, leagueId), ['59일 전의 말']);
  const retention = new LeagueRetentionService(db);
  const first = await retention.run(() => false);
  assert.equal(first?.messages, 2);
  assert.equal(first?.photos, 2);
  const left = async () =>
    (
      await db.friendLeagueMessage.findMany({
        where: { leagueId, kind: { not: 'system' } },
        orderBy: { seq: 'asc' },
        select: { id: true },
      })
    ).map((row) => row.id);
  assert.deepEqual(await left(), [old[2].messageId, kept.messageId]);
  assert.equal(objects.size, 2, 'queued, not yet removed');
  await cleanups.runDue();
  assert.equal(objects.size, 0);
  assert.equal(await db.communityPhotoCleanup.count(), 0);
  pass('60 days after sending, text, photos and files are gone');

  await db.friendLeagueReport.update({
    where: { id: report.id },
    data: { resolvedAt: new Date(), resolvedByUserId: a.userId },
  });
  assert.equal((await retention.run(() => false))?.messages, 1);
  assert.deepEqual(await left(), [kept.messageId]);
  const after = await db.friendLeagueReport.findUniqueOrThrow({
    where: { id: report.id },
  });
  assert.equal(after.messageId, null, 'the report outlives its message');
  assert.deepEqual(after.evidence, { body: '신고된 61일 전의 말' });
  await db.friendLeagueReport.update({
    where: { id: report.id },
    data: { createdAt: new Date(Date.now() - 366 * DAY) },
  });
  assert.equal((await retention.run(() => false))?.reports, 1);
  process.env.DATA_RETENTION_CLEANUP_ENABLED = 'false';
  assert.equal(await retention.run(() => false), null);
  delete process.env.DATA_RETENTION_CLEANUP_ENABLED;
  pass('a reported message waits for its report; a settled one goes next time');
}

const pushesOf = (who: Member) =>
  db.pushNotification.findMany({
    where: { userId: who.userId },
    orderBy: { createdAt: 'asc' },
    select: { type: true, title: true, body: true, data: true },
  });
const device = (who: Member) =>
  db.pushDevice.create({
    data: {
      userId: who.userId,
      token: `ExponentPushToken[${randomUUID()}]`,
      platform: 'android',
      registeredAt: new Date(),
    },
  });

async function messagePushes() {
  const {
    leagueId,
    members: [a, b, c],
  } = await room(3, '주식 처음방');
  await device(a);
  await device(b);
  const later = (ms: number) => new Date(Date.now() + ms);
  await say(a, leagueId, '비밀 이야기 100만원');
  assert.equal(await announceLeagueMessages(db, new Date()), 0);
  // c has no device, a wrote it.
  assert.equal(await announceLeagueMessages(db, later(10_000)), 1);
  assert.equal(await announceLeagueMessages(db, later(20_000)), 0);
  let sent = await pushesOf(b);
  assert.deepEqual(sent[0], {
    type: 'friend_league_message',
    title: '주식 처음방',
    body: `${a.nickname}님의 새 메시지`,
    data: { v: 1, type: 'friend_league_message', uid: b.userId, leagueId },
  });
  for (let index = 0; index < 4; index += 1)
    await say(index % 2 ? a : c, leagueId, `더 ${index}`);
  assert.equal(await announceLeagueMessages(db, later(2 * MINUTE)), 1, 'a');
  assert.equal(
    await announceLeagueMessages(db, later(2 * MINUTE + 10_000)),
    0,
    'b was told less than three minutes ago',
  );
  assert.equal(await announceLeagueMessages(db, later(3 * MINUTE + 11_000)), 1);
  sent = await pushesOf(b);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].body, '새 메시지 5개');
  pass('unread messages of one room make one push in three minutes');

  // Reading ends the group: the next message is told at once.
  await chatWrites.markRead(b.userId, leagueId, 9_999);
  await say(a, leagueId, '읽은 뒤');
  assert.equal(await announceLeagueMessages(db, later(3 * MINUTE + 25_000)), 1);
  assert.equal((await pushesOf(b)).at(-1)?.body, `${a.nickname}님의 새 메시지`);

  // The open room marks it read before anything is sent.
  const seen = await say(a, leagueId, '보고 있는 말');
  await chatWrites.markRead(b.userId, leagueId, seen.seq);
  assert.equal(await announceLeagueMessages(db, later(10 * MINUTE)), 0);

  // Switches: this room, then the whole kind.
  await chatWrites.setNotifications(b.userId, leagueId, { messages: false });
  assert.equal((await chatOf(b, leagueId)).notifyMessages, false);
  await say(a, leagueId, '꺼둔 방');
  assert.equal(await announceLeagueMessages(db, later(20 * MINUTE)), 0);
  await chatWrites.setNotifications(b.userId, leagueId, { messages: true });
  await db.notificationPreference.create({
    data: { userId: b.userId, friendLeague: false },
  });
  assert.equal(await announceLeagueMessages(db, later(20 * MINUTE)), 0);
  await db.notificationPreference.update({
    where: { userId: b.userId },
    data: { friendLeague: true },
  });
  await db.userBlock.create({
    data: { blockerUserId: b.userId, blockedUserId: a.userId, kind: 'member' },
  });
  assert.equal(await announceLeagueMessages(db, later(20 * MINUTE)), 0);
  await say(c, leagueId, '차단하지 않은 사람');
  assert.equal(await announceLeagueMessages(db, later(21 * MINUTE)), 2, 'a, b');
  assert.equal((await pushesOf(b)).at(-1)?.body, `${c.nickname}님의 새 메시지`);
  pass('reading, both switches and a block all keep a push from being made');

  const large = await room(11);
  for (const who of large.members) await device(who);
  await say(large.members[0], large.leagueId, '큰 방');
  assert.equal(await announceLeagueMessages(db, later(10_000)), 0);
  await chatWrites.setNotifications(large.members[3].userId, large.leagueId, {
    messages: true,
  });
  assert.equal(await announceLeagueMessages(db, later(10_000)), 1);
  await membership.remove(
    large.members[0].userId,
    large.leagueId,
    (
      await db.friendLeagueMember.findFirstOrThrow({
        where: {
          leagueId: large.leagueId,
          userId: large.members[5].userId,
        },
      })
    ).id,
  );
  // Ten are left: on by default again, for those who never chose.
  assert.equal(await announceLeagueMessages(db, later(10_000)), 8);
  pass('off by default with more than ten members, and a choice is kept');
}

async function otherPushes() {
  const {
    leagueId,
    members: [a, b, c],
  } = await room(3, '순위방');
  for (const who of [a, b, c]) await device(who);
  // 12:00 and 23:00 KST.
  const noon = new Date('2026-12-31T03:00:00.000Z');
  const night = new Date('2026-12-31T14:00:00.000Z');
  const dropped = {
    leagueId,
    leagueName: '순위방',
    userId: b.userId,
    rank: 3,
    overtakenByUserIds: [a.userId, c.userId],
  };
  assert.equal(await announceLeagueOvertakes(db, [dropped], night), 0);
  assert.equal(await announceLeagueOvertakes(db, [dropped], noon), 1);
  const after = (hours: number) => new Date(noon.getTime() + hours * 3_600_000);
  assert.equal(await announceLeagueOvertakes(db, [dropped], after(2)), 0);
  await db.userBlock.create({
    data: { blockerUserId: b.userId, blockedUserId: a.userId, kind: 'member' },
  });
  assert.equal(await announceLeagueOvertakes(db, [dropped], after(3)), 1);
  await chatWrites.setNotifications(b.userId, leagueId, { rank: false });
  assert.equal(await announceLeagueOvertakes(db, [dropped], after(7)), 0);
  assert.deepEqual(
    (await pushesOf(b)).map((row) => row.body),
    [
      `${a.nickname}님 외 1명이 나를 제쳤어요. 지금 3위예요.`,
      `${c.nickname}님 외 1명이 나를 제쳤어요. 지금 3위예요.`,
    ],
  );
  pass('a rank change is told every three hours at most and never at night');

  const from = new Date(Date.now() - MINUTE);
  const window = () => ({
    window: { from, to: new Date(Date.now() + MINUTE) },
    after: null,
    now: new Date(),
  });
  const invitee = await member();
  const invite = await db.friendLeagueInvite.create({
    data: {
      leagueId,
      inviterUserId: a.userId,
      inviteeUserId: invitee.userId,
      expiresAt: new Date(Date.now() + 7 * DAY),
    },
  });
  const invited = (await readLeagueInvites(db, window())).candidates.filter(
    (row) => row.userId === invitee.userId,
  );
  assert.equal(invited.length, 1);
  assert.equal(
    invited[0].copy.body,
    `${a.nickname}님이 '순위방'에 초대했어요.`,
  );
  assert.equal(invited[0].data.inviteId, invite.id);
  await db.userBlock.create({
    data: {
      blockerUserId: invitee.userId,
      blockedUserId: a.userId,
      kind: 'member',
    },
  });
  assert.equal(
    (await readLeagueInvites(db, window())).candidates.some(
      (row) => row.userId === invitee.userId,
    ),
    false,
  );
  pass('an invite is told once, unless the sender is blocked');

  await membership.leave(c.userId, leagueId);
  const round = await endRound(leagueId, 3 * MINUTE);
  await rounds.run(() => false);
  const results = (await readLeagueResults(db, window())).candidates.filter(
    (row) => row.data.leagueId === leagueId,
  );
  assert.deepEqual(
    results.map((row) => row.userId).sort(),
    [a.userId, b.userId].sort(),
  );
  assert.equal(results[0].data.roundId, round.id);

  const target = await db.friendLeagueMember.findFirstOrThrow({
    where: { leagueId, userId: b.userId },
  });
  await membership.remove(a.userId, leagueId, target.id);
  const removals = (await readLeagueRemovals(db, window())).candidates.filter(
    (row) => row.data.leagueId === leagueId,
  );
  assert.deepEqual(
    removals.map((row) => [row.userId, row.type]),
    [[b.userId, 'friend_league_removed']],
  );
  pass('results go to those who took part to the end, removals to the removed');
}

/** Two servers, each with its own sockets, over one real Redis. */
async function acrossServers() {
  if (!process.env.REDIS_URL) {
    console.log('SKIP FriendLeague across servers: REDIS_URL is not set');
    return;
  }
  type Sent = { type: string; messages?: Array<{ body: string }> };
  class Socket {
    readyState = WebSocket.OPEN;
    bufferedAmount = 0;
    readonly sent: Sent[] = [];
    send(text: string) {
      this.sent.push(JSON.parse(text) as Sent);
    }
    types = () => this.sent.map((message) => message.type);
  }
  const server = async () => {
    const redis = new RedisService();
    await redis.connect();
    const bus = new LeagueEventsService(redis);
    bus.onModuleInit();
    const channel = new LeagueChannelService(db, chatReads, bus);
    channel.onModuleInit();
    return { redis, bus, channel };
  };
  const servers = [await server(), await server()];
  const {
    leagueId,
    members: [a, b],
  } = await room();
  const open = async (index: number, who: Member) => {
    const socket = new Socket();
    await servers[index].channel.handle(socket as never, who.userId, {
      type: 'subscribe',
      leagueId,
    });
    return socket;
  };
  const until = async (what: string, done: () => boolean) => {
    for (let waited = 0; waited < 5_000; waited += 20) {
      if (done()) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.fail(`timed out: ${what}`);
  };
  await new Promise((resolve) => setTimeout(resolve, 300));
  const [mine, theirs] = [await open(0, a), await open(1, b)];
  const writer = new LeagueChatWriteService(
    db,
    chatReads,
    servers[0].bus,
    cleanups,
    storage,
    trades,
  );
  await writer.sendText(a.userId, leagueId, {
    clientRequestId: randomUUID(),
    body: '다른 서버로',
  });
  await until('delivery on both servers', () =>
    [mine, theirs].every((socket) => socket.sent.length === 2),
  );
  assert.equal(theirs.sent[1].messages?.[0].body, '다른 서버로');

  // The removal reaches the other server's socket.
  await db.friendLeagueMember.updateMany({
    where: { leagueId, userId: b.userId },
    data: { status: 'kicked', leftAt: new Date() },
  });
  servers[0].bus.publish({
    type: 'member_removed',
    leagueId,
    userId: b.userId,
  });
  await until('removal', () => theirs.types().at(-1) === 'unsubscribed');
  await writer.sendText(a.userId, leagueId, {
    clientRequestId: randomUUID(),
    body: '나간 사람은 못 보는 말',
  });
  await until('own delivery', () => mine.sent.length === 3);
  assert.equal(theirs.sent.length, 3);
  const refused = await open(1, b);
  assert.deepEqual(refused.types(), ['subscription_error']);
  for (const { redis, bus, channel } of servers) {
    channel.onModuleDestroy();
    await bus.onModuleDestroy();
    await redis.onModuleDestroy();
  }
  pass('messages and removals reach the sockets of every server');
}

void finish({
  membersOnly,
  onceEach,
  readingAndDeleting,
  rulesAndSanctions,
  photos,
  sixtyDays,
  messagePushes,
  otherPushes,
  acrossServers,
});
