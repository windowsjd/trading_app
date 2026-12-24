/** Isolated PostgreSQL + real HTTP/guard integration for market favorites
 * (docs/market-favorites-contract.md) and the favorites-only asset list; no
 * financial writes. */
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import request from 'supertest';
import { AssetCandlesService } from '../src/assets/asset-candles.service';
import { AssetsController } from '../src/assets/assets.controller';
import { AssetsService } from '../src/assets/assets.service';
import { AccessTokenGuard } from '../src/auth/access-token.guard';
import { MarketFavoritesController } from '../src/market-favorites/market-favorites.controller';
import { MarketFavoritesService } from '../src/market-favorites/market-favorites.service';
import { PrismaService } from '../src/prisma/prisma.service';

const url = process.env.DATABASE_URL ?? '';
if (
  process.env.MARKET_FAVORITES_DB_INTEGRATION !== '1' ||
  process.env.NODE_ENV !== 'test' ||
  !/^postgres(ql)?:\/\/[^@]+@(127\.0\.0\.1|localhost)(:\d+)?\//.test(url)
) {
  throw new Error(
    'Requires MARKET_FAVORITES_DB_INTEGRATION=1 NODE_ENV=test and a loopback DATABASE_URL.',
  );
}
// Shared public snapshots stay in this process.
delete process.env.REDIS_URL;
const db = new PrismaService();
const tag = randomUUID().slice(0, 8).toUpperCase();
const MARKET = `FAV_${tag}`;
const userIds: string[] = [];
const assetIds: string[] = [];
const coinIds: string[] = [];
let closeHttp: (() => Promise<void>) | undefined;
let assertions = 0;
function check(condition: unknown, message: string): asserts condition {
  assert.ok(condition, message);
  assertions++;
}
const same = (left: string[], right: string[]) =>
  JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());

async function run() {
  for (const index of [0, 1])
    userIds.push(
      (
        await db.user.create({
          data: {
            email: `${tag}-${index}@favorites.example.invalid`,
            nickname: `favorites-${tag}-${index}`,
            passwordHash: 'test-only',
          },
        })
      ).id,
    );
  // 45 listed coins (three pages of the app's 20), one inactive.
  for (let index = 0; index < 46; index++)
    assetIds.push(
      (
        await db.asset.create({
          data: {
            symbol: `${tag}${String(index).padStart(2, '0')}`,
            name: index % 2 ? `Odd ${index}` : `Even ${index}`,
            market: MARKET,
            assetType: 'crypto',
            currencyCode: 'USD',
            priceCurrency: 'USD',
            settlementCurrency: 'USD',
            isActive: index < 45,
          },
        })
      ).id,
    );
  // The same coin as Spot and as a contract (which must be a Binance coin).
  const coin = await db.asset.create({
    data: {
      symbol: `T${tag}USDT`,
      name: 'Same coin',
      market: 'BINANCE',
      assetType: 'crypto',
      currencyCode: 'USD',
      priceCurrency: 'USD',
      settlementCurrency: 'USD',
    },
  });
  coinIds.push(coin.id);
  const contract = await db.futuresInstrument.create({
    data: { underlyingAssetId: coin.id },
  });
  const futuresOnly = await db.asset.upsert({
    where: { market_symbol: { market: 'BINANCE', symbol: 'HYPEUSDT' } },
    update: {},
    create: {
      symbol: 'HYPEUSDT',
      name: 'Hyperliquid',
      market: 'BINANCE',
      assetType: 'crypto',
      currencyCode: 'USD',
      priceCurrency: 'USD',
      settlementCurrency: 'USD',
    },
  });

  const jwt = new JwtService();
  const config = new ConfigService({
    JWT_ACCESS_SECRET: 'favorites-integration-only-secret-with-32-plus-chars',
    JWT_ACCESS_TTL: '15m',
    REFRESH_TOKEN_TTL: '30d',
  });
  // tsx omits emitDecoratorMetadata; supply the constructor metadata tsc emits.
  Reflect.defineMetadata(
    'design:paramtypes',
    [MarketFavoritesService],
    MarketFavoritesController,
  );
  Reflect.defineMetadata(
    'design:paramtypes',
    [AssetsService, AssetCandlesService],
    AssetsController,
  );
  const module = await Test.createTestingModule({
    controllers: [MarketFavoritesController, AssetsController],
    providers: [
      {
        provide: MarketFavoritesService,
        useValue: new MarketFavoritesService(db),
      },
      { provide: AssetsService, useValue: new AssetsService(db) },
      { provide: AssetCandlesService, useValue: {} },
    ],
  }).compile();
  const http = module.createNestApplication();
  http.useGlobalGuards(new AccessTokenGuard(jwt, db, new Reflector(), config));
  await http.init();
  closeHttp = () => http.close();
  const server = http.getHttpServer();
  const call = (
    method: 'get' | 'put' | 'delete',
    path: string,
    who?: number,
  ) =>
    who === undefined
      ? request(server)[method](`/api/v1${path}`)
      : request(server)
          [method](`/api/v1${path}`)
          .auth(
            jwt.sign(
              { sub: userIds[who] },
              { secret: config.get<string>('JWT_ACCESS_SECRET')! },
            ),
            { type: 'bearer' },
          );
  const favorites = async (who: number) =>
    (await call('get', '/market-favorites', who)).body.data as {
      assetIds: string[];
      futuresInstrumentIds: string[];
    };

  // --- Guests ------------------------------------------------------------
  const guestTypes = process.env.GUEST_MARKET_DATA_ASSET_TYPES;
  process.env.GUEST_MARKET_DATA_ASSET_TYPES = 'domestic_stock,us_stock,crypto';
  let r = await call('get', '/market-favorites');
  check(r.status === 401, 'a guest has no favorites');
  r = await call('put', `/market-favorites/assets/${assetIds[0]}`);
  check(r.status === 401, 'a guest cannot add one');
  r = await call('get', `/assets?market=${MARKET}&sortBy=turnover`);
  check(
    r.status === 200 && r.body.data.pagination.total === 45,
    'the public list itself stays open to guests',
  );
  r = await call(
    'get',
    `/assets?market=${MARKET}&sortBy=turnover&favoritesOnly=true`,
  );
  check(r.status === 401, 'but not the favorites filter');
  if (guestTypes === undefined)
    delete process.env.GUEST_MARKET_DATA_ASSET_TYPES;
  else process.env.GUEST_MARKET_DATA_ASSET_TYPES = guestTypes;

  // --- Add, repeat, separate members, Spot and Futures apart ----------------
  // Every other coin: 23 favorites, spread over all three pages of the list.
  const starred = assetIds.filter((_, index) => index % 2 === 0 && index < 45);
  for (const id of starred) {
    r = await call('put', `/market-favorites/assets/${id}`, 0);
    check(r.status === 200 && r.body.data.favorited === true, 'added');
  }
  const again = await Promise.all(
    Array.from({ length: 8 }, () =>
      call('put', `/market-favorites/assets/${starred[0]}`, 0),
    ),
  );
  check(
    again.every((response) => response.status === 200) &&
      (await db.marketFavorite.count({ where: { userId: userIds[0] } })) ===
        starred.length,
    'repeated and concurrent adds keep one row',
  );
  await call('put', `/market-favorites/assets/${coin.id}`, 0);
  let state = await favorites(0);
  check(
    same(state.assetIds, [...starred, coin.id]) &&
      state.futuresInstrumentIds.length === 0,
    'a Spot favorite is not a favorite of its contract',
  );
  r = await call('put', `/market-favorites/futures/${contract.id}`, 0);
  check(r.status === 200, 'the contract has its own star');
  r = await call('delete', `/market-favorites/assets/${coin.id}`, 0);
  state = await favorites(0);
  check(
    r.body.data.favorited === false &&
      same(state.assetIds, starred) &&
      same(state.futuresInstrumentIds, [contract.id]),
    'removing the Spot star leaves the contract starred',
  );
  r = await call('delete', `/market-favorites/assets/${coin.id}`, 0);
  check(r.status === 200, 'removing twice is the same state');
  state = await favorites(1);
  check(
    state.assetIds.length === 0 && state.futuresInstrumentIds.length === 0,
    "another member sees none of the first member's favorites",
  );
  await call('delete', `/market-favorites/assets/${starred[1]}`, 1);
  check(
    (await favorites(0)).assetIds.includes(starred[1]),
    'and cannot remove them',
  );
  for (const [path, code] of [
    [`assets/${randomUUID()}`, 'ASSET_NOT_FOUND'],
    [`assets/${assetIds[45]}`, 'ASSET_NOT_FOUND'],
    [`assets/${futuresOnly.id}`, 'ASSET_NOT_FOUND'],
    [`futures/${assetIds[0]}`, 'FUTURES_INSTRUMENT_NOT_FOUND'],
  ]) {
    r = await call('put', `/market-favorites/${path}`, 0);
    check(
      r.status === 404 && r.body.error.code === code,
      `only products the market lists: ${path}`,
    );
  }

  // --- Favorites-only list: sorted, paged, searched -------------------------
  const read = async (who: number, query: string) => {
    const ids: string[] = [];
    let token = '';
    let total = -1;
    for (let offset: number | null = 0; offset !== null; ) {
      const page = await call(
        'get',
        `/assets?market=${MARKET}&limit=20&offset=${offset}${query}${token}`,
        who,
      );
      check(page.status === 200, `list ${query} at ${offset}`);
      ids.push(
        ...page.body.data.assets.map((asset: { id: string }) => asset.id),
      );
      total = page.body.data.pagination.total;
      offset = page.body.data.pagination.nextOffset;
      if (page.body.data.sortSnapshot)
        token = `&sortSnapshot=${page.body.data.sortSnapshot}`;
    }
    check(
      ids.length === total && new Set(ids).size === total,
      'no gap, no twin',
    );
    return ids;
  };
  for (const sort of [
    '&sortBy=turnover&sortOrder=desc',
    '&sortBy=turnover&sortOrder=asc',
    '&sortBy=changeRate&sortOrder=desc',
    '&sortBy=changeRate&sortOrder=asc',
    '',
  ]) {
    const all = await read(0, sort);
    const only = await read(0, `${sort}&favoritesOnly=true`);
    check(all.length === 45, `the full list is unchanged (${sort || 'plain'})`);
    check(
      only.length === 23 &&
        JSON.stringify(only) ===
          JSON.stringify(all.filter((id) => starred.includes(id))),
      `every favorite, in the list's own order (${sort || 'plain'})`,
    );
  }
  const searched = await read(
    0,
    '&sortBy=turnover&search=Even%201&favoritesOnly=true',
  );
  check(
    same(
      searched,
      [10, 12, 14, 16, 18].map((index) => assetIds[index]),
    ),
    'search and the favorites filter apply together',
  );
  check(
    (await read(1, '&sortBy=turnover&favoritesOnly=true')).length === 0,
    'another member filters to an empty list, from the same shared snapshot',
  );
  r = await call('get', `/assets?market=${MARKET}&favoritesOnly=yes`, 0);
  check(
    r.status === 400 && r.body.error.code === 'INVALID_FAVORITES_ONLY',
    'favoritesOnly is a boolean',
  );

  // --- The database's own rules ----------------------------------------------
  const refused = (data: { assetId?: string; futuresInstrumentId?: string }) =>
    db.marketFavorite.create({ data: { userId: userIds[1], ...data } }).then(
      () => false,
      () => true,
    );
  check(await refused({}), 'a favorite needs a product');
  check(
    await refused({
      assetId: coin.id,
      futuresInstrumentId: contract.id,
    }),
    'and only one',
  );
  console.log(
    `market favorites PostgreSQL + HTTP ok (${assertions} assertions)`,
  );
}

async function cleanup() {
  await db.marketFavorite.deleteMany({ where: { userId: { in: userIds } } });
  await db.futuresInstrument.deleteMany({
    where: { underlyingAssetId: { in: coinIds } },
  });
  await db.asset.deleteMany({
    where: { id: { in: [...assetIds, ...coinIds] } },
  });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
}

run()
  .finally(async () => {
    if (closeHttp) await closeHttp();
    await cleanup();
    await db.$disconnect();
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
