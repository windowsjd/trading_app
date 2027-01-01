import { PendingOrderEventsModule } from './pending-order-events/pending-order-events.module';
import { CompletedTradesModule } from './completed-trades/completed-trades.module';
import { AppReleaseModule } from './app-release/app-release.module';
import { BlocksModule } from './blocks/blocks.module';
import { FriendsModule } from './friends/friends.module';
import { FriendLeaguesModule } from './friend-leagues/league.module';
import { ConditionalModule } from './conditional/conditional.module';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER } from '@nestjs/core';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AdRewardsModule } from './ad-rewards/ad-rewards.module';
import { AssetsModule } from './assets/assets.module';
import { AuthModule } from './auth/auth.module';
import { CommunityModule } from './community/community.module';
import { BatchModule } from './batch/batch.module';
import { validateEnv } from './common/env-validation';
import { GlobalHttpExceptionFilter } from './common/global-http-exception.filter';
import { FxModule } from './fx/fx.module';
import { FuturesModule } from './futures/futures.module';
import { GeneralSeasonsModule } from './general-seasons/general-seasons.module';
import { HomeModule } from './home/home.module';
import { InquiriesModule } from './inquiries/inquiries.module';
import { MarketFavoritesModule } from './market-favorites/market-favorites.module';
import { NotificationsModule } from './notifications/notifications.module';
import { OperatorModule } from './operator/operator.module';
import { OpsModule } from './ops/ops.module';
import { OrdersModule } from './orders/orders.module';
import { PositionsModule } from './positions/positions.module';
import { PortfolioModule } from './portfolio/portfolio.module';
import { PrismaModule } from './prisma/prisma.module';
import { ProvidersModule } from './providers/providers.module';
import { RankingModule } from './ranking/ranking.module';
import { RealtimeModule } from './realtime/realtime.module';
import { RecordsModule } from './records/records.module';
import { RewardsModule } from './rewards/rewards.module';
import { RedisModule } from './redis/redis.module';
import { SeasonsModule } from './seasons/seasons.module';
import { TradingAccountsModule } from './trading-accounts/trading-accounts.module';
import { WalletsModule } from './wallets/wallets.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env.local', '.env.development', '.env'],
      // Rejects misconfigured values at bootstrap rather than degrading
      // silently at request time (e.g. LIMIT_ORDER_ENABLED=yes).
      validate: validateEnv,
    }),
    AdRewardsModule,
    AssetsModule,
    AuthModule,
    BatchModule,
    CommunityModule,
    FriendsModule,
    BlocksModule,
    FriendLeaguesModule,
    FxModule,
    FuturesModule,
    ConditionalModule,
    GeneralSeasonsModule,
    HomeModule,
    InquiriesModule,
    MarketFavoritesModule,
    NotificationsModule,
    AppReleaseModule,
    PendingOrderEventsModule,
    CompletedTradesModule,
    OperatorModule,
    OpsModule,
    OrdersModule,
    PositionsModule,
    PortfolioModule,
    PrismaModule,
    ProvidersModule,
    RankingModule,
    RealtimeModule,
    RedisModule,
    RecordsModule,
    RewardsModule,
    SeasonsModule,
    TradingAccountsModule,
    WalletsModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_FILTER,
      useClass: GlobalHttpExceptionFilter,
    },
  ],
})
export class AppModule {}
