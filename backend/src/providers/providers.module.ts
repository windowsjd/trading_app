import { Module } from '@nestjs/common';
import { KoscomConfigService } from './koscom/koscom.config';
import { KoscomClient } from './koscom/koscom.client';
import { KoscomCallBudgetService } from './koscom/koscom-call-budget.service';
import { KoscomMarketMapService } from './koscom/koscom-market-map.service';
import { KoscomCandleAdapter } from './koscom/koscom-candle.adapter';
import { KoscomIngestionService } from './koscom/koscom-ingestion.service';
import { PrismaModule } from '../prisma/prisma.module';
import { RedisModule } from '../redis/redis.module';
import { RedisService } from '../redis/redis.service';
import { BinancePublicClient } from './binance/binance-public.client';
import { BinancePriceIngestionService } from './binance/binance-price.ingestion.service';
import { BinanceRealtimePriceCacheService } from './binance/binance-realtime-price-cache.service';
import { BinanceRealtimePriceEventBus } from './binance/binance-realtime-price-event-bus.service';
import { BinanceSymbolMetadataService } from './binance/binance-symbol-metadata.service';
import { BinanceWebSocketIngestionService } from './binance/binance-websocket.ingestion.service';
import { BinanceWebSocketStreamingService } from './binance/binance-websocket-streaming.service';
import { ExchangeRateClient } from './exchange-rate/exchange-rate.client';
import { ExchangeRateIngestionService } from './exchange-rate/exchange-rate.ingestion.service';
import { KoreaEximExchangeClient } from './korea-exim/korea-exim-exchange.client';
import { KoreaEximExchangeIngestionService } from './korea-exim/korea-exim-exchange.ingestion.service';
import { KisAuthClient } from './kis/kis-auth.client';
import { KisQuoteClient } from './kis/kis-quote.client';
import { KisRealtimePriceCacheService } from './kis/kis-realtime-price-cache.service';
import { KisRealtimePriceEventBus } from './kis/kis-realtime-price-event-bus.service';
import { KisRestCurrentPriceIngestionService } from './kis/kis-rest-current-price.ingestion.service';
import { KisRestHogaIngestionService } from './kis/kis-rest-hoga.ingestion.service';
import { KisWebSocketClient } from './kis/kis-websocket.client';
import { KisWebSocketIngestionService } from './kis/kis-websocket.ingestion.service';
import { KisWebSocketStreamingService } from './kis/kis-websocket-streaming.service';
import { readKisRateLimitConfig } from './kis/coordination/kis-rate-limit.config';
import { KisRateLimiterService } from './kis/coordination/kis-rate-limiter.service';
import { KisRequestCoordinatorService } from './kis/coordination/kis-request-coordinator.service';
import { MarketSnapshotHealthService } from './market-snapshot-health.service';
import { ProviderConfigService } from './provider-config.service';
import { ProviderHttpClient } from './provider-http.client';
import { ProviderTargetResolverService } from './provider-target-resolver.service';
import { KisCandleNormalizerService } from './kis/candles/kis-candle-normalizer.service';
import { KisDomesticFiveMinuteBuilder } from './kis/candles/kis-domestic-five-minute.builder';
import { KisUsMinuteAdapter } from './kis/candles/kis-us-minute.adapter';
import { KisOverseasPeriodAdapter } from './kis/candles/kis-overseas-period.adapter';
import { KisPeriodCandleNormalizerService } from './kis/candles/kis-period-candle-normalizer.service';
import { BinanceCandleIngestionService } from './binance/binance-candle.ingestion.service';
import {
  BINANCE_USDM_CANDLE_INGESTION,
  BinanceUsdmKlineClient,
} from './binance/binance-kline-usdm.client';
import { BinanceOrderBookService } from './binance/binance-order-book.service';
import { OrderBookPubSubService } from './order-book-pubsub.service';
import { CryptoOrderBookHistoryService } from './crypto-order-book-history.service';
import { MarketPriceEventService } from './market-price-event.service';
import { MarketOrderBookSubscriptionService } from './market-order-book-subscription.service';
import { UsdKrwRefreshService } from './usd-krw-refresh.service';
import { TiingoConfigService } from './tiingo/tiingo.config';
import { TiingoRestClient } from './tiingo/tiingo-rest.client';
import { TiingoMarketDataStore } from './tiingo/tiingo-market-data.store';
import { TiingoAssetMapService } from './tiingo/tiingo-asset-map.service';
import { TiingoStreamService } from './tiingo/tiingo-stream.service';
import { TiingoQuoteService } from './tiingo/tiingo-quote.service';
import { TiingoCandleService } from './tiingo/tiingo-candle.service';
import { TiingoCollectorLeaseService } from './tiingo/tiingo-collector-lease.service';
import { TiingoFxService } from './tiingo/tiingo-fx.service';
import { TiingoFxCollectorService } from './tiingo/tiingo-fx-collector.service';
import { UsdKrwModeHistoryService } from './usd-krw-mode-history.service';
import { TiingoSnapshotWriterService } from './tiingo/tiingo-snapshot-writer.service';
import { TiingoDiagnosticsService } from './tiingo/tiingo-diagnostics.service';
import { MarketDisplayPriceService } from './market-display-price.service';
import { MarketEstimatedQuoteService } from './market-estimated-quote.service';

@Module({
  imports: [PrismaModule, RedisModule],
  providers: [
    KoscomConfigService,
    KoscomCallBudgetService,
    KoscomClient,
    KoscomCandleAdapter,
    KoscomMarketMapService,
    KoscomIngestionService,
    UsdKrwRefreshService,
    OrderBookPubSubService,
    CryptoOrderBookHistoryService,
    BinanceOrderBookService,
    ProviderConfigService,
    ProviderHttpClient,
    ExchangeRateClient,
    ExchangeRateIngestionService,
    KoreaEximExchangeClient,
    KoreaEximExchangeIngestionService,
    BinancePublicClient,
    BinancePriceIngestionService,
    BinanceRealtimePriceCacheService,
    BinanceRealtimePriceEventBus,
    BinanceSymbolMetadataService,
    BinanceWebSocketIngestionService,
    BinanceWebSocketStreamingService,
    {
      provide: KisRateLimiterService,
      useFactory: (
        redis: RedisService,
        providerConfig: ProviderConfigService,
      ) =>
        new KisRateLimiterService(
          redis,
          readKisRateLimitConfig(process.env, {
            kisEnabled: providerConfig.getKisConfig().enabled,
          }),
        ),
      inject: [RedisService, ProviderConfigService],
    },
    {
      provide: KisRequestCoordinatorService,
      useFactory: (limiter: KisRateLimiterService) =>
        new KisRequestCoordinatorService(limiter),
      inject: [KisRateLimiterService],
    },
    KisAuthClient,
    KisQuoteClient,
    KisCandleNormalizerService,
    KisDomesticFiveMinuteBuilder,
    KisUsMinuteAdapter,
    KisOverseasPeriodAdapter,
    KisPeriodCandleNormalizerService,
    BinanceCandleIngestionService,
    BinanceUsdmKlineClient,
    {
      // Same strict page logic as the Spot instance, over the USDⓈ-M
      // contract-kline transport. Never used for Spot candles.
      provide: BINANCE_USDM_CANDLE_INGESTION,
      useFactory: (client: BinanceUsdmKlineClient) =>
        new BinanceCandleIngestionService(client),
      inject: [BinanceUsdmKlineClient],
    },
    KisRestCurrentPriceIngestionService,
    KisRestHogaIngestionService,
    KisRealtimePriceCacheService,
    KisRealtimePriceEventBus,
    MarketPriceEventService,
    MarketOrderBookSubscriptionService,
    KisWebSocketIngestionService,
    KisWebSocketClient,
    KisWebSocketStreamingService,
    ProviderTargetResolverService,
    MarketSnapshotHealthService,
    // Tiingo US-equity trial: display-only, memory-only (see tiingo.config.ts).
    TiingoConfigService,
    TiingoRestClient,
    TiingoMarketDataStore,
    TiingoAssetMapService,
    TiingoStreamService,
    TiingoQuoteService,
    TiingoCandleService,
    TiingoDiagnosticsService,
    TiingoCollectorLeaseService,
    TiingoSnapshotWriterService,
    // USD/KRW primary source (TIINGO_FX_ENABLED), apart from the equities.
    TiingoFxService,
    TiingoFxCollectorService,
    UsdKrwModeHistoryService,
    MarketDisplayPriceService,
    MarketEstimatedQuoteService,
  ],
  exports: [
    KoscomConfigService,
    KoscomCallBudgetService,
    KoscomClient,
    KoscomCandleAdapter,
    KoscomMarketMapService,
    KoscomIngestionService,
    UsdKrwRefreshService,
    OrderBookPubSubService,
    CryptoOrderBookHistoryService,
    BinanceOrderBookService,
    ProviderConfigService,
    ExchangeRateIngestionService,
    KoreaEximExchangeClient,
    KoreaEximExchangeIngestionService,
    BinancePublicClient,
    BinancePriceIngestionService,
    BinanceRealtimePriceCacheService,
    BinanceRealtimePriceEventBus,
    BinanceSymbolMetadataService,
    BinanceWebSocketIngestionService,
    BinanceWebSocketStreamingService,
    KisAuthClient,
    KisQuoteClient,
    KisCandleNormalizerService,
    KisDomesticFiveMinuteBuilder,
    KisUsMinuteAdapter,
    KisOverseasPeriodAdapter,
    KisPeriodCandleNormalizerService,
    BinanceCandleIngestionService,
    BinanceUsdmKlineClient,
    BINANCE_USDM_CANDLE_INGESTION,
    KisRestCurrentPriceIngestionService,
    KisRestHogaIngestionService,
    KisRealtimePriceCacheService,
    KisRealtimePriceEventBus,
    MarketPriceEventService,
    MarketOrderBookSubscriptionService,
    KisWebSocketIngestionService,
    KisWebSocketClient,
    KisWebSocketStreamingService,
    KisRateLimiterService,
    KisRequestCoordinatorService,
    ProviderTargetResolverService,
    MarketSnapshotHealthService,
    TiingoQuoteService,
    TiingoCandleService,
    TiingoDiagnosticsService,
    // Official mode (2026-10-17): LOC US close evidence and candle sync.
    TiingoConfigService,
    TiingoRestClient,
    TiingoAssetMapService,
    TiingoMarketDataStore,
    MarketDisplayPriceService,
    MarketEstimatedQuoteService,
  ],
})
export class ProvidersModule {}
