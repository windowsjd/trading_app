jest.mock('argon2', () => ({
  hash: jest.fn(),
  verify: jest.fn(),
}));

jest.mock('../generated/prisma/client', () => ({
  PrismaClient: class PrismaClient {},
  RefreshTokenSessionStatus: {
    active: 'active',
    revoked: 'revoked',
  },
  UserStatus: {
    active: 'active',
    suspended: 'suspended',
    deleted: 'deleted',
  },
  UserRole: {
    user: 'user',
    operator: 'operator',
    admin: 'admin',
  },
}));

import { createHash } from 'node:crypto';
import { HttpException, HttpStatus } from '@nestjs/common';
import {
  RefreshTokenSessionStatus,
  UserRole,
  UserStatus,
} from '../generated/prisma/client';
import { AuthService } from './auth.service';
import {
  ACCEPTED_PRIVACY_VERSIONS,
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
} from './terms.constants';
import * as argon2 from 'argon2';

const mockedArgon2 = jest.mocked(argon2);

describe('AuthService', () => {
  const createdAt = new Date('2026-05-09T00:00:00.000Z');
  const refreshToken = 'r'.repeat(64);
  const nextRefreshToken = 's'.repeat(64);
  const refreshTokenHash = createHash('sha256')
    .update(refreshToken)
    .digest('hex');
  const futureExpiresAt = new Date('2030-01-01T00:00:00.000Z');
  const expiredAt = new Date('2020-01-01T00:00:00.000Z');

  const activeUser = {
    id: 'user-1',
    email: 'user@example.com',
    passwordHash: 'hashed-password',
    tokenVersion: 0,
    nickname: 'traderKim',
    profileImageUrl: null,
    role: UserRole.user,
    status: UserStatus.active,
    createdAt,
  };

  const createPrisma = () => {
    const prisma = {
      $transaction: jest.fn(),
      $queryRaw: jest.fn().mockResolvedValue([activeUser]),
      refreshTokenSession: {
        create: jest.fn().mockResolvedValue({ id: 'refresh-session-1' }),
        findUnique: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      user: {
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      // Signup re-applies a community restriction kept from a deleted
      // account with the same email (none by default).
      communitySanctionCarryover: {
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      communitySanction: { create: jest.fn() },
    };

    prisma.$transaction.mockImplementation(
      async (callback: (tx: typeof prisma) => unknown) => callback(prisma),
    );

    return prisma;
  };

  const createService = (
    options: {
      refreshTtl?: string | undefined;
      secret?: string | undefined;
      ttl?: string | undefined;
    } = {},
  ) => {
    const prisma = createPrisma();
    const jwtService = {
      signAsync: jest.fn().mockResolvedValue('access-token'),
    };
    const configService = {
      get: jest.fn((key: string) => {
        if (key === 'JWT_ACCESS_SECRET') {
          return options.secret === undefined ? 'test-secret' : options.secret;
        }

        if (key === 'JWT_ACCESS_TTL') {
          return options.ttl === undefined ? '15m' : options.ttl;
        }

        if (key === 'REFRESH_TOKEN_TTL') {
          return Object.prototype.hasOwnProperty.call(options, 'refreshTtl')
            ? options.refreshTtl
            : '7d';
        }

        return undefined;
      }),
    };
    const verification = {
      limit: jest.fn(),
      consume: jest.fn().mockResolvedValue({ verifiedAt: createdAt }),
    };
    const service = new AuthService(
      prisma as never,
      jwtService as never,
      configService as never,
      verification as never,
    );

    return { configService, jwtService, prisma, service, verification };
  };

  /** The signup screen's three required boxes and both document versions. */
  const consent = {
    ageConfirmed: true,
    termsAgreed: true,
    termsVersion: CURRENT_TERMS_VERSION,
    privacyAgreed: true,
    privacyVersion: CURRENT_PRIVACY_VERSION,
  };

  const hashToken = (token: string) =>
    createHash('sha256').update(token).digest('hex');

  const expectHttpError = async (
    promise: Promise<unknown>,
    status: HttpStatus,
    code: string,
  ) => {
    try {
      await promise;
      throw new Error('Expected request to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      const httpError = error as HttpException;
      expect(httpError.getStatus()).toBe(status);
      expect(httpError.getResponse()).toMatchObject({
        success: false,
        error: {
          code,
        },
      });
    }
  };

  const expectRefreshSessionCreate = (
    prisma: ReturnType<typeof createPrisma>,
    userId = activeUser.id,
  ) => {
    expect(prisma.refreshTokenSession.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId,
          tokenHash: expect.any(String),
          status: RefreshTokenSessionStatus.active,
          expiresAt: expect.any(Date),
        }),
        select: {
          id: true,
        },
      }),
    );
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockedArgon2.hash.mockResolvedValue('hashed-password');
    mockedArgon2.verify.mockResolvedValue(true);
  });

  it('signs up an active user, stores passwordHash, creates a refresh session, and hides secrets', async () => {
    const { jwtService, prisma, service } = createService();
    prisma.user.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);
    prisma.user.create.mockResolvedValueOnce({
      id: activeUser.id,
      email: activeUser.email,
      nickname: activeUser.nickname,
      role: activeUser.role,
      status: activeUser.status,
    });

    const before = Date.now();
    const response = await service.signup({
      email: 'USER@example.com ',
      password: 'Password123!',
      nickname: ' traderKim ',
      ...consent,
    });

    expect(mockedArgon2.hash).toHaveBeenCalledWith('Password123!');
    expect(prisma.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          email: 'user@example.com',
          passwordHash: 'hashed-password',
          emailVerifiedAt: createdAt,
          nickname: 'traderKim',
          role: UserRole.user,
          status: UserStatus.active,
          termsVersion: CURRENT_TERMS_VERSION,
          ageConfirmedAt: expect.any(Date) as Date,
          termsAgreedAt: expect.any(Date) as Date,
          privacyVersion: CURRENT_PRIVACY_VERSION,
          privacyAgreedAt: expect.any(Date) as Date,
        },
      }),
    );
    // One server instant for the three boxes, never a client-supplied time;
    // the notice-era `termsAcceptedAt` is not written for a checkbox signup.
    const createCalls = prisma.user.create.mock.calls as unknown as Array<
      [
        {
          data: {
            ageConfirmedAt: Date;
            termsAgreedAt: Date;
            privacyAgreedAt: Date;
            termsAcceptedAt?: Date;
          };
        },
      ]
    >;
    const stored = createCalls[0][0].data;
    expect(stored.termsAcceptedAt).toBeUndefined();
    expect(stored.termsAgreedAt.getTime()).toBe(
      stored.ageConfirmedAt.getTime(),
    );
    expect(stored.privacyAgreedAt.getTime()).toBe(
      stored.ageConfirmedAt.getTime(),
    );
    expect(stored.ageConfirmedAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(stored.ageConfirmedAt.getTime()).toBeLessThanOrEqual(Date.now());
    expect(jwtService.signAsync).toHaveBeenCalledWith(
      { sub: activeUser.id, tv: 0 },
      { secret: 'test-secret', expiresIn: '15m' },
    );
    expect(response).toEqual({
      success: true,
      data: {
        user: {
          id: activeUser.id,
          email: activeUser.email,
          nickname: activeUser.nickname,
          role: activeUser.role,
          status: activeUser.status,
        },
        tokens: {
          accessToken: 'access-token',
          refreshToken: expect.any(String),
          accessTokenExpiresIn: '15m',
          refreshTokenExpiresAt: expect.any(String),
        },
      },
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expectRefreshSessionCreate(prisma);
    const storedTokenHash =
      prisma.refreshTokenSession.create.mock.calls[0][0].data.tokenHash;
    expect(storedTokenHash).not.toBe(response.data.tokens.refreshToken);
    expect(storedTokenHash).toBe(hashToken(response.data.tokens.refreshToken));
    expect(JSON.stringify(response)).not.toContain('passwordHash');
  });

  it.each(['2026-12-15', '2026-11-21', '2026-10-20'])(
    'records the earlier privacy version %s the installed app shows',
    async (privacyVersion) => {
      const { prisma, service } = createService();
      prisma.user.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);
      prisma.user.create.mockResolvedValueOnce({
        id: activeUser.id,
        email: activeUser.email,
        nickname: activeUser.nickname,
        role: activeUser.role,
        status: activeUser.status,
      });

      expect(CURRENT_PRIVACY_VERSION).toBe('2026-12-15.2');
      expect(ACCEPTED_PRIVACY_VERSIONS).toEqual([
        '2026-12-15.2',
        '2026-12-15',
        '2026-11-21',
        '2026-10-20',
      ]);
      await service.signup({
        email: 'user@example.com',
        password: 'Password123!',
        nickname: 'traderKim',
        ...consent,
        privacyVersion,
      });

      // The member agreed to the text that app showed, not to the newer one.
      expect(prisma.user.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            termsVersion: CURRENT_TERMS_VERSION,
            privacyVersion,
            privacyAgreedAt: expect.any(Date) as Date,
          }) as unknown,
        }),
      );
    },
  );

  it('re-applies a community restriction kept from a deleted account with the same email', async () => {
    const { prisma, service } = createService();
    prisma.user.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);
    prisma.user.create.mockResolvedValueOnce({
      id: activeUser.id,
      email: activeUser.email,
      nickname: activeUser.nickname,
      role: activeUser.role,
      status: activeUser.status,
    });
    const endsAt = new Date(Date.now() + 3 * 24 * 3_600_000);
    prisma.communitySanctionCarryover.findMany.mockResolvedValueOnce([
      // expired: ignored
      {
        reason: 'FLOOD',
        endsAt: new Date(Date.now() - 1000),
        expiresAt: new Date(Date.now() - 1000),
      },
      { reason: 'ABUSE', endsAt, expiresAt: endsAt },
    ]);

    await service.signup({
      email: 'USER@example.com ',
      password: 'Password123!',
      nickname: 'traderKim',
      ...consent,
    });

    const [[lookup]] = prisma.communitySanctionCarryover.findMany.mock
      .calls as unknown as [[{ where: { emailHash: string } }]];
    // Same normalization as signup: trimmed, lower-cased email.
    expect(lookup.where.emailHash).toBe(
      createHash('sha256')
        .update('community-sanction:user@example.com')
        .digest('hex'),
    );
    expect(prisma.communitySanction.create).toHaveBeenCalledTimes(1);
    const [[created]] = prisma.communitySanction.create.mock
      .calls as unknown as [[{ data: Record<string, unknown> }]];
    expect(created.data.userId).toBe(activeUser.id);
    expect(created.data.reason).toBe('ABUSE');
    expect((created.data.endsAt as Date).getTime()).toBe(endsAt.getTime());
    expect(created.data.carriedOver).toBe(true);
    expect(created.data.hideContent).toBe(false);
    expect(prisma.communitySanctionCarryover.deleteMany).toHaveBeenCalledWith({
      where: { emailHash: lookup.where.emailHash },
    });
  });

  it('rejects duplicate email during signup', async () => {
    const { prisma, service } = createService();
    prisma.user.findUnique.mockResolvedValueOnce({ id: 'existing-user' });

    await expectHttpError(
      service.signup({
        email: 'user@example.com',
        password: 'Password123!',
        nickname: 'traderKim',
        ...consent,
      }),
      HttpStatus.CONFLICT,
      'EMAIL_ALREADY_EXISTS',
    );
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(prisma.refreshTokenSession.create).not.toHaveBeenCalled();
  });

  it('rejects duplicate nickname during signup', async () => {
    const { prisma, service } = createService();
    prisma.user.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({
      id: 'existing-user',
    });

    await expectHttpError(
      service.signup({
        email: 'user@example.com',
        password: 'Password123!',
        nickname: 'traderKim',
        ...consent,
      }),
      HttpStatus.CONFLICT,
      'NICKNAME_ALREADY_EXISTS',
    );
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(prisma.refreshTokenSession.create).not.toHaveBeenCalled();
  });

  const without = (key: keyof typeof consent) => {
    const fields: Record<string, unknown> = { ...consent };
    delete fields[key];
    return fields;
  };
  it.each([
    ['without the age confirmation', without('ageConfirmed')],
    ['with an unchecked age box', { ...consent, ageConfirmed: false }],
    ['with a non-boolean "true"', { ...consent, ageConfirmed: 'true' }],
    ['with a non-boolean 1', { ...consent, ageConfirmed: 1 }],
    ['without the terms version', without('termsVersion')],
    ['with another terms version', { ...consent, termsVersion: '2020-01-01' }],
    [
      'with a padded terms version',
      { ...consent, termsVersion: ` ${CURRENT_TERMS_VERSION}` },
    ],
    // 2026-11-13: the terms and the privacy policy are separate boxes.
    ['without the terms box', without('termsAgreed')],
    ['with an unchecked terms box', { ...consent, termsAgreed: false }],
    ['with a string terms box', { ...consent, termsAgreed: 'true' }],
    ['without the privacy box', without('privacyAgreed')],
    ['with an unchecked privacy box', { ...consent, privacyAgreed: false }],
    ['with a string privacy box', { ...consent, privacyAgreed: 'true' }],
    ['without the privacy version', without('privacyVersion')],
    [
      'with another privacy version',
      { ...consent, privacyVersion: '2020-01-01' },
    ],
    [
      'with a padded earlier privacy version',
      { ...consent, privacyVersion: ' 2026-10-20' },
    ],
    [
      'with a non-string privacy version',
      { ...consent, privacyVersion: ['2026-11-21'] },
    ],
    [
      'with the versions swapped into the wrong field',
      { ...consent, privacyVersion: 'privacy', termsVersion: 'terms' },
    ],
    // An app from before the checkboxes sends only the 16+ box and the
    // terms version: never treated as consent to the documents.
    [
      'from an app without the document boxes',
      { ageConfirmed: true, termsVersion: CURRENT_TERMS_VERSION },
    ],
  ])(
    'refuses signup %s before the email proof or anything else is used',
    async (_label, fields: Record<string, unknown>) => {
      const { prisma, service, verification } = createService();

      await expectHttpError(
        service.signup({
          email: 'user@example.com',
          password: 'Password123!',
          nickname: 'traderKim',
          verificationToken: 'proof',
          ...fields,
        }),
        HttpStatus.BAD_REQUEST,
        'AUTH_SIGNUP_CONSENT_REQUIRED',
      );
      expect(verification.limit).not.toHaveBeenCalled();
      expect(verification.consume).not.toHaveBeenCalled();
      expect(mockedArgon2.hash).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(prisma.refreshTokenSession.create).not.toHaveBeenCalled();
    },
  );

  it('updates my public profile fields and ignores internal body fields', async () => {
    const { prisma, service } = createService();
    prisma.user.findUnique
      .mockResolvedValueOnce(activeUser)
      .mockResolvedValueOnce(null);
    prisma.user.update.mockResolvedValueOnce({
      ...activeUser,
      nickname: 'newNickname',
      profileImageUrl: null,
    });

    const response = await service.updateMe('user-1', {
      nickname: ' newNickname ',
      email: 'attacker@example.com',
      status: UserStatus.deleted,
      passwordHash: 'leaked',
    } as never);

    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'user-1',
        },
        data: {
          nickname: 'newNickname',
        },
      }),
    );
    expect(
      JSON.stringify(prisma.user.update.mock.calls[0][0].data),
    ).not.toContain('passwordHash');
    expect(response).toMatchObject({
      success: true,
      data: {
        id: 'user-1',
        email: activeUser.email,
        nickname: 'newNickname',
        profileImageUrl: null,
        role: UserRole.user,
        status: UserStatus.active,
      },
    });
  });

  it.each(['https://attacker.example/photo.jpg', null])(
    'rejects PATCH profileImageUrl %s without applying other fields',
    async (profileImageUrl) => {
      const { prisma, service } = createService();
      prisma.user.findUnique.mockResolvedValue(activeUser);
      await expect(
        service.updateMe('user-1', {
          profileImageUrl,
          portfolioPublic: false,
        } as never),
      ).rejects.toMatchObject({
        response: { error: { code: 'PROFILE_IMAGE_READ_ONLY' } },
      });
      expect(prisma.user.update).not.toHaveBeenCalled();
    },
  );

  it('persists an explicit false and returns it from GET /me', async () => {
    const { prisma, service } = createService();
    prisma.user.findUnique.mockResolvedValue({
      ...activeUser,
      portfolioPublic: true,
    });
    prisma.user.update.mockResolvedValue({
      ...activeUser,
      portfolioPublic: false,
    });
    expect(
      (await service.updateMe('user-1', { portfolioPublic: false })).data
        .portfolioPublic,
    ).toBe(false);
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { portfolioPublic: false } }),
    );
    prisma.user.findUnique.mockResolvedValue({
      ...activeUser,
      portfolioPublic: false,
    });
    expect((await service.me('user-1')).data.portfolioPublic).toBe(false);
  });

  it.each(['false', 0, null, {}, []])(
    'rejects non-Boolean portfolio privacy: %p',
    async (value) => {
      const { prisma, service } = createService();
      prisma.user.findUnique.mockResolvedValue(activeUser);
      await expectHttpError(
        service.updateMe('user-1', { portfolioPublic: value }),
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
      );
      expect(prisma.user.update).not.toHaveBeenCalled();
    },
  );

  it('rejects duplicate nickname when updating my profile', async () => {
    const { prisma, service } = createService();
    prisma.user.findUnique
      .mockResolvedValueOnce(activeUser)
      .mockResolvedValueOnce({ id: 'user-2' });

    await expectHttpError(
      service.updateMe('user-1', {
        nickname: 'takenNickname',
      }),
      HttpStatus.CONFLICT,
      'NICKNAME_ALREADY_EXISTS',
    );
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('does not create a session when password reset wins the login race', async () => {
    const { prisma, service } = createService();
    prisma.user.findUnique.mockResolvedValueOnce(activeUser);
    prisma.$queryRaw.mockResolvedValueOnce([
      { ...activeUser, passwordHash: 'new-hash', tokenVersion: 1 },
    ]);
    await expectHttpError(
      service.login({ email: activeUser.email, password: 'Password123!' }),
      HttpStatus.UNAUTHORIZED,
      'INVALID_CREDENTIALS',
    );
    expect(prisma.refreshTokenSession.create).not.toHaveBeenCalled();
  });

  it('logs in and issues access and refresh tokens', async () => {
    const { jwtService, prisma, service } = createService();
    prisma.user.findUnique.mockResolvedValueOnce(activeUser);

    const response = await service.login({
      email: 'USER@example.com ',
      password: 'Password123!',
    });

    expect(mockedArgon2.verify).toHaveBeenCalledWith(
      'hashed-password',
      'Password123!',
    );
    expect(jwtService.signAsync).toHaveBeenCalledWith(
      { sub: activeUser.id, tv: 0 },
      { secret: 'test-secret', expiresIn: '15m' },
    );
    expect(response.data.tokens.accessToken).toBe('access-token');
    expect(response.data.tokens.refreshToken).toEqual(expect.any(String));
    expect(response.data.tokens.accessTokenExpiresIn).toBe('15m');
    expect(response.data.tokens.refreshTokenExpiresAt).toEqual(
      expect.any(String),
    );
    expectRefreshSessionCreate(prisma);
    expect(JSON.stringify(response)).not.toContain('passwordHash');
  });

  it('does not store the raw refresh token during login', async () => {
    const { prisma, service } = createService();
    prisma.user.findUnique.mockResolvedValueOnce(activeUser);

    const response = await service.login({
      email: 'user@example.com',
      password: 'Password123!',
    });
    const storedTokenHash =
      prisma.refreshTokenSession.create.mock.calls[0][0].data.tokenHash;

    expect(storedTokenHash).not.toBe(response.data.tokens.refreshToken);
    expect(storedTokenHash).toBe(hashToken(response.data.tokens.refreshToken));
  });

  it.each(['15m', '1h', '30s'])('accepts JWT_ACCESS_TTL=%s', async (ttl) => {
    const { jwtService, prisma, service } = createService({ ttl });
    prisma.user.findUnique.mockResolvedValueOnce(activeUser);

    await service.login({
      email: 'user@example.com',
      password: 'Password123!',
    });

    expect(jwtService.signAsync).toHaveBeenCalledWith(
      { sub: activeUser.id, tv: 0 },
      { secret: 'test-secret', expiresIn: ttl },
    );
  });

  it.each(['7d', '14d', '30d'])(
    'accepts REFRESH_TOKEN_TTL=%s',
    async (refreshTtl) => {
      const { prisma, service } = createService({ refreshTtl });
      prisma.user.findUnique.mockResolvedValueOnce(activeUser);

      await service.login({
        email: 'user@example.com',
        password: 'Password123!',
      });

      expectRefreshSessionCreate(prisma);
    },
  );

  it.each(['900', '15 m', '1y', '500ms'])(
    'rejects invalid JWT_ACCESS_TTL=%s',
    async (ttl) => {
      const { prisma, service } = createService({ ttl });
      prisma.user.findUnique.mockResolvedValueOnce(activeUser);

      await expectHttpError(
        service.login({
          email: 'user@example.com',
          password: 'Password123!',
        }),
        HttpStatus.INTERNAL_SERVER_ERROR,
        'AUTH_CONFIGURATION_ERROR',
      );
      expect(prisma.refreshTokenSession.create).not.toHaveBeenCalled();
    },
  );

  it.each(['900', '15 d', '500ms', '1y', ''])(
    'rejects invalid REFRESH_TOKEN_TTL=%s',
    async (refreshTtl) => {
      const { prisma, service } = createService({ refreshTtl });

      await expectHttpError(
        service.login({
          email: 'user@example.com',
          password: 'Password123!',
        }),
        HttpStatus.INTERNAL_SERVER_ERROR,
        'AUTH_CONFIGURATION_ERROR',
      );
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
      expect(prisma.refreshTokenSession.create).not.toHaveBeenCalled();
    },
  );

  it('fails closed when JWT_ACCESS_SECRET is missing', () => {
    const { service } = createService({ secret: '' });

    expect(() => service.onModuleInit()).toThrow(HttpException);
    try {
      service.onModuleInit();
    } catch (error) {
      const httpError = error as HttpException;
      expect(httpError.getStatus()).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
      expect(httpError.getResponse()).toMatchObject({
        success: false,
        error: {
          code: 'AUTH_CONFIGURATION_ERROR',
        },
      });
    }
  });

  it('fails closed when REFRESH_TOKEN_TTL is missing', () => {
    const { service } = createService({ refreshTtl: undefined });

    expect(() => service.onModuleInit()).toThrow(HttpException);
    try {
      service.onModuleInit();
    } catch (error) {
      const httpError = error as HttpException;
      expect(httpError.getStatus()).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
      expect(httpError.getResponse()).toMatchObject({
        success: false,
        error: {
          code: 'AUTH_CONFIGURATION_ERROR',
        },
      });
    }
  });

  it('rejects login with a wrong password', async () => {
    const { prisma, service } = createService();
    prisma.user.findUnique.mockResolvedValueOnce(activeUser);
    mockedArgon2.verify.mockResolvedValueOnce(false);

    await expectHttpError(
      service.login({
        email: 'user@example.com',
        password: 'wrong-password',
      }),
      HttpStatus.UNAUTHORIZED,
      'INVALID_CREDENTIALS',
    );
    expect(prisma.refreshTokenSession.create).not.toHaveBeenCalled();
  });

  it.each([UserStatus.suspended, UserStatus.deleted])(
    'rejects login for %s users',
    async (status) => {
      const { prisma, service } = createService();
      prisma.user.findUnique.mockResolvedValueOnce({
        ...activeUser,
        status,
      });

      await expectHttpError(
        service.login({
          email: 'user@example.com',
          password: 'Password123!',
        }),
        HttpStatus.FORBIDDEN,
        'USER_NOT_ACTIVE',
      );
      expect(prisma.refreshTokenSession.create).not.toHaveBeenCalled();
    },
  );

  it('rotates a valid refresh token and revokes the old session', async () => {
    const { jwtService, prisma, service } = createService();
    prisma.refreshTokenSession.findUnique.mockResolvedValueOnce({
      id: 'refresh-session-1',
      userId: activeUser.id,
      status: RefreshTokenSessionStatus.active,
      expiresAt: futureExpiresAt,
      user: {
        id: activeUser.id,
        email: activeUser.email,
        nickname: activeUser.nickname,
        status: UserStatus.active,
      },
    });
    prisma.refreshTokenSession.create.mockResolvedValueOnce({
      id: 'refresh-session-2',
    });

    const response = await service.refresh({
      refreshToken,
    });

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.refreshTokenSession.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tokenHash: refreshTokenHash,
        },
      }),
    );
    expect(prisma.refreshTokenSession.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'refresh-session-1',
          status: RefreshTokenSessionStatus.active,
        },
        data: expect.objectContaining({
          status: RefreshTokenSessionStatus.revoked,
          revokedAt: expect.any(Date),
          replacedBySessionId: 'refresh-session-2',
        }),
      }),
    );
    expect(jwtService.signAsync).toHaveBeenCalledWith(
      { sub: activeUser.id, tv: 0 },
      { secret: 'test-secret', expiresIn: '15m' },
    );
    expect(response.data.tokens.accessToken).toBe('access-token');
    expect(response.data.tokens.refreshToken).not.toBe(refreshToken);
    expect(response.data.tokens.refreshToken).toEqual(expect.any(String));
  });

  it('rejects reuse of a revoked refresh token', async () => {
    const { prisma, service } = createService();
    prisma.refreshTokenSession.findUnique.mockResolvedValueOnce({
      id: 'refresh-session-1',
      userId: activeUser.id,
      status: RefreshTokenSessionStatus.revoked,
      expiresAt: futureExpiresAt,
      user: {
        id: activeUser.id,
        email: activeUser.email,
        nickname: activeUser.nickname,
        status: UserStatus.active,
      },
    });

    await expectHttpError(
      service.refresh({
        refreshToken,
      }),
      HttpStatus.UNAUTHORIZED,
      'INVALID_REFRESH_TOKEN',
    );
    expect(prisma.refreshTokenSession.create).not.toHaveBeenCalled();
  });

  it('rejects expired refresh tokens', async () => {
    const { prisma, service } = createService();
    prisma.refreshTokenSession.findUnique.mockResolvedValueOnce({
      id: 'refresh-session-1',
      userId: activeUser.id,
      status: RefreshTokenSessionStatus.active,
      expiresAt: expiredAt,
      user: {
        id: activeUser.id,
        email: activeUser.email,
        nickname: activeUser.nickname,
        status: UserStatus.active,
      },
    });

    await expectHttpError(
      service.refresh({
        refreshToken,
      }),
      HttpStatus.UNAUTHORIZED,
      'INVALID_REFRESH_TOKEN',
    );
    expect(prisma.refreshTokenSession.create).not.toHaveBeenCalled();
  });

  it('rejects unknown refresh tokens', async () => {
    const { prisma, service } = createService();
    prisma.refreshTokenSession.findUnique.mockResolvedValueOnce(null);

    await expectHttpError(
      service.refresh({
        refreshToken,
      }),
      HttpStatus.UNAUTHORIZED,
      'INVALID_REFRESH_TOKEN',
    );
    expect(prisma.refreshTokenSession.create).not.toHaveBeenCalled();
  });

  it.each([UserStatus.suspended, UserStatus.deleted])(
    'rejects refresh for %s users',
    async (status) => {
      const { prisma, service } = createService();
      prisma.refreshTokenSession.findUnique.mockResolvedValueOnce({
        id: 'refresh-session-1',
        userId: activeUser.id,
        status: RefreshTokenSessionStatus.active,
        expiresAt: futureExpiresAt,
        user: {
          id: activeUser.id,
          email: activeUser.email,
          nickname: activeUser.nickname,
          status,
        },
      });

      await expectHttpError(
        service.refresh({
          refreshToken,
        }),
        HttpStatus.FORBIDDEN,
        'USER_NOT_ACTIVE',
      );
      expect(prisma.refreshTokenSession.create).not.toHaveBeenCalled();
    },
  );

  it('rejects missing or malformed refresh tokens', async () => {
    const { prisma, service } = createService();

    await expectHttpError(
      service.refresh({}),
      HttpStatus.UNAUTHORIZED,
      'INVALID_REFRESH_TOKEN',
    );
    await expectHttpError(
      service.refresh({
        refreshToken: 'not a token',
      }),
      HttpStatus.UNAUTHORIZED,
      'INVALID_REFRESH_TOKEN',
    );
    expect(prisma.refreshTokenSession.findUnique).not.toHaveBeenCalled();
  });

  it('revokes an active refresh session on logout without exposing token existence', async () => {
    const { prisma, service } = createService();

    await expect(
      service.logout({
        refreshToken,
      }),
    ).resolves.toEqual({
      success: true,
      data: {
        revoked: true,
      },
    });
    expect(prisma.refreshTokenSession.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tokenHash: refreshTokenHash,
          status: RefreshTokenSessionStatus.active,
        },
        data: expect.objectContaining({
          status: RefreshTokenSessionStatus.revoked,
          revokedAt: expect.any(Date),
        }),
      }),
    );
  });

  it('keeps logout idempotent for unknown or already revoked refresh tokens', async () => {
    const { prisma, service } = createService();
    prisma.refreshTokenSession.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(
      service.logout({
        refreshToken: nextRefreshToken,
      }),
    ).resolves.toEqual({
      success: true,
      data: {
        revoked: true,
      },
    });
  });

  it('revokes all active refresh sessions for the authenticated user on logout-all', async () => {
    const { prisma, service } = createService();

    await expect(service.logoutAll(activeUser.id)).resolves.toEqual({
      success: true,
      data: {
        revoked: true,
      },
    });
    expect(prisma.refreshTokenSession.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: activeUser.id,
          status: RefreshTokenSessionStatus.active,
        },
        data: expect.objectContaining({
          status: RefreshTokenSessionStatus.revoked,
          revokedAt: expect.any(Date),
        }),
      }),
    );
  });

  it('rejects logout-all without an authenticated user id', async () => {
    const { prisma, service } = createService();

    await expectHttpError(
      service.logoutAll(undefined),
      HttpStatus.UNAUTHORIZED,
      'UNAUTHORIZED',
    );
    expect(prisma.refreshTokenSession.updateMany).not.toHaveBeenCalled();
  });

  it('returns the current user without passwordHash', async () => {
    const { prisma, service } = createService();
    prisma.user.findUnique.mockResolvedValueOnce(activeUser);

    const response = await service.me(activeUser.id);

    expect(response).toEqual({
      success: true,
      data: {
        id: activeUser.id,
        email: activeUser.email,
        nickname: activeUser.nickname,
        profileImageUrl: null,
        role: UserRole.user,
        status: UserStatus.active,
        createdAt: createdAt.toISOString(),
      },
    });
    expect(JSON.stringify(response)).not.toContain('passwordHash');
  });
});
