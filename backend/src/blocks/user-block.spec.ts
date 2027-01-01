jest.mock('../generated/prisma/client', () => ({
  ...jest.requireActual<object>('../generated/prisma/enums'),
  PrismaClient: class PrismaClient {},
  Prisma: jest.requireActual<object>('@prisma/client/runtime/client'),
}));
jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
import { HttpException } from '@nestjs/common';
import { safePublicErrorMessage } from '../common/public-error-message';
import { FriendsService } from '../friends/friends.service';
import { USER_BLOCK_ERROR_MESSAGES } from './user-block.errors';
import { hiddenAuthors, isHiddenWriting } from './user-block.reader';
import { blockUser, blockView, UserBlockService } from './user-block.service';

/** 01:00 on 4 January in Korea. */
const at = new Date('2027-01-03T16:00:00.000Z');

async function failure(promise: Promise<unknown>) {
  const error: unknown = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(HttpException);
  const http = error as HttpException;
  const body = http.getResponse() as {
    error: { code: string; message: string };
  };
  return { status: http.getStatus(), ...body.error };
}

describe('the list of my blocks', () => {
  const person = { nickname: '민수', profileImageUrl: 'https://cdn/p.jpg' };

  it('gives an anonymous author as a date and nothing else', () => {
    // Even if a caller joined the account, it never leaves the server.
    const view = blockView({
      id: 'b1',
      kind: 'anonymous',
      createdAt: at,
      blocked: person,
    });
    expect(view).toEqual({
      blockId: 'b1',
      kind: 'anonymous',
      nickname: null,
      profileImageUrl: null,
      blockedOn: '2027-01-04',
    });
    expect(
      blockView({ id: 'b1', kind: 'anonymous', createdAt: at, blocked: null }),
    ).toEqual(view);
  });

  it('gives a member by nickname, picture and date', () => {
    expect(
      blockView({ id: 'b2', kind: 'member', createdAt: at, blocked: person }),
    ).toEqual({
      blockId: 'b2',
      kind: 'member',
      ...person,
      blockedOn: '2027-01-04',
    });
  });
});

describe('what a block hides', () => {
  const minsu = { userId: 'minsu', anonymous: false };
  const secret = { userId: 'minsu', anonymous: true };

  it('keeps the two kinds apart', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { blockedUserId: 'minsu', kind: 'member' },
      { blockedUserId: 'jia', kind: 'anonymous' },
    ]);
    const hidden = await hiddenAuthors(
      { userBlock: { findMany } } as never,
      'me',
    );
    expect(hidden).toEqual({ members: ['minsu'], anonymous: ['jia'] });
    expect(isHiddenWriting(minsu, hidden)).toBe(true);
    expect(isHiddenWriting(secret, hidden)).toBe(false);
    expect(isHiddenWriting({ userId: 'jia', anonymous: false }, hidden)).toBe(
      false,
    );
    expect(isHiddenWriting({ userId: 'jia', anonymous: true }, hidden)).toBe(
      true,
    );
    expect(isHiddenWriting({ userId: null, anonymous: true }, hidden)).toBe(
      false,
    );
  });
});

/** A transaction that records which tables a block touches. */
function transaction(users = 2) {
  const touched: string[] = [];
  const step =
    (name: string, value: unknown = { count: 0 }) =>
    () => {
      touched.push(name);
      return Promise.resolve(value);
    };
  const tx = {
    $queryRaw: (sql: TemplateStringsArray) => {
      const lock = sql.join('?').includes('pg_advisory_xact_lock');
      touched.push(lock ? 'pair' : 'users');
      return Promise.resolve(
        Array.from({ length: users }, (_, index) => ({ id: String(index) })),
      );
    },
    userBlock: {
      createMany: step('block'),
      findUniqueOrThrow: step('read', { id: 'b1' }),
    },
    friendship: { deleteMany: step('friendship') },
    friendLeagueInvite: { updateMany: step('invites') },
  };
  return { tx: tx as never, touched };
}

describe('blockUser', () => {
  it('ends friendship and invites only for a block by nickname', async () => {
    const named = transaction();
    await blockUser(named.tx, 'me', 'minsu', 'member');
    expect(named.touched).toEqual([
      'users',
      'pair',
      'block',
      'friendship',
      'invites',
      'read',
    ]);
    // Anything more would show who the anonymous author is.
    const quiet = transaction();
    await blockUser(quiet.tx, 'me', 'minsu', 'anonymous');
    expect(quiet.touched).toEqual(['users', 'block', 'read']);
  });

  it('refuses oneself and an account that is gone', async () => {
    const { tx, touched } = transaction(1);
    await expect(
      failure(blockUser(tx, 'me', 'me', 'member')),
    ).resolves.toMatchObject({ status: 409, code: 'USER_BLOCK_SELF' });
    expect(touched).toEqual([]);
    await expect(
      failure(blockUser(tx, 'me', 'minsu', 'member')),
    ).resolves.toMatchObject({
      status: 404,
      code: 'USER_BLOCK_TARGET_NOT_FOUND',
    });
    expect(touched).toEqual(['users']);
  });
});

describe('UserBlockService.block', () => {
  const service = (client: object) =>
    new UserBlockService({
      $transaction: (work: (tx: unknown) => unknown) => work(client),
    } as never);

  it('takes exactly one target', async () => {
    for (const input of [
      {},
      { postId: 'p', commentId: 'c' },
      { postId: '' },
      { postId: 3 },
      { memberId: 'm' },
      { leagueId: 'l' },
      { userId: 'minsu' },
    ])
      await expect(
        failure(service({}).block('me', input)),
      ).resolves.toMatchObject({ status: 400, code: 'INVALID_USER_BLOCK' });
  });

  it('takes the kind from the writing, never from the request', async () => {
    const createMany = jest.fn().mockResolvedValue({ count: 1 });
    const { tx } = transaction();
    const client = {
      ...(tx as object),
      communityPost: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ userId: 'minsu', anonymous: true }),
      },
      userBlock: {
        createMany,
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 'b1',
          kind: 'anonymous',
          createdAt: at,
          blocked: { nickname: '민수', profileImageUrl: null },
        }),
      },
    };
    const answer = await service(client).block('me', {
      postId: 'p',
      kind: 'member',
    });
    expect(createMany).toHaveBeenCalledWith({
      data: [
        { blockerUserId: 'me', blockedUserId: 'minsu', kind: 'anonymous' },
      ],
      skipDuplicates: true,
    });
    expect(JSON.stringify(answer).includes('민수')).toBe(false);
    expect(JSON.stringify(answer).includes('minsu')).toBe(false);
  });
});

describe('POST /friends/requests across a block', () => {
  const friends = (blockerUserIds: string[]) => {
    const create = jest.fn().mockResolvedValue({ id: 'r1' });
    const client = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      user: { findUnique: jest.fn().mockResolvedValue({ status: 'active' }) },
      friendship: { create },
      userBlock: {
        findMany: jest
          .fn()
          .mockResolvedValue(
            blockerUserIds.map((blockerUserId) => ({ blockerUserId })),
          ),
      },
    };
    const service = new FriendsService({
      ...client,
      $transaction: (work: (tx: unknown) => unknown) => work(client),
    } as never);
    return { create, request: service.request('me', { userId: 'minsu' }) };
  };

  it('never says that the other side blocked me', async () => {
    const theirs = friends(['minsu']);
    const refusal = await failure(theirs.request);
    expect(refusal).toEqual({
      status: 409,
      code: 'FRIEND_REQUEST_UNAVAILABLE',
      message: 'A friend request cannot be sent right now.',
    });
    expect(/block/iu.test(refusal.code + refusal.message)).toBe(false);
    expect(theirs.create).not.toHaveBeenCalled();
  });

  it('says that I blocked them, also when both did', async () => {
    for (const blockers of [['me'], ['minsu', 'me']]) {
      const mine = friends(blockers);
      await expect(failure(mine.request)).resolves.toMatchObject({
        status: 409,
        code: 'FRIEND_REQUEST_TO_BLOCKED_USER',
      });
      expect(mine.create).not.toHaveBeenCalled();
    }
  });

  it('asks as before when nobody blocked', async () => {
    const open = friends([]);
    await expect(open.request).resolves.toEqual({
      success: true,
      data: { requestId: 'r1' },
    });
  });
});

it('every message is reviewed public copy', () => {
  expect(
    USER_BLOCK_ERROR_MESSAGES.filter(
      (message) => safePublicErrorMessage(message) === undefined,
    ),
  ).toEqual([]);
});
