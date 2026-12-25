import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { parse as parseDotenv } from 'dotenv';
import Redis from 'ioredis';
import { AuthService } from '../src/auth/auth.service';
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
} from '../src/auth/terms.constants';
import { generalSeasonPhase } from '../src/general-seasons/general-season.policy';
import { Prisma } from '../src/generated/prisma/client';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  assertDevelopmentTarget,
  cleanupDevelopmentSeasons,
  createDevelopmentSeasons,
  DEV_PREFIX,
} from './dev-general-season';
import {
  applyAssetUniverse,
  describeAssetUniverseResult,
} from './lib/asset-universe-apply';
import { authEmailFixture } from './lib/auth-email-fixture';
import { formatDatabaseTarget } from './lib/load-runtime-env';
import {
  assertLocalMachine,
  buildLocalSeasonEnv,
  TEST_COINS,
  TEST_SYMBOLS,
} from './lib/local-season-env';
import { buildBinanceDesiredUniverse } from './seed-binance-fixed-asset-universe';

/**
 * 일반모드 개발시즌을 이 컴퓨터에서 시험하는 도구 (docs/local-season-test.md).
 *
 *   pnpm local:season check      로컬 DB·Redis가 Docker 컨테이너인지 확인
 *   pnpm local:season backend    로컬 백엔드 실행
 *   pnpm local:season web        로컬 백엔드에 붙는 Expo 웹 실행
 *   pnpm local:season prepare    종목 10개·테스트 계정 9개·보유 자산 준비 (재실행 가능)
 *   pnpm local:season start      개발시즌 예약 + 테스트 계정 자동 참여 (20분 × 3, 2분 뒤)
 *   pnpm local:season join       중단된 자동 참여만 다시 실행
 *   pnpm local:season status     시즌·참여 상태
 *   pnpm local:season cleanup    개발시즌 정리 (자산은 되돌리지 않는다)
 *
 * 운영 환경변수를 상속하지 않으며, 로컬 확인에 실패하면 멈춘다. 거래와 시즌
 * 참여는 전부 실행 중인 로컬 백엔드의 API로, 그 테스트 계정으로 로그인해서 한다.
 */

const BACKEND = resolve(__dirname, '..');
const PASSWORD_FILE = resolve(BACKEND, '.env.season-test');
const PG_CONTAINER = 'trading-app-postgres';
const REDIS_CONTAINER = 'trading-app-redis';
const POLL_MS = 5_000;

type Portfolio = { invest: number; coins: Record<string, number> };

/** invest: share of the 10,000,000 KRW moved to crypto; coins: weights. */
const PORTFOLIOS: readonly Portfolio[] = [
  { invest: 0, coins: {} },
  { invest: 0.9, coins: { BTC: 1 } },
  { invest: 0.85, coins: { ETH: 1 } },
  { invest: 0.8, coins: { XRP: 1 } },
  { invest: 0.8, coins: { SOL: 1 } },
  { invest: 0.75, coins: { DOGE: 1 } },
  { invest: 0.7, coins: { BTC: 2, ETH: 2, BNB: 1, ADA: 1, LINK: 1 } },
  { invest: 0.2, coins: { BTC: 1, ETH: 1 } },
  { invest: 0.97, coins: { SUI: 3, AVAX: 3, SOL: 2, DOGE: 1, LINK: 1 } },
];

export const TEST_ACCOUNTS = PORTFOLIOS.map((portfolio, index) => {
  const number = String(index + 1).padStart(2, '0');
  return {
    nickname: `SeasonTest${number}`,
    // Reserved TLD: never a deliverable address.
    email: `seasontest${number}@season-test.invalid`,
    ...portfolio,
  };
});
type TestAccount = (typeof TEST_ACCOUNTS)[number];

export type Member = TestAccount & { userId: string; accountId: string };

// ── Local target ──────────────────────────────────────────────────────────

function readEnvFile(name: string): Record<string, string> {
  const path = resolve(BACKEND, name);
  return existsSync(path) ? parseDotenv(readFileSync(path)) : {};
}

function inContainer(container: string, command: string[]): string {
  try {
    return execFileSync('docker', ['exec', container, ...command], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 15_000,
    });
  } catch {
    throw new Error(
      `Docker 컨테이너 ${container}에 연결할 수 없습니다. Docker를 켜고 "docker start ${PG_CONTAINER} ${REDIS_CONTAINER}"을 실행하세요.`,
    );
  }
}

/** The servers behind the URLs are the containers themselves, by the identity
 * each server reports — a loopback port may be a tunnel to anywhere. */
async function assertContainers(db: PrismaService, redisUrl: string) {
  const [row] = await db.$queryRaw<{ id: string; name: string }[]>`
    SELECT system_identifier::text AS "id", current_database()::text AS "name"
    FROM pg_control_system()`;
  const inside = inContainer(PG_CONTAINER, [
    'sh',
    '-c',
    'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "SELECT system_identifier FROM pg_control_system()"',
  ]).trim();
  if (!inside || row.id !== inside)
    throw new Error(
      `DATABASE_URL의 서버가 ${PG_CONTAINER} 컨테이너가 아닙니다. 중단합니다.`,
    );

  const runId = (info: string) => /run_id:(\w+)/u.exec(info)?.[1];
  const redis = new Redis(redisUrl, {
    lazyConnect: true,
    connectTimeout: 5_000,
    maxRetriesPerRequest: 0,
    retryStrategy: () => null,
  });
  redis.on('error', () => undefined);
  try {
    await redis.connect();
    const outside = runId(await redis.info('server'));
    if (
      !outside ||
      outside !==
        runId(inContainer(REDIS_CONTAINER, ['redis-cli', 'info', 'server']))
    )
      throw new Error(
        `REDIS_URL의 서버가 ${REDIS_CONTAINER} 컨테이너가 아닙니다. 중단합니다.`,
      );
  } finally {
    redis.disconnect();
  }
  console.log(
    `로컬 확인: DB ${formatDatabaseTarget(process.env.DATABASE_URL)} = ${PG_CONTAINER}, Redis = ${REDIS_CONTAINER}`,
  );
}

// ── The running backend ───────────────────────────────────────────────────

class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly reason: string | undefined,
  ) {
    super(reason ? `${code} (${reason})` : code);
  }
}

type Envelope = {
  data?: unknown;
  error?: { code?: string; details?: { reason?: string } };
};

export async function call<T>(
  api: string,
  method: 'GET' | 'POST',
  path: string,
  token?: string,
  body?: object,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${api}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new ApiError('BACKEND_UNREACHABLE', undefined);
  }
  const payload = (await response.json().catch(() => ({}))) as Envelope;
  if (!response.ok)
    throw new ApiError(
      payload.error?.code ?? `HTTP_${response.status}`,
      payload.error?.details?.reason,
    );
  return payload.data as T;
}

/** Logs in as one test account; proves the backend uses this same database. */
async function login(
  api: string,
  account: TestAccount & { userId: string },
  password: string,
): Promise<string> {
  const { user, tokens } = await call<{
    user: { id: string };
    tokens: { accessToken: string };
  }>(api, 'POST', '/api/v1/auth/login', undefined, {
    email: account.email,
    password,
  });
  if (user.id !== account.userId)
    throw new Error('실행 중인 백엔드가 이 로컬 DB를 쓰지 않습니다.');
  return tokens.accessToken;
}

/** Every test coin and USD/KRW has a fresh price from the running backend. */
export async function assertMarketReady(db: PrismaService, api: string) {
  await call(api, 'GET', '/health/db');
  const now = Date.now();
  const fresh = await db.assetPriceSnapshot.groupBy({
    by: ['assetId'],
    where: {
      asset: { market: 'BINANCE', symbol: { in: TEST_SYMBOLS } },
      sourceName: 'binance_spot_ws_ticker',
      capturedAt: { gte: new Date(now - 60_000) },
    },
  });
  if (fresh.length !== TEST_SYMBOLS.length)
    throw new Error(
      `최근 1분 안에 갱신된 시세가 ${fresh.length}/${TEST_SYMBOLS.length}종목입니다. "pnpm local:season backend"로 실행한 백엔드가 필요합니다.`,
    );
  const rate = await db.fxRateSnapshot.findFirst({
    where: {
      baseCurrency: 'USD',
      quoteCurrency: 'KRW',
      sourceType: 'provider_api',
      capturedAt: { gte: new Date(now - 7_200_000) },
    },
    orderBy: { capturedAt: 'desc' },
    select: { rate: true, sourceName: true },
  });
  if (!rate)
    throw new Error(
      '2시간 안에 받은 USD/KRW 환율이 없습니다. 백엔드 로그에서 환율 수집을 확인하세요.',
    );
  console.log(
    `시세 ${fresh.length}종목 갱신 중, USD/KRW ${rate.rate.toFixed(2)} (${rate.sourceName})`,
  );
}

// ── Accounts and portfolios ───────────────────────────────────────────────

function readPassword(): string | undefined {
  return existsSync(PASSWORD_FILE)
    ? parseDotenv(readFileSync(PASSWORD_FILE)).SEASON_TEST_PASSWORD
    : undefined;
}

function requirePassword(): string {
  const password = readPassword();
  if (!password)
    throw new Error(
      'backend/.env.season-test가 없습니다. 먼저 prepare를 실행하세요.',
    );
  return password;
}

/** Exactly the nine accounts this tool made, or an error naming what differs. */
export async function readMembers(db: PrismaService): Promise<Member[]> {
  const users = await db.user.findMany({
    where: { email: { in: TEST_ACCOUNTS.map((account) => account.email) } },
    select: {
      id: true,
      email: true,
      nickname: true,
      role: true,
      tradingAccounts: { where: { mode: 'general' }, select: { id: true } },
    },
  });
  return TEST_ACCOUNTS.map((account) => {
    const user = users.find((row) => row.email === account.email);
    if (
      user?.nickname !== account.nickname ||
      user.role !== 'user' ||
      user.tradingAccounts.length !== 1
    )
      throw new Error(
        `${account.nickname} 계정이 준비되지 않았습니다. 먼저 prepare를 실행하세요.`,
      );
    return {
      ...account,
      userId: user.id,
      accountId: user.tradingAccounts[0].id,
    };
  });
}

async function assertNoOpenSeason(db: PrismaService) {
  const open = await db.generalSeason.findFirst({
    where: { status: { in: ['scheduled', 'active', 'ended'] } },
    select: { id: true },
  });
  if (open)
    throw new Error(
      `정산 전 시즌 ${open.id}이(가) 있습니다. 테스트 계정은 시즌이 없을 때 준비해야 합니다.`,
    );
}

/** The product's own signup, with the verification code delivered in memory. */
async function signUp(db: PrismaService, password: string) {
  const mail = authEmailFixture(db);
  const auth = new AuthService(
    db,
    new JwtService({}),
    new ConfigService(),
    mail.verification,
  );
  try {
    for (const { email, nickname } of TEST_ACCOUNTS) {
      if (await db.user.findUnique({ where: { email }, select: { id: true } }))
        continue;
      await auth.signup(
        {
          email,
          password,
          nickname,
          ageConfirmed: true,
          termsAgreed: true,
          termsVersion: CURRENT_TERMS_VERSION,
          privacyAgreed: true,
          privacyVersion: CURRENT_PRIVACY_VERSION,
          verificationToken: await mail.proof(email, 'signup'),
        },
        mail.metadata,
      );
      console.log(`가입: ${nickname}`);
    }
  } finally {
    await mail.cleanup();
  }
}

/** USD for one coin: its weight of the funded USD, leaving room for the fee. */
export function buyAmount(
  funded: Prisma.Decimal,
  weight: number,
  totalWeight: number,
): string {
  return funded
    .mul(weight)
    .div(totalWeight)
    .mul('0.997')
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN)
    .toFixed(2);
}

/** Runs a quote and its execution together, again when the short-lived quote
 * or price aged out in between. Its idempotency key stays the same. */
async function quoted(run: () => Promise<unknown>) {
  for (let attempt = 1; ; attempt += 1)
    try {
      return await run();
    } catch (caught) {
      if (!(caught instanceof ApiError) || attempt === 4) throw caught;
      console.log(`  다시 시도: ${caught.message}`);
      await sleep(2_000);
    }
}

/**
 * Moves the planned KRW to crypto (FX + transfer) and buys the planned coins
 * at market. A committed step is found by its key in the database and skipped,
 * so a run that stopped half-way continues where it was.
 */
async function buildPortfolio(
  db: PrismaService,
  api: string,
  token: string,
  member: Member,
) {
  if (member.invest === 0) return;
  const { accountId: tradingAccountId } = member;
  const base = `/api/v1/trading-accounts/${tradingAccountId}`;
  const fundKey = 'season-test:fund:v1';
  const findFunding = () =>
    db.walletTransferExecuteRequest.findUnique({
      where: {
        tradingAccountId_idempotencyKey: {
          tradingAccountId,
          idempotencyKey: fundKey,
        },
      },
      select: { exchangeTransaction: { select: { netTargetAmount: true } } },
    });
  if (!(await findFunding())) {
    const { wallets } = await call<{
      wallets: { id: string; walletScope: string; currencyCode: string }[];
    }>(api, 'GET', `${base}/wallets`, token);
    const wallet = (scope: string, currency: string) =>
      wallets.find(
        (row) => row.walletScope === scope && row.currencyCode === currency,
      )?.id;
    await quoted(async () => {
      if (await findFunding()) return;
      const quote = await call<{ quoteId: string }>(
        api,
        'POST',
        `${base}/wallet-transfers/quote`,
        token,
        {
          sourceWalletId: wallet('securities', 'KRW'),
          destinationWalletId: wallet('crypto_spot', 'USD'),
          amount: String(Math.round(member.invest * 10_000_000)),
        },
      );
      await call(api, 'POST', `${base}/wallet-transfers/execute`, token, {
        quoteId: quote.quoteId,
        idempotencyKey: fundKey,
      });
    });
    console.log(`  환전·이체: 자산의 ${Math.round(member.invest * 100)}%`);
  }
  const funding = await findFunding();
  if (!funding) throw new Error('환전·이체 기록을 찾을 수 없습니다.');
  const funded = funding.exchangeTransaction.netTargetAmount;

  const totalWeight = Object.values(member.coins).reduce((a, b) => a + b, 0);
  for (const [coin, weight] of Object.entries(member.coins)) {
    const idempotencyKey = `season-test:buy:${coin}:v1`;
    const isBought = () =>
      db.order.findFirst({
        where: { tradingAccountId, idempotencyKey },
        select: { id: true },
      });
    if (await isBought()) continue;
    const asset = await db.asset.findUniqueOrThrow({
      where: { market_symbol: { market: 'BINANCE', symbol: `${coin}USDT` } },
      select: { id: true },
    });
    const order = {
      assetId: asset.id,
      side: 'buy',
      orderType: 'market',
      amount: buyAmount(funded, weight, totalWeight),
    };
    await quoted(async () => {
      if (await isBought()) return;
      const quote = await call<{ quoteId: string }>(
        api,
        'POST',
        `${base}/orders/quote`,
        token,
        order,
      );
      await call(api, 'POST', `${base}/orders`, token, {
        ...order,
        quoteId: quote.quoteId,
        idempotencyKey,
      });
    });
    console.log(`  매수: ${coin} ${order.amount} USD`);
  }
}

export async function prepare(db: PrismaService, api: string) {
  await assertNoOpenSeason(db);
  const assets = await applyAssetUniverse({
    prisma: db,
    desired: buildBinanceDesiredUniverse().filter((entry) =>
      TEST_SYMBOLS.includes(entry.symbol),
    ),
    apply: true,
  });
  for (const line of describeAssetUniverseResult('암호화폐', assets))
    console.log(line);
  if (assets.created > 0) {
    console.log(
      '종목을 새로 등록했습니다. 백엔드를 다시 시작한 뒤 prepare를 한 번 더 실행하세요.',
    );
    return;
  }
  await assertMarketReady(db, api);

  let password = readPassword();
  if (!password) {
    const existing = await db.user.count({
      where: { email: { in: TEST_ACCOUNTS.map((account) => account.email) } },
    });
    if (existing > 0)
      throw new Error(
        '테스트 계정은 있는데 비밀번호 파일(backend/.env.season-test)이 없습니다. 파일을 되살려야 합니다.',
      );
    password = randomBytes(12).toString('base64url');
    writeFileSync(
      PASSWORD_FILE,
      `# 로컬 시즌 테스트 계정 공용 비밀번호 (Git 제외)\nSEASON_TEST_PASSWORD=${password}\n`,
      { mode: 0o600, flag: 'wx' },
    );
  }
  await signUp(db, password);

  for (const account of TEST_ACCOUNTS) {
    const user = await db.user.findUniqueOrThrow({
      where: { email: account.email },
      select: { id: true },
    });
    const token = await login(api, { ...account, userId: user.id }, password);
    // Idempotent: opens the account with its one 10,000,000 KRW grant, or
    // returns the existing one.
    const { account: opened } = await call<{ account: { id: string } }>(
      api,
      'POST',
      '/api/v1/trading-accounts/general',
      token,
    );
    console.log(`${account.nickname}: 일반계정 확인`);
    await buildPortfolio(db, api, token, {
      ...account,
      userId: user.id,
      accountId: opened.id,
    });
  }
  await readMembers(db);
  console.log(
    '준비 완료. 로그인 이메일은 seasontest01~09@season-test.invalid, 비밀번호는 backend/.env.season-test에 있습니다.',
  );
}

// ── Joining development seasons ───────────────────────────────────────────

/** Refused for good; anything else is tried again on the next pass. */
const FINAL_CODES = new Set(['GENERAL_SEASON_ALREADY_ENTERED']);

/**
 * Confirms 이어가기 for the test accounts in the running development season,
 * through the members' own API. Only `members` are ever logged in, only a
 * `dev_gs_` season is ever named, and the server decides everything else.
 */
export async function joinRunningSeason(input: {
  db: PrismaService;
  api: string;
  members: readonly Member[];
  password: string;
  now?: Date;
}): Promise<{ seasonId: string | null; waiting: number }> {
  const { db, api, members, password, now = new Date() } = input;
  const season = (
    await db.generalSeason.findMany({
      where: {
        id: { startsWith: DEV_PREFIX },
        status: { in: ['scheduled', 'active'] },
      },
    })
  ).find((row) => generalSeasonPhase(row, now) === 'active');
  if (!season) return { seasonId: null, waiting: 0 };
  const entered = new Set(
    (
      await db.generalSeasonEntry.findMany({
        where: {
          generalSeasonId: season.id,
          tradingAccountId: { in: members.map((member) => member.accountId) },
        },
        select: { tradingAccountId: true },
      })
    ).map((entry) => entry.tradingAccountId),
  );
  let waiting = 0;
  for (const member of members) {
    if (entered.has(member.accountId)) continue;
    try {
      const token = await login(api, member, password);
      const entry = await call<{ baselineKrw: string }>(
        api,
        'POST',
        `/api/v1/trading-accounts/${member.accountId}/season-entry`,
        token,
        { seasonId: season.id, choice: 'carry_over' },
      );
      console.log(
        `${season.name} 참여: ${member.nickname}, 기준금 ${Math.round(Number(entry.baselineKrw)).toLocaleString('ko-KR')}원`,
      );
    } catch (caught) {
      if (!(caught instanceof ApiError)) throw caught;
      if (!FINAL_CODES.has(caught.code)) waiting += 1;
      console.log(
        `${season.name} 참여 보류: ${member.nickname}, ${caught.message}`,
      );
    }
  }
  return { seasonId: season.id, waiting };
}

/** Joins every development season as it starts, until the last one ends. */
export async function joinUntilOver(
  input: Omit<Parameters<typeof joinRunningSeason>[0], 'now'>,
) {
  for (;;) {
    const last = await input.db.generalSeason.findFirst({
      where: {
        id: { startsWith: DEV_PREFIX },
        status: { in: ['scheduled', 'active'] },
        endAt: { gt: new Date() },
      },
      orderBy: { endAt: 'desc' },
      select: { id: true },
    });
    if (!last) return;
    await joinRunningSeason(input);
    await sleep(POLL_MS);
  }
}

async function runJoin(db: PrismaService, api: string, members: Member[]) {
  console.log(
    '시즌이 시작될 때마다 테스트 계정 9개가 이어가기로 참여합니다. 마지막 시즌이 끝날 때까지 이 창을 열어 두세요.',
  );
  await joinUntilOver({ db, api, members, password: requirePassword() });
  console.log(
    '진행 중이거나 예정된 개발시즌이 없습니다. 마지막 시즌의 정산은 종료 1~2분 뒤에 끝납니다.',
  );
}

function kst(at: Date) {
  return at.toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', hour12: false });
}

async function status(db: PrismaService) {
  const seasons = await db.generalSeason.findMany({
    orderBy: { startAt: 'asc' },
    include: {
      entries: {
        orderBy: [{ finalRank: 'asc' }, { currentRank: 'asc' }],
        include: { user: { select: { nickname: true } } },
      },
    },
  });
  if (seasons.length === 0) console.log('일반모드 시즌이 없습니다.');
  for (const season of seasons) {
    console.log(
      `\n${season.name} [${season.status}] ${kst(season.startAt)} ~ ${kst(season.endAt)} · 참여 ${season.entries.length}명 (${season.id})`,
    );
    for (const entry of season.entries)
      console.log(
        `  ${entry.finalRank ?? entry.currentRank ?? '-'}위 ${entry.user.nickname} · 기준금 ${entry.baselineKrw?.toFixed(0) ?? '-'}원 · 시즌 수익률 ${(entry.finalReturnRate ?? entry.returnRate)?.toFixed(4) ?? '-'}%`,
      );
  }
}

// ── Commands ──────────────────────────────────────────────────────────────

function run(
  command: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
) {
  return new Promise<void>((done, fail) => {
    const child = spawn(command, args, { cwd, env, stdio: 'inherit' });
    // The terminal sends Ctrl+C to the child too; this process waits for it.
    process.on('SIGINT', () => undefined);
    process.on('SIGTERM', () => child.kill('SIGTERM'));
    child.on('error', fail);
    child.on('exit', (code) => {
      process.exitCode = code ?? 0;
      done();
    });
  });
}

export function parseSeasonOptions(args: string[]) {
  const options = { minutes: 20, seasons: 3, lead: 2 };
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i].replace(/^--/u, '');
    if (!args[i].startsWith('--') || !(key in options) || !args[i + 1])
      throw new Error(`알 수 없거나 값이 없는 옵션입니다: ${args[i]}`);
    options[key as keyof typeof options] = Number(args[i + 1]);
  }
  return options;
}

const COMMANDS = [
  'check',
  'backend',
  'web',
  'prepare',
  'start',
  'join',
  'status',
  'cleanup',
];

async function main(argv: string[]) {
  const [command, ...rest] = argv[0] === '--' ? argv.slice(1) : argv;
  if (!COMMANDS.includes(command))
    throw new Error(`사용법: pnpm local:season <${COMMANDS.join('|')}>`);
  assertLocalMachine(process.env);
  const env = buildLocalSeasonEnv(process.env, {
    local: readEnvFile('.env.local'),
    development: readEnvFile('.env.development'),
    base: readEnvFile('.env'),
  });
  const api = `http://127.0.0.1:${env.PORT}`;

  if (command === 'web') {
    // --clear: a cached bundle may still hold the production API origin.
    await run(
      'npx',
      ['expo', 'start', '--web', '--clear'],
      resolve(BACKEND, '../frontend'),
      {
        ...process.env,
        EXPO_PUBLIC_API_ORIGIN: `http://localhost:${env.PORT}`,
        EXPO_PUBLIC_WS_BASE_URL: `ws://localhost:${env.PORT}`,
      },
    );
    return;
  }

  // From here on this process sees only the local environment.
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, env);
  assertDevelopmentTarget(env.DATABASE_URL);
  const db = new PrismaService();
  try {
    await assertContainers(db, env.REDIS_URL);
    if (command === 'backend') {
      await db.$disconnect();
      if (
        await fetch(`${api}/health`).then(
          () => true,
          () => false,
        )
      )
        throw new Error(
          `포트 ${env.PORT}에서 이미 백엔드가 실행 중입니다. 그 터미널에서 Ctrl+C로 끝낸 뒤 다시 실행하세요.`,
        );
      console.log(`실시간 시세: ${TEST_COINS.join(', ')}`);
      await run('pnpm', ['exec', 'nest', 'start', '--watch'], BACKEND, env);
    } else if (command === 'prepare') await prepare(db, api);
    else if (command === 'start') {
      const options = parseSeasonOptions(rest);
      const members = await readMembers(db);
      requirePassword();
      await assertMarketReady(db, api);
      for (const season of await createDevelopmentSeasons(db, options))
        console.log(
          `${season.name}: ${kst(season.startAt)} ~ ${kst(season.endAt)}`,
        );
      await runJoin(db, api, members);
    } else if (command === 'join')
      await runJoin(db, api, await readMembers(db));
    else if (command === 'status') await status(db);
    else if (command === 'cleanup') {
      console.log(await cleanupDevelopmentSeasons(db));
      console.log(
        '개발시즌과 참여·순위 기록만 정리했습니다. 거래, 자산, 초기화 결과는 그대로입니다.',
      );
    }
  } finally {
    await db.$disconnect();
  }
}

if (require.main === module)
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : '실행 실패');
    process.exitCode = 1;
  });
