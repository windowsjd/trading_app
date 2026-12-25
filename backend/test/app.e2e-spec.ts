import { EmailVerificationService } from '../src/auth/email-verification.service';
import {
  ACCEPTED_PRIVACY_VERSIONS,
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
} from '../src/auth/terms.constants';
import { communitySanctionEmailHash } from '../src/community/community-sanction-carryover';
import { createApiError } from '../src/common/api-error';
import { SPOT_ASSET_WHERE } from '../src/providers/binance/binance-product-catalog';
import { publicTradingAccountWhere } from '../src/seasons/season-availability.policy';
jest.mock('../src/generated/prisma/client', () => {
  const { Decimal } = jest.requireActual('@prisma/client/runtime/client');

  return {
    AssetPriceSourceType: {
      admin_manual: 'admin_manual',
      official_batch: 'official_batch',
      provider_api: 'provider_api',
    },
    AssetType: {
      domestic_stock: 'domestic_stock',
      us_stock: 'us_stock',
      crypto: 'crypto',
    },
    BadgeType: {
      tier_badge: 'tier_badge',
      ranker_trophy: 'ranker_trophy',
    },
    CurrencyCode: {
      KRW: 'KRW',
      USD: 'USD',
    },
    FxExecuteRequestStatus: {
      failed: 'failed',
      pending: 'pending',
      succeeded: 'succeeded',
    },
    FxRateSourceType: {
      admin_manual: 'admin_manual',
      official_batch: 'official_batch',
      provider_api: 'provider_api',
    },
    // Read at module load (INQUIRY_CATEGORIES); reuse the generated enum so
    // the category set cannot drift from schema.prisma.
    InquiryCategory: jest.requireActual('../src/generated/prisma/enums')
      .InquiryCategory,
    // Read at request time by the ad reward commands, which the AdMob
    // session service answers first (2026-11-08); the generated values.
    AdRewardPurpose: jest.requireActual('../src/generated/prisma/enums')
      .AdRewardPurpose,
    AdRewardClaimStatus: jest.requireActual('../src/generated/prisma/enums')
      .AdRewardClaimStatus,
    AdRewardRedemptionStatus: jest.requireActual(
      '../src/generated/prisma/enums',
    ).AdRewardRedemptionStatus,
    OrderSide: {
      buy: 'buy',
      sell: 'sell',
    },
    OrderStatus: {
      canceled: 'canceled',
      executed: 'executed',
      rejected: 'rejected',
      submitted: 'submitted',
    },
    OrderType: {
      limit: 'limit',
      market: 'market',
    },
    OperatorAuditResult: {
      success: 'success',
      failure: 'failure',
    },
    RewardFulfillmentStatus: {
      pending: 'pending',
      processing: 'processing',
      fulfilled: 'fulfilled',
      failed: 'failed',
      canceled: 'canceled',
    },
    OpsJobName: {
      provider_fx_ingest: 'provider_fx_ingest',
      provider_binance_ingest: 'provider_binance_ingest',
      provider_kis_ingest: 'provider_kis_ingest',
      daily_portfolio_snapshot: 'daily_portfolio_snapshot',
      season_ranking_generation: 'season_ranking_generation',
      season_settlement: 'season_settlement',
      season_lifecycle_transition: 'season_lifecycle_transition',
      reward_marker: 'reward_marker',
      market_candle_retention: 'market_candle_retention',
      market_candle_sync: 'market_candle_sync',
      market_candle_reconciliation: 'market_candle_reconciliation',
      // These three were missing here while the real enum has them. Every
      // `[OpsJobName.limit_order_*]` computed key then evaluated to the STRING
      // "undefined", so the readiness payload reported one bogus
      // `"undefined": false` job instead of the three real ones.
      limit_order_matcher: 'limit_order_matcher',
      limit_order_candle_reconciliation: 'limit_order_candle_reconciliation',
      limit_order_matching: 'limit_order_matching',
    },
    OpsJobRunStatus: {
      running: 'running',
      succeeded: 'succeeded',
      failed: 'failed',
      skipped: 'skipped',
      locked: 'locked',
    },
    OpsJobTrigger: {
      scheduler: 'scheduler',
      operator: 'operator',
      manual_script: 'manual_script',
      test: 'test',
    },
    MarketCandleSyncMode: {
      initial: 'initial',
      incremental: 'incremental',
      repair: 'repair',
    },
    MarketCandleSyncStatus: {
      pending: 'pending',
      running: 'running',
      completed: 'completed',
      failed: 'failed',
      canceled: 'canceled',
    },
    ParticipantStatus: {
      active: 'active',
      registered: 'registered',
      finished: 'finished',
      rewarded: 'rewarded',
      excluded: 'excluded',
    },
    Prisma: {
      Decimal,
      TransactionIsolationLevel: { RepeatableRead: 'RepeatableRead' },
      PrismaClientKnownRequestError: class PrismaClientKnownRequestError extends Error {},
    },
    PrismaClient: class PrismaClient {},
    RefreshTokenSessionStatus: {
      active: 'active',
      revoked: 'revoked',
    },
    SeasonStatus: {
      active: 'active',
      upcoming: 'upcoming',
      ended: 'ended',
      settled: 'settled',
    },
    SeasonRankingType: {
      daily: 'daily',
      final: 'final',
    },
    SeasonRewardType: {
      internal: 'internal',
      badge: 'badge',
      trophy: 'trophy',
    },
    SnapshotReason: {
      season_join: 'season_join',
      exchange_executed: 'exchange_executed',
      order_executed: 'order_executed',
      scheduled: 'scheduled',
      settlement: 'settlement',
    },
    // Reuse the generated enum so new account modes cannot become undefined.
    TradingAccountMode: jest.requireActual('../src/generated/prisma/enums')
      .TradingAccountMode,
    TradingAccountStatus: {
      active: 'active',
      suspended: 'suspended',
      closed: 'closed',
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
    WalletTransactionDirection: {
      credit: 'credit',
      debit: 'debit',
    },
    WalletTransactionReferenceType: {
      exchange_transaction: 'exchange_transaction',
      manual_adjustment: 'manual_adjustment',
      order: 'order',
      season_join: 'season_join',
      settlement: 'settlement',
    },
    WalletTransactionType: {
      adjustment: 'adjustment',
      exchange_source: 'exchange_source',
      exchange_target: 'exchange_target',
      fee: 'fee',
      initial_grant: 'initial_grant',
      order_buy: 'order_buy',
      order_sell: 'order_sell',
      settlement: 'settlement',
    },
  };
});

jest.mock('argon2', () => ({
  hash: jest.fn(),
  verify: jest.fn(),
}));

jest.mock('../src/prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { WsAdapter } from '@nestjs/platform-ws';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import {
  Prisma,
  RefreshTokenSessionStatus,
} from './../src/generated/prisma/client';
import { GeneralAccountPerformanceService } from './../src/portfolio/general-account-performance.service';
import { PrismaService } from './../src/prisma/prisma.service';
import { RedisService } from './../src/redis/redis.service';
import { TradingAccountWalletTransferService } from '../src/wallets/trading-account-wallet-transfer.service';
import { BeginnerQuestsService } from '../src/trading-accounts/beginner-quests.service';
import { TradingAccountWalletFxTransferService } from '../src/wallets/trading-account-wallet-fx-transfer.service';
import { emptyProtectionState } from './support/empty-protection-state';
import { ConditionalService } from '../src/conditional/conditional.service';
import { FuturesService } from '../src/futures/futures.service';
import { FxService } from '../src/fx/fx.service';
import { zeroCryptoCashWalletData } from '../src/wallets/canonical-cash-wallets';
import { adminDiagnosticRequestMiddleware } from './../src/common/admin-diagnostics';
import * as argon2 from 'argon2';
import { createHash } from 'node:crypto';

const mockedArgon2 = jest.mocked(argon2);

type HttpMethod = 'get' | 'patch' | 'post';

type PrismaMock = ReturnType<typeof emptyProtectionState> & {
  futuresLimitOrder: { findMany: jest.Mock; count: jest.Mock };
  futuresInstrument: { findMany: jest.Mock };
  $connect: jest.Mock;
  $disconnect: jest.Mock;
  $queryRaw: jest.Mock;
  $transaction: jest.Mock;
  asset: {
    count: jest.Mock;
    findMany: jest.Mock;
    findUnique: jest.Mock;
  };
  assetPriceSnapshot: {
    create: jest.Mock;
    findFirst: jest.Mock;
    findMany: jest.Mock;
  };
  assetOrderbookSnapshot: {
    create: jest.Mock;
    findFirst: jest.Mock;
  };
  cashWallet: {
    create: jest.Mock;
    findFirst: jest.Mock;
    findMany: jest.Mock;
    findUnique: jest.Mock;
    updateMany: jest.Mock;
  };
  dailyPortfolioSnapshot: {
    count: jest.Mock;
    findFirst: jest.Mock;
    findMany: jest.Mock;
  };
  exchangeTransaction: {
    count: jest.Mock;
    create: jest.Mock;
    findFirst: jest.Mock;
    findMany: jest.Mock;
  };
  fxExecuteRequest: {
    create: jest.Mock;
    findFirst: jest.Mock;
    findUnique: jest.Mock;
    update: jest.Mock;
  };
  fxRateSnapshot: {
    findFirst: jest.Mock;
    findMany: jest.Mock;
  };
  order: {
    count: jest.Mock;
    create: jest.Mock;
    findFirst: jest.Mock;
    findMany: jest.Mock;
    findUnique: jest.Mock;
    update: jest.Mock;
    updateMany: jest.Mock;
  };
  position: {
    count: jest.Mock;
    create: jest.Mock;
    findFirst: jest.Mock;
    findMany: jest.Mock;
    findUnique: jest.Mock;
    update: jest.Mock;
    updateMany: jest.Mock;
  };
  refreshTokenSession: {
    create: jest.Mock;
    findUnique: jest.Mock;
    updateMany: jest.Mock;
  };
  rewardFulfillmentRequest: {
    count: jest.Mock;
    create: jest.Mock;
    findMany: jest.Mock;
    findUnique: jest.Mock;
    update: jest.Mock;
    updateMany: jest.Mock;
  };
  operatorAuditLog: {
    create: jest.Mock;
  };
  /**
   * The stock-market calendar's override layer loads at startup and, until its
   * FIRST successful load, readiness is deliberately degraded with
   * MARKET_SESSION_OVERRIDE_UNAVAILABLE. Without this model on the mock the
   * load threw, every run reported `degraded`, and the readiness contract test
   * failed for a reason that had nothing to do with readiness.
   */
  marketSessionOverride: {
    findMany: jest.Mock;
  };
  season: {
    findFirst: jest.Mock;
    findUnique: jest.Mock;
  };
  seasonParticipant: {
    count: jest.Mock;
    create: jest.Mock;
    findMany: jest.Mock;
    findUnique: jest.Mock;
    findFirst: jest.Mock;
    update: jest.Mock;
  };
  tradingAccount: {
    create: jest.Mock;
    count: jest.Mock;
    findFirst: jest.Mock;
    findMany: jest.Mock;
    findUnique: jest.Mock;
    update: jest.Mock;
  };
  adRewardClaim: {
    aggregate: jest.Mock;
    count: jest.Mock;
    create: jest.Mock;
    findFirst: jest.Mock;
    findMany: jest.Mock;
    findUnique: jest.Mock;
    update: jest.Mock;
  };
  adRewardSession: {
    findUnique: jest.Mock;
    updateMany: jest.Mock;
  };
  // General-mode seasons (docs/general-season-contract.md).
  generalSeason: {
    findFirst: jest.Mock;
    findMany: jest.Mock;
    findUnique: jest.Mock;
  };
  generalSeasonChoice: {
    findUnique: jest.Mock;
    upsert: jest.Mock;
  };
  generalSeasonEntry: {
    count: jest.Mock;
    create: jest.Mock;
    findFirst: jest.Mock;
    findMany: jest.Mock;
    findUnique: jest.Mock;
    upsert: jest.Mock;
  };
  generalAccountReset: {
    count: jest.Mock;
    create: jest.Mock;
    findFirst: jest.Mock;
    findUnique: jest.Mock;
  };
  seasonRanking: {
    count: jest.Mock;
    create: jest.Mock;
    findFirst: jest.Mock;
    findMany: jest.Mock;
    findUnique: jest.Mock;
    update: jest.Mock;
  };
  seasonReward: {
    create: jest.Mock;
    findUnique: jest.Mock;
  };
  user: {
    count: jest.Mock;
    create: jest.Mock;
    findMany: jest.Mock;
    findUnique: jest.Mock;
    update: jest.Mock;
  };
  // Signup's transaction re-applies a community restriction kept by email
  // hash when an earlier account was deleted (docs/community-api-contract.md §12).
  communitySanctionCarryover: {
    findMany: jest.Mock;
    deleteMany: jest.Mock;
  };
  communitySanction: {
    create: jest.Mock;
  };
  walletTransaction: {
    count: jest.Mock;
    create: jest.Mock;
    findFirst: jest.Mock;
    findMany: jest.Mock;
  };
  equitySnapshot: {
    create: jest.Mock;
  };
};

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;
  let jwtService: JwtService;
  /**
   * The secret the APP resolved, read back from its own ConfigService.
   *
   * These tests used to sign with a hardcoded 'test-secret' while the app
   * verified with whatever `.env` / `.env.development` provided, so 62 of them
   * 401'd on any checkout that has those files — which is every developer
   * machine — and only passed when the runner happened to export
   * JWT_ACCESS_SECRET=test-secret. Signing with the app's own secret makes the
   * suite correct in every environment and removes the undocumented variable.
   */
  let accessTokenSecret: string;
  let prisma: PrismaMock;
  // The readiness contract distinguishes "Redis is not configured" from
  // "Redis is configured but unreachable"; the second case needs a ping that
  // rejects, so the mock is reachable from the tests rather than inlined.
  let redisPing: jest.Mock;

  const originalJwtAccessSecret = process.env.JWT_ACCESS_SECRET;
  const originalJwtAccessTtl = process.env.JWT_ACCESS_TTL;
  const originalRefreshTokenTtl = process.env.REFRESH_TOKEN_TTL;
  const originalSchedulerEnabled = process.env.SCHEDULER_ENABLED;
  const originalKisRateLimitEnabled = process.env.KIS_RATE_LIMIT_ENABLED;
  const originalBinanceWebSocketStreamingEnabled =
    process.env.BINANCE_WEBSOCKET_STREAMING_ENABLED;
  const originalKisWebSocketStreamingEnabled =
    process.env.KIS_WEBSOCKET_STREAMING_ENABLED;
  const originalNodeEnv = process.env.NODE_ENV;
  const now = new Date('2026-05-09T00:00:00.000Z');
  const user = {
    id: 'user-1',
    email: 'user@example.com',
    passwordHash: 'hashed-password',
    nickname: 'traderKim',
    profileImageUrl: null,
    status: 'active',
    role: 'user',
    createdAt: now,
  };
  const season = {
    id: 'season-1',
    name: 'Season 1',
    status: 'active',
    startAt: new Date(Date.now() - 86_400_000),
    endAt: new Date(Date.now() + 86_400_000),
    initialCapitalKrw: new Prisma.Decimal('10000000.00000000'),
    tradeFeeRate: new Prisma.Decimal('0.001000'),
    fxFeeRate: new Prisma.Decimal('0.001000'),
  };
  const participant = {
    id: 'participant-1',
    participantStatus: 'active',
    joinedAt: now,
    initialCapitalKrw: new Prisma.Decimal('10000000.00000000'),
  };
  // `reservedAmount` is not optional: the wallet readers derive
  // `availableAmount = balanceAmount - reservedAmount` with Prisma.Decimal, so a
  // fixture without it makes `.sub(undefined)` throw and the endpoint answer 500.
  // It arrived with limit-order reservations; these fixtures predated it.
  const krwWallet = {
    walletScope: 'securities' as const,
    id: 'wallet-krw-1',
    seasonParticipantId: participant.id,
    tradingAccountId: 'trading-account-1',
    currencyCode: 'KRW',
    balanceAmount: new Prisma.Decimal('10000000.00000000'),
    reservedAmount: new Prisma.Decimal('0.00000000'),
    updatedAt: now,
  };
  const usdWallet = {
    walletScope: 'securities' as const,
    id: 'wallet-usd-1',
    seasonParticipantId: participant.id,
    tradingAccountId: 'trading-account-1',
    currencyCode: 'USD',
    balanceAmount: new Prisma.Decimal('0.00000000'),
    reservedAmount: new Prisma.Decimal('0.00000000'),
    updatedAt: now,
  };
  const cryptoWalletFixtures = (accountId: string, updatedAt: Date) =>
    zeroCryptoCashWalletData(accountId).map((data) => ({
      ...data,
      id: accountId + '-' + data.walletScope,
      balanceAmount: new Prisma.Decimal(data.balanceAmount),
      reservedAmount: new Prisma.Decimal(data.reservedAmount),
      updatedAt,
    }));
  const refreshToken = 'r'.repeat(64);
  const refreshTokenHash = createHash('sha256')
    .update(refreshToken)
    .digest('hex');

  beforeAll(() => {
    process.env.JWT_ACCESS_SECRET = 'test-secret';
    process.env.JWT_ACCESS_TTL = '15m';
    process.env.REFRESH_TOKEN_TTL = '7d';
    process.env.SCHEDULER_ENABLED = 'false';
    process.env.KIS_RATE_LIMIT_ENABLED = 'false';
    process.env.BINANCE_WEBSOCKET_STREAMING_ENABLED = 'false';
    process.env.KIS_WEBSOCKET_STREAMING_ENABLED = 'false';
  });

  afterAll(() => {
    if (originalJwtAccessSecret === undefined) {
      delete process.env.JWT_ACCESS_SECRET;
    } else {
      process.env.JWT_ACCESS_SECRET = originalJwtAccessSecret;
    }

    if (originalJwtAccessTtl === undefined) {
      delete process.env.JWT_ACCESS_TTL;
    } else {
      process.env.JWT_ACCESS_TTL = originalJwtAccessTtl;
    }

    if (originalRefreshTokenTtl === undefined) {
      delete process.env.REFRESH_TOKEN_TTL;
    } else {
      process.env.REFRESH_TOKEN_TTL = originalRefreshTokenTtl;
    }

    if (originalSchedulerEnabled === undefined) {
      delete process.env.SCHEDULER_ENABLED;
    } else {
      process.env.SCHEDULER_ENABLED = originalSchedulerEnabled;
    }
    if (originalKisRateLimitEnabled === undefined) {
      delete process.env.KIS_RATE_LIMIT_ENABLED;
    } else {
      process.env.KIS_RATE_LIMIT_ENABLED = originalKisRateLimitEnabled;
    }
    if (originalBinanceWebSocketStreamingEnabled === undefined) {
      delete process.env.BINANCE_WEBSOCKET_STREAMING_ENABLED;
    } else {
      process.env.BINANCE_WEBSOCKET_STREAMING_ENABLED =
        originalBinanceWebSocketStreamingEnabled;
    }
    if (originalKisWebSocketStreamingEnabled === undefined) {
      delete process.env.KIS_WEBSOCKET_STREAMING_ENABLED;
    } else {
      process.env.KIS_WEBSOCKET_STREAMING_ENABLED =
        originalKisWebSocketStreamingEnabled;
    }
  });

  beforeEach(async () => {
    process.env.NODE_ENV = 'test';
    jest.clearAllMocks();
    mockedArgon2.hash.mockResolvedValue('hashed-password');
    mockedArgon2.verify.mockResolvedValue(true);

    prisma = {
      ...emptyProtectionState(),
      futuresLimitOrder: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      futuresInstrument: { findMany: jest.fn() },
      $connect: jest.fn(),
      $disconnect: jest.fn(),
      $queryRaw: jest.fn().mockResolvedValue([{ result: 1 }]),
      $transaction: jest.fn(),
      asset: {
        count: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
      },
      assetPriceSnapshot: {
        create: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
      },
      assetOrderbookSnapshot: {
        create: jest.fn(),
        findFirst: jest.fn(),
      },
      cashWallet: {
        create: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        updateMany: jest.fn(),
      },
      dailyPortfolioSnapshot: {
        count: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
      },
      exchangeTransaction: {
        count: jest.fn(),
        create: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
      },
      fxExecuteRequest: {
        create: jest.fn(),
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      fxRateSnapshot: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
      },
      order: {
        count: jest.fn(),
        create: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      position: {
        count: jest.fn(),
        create: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      refreshTokenSession: {
        create: jest.fn().mockResolvedValue({ id: 'refresh-session-1' }),
        findUnique: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      rewardFulfillmentRequest: {
        count: jest.fn(),
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      operatorAuditLog: {
        create: jest.fn().mockResolvedValue({
          id: 'audit-1',
          createdAt: now,
        }),
      },
      // An empty override set is a SUCCESSFUL load: the store leaves
      // fail-closed mode and the calendar behaves exactly as it does with no
      // overrides configured, which is the state this suite means to test.
      marketSessionOverride: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      season: {
        findFirst: jest.fn(),
        findUnique: jest.fn(),
      },
      seasonParticipant: {
        count: jest.fn(),
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
      },
      adRewardClaim: {
        aggregate: jest.fn(),
        count: jest.fn(),
        create: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      adRewardSession: {
        findUnique: jest.fn(),
        updateMany: jest.fn(),
      },
      generalSeason: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
      },
      generalSeasonChoice: { findUnique: jest.fn(), upsert: jest.fn() },
      generalSeasonEntry: {
        count: jest.fn(),
        create: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        upsert: jest.fn(),
      },
      generalAccountReset: {
        count: jest.fn(),
        create: jest.fn(),
        findFirst: jest.fn(),
        findUnique: jest.fn(),
      },
      tradingAccount: {
        create: jest.fn(),
        count: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      seasonRanking: {
        count: jest.fn(),
        create: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      seasonReward: {
        create: jest.fn(),
        findUnique: jest.fn(),
      },
      user: {
        count: jest.fn(),
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      // No earlier deleted account of this email kept a restriction.
      communitySanctionCarryover: {
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn(),
      },
      communitySanction: {
        create: jest.fn(),
      },
      walletTransaction: {
        count: jest.fn(),
        create: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
      },
      equitySnapshot: {
        create: jest.fn(),
      },
    };
    mockTransactionPassthrough();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(EmailVerificationService)
      .useValue({
        limit: jest.fn(),
        request: jest.fn().mockResolvedValue({
          success: true,
          data: {
            challengeId: 'test-challenge',
            message: '계정이 등록되어 있다면 인증번호가 발송됩니다.',
          },
        }),
        verify: jest.fn().mockResolvedValue({
          success: true,
          data: { verificationToken: 'verified-signup-proof' },
        }),
        consume: jest.fn(async (_tx, _email, _purpose, token) => {
          if (token !== 'verified-signup-proof')
            throw createApiError(
              'EMAIL_VERIFICATION_REQUIRED',
              'Verify your email again.',
              400,
            );
          return { verifiedAt: new Date('2026-10-18T00:00:00Z') };
        }),
      })
      .overrideProvider(RedisService)
      .useValue({
        ping: (redisPing = jest.fn().mockResolvedValue('PONG')),
        onModuleDestroy: jest.fn().mockResolvedValue(undefined),
      })
      .compile();

    jwtService = moduleFixture.get(JwtService);
    accessTokenSecret =
      moduleFixture
        .get(ConfigService)
        .get<string>('JWT_ACCESS_SECRET')
        ?.trim() ?? 'test-secret';
    app = moduleFixture.createNestApplication();
    app.use(adminDiagnosticRequestMiddleware);
    app.useWebSocketAdapter(new WsAdapter(app));
    await app.init();
  });

  afterEach(async () => {
    try {
      await app.close();
    } finally {
      if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = originalNodeEnv;
    }
  });

  const resetPrismaMocks = () => {
    const resetMockObject = (value: unknown) => {
      if (typeof value === 'function' && 'mockReset' in value) {
        (value as jest.Mock).mockReset();
        return;
      }

      if (value && typeof value === 'object') {
        Object.values(value).forEach(resetMockObject);
      }
    };

    resetMockObject(prisma);
    Object.assign(prisma, emptyProtectionState());
    prisma.futuresLimitOrder.findMany.mockResolvedValue([]);
    prisma.$queryRaw.mockResolvedValue([{ result: 1 }]);
    mockTransactionPassthrough();
  };

  const mockTransactionPassthrough = () => {
    prisma.$transaction.mockImplementation(
      async (callback: (tx: PrismaMock) => unknown) => callback(prisma),
    );
  };

  const createValidAccessToken = (userId = user.id) =>
    jwtService.signAsync(
      {
        sub: userId,
      },
      {
        secret: accessTokenSecret,
        expiresIn: '15m',
      },
    );

  const mockActiveUser = (userId = user.id, role = 'user') => {
    prisma.user.findUnique.mockResolvedValue({
      ...user,
      id: userId,
      role,
      status: 'active',
    });
  };

  const mockActiveSeason = () => {
    prisma.season.findFirst.mockResolvedValue({
      ...season,
      tradeFeeRate: new Prisma.Decimal('0.001000'),
      fxFeeRate: new Prisma.Decimal('0.001000'),
    });
  };

  const mockJoinedParticipant = () => {
    prisma.seasonParticipant.findUnique.mockResolvedValue({
      ...participant,
      tradingAccountId: 'trading-account-1',
      tradingAccount: {
        cashWallets: [krwWallet, usdWallet],
        positions: [],
      },
    });
  };

  const buildRequest = (method: HttpMethod, path: string) => {
    const http = request(app.getHttpServer());
    if (method === 'get') {
      return http.get(path);
    }

    if (method === 'patch') {
      return http.patch(path);
    }

    return http.post(path);
  };

  const expectUnauthorizedBody = (body: unknown) => {
    expect(body).toMatchObject({
      success: false,
      error: {
        code: 'UNAUTHORIZED',
      },
    });
  };

  const expectNoWriteMutationCalls = () => {
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expectNoModelWriteMutationCalls();
  };

  const expectNoModelWriteMutationCalls = () => {
    expect(prisma.seasonParticipant.create).not.toHaveBeenCalled();
    expect(prisma.tradingAccount.create).not.toHaveBeenCalled();
    expect(prisma.cashWallet.create).not.toHaveBeenCalled();
    expect(prisma.cashWallet.updateMany).not.toHaveBeenCalled();
    expect(prisma.fxExecuteRequest.create).not.toHaveBeenCalled();
    expect(prisma.fxExecuteRequest.update).not.toHaveBeenCalled();
    expect(prisma.exchangeTransaction.create).not.toHaveBeenCalled();
    expect(prisma.walletTransaction.create).not.toHaveBeenCalled();
    expect(prisma.order.create).not.toHaveBeenCalled();
    expect(prisma.order.update).not.toHaveBeenCalled();
    expect(prisma.order.updateMany).not.toHaveBeenCalled();
    expect(prisma.position.create).not.toHaveBeenCalled();
    expect(prisma.position.update).not.toHaveBeenCalled();
    expect(prisma.position.updateMany).not.toHaveBeenCalled();
    expect(prisma.assetPriceSnapshot.create).not.toHaveBeenCalled();
    expect(prisma.assetOrderbookSnapshot.create).not.toHaveBeenCalled();
    expect(prisma.refreshTokenSession.create).not.toHaveBeenCalled();
    expect(prisma.refreshTokenSession.updateMany).not.toHaveBeenCalled();
    expect(prisma.rewardFulfillmentRequest.create).not.toHaveBeenCalled();
    expect(prisma.rewardFulfillmentRequest.update).not.toHaveBeenCalled();
    expect(prisma.rewardFulfillmentRequest.updateMany).not.toHaveBeenCalled();
    expect(prisma.seasonReward.create).not.toHaveBeenCalled();
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.operatorAuditLog.create).not.toHaveBeenCalled();
  };

  const expectNoServiceDatabaseCalls = () => {
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.season.findFirst).not.toHaveBeenCalled();
    expect(prisma.season.findUnique).not.toHaveBeenCalled();
    expect(prisma.seasonParticipant.count).not.toHaveBeenCalled();
    expect(prisma.seasonParticipant.findMany).not.toHaveBeenCalled();
    expect(prisma.seasonParticipant.findUnique).not.toHaveBeenCalled();
    expect(prisma.cashWallet.findMany).not.toHaveBeenCalled();
    expect(prisma.cashWallet.findUnique).not.toHaveBeenCalled();
    expect(prisma.dailyPortfolioSnapshot.findFirst).not.toHaveBeenCalled();
    expect(prisma.dailyPortfolioSnapshot.findMany).not.toHaveBeenCalled();
    expect(prisma.exchangeTransaction.count).not.toHaveBeenCalled();
    expect(prisma.exchangeTransaction.findMany).not.toHaveBeenCalled();
    expect(prisma.fxRateSnapshot.findFirst).not.toHaveBeenCalled();
    expect(prisma.fxRateSnapshot.findMany).not.toHaveBeenCalled();
    expect(prisma.fxExecuteRequest.findUnique).not.toHaveBeenCalled();
    expect(prisma.asset.count).not.toHaveBeenCalled();
    expect(prisma.asset.findMany).not.toHaveBeenCalled();
    expect(prisma.asset.findUnique).not.toHaveBeenCalled();
    expect(prisma.assetOrderbookSnapshot.findFirst).not.toHaveBeenCalled();
    expect(prisma.assetPriceSnapshot.findFirst).not.toHaveBeenCalled();
    expect(prisma.order.count).not.toHaveBeenCalled();
    expect(prisma.order.findFirst).not.toHaveBeenCalled();
    expect(prisma.order.findMany).not.toHaveBeenCalled();
    expect(prisma.order.findUnique).not.toHaveBeenCalled();
    expect(prisma.position.count).not.toHaveBeenCalled();
    expect(prisma.position.findFirst).not.toHaveBeenCalled();
    expect(prisma.position.findMany).not.toHaveBeenCalled();
    expect(prisma.position.findUnique).not.toHaveBeenCalled();
    expect(prisma.refreshTokenSession.findUnique).not.toHaveBeenCalled();
    expect(prisma.rewardFulfillmentRequest.count).not.toHaveBeenCalled();
    expect(prisma.rewardFulfillmentRequest.findMany).not.toHaveBeenCalled();
    expect(prisma.rewardFulfillmentRequest.findUnique).not.toHaveBeenCalled();
    expect(prisma.seasonReward.findUnique).not.toHaveBeenCalled();
    expect(prisma.user.count).not.toHaveBeenCalled();
    expect(prisma.user.findMany).not.toHaveBeenCalled();
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.operatorAuditLog.create).not.toHaveBeenCalled();
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(prisma.seasonRanking.findFirst).not.toHaveBeenCalled();
    expect(prisma.seasonRanking.findMany).not.toHaveBeenCalled();
    expect(prisma.seasonRanking.findUnique).not.toHaveBeenCalled();
    expect(prisma.walletTransaction.count).not.toHaveBeenCalled();
    expect(prisma.walletTransaction.findMany).not.toHaveBeenCalled();
    expectNoWriteMutationCalls();
  };

  const expectUnauthorizedWithoutToken = async (
    method: HttpMethod,
    path: string,
    body?: object,
  ) => {
    resetPrismaMocks();
    const testRequest = buildRequest(method, path);
    if (body) {
      testRequest.send(body);
    }

    await testRequest.expect(401).expect((response) => {
      expectUnauthorizedBody(response.body);
      expectNoServiceDatabaseCalls();
    });
  };

  const expectUnauthorizedWithXUserId = async (
    method: HttpMethod,
    path: string,
    body?: object,
  ) => {
    resetPrismaMocks();
    const testRequest = buildRequest(method, path).set('x-user-id', user.id);
    if (body) {
      testRequest.send(body);
    }

    await testRequest.expect(401).expect((response) => {
      expectUnauthorizedBody(response.body);
      expectNoServiceDatabaseCalls();
    });
  };

  const expectUnauthorizedWithAuthorization = async (
    method: HttpMethod,
    path: string,
    authorization: string,
    body?: object,
  ) => {
    resetPrismaMocks();
    const testRequest = buildRequest(method, path).set(
      'Authorization',
      authorization,
    );
    if (body) {
      testRequest.send(body);
    }

    await testRequest.expect(401).expect((response) => {
      expectUnauthorizedBody(response.body);
      expectNoServiceDatabaseCalls();
    });
  };

  const protectedWritePathRequests: Array<{
    label: string;
    method: HttpMethod;
    path: string;
    body?: Record<string, unknown>;
  }> = [
    {
      label: 'POST /api/v1/seasons/:seasonId/join',
      method: 'post',
      path: '/api/v1/seasons/season-1/join',
    },
    {
      label: 'POST /api/v1/fx/quote',
      method: 'post',
      path: '/api/v1/fx/quote',
      body: {
        fromCurrency: 'KRW',
        toCurrency: 'USD',
        sourceAmount: '1000',
      },
    },
    {
      label: 'POST /api/v1/fx/execute',
      method: 'post',
      path: '/api/v1/fx/execute',
      body: {
        quoteId: 'quote-fx-e2e-1',
        idempotencyKey: 'e2e-fx-exec-1',
        fromCurrency: 'KRW',
        toCurrency: 'USD',
        sourceAmount: '1000',
      },
    },
    {
      label: 'POST /api/v1/orders/quote',
      method: 'post',
      path: '/api/v1/orders/quote',
      body: {
        assetId: 'asset-1',
        side: 'buy',
        orderType: 'market',
        quantity: '1',
        idempotencyKey: 'e2e-order-quote-1',
      },
    },
    {
      label: 'POST /api/v1/orders',
      method: 'post',
      path: '/api/v1/orders',
      body: {
        assetId: 'asset-1',
        side: 'buy',
        orderType: 'market',
        quantity: '1',
        quoteId: 'quote-order-e2e-1',
        idempotencyKey: 'e2e-order-create-1',
      },
    },
  ];

  it('/health (GET)', () => {
    return request(app.getHttpServer())
      .get('/health')
      .expect(200)
      .expect({
        success: true,
        data: {
          service: 'ok',
        },
      });
  });

  it('/health/db (GET) allows public DB health checks without a token', () => {
    prisma.$queryRaw.mockResolvedValueOnce([{ result: 1 }]);

    return request(app.getHttpServer())
      .get('/health/db')
      .expect(200)
      .expect({
        success: true,
        data: {
          database: 'ok',
        },
      })
      .expect(() => {
        expect(prisma.user.findUnique).not.toHaveBeenCalled();
      });
  });

  /**
   * Pins every environment input the readiness contract reads, runs `body`,
   * and restores the previous environment in `finally` — including keys the
   * test itself never named.
   *
   * The canonical e2e command deliberately takes NO environment variables, but
   * `ConfigModule.forRoot({ envFilePath: [...] })` copies whatever `.env` file
   * a developer happens to have into `process.env` at module compile time, and
   * readiness re-reads `process.env` per request. Without this pin the same
   * assertion passes on a laptop with a `.env` and fails on CI without one —
   * which is exactly how `redis: 'ok'` (a local `REDIS_URL`) came to be
   * asserted as the contract.
   *
   * Pinned by default:
   * - the calendar range, to the audited year: the default range
   *   (current..next year) includes the provisional KRX 2027 dataset, which
   *   correctly degrades readiness with MARKET_CALENDAR_PROVISIONAL;
   * - every `SCHEDULER_` / `ENABLE_` flag, cleared: any single enabled job flips
   *   `scheduler.enabled` to true, so a developer running the candle sync
   *   locally saw failures unrelated to readiness;
   * - REDIS_URL, unset: Redis is an OPTIONAL dependency, and the canonical
   *   e2e job runs without a Redis service.
   */
  const withPinnedReadinessEnv = async <T>(
    overrides: Record<string, string | undefined>,
    body: () => Promise<T>,
  ): Promise<T> => {
    const prior = { ...process.env };
    const pinned: Record<string, string | undefined> = {
      MARKET_CALENDAR_REQUIRED_FROM_YEAR: '2026',
      MARKET_CALENDAR_REQUIRED_THROUGH_YEAR: '2026',
      SCHEDULER_ENABLED: 'false',
      REDIS_URL: undefined,
      ...overrides,
    };
    const isSchedulerKey = (key: string) =>
      key.startsWith('SCHEDULER_') || key.startsWith('ENABLE_');
    const touched = new Set(Object.keys(pinned));
    for (const key of Object.keys(process.env)) {
      if (isSchedulerKey(key)) {
        touched.add(key);
        delete process.env[key];
      }
    }
    for (const [key, value] of Object.entries(pinned)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }

    try {
      return await body();
    } finally {
      for (const key of Object.keys(process.env)) {
        if (isSchedulerKey(key)) touched.add(key);
      }
      for (const key of touched) {
        const value = prior[key];
        if (value === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = value;
        }
      }
    }
  };

  /**
   * The readiness fields this release actually contracts on. Asserted with
   * `objectContaining` at BOTH levels on purpose: adding a diagnostic field to
   * the payload is an additive change and must not fail the contract test.
   */
  const expectReadinessContract = (
    body: unknown,
    expected: {
      redis: 'ok' | 'disabled' | 'unavailable';
      status: 'ready' | 'degraded' | 'unavailable';
    },
  ) => {
    expect(body).toEqual(
      expect.objectContaining({
        success: true,
        data: expect.objectContaining({
          app: 'ok',
          database: 'ok',
          redis: expected.redis,
          status: expected.status,
          scheduler: {
            enabled: false,
            timezone: 'Asia/Seoul',
            jobs: expect.objectContaining({
              daily_portfolio_snapshot: false,
              provider_fx_ingest: false,
            }),
          },
          liveCandle: expect.objectContaining({ enabled: false }),
          reconciliation: expect.any(Array),
          currentTime: expect.any(String),
        }),
      }),
    );
    // Readiness is a public, unauthenticated endpoint: it reports STATES, never
    // the configuration behind them.
    expect(JSON.stringify(body)).not.toMatch(
      /DATABASE_URL|REDIS_URL|KIS_APP_SECRET|approval_key|access_token|secret/i,
    );
  };

  it('/readiness (GET) reports database and scheduler readiness without secrets', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([{ result: 1 }]);

    await withPinnedReadinessEnv({}, async () => {
      await request(app.getHttpServer())
        .get('/readiness')
        .expect(200)
        .expect((response) => {
          // No REDIS_URL: Redis is an optional dependency, so it reports
          // `disabled` and readiness stays `ready` — this is the contract the
          // canonical e2e job (which has no Redis service) runs under.
          expectReadinessContract(response.body, {
            redis: 'disabled',
            status: 'ready',
          });
          expect(response.body.data.reasons).toEqual([]);
        });
    });
  });

  it('/readiness (GET) treats an explicitly blank REDIS_URL as disabled, not as a failure', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([{ result: 1 }]);

    await withPinnedReadinessEnv({ REDIS_URL: '   ' }, async () => {
      await request(app.getHttpServer())
        .get('/readiness')
        .expect(200)
        .expect((response) => {
          expectReadinessContract(response.body, {
            redis: 'disabled',
            status: 'ready',
          });
          expect(response.body.data.reasons).toEqual([]);
        });
    });
  });

  it('/readiness (GET) reports a configured and reachable Redis as ok', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([{ result: 1 }]);

    await withPinnedReadinessEnv(
      { REDIS_URL: 'redis://localhost:6379' },
      async () => {
        await request(app.getHttpServer())
          .get('/readiness')
          .expect(200)
          .expect((response) => {
            expectReadinessContract(response.body, {
              redis: 'ok',
              status: 'ready',
            });
          });
      },
    );
  });

  it('/readiness (GET) does not report ready when a CONFIGURED Redis is unreachable', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([{ result: 1 }]);
    redisPing.mockRejectedValueOnce(new Error('ECONNREFUSED'));

    await withPinnedReadinessEnv(
      { REDIS_URL: 'redis://localhost:6379' },
      async () => {
        await request(app.getHttpServer())
          .get('/readiness')
          .expect(200)
          .expect((response) => {
            // Configured-but-broken is NOT the same state as not-configured:
            // it degrades readiness, where `disabled` does not.
            expectReadinessContract(response.body, {
              redis: 'unavailable',
              status: 'degraded',
            });
            expect(response.body.data.status).not.toBe('ready');
          });
      },
    );
  });

  it('/readiness (GET) contract holds even though the payload carries extra diagnostic fields', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([{ result: 1 }]);

    await withPinnedReadinessEnv({}, async () => {
      await request(app.getHttpServer())
        .get('/readiness')
        .expect(200)
        .expect((response) => {
          const diagnosticOnlyFields = [
            'marketCalendar',
            'marketSessionOverride',
            'kisWebSocketStreaming',
            'binanceWebSocketStreaming',
            'assetTicker',
          ];
          // Proves the assertion above is tolerant rather than vacuously
          // exhaustive: these fields exist, are not part of the contract, and
          // do not fail it.
          for (const field of diagnosticOnlyFields) {
            expect(Object.keys(response.body.data)).toContain(field);
          }
          expectReadinessContract(response.body, {
            redis: 'disabled',
            status: 'ready',
          });
        });
    });
  });

  it('/readiness/alerts (GET) is public and answers 200 with no operator alert', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([{ result: 1 }]);

    await withPinnedReadinessEnv({}, async () => {
      await request(app.getHttpServer())
        .get('/readiness/alerts')
        .expect(200)
        .expect((response) => {
          expect(response.body).toEqual({
            success: true,
            data: {
              status: 'ready',
              alerts: [],
              currentTime: expect.any(String),
            },
          });
        });
    });
  });

  it('/readiness/alerts (GET) answers 503 while the database is unreachable, where /readiness stays 200', async () => {
    prisma.$queryRaw.mockRejectedValueOnce(new Error('db down'));
    prisma.$queryRaw.mockRejectedValueOnce(new Error('db down'));

    await withPinnedReadinessEnv({}, async () => {
      await request(app.getHttpServer())
        .get('/readiness')
        .expect(200)
        .expect((response) => {
          expect(response.body.data.status).toBe('unavailable');
          expect(response.body.data.alerts).toEqual(['CANDLE_DB_UNAVAILABLE']);
        });
      await request(app.getHttpServer())
        .get('/readiness/alerts')
        .expect(503)
        .expect((response) => {
          expect(response.body.success).toBe(false);
          expect(response.body.data.alerts).toEqual(['CANDLE_DB_UNAVAILABLE']);
          expect(JSON.stringify(response.body)).not.toMatch(
            /DATABASE_URL|db down|secret/i,
          );
        });
    });
  });

  it('email request/verify are public, stay under /api/v1, and return the ownership proof contract', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/email/request')
      .send({ email: 'user@example.com', purpose: 'signup' })
      .expect(200)
      .expect((response) =>
        expect(response.body.data.challengeId).toBe('test-challenge'),
      );
    await request(app.getHttpServer())
      .post('/api/v1/auth/email/verify')
      .send({
        email: 'user@example.com',
        purpose: 'signup',
        challengeId: 'test-challenge',
        code: '123456',
      })
      .expect(200)
      .expect((response) =>
        expect(response.body.data.verificationToken).toBe(
          'verified-signup-proof',
        ),
      );
  });

  it('old apps cannot sign up or reset a password without server ownership evidence', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/signup')
      .send({
        email: 'user@example.com',
        password: 'Password123!',
        nickname: 'traderKim',
        ageConfirmed: true,
        termsAgreed: true,
        termsVersion: CURRENT_TERMS_VERSION,
        privacyAgreed: true,
        privacyVersion: CURRENT_PRIVACY_VERSION,
      })
      .expect(400)
      .expect((response) =>
        expect(response.body.error.code).toBe('EMAIL_VERIFICATION_REQUIRED'),
      );
    await request(app.getHttpServer())
      .post('/api/v1/auth/password/reset')
      .send({ email: 'user@example.com', password: 'Password123!' })
      .expect(400)
      .expect((response) =>
        expect(response.body.error.code).toBe('EMAIL_VERIFICATION_REQUIRED'),
      );
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.refreshTokenSession.create).not.toHaveBeenCalled();
  });

  it('apps without each required consent or the current document versions cannot sign up and keep the proof', async () => {
    const { consume } = app.get<
      EmailVerificationService,
      { consume: jest.Mock }
    >(EmailVerificationService);
    const full = {
      ageConfirmed: true,
      termsAgreed: true,
      termsVersion: CURRENT_TERMS_VERSION,
      privacyAgreed: true,
      privacyVersion: CURRENT_PRIVACY_VERSION,
    };
    for (const consent of [
      {},
      { ageConfirmed: true },
      { ageConfirmed: 'true', termsVersion: CURRENT_TERMS_VERSION },
      { ageConfirmed: true, termsVersion: '2020-01-01' },
      // An app from before the terms/privacy checkboxes (2026-11-13).
      { ageConfirmed: true, termsVersion: CURRENT_TERMS_VERSION },
      { ...full, termsAgreed: false },
      { ...full, termsAgreed: 'true' },
      { ...full, privacyAgreed: undefined },
      { ...full, privacyAgreed: 'true' },
      { ...full, privacyVersion: '2020-01-01' },
      { ...full, ageConfirmed: false },
    ])
      await request(app.getHttpServer())
        .post('/api/v1/auth/signup')
        .send({
          email: 'user@example.com',
          password: 'Password123!',
          nickname: 'traderKim',
          verificationToken: 'verified-signup-proof',
          ...consent,
        })
        .expect(400)
        .expect((response) =>
          expect(
            (response.body as { error: { code: string } }).error.code,
          ).toBe('AUTH_SIGNUP_CONSENT_REQUIRED'),
        );
    expect(consume).not.toHaveBeenCalled();
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(prisma.refreshTokenSession.create).not.toHaveBeenCalled();
  });

  it('the current privacy text is 2026-12-15.2 and signup accepts exactly it and the three earlier texts', () => {
    expect(CURRENT_PRIVACY_VERSION).toBe('2026-12-15.2');
    expect(ACCEPTED_PRIVACY_VERSIONS).toEqual([
      '2026-12-15.2',
      '2026-12-15',
      '2026-11-21',
      '2026-10-20',
    ]);
  });

  it.each(['2026-12-15', '2026-11-21', '2026-10-20'])(
    'an app that still shows the %s privacy text signs up and records the text it showed',
    (shownVersion) => {
      prisma.user.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);
      prisma.user.create.mockResolvedValueOnce({
        id: user.id,
        email: user.email,
        nickname: user.nickname,
        role: user.role,
        status: user.status,
      });

      return request(app.getHttpServer())
        .post('/api/v1/auth/signup')
        .send({
          email: 'user@example.com',
          password: 'Password123!',
          nickname: 'traderKim',
          verificationToken: 'verified-signup-proof',
          ageConfirmed: true,
          termsAgreed: true,
          termsVersion: CURRENT_TERMS_VERSION,
          privacyAgreed: true,
          privacyVersion: shownVersion,
        })
        .expect(201)
        .expect(() => {
          expect(shownVersion === CURRENT_PRIVACY_VERSION).toBe(false);
          expect(prisma.user.create).toHaveBeenCalledWith(
            expect.objectContaining({
              data: expect.objectContaining({
                privacyVersion: shownVersion,
                privacyAgreedAt: expect.any(Date) as Date,
              }),
            }),
          );
        });
    },
  );

  it('/api/v1/auth/signup (POST) creates a user and returns access and refresh tokens', () => {
    prisma.user.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);
    prisma.user.create.mockResolvedValueOnce({
      id: user.id,
      email: user.email,
      nickname: user.nickname,
      role: user.role,
      status: user.status,
    });

    return request(app.getHttpServer())
      .post('/api/v1/auth/signup')
      .send({
        email: 'USER@example.com',
        password: 'Password123!',
        nickname: 'traderKim',
        verificationToken: 'verified-signup-proof',
        ageConfirmed: true,
        termsAgreed: true,
        termsVersion: CURRENT_TERMS_VERSION,
        privacyAgreed: true,
        privacyVersion: CURRENT_PRIVACY_VERSION,
      })
      .expect(201)
      .expect((response) => {
        expect(response.body.success).toBe(true);
        expect(response.body.data.user).toEqual({
          id: user.id,
          email: user.email,
          nickname: user.nickname,
          role: user.role,
          status: user.status,
        });
        expect(response.body.data.tokens.accessToken).toEqual(
          expect.any(String),
        );
        expect(response.body.data.tokens.refreshToken).toEqual(
          expect.any(String),
        );
        expect(response.body.data.tokens.accessTokenExpiresIn).toBe('15m');
        expect(response.body.data.tokens.refreshTokenExpiresAt).toEqual(
          expect.any(String),
        );
        expect(JSON.stringify(response.body)).not.toContain('passwordHash');
        expect(prisma.user.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              email: user.email,
              passwordHash: 'hashed-password',
              role: 'user',
              termsVersion: CURRENT_TERMS_VERSION,
              ageConfirmedAt: expect.any(Date) as Date,
              termsAgreedAt: expect.any(Date) as Date,
              privacyVersion: CURRENT_PRIVACY_VERSION,
              privacyAgreedAt: expect.any(Date) as Date,
            }),
          }),
        );
        expect(
          (
            prisma.user.create.mock.calls.at(-1) as unknown as [
              { data: Record<string, unknown> },
            ]
          )[0].data,
        ).not.toHaveProperty('termsAcceptedAt');
        expect(prisma.refreshTokenSession.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              userId: user.id,
              tokenHash: expect.any(String),
              status: RefreshTokenSessionStatus.active,
              expiresAt: expect.any(Date),
            }),
          }),
        );
        // The same signup transaction looked for a restriction kept from an
        // earlier deleted account of this email (normalized), and found none.
        expect(prisma.communitySanctionCarryover.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { emailHash: communitySanctionEmailHash(user.email) },
          }),
        );
        expect(prisma.communitySanction.create).not.toHaveBeenCalled();
        expect(
          prisma.communitySanctionCarryover.deleteMany,
        ).not.toHaveBeenCalled();
        const storedTokenHash =
          prisma.refreshTokenSession.create.mock.calls[0][0].data.tokenHash;
        expect(storedTokenHash).not.toBe(
          response.body.data.tokens.refreshToken,
        );
        expect(storedTokenHash).toBe(
          createHash('sha256')
            .update(response.body.data.tokens.refreshToken)
            .digest('hex'),
        );
      });
  });

  it('/api/v1/auth/login (POST) authenticates a user and returns access and refresh tokens', () => {
    prisma.$queryRaw.mockResolvedValueOnce([{ ...user, tokenVersion: 0 }]);
    prisma.user.findUnique.mockResolvedValueOnce(user);

    return request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({
        email: 'USER@example.com',
        password: 'Password123!',
      })
      .expect(200)
      .expect((response) => {
        expect(response.body.success).toBe(true);
        expect(response.body.data.user).toEqual({
          id: user.id,
          email: user.email,
          nickname: user.nickname,
          role: user.role,
          status: user.status,
        });
        expect(response.body.data.tokens.accessToken).toEqual(
          expect.any(String),
        );
        expect(response.body.data.tokens.refreshToken).toEqual(
          expect.any(String),
        );
        expect(response.body.data.tokens.accessTokenExpiresIn).toBe('15m');
        expect(response.body.data.tokens.refreshTokenExpiresAt).toEqual(
          expect.any(String),
        );
        expect(prisma.refreshTokenSession.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              userId: user.id,
              tokenHash: expect.any(String),
              status: RefreshTokenSessionStatus.active,
              expiresAt: expect.any(Date),
            }),
          }),
        );
        expect(JSON.stringify(response.body)).not.toContain('passwordHash');
      });
  });

  it('/api/v1/auth/refresh (POST) rejects missing and malformed refresh tokens', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({})
      .expect(401)
      .expect((response) => {
        expect(response.body).toMatchObject({
          success: false,
          error: {
            code: 'INVALID_REFRESH_TOKEN',
          },
        });
        expect(prisma.refreshTokenSession.findUnique).not.toHaveBeenCalled();
      });

    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({
        refreshToken: 'not a token',
      })
      .expect(401)
      .expect((response) => {
        expect(response.body).toMatchObject({
          success: false,
          error: {
            code: 'INVALID_REFRESH_TOKEN',
          },
        });
        expect(prisma.refreshTokenSession.findUnique).not.toHaveBeenCalled();
      });
  });

  it('/api/v1/auth/refresh (POST) rotates a valid refresh token', () => {
    prisma.$queryRaw.mockResolvedValueOnce([{ ...user, tokenVersion: 0 }]);
    prisma.refreshTokenSession.findUnique.mockResolvedValueOnce({
      id: 'refresh-session-1',
      userId: user.id,
      status: RefreshTokenSessionStatus.active,
      expiresAt: new Date('2030-01-01T00:00:00.000Z'),
      user: {
        id: user.id,
        email: user.email,
        nickname: user.nickname,
        status: user.status,
      },
    });
    prisma.refreshTokenSession.create.mockResolvedValueOnce({
      id: 'refresh-session-2',
    });
    prisma.refreshTokenSession.updateMany.mockResolvedValueOnce({ count: 1 });

    return request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({
        refreshToken,
      })
      .expect(200)
      .expect((response) => {
        expect(response.body.success).toBe(true);
        expect(response.body.data.user).toEqual({
          id: user.id,
          email: user.email,
          nickname: user.nickname,
          status: user.status,
        });
        expect(response.body.data.tokens.accessToken).toEqual(
          expect.any(String),
        );
        expect(response.body.data.tokens.refreshToken).toEqual(
          expect.any(String),
        );
        expect(response.body.data.tokens.refreshToken).not.toBe(refreshToken);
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
              replacedBySessionId: 'refresh-session-2',
            }),
          }),
        );
      });
  });

  it('/api/v1/auth/refresh (POST) rejects old refresh token reuse after rotation', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([{ ...user, tokenVersion: 0 }]);
    prisma.refreshTokenSession.findUnique
      .mockResolvedValueOnce({
        id: 'refresh-session-1',
        userId: user.id,
        status: RefreshTokenSessionStatus.active,
        expiresAt: new Date('2030-01-01T00:00:00.000Z'),
        user: {
          id: user.id,
          email: user.email,
          nickname: user.nickname,
          status: user.status,
        },
      })
      .mockResolvedValueOnce({
        id: 'refresh-session-1',
        userId: user.id,
        status: RefreshTokenSessionStatus.revoked,
        expiresAt: new Date('2030-01-01T00:00:00.000Z'),
        user: {
          id: user.id,
          email: user.email,
          nickname: user.nickname,
          status: user.status,
        },
      });
    prisma.refreshTokenSession.create.mockResolvedValueOnce({
      id: 'refresh-session-2',
    });
    prisma.refreshTokenSession.updateMany.mockResolvedValueOnce({ count: 1 });

    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({
        refreshToken,
      })
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({
        refreshToken,
      })
      .expect(401)
      .expect((response) => {
        expect(response.body).toMatchObject({
          success: false,
          error: {
            code: 'INVALID_REFRESH_TOKEN',
          },
        });
      });
  });

  it('/api/v1/auth/logout (POST) is idempotent and does not expose token existence', async () => {
    prisma.refreshTokenSession.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });

    await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .send({
        refreshToken,
      })
      .expect(200)
      .expect({
        success: true,
        data: {
          revoked: true,
        },
      });

    await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .send({
        refreshToken,
      })
      .expect(200)
      .expect({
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
      }),
    );
  });

  it('/api/v1/auth/logout-all (POST) rejects missing token', async () => {
    await expectUnauthorizedWithoutToken('post', '/api/v1/auth/logout-all');
  });

  it('/api/v1/auth/logout-all (POST) rejects x-user-id only', async () => {
    await expectUnauthorizedWithXUserId('post', '/api/v1/auth/logout-all');
  });

  it('/api/v1/auth/logout-all (POST) revokes active refresh sessions for the authenticated user', async () => {
    mockActiveUser();
    prisma.refreshTokenSession.updateMany.mockResolvedValueOnce({ count: 2 });
    const token = await createValidAccessToken();

    return request(app.getHttpServer())
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
      .expect((response) => {
        expect(response.body).toEqual({
          success: true,
          data: {
            revoked: true,
          },
        });
        expect(prisma.refreshTokenSession.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              userId: user.id,
              status: RefreshTokenSessionStatus.active,
            },
            data: expect.objectContaining({
              status: RefreshTokenSessionStatus.revoked,
              revokedAt: expect.any(Date),
            }),
          }),
        );
      });
  });

  it('/api/v1/me (GET) returns the current user with a valid token', async () => {
    prisma.user.findUnique.mockResolvedValue(user);
    const token = await jwtService.signAsync(
      {
        sub: user.id,
      },
      {
        secret: accessTokenSecret,
        expiresIn: '15m',
      },
    );

    return request(app.getHttpServer())
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
      .expect((response) => {
        expect(response.body).toEqual({
          success: true,
          data: {
            id: user.id,
            email: user.email,
            nickname: user.nickname,
            profileImageUrl: null,
            role: user.role,
            status: user.status,
            createdAt: now.toISOString(),
          },
        });
        expect(JSON.stringify(response.body)).not.toContain('passwordHash');
      });
  });

  it('/api/v1/me (GET) allows an operator to use regular protected APIs with token identity', async () => {
    prisma.user.findUnique.mockResolvedValue({
      ...user,
      role: 'operator',
    });
    const token = await createValidAccessToken(user.id);

    return request(app.getHttpServer())
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
      .expect((response) => {
        expect(response.body).toMatchObject({
          success: true,
          data: {
            id: user.id,
            email: user.email,
            role: 'operator',
          },
        });
        expect(prisma.user.findUnique).toHaveBeenCalledTimes(2);
      });
  });

  it('/api/v1/operator/me (GET) rejects missing token', async () => {
    await expectUnauthorizedWithoutToken('get', '/api/v1/operator/me');
  });

  it('/api/v1/operator/me (GET) rejects x-user-id only', async () => {
    await expectUnauthorizedWithXUserId('get', '/api/v1/operator/me');
  });

  it('/api/v1/operator/me (GET) rejects invalid bearer tokens', async () => {
    await expectUnauthorizedWithAuthorization(
      'get',
      '/api/v1/operator/me',
      'Bearer invalid-token',
    );
  });

  it('/api/v1/operator/me (GET) rejects regular users', async () => {
    resetPrismaMocks();
    mockActiveUser(user.id, 'user');
    const token = await createValidAccessToken(user.id);

    return request(app.getHttpServer())
      .get('/api/v1/operator/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(403)
      .expect((response) => {
        expect(response.body).toMatchObject({
          success: false,
          error: {
            code: 'OPERATOR_FORBIDDEN',
          },
        });
        expect(prisma.user.findUnique).toHaveBeenCalledTimes(1);
        expectNoWriteMutationCalls();
      });
  });

  it.each([
    ['operator', 'operator'],
    ['admin', 'admin'],
  ])('/api/v1/operator/me (GET) allows %s role', async (_label, role) => {
    resetPrismaMocks();
    mockActiveUser(user.id, role);
    const token = await createValidAccessToken(user.id);

    return request(app.getHttpServer())
      .get('/api/v1/operator/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
      .expect((response) => {
        expect(response.body).toEqual({
          success: true,
          data: {
            userId: user.id,
            role,
          },
        });
        expect(prisma.user.findUnique).toHaveBeenCalledTimes(1);
        expectNoWriteMutationCalls();
      });
  });

  it.each(['suspended', 'deleted'])(
    '/api/v1/operator/me (GET) rejects %s users before operator guard success',
    async (status) => {
      resetPrismaMocks();
      prisma.user.findUnique.mockResolvedValueOnce({
        ...user,
        role: 'operator',
        status,
      });
      const token = await createValidAccessToken(user.id);

      return request(app.getHttpServer())
        .get('/api/v1/operator/me')
        .set('Authorization', `Bearer ${token}`)
        .expect(403)
        .expect((response) => {
          expect(response.body).toMatchObject({
            success: false,
            error: {
              code: 'USER_NOT_ACTIVE',
            },
          });
          expect(prisma.user.findUnique).toHaveBeenCalledTimes(1);
          expectNoWriteMutationCalls();
        });
    },
  );

  it('/api/v1/operator/me (GET) uses the current DB role even with an existing token', async () => {
    resetPrismaMocks();
    const token = await createValidAccessToken(user.id);
    prisma.user.findUnique.mockResolvedValueOnce({
      ...user,
      role: 'user',
      status: 'active',
    });

    await request(app.getHttpServer())
      .get('/api/v1/operator/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(403)
      .expect((response) => {
        expect(response.body).toMatchObject({
          success: false,
          error: {
            code: 'OPERATOR_FORBIDDEN',
          },
        });
      });

    prisma.user.findUnique.mockResolvedValueOnce({
      ...user,
      role: 'operator',
      status: 'active',
    });

    await request(app.getHttpServer())
      .get('/api/v1/operator/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
      .expect((response) => {
        expect(response.body).toEqual({
          success: true,
          data: {
            userId: user.id,
            role: 'operator',
          },
        });
      });
  });

  it('/api/v1/operator/users (GET) rejects missing token', async () => {
    await expectUnauthorizedWithoutToken('get', '/api/v1/operator/users');
  });

  it('/api/v1/operator/provider-ingestions/:provider/run rejects missing token', async () => {
    await expectUnauthorizedWithoutToken(
      'post',
      '/api/v1/operator/provider-ingestions/binance/run',
      {
        dryRun: true,
      },
    );
  });

  it('/api/v1/operator/provider-ingestions/:provider/run rejects user role', async () => {
    resetPrismaMocks();
    mockActiveUser(user.id, 'user');
    const token = await createValidAccessToken(user.id);

    return request(app.getHttpServer())
      .post('/api/v1/operator/provider-ingestions/binance/run')
      .set('Authorization', `Bearer ${token}`)
      .send({
        dryRun: true,
        symbols: ['BTCUSDT'],
      })
      .expect(403)
      .expect((response) => {
        expect(response.body).toMatchObject({
          success: false,
          error: {
            code: 'OPERATOR_FORBIDDEN',
          },
        });
        expect(prisma.assetPriceSnapshot.create).not.toHaveBeenCalled();
        expect(prisma.assetOrderbookSnapshot.create).not.toHaveBeenCalled();
        expect(prisma.operatorAuditLog.create).not.toHaveBeenCalled();
      });
  });

  it('/api/v1/operator/provider-ingestions/:provider/run returns skipped summary and audits when disabled', async () => {
    const previousProviderIngestionEnabled =
      process.env.PROVIDER_INGESTION_ENABLED;
    process.env.PROVIDER_INGESTION_ENABLED = 'false';
    resetPrismaMocks();
    mockActiveUser(user.id, 'operator');
    const token = await createValidAccessToken(user.id);

    try {
      return await request(app.getHttpServer())
        .post('/api/v1/operator/provider-ingestions/binance/run')
        .set('Authorization', `Bearer ${token}`)
        .set('x-request-id', 'provider-ingestion-1')
        .send({
          dryRun: true,
          symbols: ['BTCUSDT'],
          reason: 'manual_smoke',
        })
        .expect(200)
        .expect((response) => {
          expect(response.body).toMatchObject({
            success: true,
            data: {
              provider: 'binance',
              dryRun: true,
              state: 'skipped',
              errorCode: 'PROVIDER_INGESTION_DISABLED',
            },
          });
          expect(JSON.stringify(response.body)).not.toMatch(
            /app_secret|approval_key|access_token|DATABASE_URL|rawPayload/i,
          );
          expect(prisma.assetPriceSnapshot.create).not.toHaveBeenCalled();
          expect(prisma.assetOrderbookSnapshot.create).not.toHaveBeenCalled();
          expect(prisma.operatorAuditLog.create).toHaveBeenCalledWith(
            expect.objectContaining({
              data: expect.objectContaining({
                action: 'operator.provider_ingestion.run',
                actorRole: 'operator',
                targetId: 'binance',
                requestId: 'provider-ingestion-1',
                result: 'success',
                metadataJson: expect.objectContaining({
                  dryRun: true,
                  reason: 'manual_smoke',
                  state: 'skipped',
                  errorCode: 'PROVIDER_INGESTION_DISABLED',
                }),
              }),
            }),
          );
        });
    } finally {
      if (previousProviderIngestionEnabled === undefined) {
        delete process.env.PROVIDER_INGESTION_ENABLED;
      } else {
        process.env.PROVIDER_INGESTION_ENABLED =
          previousProviderIngestionEnabled;
      }
    }
  });

  it('/api/v1/operator/seasons/:seasonId/participants/:seasonParticipantId/exclude rejects user role', async () => {
    resetPrismaMocks();
    mockActiveUser(user.id, 'user');
    const token = await createValidAccessToken(user.id);

    return request(app.getHttpServer())
      .post('/api/v1/operator/seasons/season-1/participants/sp-1/exclude')
      .set('Authorization', `Bearer ${token}`)
      .send({
        reason: 'not_allowed',
      })
      .expect(403)
      .expect((response) => {
        expect(response.body).toMatchObject({
          success: false,
          error: {
            code: 'OPERATOR_FORBIDDEN',
          },
        });
        expect(prisma.seasonParticipant.findFirst).not.toHaveBeenCalled();
        expect(prisma.operatorAuditLog.create).not.toHaveBeenCalled();
      });
  });

  it.each([
    [
      'hide-ranking',
      'post',
      '/api/v1/operator/seasons/season-1/participants/sp-1/hide-ranking',
      {
        hidden: true,
        reason: 'not_allowed',
      },
    ],
    [
      'final-result',
      'patch',
      '/api/v1/operator/seasons/season-1/participants/sp-1/final-result',
      {
        finalRank: 2,
        reason: 'not_allowed',
      },
    ],
  ])(
    '/api/v1/operator/seasons/:seasonId/participants/:seasonParticipantId/%s rejects user role',
    async (_label, method, path, body) => {
      resetPrismaMocks();
      mockActiveUser(user.id, 'user');
      const token = await createValidAccessToken(user.id);

      return request(app.getHttpServer())
        [method as 'post' | 'patch'](path)
        .set('Authorization', `Bearer ${token}`)
        .send(body)
        .expect(403)
        .expect((response) => {
          expect(response.body).toMatchObject({
            success: false,
            error: {
              code: 'OPERATOR_FORBIDDEN',
            },
          });
          expect(prisma.seasonParticipant.findFirst).not.toHaveBeenCalled();
          expect(prisma.operatorAuditLog.create).not.toHaveBeenCalled();
        });
    },
  );

  it('/api/v1/operator/seasons/:seasonId/participants/:seasonParticipantId/exclude lets operator exclude and audits success', async () => {
    resetPrismaMocks();
    mockActiveUser(user.id, 'operator');
    const excludedAt = new Date('2026-05-09T00:05:00.000Z');
    const moderatedParticipant = {
      id: 'sp-1',
      seasonId: 'season-1',
      userId: 'managed-user-1',
      joinedAt: now,
      participantStatus: 'active',
      initialCapitalKrw: new Prisma.Decimal('10000000.00000000'),
      tradingAccountId: 'trading-account-1',
      totalAssetKrw: new Prisma.Decimal('10100000.00000000'),
      totalReturnRate: new Prisma.Decimal('1.00000000'),
      maxDrawdown: new Prisma.Decimal('0.50000000'),
      totalFillCount: 3,
      currentRank: 3,
      finalRank: null,
      finalTier: null,
      excludedAt: null,
      excludedReason: null,
      excludedByUserId: null,
      rankingHiddenAt: null,
      rankingHiddenReason: null,
      rankingHiddenByUserId: null,
      resultCorrectedAt: null,
      resultCorrectedReason: null,
      resultCorrectedByUserId: null,
      updatedAt: now,
      season: {
        id: 'season-1',
        status: 'active',
        endAt: now,
      },
    };
    prisma.seasonParticipant.findFirst.mockResolvedValueOnce(
      moderatedParticipant,
    );
    // TC-D01: exclusion locks Season → Account → Participant before reading;
    // the lock-target lookup returns the participant's account link.
    prisma.$queryRaw.mockImplementation((strings: TemplateStringsArray) =>
      Promise.resolve(
        strings.join('?').includes('AS "tradingAccountId"')
          ? [{ tradingAccountId: 'trading-account-1' }]
          : [{ result: 1 }],
      ),
    );
    // Linked season trading account is suspended in the same transaction.
    prisma.tradingAccount.findUnique.mockResolvedValueOnce({
      id: 'trading-account-1',
      userId: 'managed-user-1',
      mode: 'season',
      status: 'active',
    });
    prisma.tradingAccount.update.mockResolvedValueOnce({
      id: 'trading-account-1',
    });
    prisma.seasonParticipant.update.mockResolvedValueOnce({
      ...moderatedParticipant,
      participantStatus: 'excluded',
      excludedAt,
      excludedReason: 'abuse_detected',
      excludedByUserId: user.id,
      currentRank: null,
      updatedAt: excludedAt,
    });
    const token = await createValidAccessToken(user.id);

    return request(app.getHttpServer())
      .post('/api/v1/operator/seasons/season-1/participants/sp-1/exclude')
      .set('Authorization', `Bearer ${token}`)
      .set('x-request-id', 'season-moderation-1')
      .send({
        reason: 'abuse_detected',
        note: 'Detected automation abuse',
      })
      .expect(200)
      .expect((response) => {
        expect(response.body).toEqual({
          success: true,
          data: {
            seasonId: 'season-1',
            seasonParticipantId: 'sp-1',
            status: 'excluded',
            excludedAt: excludedAt.toISOString(),
            reason: 'abuse_detected',
          },
        });
        expect(JSON.stringify(response.body)).not.toMatch(
          /passwordHash|refreshToken|accessToken|tokenHash|rawPayload/i,
        );
        expect(prisma.seasonParticipant.update).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              id: 'sp-1',
            },
            data: expect.objectContaining({
              participantStatus: 'excluded',
              excludedReason: 'abuse_detected',
              excludedByUserId: user.id,
              currentRank: null,
            }),
          }),
        );
        expect(prisma.futuresLimitOrder.findMany).toHaveBeenCalledWith({
          where: { tradingAccountId: 'trading-account-1', status: 'submitted' },
          orderBy: { id: 'asc' },
        });
        const lockStatements = prisma.$queryRaw.mock.calls
          .map(([strings]) => (strings as string[]).join('?'))
          .filter((sql) => /FOR (SHARE|NO KEY UPDATE)/.test(sql));
        expect(lockStatements.length).toBe(3);
        expect(lockStatements[0].includes('FROM "seasons"')).toBe(true);
        expect(lockStatements[1].includes('FROM "trading_accounts"')).toBe(
          true,
        );
        expect(lockStatements[2].includes('FROM "season_participants"')).toBe(
          true,
        );
        expect(prisma.operatorAuditLog.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              action: 'operator.season_participant.exclude',
              actorRole: 'operator',
              targetId: 'sp-1',
              requestId: 'season-moderation-1',
              result: 'success',
              metadataJson: expect.objectContaining({
                beforeStatus: 'active',
                afterStatus: 'excluded',
                tradingAccountId: 'trading-account-1',
                beforeTradingAccountStatus: 'active',
                afterTradingAccountStatus: 'suspended',
                reason: 'abuse_detected',
              }),
            }),
          }),
        );
      });
  });

  it('/api/v1/operator/users/:userId/status (PATCH) rejects missing token and x-user-id only', async () => {
    const body = {
      status: 'suspended',
      reason: 'risk review',
    };

    await expectUnauthorizedWithoutToken(
      'patch',
      '/api/v1/operator/users/managed-user-1/status',
      body,
    );
    await expectUnauthorizedWithXUserId(
      'patch',
      '/api/v1/operator/users/managed-user-1/status',
      body,
    );
  });

  it('/api/v1/operator/users/:userId/restore (POST) rejects missing token and x-user-id only', async () => {
    await expectUnauthorizedWithoutToken(
      'post',
      '/api/v1/operator/users/managed-user-1/restore',
      { reason: 'appeal approved' },
    );
    await expectUnauthorizedWithXUserId(
      'post',
      '/api/v1/operator/users/managed-user-1/restore',
      { reason: 'appeal approved' },
    );
  });

  it.each([
    ['user', 'user'],
    ['operator', 'operator'],
  ])('/api/v1/operator/users (GET) rejects %s role', async (_label, role) => {
    resetPrismaMocks();
    mockActiveUser(user.id, role);
    const token = await createValidAccessToken(user.id);

    return request(app.getHttpServer())
      .get('/api/v1/operator/users')
      .set('Authorization', `Bearer ${token}`)
      .expect(403)
      .expect((response) => {
        expect(response.body).toMatchObject({
          success: false,
          error: {
            code: 'ADMIN_REQUIRED',
          },
        });
        expect(prisma.user.count).not.toHaveBeenCalled();
        expect(prisma.user.findMany).not.toHaveBeenCalled();
        expect(prisma.operatorAuditLog.create).not.toHaveBeenCalled();
      });
  });

  it('/api/v1/operator/users (GET) lets admin list users without secret fields', async () => {
    resetPrismaMocks();
    mockActiveUser(user.id, 'admin');
    prisma.user.count.mockResolvedValueOnce(1);
    prisma.user.findMany.mockResolvedValueOnce([
      {
        id: 'managed-user-1',
        email: 'managed@example.com',
        nickname: 'managed',
        status: 'active',
        role: 'operator',
        createdAt: now,
        updatedAt: now,
      },
    ]);
    const token = await createValidAccessToken(user.id);

    return request(app.getHttpServer())
      .get(
        '/api/v1/operator/users?role=operator&status=active&search=managed&limit=150',
      )
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
      .expect((response) => {
        expect(response.body).toEqual({
          success: true,
          data: {
            users: [
              {
                id: 'managed-user-1',
                email: 'managed@example.com',
                nickname: 'managed',
                status: 'active',
                role: 'operator',
                createdAt: now.toISOString(),
                updatedAt: now.toISOString(),
              },
            ],
            pagination: {
              limit: 100,
              offset: 0,
              total: 1,
              returned: 1,
              nextOffset: null,
            },
          },
        });
        expect(JSON.stringify(response.body)).not.toMatch(
          /passwordHash|refreshToken|accessToken/i,
        );
        expect(prisma.user.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              role: 'operator',
              status: 'active',
              OR: expect.any(Array),
            }),
            take: 100,
          }),
        );
        expect(prisma.operatorAuditLog.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              action: 'operator.users.list',
              result: 'success',
            }),
          }),
        );
      });
  });

  it('/api/v1/operator/users/:userId (GET) lets admin get one user', async () => {
    resetPrismaMocks();
    prisma.user.findUnique
      .mockResolvedValueOnce({
        ...user,
        role: 'admin',
        status: 'active',
      })
      .mockResolvedValueOnce({
        id: 'managed-user-1',
        email: 'managed@example.com',
        nickname: 'managed',
        status: 'active',
        role: 'user',
        createdAt: now,
        updatedAt: now,
      });
    const token = await createValidAccessToken(user.id);

    return request(app.getHttpServer())
      .get('/api/v1/operator/users/managed-user-1')
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
      .expect((response) => {
        expect(response.body).toMatchObject({
          success: true,
          data: {
            user: {
              id: 'managed-user-1',
              email: 'managed@example.com',
              role: 'user',
            },
          },
        });
        expect(JSON.stringify(response.body)).not.toMatch(
          /passwordHash|refreshToken|accessToken/i,
        );
      });
  });

  it.each([
    ['user', 'user'],
    ['operator', 'operator'],
  ])(
    '/api/v1/operator/users/:userId/role (PATCH) rejects %s role and audits failure',
    async (_label, role) => {
      resetPrismaMocks();
      mockActiveUser(user.id, role);
      const token = await createValidAccessToken(user.id);

      return request(app.getHttpServer())
        .patch('/api/v1/operator/users/managed-user-1/role')
        .set('Authorization', `Bearer ${token}`)
        .send({
          role: 'admin',
          reason: 'not allowed',
        })
        .expect(403)
        .expect((response) => {
          expect(response.body).toMatchObject({
            success: false,
            error: {
              code: 'ADMIN_REQUIRED',
            },
          });
          expect(prisma.user.update).not.toHaveBeenCalled();
          expect(prisma.operatorAuditLog.create).toHaveBeenCalledWith(
            expect.objectContaining({
              data: expect.objectContaining({
                action: 'operator.user_role.update.failed',
                actorRole: role,
                result: 'failure',
                errorCode: 'ADMIN_REQUIRED',
              }),
            }),
          );
        });
    },
  );

  it('/api/v1/operator/users/:userId/role (PATCH) lets admin change role and audits success', async () => {
    resetPrismaMocks();
    prisma.user.findUnique
      .mockResolvedValueOnce({
        ...user,
        role: 'admin',
        status: 'active',
      })
      .mockResolvedValueOnce({
        id: 'managed-user-1',
        email: 'managed@example.com',
        nickname: 'managed',
        status: 'active',
        role: 'user',
        createdAt: now,
        updatedAt: now,
      });
    prisma.user.update.mockResolvedValueOnce({
      id: 'managed-user-1',
      email: 'managed@example.com',
      nickname: 'managed',
      status: 'active',
      role: 'operator',
      createdAt: now,
      updatedAt: new Date('2026-05-09T00:01:00.000Z'),
    });
    const token = await createValidAccessToken(user.id);

    return request(app.getHttpServer())
      .patch('/api/v1/operator/users/managed-user-1/role')
      .set('Authorization', `Bearer ${token}`)
      .set('x-request-id', 'request-1')
      .send({
        role: 'operator',
        reason: 'support coverage',
      })
      .expect(200)
      .expect((response) => {
        expect(response.body).toMatchObject({
          success: true,
          data: {
            user: {
              id: 'managed-user-1',
              role: 'operator',
            },
            roleChange: {
              beforeRole: 'user',
              afterRole: 'operator',
              reason: 'support coverage',
            },
          },
        });
        expect(JSON.stringify(response.body)).not.toMatch(
          /passwordHash|refreshToken|accessToken/i,
        );
        expect(prisma.user.update).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              id: 'managed-user-1',
            },
            data: {
              role: 'operator',
            },
          }),
        );
        expect(prisma.operatorAuditLog.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              action: 'operator.user_role.update',
              actorRole: 'admin',
              targetId: 'managed-user-1',
              requestId: 'request-1',
              result: 'success',
              metadataJson: expect.objectContaining({
                beforeRole: 'user',
                afterRole: 'operator',
                targetUserId: 'managed-user-1',
                actorUserId: user.id,
                reason: 'support coverage',
              }),
            }),
          }),
        );
      });
  });

  it.each([
    ['user', 'user'],
    ['operator', 'operator'],
  ])(
    '/api/v1/operator/users/:userId/status (PATCH) rejects %s role and audits failure',
    async (_label, role) => {
      resetPrismaMocks();
      mockActiveUser(user.id, role);
      const token = await createValidAccessToken(user.id);

      return request(app.getHttpServer())
        .patch('/api/v1/operator/users/managed-user-1/status')
        .set('Authorization', `Bearer ${token}`)
        .send({
          status: 'suspended',
          reason: 'not allowed',
        })
        .expect(403)
        .expect((response) => {
          expect(response.body).toMatchObject({
            success: false,
            error: {
              code: 'ADMIN_REQUIRED',
            },
          });
          expect(prisma.user.update).not.toHaveBeenCalled();
          expect(prisma.operatorAuditLog.create).toHaveBeenCalledWith(
            expect.objectContaining({
              data: expect.objectContaining({
                action: 'operator.user_status.update.failed',
                actorRole: role,
                result: 'failure',
                errorCode: 'ADMIN_REQUIRED',
              }),
            }),
          );
        });
    },
  );

  it('/api/v1/operator/users/:userId/status (PATCH) lets admin suspend a user and revoke sessions', async () => {
    resetPrismaMocks();
    prisma.user.findUnique
      .mockResolvedValueOnce({
        ...user,
        role: 'admin',
        status: 'active',
      })
      .mockResolvedValueOnce({
        id: 'managed-user-1',
        email: 'managed@example.com',
        nickname: 'managed',
        status: 'active',
        role: 'user',
        createdAt: now,
        updatedAt: now,
      });
    prisma.refreshTokenSession.updateMany.mockResolvedValueOnce({ count: 1 });
    prisma.user.update.mockResolvedValueOnce({
      id: 'managed-user-1',
      email: 'managed@example.com',
      nickname: 'managed',
      status: 'suspended',
      role: 'user',
      createdAt: now,
      updatedAt: new Date('2026-05-09T00:02:00.000Z'),
    });
    const token = await createValidAccessToken(user.id);

    return request(app.getHttpServer())
      .patch('/api/v1/operator/users/managed-user-1/status')
      .set('Authorization', `Bearer ${token}`)
      .set('x-request-id', 'request-status-1')
      .send({
        status: 'suspended',
        reason: 'risk review',
      })
      .expect(200)
      .expect((response) => {
        expect(response.body).toMatchObject({
          success: true,
          data: {
            user: {
              id: 'managed-user-1',
              status: 'suspended',
              role: 'user',
            },
            statusChange: {
              beforeStatus: 'active',
              afterStatus: 'suspended',
              beforeRole: 'user',
              afterRole: 'user',
              revokedRefreshSessionCount: 1,
            },
          },
        });
        expect(JSON.stringify(response.body)).not.toMatch(
          /passwordHash|refreshToken|accessToken|tokenHash/i,
        );
        expect(prisma.refreshTokenSession.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              userId: 'managed-user-1',
              status: 'active',
            },
            data: expect.objectContaining({
              status: 'revoked',
            }),
          }),
        );
        expect(prisma.operatorAuditLog.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              action: 'operator.user_status.update',
              requestId: 'request-status-1',
              result: 'success',
            }),
          }),
        );
      });
  });

  it('/api/v1/operator/users/:userId/restore (POST) restores deleted user as role=user', async () => {
    resetPrismaMocks();
    prisma.user.findUnique
      .mockResolvedValueOnce({
        ...user,
        role: 'admin',
        status: 'active',
      })
      .mockResolvedValueOnce({
        id: 'managed-user-1',
        email: 'managed@example.com',
        nickname: 'managed',
        status: 'deleted',
        role: 'admin',
        createdAt: now,
        updatedAt: now,
      });
    prisma.user.update.mockResolvedValueOnce({
      id: 'managed-user-1',
      email: 'managed@example.com',
      nickname: 'managed',
      status: 'active',
      role: 'user',
      createdAt: now,
      updatedAt: new Date('2026-05-09T00:03:00.000Z'),
    });
    const token = await createValidAccessToken(user.id);

    return request(app.getHttpServer())
      .post('/api/v1/operator/users/managed-user-1/restore')
      .set('Authorization', `Bearer ${token}`)
      .send({
        reason: 'appeal approved',
      })
      .expect(200)
      .expect((response) => {
        expect(response.body).toMatchObject({
          success: true,
          data: {
            user: {
              id: 'managed-user-1',
              status: 'active',
              role: 'user',
            },
            restore: {
              beforeStatus: 'deleted',
              afterStatus: 'active',
              beforeRole: 'admin',
              afterRole: 'user',
            },
          },
        });
        expect(prisma.refreshTokenSession.updateMany).not.toHaveBeenCalled();
        expect(prisma.operatorAuditLog.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              action: 'operator.user_restore',
              result: 'success',
              metadataJson: expect.objectContaining({
                beforeRole: 'admin',
                afterRole: 'user',
              }),
            }),
          }),
        );
      });
  });

  it('/api/v1/operator/reward-fulfillments rejects missing token for list and create', async () => {
    await expectUnauthorizedWithoutToken(
      'get',
      '/api/v1/operator/reward-fulfillments',
    );
    await expectUnauthorizedWithoutToken(
      'post',
      '/api/v1/operator/reward-fulfillments',
      {
        seasonId: 'season-1',
        seasonParticipantId: 'participant-1',
        rewardType: 'internal',
        rewardCode: 'manual_reward_2026_001',
        rewardName: '시즌 보상',
        idempotencyKey: 'idem-1',
      },
    );
  });

  it('/api/v1/operator/reward-fulfillments (POST) rejects user role and audits failure', async () => {
    resetPrismaMocks();
    mockActiveUser(user.id, 'user');
    const token = await createValidAccessToken(user.id);

    return request(app.getHttpServer())
      .post('/api/v1/operator/reward-fulfillments')
      .set('Authorization', `Bearer ${token}`)
      .send({
        seasonId: 'season-1',
        seasonParticipantId: 'participant-1',
        rewardType: 'internal',
        rewardCode: 'manual_reward_2026_001',
        rewardName: '시즌 보상',
        idempotencyKey: 'idem-1',
      })
      .expect(403)
      .expect((response) => {
        expect(response.body).toMatchObject({
          success: false,
          error: {
            code: 'OPERATOR_REQUIRED',
          },
        });
        expect(prisma.rewardFulfillmentRequest.create).not.toHaveBeenCalled();
        expect(prisma.operatorAuditLog.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              action: 'operator.reward_fulfillment.create.failed',
              result: 'failure',
              errorCode: 'OPERATOR_REQUIRED',
            }),
          }),
        );
      });
  });

  it('/api/v1/operator/reward-fulfillments (POST) lets operator create pending internal fulfillment', async () => {
    resetPrismaMocks();
    mockActiveUser(user.id, 'operator');
    prisma.rewardFulfillmentRequest.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);
    prisma.season.findUnique.mockResolvedValueOnce({
      id: 'season-1',
      status: 'settled',
    });
    prisma.seasonParticipant.findUnique.mockResolvedValueOnce({
      id: 'participant-1',
      seasonId: 'season-1',
      userId: 'target-user-1',
      user: {
        id: 'target-user-1',
        status: 'active',
      },
    });
    prisma.seasonReward.findUnique.mockResolvedValueOnce(null);
    prisma.rewardFulfillmentRequest.create.mockResolvedValueOnce({
      id: 'fulfillment-1',
      seasonId: 'season-1',
      seasonParticipantId: 'participant-1',
      userId: 'target-user-1',
      rewardType: 'internal',
      rewardCode: 'manual_reward_2026_001',
      rewardName: '시즌 보상',
      rewardValueJson: {
        kind: 'internal',
        accessToken: '[REDACTED]',
      },
      status: 'pending',
      seasonRewardId: null,
      idempotencyKey: 'idem-1',
      requestHash: 'hash-1',
      requestedByUserId: user.id,
      processedByUserId: null,
      canceledByUserId: null,
      requestedAt: now,
      processingStartedAt: null,
      fulfilledAt: null,
      failedAt: null,
      canceledAt: null,
      errorCode: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
    });
    const token = await createValidAccessToken(user.id);

    return request(app.getHttpServer())
      .post('/api/v1/operator/reward-fulfillments')
      .set('Authorization', `Bearer ${token}`)
      .send({
        seasonId: 'season-1',
        seasonParticipantId: 'participant-1',
        rewardType: 'internal',
        rewardCode: 'manual_reward_2026_001',
        rewardName: '시즌 보상',
        rewardValueJson: {
          kind: 'internal',
          accessToken: 'should-redact',
        },
        idempotencyKey: 'idem-1',
        reason: 'manual internal reward',
      })
      .expect(200)
      .expect((response) => {
        expect(response.body).toMatchObject({
          success: true,
          data: {
            fulfillment: {
              id: 'fulfillment-1',
              rewardType: 'internal',
              rewardCode: 'manual_reward_2026_001',
              status: 'pending',
              seasonRewardId: null,
            },
            replayed: false,
          },
        });
        expect(JSON.stringify(response.body)).not.toMatch(
          /should-redact|passwordHash|refreshToken|accessToken":"should/i,
        );
        expect(prisma.rewardFulfillmentRequest.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              rewardValueJson: expect.objectContaining({
                accessToken: '[REDACTED]',
              }),
            }),
          }),
        );
        expect(prisma.operatorAuditLog.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              action: 'operator.reward_fulfillment.create',
              result: 'success',
            }),
          }),
        );
      });
  });

  it.each(['suspended', 'deleted'])(
    '/api/v1/operator/users (GET) rejects %s admin actor before management service work',
    async (status) => {
      resetPrismaMocks();
      prisma.user.findUnique.mockResolvedValueOnce({
        ...user,
        role: 'admin',
        status,
      });
      const token = await createValidAccessToken(user.id);

      return request(app.getHttpServer())
        .get('/api/v1/operator/users')
        .set('Authorization', `Bearer ${token}`)
        .expect(403)
        .expect((response) => {
          expect(response.body).toMatchObject({
            success: false,
            error: {
              code: 'USER_NOT_ACTIVE',
            },
          });
          expect(prisma.user.count).not.toHaveBeenCalled();
          expect(prisma.operatorAuditLog.create).not.toHaveBeenCalled();
        });
    },
  );

  it('/api/v1/trading-accounts (GET) rejects unauthenticated requests before service work', () => {
    return request(app.getHttpServer())
      .get('/api/v1/trading-accounts')
      .expect(401)
      .expect((response) => {
        expectUnauthorizedBody(response.body);
        expect(prisma.tradingAccount.findMany).not.toHaveBeenCalled();
      });
  });

  describe('owned account list activation boundary', () => {
    const openedAt = new Date('2026-07-01T00:00:00.000Z');
    const ownedAccounts = [
      {
        id: 'trading-account-1',
        userId: user.id,
        mode: 'season',
        status: 'active',
        initialCapitalKrw: new Prisma.Decimal('10000000.00000000'),
        openedAt,
        closedAt: null,
        createdAt: openedAt,
        updatedAt: openedAt,
        seasonParticipant: {
          id: participant.id,
          userId: user.id,
          participantStatus: 'active',
          joinedAt: openedAt,
          season: {
            id: season.id,
            name: season.name,
            status: 'active',
            startAt: openedAt,
            endAt: new Date('2026-09-01T00:00:00.000Z'),
          },
        },
      },
      ...(['general', 'beginner'] as const).map((mode, index) => ({
        id: `trading-account-${index + 2}`,
        userId: user.id,
        mode,
        status: 'active',
        initialCapitalKrw: new Prisma.Decimal('10000000.00000000'),
        openedAt,
        closedAt: null,
        createdAt: openedAt,
        updatedAt: openedAt,
        seasonParticipant: null,
      })),
    ];
    const accountRows = [
      ...ownedAccounts,
      ...ownedAccounts.map((account) => ({
        ...account,
        id: `other-user-${account.id}`,
        userId: 'user-2',
        seasonParticipant: account.seasonParticipant
          ? { ...account.seasonParticipant, userId: 'user-2' }
          : null,
      })),
    ];

    beforeEach(() => {
      resetPrismaMocks();
      mockActiveUser();
      // Emulate the database WHERE over owned and foreign rows. A missing
      // owner predicate or unexpected beginner exclusion must change the HTTP result.
      prisma.tradingAccount.findMany.mockImplementation(
        async ({
          where,
        }: {
          where: { userId?: string; mode?: { not?: string } };
        }) =>
          accountRows.filter(
            (account) =>
              (where.userId === undefined || account.userId === where.userId) &&
              (where.mode?.not === undefined ||
                account.mode !== where.mode.not),
          ),
      );
    });

    afterEach(() => {
      expect(prisma.tradingAccount.create).not.toHaveBeenCalled();
      expect(prisma.cashWallet.create).not.toHaveBeenCalled();
      expect(prisma.walletTransaction.create).not.toHaveBeenCalled();
      expect(prisma.equitySnapshot.create).not.toHaveBeenCalled();
    });

    it('/api/v1/trading-accounts (GET) lists only the owner accounts with season info', async () => {
      const token = await createValidAccessToken();

      await request(app.getHttpServer())
        .get('/api/v1/trading-accounts')
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
        .expect((response) => {
          expect(response.body).toMatchObject({
            success: true,
            data: {
              beginnerModeEnabled: true,
              accounts: [
                {
                  id: 'trading-account-1',
                  mode: 'season',
                  status: 'active',
                  initialCapitalKrw: '10000000.00000000',
                  openedAt: openedAt.toISOString(),
                  closedAt: null,
                  season: {
                    seasonId: season.id,
                    seasonName: season.name,
                    seasonParticipantId: participant.id,
                    participantStatus: 'active',
                    joinedAt: openedAt.toISOString(),
                  },
                },
                {
                  id: 'trading-account-2',
                  mode: 'general',
                  status: 'active',
                  initialCapitalKrw: '10000000.00000000',
                  season: null,
                },
                { id: 'trading-account-3', mode: 'beginner', season: null },
              ],
            },
          });
        });

      // Ownership and inclusion of every account mode are enforced in the query.
      expect(prisma.tradingAccount.findMany).toHaveBeenCalledTimes(1);
      expect(prisma.tradingAccount.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userId: user.id,
            ...publicTradingAccountWhere(expect.any(Date) as Date),
          },
          orderBy: [{ openedAt: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
        }),
      );
    });

    it.each(['test', 'development', 'production', undefined])(
      '/api/v1/trading-accounts (GET) includes beginner and preserves ownership with NODE_ENV=%s',
      async (nodeEnv) => {
        if (nodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = nodeEnv;
        const token = await createValidAccessToken();

        await request(app.getHttpServer())
          .get('/api/v1/trading-accounts')
          .set('Authorization', `Bearer ${token}`)
          .expect(200)
          .expect((response) => {
            expect(response.body.success).toBe(true);
            expect(response.body.data.beginnerModeEnabled).toBe(true);
            expect(
              response.body.data.accounts.map(
                (account: { id: string }) => account.id,
              ),
            ).toEqual([
              'trading-account-1',
              'trading-account-2',
              'trading-account-3',
            ]);
            expect(response.body.data.accounts[2]).toEqual({
              id: 'trading-account-3',
              mode: 'beginner',
              status: 'active',
              initialCapitalKrw: '10000000.00000000',
              openedAt: openedAt.toISOString(),
              closedAt: null,
              createdAt: openedAt.toISOString(),
              updatedAt: openedAt.toISOString(),
              season: null,
            });
          });

        expect(prisma.tradingAccount.findMany).toHaveBeenCalledTimes(1);
        expect(prisma.tradingAccount.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              userId: user.id,
              ...publicTradingAccountWhere(expect.any(Date) as Date),
            },
            orderBy: [
              { openedAt: 'desc' },
              { createdAt: 'desc' },
              { id: 'asc' },
            ],
          }),
        );
      },
    );
  });

  it('/api/v1/trading-accounts/:accountId/quests/acknowledgements (POST) requires authentication', async () => {
    const spy = jest.spyOn(app.get(BeginnerQuestsService), 'acknowledge');
    try {
      await request(app.getHttpServer())
        .post(
          '/api/v1/trading-accounts/trading-account-3/quests/acknowledgements',
        )
        .send({ stepId: 'holdings_reviewed', orderId: 'order-1' })
        .expect(401);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('quest acknowledgement rejects another owner and general mode before evidence reads', async () => {
    resetPrismaMocks();
    mockActiveUser();
    const token = await createValidAccessToken();
    const path =
      '/api/v1/trading-accounts/trading-account-2/quests/acknowledgements';
    prisma.tradingAccount.findFirst.mockResolvedValueOnce(null);
    await request(app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${token}`)
      .send({ stepId: 'holdings_reviewed', orderId: 'order-1' })
      .expect(404);
    prisma.tradingAccount.findFirst.mockResolvedValueOnce({
      id: 'trading-account-2',
      userId: user.id,
      mode: 'general',
      status: 'active',
      seasonParticipant: null,
    });
    await request(app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${token}`)
      .send({ stepId: 'holdings_reviewed', orderId: 'order-1' })
      .expect(409)
      .expect((response) =>
        expect(response.body.error.code).toBe('BEGINNER_QUEST_ACCOUNT_ONLY'),
      );
    expect(prisma.order.findFirst).not.toHaveBeenCalled();
  });

  it('/api/v1/trading-accounts/:accountId/quests (GET) requires authentication', async () => {
    const spy = jest.spyOn(app.get(BeginnerQuestsService), 'getQuestProgress');
    try {
      await request(app.getHttpServer())
        .get('/api/v1/trading-accounts/trading-account-3/quests')
        .expect(401)
        .expect((response) => expectUnauthorizedBody(response.body));
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('/api/v1/trading-accounts/:accountId/quests (GET) dispatches the owner read for that account', async () => {
    resetPrismaMocks();
    mockActiveUser();
    const result = {
      success: true as const,
      data: {
        tradingAccountId: 'trading-account-3',
        practice: {
          spotAssetId: null,
          limitAssetId: null,
          longPositionId: null,
          shortPositionId: null,
        },
        learningAccess: {
          exchange: true,
          transfer: false,
          cryptoMarketBuy: false,
          spotProtection: false,
          cryptoLimitBuy: false,
          allTrading: false,
        },
        learningPermissions: {
          exchange: true,
          transfer: false,
          fxTransfer: false,
          cryptoMarketBuy: false,
          spotProtection: false,
          cryptoLimitBuy: false,
          krStockMarketBuy: false,
          usStockMarketBuy: false,
          futuresLongOpen: false,
          futuresShortOpen: false,
          allTrading: false,
        },
        operations: {
          limitOrdersEnabled: false,
          conditionalOrdersEnabled: false,
          futuresTradingMode: 'DISABLED' as const,
        },
        quests: [
          {
            questId: 'common-01-exchange',
            status: 'not_started' as const,
            completedStepCount: 0,
            totalStepCount: 1,
            steps: [],
          },
          {
            questId: 'common-02-transfer',
            status: 'not_started' as const,
            completedStepCount: 0,
            totalStepCount: 1,
            steps: [],
          },
        ],
      },
    };
    const spy = jest
      .spyOn(app.get(BeginnerQuestsService), 'getQuestProgress')
      .mockResolvedValueOnce(result);
    try {
      const token = await createValidAccessToken();
      await request(app.getHttpServer())
        .get('/api/v1/trading-accounts/trading-account-3/quests')
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
        .expect((response) => expect(response.body).toEqual(result));
      expect(spy).toHaveBeenCalledWith(user.id, 'trading-account-3');
    } finally {
      spy.mockRestore();
    }
  });

  it('/api/v1/trading-accounts/:accountId/quests (GET) refuses non-beginner and foreign accounts without financial reads', async () => {
    resetPrismaMocks();
    mockActiveUser();
    prisma.tradingAccount.findFirst.mockResolvedValueOnce({
      id: 'trading-account-2',
      userId: user.id,
      mode: 'general',
      status: 'active',
      initialCapitalKrw: new Prisma.Decimal('10000000.00000000'),
      openedAt: now,
      closedAt: null,
      createdAt: now,
      updatedAt: now,
      seasonParticipant: null,
    });
    const token = await createValidAccessToken();

    await request(app.getHttpServer())
      .get('/api/v1/trading-accounts/trading-account-2/quests')
      .set('Authorization', `Bearer ${token}`)
      .expect(409)
      .expect((response) =>
        expect(response.body).toMatchObject({
          success: false,
          error: { code: 'BEGINNER_QUEST_ACCOUNT_ONLY' },
        }),
      );
    prisma.tradingAccount.findFirst.mockResolvedValueOnce(null);
    await request(app.getHttpServer())
      .get('/api/v1/trading-accounts/other-users-account/quests')
      .set('Authorization', `Bearer ${token}`)
      .expect(404)
      .expect((response) =>
        expect(response.body).toMatchObject({
          success: false,
          error: { code: 'TRADING_ACCOUNT_NOT_FOUND' },
        }),
      );
    expect(prisma.tradingAccount.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'other-users-account',
          userId: user.id,
          ...publicTradingAccountWhere(expect.any(Date) as Date),
        },
      }),
    );
    expect(prisma.exchangeTransaction.findMany).not.toHaveBeenCalled();
  });

  it('/api/v1/trading-accounts/:accountId (GET) answers the same 404 for missing and foreign accounts', async () => {
    resetPrismaMocks();
    mockActiveUser();
    // The ownership-scoped lookup returns null both when the id does not
    // exist and when it belongs to another user.
    prisma.tradingAccount.findFirst.mockResolvedValue(null);
    const token = await createValidAccessToken();

    for (const accountId of ['missing-account', 'other-users-account']) {
      await request(app.getHttpServer())
        .get(`/api/v1/trading-accounts/${accountId}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(404)
        .expect((response) => {
          expect(response.body).toMatchObject({
            success: false,
            error: {
              code: 'TRADING_ACCOUNT_NOT_FOUND',
              message: 'Trading account not found',
            },
          });
        });
    }

    expect(prisma.tradingAccount.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'other-users-account',
          userId: user.id,
          ...publicTradingAccountWhere(expect.any(Date) as Date),
        },
      }),
    );
  });

  it('/api/v1/trading-accounts/general (POST) rejects unauthenticated requests before any write', () => {
    // A general account, its wallets, and its 10,000,000 KRW grant may only
    // ever be created for an AUTHENTICATED owner.
    return request(app.getHttpServer())
      .post('/api/v1/trading-accounts/general')
      .expect(401)
      .expect((response) => {
        expectUnauthorizedBody(response.body);
        expect(prisma.tradingAccount.create).not.toHaveBeenCalled();
        expect(prisma.cashWallet.create).not.toHaveBeenCalled();
        expect(prisma.walletTransaction.create).not.toHaveBeenCalled();
      });
  });

  it('/api/v1/trading-accounts/general (POST) replays an existing account without re-granting', async () => {
    resetPrismaMocks();
    mockActiveUser();
    const openedAt = new Date('2026-08-01T00:00:00.000Z');
    const existingAccount = {
      id: 'general-account-1',
      userId: user.id,
      mode: 'general',
      status: 'active',
      initialCapitalKrw: new Prisma.Decimal('10000000.00000000'),
      openedAt,
      closedAt: null,
      createdAt: openedAt,
      updatedAt: openedAt,
      seasonParticipant: null,
    };
    prisma.tradingAccount.findFirst.mockResolvedValue(existingAccount);
    const walletRows = [
      {
        walletScope: 'securities' as const,
        id: 'general-krw',
        currencyCode: 'KRW',
        seasonParticipantId: null,
        tradingAccountId: 'general-account-1',
        balanceAmount: new Prisma.Decimal('10000000.00000000'),
        reservedAmount: new Prisma.Decimal('0'),
        updatedAt: openedAt,
      },
      {
        walletScope: 'securities' as const,
        id: 'general-usd',
        currencyCode: 'USD',
        seasonParticipantId: null,
        tradingAccountId: 'general-account-1',
        balanceAmount: new Prisma.Decimal('0'),
        reservedAmount: new Prisma.Decimal('0'),
        updatedAt: openedAt,
      },
      ...cryptoWalletFixtures('general-account-1', openedAt),
    ];
    prisma.cashWallet.findMany.mockImplementation(
      async (args: { where?: { walletScope?: string } }) =>
        args.where?.walletScope
          ? walletRows.filter((w) => w.walletScope === args.where?.walletScope)
          : walletRows,
    );
    prisma.walletTransaction.findMany.mockResolvedValue([
      {
        id: 'general-grant',
        walletId: 'general-krw',
        seasonParticipantId: null,
        currencyCode: 'KRW',
        txType: 'initial_grant',
        referenceId: 'general-account-1',
        amount: new Prisma.Decimal('10000000.00000000'),
      },
    ]);
    const token = await createValidAccessToken();

    await request(app.getHttpServer())
      .post('/api/v1/trading-accounts/general')
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
      .expect((response) => {
        expect(response.body).toMatchObject({
          success: true,
          data: {
            created: false,
            account: {
              id: 'general-account-1',
              mode: 'general',
              status: 'active',
              initialCapitalKrw: '10000000.00000000',
              season: null,
            },
          },
        });
        expect(response.body.data.wallets).toEqual([
          expect.objectContaining({
            currencyCode: 'KRW',
            balanceAmount: '10000000.00000000',
            availableAmount: '10000000.00000000',
          }),
          expect.objectContaining({
            currencyCode: 'USD',
            balanceAmount: '0.00000000',
          }),
        ]);
      });

    // No second account, wallet, or grant is written on a replay.
    expect(prisma.tradingAccount.create).not.toHaveBeenCalled();
    expect(prisma.cashWallet.create).not.toHaveBeenCalled();
    expect(prisma.walletTransaction.create).not.toHaveBeenCalled();
  });

  it('/api/v1/trading-accounts/:accountId/ad-rewards/* rejects unauthenticated requests', async () => {
    resetPrismaMocks();
    for (const call of [
      () =>
        request(app.getHttpServer()).get(
          '/api/v1/trading-accounts/general-account-1/ad-rewards/eligibility',
        ),
      () =>
        request(app.getHttpServer()).get(
          '/api/v1/trading-accounts/general-account-1/ad-rewards/claims',
        ),
      () =>
        request(app.getHttpServer())
          .post('/api/v1/trading-accounts/general-account-1/ad-rewards/claim')
          .send({ provider: 'x', proof: 'y' }),
    ]) {
      await call()
        .expect(401)
        .expect((response) => {
          expectUnauthorizedBody(response.body);
        });
    }
    expect(prisma.adRewardClaim.create).not.toHaveBeenCalled();
    expect(prisma.cashWallet.updateMany).not.toHaveBeenCalled();
  });

  it('/api/v1/trading-accounts/:accountId/ad-rewards/claim is refused while ad rewards are disabled', async () => {
    resetPrismaMocks();
    mockActiveUser();
    const openedAt = new Date('2026-08-01T00:00:00.000Z');
    prisma.tradingAccount.findFirst.mockResolvedValue({
      id: 'general-account-1',
      userId: user.id,
      mode: 'general',
      status: 'active',
      initialCapitalKrw: new Prisma.Decimal('10000000.00000000'),
      openedAt,
      closedAt: null,
      createdAt: openedAt,
      updatedAt: openedAt,
      seasonParticipant: null,
    });
    const token = await createValidAccessToken();

    // AD_REWARD_ENABLED is unset in the test environment: disabled is the
    // default, and nothing may be paid out.
    await request(app.getHttpServer())
      .post('/api/v1/trading-accounts/general-account-1/ad-rewards/claim')
      .set('Authorization', `Bearer ${token}`)
      // idempotencyKey is REQUIRED as of 작업 6 보완 1; the disabled check
      // still happens before any verifier work.
      .send({
        provider: 'anything',
        proof: 'anything',
        idempotencyKey: 'e2e-ad-claim-key-1',
      })
      .expect(503)
      .expect((response) => {
        expect(response.body).toMatchObject({
          success: false,
          error: { code: 'AD_REWARD_DISABLED' },
        });
      });

    expect(prisma.adRewardClaim.create).not.toHaveBeenCalled();
    expect(prisma.cashWallet.updateMany).not.toHaveBeenCalled();
    expect(prisma.walletTransaction.create).not.toHaveBeenCalled();
  });

  it('claim and account-reset only READ an AdMob session the server owns: CLOSED is final, PENDING while it completes (2026-11-08)', async () => {
    resetPrismaMocks();
    mockActiveUser();
    const openedAt = new Date('2026-08-01T00:00:00.000Z');
    prisma.tradingAccount.findFirst.mockResolvedValue({
      id: 'general-account-1',
      userId: user.id,
      mode: 'general',
      status: 'active',
      initialCapitalKrw: new Prisma.Decimal('10000000.00000000'),
      openedAt,
      closedAt: null,
      createdAt: openedAt,
      updatedAt: openedAt,
      seasonParticipant: null,
    });
    prisma.adRewardClaim.findUnique.mockResolvedValue(null);
    const sessionId = '11111111-1111-4111-8111-111111111111';
    const recorded = {
      id: sessionId,
      userId: user.id,
      tradingAccountId: 'general-account-1',
      provider: 'admob',
      purpose: 'account_reset',
      platform: 'android',
      idempotencyKey: 'account_reset_e2e-1',
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 1_800_000),
      ssvTransactionId: 'tx-e2e-1',
      ssvVerifiedAt: new Date(),
      ssvRewardedAt: null,
      ssvAdUnit: '3165650506',
      ssvKeyId: '3335741209',
      ssvRewardItem: null,
      ssvRewardAmount: null,
      redemptionStatus: 'refused',
      redemptionAttemptCount: 0,
      redemptionNextAttemptAt: null,
      redemptionErrorCode: 'GENERAL_ACCOUNT_RESET_UNAVAILABLE',
    };
    prisma.adRewardSession.findUnique.mockResolvedValue(recorded);
    const token = await createValidAccessToken();

    // The app's 결과 확인 on a reset the server refused: final, never re-run.
    await request(app.getHttpServer())
      .post('/api/v1/trading-accounts/general-account-1/account-reset')
      .set('Authorization', `Bearer ${token}`)
      .send({
        provider: 'admob',
        proof: sessionId,
        idempotencyKey: recorded.idempotencyKey,
      })
      .expect(409)
      .expect((response) => {
        expect(response.body).toEqual({
          success: false,
          error: {
            code: 'AD_REWARD_REDEMPTION_CLOSED',
            message:
              'This ad reward request was not applied and will not run again.',
            details: {
              status: 'refused',
              reasonCode: 'GENERAL_ACCOUNT_RESET_UNAVAILABLE',
            },
          },
        });
      });

    // A top-up the server is still completing: pending, nothing run.
    prisma.adRewardSession.findUnique.mockResolvedValue({
      ...recorded,
      purpose: 'funding',
      idempotencyKey: 'ad_reward_claim_e2e-1',
      redemptionStatus: 'pending',
      redemptionNextAttemptAt: new Date(),
      redemptionErrorCode: 'REDEEM_FAILED',
    });
    await request(app.getHttpServer())
      .post('/api/v1/trading-accounts/general-account-1/ad-rewards/claim')
      .set('Authorization', `Bearer ${token}`)
      .send({
        provider: 'admob',
        proof: sessionId,
        idempotencyKey: 'ad_reward_claim_e2e-1',
      })
      .expect(409)
      .expect((response) => {
        expect(response.body).toMatchObject({
          success: false,
          error: { code: 'AD_REWARD_REDEMPTION_PENDING' },
        });
      });

    expect(prisma.adRewardSession.updateMany).not.toHaveBeenCalled();
    expect(prisma.adRewardClaim.create).not.toHaveBeenCalled();
    expect(prisma.cashWallet.updateMany).not.toHaveBeenCalled();
    expect(prisma.walletTransaction.create).not.toHaveBeenCalled();
  });

  describe('general-mode seasons (docs/general-season-contract.md)', () => {
    const generalAccount = {
      id: 'general-account-1',
      userId: user.id,
      mode: 'general',
      status: 'active',
      initialCapitalKrw: new Prisma.Decimal('10000000.00000000'),
      openedAt: new Date('2026-08-01T00:00:00.000Z'),
      closedAt: null,
      createdAt: new Date('2026-08-01T00:00:00.000Z'),
      updatedAt: new Date('2026-08-01T00:00:00.000Z'),
      seasonParticipant: null,
    };
    const hours = (count: number) => new Date(Date.now() + count * 3_600_000);
    const nextSeason = () => ({
      id: 'gs-1',
      name: '2027 시즌 1',
      status: 'scheduled',
      startAt: hours(24),
      endAt: hours(48),
      settledAt: null,
      rankingCapturedAt: null,
      rankedCount: 0,
    });
    const reset =
      '/api/v1/trading-accounts/general-account-1/season-reset' as const;
    const entry =
      '/api/v1/trading-accounts/general-account-1/season-entry' as const;
    const refusal =
      (code: string, reason?: string) => (response: request.Response) =>
        expect(response.body).toMatchObject({
          success: false,
          error: { code, ...(reason ? { details: { reason } } : {}) },
        });

    beforeEach(() => {
      resetPrismaMocks();
      prisma.generalSeason.findMany.mockResolvedValue([]);
      prisma.generalSeason.findFirst.mockResolvedValue(null);
      prisma.generalSeason.findUnique.mockResolvedValue(null);
    });

    it('every route needs a signed-in member', async () => {
      const server = app.getHttpServer();
      for (const path of [
        '/api/v1/general-seasons/current',
        '/api/v1/general-seasons/ranking',
        '/api/v1/general-seasons/results',
        '/api/v1/general-seasons/users/user-2/summary',
      ])
        await request(server)
          .get(path)
          .expect(401)
          .expect((response) => expectUnauthorizedBody(response.body));
      await request(server)
        .put('/api/v1/general-seasons/gs-1/choice')
        .send({ choice: 'reset' })
        .expect(401);
      await request(server)
        .post(reset)
        .send({ seasonId: 'gs-1', idempotencyKey: 'key-1' })
        .expect(401);
      await request(server)
        .post(entry)
        .send({ seasonId: 'gs-1', choice: 'carry_over' })
        .expect(401);
      expect(prisma.generalSeason.findMany).not.toHaveBeenCalled();
      expect(prisma.generalSeasonEntry.create).not.toHaveBeenCalled();
      expect(prisma.generalAccountReset.create).not.toHaveBeenCalled();
    });

    it('without an approved season everything is inactive and the ad rewards stay open', async () => {
      mockActiveUser();
      const token = await createValidAccessToken();
      await request(app.getHttpServer())
        .get('/api/v1/general-seasons/current')
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
        .expect((response) => {
          expect(response.body).toEqual({
            success: true,
            data: {
              state: 'inactive',
              season: null,
              next: null,
              me: null,
              entry: null,
              reset: null,
              previous: null,
              latestSettled: null,
              adFundingClosed: false,
            },
          });
        });
      // Season mode's current season is never a general season.
      prisma.season.findFirst.mockResolvedValue(season);
      await request(app.getHttpServer())
        .get('/api/v1/general-seasons/ranking')
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
        .expect((response) => {
          expect(response.body).toMatchObject({
            data: {
              state: 'unavailable',
              reason: 'CURRENT_SEASON_NOT_FOUND',
              season: null,
              rankings: [],
            },
          });
        });
      expect(prisma.generalSeasonEntry.findMany).not.toHaveBeenCalled();
    });

    it('PUT choice of an old app is refused: nothing can be reserved before a season', async () => {
      mockActiveUser();
      const token = await createValidAccessToken();
      prisma.tradingAccount.findFirst.mockResolvedValue(generalAccount);
      prisma.generalSeason.findUnique.mockResolvedValue(nextSeason());
      for (const choice of ['reset', 'carry_over'])
        await request(app.getHttpServer())
          .put('/api/v1/general-seasons/gs-1/choice')
          .set('Authorization', `Bearer ${token}`)
          .send({ choice })
          .expect(409)
          .expect(refusal('GENERAL_SEASON_CHOICE_CLOSED'));
      expect(prisma.generalSeasonChoice.upsert).not.toHaveBeenCalled();
      expect(prisma.generalAccountReset.create).not.toHaveBeenCalled();
    });

    it('POST season-entry is refused without a running season, an owned general account or a choice, and writes nothing', async () => {
      mockActiveUser();
      const token = await createValidAccessToken();
      const post = (body: object) =>
        request(app.getHttpServer())
          .post(entry)
          .set('Authorization', `Bearer ${token}`)
          .send(body);
      const command = { seasonId: 'gs-1', choice: 'carry_over' };
      for (const body of [
        {},
        { seasonId: 'gs-1' },
        { choice: 'reset' },
        { seasonId: 'gs-1', choice: 'bonus' },
      ])
        await post(body)
          .expect(400)
          .expect(refusal('GENERAL_SEASON_INVALID_REQUEST'));
      prisma.tradingAccount.findFirst.mockResolvedValue(null);
      await post(command).expect(404);
      prisma.tradingAccount.findFirst.mockResolvedValue({
        ...generalAccount,
        mode: 'beginner',
      });
      await post(command)
        .expect(409)
        .expect(
          refusal('GENERAL_SEASON_ENTRY_UNAVAILABLE', 'GENERAL_ACCOUNT_ONLY'),
        );
      prisma.tradingAccount.findFirst.mockResolvedValue(generalAccount);
      prisma.$queryRaw.mockResolvedValue([{ status: 'active' }]);
      prisma.generalSeasonEntry.findUnique.mockResolvedValue(null);
      prisma.generalSeason.findUnique.mockResolvedValue(nextSeason());
      await post(command)
        .expect(409)
        .expect(
          refusal('GENERAL_SEASON_ENTRY_UNAVAILABLE', 'SEASON_NOT_ACTIVE'),
        );
      expect(prisma.generalSeasonEntry.create).not.toHaveBeenCalled();
      expect(prisma.generalAccountReset.create).not.toHaveBeenCalled();
      expect(prisma.cashWallet.updateMany).not.toHaveBeenCalled();
    });

    it('a new trade of a general account that has not chosen is refused with the season to enter', async () => {
      mockActiveUser();
      const token = await createValidAccessToken();
      prisma.tradingAccount.findFirst.mockResolvedValue(generalAccount);
      jest
        .spyOn(
          app.get(GeneralAccountPerformanceService),
          'assertGeneralAccountReady',
        )
        .mockResolvedValueOnce({} as never);
      prisma.$queryRaw.mockResolvedValue([{ seasonId: 'gs-1' }]);
      await request(app.getHttpServer())
        .post('/api/v1/trading-accounts/general-account-1/fx/quote')
        .set('Authorization', `Bearer ${token}`)
        .send({
          fromCurrency: 'KRW',
          toCurrency: 'USD',
          sourceAmount: '14000',
        })
        .expect(409)
        .expect((response) =>
          expect(response.body).toMatchObject({
            success: false,
            error: {
              code: 'GENERAL_SEASON_ENTRY_REQUIRED',
              details: { seasonId: 'gs-1' },
            },
          }),
        );
    });

    it('POST season-reset is refused without a season, an owned general account or its two fields, and writes nothing', async () => {
      mockActiveUser();
      const token = await createValidAccessToken();
      const post = (body: object) =>
        request(app.getHttpServer())
          .post(reset)
          .set('Authorization', `Bearer ${token}`)
          .send(body);
      const command = { seasonId: 'gs-1', idempotencyKey: 'key-1' };
      for (const body of [{}, { seasonId: 'gs-1' }, { idempotencyKey: 'k' }])
        await post(body)
          .expect(400)
          .expect((response) =>
            expect(response.body).toMatchObject({
              error: { code: 'GENERAL_SEASON_INVALID_REQUEST' },
            }),
          );
      // Someone else's account is not found, as on every finance route.
      prisma.tradingAccount.findFirst.mockResolvedValue(null);
      await post(command).expect(404);
      prisma.tradingAccount.findFirst.mockResolvedValue({
        ...generalAccount,
        mode: 'beginner',
      });
      await post(command)
        .expect(409)
        .expect((response) =>
          expect(response.body).toMatchObject({
            error: {
              code: 'GENERAL_SEASON_RESET_UNAVAILABLE',
              details: { reason: 'GENERAL_ACCOUNT_ONLY' },
            },
          }),
        );
      prisma.tradingAccount.findFirst.mockResolvedValue(generalAccount);
      prisma.$queryRaw.mockResolvedValue([{ status: 'active' }]);
      prisma.generalAccountReset.findUnique.mockResolvedValue(null);
      prisma.generalSeason.findUnique.mockResolvedValue(nextSeason());
      await post(command)
        .expect(409)
        .expect((response) =>
          expect(response.body).toMatchObject({
            error: {
              code: 'GENERAL_SEASON_RESET_UNAVAILABLE',
              details: { reason: 'SEASON_NOT_ACTIVE' },
            },
          }),
        );
      expect(prisma.generalAccountReset.create).not.toHaveBeenCalled();
      expect(prisma.cashWallet.updateMany).not.toHaveBeenCalled();
      expect(prisma.walletTransaction.create).not.toHaveBeenCalled();
    });
  });

  it('/api/v1/trading-accounts/:accountId/wallets (GET) rejects unauthenticated requests', () => {
    return request(app.getHttpServer())
      .get('/api/v1/trading-accounts/trading-account-1/wallets')
      .expect(401)
      .expect((response) => {
        expectUnauthorizedBody(response.body);
        expect(prisma.cashWallet.findMany).not.toHaveBeenCalled();
      });
  });

  for (const endpoint of [
    'execute',
    'instruments',
    'positions',
    'executions',
    'liquidations',
  ] as const) {
    it(`Futures ${endpoint} requires authentication before dispatch`, async () => {
      const spy = jest.spyOn(app.get(FuturesService), endpoint);
      try {
        const route = `/api/v1/trading-accounts/trading-account-1/futures/${endpoint}`;
        const req =
          endpoint === 'execute'
            ? request(app.getHttpServer()).post(route).send({})
            : request(app.getHttpServer()).get(route);
        await req
          .expect(401)
          .expect((response) => expectUnauthorizedBody(response.body));
        expect(spy).not.toHaveBeenCalled();
      } finally {
        spy.mockRestore();
      }
    });
    it(`Futures ${endpoint} dispatches authenticated account scope`, async () => {
      resetPrismaMocks();
      mockActiveUser();
      const result = {
        success: true,
        data: { tradingAccountId: 'trading-account-1' },
      };
      const service = app.get(FuturesService);
      const spy = jest
        .spyOn(service, endpoint)
        .mockResolvedValueOnce(result as never);
      const body = {
        instrumentId: 'i',
        operation: 'open',
        direction: 'short',
        leverage: 37,
        quantity: '1',
        idempotencyKey: 'f1-key',
      };
      try {
        const token = await createValidAccessToken();
        const route = `/api/v1/trading-accounts/trading-account-1/futures/${endpoint}`;
        const req =
          endpoint === 'execute'
            ? request(app.getHttpServer()).post(route).send(body)
            : request(app.getHttpServer()).get(
                endpoint === 'executions' || endpoint === 'liquidations'
                  ? `${route}?limit=2&offset=1`
                  : route,
              );
        await req
          .set('Authorization', `Bearer ${token}`)
          .expect(200)
          .expect((response) => expect(response.body).toEqual(result));
        expect(spy).toHaveBeenCalledWith(
          user.id,
          'trading-account-1',
          ...(endpoint === 'execute'
            ? [body]
            : endpoint === 'executions' || endpoint === 'liquidations'
              ? [{ limit: '2', offset: '1' }]
              : []),
        );
      } finally {
        spy.mockRestore();
      }
    });
  }
  for (const method of ['list', 'create', 'cancelGroup'] as const) {
    it(`Conditional ${method} authenticates and dispatches exact account scope`, async () => {
      const svc = app.get(ConditionalService);
      const result = {
        success: true,
        data: { tradingAccountId: 'trading-account-1' },
      };
      const spy = jest.spyOn(svc, method).mockResolvedValue(result as never);
      const path =
        '/api/v1/trading-accounts/trading-account-1/protections' +
        (method === 'cancelGroup' ? '/group-1/cancel' : '');
      const body = { idempotencyKey: 'conditional-http-key' };
      const req = () =>
        method === 'list'
          ? request(app.getHttpServer()).get(
              path + '?domain=spot&history=true&limit=2',
            )
          : request(app.getHttpServer()).post(path).send(body);
      try {
        await req().expect(401);
        expect(spy).not.toHaveBeenCalled();
        resetPrismaMocks();
        mockActiveUser();
        const token = await createValidAccessToken();
        await req()
          .set('Authorization', `Bearer ${token}`)
          .expect(200)
          .expect((r) => expect(r.body).toEqual(result));
        expect(spy).toHaveBeenCalledWith(
          user.id,
          'trading-account-1',
          ...(method === 'cancelGroup'
            ? ['group-1', body]
            : [
                method === 'list'
                  ? { domain: 'spot', history: 'true', limit: '2' }
                  : body,
              ]),
        );
      } finally {
        spy.mockRestore();
      }
    });
  }
  it.each([0, 101, 1.5, '37', null])(
    'Futures HTTP rejects invalid leverage %j before financial reads',
    async (leverage) => {
      resetPrismaMocks();
      mockActiveUser();
      const token = await createValidAccessToken();
      await request(app.getHttpServer())
        .post('/api/v1/trading-accounts/trading-account-1/futures/execute')
        .set('Authorization', `Bearer ${token}`)
        .send({
          instrumentId: 'i',
          operation: 'open',
          direction: 'long',
          quantity: '1',
          leverage,
          idempotencyKey: 'key',
        })
        .expect(400)
        .expect((response) =>
          expect(response.body.error.code).toBe('INVALID_FUTURES_LEVERAGE'),
        );
      expect(prisma.tradingAccount.findFirst).not.toHaveBeenCalled();
    },
  );
  it('Futures errors keep safe domain copy and follow current DB role with the same token', async () => {
    const token = await createValidAccessToken('p0-futures-user');
    const raw =
      'postgres://fake:fake-password@db.invalid/db https://provider.invalid/body Bearer fake-token 987654.12345678 {"secret":"fake-nested-secret"}';
    for (const role of ['admin', 'operator', 'user']) {
      resetPrismaMocks();
      mockActiveUser('p0-futures-user', role);
      const response = await request(app.getHttpServer())
        .post('/api/v1/trading-accounts/trading-account-1/futures/execute')
        .set('Authorization', `Bearer ${token}`)
        .set('x-request-id', `p0-futures-${role}`)
        .send({ leverage: 1.5 })
        .expect(400);
      expect(response.body.error).toMatchObject({
        code: 'INVALID_FUTURES_LEVERAGE',
        message: 'Leverage must be an integer from 1 through 100.',
      });
      expect(Boolean(response.body.error.diagnostic)).toBe(role === 'admin');
      if (role === 'admin')
        expect(response.body.error.diagnostic).toMatchObject({
          domain: 'futures',
          operation: 'market_execute',
          failureStage: 'futures_ownership',
          requestId: 'p0-futures-admin',
          exception: {
            message: 'Leverage must be an integer from 1 through 100.',
          },
        });
      const spy = jest
        .spyOn(app.get(FuturesService), 'instruments')
        .mockRejectedValueOnce(
          Object.assign(new Error(raw, { cause: new Error(raw) }), {
            code: 'P1001',
          }),
        );
      try {
        const unexpected = await request(app.getHttpServer())
          .get('/api/v1/trading-accounts/trading-account-1/futures/instruments')
          .set('Authorization', `Bearer ${token}`)
          .expect(500);
        expect(unexpected.body.error.code).toBe('INTERNAL_SERVER_ERROR');
        expect(JSON.stringify(unexpected.body)).not.toMatch(
          /db.invalid|provider.invalid|fake-token|987654|fake-nested-secret/,
        );
        expect(Boolean(unexpected.body.error.diagnostic)).toBe(
          role === 'admin',
        );
        if (role === 'admin')
          expect(
            unexpected.body.error.diagnostic.evidence.safeCause,
          ).toMatchObject({ category: 'db_connection_failed', code: 'P1001' });
      } finally {
        spy.mockRestore();
      }
    }
  });

  it('Futures history rejects compound scalar query before dispatch', async () => {
    resetPrismaMocks();
    mockActiveUser();
    const token = await createValidAccessToken();
    const spy = jest.spyOn(app.get(FuturesService), 'executions');
    try {
      await request(app.getHttpServer())
        .get(
          '/api/v1/trading-accounts/trading-account-1/futures/executions?limit=1&limit=2',
        )
        .set('Authorization', `Bearer ${token}`)
        .expect(400);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('/api/v1/trading-accounts/:accountId/wallet-transfers (POST) requires authentication', async () => {
    const service = app.get(TradingAccountWalletTransferService);
    const spy = jest.spyOn(service, 'transfer');
    try {
      await request(app.getHttpServer())
        .post('/api/v1/trading-accounts/trading-account-1/wallet-transfers')
        .send({
          sourceWalletId: 'source',
          destinationWalletId: 'destination',
          amount: '500',
          idempotencyKey: 'transfer-key',
        })
        .expect(401)
        .expect((response) => expectUnauthorizedBody(response.body));
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('/api/v1/trading-accounts/:accountId/wallet-transfers (POST) dispatches authenticated account command with 200', async () => {
    resetPrismaMocks();
    mockActiveUser();
    const body = {
      sourceWalletId: 'source',
      destinationWalletId: 'destination',
      amount: '500',
      idempotencyKey: 'transfer-key',
    };
    const result = {
      success: true as const,
      data: {
        tradingAccountId: 'trading-account-1',
        transferId: 'transfer-1',
        currencyCode: 'USD' as const,
        amount: '500.00000000',
        executedAt: now.toISOString(),
        source: {
          walletId: 'source',
          walletScope: 'securities' as const,
          balanceAfter: '500.00000000',
          availableAfter: '500.00000000',
        },
        destination: {
          walletId: 'destination',
          walletScope: 'crypto_spot' as const,
          balanceAfter: '500.00000000',
          availableAfter: '500.00000000',
        },
      },
    };
    const spy = jest
      .spyOn(app.get(TradingAccountWalletTransferService), 'transfer')
      .mockResolvedValueOnce(result);
    try {
      const token = await createValidAccessToken();
      await request(app.getHttpServer())
        .post('/api/v1/trading-accounts/trading-account-1/wallet-transfers')
        .set('Authorization', `Bearer ${token}`)
        .send(body)
        .expect(200)
        .expect((response) => expect(response.body).toEqual(result));
      expect(spy).toHaveBeenCalledWith(user.id, 'trading-account-1', body);
    } finally {
      spy.mockRestore();
    }
  });

  for (const endpoint of ['quote', 'execute'] as const) {
    it(`wallet-transfers/${endpoint} requires authentication before command dispatch`, async () => {
      const spy = jest.spyOn(
        app.get(TradingAccountWalletFxTransferService),
        endpoint,
      );
      try {
        await request(app.getHttpServer())
          .post(
            `/api/v1/trading-accounts/trading-account-1/wallet-transfers/${endpoint}`,
          )
          .send({ quoteId: 'q', idempotencyKey: 'key' })
          .expect(401)
          .expect((response) => expectUnauthorizedBody(response.body));
        expect(spy).not.toHaveBeenCalled();
      } finally {
        spy.mockRestore();
      }
    });
    it(`wallet-transfers/${endpoint} dispatches the authenticated account command with 200`, async () => {
      resetPrismaMocks();
      mockActiveUser();
      const body =
        endpoint === 'quote'
          ? {
              sourceWalletId: 'krw',
              destinationWalletId: 'spot',
              amount: '1400',
            }
          : { quoteId: 'q', idempotencyKey: 'key' };
      const result = {
        success: true,
        data: { tradingAccountId: 'trading-account-1', quoteId: 'q' },
      };
      const spy = jest
        .spyOn(app.get(TradingAccountWalletFxTransferService), endpoint)
        .mockResolvedValueOnce(result as never);
      try {
        const token = await createValidAccessToken();
        await request(app.getHttpServer())
          .post(
            `/api/v1/trading-accounts/trading-account-1/wallet-transfers/${endpoint}`,
          )
          .set('Authorization', `Bearer ${token}`)
          .send(body)
          .expect(200)
          .expect((response) => expect(response.body).toEqual(result));
        expect(spy).toHaveBeenCalledWith(user.id, 'trading-account-1', body);
      } finally {
        spy.mockRestore();
      }
    });
  }

  it('/api/v1/trading-accounts/:accountId/wallets (GET) returns owner wallets scoped by account', async () => {
    resetPrismaMocks();
    mockActiveUser();
    prisma.tradingAccount.findFirst.mockResolvedValueOnce({
      id: 'trading-account-1',
      userId: user.id,
      mode: 'season',
      status: 'suspended',
      initialCapitalKrw: new Prisma.Decimal('10000000.00000000'),
      openedAt: now,
      closedAt: null,
      createdAt: now,
      updatedAt: now,
      seasonParticipant: {
        id: participant.id,
        userId: user.id,
        participantStatus: 'active',
        joinedAt: now,
        season: {
          id: season.id,
          name: season.name,
          status: 'active',
          startAt: now,
          endAt: now,
        },
      },
    });
    prisma.cashWallet.findMany.mockResolvedValueOnce([
      {
        walletScope: 'securities' as const,
        id: 'securities-krw',
        currencyCode: 'KRW',
        balanceAmount: new Prisma.Decimal('10000000.00000000'),
        reservedAmount: new Prisma.Decimal('250000.00000000'),
        updatedAt: now,
      },
      { ...usdWallet, id: 'securities-usd' },
      ...cryptoWalletFixtures('trading-account-1', now),
    ]);
    const token = await createValidAccessToken();

    await request(app.getHttpServer())
      .get('/api/v1/trading-accounts/trading-account-1/wallets')
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
      .expect((response) => {
        expect(response.body).toMatchObject({
          success: true,
          data: {
            tradingAccountId: 'trading-account-1',
            wallets: expect.arrayContaining([
              expect.objectContaining({
                id: 'securities-krw',
                walletScope: 'securities',
                currencyCode: 'KRW',
                balanceAmount: '10000000.00000000',
                reservedAmount: '250000.00000000',
                availableAmount: '9750000.00000000',
              }),
              expect.objectContaining({
                id: 'securities-usd',
                walletScope: 'securities',
                currencyCode: 'USD',
              }),
              expect.objectContaining({
                walletScope: 'crypto_spot',
                currencyCode: 'USD',
                balanceAmount: '0.00000000',
              }),
              expect.objectContaining({
                walletScope: 'crypto_futures',
                currencyCode: 'USD',
                balanceAmount: '0.00000000',
              }),
            ]),
            summary: {
              totalWallets: 4,
              hasKrwWallet: true,
              hasUsdWallet: true,
            },
          },
        });
      });

    // Suspended accounts stay readable; the query is account-scoped and a
    // GET never creates wallets.
    expect(prisma.cashWallet.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tradingAccountId: 'trading-account-1',
        },
      }),
    );
    expect(prisma.cashWallet.create).not.toHaveBeenCalled();
  });

  it('/api/v1/trading-accounts/:accountId/wallets (GET) answers the same 404 for foreign accounts', async () => {
    resetPrismaMocks();
    mockActiveUser();
    prisma.tradingAccount.findFirst.mockResolvedValue(null);
    const token = await createValidAccessToken();

    await request(app.getHttpServer())
      .get('/api/v1/trading-accounts/other-users-account/wallets')
      .set('Authorization', `Bearer ${token}`)
      .expect(404)
      .expect((response) => {
        expect(response.body).toMatchObject({
          success: false,
          error: { code: 'TRADING_ACCOUNT_NOT_FOUND' },
        });
      });
    expect(prisma.cashWallet.findMany).not.toHaveBeenCalled();
  });

  it('/api/v1/trading-accounts/:accountId/fx/quote (POST) rejects unauthenticated requests', () => {
    return request(app.getHttpServer())
      .post('/api/v1/trading-accounts/trading-account-1/fx/quote')
      .send({
        fromCurrency: 'KRW',
        toCurrency: 'USD',
        sourceAmount: '1000.00000000',
      })
      .expect(401)
      .expect((response) => {
        expectUnauthorizedBody(response.body);
      });
  });

  it('/api/v1/trading-accounts/:accountId/fx/execute (POST) rejects unauthenticated requests', () => {
    return request(app.getHttpServer())
      .post('/api/v1/trading-accounts/trading-account-1/fx/execute')
      .send({})
      .expect(401)
      .expect((response) => {
        expectUnauthorizedBody(response.body);
        expect(prisma.fxExecuteRequest.create).not.toHaveBeenCalled();
      });
  });

  it('/api/v1/trading-accounts/:accountId/fx/transactions (GET) lists account-scoped exchanges', async () => {
    resetPrismaMocks();
    mockActiveUser();
    prisma.tradingAccount.findFirst.mockResolvedValueOnce({
      id: 'trading-account-1',
      userId: user.id,
      mode: 'season',
      status: 'closed',
      initialCapitalKrw: new Prisma.Decimal('10000000.00000000'),
      openedAt: now,
      closedAt: now,
      createdAt: now,
      updatedAt: now,
      seasonParticipant: {
        id: participant.id,
        userId: user.id,
        participantStatus: 'active',
        joinedAt: now,
        season: {
          id: season.id,
          name: season.name,
          status: 'active',
          startAt: now,
          endAt: now,
        },
      },
    });
    prisma.exchangeTransaction.count.mockResolvedValueOnce(0);
    prisma.exchangeTransaction.findMany.mockResolvedValueOnce([]);
    const token = await createValidAccessToken();

    await request(app.getHttpServer())
      .get('/api/v1/trading-accounts/trading-account-1/fx/transactions')
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
      .expect((response) => {
        expect(response.body).toMatchObject({
          success: true,
          data: {
            state: 'available',
            tradingAccountId: 'trading-account-1',
            exchanges: [],
          },
        });
      });

    expect(prisma.exchangeTransaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tradingAccountId: 'trading-account-1' },
      }),
    );
  });

  it('/api/v1/home (GET) rejects unauthenticated requests before service work', () => {
    return request(app.getHttpServer())
      .get('/api/v1/home')
      .expect(401)
      .expect((response) => {
        expect(response.body).toMatchObject({
          success: false,
          error: {
            code: 'UNAUTHORIZED',
          },
        });
      });
  });

  it('/api/v1/home (GET) ignores x-user-id without a bearer token', () => {
    return request(app.getHttpServer())
      .get('/api/v1/home')
      .set('x-user-id', user.id)
      .expect(401)
      .expect((response) => {
        expect(response.body).toMatchObject({
          success: false,
          error: {
            code: 'UNAUTHORIZED',
          },
        });
      });
  });

  it('/api/v1/home (GET) reaches settled final-result branch with a valid token', async () => {
    resetPrismaMocks();
    mockActiveUser();
    prisma.season.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        ...season,
        status: 'settled',
      });
    prisma.seasonParticipant.findUnique.mockResolvedValueOnce({
      ...participant,
      finalTier: null,
      rewardGrantedAt: null,
    });
    prisma.seasonRanking.findFirst.mockResolvedValueOnce({
      // 작업 8: every ranking reader selects and verifies the row's account
      // scope against its participant before returning it, so the fixture
      // carries both sides. A row without them is now a structured 500.
      id: 'ranking-final-1',
      seasonId: season.id,
      seasonParticipantId: participant.id,
      tradingAccountId: 'trading-account-1',
      seasonParticipant: {
        id: participant.id,
        seasonId: season.id,
        userId: user.id,
        tradingAccountId: 'trading-account-1',
        tradingAccount: {
          id: 'trading-account-1',
          mode: 'season',
          userId: user.id,
        },
      },
      rank: 1,
      totalAssetKrw: new Prisma.Decimal('10100000.00000000'),
      returnRate: new Prisma.Decimal('0.01000000'),
      maxDrawdown: new Prisma.Decimal('0.00000000'),
      totalFillCount: 0,
      reachedReturnAt: null,
      rankingDate: new Date('2026-05-31T00:00:00.000Z'),
      capturedAt: new Date('2026-05-31T00:00:30.000Z'),
    });
    prisma.seasonRanking.count.mockResolvedValueOnce(1);
    // 작업 8 A-4: the reader verifies the WHOLE ranking set's scope columns
    // before paging, so `findMany` must answer too. Leaving it unmocked made
    // the settled branch throw and answer 500 — a fixture gap, not a product
    // fault: the same set is what the response's rank and percentile come from.
    prisma.seasonRanking.findMany.mockResolvedValueOnce([
      {
        id: 'ranking-final-1',
        seasonId: season.id,
        seasonParticipantId: participant.id,
        tradingAccountId: 'trading-account-1',
        seasonParticipant: {
          id: participant.id,
          seasonId: season.id,
          userId: user.id,
          tradingAccountId: 'trading-account-1',
          tradingAccount: {
            id: 'trading-account-1',
            mode: 'season',
            userId: user.id,
          },
        },
      },
    ]);
    prisma.dailyPortfolioSnapshot.findMany.mockResolvedValueOnce([]);
    const token = await createValidAccessToken();

    return request(app.getHttpServer())
      .get('/api/v1/home')
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
      .expect((response) => {
        expect(response.body).toMatchObject({
          success: true,
          data: {
            mode: 'settled_joined',
            finalResult: {
              state: 'available',
              rankType: 'final',
              rank: 1,
              totalParticipants: 1,
              totalAssetKrw: '10100000.00000000',
              returnRate: '0.01000000',
            },
            equityChart: {
              state: 'unavailable',
              reason: 'FINAL_SNAPSHOT_UNAVAILABLE',
            },
          },
        });
        expect(response.body.error?.code).not.toBe('UNAUTHORIZED');
        expect(prisma.dailyPortfolioSnapshot.findFirst).not.toHaveBeenCalled();
        expect(prisma.position.findMany).not.toHaveBeenCalled();
        expectNoWriteMutationCalls();
      });
  });

  it('/api/v1/seasons/current (GET) allows anonymous optional auth', () => {
    prisma.season.findFirst.mockResolvedValueOnce(season);

    return request(app.getHttpServer())
      .get('/api/v1/seasons/current')
      .expect(200)
      .expect((response) => {
        expect(response.body).toMatchObject({
          success: true,
          data: {
            id: season.id,
            joined: false,
            joinedAt: null,
          },
        });
        expect(prisma.user.findUnique).not.toHaveBeenCalled();
      });
  });

  it('/api/v1/seasons/current (GET) ignores x-user-id and stays anonymous without a token', () => {
    prisma.season.findFirst.mockResolvedValueOnce(season);

    return request(app.getHttpServer())
      .get('/api/v1/seasons/current')
      .set('x-user-id', user.id)
      .expect(200)
      .expect((response) => {
        expect(response.body).toMatchObject({
          success: true,
          data: {
            id: season.id,
            joined: false,
            joinedAt: null,
          },
        });
        expect(prisma.user.findUnique).not.toHaveBeenCalled();
        expect(prisma.seasonParticipant.findUnique).not.toHaveBeenCalled();
      });
  });

  it('/api/v1/seasons/current (GET) rejects invalid optional auth tokens', () => {
    return request(app.getHttpServer())
      .get('/api/v1/seasons/current')
      .set('Authorization', 'Bearer invalid-token')
      .expect(401)
      .expect((response) => {
        expect(response.body).toMatchObject({
          success: false,
          error: {
            code: 'UNAUTHORIZED',
          },
        });
        expect(prisma.season.findFirst).not.toHaveBeenCalled();
      });
  });

  it('/api/v1/seasons/current (GET) rejects malformed optional auth headers', () => {
    return request(app.getHttpServer())
      .get('/api/v1/seasons/current')
      .set('Authorization', 'Token invalid-token')
      .expect(401)
      .expect((response) => {
        expect(response.body).toMatchObject({
          success: false,
          error: {
            code: 'UNAUTHORIZED',
          },
        });
        expect(prisma.season.findFirst).not.toHaveBeenCalled();
      });
  });

  it('/api/v1/seasons/current (GET) uses a valid optional auth token', async () => {
    prisma.user.findUnique.mockResolvedValueOnce(user);
    prisma.season.findFirst.mockResolvedValueOnce(season);
    prisma.seasonParticipant.findUnique.mockResolvedValueOnce({
      joinedAt: now,
    });
    const token = await jwtService.signAsync(
      {
        sub: user.id,
      },
      {
        secret: accessTokenSecret,
        expiresIn: '15m',
      },
    );

    return request(app.getHttpServer())
      .get('/api/v1/seasons/current')
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
      .expect((response) => {
        expect(response.body).toMatchObject({
          success: true,
          data: {
            id: season.id,
            joined: true,
            joinedAt: now.toISOString(),
          },
        });
        expect(prisma.seasonParticipant.findUnique).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              seasonId_userId: {
                seasonId: season.id,
                userId: user.id,
              },
            },
          }),
        );
      });
  });

  it.each([
    ['GET /api/v1/me', 'get', '/api/v1/me'],
    ['GET /api/v1/home', 'get', '/api/v1/home'],
    ['GET /api/v1/ranking', 'get', '/api/v1/ranking'],
    [
      'GET /api/v1/ranking/qualification',
      'get',
      '/api/v1/ranking/qualification',
    ],
    ['GET /api/v1/wallets', 'get', '/api/v1/wallets'],
    // GET /api/v1/assets is guest market data (public by default since
    // 2026-10-30): its tokenless cases are in 「guest market data」 below.
    ['GET /api/v1/positions', 'get', '/api/v1/positions'],
    ['GET /api/v1/records', 'get', '/api/v1/records'],
    ['GET /api/v1/records/me/seasons', 'get', '/api/v1/records/me/seasons'],
    [
      'GET /api/v1/records/me/seasons/:seasonId',
      'get',
      '/api/v1/records/me/seasons/season-1',
    ],
    [
      'GET /api/v1/records/me/seasons/:seasonId/equity',
      'get',
      '/api/v1/records/me/seasons/season-1/equity',
    ],
    [
      'GET /api/v1/records/me/seasons/:seasonId/orders',
      'get',
      '/api/v1/records/me/seasons/season-1/orders',
    ],
    [
      'GET /api/v1/records/me/seasons/:seasonId/exchanges',
      'get',
      '/api/v1/records/me/seasons/season-1/exchanges',
    ],
    [
      'GET /api/v1/records/me/seasons/:seasonId/final-result',
      'get',
      '/api/v1/records/me/seasons/season-1/final-result',
    ],
    [
      'POST /api/v1/records/me/seasons/:seasonId/final-result/view',
      'post',
      '/api/v1/records/me/seasons/season-1/final-result/view',
    ],
    [
      'GET /api/v1/users/:userId/records/:seasonId',
      'get',
      '/api/v1/users/user-2/records/season-1',
    ],
    ['GET /api/v1/rewards/me', 'get', '/api/v1/rewards/me'],
    ['GET /api/v1/badges/me', 'get', '/api/v1/badges/me'],
    ['GET /api/v1/orders', 'get', '/api/v1/orders'],
  ] as const)(
    '%s rejects missing token and x-user-id-only requests before service work',
    async (_label, method, path) => {
      await expectUnauthorizedWithoutToken(method, path);
      await expectUnauthorizedWithXUserId(method, path);
    },
  );

  it('/api/v1/positions (GET) rejects invalid and malformed bearer tokens before service work', async () => {
    await expectUnauthorizedWithAuthorization(
      'get',
      '/api/v1/positions',
      'Bearer invalid-token',
    );
    await expectUnauthorizedWithAuthorization(
      'get',
      '/api/v1/positions',
      'Token invalid-token',
    );
  });

  it('/api/v1/assets (GET) rejects invalid and malformed bearer tokens before service work', async () => {
    await expectUnauthorizedWithAuthorization(
      'get',
      '/api/v1/assets',
      'Bearer invalid-token',
    );
    await expectUnauthorizedWithAuthorization(
      'get',
      '/api/v1/assets',
      'Token invalid-token',
    );
  });

  it.each([
    [
      'GET /api/v1/me',
      '/api/v1/me',
      () => {
        mockActiveUser();
      },
      (body: Record<string, unknown>) => {
        expect(body).toMatchObject({
          success: true,
          data: {
            id: user.id,
            email: user.email,
          },
        });
        expect(prisma.user.findUnique).toHaveBeenCalledTimes(2);
      },
    ],
    [
      'GET /api/v1/home',
      '/api/v1/home',
      () => {
        mockActiveUser();
        mockActiveSeason();
        mockJoinedParticipant();
        prisma.dailyPortfolioSnapshot.findMany.mockResolvedValueOnce([]);
        prisma.position.findMany.mockResolvedValueOnce([]);
        prisma.seasonRanking.findFirst.mockResolvedValueOnce(null);
      },
      (body: Record<string, unknown>) => {
        expect(body).toMatchObject({
          success: true,
          data: {
            mode: 'active_joined',
          },
        });
        expect(prisma.dailyPortfolioSnapshot.findMany).toHaveBeenCalled();
        expect(prisma.position.findMany).toHaveBeenCalled();
      },
    ],
    [
      'GET /api/v1/ranking',
      '/api/v1/ranking',
      () => {
        mockActiveUser();
        mockActiveSeason();
        mockJoinedParticipant();
        prisma.seasonRanking.findFirst.mockResolvedValueOnce(null);
      },
      (body: Record<string, unknown>) => {
        expect(body).toMatchObject({
          success: true,
          data: {
            state: 'unavailable',
            reason: 'RANKING_UNAVAILABLE',
          },
        });
        expect(prisma.seasonParticipant.findUnique).toHaveBeenCalled();
      },
    ],
    [
      'GET /api/v1/wallets',
      '/api/v1/wallets',
      () => {
        mockActiveUser();
        mockActiveSeason();
        mockJoinedParticipant();
        prisma.cashWallet.findMany.mockResolvedValueOnce([
          krwWallet,
          usdWallet,
          ...cryptoWalletFixtures('trading-account-1', now),
        ]);
      },
      (body: Record<string, unknown>) => {
        expect(body).toMatchObject({
          success: true,
          data: {
            state: 'available',
            summary: {
              totalWallets: 2,
              hasKrwWallet: true,
              hasUsdWallet: true,
            },
          },
        });
        expect(prisma.cashWallet.findMany).toHaveBeenCalled();
      },
    ],
    [
      'GET /api/v1/assets',
      '/api/v1/assets',
      () => {
        mockActiveUser();
        prisma.asset.count.mockResolvedValueOnce(0);
        prisma.asset.findMany.mockResolvedValueOnce([]);
      },
      (body: Record<string, unknown>) => {
        expect(body).toMatchObject({
          success: true,
          data: {
            state: 'available',
            assets: [],
          },
        });
        expect(prisma.asset.count).toHaveBeenCalled();
        expect(prisma.asset.findMany).toHaveBeenCalled();
      },
    ],
    [
      'GET /api/v1/positions',
      '/api/v1/positions',
      () => {
        mockActiveUser();
        mockActiveSeason();
        mockJoinedParticipant();
        prisma.position.findMany.mockResolvedValueOnce([]);
      },
      (body: Record<string, unknown>) => {
        expect(body).toMatchObject({
          success: true,
          data: {
            state: 'available',
            positions: [],
          },
        });
        expect(prisma.position.findMany).toHaveBeenCalled();
      },
    ],
    [
      'GET /api/v1/records',
      '/api/v1/records',
      () => {
        mockActiveUser();
        mockActiveSeason();
        mockJoinedParticipant();
        prisma.exchangeTransaction.count.mockResolvedValueOnce(0);
        prisma.exchangeTransaction.findMany.mockResolvedValueOnce([]);
        prisma.walletTransaction.count.mockResolvedValueOnce(0);
        prisma.walletTransaction.findMany.mockResolvedValueOnce([]);
        prisma.order.count.mockResolvedValueOnce(0);
        prisma.order.findMany.mockResolvedValueOnce([]);
      },
      (body: Record<string, unknown>) => {
        expect(body).toMatchObject({
          success: true,
          data: {
            state: 'available',
            exchanges: {
              records: [],
            },
            walletTransactions: {
              records: [],
            },
            orders: {
              records: [],
            },
          },
        });
        expect(prisma.exchangeTransaction.count).toHaveBeenCalled();
        expect(prisma.walletTransaction.count).toHaveBeenCalled();
        expect(prisma.order.count).toHaveBeenCalled();
      },
    ],
    [
      'GET /api/v1/records/me/seasons',
      '/api/v1/records/me/seasons',
      () => {
        mockActiveUser();
        prisma.seasonParticipant.count.mockResolvedValueOnce(0);
      },
      (body: Record<string, unknown>) => {
        expect(body).toMatchObject({
          success: true,
          data: {
            state: 'empty',
            seasons: [],
          },
        });
        expect(prisma.seasonParticipant.count).toHaveBeenCalled();
      },
    ],
    [
      'GET /api/v1/records/me/seasons/:seasonId',
      '/api/v1/records/me/seasons/season-1',
      () => {
        mockActiveUser();
        prisma.season.findUnique.mockResolvedValueOnce(season);
        prisma.seasonParticipant.findUnique.mockResolvedValueOnce(null);
      },
      (body: Record<string, unknown>) => {
        expect(body).toMatchObject({
          success: true,
          data: {
            state: 'not_joined',
            participant: null,
          },
        });
        expect(prisma.season.findUnique).toHaveBeenCalled();
      },
    ],
    [
      'GET /api/v1/records/me/seasons/:seasonId/equity',
      '/api/v1/records/me/seasons/season-1/equity',
      () => {
        mockActiveUser();
        prisma.season.findUnique.mockResolvedValueOnce(season);
        prisma.seasonParticipant.findUnique.mockResolvedValueOnce(participant);
        prisma.dailyPortfolioSnapshot.count.mockResolvedValueOnce(0);
        prisma.dailyPortfolioSnapshot.findMany.mockResolvedValueOnce([]);
      },
      (body: Record<string, unknown>) => {
        expect(body).toMatchObject({
          success: true,
          data: {
            state: 'empty',
            seasonId: 'season-1',
            points: [],
          },
        });
        expect(prisma.dailyPortfolioSnapshot.findMany).toHaveBeenCalled();
      },
    ],
    [
      'GET /api/v1/records/me/seasons/:seasonId/orders',
      '/api/v1/records/me/seasons/season-1/orders',
      () => {
        mockActiveUser();
        prisma.season.findUnique.mockResolvedValueOnce(season);
        prisma.seasonParticipant.findUnique.mockResolvedValueOnce(null);
      },
      (body: Record<string, unknown>) => {
        expect(body).toMatchObject({
          success: true,
          data: {
            state: 'not_joined',
            orders: [],
          },
        });
        expect(prisma.order.findMany).not.toHaveBeenCalled();
      },
    ],
    [
      'GET /api/v1/records/me/seasons/:seasonId/exchanges',
      '/api/v1/records/me/seasons/season-1/exchanges',
      () => {
        mockActiveUser();
        prisma.season.findUnique.mockResolvedValueOnce(season);
        prisma.seasonParticipant.findUnique.mockResolvedValueOnce(null);
      },
      (body: Record<string, unknown>) => {
        expect(body).toMatchObject({
          success: true,
          data: {
            state: 'not_joined',
            exchanges: [],
          },
        });
        expect(prisma.exchangeTransaction.findMany).not.toHaveBeenCalled();
      },
    ],
    [
      'GET /api/v1/users/:userId/records/:seasonId',
      '/api/v1/users/user-2/records/season-1',
      () => {
        prisma.user.findUnique
          .mockResolvedValueOnce({
            ...user,
            status: 'active',
          })
          .mockResolvedValueOnce({
            id: 'user-2',
            nickname: 'traderLee',
            profileImageUrl: null,
          });
        prisma.season.findUnique.mockResolvedValueOnce(season);
        prisma.seasonParticipant.findUnique.mockResolvedValueOnce(null);
      },
      (body: Record<string, unknown>) => {
        expect(body).toMatchObject({
          success: true,
          data: {
            state: 'not_joined',
            user: {
              id: 'user-2',
            },
          },
        });
        expect(prisma.user.findUnique).toHaveBeenCalledTimes(2);
      },
    ],
    [
      'GET /api/v1/rewards/me',
      '/api/v1/rewards/me',
      () => {
        mockActiveUser();
        prisma.$queryRaw.mockResolvedValueOnce([{ count: 0 }]);
        prisma.$queryRaw.mockResolvedValueOnce([]);
      },
      (body: Record<string, unknown>) => {
        expect(body).toMatchObject({
          success: true,
          data: {
            state: 'empty',
            items: [],
            pagination: {
              total: 0,
              returned: 0,
              nextOffset: null,
            },
          },
        });
        expect(prisma.$queryRaw).toHaveBeenCalled();
      },
    ],
    [
      'GET /api/v1/badges/me',
      '/api/v1/badges/me',
      () => {
        mockActiveUser();
        prisma.$queryRaw.mockResolvedValueOnce([{ count: 0 }]);
        prisma.$queryRaw.mockResolvedValueOnce([]);
      },
      (body: Record<string, unknown>) => {
        expect(body).toMatchObject({
          success: true,
          data: {
            state: 'empty',
            items: [],
            pagination: {
              total: 0,
              returned: 0,
              nextOffset: null,
            },
          },
        });
        expect(prisma.$queryRaw).toHaveBeenCalled();
      },
    ],
    [
      'GET /api/v1/orders',
      '/api/v1/orders',
      () => {
        mockActiveUser();
        mockActiveSeason();
        mockJoinedParticipant();
        prisma.order.count.mockResolvedValueOnce(0);
        prisma.order.findMany.mockResolvedValueOnce([]);
      },
      (body: Record<string, unknown>) => {
        expect(body).toMatchObject({
          success: true,
          data: {
            state: 'available',
            orders: [],
          },
        });
        expect(prisma.order.findMany).toHaveBeenCalled();
      },
    ],
  ] as Array<
    [string, string, () => void, (body: Record<string, unknown>) => void]
  >)(
    '%s accepts a valid active-user token and reaches the service',
    async (_label, path, setup, assertBody) => {
      resetPrismaMocks();
      setup();
      const token = await createValidAccessToken();

      return request(app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
        .expect((response) => {
          expect(response.body.error?.code).not.toBe('UNAUTHORIZED');
          assertBody(response.body);
        });
    },
  );

  it('/api/v1/assets/:assetId (GET) accepts a valid bearer token and reaches service-level ASSET_NOT_FOUND', async () => {
    resetPrismaMocks();
    mockActiveUser();
    prisma.asset.findUnique.mockResolvedValueOnce(null);
    const token = await createValidAccessToken();

    return request(app.getHttpServer())
      .get('/api/v1/assets/asset-missing')
      .set('Authorization', `Bearer ${token}`)
      .expect(404)
      .expect((response) => {
        expect(response.body).toMatchObject({
          success: false,
          error: {
            code: 'ASSET_NOT_FOUND',
          },
        });
        expect(response.body.error?.code).not.toBe('UNAUTHORIZED');
        expect(prisma.user.findUnique).toHaveBeenCalled();
        expect(prisma.asset.findUnique).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              id: 'asset-missing',
            },
          }),
        );
        expectNoWriteMutationCalls();
      });
  });

  it.each(protectedWritePathRequests)(
    '$label rejects missing token and x-user-id-only requests before write mutation',
    async ({ method, path, body }) => {
      await expectUnauthorizedWithoutToken(method, path, body);
      await expectUnauthorizedWithXUserId(method, path, body);
    },
  );

  it.each(protectedWritePathRequests)(
    '$label rejects invalid and malformed bearer tokens before service work',
    async ({ method, path, body }) => {
      await expectUnauthorizedWithAuthorization(
        method,
        path,
        'Bearer invalid-token',
        body,
      );
      await expectUnauthorizedWithAuthorization(
        method,
        path,
        'Token invalid-token',
        body,
      );
    },
  );

  it.each([
    {
      label: 'POST /api/v1/seasons/:seasonId/join',
      path: '/api/v1/seasons/season-1/join',
      body: undefined,
      expectedStatus: 201,
      setup: () => {
        mockActiveUser();
        prisma.$queryRaw
          .mockResolvedValueOnce([
            {
              id: season.id,
              status: season.status,
              start_at: season.startAt,
              end_at: season.endAt,
            },
          ])
          .mockResolvedValueOnce([{ now: season.startAt }]);
        prisma.season.findUnique.mockResolvedValueOnce(season);
        prisma.seasonParticipant.findUnique.mockResolvedValueOnce(null);
        prisma.tradingAccount.create.mockResolvedValueOnce({
          id: 'trading-account-1',
        });
        prisma.seasonParticipant.create.mockResolvedValueOnce({
          id: participant.id,
        });
        prisma.cashWallet.create
          .mockResolvedValueOnce({ id: krwWallet.id })
          .mockResolvedValueOnce({ id: usdWallet.id });
        prisma.walletTransaction.create.mockResolvedValueOnce({
          id: 'wallet-transaction-1',
        });
        prisma.equitySnapshot.create.mockResolvedValueOnce({
          id: 'equity-snapshot-1',
        });
      },
      assertBody: (body: Record<string, unknown>) => {
        expect(body).toMatchObject({
          success: true,
          data: {
            seasonParticipantId: participant.id,
            seasonId: season.id,
            wallets: {
              KRW: '10000000.00000000',
              USD: '0.00000000',
            },
          },
        });
        expect(prisma.$transaction).toHaveBeenCalledTimes(1);
        expect(prisma.tradingAccount.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            userId: user.id,
            mode: 'season',
            status: 'active',
            openedAt: season.startAt,
          }),
          select: { id: true },
        });
        expect(prisma.seasonParticipant.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              tradingAccountId: 'trading-account-1',
            }),
          }),
        );
        expect(prisma.cashWallet.create).toHaveBeenCalledTimes(4);
        expect(prisma.walletTransaction.create).toHaveBeenCalledTimes(1);
        expect(prisma.equitySnapshot.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            tradingAccountId: 'trading-account-1',
            totalAssetKrw: '10000000.00000000',
            returnRate: '0.00000000',
            krwCash: '10000000.00000000',
            snapshotReason: 'season_join',
          }),
        });
      },
    },
    {
      label: 'POST /api/v1/fx/quote',
      path: '/api/v1/fx/quote',
      body: {
        fromCurrency: 'KRW',
        toCurrency: 'USD',
        sourceAmount: '1000',
      },
      expectedStatus: 403,
      setup: () => {
        mockActiveUser();
        mockActiveSeason();
        prisma.seasonParticipant.findUnique.mockResolvedValueOnce(null);
      },
      assertBody: (body: Record<string, unknown>) => {
        expect(body).toMatchObject({
          success: false,
          error: {
            code: 'SEASON_NOT_JOINED',
          },
        });
        expect(prisma.season.findFirst).toHaveBeenCalled();
        expect(prisma.seasonParticipant.findUnique).toHaveBeenCalled();
        expectNoWriteMutationCalls();
      },
    },
    {
      label: 'POST /api/v1/fx/execute',
      path: '/api/v1/fx/execute',
      body: {
        quoteId: 'quote-fx-e2e-1',
        idempotencyKey: 'e2e-fx-exec-1',
        fromCurrency: 'KRW',
        toCurrency: 'USD',
        sourceAmount: '1000',
      },
      expectedStatus: 403,
      setup: () => {
        mockActiveUser();
        mockActiveSeason();
        prisma.seasonParticipant.findUnique.mockResolvedValueOnce(null);
      },
      assertBody: (body: Record<string, unknown>) => {
        expect(body).toMatchObject({
          success: false,
          error: {
            code: 'SEASON_NOT_JOINED',
          },
        });
        expect(prisma.season.findFirst).toHaveBeenCalled();
        expect(prisma.seasonParticipant.findUnique).toHaveBeenCalled();
        expectNoWriteMutationCalls();
      },
    },
    {
      label: 'POST /api/v1/orders/quote',
      path: '/api/v1/orders/quote',
      body: {
        assetId: 'asset-1',
        side: 'buy',
        orderType: 'market',
        quantity: '1',
        idempotencyKey: 'e2e-order-quote-1',
      },
      expectedStatus: 403,
      setup: () => {
        mockActiveUser();
        mockActiveSeason();
        prisma.seasonParticipant.findUnique.mockResolvedValueOnce(null);
      },
      assertBody: (body: Record<string, unknown>) => {
        expect(body).toMatchObject({
          success: false,
          error: {
            code: 'SEASON_NOT_JOINED',
          },
        });
        expect(prisma.season.findFirst).toHaveBeenCalled();
        expect(prisma.seasonParticipant.findUnique).toHaveBeenCalled();
        expectNoWriteMutationCalls();
      },
    },
    {
      label: 'POST /api/v1/orders',
      path: '/api/v1/orders',
      body: {
        assetId: 'asset-1',
        side: 'buy',
        orderType: 'market',
        quantity: '1',
        quoteId: 'quote-order-e2e-1',
        idempotencyKey: 'e2e-order-create-1',
      },
      expectedStatus: 403,
      setup: () => {
        mockActiveUser();
        mockActiveSeason();
        prisma.seasonParticipant.findUnique.mockResolvedValueOnce(null);
      },
      assertBody: (body: Record<string, unknown>) => {
        expect(body).toMatchObject({
          success: false,
          error: {
            code: 'SEASON_NOT_JOINED',
          },
        });
        expect(prisma.season.findFirst).toHaveBeenCalled();
        expect(prisma.seasonParticipant.findUnique).toHaveBeenCalled();
        expectNoWriteMutationCalls();
      },
    },
    {
      // The cancel route EXISTS now (limit-order reservations). This case used
      // to assert a route-level 404 with no auth, which only held while the
      // endpoint was missing; with a valid token it reached the guard and
      // returned 401. The real contract is the masking one: an unknown orderId
      // and another user's orderId are the same 404 ORDER_NOT_FOUND, and
      // nothing is written on the way there.
      label: 'POST /api/v1/orders/:orderId/cancel',
      path: '/api/v1/orders/order-1/cancel',
      body: undefined,
      expectedStatus: 404,
      authExpected: true,
      setup: () => {
        mockActiveUser();
        mockActiveSeason();
        mockJoinedParticipant();
        // Reuse the shared helper rather than a second copy of the same
        // passthrough — `resetPrismaMocks()` above cleared the default.
        mockTransactionPassthrough();
        prisma.$queryRaw.mockResolvedValueOnce([]);
        prisma.order.findFirst.mockResolvedValueOnce(null);
      },
      assertBody: (body: Record<string, unknown>) => {
        expect(body).toMatchObject({
          success: false,
          error: {
            code: 'ORDER_NOT_FOUND',
          },
        });
        expectNoModelWriteMutationCalls();
      },
    },
    {
      label: 'POST /api/v1/orders/:orderId/execute',
      path: '/api/v1/orders/order-1/execute',
      body: undefined,
      expectedStatus: 404,
      authExpected: false,
      setup: () => undefined,
      assertBody: (body: Record<string, unknown>) => {
        expect(body).toMatchObject({
          success: false,
          error: {
            code: 'NOT_FOUND',
          },
        });
        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(prisma.order.findFirst).not.toHaveBeenCalled();
        expectNoModelWriteMutationCalls();
      },
    },
  ])(
    '$label accepts a valid bearer token and reaches a service-level response',
    async ({
      path,
      body,
      expectedStatus,
      authExpected = true,
      setup,
      assertBody,
    }) => {
      resetPrismaMocks();
      setup();
      const token = await createValidAccessToken();
      const testRequest = request(app.getHttpServer())
        .post(path)
        .set('Authorization', `Bearer ${token}`);

      if (body) {
        testRequest.send(body);
      }

      return testRequest.expect(expectedStatus).expect((response) => {
        expect(response.body.error?.code).not.toBe('UNAUTHORIZED');
        if (authExpected) {
          expect(prisma.user.findUnique).toHaveBeenCalled();
        } else {
          expect(prisma.user.findUnique).not.toHaveBeenCalled();
        }
        assertBody(response.body);
      });
    },
  );

  it('keeps unexpected asset exceptions safe and follows current DB role changes with the same token', async () => {
    const token = await createValidAccessToken('p0-user');
    const raw =
      'postgresql://fixture:fake-password@db.invalid/private-db https://provider.invalid/private Bearer fake-token wallet 184927.543281 foreign-private-id {"nested":{"secret":"fake-secret"}}';
    for (const role of ['admin', 'operator', 'user']) {
      mockActiveUser('p0-user', role);
      prisma.asset.findUnique.mockRejectedValueOnce(
        Object.assign(new Error(raw, { cause: new Error(raw) }), {
          code: 'P2034',
          name: raw,
        }),
      );
      const response = await request(app.getHttpServer())
        .get('/api/v1/assets/p0-asset')
        .set('Authorization', `Bearer ${token}`)
        .set('x-request-id', `p0-${role}`)
        .expect(500);
      expect(response.body.error.code).toBe('INTERNAL_SERVER_ERROR');
      expect(JSON.stringify(response.body)).not.toMatch(
        /db.invalid|provider.invalid|fake-token|184927|foreign-private-id|fake-secret/,
      );
      if (role === 'admin') {
        expect(response.body.error.diagnostic).toMatchObject({
          domain: 'MARKET_DATA',
          operation: 'ASSET_READ',
          requestId: 'p0-admin',
          evidence: {
            safeCause: { category: 'db_transaction_conflict', code: 'P2034' },
          },
          nextInvestigation: ['backend/src/assets/assets.service.ts'],
        });
      } else expect(response.body.error).not.toHaveProperty('diagnostic');
    }
  });

  describe('HTTP query runtime boundary', () => {
    // Independent API expectations: every query route is exercised through
    // the real AppModule, auth guards, Nest pipes, services and error filter.
    const surfaces: Array<[string, string, string]> = [
      ['/assets', 'limit', 'INVALID_LIMIT'],
      ['/assets', 'offset', 'INVALID_OFFSET'],
      ['/assets', 'assetType', 'INVALID_ASSET_TYPE'],
      ['/assets', 'currencyCode', 'INVALID_CURRENCY_CODE'],
      ['/assets', 'market', 'VALIDATION_ERROR'],
      ['/assets', 'search', 'VALIDATION_ERROR'],
      ['/assets', 'includeInactive', 'INVALID_INCLUDE_INACTIVE'],
      ['/assets', 'withPrice', 'INVALID_WITH_PRICE'],
      ['/assets', 'sortBy', 'INVALID_ASSET_SORT'],
      ['/assets', 'sortOrder', 'INVALID_ASSET_SORT'],
      ['/assets', 'sortSnapshot', 'INVALID_SORT_SNAPSHOT'],
      ['/assets', 'sortRefresh', 'INVALID_ASSET_SORT'],
      ['/assets/asset-1/candles', 'limit', 'INVALID_CANDLE_LIMIT'],
      ['/assets/asset-1/candles', 'interval', 'ASSET_CANDLES_INVALID_INTERVAL'],
      ['/assets/asset-1/candles', 'range', 'ASSET_CANDLES_INVALID_RANGE'],
      ['/assets/asset-1/candles', 'date', 'INVALID_CANDLE_DATE'],
      ['/assets/asset-1/candles', 'to', 'INVALID_CANDLE_TO'],
      [
        '/assets/asset-1/candles',
        'includePrevious',
        'INVALID_CANDLE_INCLUDE_PREVIOUS',
      ],
      ['/orders', 'limit', 'INVALID_LIMIT'],
      ['/orders', 'status', 'INVALID_ORDER_STATUS'],
      ['/orders', 'side', 'INVALID_ORDER_SIDE'],
      ['/orders', 'seasonId', 'VALIDATION_ERROR'],
      ['/trading-accounts/account-1/orders', 'assetId', 'VALIDATION_ERROR'],
      ['/wallets/transactions', 'offset', 'INVALID_OFFSET'],
      ['/wallets/transactions', 'currency', 'INVALID_CURRENCY'],
      ['/wallets/transactions', 'direction', 'INVALID_DIRECTION'],
      [
        '/trading-accounts/account-1/wallet-transactions',
        'txType',
        'INVALID_TX_TYPE',
      ],
      [
        '/trading-accounts/account-1/wallet-transactions',
        'walletScope',
        'INVALID_WALLET_SCOPE',
      ],
      [
        '/trading-accounts/account-1/wallet-transactions',
        'walletId',
        'INVALID_WALLET_ID',
      ],
      [
        '/trading-accounts/account-1/wallet-transactions',
        'fromDate',
        'INVALID_DATE_RANGE',
      ],
      [
        '/trading-accounts/account-1/wallet-transactions',
        'toDate',
        'INVALID_DATE_RANGE',
      ],
      [
        '/trading-accounts/account-1/wallet-transactions',
        'includeInitialGrant',
        'INVALID_INCLUDE_INITIAL_GRANT',
      ],
      ['/positions', 'includeClosed', 'INVALID_INCLUDE_CLOSED'],
      ['/positions', 'assetType', 'INVALID_ASSET_TYPE'],
      [
        '/trading-accounts/account-1/positions',
        'currencyCode',
        'INVALID_CURRENCY_CODE',
      ],
      ['/fx/exchanges', 'limit', 'INVALID_LIMIT'],
      [
        '/trading-accounts/account-1/fx/transactions',
        'offset',
        'INVALID_OFFSET',
      ],
      ['/fx/rates/current', 'baseCurrency', 'UNSUPPORTED_FX_PAIR'],
      ['/fx/rates/current', 'quoteCurrency', 'UNSUPPORTED_FX_PAIR'],
      ['/fx/rates/current', 'refresh', 'INVALID_REFRESH'],
      ['/portfolio/equity', 'range', 'INVALID_RANGE'],
      [
        '/trading-accounts/account-1/portfolio/equity',
        'range',
        'INVALID_RANGE',
      ],
      [
        '/trading-accounts/account-1/portfolio/equity',
        'granularity',
        'INVALID_GRANULARITY',
      ],
      ['/seasons', 'status', 'INVALID_SEASON_STATUS'],
      ['/ranking', 'rankType', 'INVALID_RANK_TYPE'],
      ['/ranking', 'rankingDate', 'INVALID_RANKING_DATE'],
      ['/ranking', 'capturedAt', 'INVALID_RANKING_CAPTURED_AT'],
      ['/ranking', 'scope', 'INVALID_RANKING_SCOPE'],
      ['/ranking', 'anchor', 'INVALID_RANKING_ANCHOR'],
      ['/records', 'type', 'INVALID_RECORD_TYPE'],
      ['/records', 'currencyCode', 'INVALID_CURRENCY_CODE'],
      ['/records/me/seasons', 'seasonStatus', 'INVALID_SEASON_STATUS'],
      ['/records/me/seasons/season-1/equity', 'limit', 'INVALID_LIMIT'],
      ['/records/me/seasons/season-1/orders', 'side', 'INVALID_ORDER_SIDE'],
      [
        '/records/me/seasons/season-1/exchanges',
        'fromCurrency',
        'INVALID_FROM_CURRENCY',
      ],
      [
        '/records/me/seasons/season-1/exchanges',
        'toCurrency',
        'INVALID_TO_CURRENCY',
      ],
      ['/rewards/me', 'limit', 'INVALID_LIMIT'],
      ['/badges/me', 'offset', 'INVALID_OFFSET'],
      [
        '/operator/reward-fulfillments',
        'status',
        'REWARD_FULFILLMENT_INVALID_STATUS',
      ],
      ['/operator/reward-fulfillments', 'rewardCode', 'VALIDATION_ERROR'],
      ['/operator/users', 'role', 'INVALID_USER_ROLE'],
      ['/operator/users', 'status', 'INVALID_USER_STATUS'],
      ['/operator/users', 'search', 'VALIDATION_ERROR'],
      ['/operator/market-session-overrides', 'market', 'INVALID_MARKET'],
      ['/operator/market-session-overrides', 'from', 'INVALID_OVERRIDE_QUERY'],
      ['/operator/market-session-overrides', 'to', 'INVALID_OVERRIDE_QUERY'],
      [
        '/operator/market-session-overrides',
        'includeInactive',
        'INVALID_OVERRIDE_QUERY',
      ],
      [
        '/trading-accounts/account-1/ad-rewards/claims',
        'limit',
        'AD_REWARD_INVALID_REQUEST',
      ],
      [
        '/trading-accounts/account-1/ad-rewards/claims',
        'offset',
        'AD_REWARD_INVALID_REQUEST',
      ],
    ];
    const malformedQueries = surfaces.flatMap(([path, field, code]) => [
      [path, `${field}=20&${field}=30`, code],
      [path, `${field}%5B%5D=20`, code],
      [path, `${field}%5Bx%5D=20`, code],
    ]);

    it.each(malformedQueries)(
      'rejects scalar shape %s?%s with %s',
      async (path, query, code) => {
        mockActiveUser(
          user.id,
          path.startsWith('/operator/') ? 'admin' : 'user',
        );
        await request(app.getHttpServer())
          .get(`/api/v1${path}?${query}`)
          .set('Authorization', `Bearer ${await createValidAccessToken()}`)
          .expect(400)
          .expect(({ body }) => {
            expect(body).toMatchObject({ success: false, error: { code } });
          });
        expect(prisma.asset.count).not.toHaveBeenCalled();
        expect(prisma.order.findMany).not.toHaveBeenCalled();
        expect(prisma.walletTransaction.findMany).not.toHaveBeenCalled();
        expectNoWriteMutationCalls();
      },
    );

    it('documents the actual Express simple-parser shape', () => {
      const instance = app.getHttpAdapter().getInstance() as {
        get(name: string): unknown;
      };
      expect(instance.get('query parser')).toBe('simple');
      const parse = instance.get('query parser fn') as (
        text: string,
      ) => unknown;
      expect(parse('limit=20&limit=30')).toEqual({ limit: ['20', '30'] });
      expect(parse('limit[]=20')).toEqual({ 'limit[]': '20' });
      expect(parse('limit[x]=20')).toEqual({ 'limit[x]': '20' });
    });

    it.each(['limit%5B%5D=20', 'limit%5Bx%5D=20'])(
      'also rejects array/object values from the extended parser: %s',
      async (query) => {
        const instance = app.getHttpAdapter().getInstance() as {
          set(name: string, value: string): void;
          get(name: string): unknown;
        };
        instance.set('query parser', 'extended');
        const parse = instance.get('query parser fn') as (
          text: string,
        ) => unknown;
        expect(parse(query)).toEqual({
          limit: query.includes('%5Bx%5D') ? { x: '20' } : ['20'],
        });
        mockActiveUser();
        await request(app.getHttpServer())
          .get(`/api/v1/assets?${query}`)
          .set('Authorization', `Bearer ${await createValidAccessToken()}`)
          .expect(400)
          .expect(({ body }) => expect(body.error.code).toBe('INVALID_LIMIT'));
        expect(prisma.asset.count).not.toHaveBeenCalled();
      },
    );

    const invalidIntegers = [
      '-1',
      '1.5',
      '1e2',
      'NaN',
      'Infinity',
      'abc',
      '',
      '9007199254740992',
      '999999999999999999999999999999999',
    ];
    it.each(
      invalidIntegers.flatMap((value) =>
        ['limit', 'offset'].map((field) => [field, value]),
      ),
    )('rejects Assets integer %s=%s', async (field, value) => {
      mockActiveUser();
      await request(app.getHttpServer())
        .get(`/api/v1/assets?${field}=${value}`)
        .set('Authorization', `Bearer ${await createValidAccessToken()}`)
        .expect(400)
        .expect(({ body }) =>
          expect(body.error.code).toBe(
            field === 'limit' ? 'INVALID_LIMIT' : 'INVALID_OFFSET',
          ),
        );
      expect(prisma.asset.count).not.toHaveBeenCalled();
    });

    it('shares sorted pages across authenticated roles while isolating diagnostics and refresh', async () => {
      const assets = ['B', 'A', 'C'].map((symbol, i) => ({
        id: `sort-${i}`,
        symbol,
        name: symbol,
        assetType: 'domestic_stock',
        market: 'KRX',
        currencyCode: 'KRW',
        priceCurrency: 'KRW',
        settlementCurrency: 'KRW',
        isActive: true,
      }));
      prisma.asset.findMany.mockResolvedValue(assets);
      prisma.assetPriceSnapshot.findMany.mockResolvedValue([]);
      prisma.assetPriceSnapshot.findFirst.mockResolvedValue(null);
      const path = '/api/v1/assets?sortBy=turnover&limit=1';
      const read = async (role: string, id: string, suffix = '') => {
        mockActiveUser(id, role);
        return request(app.getHttpServer())
          .get(path + suffix)
          .set('Authorization', `Bearer ${await createValidAccessToken(id)}`)
          .set('x-request-id', id)
          .expect(200);
      };
      const admin = await read('admin', 'admin-one');
      expect(admin.body.data.assets.map((a: { id: string }) => a.id)).toEqual([
        'sort-1',
      ]);
      expect(admin.body.data.priceErrors[0].diagnostic.requestId).toBe(
        'admin-one',
      );
      const ordinary = await read('user', 'user-two');
      expect(ordinary.body.data.sortSnapshot).toBe(
        admin.body.data.sortSnapshot,
      );
      expect(ordinary.body.data.priceErrors[0]).not.toHaveProperty(
        'diagnostic',
      );
      const operator = await read('operator', 'operator-three');
      expect(operator.body.data.sortSnapshot).toBe(
        admin.body.data.sortSnapshot,
      );
      expect(operator.body.data.priceErrors[0]).not.toHaveProperty(
        'diagnostic',
      );
      expect(
        prisma.asset.findMany.mock.calls.filter(
          ([query]) => query.select?.settlementCurrency,
        ),
      ).toHaveLength(1);
      prisma.asset.findMany.mockResolvedValue([]);
      const next = await read(
        'user',
        'user-two',
        `&offset=1&sortSnapshot=${admin.body.data.sortSnapshot}`,
      );
      expect(next.body.data.assets[0].id).toBe('sort-0');
      const again = await read(
        'admin',
        'admin-next',
        `&sortSnapshot=${admin.body.data.sortSnapshot}`,
      );
      expect(again.body.data.priceErrors[0].diagnostic.requestId).toBe(
        'admin-next',
      );
      // An anonymous read (guest market data, public by default since
      // 2026-10-30) gets market rows, never an admin's diagnostics.
      const anonymous = await request(app.getHttpServer())
        .get(path)
        .expect(200);
      expect(JSON.stringify(anonymous.body).includes('"diagnostic"')).toBe(
        false,
      );
      await request(app.getHttpServer())
        .get(path + `&market=NAS&sortSnapshot=${admin.body.data.sortSnapshot}`)
        .set('Authorization', `Bearer ${await createValidAccessToken()}`)
        .expect(400)
        .expect(({ body }) =>
          expect(body.error.code).toBe('INVALID_SORT_SNAPSHOT'),
        );
      await request(app.getHttpServer())
        .get(path + '&sortSnapshot=00000000-0000-0000-0000-000000000000')
        .set('Authorization', `Bearer ${await createValidAccessToken()}`)
        .expect(409)
        .expect(({ body }) =>
          expect(body.error.code).toBe('ASSET_SORT_SNAPSHOT_EXPIRED'),
        );
      const refresh = await read('user', 'user-two', '&sortRefresh=true');
      expect(refresh.body.data.assets).toEqual([]);
      expect(refresh.body.data.sortSnapshot).not.toBe(
        admin.body.data.sortSnapshot,
      );
      expectNoWriteMutationCalls();
    });

    it.each([
      ['limit=0', 'INVALID_LIMIT'],
      ['withPrice=yes', 'INVALID_WITH_PRICE'],
      ['sortBy=amount', 'INVALID_ASSET_SORT'],
      ['sortBy=volume', 'INVALID_ASSET_SORT'],
      ['sortBy=changeRate&sortOrder=sideways', 'INVALID_ASSET_SORT'],
      ['sortBy=turnover&withPrice=false', 'INVALID_ASSET_SORT'],
      ['sortBy=turnover&offset=20', 'INVALID_SORT_SNAPSHOT'],
      ['sortRefresh=true', 'INVALID_ASSET_SORT'],
      ['sortBy=turnover&sortRefresh=yes', 'INVALID_ASSET_SORT'],
      ['sortBy=turnover&sortRefresh=true&offset=2', 'INVALID_ASSET_SORT'],
      ['includeInactive=1', 'INVALID_INCLUDE_INACTIVE'],
      ['assetType=CRYPTO', 'INVALID_ASSET_TYPE'],
      ['currencyCode=EUR', 'INVALID_CURRENCY_CODE'],
    ])('preserves scalar value errors for Assets ?%s', async (query, code) => {
      mockActiveUser();
      await request(app.getHttpServer())
        .get(`/api/v1/assets?${query}`)
        .set('Authorization', `Bearer ${await createValidAccessToken()}`)
        .expect(400)
        .expect(({ body }) => expect(body.error.code).toBe(code));
    });

    it.each([
      ['', 50, 0],
      ['limit=20', 20, 0],
      ['offset=0', 50, 0],
      ['limit=%20020%20&offset=%202%20', 20, 2],
      ['limit=101', 100, 0],
      ['limit=9007199254740991', 100, 0],
      ['withPrice=&includeInactive=&search=%20&market=%20', 50, 0],
      ['unrecognized=x&unrecognized=y', 50, 0],
    ])(
      'preserves Assets defaults, trim and clamps: ?%s',
      async (query, limit, offset) => {
        mockActiveUser();
        prisma.asset.count.mockResolvedValue(0);
        prisma.asset.findMany.mockResolvedValue([]);
        const { body } = await request(app.getHttpServer())
          .get(`/api/v1/assets?${query}`)
          .set('Authorization', `Bearer ${await createValidAccessToken()}`)
          .expect(200);
        expect(body.data.pagination).toMatchObject({ limit, offset });
        expect(body.data.filters).toEqual({
          assetType: null,
          currencyCode: null,
          market: null,
          search: null,
          includeInactive: false,
          withPrice: true,
        });
        expect(prisma.asset.findMany).toHaveBeenCalledWith(
          expect.objectContaining({ take: limit, skip: offset }),
        );
        expect(prisma.season.findFirst).not.toHaveBeenCalled();
        expect(prisma.seasonParticipant.findUnique).not.toHaveBeenCalled();
        expectNoWriteMutationCalls();
      },
    );

    it('preserves supported Assets filter/search/withPrice combinations', async () => {
      mockActiveUser();
      prisma.asset.count.mockResolvedValue(0);
      prisma.asset.findMany.mockResolvedValue([]);
      const { body } = await request(app.getHttpServer())
        .get(
          '/api/v1/assets?assetType=%20crypto%20&currencyCode=USD&market=%20BINANCE%20&search=%20BTC%20&withPrice=false&includeInactive=true&limit=20&offset=2',
        )
        .set('Authorization', `Bearer ${await createValidAccessToken()}`)
        .expect(200);
      expect(body.data.filters).toEqual({
        assetType: 'crypto',
        currencyCode: 'USD',
        market: 'BINANCE',
        search: 'BTC',
        withPrice: false,
        includeInactive: true,
      });
      expect(prisma.asset.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            ...SPOT_ASSET_WHERE,
            assetType: 'crypto',
            currencyCode: 'USD',
            market: 'BINANCE',
            OR: [
              { symbol: { contains: 'BTC', mode: 'insensitive' } },
              { name: { contains: 'BTC', mode: 'insensitive' } },
            ],
          },
          take: 20,
          skip: 2,
        }),
      );
      expect(prisma.assetPriceSnapshot.findMany).not.toHaveBeenCalled();
      expect(prisma.fxRateSnapshot.findMany).not.toHaveBeenCalled();
    });

    it.each([new TypeError('internal bug'), new Error('database unavailable')])(
      'keeps genuine internal errors at 500: %p',
      async (error) => {
        mockActiveUser();
        prisma.asset.count.mockRejectedValue(error);
        prisma.asset.findMany.mockResolvedValue([]);
        await request(app.getHttpServer())
          .get('/api/v1/assets?limit=20')
          .set('Authorization', `Bearer ${await createValidAccessToken()}`)
          .expect(500)
          .expect(({ body }) =>
            expect(body).toEqual({
              success: false,
              error: {
                code: 'INTERNAL_SERVER_ERROR',
                message: 'Internal server error.',
              },
            }),
          );
      },
    );

    it('keeps authentication ahead of malformed-query validation while guest market data is off', async () => {
      const previous = process.env.GUEST_MARKET_DATA_ASSET_TYPES;
      process.env.GUEST_MARKET_DATA_ASSET_TYPES = 'none';
      try {
        await request(app.getHttpServer())
          .get('/api/v1/assets?limit=20&limit=30')
          .expect(401)
          .expect(({ body }) => expect(body.error.code).toBe('UNAUTHORIZED'));
      } finally {
        if (previous === undefined)
          delete process.env.GUEST_MARKET_DATA_ASSET_TYPES;
        else process.env.GUEST_MARKET_DATA_ASSET_TYPES = previous;
      }
    });
  });

  describe('guest market data: signed-out reads (2026-10-30)', () => {
    const previousGuestTypes = process.env.GUEST_MARKET_DATA_ASSET_TYPES;
    afterEach(() => {
      if (previousGuestTypes === undefined)
        delete process.env.GUEST_MARKET_DATA_ASSET_TYPES;
      else process.env.GUEST_MARKET_DATA_ASSET_TYPES = previousGuestTypes;
    });

    it.each([
      '/api/v1/assets?assetType=crypto&withPrice=false',
      '/api/v1/assets/asset-btc',
      '/api/v1/assets/asset-btc/candles?range=1d',
    ])(
      'keeps %s signed-in only while guest market data is off (none)',
      async (path) => {
        process.env.GUEST_MARKET_DATA_ASSET_TYPES = 'none';
        await expectUnauthorizedWithoutToken('get', path);
        expect(prisma.asset.count).not.toHaveBeenCalled();
        expect(prisma.asset.findMany).not.toHaveBeenCalled();
        expect(prisma.asset.findUnique).not.toHaveBeenCalled();
      },
    );

    it('keeps authentication ahead of query validation while guest market data is off', async () => {
      process.env.GUEST_MARKET_DATA_ASSET_TYPES = 'none';
      await expectUnauthorizedWithoutToken(
        'get',
        '/api/v1/assets?limit=20&limit=30',
      );
      // Configured, the read is public for that scope and validated like any other.
      process.env.GUEST_MARKET_DATA_ASSET_TYPES = 'crypto';
      resetPrismaMocks();
      await request(app.getHttpServer())
        .get('/api/v1/assets?limit=20&limit=30')
        .expect(400);
      expect(prisma.asset.findMany).not.toHaveBeenCalled();
    });

    it('serves every market without a token by default (unset), and never reads an identity', async () => {
      delete process.env.GUEST_MARKET_DATA_ASSET_TYPES;
      resetPrismaMocks();
      prisma.asset.count.mockResolvedValue(0);
      prisma.asset.findMany.mockResolvedValue([]);
      const all = await request(app.getHttpServer())
        .get('/api/v1/assets?withPrice=false')
        // A bare x-user-id never identifies anyone: still the anonymous scope.
        .set('x-user-id', user.id)
        .expect(200);
      expect(all.body as unknown).toMatchObject({
        data: { filters: { assetType: null } },
      });
      const [[read]] = prisma.asset.findMany.mock.calls as [
        [{ where: Record<string, unknown> }],
      ];
      expect(read.where).toMatchObject({ isActive: true });
      expect(read.where).not.toHaveProperty('assetType');
      for (const assetType of ['domestic_stock', 'us_stock', 'crypto'])
        await request(app.getHttpServer())
          .get(`/api/v1/assets?assetType=${assetType}&withPrice=false`)
          .expect(200);

      const evaluatedAt = new Date('2026-10-30T01:00:00.000Z');
      prisma.$queryRaw.mockResolvedValueOnce([{ now: evaluatedAt }]);
      prisma.futuresInstrument.findMany.mockResolvedValue([]);
      await request(app.getHttpServer())
        .get('/api/v1/futures/instruments')
        .expect(200)
        .expect(({ body }) =>
          expect(body).toEqual({
            success: true,
            data: { evaluatedAt: evaluatedAt.toISOString(), instruments: [] },
          }),
        );
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
      // A sent token is still verified.
      await expectUnauthorizedWithAuthorization(
        'get',
        '/api/v1/assets?withPrice=false',
        'Bearer invalid-token',
      );
    });

    it('serves a configured type without a token and nothing else', async () => {
      process.env.GUEST_MARKET_DATA_ASSET_TYPES = 'crypto';
      resetPrismaMocks();
      prisma.asset.count.mockResolvedValue(0);
      prisma.asset.findMany.mockResolvedValue([]);

      const response = await request(app.getHttpServer())
        .get('/api/v1/assets?assetType=crypto&withPrice=false')
        .expect(200);
      expect(response.body as unknown).toMatchObject({
        data: { filters: { assetType: 'crypto' } },
      });
      const [[read]] = prisma.asset.findMany.mock.calls as [
        [{ where: Record<string, unknown> }],
      ];
      expect(read.where).toMatchObject({ assetType: 'crypto', isActive: true });
      // No identity was read: the request stayed anonymous.
      expect(prisma.user.findUnique).not.toHaveBeenCalled();

      await expectUnauthorizedWithoutToken(
        'get',
        '/api/v1/assets?assetType=domestic_stock&withPrice=false',
      );
      // A token that is sent is still verified.
      await expectUnauthorizedWithAuthorization(
        'get',
        '/api/v1/assets?assetType=crypto&withPrice=false',
        'Bearer invalid-token',
      );
    });

    it.each([
      '/api/v1/futures/instruments',
      '/api/v1/futures/instruments/instrument-1/candles',
      '/api/v1/fx/rates/current?baseCurrency=USD&quoteCurrency=KRW&refresh=false',
    ])(
      'keeps %s signed-in only without the crypto_futures scope',
      async (path) => {
        for (const scope of ['none', 'domestic_stock,us_stock,crypto']) {
          process.env.GUEST_MARKET_DATA_ASSET_TYPES = scope;
          await expectUnauthorizedWithoutToken('get', path);
          expect(prisma.futuresInstrument.findMany).not.toHaveBeenCalled();
        }
      },
    );

    it('serves the futures contract list without a token under crypto_futures, with no account field', async () => {
      process.env.GUEST_MARKET_DATA_ASSET_TYPES = 'crypto_futures';
      resetPrismaMocks();
      const evaluatedAt = new Date('2026-10-30T01:00:00.000Z');
      prisma.$queryRaw.mockResolvedValueOnce([{ now: evaluatedAt }]);
      prisma.futuresInstrument.findMany.mockResolvedValue([]);
      const response = await request(app.getHttpServer())
        .get('/api/v1/futures/instruments')
        .expect(200);
      expect(response.body).toEqual({
        success: true,
        data: { evaluatedAt: evaluatedAt.toISOString(), instruments: [] },
      });
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
      expect(prisma.tradingAccount.findFirst).not.toHaveBeenCalled();
      // Spot stays closed under a futures-only scope.
      await expectUnauthorizedWithoutToken(
        'get',
        '/api/v1/assets?assetType=crypto&withPrice=false',
      );
      // A token that is sent is still verified.
      await expectUnauthorizedWithAuthorization(
        'get',
        '/api/v1/futures/instruments',
        'Bearer invalid-token',
      );
    });

    it('reads the USD/KRW display rate without a token under crypto_futures, never refreshing it', async () => {
      process.env.GUEST_MARKET_DATA_ASSET_TYPES = 'crypto_futures';
      resetPrismaMocks();
      const observedAt = new Date();
      prisma.fxRateSnapshot.findFirst.mockResolvedValue(null);
      prisma.fxRateSnapshot.findMany.mockResolvedValue([
        {
          id: 'fx-stored',
          rate: new Prisma.Decimal('1390'),
          sourceType: 'provider_api',
          sourceName: 'korea_exim_exchange_rate',
          effectiveAt: observedAt,
          capturedAt: observedAt,
        },
      ]);
      const refresh = jest.spyOn(app.get(FxService), 'currentRate');
      try {
        const response = await request(app.getHttpServer())
          .get(
            '/api/v1/fx/rates/current?baseCurrency=USD&quoteCurrency=KRW&refresh=true',
          )
          .expect(200);
        expect(response.body).toMatchObject({
          success: true,
          data: { pair: 'USD/KRW', rate: '1390.00000000' },
        });
        expect(refresh).toHaveBeenCalledWith(
          { baseCurrency: 'USD', quoteCurrency: 'KRW', refresh: 'true' },
          { allowRefresh: false },
        );
        expect(prisma.user.findUnique).not.toHaveBeenCalled();
      } finally {
        refresh.mockRestore();
      }
    });

    it.each([
      ['get', '/api/v1/me'],
      ['get', '/api/v1/home'],
      ['get', '/api/v1/wallets'],
      ['get', '/api/v1/positions'],
      ['get', '/api/v1/orders'],
      ['get', '/api/v1/trading-accounts'],
      ['get', '/api/v1/trading-accounts/trading-account-1'],
      ['get', '/api/v1/trading-accounts/trading-account-1/portfolio'],
      ['get', '/api/v1/trading-accounts/trading-account-1/portfolio/equity'],
      ['get', '/api/v1/trading-accounts/trading-account-1/wallets'],
      ['get', '/api/v1/trading-accounts/trading-account-1/wallet-transactions'],
      ['get', '/api/v1/trading-accounts/trading-account-1/positions'],
      ['get', '/api/v1/trading-accounts/trading-account-1/orders'],
      ['post', '/api/v1/trading-accounts/trading-account-1/orders/quote'],
      ['post', '/api/v1/trading-accounts/trading-account-1/orders'],
      ['post', '/api/v1/trading-accounts/trading-account-1/fx/quote'],
      ['get', '/api/v1/trading-accounts/trading-account-1/futures/instruments'],
      ['get', '/api/v1/trading-accounts/trading-account-1/futures/positions'],
      ['get', '/api/v1/trading-accounts/trading-account-1/futures/executions'],
      [
        'get',
        '/api/v1/trading-accounts/trading-account-1/futures/liquidations',
      ],
      ['post', '/api/v1/trading-accounts/trading-account-1/futures/execute'],
      [
        'get',
        '/api/v1/trading-accounts/trading-account-1/futures/limit-orders',
      ],
      [
        'post',
        '/api/v1/trading-accounts/trading-account-1/futures/limit-orders',
      ],
      [
        'get',
        '/api/v1/trading-accounts/trading-account-1/futures/conditional-entries',
      ],
      ['get', '/api/v1/fx/exchanges'],
      ['post', '/api/v1/fx/quote'],
      ['post', '/api/v1/fx/execute'],
      ['post', '/api/v1/trading-accounts/general'],
      ['post', '/api/v1/seasons/season-1/join'],
      ['get', '/api/v1/assets/asset-btc/price'],
      ['get', '/api/v1/operator/me'],
    ] as const)(
      'still rejects %s %s without a token while every guest market is on',
      async (method, path) => {
        process.env.GUEST_MARKET_DATA_ASSET_TYPES =
          'domestic_stock,us_stock,crypto,crypto_futures';
        await expectUnauthorizedWithoutToken(
          method,
          path,
          method === 'post' ? {} : undefined,
        );
        expect(prisma.futuresInstrument.findMany).not.toHaveBeenCalled();
      },
    );
  });
});
