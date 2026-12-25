jest.mock('../../src/generated/prisma/client', () => ({
  ...jest.requireActual<object>('../../src/generated/prisma/enums'),
  PrismaClient: class PrismaClient {},
  Prisma: jest.requireActual<object>('@prisma/client/runtime/client'),
}));

import { Prisma } from '../../src/generated/prisma/client';
import type { PrismaService } from '../../src/prisma/prisma.service';
import {
  buyAmount,
  joinRunningSeason,
  parseSeasonOptions,
  readMembers,
  TEST_ACCOUNTS,
  type Member,
} from '../local-season-test';
import { mergeRuntimeEnv } from './load-runtime-env';
import { buildLocalSeasonEnv, TEST_SYMBOLS } from './local-season-env';

const LOCAL_DB = 'postgresql://u:p@localhost:5432/trading_app?schema=public';
const REMOTE_DB = 'postgresql://u:p@db.example.com/app';
const files = {
  local: {
    DATABASE_URL: REMOTE_DB,
    REDIS_URL: 'rediss://cache.example.com:6379',
    KIS_MARKET_DATA_ENABLED: 'true',
    SCHEDULER_MARKET_CANDLE_SYNC_ENABLED: 'true',
    SOME_FUTURE_PROVIDER_ENABLED: 'true',
    EXCHANGE_RATE_API_KEY: 'fx-key',
  },
  development: {
    DATABASE_URL: LOCAL_DB,
    REDIS_URL: 'redis://localhost:6379',
    JWT_ACCESS_SECRET: 'jwt',
  },
  base: { DATABASE_URL: REMOTE_DB },
};

describe('local season environment', () => {
  it('never lets the shell or .env.local choose a server or a provider', () => {
    const env = buildLocalSeasonEnv(
      {
        PATH: '/bin',
        DATABASE_URL: REMOTE_DB,
        KIS_WEBSOCKET_STREAMING_ENABLED: 'true',
        RESEND_API_KEY: 're_real',
      },
      files,
    );
    // What the backend ends up with once it has read the env files itself.
    const backend = mergeRuntimeEnv(env, [
      files.local,
      files.development,
      files.base,
    ]);
    expect(backend).toEqual(env);
    expect(backend).toMatchObject({
      PATH: '/bin',
      DATABASE_URL: LOCAL_DB,
      REDIS_URL: 'redis://localhost:6379',
      JWT_ACCESS_SECRET: 'jwt',
      EXCHANGE_RATE_API_ENABLED: 'true',
      KOREA_EXIM_EXCHANGE_ENABLED: 'false',
      KIS_MARKET_DATA_ENABLED: 'false',
      KIS_WEBSOCKET_STREAMING_ENABLED: 'false',
      SCHEDULER_MARKET_CANDLE_SYNC_ENABLED: 'false',
      SOME_FUTURE_PROVIDER_ENABLED: '',
      RESEND_API_KEY: '',
      BINANCE_CRYPTO_SYMBOLS: TEST_SYMBOLS.join(','),
    });
    expect(TEST_SYMBOLS).toHaveLength(10);
  });

  it('refuses production, Render and CI', () => {
    for (const shell of [
      { NODE_ENV: 'production' },
      { RENDER: 'true' },
      { CI: 'true' },
    ])
      expect(() => buildLocalSeasonEnv(shell, files)).toThrow(/개발용 컴퓨터/);
  });

  it('refuses a remote or missing local server instead of falling back', () => {
    for (const development of [
      { ...files.development, DATABASE_URL: REMOTE_DB },
      { ...files.development, REDIS_URL: 'rediss://cache.example.com' },
      { REDIS_URL: 'redis://localhost:6379' },
      { ...files.development, DATABASE_URL: 'postgresql://u:p@localhost/x' },
    ] as Record<string, string>[])
      expect(() => buildLocalSeasonEnv({}, { ...files, development })).toThrow(
        /실행하지 않습니다/,
      );
  });
});

describe('local season members', () => {
  it('is nine reserved addresses and never an existing member', async () => {
    expect(TEST_ACCOUNTS).toHaveLength(9);
    for (const { email } of TEST_ACCOUNTS)
      expect(email).toMatch(/^seasontest0[1-9]@season-test\.invalid$/u);
    const user = (index: number, role = 'user') => ({
      id: `u${index}`,
      email: TEST_ACCOUNTS[index].email,
      nickname: TEST_ACCOUNTS[index].nickname,
      role,
      tradingAccounts: [{ id: `a${index}` }],
    });
    const db = (rows: object[]) =>
      ({
        user: { findMany: () => Promise.resolve(rows) },
      }) as unknown as PrismaService;
    const nine = TEST_ACCOUNTS.map((_, index) => user(index));
    expect(await readMembers(db(nine))).toHaveLength(9);
    await expect(readMembers(db(nine.slice(1)))).rejects.toThrow(/prepare/);
    await expect(
      readMembers(db([user(0, 'operator'), ...nine.slice(1)])),
    ).rejects.toThrow(/prepare/);
  });

  it('keeps every purchase and its 0.1% fee inside the funded USD', () => {
    const funded = new Prisma.Decimal('7239.12345678');
    for (const { coins } of TEST_ACCOUNTS) {
      const weights = Object.values(coins);
      const total = weights.reduce((a, b) => a + b, 0);
      const spent = weights
        .map((weight) => buyAmount(funded, weight, total))
        .reduce((sum, amount) => sum.add(amount), new Prisma.Decimal(0));
      expect(spent.mul('1.001').lte(funded)).toBe(true);
    }
  });

  it('defaults to three 20-minute seasons two minutes from now', () => {
    expect(parseSeasonOptions([])).toEqual({
      minutes: 20,
      seasons: 3,
      lead: 2,
    });
    expect(parseSeasonOptions(['--minutes', '5']).minutes).toBe(5);
    expect(() => parseSeasonOptions(['--minuts', '5'])).toThrow();
  });
});

describe('joining a development season', () => {
  const now = new Date('2026-12-25T12:00:00Z');
  const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
  const members = [0, 1].map((index) => ({
    ...TEST_ACCOUNTS[index],
    userId: `u${index}`,
    accountId: `a${index}`,
  })) as Member[];
  const requests: { path: string; body: unknown }[] = [];

  beforeEach(() => {
    requests.length = 0;
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(global, 'fetch').mockImplementation((url, init) => {
      const path = new URL(url as string).pathname;
      const body = JSON.parse(init!.body as string) as { email?: string };
      requests.push({ path, body });
      const member = members.find((row) => row.email === body.email);
      return Promise.resolve(
        Response.json({
          data: member
            ? { user: { id: member.userId }, tokens: { accessToken: 't' } }
            : { baselineKrw: '1' },
        }),
      );
    });
  });
  afterEach(() => jest.restoreAllMocks());

  const join = (startAt: Date, endAt: Date, entered: string[] = []) => {
    const where: unknown[] = [];
    const db = {
      generalSeason: {
        findMany: (query: { where: unknown }) => {
          where.push(query.where);
          return Promise.resolve([
            {
              id: 'dev_gs_1_1',
              name: 'S',
              status: 'scheduled',
              startAt,
              endAt,
            },
          ]);
        },
      },
      generalSeasonEntry: {
        findMany: () =>
          Promise.resolve(
            entered.map((tradingAccountId) => ({ tradingAccountId })),
          ),
      },
    } as unknown as PrismaService;
    return joinRunningSeason({
      db,
      api: 'http://127.0.0.1:3000',
      members,
      password: 'pw',
      now,
    }).then((result) => ({ result, where }));
  };

  it('sends nothing before the start or after the end', async () => {
    await join(at(1), at(21));
    await join(at(-20), at(0));
    expect(requests).toHaveLength(0);
  });

  it('asks only for dev_gs_ seasons and enters only who is missing', async () => {
    const { result, where } = await join(at(-1), at(19), ['a0']);
    expect(where[0]).toMatchObject({ id: { startsWith: 'dev_gs_' } });
    expect(result).toEqual({ seasonId: 'dev_gs_1_1', waiting: 0 });
    expect(requests.map((request) => request.path)).toEqual([
      '/api/v1/auth/login',
      '/api/v1/trading-accounts/a1/season-entry',
    ]);
    expect(requests[1].body).toEqual({
      seasonId: 'dev_gs_1_1',
      choice: 'carry_over',
    });
  });
});
