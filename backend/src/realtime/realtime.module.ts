import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AssetsModule } from '../assets/assets.module';
import { LeagueChannelService } from '../friend-leagues/league-channel.service';
import { FriendLeaguesModule } from '../friend-leagues/league.module';
import { ProvidersModule } from '../providers/providers.module';
import { RedisModule } from '../redis/redis.module';
import { AssetTickerGateway } from './asset-ticker.gateway';
import { FRIEND_LEAGUE_CHANNEL_HANDLER } from './friend-league-channel';
import { RealtimeAssetMetadataCacheService } from './realtime-asset-metadata-cache.service';
import { TICKER_FANOUT_METRICS } from './ticker-fanout-metrics';
import { LiveCandlePubSubService } from './live-candle-pubsub.service';
import { ProviderPricePubSubService } from './provider-price-pubsub.service';
import {
  defaultLiveCandleSocketFactory,
  LIVE_CANDLE_SOCKET_FACTORY,
  LiveCandleStreamSupervisorService,
} from './live-candle-stream-supervisor.service';

@Module({
  imports: [
    AssetsModule,
    FriendLeaguesModule,
    ProvidersModule,
    RedisModule,
    JwtModule.register({}),
  ],
  providers: [
    AssetTickerGateway,
    RealtimeAssetMetadataCacheService,
    LiveCandlePubSubService,
    ProviderPricePubSubService,
    LiveCandleStreamSupervisorService,
    {
      provide: LIVE_CANDLE_SOCKET_FACTORY,
      useValue: defaultLiveCandleSocketFactory,
    },
    {
      provide: FRIEND_LEAGUE_CHANNEL_HANDLER,
      useExisting: LeagueChannelService,
    },
    // Readiness consumes the counters through this token, never the gateway
    // class, so it stays free of the realtime module's import graph.
    { provide: TICKER_FANOUT_METRICS, useExisting: AssetTickerGateway },
  ],
  exports: [
    AssetTickerGateway,
    TICKER_FANOUT_METRICS,
    LiveCandlePubSubService,
    ProviderPricePubSubService,
    LiveCandleStreamSupervisorService,
  ],
})
export class RealtimeModule {}
