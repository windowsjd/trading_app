import type { AccessTokenPayload } from '../auth/auth.types';
import { isFuturesOnlyAsset } from '../providers/binance/binance-product-catalog';
import { resolveStockMarketSessionState } from '../orders/market-calendar.policy';
import {
  resolveAssetProviderEligibility,
  selectMarketAwareAssetPriceSnapshotBySourcePriority,
  isPositiveDecimal,
} from '../providers/source-eligibility.policy';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { IncomingMessage } from 'node:http';
import { URL } from 'node:url';
import { WebSocket, WebSocketServer as WsServer, type RawData } from 'ws';
import { CurrencyCode, UserStatus, Prisma } from '../generated/prisma/client';
import {
  AssetsService,
  type RealtimePriceKrwConversion,
} from '../assets/assets.service';
import {
  RealtimeAssetMetadataCacheService,
  type RealtimeAssetMetadata,
} from './realtime-asset-metadata-cache.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  MarketPriceEventService,
  type MarketPriceEvent,
} from '../providers/market-price-event.service';
import {
  LIVE_CANDLE_CONFIG,
  type LiveCandleConfig,
} from '../assets/live-candle.config';
import { LiveCandleOverlayService } from '../assets/live-candle-overlay.service';
import {
  LIVE_CANDLE_INTERVALS,
  type AssetCandleSnapshotEvent,
  type LiveCandleInterval,
} from '../assets/live-candle.types';
import {
  LiveCandlePubSubService,
  type LiveCandlePubSubStatus,
} from './live-candle-pubsub.service';
import {
  FRIEND_LEAGUE_CHANNEL,
  FRIEND_LEAGUE_CHANNEL_HANDLER,
  type FriendLeagueChannelHandler,
} from './friend-league-channel';
import { ProviderPricePubSubService } from './provider-price-pubsub.service';
import type {
  TickerFanoutMetrics,
  TickerFanoutMetricsSource,
} from './ticker-fanout-metrics';
import { OrderBookPubSubService } from '../providers/order-book-pubsub.service';
import {
  MarketOrderBookSubscriptionService,
  matchesFuturesOrderBookTarget,
  matchesMarketOrderBookTarget,
  type FuturesOrderBookTarget,
  type MarketOrderBookTarget,
} from '../providers/market-order-book-subscription.service';
import type { OrderBookEvent } from '../providers/order-book.types';
import type { FuturesOrderBookEvent } from '../futures/futures-market-data';
import { MarketDisplayPriceService } from '../providers/market-display-price.service';
import {
  MarketEstimatedQuoteService,
  type AssetEstimatedQuoteEvent,
} from '../providers/market-estimated-quote.service';

type OrderBookSubscription = {
  target: MarketOrderBookTarget | null;
  sequence: string | null;
};

type FuturesOrderBookSubscription = {
  target: FuturesOrderBookTarget | null;
  sequence: string | null;
};

/** USDⓈ-M books are keyed by instrumentId and held apart from the Spot
 * asset channels (including validations in flight). */
type FuturesOrderBookState = {
  subscriptions: Map<string, FuturesOrderBookSubscription>;
  pending: Map<string, FuturesOrderBookEvent>;
};

type ClientState = {
  userId: string;
  fxRateSubscribed?: boolean;
  pendingFxRateUpdate?: boolean;
  subscriptions: Map<string, string | null>;
  candleSubscriptions: Map<
    string,
    { lastSequence: number; lastRevision: number }
  >;
  pendingCandles: Map<string, AssetCandleSnapshotEvent>;
  /**
   * Latest-only ticker queue for a slow socket: one coalesced entry per
   * assetId, so a client that cannot drain never accumulates an unbounded
   * ticker backlog — it just skips straight to the newest price.
   */
  pendingTickers: Map<string, Record<string, unknown>>;
  // Includes validations in flight, bounding concurrent subscribe requests.
  orderBookSubscriptions: Map<string, OrderBookSubscription>;
  pendingOrderBooks: Map<string, OrderBookEvent>;
  // Estimated (statistical) quotes are a separate channel from order books.
  estimatedQuoteSubscriptions: Map<string, { ready: boolean }>;
  pendingEstimatedQuotes: Map<string, AssetEstimatedQuoteEvent>;
};

type SubscriptionMessage = {
  type?: unknown;
  channel?: unknown;
  assetId?: unknown;
  instrumentId?: unknown;
  interval?: unknown;
  pair?: unknown;
  leagueId?: unknown;
};

type RealtimePriceEvent = MarketPriceEvent;

const TICKER_POLL_INTERVAL_MS = 3000;
const CANDLE_BACKPRESSURE_FLUSH_MS = 100;
const DEFAULT_CANDLE_SUBSCRIPTION_LIMIT = 20;
const DEFAULT_CANDLE_BACKPRESSURE_BYTES = 1_048_576;
/**
 * Hard ceiling on one client's coalesced ticker queue. The queue is keyed by
 * assetId (so it is already bounded by that client's subscriptions), but this
 * guarantees a bound even if subscriptions ever grow unbounded: the oldest
 * queued asset is evicted so the newest prices always win.
 */
const MAX_PENDING_TICKERS_PER_CLIENT = 64;
const MAX_ORDER_BOOK_SUBSCRIPTIONS = 20;
const MAX_ESTIMATED_QUOTE_SUBSCRIPTIONS = 20;

@Injectable()
@WebSocketGateway({
  path: '/api/v1/ws',
})
export class AssetTickerGateway
  implements
    OnGatewayConnection<WebSocket>,
    OnGatewayDisconnect<WebSocket>,
    OnModuleInit,
    OnModuleDestroy,
    TickerFanoutMetricsSource
{
  @WebSocketServer()
  private readonly server!: WsServer;

  private readonly liveTickerAssets = new WeakMap<
    object,
    RealtimeAssetMetadata
  >();
  private readonly clients = new Map<WebSocket, ClientState>();
  // Identity tokens cancel validations in flight without registering a subscription.
  private readonly pendingSubscriptions = new WeakMap<
    ClientState,
    Map<string, object>
  >();
  private pollTimer: NodeJS.Timeout | null = null;
  private readonly logger = new Logger(AssetTickerGateway.name);
  private pollInFlight = false;
  private destroyed = false;
  private unsubscribeMarketPrices: (() => void) | null = null;
  private unsubscribeLiveCandles: (() => void) | null = null;
  private unsubscribeLiveCandleStatus: (() => void) | null = null;
  private unsubscribeProviderPrices: (() => void) | null = null;
  private unsubscribeOrderBooks: (() => void) | null = null;
  private unsubscribeFuturesOrderBooks: (() => void) | null = null;
  // Released with the client state; never part of the asset channels.
  private readonly futuresOrderBooks = new WeakMap<
    ClientState,
    FuturesOrderBookState
  >();
  private unsubscribeEstimatedQuotes: (() => void) | null = null;
  private backpressureTimer: NodeJS.Timeout | null = null;
  private liveCandlePubSubStatus: LiveCandlePubSubStatus = 'disabled';
  // Debug/health counters for ticker delivery (see getTickerFanoutMetrics).
  private tickerSentCount = 0;
  private tickerCoalescedCount = 0;
  private tickerDroppedCount = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly assetsService: AssetsService,
    // Static asset identity for realtime events; NEVER a per-event DB read.
    private readonly realtimeAssetMetadata: RealtimeAssetMetadataCacheService,
    private readonly marketPriceEvents: MarketPriceEventService,
    @Optional() private readonly liveCandlePubSub?: LiveCandlePubSubService,
    @Optional() private readonly liveCandleOverlay?: LiveCandleOverlayService,
    @Optional()
    @Inject(LIVE_CANDLE_CONFIG)
    private readonly liveCandleConfig?: LiveCandleConfig,
    @Optional()
    private readonly providerPricePubSub?: ProviderPricePubSubService,
    @Optional() private readonly orderBookPubSub?: OrderBookPubSubService,
    @Optional()
    private readonly orderBooks?: MarketOrderBookSubscriptionService,
    @Optional() private readonly displayPrices?: MarketDisplayPriceService,
    @Optional()
    private readonly estimatedQuotes?: MarketEstimatedQuoteService,
    @Optional()
    @Inject(FRIEND_LEAGUE_CHANNEL_HANDLER)
    private readonly friendLeagues?: FriendLeagueChannelHandler,
  ) {}

  onModuleInit() {
    this.pollTimer = setInterval(() => {
      void this.runTickerPoll();
    }, TICKER_POLL_INTERVAL_MS);
    this.unsubscribeMarketPrices = this.marketPriceEvents.subscribe((event) =>
      this.pushRealtimePriceEvent(event),
    );
    this.unsubscribeLiveCandles =
      this.liveCandlePubSub?.subscribe((event) =>
        this.pushLiveCandleEvent(event),
      ) ?? null;
    this.unsubscribeLiveCandleStatus =
      this.liveCandlePubSub?.onStatusChange((status) =>
        this.handleLiveCandlePubSubStatus(status),
      ) ?? null;
    this.unsubscribeProviderPrices =
      this.providerPricePubSub?.subscribe((event) => {
        if (event.type === 'fx_rate_updated') this.pushFxRateUpdate();
        else
          void this.pushRealtimePriceEvent(event).catch(() => {
            this.logger.warn({
              event: 'ticker_event_failed',
              code: 'TICKER_EVENT_FAILED',
            });
          });
      }) ?? null;
    this.backpressureTimer = setInterval(() => {
      this.flushPendingCandles();
      this.flushPendingTickers();
      this.flushPendingFxRateUpdates();
      this.flushPendingOrderBooks();
      this.flushPendingFuturesOrderBooks();
      this.flushPendingEstimatedQuotes();
    }, CANDLE_BACKPRESSURE_FLUSH_MS);
    this.backpressureTimer.unref?.();
    this.unsubscribeOrderBooks =
      this.orderBookPubSub?.subscribe((event) => this.pushOrderBook(event)) ??
      null;
    this.unsubscribeFuturesOrderBooks =
      this.orderBookPubSub?.subscribeFutures((event) =>
        this.pushFuturesOrderBook(event),
      ) ?? null;
    this.unsubscribeEstimatedQuotes =
      this.estimatedQuotes?.subscribe((event) =>
        this.pushEstimatedQuote(event),
      ) ?? null;
  }

  onModuleDestroy() {
    this.destroyed = true;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.unsubscribeMarketPrices?.();
    this.unsubscribeMarketPrices = null;
    this.unsubscribeLiveCandles?.();
    this.unsubscribeLiveCandles = null;
    this.unsubscribeLiveCandleStatus?.();
    this.unsubscribeLiveCandleStatus = null;
    this.unsubscribeProviderPrices?.();
    this.unsubscribeProviderPrices = null;
    this.unsubscribeOrderBooks?.();
    this.unsubscribeOrderBooks = null;
    this.unsubscribeFuturesOrderBooks?.();
    this.unsubscribeFuturesOrderBooks = null;
    this.unsubscribeEstimatedQuotes?.();
    this.unsubscribeEstimatedQuotes = null;
    for (const state of this.clients.values()) {
      state.orderBookSubscriptions.clear();
      state.pendingOrderBooks.clear();
      this.futuresOrderBooks.delete(state);
      state.estimatedQuoteSubscriptions.clear();
      state.pendingEstimatedQuotes.clear();
    }
    if (this.backpressureTimer) clearInterval(this.backpressureTimer);
    this.backpressureTimer = null;
  }

  async handleConnection(client: WebSocket, request: IncomingMessage) {
    const userId = await this.authenticate(request);
    if (!userId) {
      this.sendError(client, 'UNAUTHORIZED', 'Unauthorized');
      client.close(1008, 'Unauthorized');
      return;
    }

    this.clients.set(client, {
      userId,
      subscriptions: new Map(),
      candleSubscriptions: new Map(),
      pendingCandles: new Map(),
      pendingTickers: new Map(),
      orderBookSubscriptions: new Map(),
      pendingOrderBooks: new Map(),
      estimatedQuoteSubscriptions: new Map(),
      pendingEstimatedQuotes: new Map(),
    });
    client.on('message', (data: RawData) => {
      const rawMessage = (
        Array.isArray(data)
          ? Buffer.concat(data)
          : Buffer.isBuffer(data)
            ? data
            : Buffer.from(data)
      ).toString('utf8');
      void this.handleMessage(client, rawMessage).catch(() => {
        this.logger.warn({
          event: 'websocket_message_failed',
          code: 'WS_MESSAGE_FAILED',
        });
        this.sendError(
          client,
          'SUBSCRIPTION_FAILED',
          'Subscription could not be completed. Please retry.',
        );
      });
    });
    client.on('error', () => {
      this.handleDisconnect(client);
    });
  }

  handleDisconnect(client: WebSocket) {
    const state = this.clients.get(client);
    state?.orderBookSubscriptions.clear();
    state?.pendingOrderBooks.clear();
    state?.estimatedQuoteSubscriptions.clear();
    state?.pendingEstimatedQuotes.clear();
    if (state) this.pendingSubscriptions.delete(state);
    this.clients.delete(client);
    this.friendLeagues?.drop(client);
  }

  private beginSubscription(
    client: WebSocket,
    state: ClientState,
    key: string,
  ) {
    let pending = this.pendingSubscriptions.get(state);
    if (!pending) {
      pending = new Map();
      this.pendingSubscriptions.set(state, pending);
    }
    const token = {};
    pending.set(key, token);
    return {
      current: () =>
        !this.destroyed &&
        client.readyState === WebSocket.OPEN &&
        this.clients.get(client) === state &&
        pending.get(key) === token,
      finish: () => {
        if (pending.get(key) === token) pending.delete(key);
      },
    };
  }

  private async handleMessage(client: WebSocket, rawMessage: string) {
    const state = this.clients.get(client);
    if (!state) {
      return;
    }

    const message = this.parseMessage(rawMessage);
    if (!message) {
      this.sendInvalidSubscription(client);
      return;
    }

    if (message.channel === 'fx_rate') {
      if (
        message.pair !== 'USD/KRW' ||
        (message.type !== 'subscribe' && message.type !== 'unsubscribe')
      ) {
        this.sendInvalidSubscription(client);
        return;
      }
      state.fxRateSubscribed = message.type === 'subscribe';
      state.pendingFxRateUpdate = false;
      this.sendJson(client, {
        type: state.fxRateSubscribed ? 'subscribed' : 'unsubscribed',
        channel: 'fx_rate',
        pair: 'USD/KRW',
      });
      return;
    }

    if (message.channel === 'futures_order_book') {
      await this.handleFuturesOrderBookSubscription(client, state, message);
      return;
    }

    // Rooms, membership and delivery are the league channel's own business.
    if (message.channel === FRIEND_LEAGUE_CHANNEL && this.friendLeagues) {
      await this.friendLeagues.handle(client, state.userId, message);
      return;
    }

    if (typeof message.assetId !== 'string' || message.assetId.trim() === '') {
      if (
        message.channel === 'asset_order_book' ||
        message.channel === 'asset_estimated_quote'
      ) {
        this.sendJson(client, {
          type: 'subscription_error',
          channel: message.channel,
          assetId: typeof message.assetId === 'string' ? message.assetId : null,
          code: 'INVALID_SUBSCRIPTION',
        });
        return;
      }
      this.sendInvalidSubscription(client);
      return;
    }

    const assetId = message.assetId.trim();
    if (message.channel === 'asset_order_book') {
      await this.handleOrderBookSubscription(client, state, message, assetId);
      return;
    }
    if (message.channel === 'asset_estimated_quote') {
      await this.handleEstimatedQuoteSubscription(
        client,
        state,
        message,
        assetId,
      );
      return;
    }
    if (message.channel === 'asset_candle') {
      await this.handleCandleSubscription(client, state, message, assetId);
      return;
    }
    if (message.channel !== 'asset_ticker') {
      this.sendInvalidSubscription(client);
      return;
    }
    if (message.type === 'subscribe') {
      const attempt = this.beginSubscription(
        client,
        state,
        `ticker:${assetId}`,
      );
      let snapshot: Awaited<
        ReturnType<AssetTickerGateway['buildSnapshotTickerMessage']>
      >;
      try {
        snapshot = await this.buildSnapshotTickerMessage(assetId);
        if (!attempt.current()) return;
      } finally {
        attempt.finish();
      }
      const ticker = snapshot;
      if (!ticker) {
        this.sendInvalidSubscription(client);
        return;
      }

      state.subscriptions.set(assetId, snapshotTickerKey(ticker));
      this.sendJson(client, {
        type: 'subscribed',
        channel: 'asset_ticker',
        assetId,
      });
      this.sendTickerMessage(client, state, assetId, ticker);
      return;
    }

    if (message.type === 'unsubscribe') {
      this.pendingSubscriptions.get(state)?.delete(`ticker:${assetId}`);
      state.subscriptions.delete(assetId);
      state.pendingTickers.delete(assetId);
      this.sendJson(client, {
        type: 'unsubscribed',
        channel: 'asset_ticker',
        assetId,
      });
      return;
    }

    this.sendInvalidSubscription(client);
  }

  private async handleOrderBookSubscription(
    client: WebSocket,
    state: ClientState,
    message: SubscriptionMessage,
    assetId: string,
  ): Promise<void> {
    const error = (code: string) =>
      this.sendJson(client, {
        type: 'subscription_error',
        channel: 'asset_order_book',
        assetId,
        code,
      });
    if (message.type === 'unsubscribe') {
      state.orderBookSubscriptions.delete(assetId);
      state.pendingOrderBooks.delete(assetId);
      this.sendJson(client, {
        type: 'unsubscribed',
        channel: 'asset_order_book',
        assetId,
      });
      return;
    }
    if (message.type !== 'subscribe' || assetId.length > 80) {
      error('INVALID_SUBSCRIPTION');
      return;
    }
    const existing = state.orderBookSubscriptions.get(assetId);
    if (existing) {
      if (existing.target)
        this.sendJson(client, {
          type: 'subscribed',
          channel: 'asset_order_book',
          assetId,
        });
      return;
    }
    if (state.orderBookSubscriptions.size >= MAX_ORDER_BOOK_SUBSCRIPTIONS) {
      error('SUBSCRIPTION_LIMIT');
      return;
    }
    const subscription: OrderBookSubscription = {
      target: null,
      sequence: null,
    };
    state.orderBookSubscriptions.set(assetId, subscription);
    const stillSubscribed = () =>
      this.clients.get(client) === state &&
      state.orderBookSubscriptions.get(assetId) === subscription;
    try {
      const target = await this.orderBooks?.loadTarget(assetId);
      if (!stillSubscribed()) return;
      if (!target || !this.orderBookPubSub) {
        state.orderBookSubscriptions.delete(assetId);
        error('UNSUPPORTED_ASSET');
        return;
      }
      subscription.target = target;
      this.sendJson(client, {
        type: 'subscribed',
        channel: 'asset_order_book',
        assetId,
      });
    } catch {
      if (!stillSubscribed()) return;
      state.orderBookSubscriptions.delete(assetId);
      error('ORDER_BOOK_UNAVAILABLE');
    }
  }

  private pushOrderBook(event: OrderBookEvent): void {
    for (const [client, state] of this.clients) {
      if (client.readyState !== WebSocket.OPEN) {
        this.clients.delete(client);
        continue;
      }
      const subscription = state.orderBookSubscriptions.get(event.book.assetId);
      if (!subscription?.target) continue;
      // An incorrectly mapped internal event must not cross asset boundaries.
      if (!matchesMarketOrderBookTarget(event.book, subscription.target))
        continue;
      if (
        subscription.sequence !== null &&
        BigInt(event.sequence) <= BigInt(subscription.sequence)
      )
        continue;
      subscription.sequence = event.sequence;
      state.pendingOrderBooks.set(event.book.assetId, event);
      this.flushClientOrderBooks(client, state);
    }
  }

  private flushClientOrderBooks(client: WebSocket, state: ClientState): void {
    for (const [assetId, event] of state.pendingOrderBooks) {
      if (!state.orderBookSubscriptions.get(assetId)?.target) {
        state.pendingOrderBooks.delete(assetId);
        continue;
      }
      if (
        client.bufferedAmount >
        (this.liveCandleConfig?.websocketBackpressureBytes ??
          DEFAULT_CANDLE_BACKPRESSURE_BYTES)
      )
        return;
      if (!this.sendJson(client, { type: 'asset_order_book', ...event.book }))
        return;
      state.pendingOrderBooks.delete(assetId);
    }
  }

  private flushPendingOrderBooks(): void {
    for (const [client, state] of this.clients) {
      if (client.readyState !== WebSocket.OPEN) {
        this.clients.delete(client);
        continue;
      }
      this.flushClientOrderBooks(client, state);
    }
  }

  /** USDⓈ-M book subscription by instrumentId (display only). */
  private async handleFuturesOrderBookSubscription(
    client: WebSocket,
    state: ClientState,
    message: SubscriptionMessage,
  ): Promise<void> {
    const instrumentId =
      typeof message.instrumentId === 'string'
        ? message.instrumentId.trim()
        : '';
    const error = (code: string) =>
      this.sendJson(client, {
        type: 'subscription_error',
        channel: 'futures_order_book',
        instrumentId: instrumentId || null,
        code,
      });
    if (!instrumentId || instrumentId.length > 80) {
      error('INVALID_SUBSCRIPTION');
      return;
    }
    let books = this.futuresOrderBooks.get(state);
    if (!books) {
      books = { subscriptions: new Map(), pending: new Map() };
      this.futuresOrderBooks.set(state, books);
    }
    const { subscriptions, pending } = books;
    if (message.type === 'unsubscribe') {
      subscriptions.delete(instrumentId);
      pending.delete(instrumentId);
      this.sendJson(client, {
        type: 'unsubscribed',
        channel: 'futures_order_book',
        instrumentId,
      });
      return;
    }
    if (message.type !== 'subscribe') {
      error('INVALID_SUBSCRIPTION');
      return;
    }
    const existing = subscriptions.get(instrumentId);
    if (existing) {
      if (existing.target)
        this.sendJson(client, {
          type: 'subscribed',
          channel: 'futures_order_book',
          instrumentId,
        });
      return;
    }
    if (subscriptions.size >= MAX_ORDER_BOOK_SUBSCRIPTIONS) {
      error('SUBSCRIPTION_LIMIT');
      return;
    }
    const subscription: FuturesOrderBookSubscription = {
      target: null,
      sequence: null,
    };
    subscriptions.set(instrumentId, subscription);
    const stillSubscribed = () =>
      this.clients.get(client) === state &&
      subscriptions.get(instrumentId) === subscription;
    try {
      const target = await this.orderBooks?.loadFuturesTarget(instrumentId);
      if (!stillSubscribed()) return;
      if (!target || !this.orderBookPubSub) {
        subscriptions.delete(instrumentId);
        error('UNSUPPORTED_INSTRUMENT');
        return;
      }
      subscription.target = target;
      this.sendJson(client, {
        type: 'subscribed',
        channel: 'futures_order_book',
        instrumentId,
      });
    } catch {
      if (!stillSubscribed()) return;
      subscriptions.delete(instrumentId);
      error('ORDER_BOOK_UNAVAILABLE');
    }
  }

  private pushFuturesOrderBook(event: FuturesOrderBookEvent): void {
    for (const [client, state] of this.clients) {
      if (client.readyState !== WebSocket.OPEN) {
        this.clients.delete(client);
        continue;
      }
      const books = this.futuresOrderBooks.get(state);
      const subscription = books?.subscriptions.get(event.book.instrumentId);
      if (!books || !subscription?.target) continue;
      // A wrongly mapped event must not cross contract boundaries.
      if (!matchesFuturesOrderBookTarget(event.book, subscription.target))
        continue;
      if (
        subscription.sequence !== null &&
        BigInt(event.sequence) <= BigInt(subscription.sequence)
      )
        continue;
      subscription.sequence = event.sequence;
      books.pending.set(event.book.instrumentId, event);
      this.flushClientFuturesOrderBooks(client, state);
    }
  }

  private flushClientFuturesOrderBooks(
    client: WebSocket,
    state: ClientState,
  ): void {
    const books = this.futuresOrderBooks.get(state);
    if (!books) return;
    for (const [instrumentId, event] of books.pending) {
      if (!books.subscriptions.get(instrumentId)?.target) {
        books.pending.delete(instrumentId);
        continue;
      }
      if (
        client.bufferedAmount >
        (this.liveCandleConfig?.websocketBackpressureBytes ??
          DEFAULT_CANDLE_BACKPRESSURE_BYTES)
      )
        return;
      if (!this.sendJson(client, { type: 'futures_order_book', ...event.book }))
        return;
      books.pending.delete(instrumentId);
    }
  }

  private flushPendingFuturesOrderBooks(): void {
    for (const [client, state] of this.clients) {
      if (client.readyState !== WebSocket.OPEN) {
        this.clients.delete(client);
        continue;
      }
      this.flushClientFuturesOrderBooks(client, state);
    }
  }

  /**
   * Estimated best bid/ask (provider statistical estimate, e.g. Tiingo
   * thresholdLevel 4). Deliberately NOT the order-book ladder: the server
   * owns the supported universe and an unsupported asset gets
   * UNSUPPORTED_ASSET, exactly like `asset_order_book`.
   */
  private async handleEstimatedQuoteSubscription(
    client: WebSocket,
    state: ClientState,
    message: SubscriptionMessage,
    assetId: string,
  ): Promise<void> {
    const error = (code: string) =>
      this.sendJson(client, {
        type: 'subscription_error',
        channel: 'asset_estimated_quote',
        assetId,
        code,
      });
    if (message.type === 'unsubscribe') {
      state.estimatedQuoteSubscriptions.delete(assetId);
      state.pendingEstimatedQuotes.delete(assetId);
      this.sendJson(client, {
        type: 'unsubscribed',
        channel: 'asset_estimated_quote',
        assetId,
      });
      return;
    }
    if (message.type !== 'subscribe' || assetId.length > 80) {
      error('INVALID_SUBSCRIPTION');
      return;
    }
    const existing = state.estimatedQuoteSubscriptions.get(assetId);
    if (existing) {
      if (existing.ready)
        this.sendJson(client, {
          type: 'subscribed',
          channel: 'asset_estimated_quote',
          assetId,
        });
      return;
    }
    if (
      state.estimatedQuoteSubscriptions.size >=
      MAX_ESTIMATED_QUOTE_SUBSCRIPTIONS
    ) {
      error('SUBSCRIPTION_LIMIT');
      return;
    }
    const subscription = { ready: false };
    state.estimatedQuoteSubscriptions.set(assetId, subscription);
    const stillSubscribed = () =>
      this.clients.get(client) === state &&
      state.estimatedQuoteSubscriptions.get(assetId) === subscription;
    try {
      const target = await this.estimatedQuotes?.loadTarget(assetId);
      if (!stillSubscribed()) return;
      if (!target) {
        state.estimatedQuoteSubscriptions.delete(assetId);
        error('UNSUPPORTED_ASSET');
        return;
      }
      subscription.ready = true;
      this.sendJson(client, {
        type: 'subscribed',
        channel: 'asset_estimated_quote',
        assetId,
      });
      const current = await this.estimatedQuotes?.getCurrent(assetId);
      if (current && stillSubscribed()) {
        state.pendingEstimatedQuotes.set(assetId, current);
        this.flushClientEstimatedQuotes(client, state);
      }
    } catch {
      if (!stillSubscribed()) return;
      state.estimatedQuoteSubscriptions.delete(assetId);
      error('ESTIMATED_QUOTE_UNAVAILABLE');
    }
  }

  private pushEstimatedQuote(event: AssetEstimatedQuoteEvent): void {
    for (const [client, state] of this.clients) {
      if (client.readyState !== WebSocket.OPEN) {
        this.clients.delete(client);
        continue;
      }
      if (!state.estimatedQuoteSubscriptions.get(event.assetId)?.ready)
        continue;
      // Latest-only: a slow socket skips to the newest estimate.
      state.pendingEstimatedQuotes.set(event.assetId, event);
      this.flushClientEstimatedQuotes(client, state);
    }
  }

  private flushClientEstimatedQuotes(
    client: WebSocket,
    state: ClientState,
  ): void {
    for (const [assetId, event] of state.pendingEstimatedQuotes) {
      if (!state.estimatedQuoteSubscriptions.get(assetId)?.ready) {
        state.pendingEstimatedQuotes.delete(assetId);
        continue;
      }
      if (
        client.bufferedAmount >
        (this.liveCandleConfig?.websocketBackpressureBytes ??
          DEFAULT_CANDLE_BACKPRESSURE_BYTES)
      )
        return;
      if (!this.sendJson(client, event)) return;
      state.pendingEstimatedQuotes.delete(assetId);
    }
  }

  private flushPendingEstimatedQuotes(): void {
    for (const [client, state] of this.clients) {
      if (state.pendingEstimatedQuotes.size === 0) continue;
      if (client.readyState !== WebSocket.OPEN) {
        this.clients.delete(client);
        continue;
      }
      this.flushClientEstimatedQuotes(client, state);
    }
  }

  private pushFxRateUpdate(): void {
    for (const state of this.clients.values()) {
      if (state.fxRateSubscribed) state.pendingFxRateUpdate = true;
    }
    this.flushPendingFxRateUpdates();
  }

  private flushPendingFxRateUpdates(): void {
    for (const [client, state] of this.clients) {
      if (!state.fxRateSubscribed || !state.pendingFxRateUpdate) continue;
      if (client.readyState !== WebSocket.OPEN) {
        this.clients.delete(client);
        continue;
      }
      if (
        client.bufferedAmount >
        (this.liveCandleConfig?.websocketBackpressureBytes ??
          DEFAULT_CANDLE_BACKPRESSURE_BYTES)
      )
        continue;
      if (
        this.sendJson(client, {
          type: 'fx_rate_updated',
          channel: 'fx_rate',
          pair: 'USD/KRW',
        })
      ) {
        state.pendingFxRateUpdate = false;
      }
    }
  }

  private async handleCandleSubscription(
    client: WebSocket,
    state: ClientState,
    message: SubscriptionMessage,
    assetId: string,
  ): Promise<void> {
    if (
      typeof message.interval !== 'string' ||
      !(LIVE_CANDLE_INTERVALS as readonly string[]).includes(message.interval)
    ) {
      this.sendCandleSubscriptionError(
        client,
        assetId,
        typeof message.interval === 'string' ? message.interval : null,
        'INVALID_INTERVAL',
      );
      return;
    }
    const interval = message.interval as LiveCandleInterval;
    const key = candleSubscriptionKey(assetId, interval);
    if (message.type === 'unsubscribe') {
      this.pendingSubscriptions.get(state)?.delete(`candle:${key}`);
      state.candleSubscriptions.delete(key);
      state.pendingCandles.delete(key);
      this.sendJson(client, {
        type: 'unsubscribed',
        channel: 'asset_candle',
        assetId,
        interval,
      });
      return;
    }
    if (message.type !== 'subscribe') {
      this.sendCandleSubscriptionError(
        client,
        assetId,
        interval,
        'INVALID_SUBSCRIPTION',
      );
      return;
    }
    if (!state.candleSubscriptions.has(key)) {
      const limit =
        this.liveCandleConfig?.maxSubscriptionsPerClient ??
        DEFAULT_CANDLE_SUBSCRIPTION_LIMIT;
      if (state.candleSubscriptions.size >= limit) {
        this.sendCandleSubscriptionError(
          client,
          assetId,
          interval,
          'SUBSCRIPTION_LIMIT',
        );
        return;
      }
      const attempt = this.beginSubscription(client, state, `candle:${key}`);
      const asset = await (async () => {
        try {
          const asset = await this.prisma.asset.findUnique({
            where: { id: assetId },
            select: {
              id: true,
              isActive: true,
              symbol: true,
              market: true,
              assetType: true,
            },
          });
          return attempt.current() ? asset : undefined;
        } finally {
          attempt.finish();
        }
      })();
      if (asset === undefined) return;
      if (!asset?.isActive || isFuturesOnlyAsset(asset)) {
        this.sendCandleSubscriptionError(
          client,
          assetId,
          interval,
          'ASSET_NOT_AVAILABLE',
        );
        return;
      }
      state.candleSubscriptions.set(key, {
        lastSequence: 0,
        lastRevision: -1,
      });
    }
    this.sendJson(client, {
      type: 'subscribed',
      channel: 'asset_candle',
      assetId,
      interval,
    });
    try {
      const current = await this.liveCandleOverlay?.getCurrentSnapshot(
        assetId,
        interval,
      );
      if (current) {
        this.sendCandleSnapshot(client, state, { ...current, sequence: 0 });
      }
    } catch {
      this.sendJson(client, {
        type: 'candle_stale',
        code: 'CANDLE_OVERLAY_READ_FAILED',
        channel: 'asset_candle',
        assetId,
        interval,
      });
    }
  }

  private parseMessage(rawMessage: string): SubscriptionMessage | null {
    try {
      const parsed = JSON.parse(rawMessage) as unknown;
      if (!parsed || typeof parsed !== 'object') {
        return null;
      }

      return parsed as SubscriptionMessage;
    } catch {
      return null;
    }
  }

  private async runTickerPoll(): Promise<void> {
    if (this.destroyed || this.pollInFlight) return;
    this.pollInFlight = true;
    try {
      await this.pushChangedTickers();
    } catch {
      this.logger.warn({
        event: 'ticker_poll_failed',
        code: 'TICKER_POLL_FAILED',
      });
    } finally {
      this.pollInFlight = false;
    }
  }

  private async pushChangedTickers() {
    const assetIds = new Set<string>();
    for (const state of this.clients.values()) {
      for (const assetId of state.subscriptions.keys()) {
        assetIds.add(assetId);
      }
    }

    for (const assetId of assetIds) {
      if (this.destroyed) return;
      let ticker: Awaited<
        ReturnType<AssetTickerGateway['buildSnapshotTickerMessage']>
      >;
      try {
        ticker = await this.buildSnapshotTickerMessage(assetId);
      } catch {
        this.logger.warn({
          event: 'ticker_poll_asset_failed',
          assetId,
          code: 'TICKER_SNAPSHOT_FAILED',
        });
        continue;
      }
      if (this.destroyed) return;
      if (!ticker) {
        continue;
      }

      for (const [client, state] of this.clients.entries()) {
        if (client.readyState !== WebSocket.OPEN) {
          this.clients.delete(client);
          continue;
        }

        const lastSnapshotId = state.subscriptions.get(assetId);
        if (lastSnapshotId === undefined) {
          continue;
        }

        if (lastSnapshotId === snapshotTickerKey(ticker)) {
          continue;
        }

        state.subscriptions.set(assetId, snapshotTickerKey(ticker));
        this.sendTickerMessage(client, state, assetId, ticker);
      }
    }
  }

  private async pushRealtimePriceEvent(event: RealtimePriceEvent) {
    if (!event.assetId) {
      return;
    }

    const ticker = await this.buildRealtimeTickerMessageFromEvent(event);
    if (!ticker) {
      return;
    }

    for (const [client, state] of this.clients.entries()) {
      if (client.readyState !== WebSocket.OPEN) {
        this.clients.delete(client);
        continue;
      }

      if (!state.subscriptions.has(event.assetId)) {
        continue;
      }

      this.sendTickerMessage(client, state, event.assetId, ticker);
    }
  }

  /**
   * Latest-only ticker delivery with lightweight backpressure: a socket whose
   * kernel buffer is already past the threshold gets the message coalesced
   * into `pendingTickers` (newest per asset wins) instead of being written to,
   * and the shared flush timer drains it once the client catches up. Shares
   * the candle path's byte threshold — one knob for both channels.
   */
  private sendTickerMessage(
    client: WebSocket,
    state: ClientState,
    assetId: string,
    ticker: Record<string, unknown>,
  ): void {
    if (!this.canSendLiveStockTicker(ticker)) {
      state.pendingTickers.delete(assetId);
      this.tickerDroppedCount += 1;
      return;
    }
    const maxBuffered =
      this.liveCandleConfig?.websocketBackpressureBytes ??
      DEFAULT_CANDLE_BACKPRESSURE_BYTES;
    if (client.bufferedAmount > maxBuffered) {
      this.queuePendingTicker(state, assetId, ticker);
      return;
    }
    if (this.sendJson(client, ticker)) {
      this.tickerSentCount += 1;
      state.pendingTickers.delete(assetId);
    }
  }

  private queuePendingTicker(
    state: ClientState,
    assetId: string,
    ticker: Record<string, unknown>,
  ): void {
    // Latest-only: an older queued ticker for this asset is replaced, so
    // intermediate prices are dropped rather than buffered.
    if (state.pendingTickers.has(assetId)) {
      state.pendingTickers.set(assetId, ticker);
      this.tickerCoalescedCount += 1;
      return;
    }
    if (state.pendingTickers.size >= MAX_PENDING_TICKERS_PER_CLIENT) {
      // Map preserves insertion order: evict the oldest queued asset.
      const oldest = state.pendingTickers.keys().next();
      if (!oldest.done) {
        state.pendingTickers.delete(oldest.value);
        this.tickerDroppedCount += 1;
      }
    }
    state.pendingTickers.set(assetId, ticker);
    this.tickerCoalescedCount += 1;
  }

  /**
   * Observable ticker-delivery counters (exposed through `GET /readiness`).
   * `coalesced` counts tickers that were queued instead of written because the
   * socket was saturated; `dropped` counts queue-cap evictions.
   */
  getTickerFanoutMetrics(): TickerFanoutMetrics {
    let pendingTickers = 0;
    let clientsWithPendingTickers = 0;
    let maxPendingTickersPerClient = 0;
    for (const state of this.clients.values()) {
      const size = state.pendingTickers.size;
      pendingTickers += size;
      if (size > 0) clientsWithPendingTickers += 1;
      if (size > maxPendingTickersPerClient) maxPendingTickersPerClient = size;
    }
    return {
      clients: this.clients.size,
      sent: this.tickerSentCount,
      coalesced: this.tickerCoalescedCount,
      dropped: this.tickerDroppedCount,
      pendingTickers,
      clientsWithPendingTickers,
      maxPendingTickersPerClient,
      pendingTickerLimitPerClient: MAX_PENDING_TICKERS_PER_CLIENT,
    };
  }

  private flushPendingTickers(): void {
    for (const [client, state] of this.clients.entries()) {
      if (client.readyState !== WebSocket.OPEN) {
        this.clients.delete(client);
        continue;
      }
      const maxBuffered =
        this.liveCandleConfig?.websocketBackpressureBytes ??
        DEFAULT_CANDLE_BACKPRESSURE_BYTES;
      for (const [assetId, ticker] of [...state.pendingTickers.entries()]) {
        if (client.bufferedAmount > maxBuffered) break;
        // A row that unsubscribed while queued must not be delivered late.
        if (!state.subscriptions.has(assetId)) {
          state.pendingTickers.delete(assetId);
          continue;
        }
        if (!this.canSendLiveStockTicker(ticker)) {
          state.pendingTickers.delete(assetId);
          this.tickerDroppedCount += 1;
          continue;
        }
        if (this.sendJson(client, ticker)) {
          this.tickerSentCount += 1;
          state.pendingTickers.delete(assetId);
        } else {
          break;
        }
      }
    }
  }

  private pushLiveCandleEvent(event: AssetCandleSnapshotEvent): void {
    const key = candleSubscriptionKey(event.assetId, event.interval);
    for (const [client, state] of this.clients.entries()) {
      if (client.readyState !== WebSocket.OPEN) {
        this.clients.delete(client);
        continue;
      }
      if (!state.candleSubscriptions.has(key)) continue;
      this.sendCandleSnapshot(client, state, event);
    }
  }

  private sendCandleSnapshot(
    client: WebSocket,
    state: ClientState,
    event: AssetCandleSnapshotEvent,
  ): void {
    const key = candleSubscriptionKey(event.assetId, event.interval);
    const subscription = state.candleSubscriptions.get(key);
    if (!subscription) return;
    if (
      event.sequence < subscription.lastSequence ||
      (event.sequence === subscription.lastSequence &&
        event.revision <= subscription.lastRevision)
    ) {
      return;
    }
    const maxBuffered =
      this.liveCandleConfig?.websocketBackpressureBytes ??
      DEFAULT_CANDLE_BACKPRESSURE_BYTES;
    if (client.bufferedAmount > maxBuffered) {
      const pending = state.pendingCandles.get(key);
      if (
        pending &&
        (event.sequence < pending.sequence ||
          (event.sequence === pending.sequence &&
            event.revision <= pending.revision))
      ) {
        return;
      }
      state.pendingCandles.set(key, event);
      return;
    }
    if (this.sendJson(client, event)) {
      subscription.lastSequence = Math.max(
        subscription.lastSequence,
        event.sequence,
      );
      subscription.lastRevision = Math.max(
        subscription.lastRevision,
        event.revision,
      );
      state.pendingCandles.delete(key);
    }
  }

  private flushPendingCandles(): void {
    for (const [client, state] of this.clients.entries()) {
      if (client.readyState !== WebSocket.OPEN) {
        this.clients.delete(client);
        continue;
      }
      for (const event of [...state.pendingCandles.values()]) {
        this.sendCandleSnapshot(client, state, event);
        if (client.bufferedAmount > 0) break;
      }
    }
  }

  private handleLiveCandlePubSubStatus(status: LiveCandlePubSubStatus): void {
    const previous = this.liveCandlePubSubStatus;
    this.liveCandlePubSubStatus = status;
    if (
      status === previous ||
      status === 'disabled' ||
      status === 'connecting'
    ) {
      return;
    }
    for (const [client, state] of this.clients.entries()) {
      for (const key of state.candleSubscriptions.keys()) {
        const [assetId, interval] = parseCandleSubscriptionKey(key);
        this.sendJson(client, {
          type:
            status === 'connected' && previous === 'unavailable'
              ? 'resync_required'
              : 'candle_stale',
          channel: 'asset_candle',
          ...(status === 'unavailable'
            ? { code: 'CANDLE_PUBSUB_UNAVAILABLE' }
            : status === 'connected' && previous === 'unavailable'
              ? { code: 'CANDLE_PUBSUB_RECOVERED' }
              : {}),
          assetId,
          interval,
        });
      }
    }
  }

  /**
   * Snapshot-backed ticker (subscribe ack + 3s poll fallback). Reads the full
   * REST price selection; NEVER called from the realtime event path, which
   * would otherwise re-run these DB reads once per provider tick.
   */
  private async buildSnapshotTickerMessage(assetId: string) {
    const now = new Date();
    const selection = await this.assetsService.getAssetPriceForTicker(
      assetId,
      now,
    );
    if (!selection) {
      return null;
    }

    const { asset, price } = selection;
    const session =
      asset.assetType === 'crypto'
        ? null
        : resolveStockMarketSessionState(asset, now);
    const marketMetadata =
      asset.assetType === 'crypto'
        ? {}
        : {
            marketStatus:
              session?.state === 'open'
                ? 'open'
                : session?.state === 'closed'
                  ? 'closed'
                  : 'unknown',
            marketEvaluatedAt: now.toISOString(),
            ...(asset.extendedHoursSession === undefined
              ? {}
              : { extendedHoursSession: asset.extendedHoursSession }),
            tradable: asset.tradable,
            tradeBlockedReason: asset.tradeBlockedReason,
            realtime: false,
          };
    if (price.state === 'unavailable') {
      return {
        type: 'asset_ticker',
        ...marketMetadata,
        assetId: asset.id,
        symbol: asset.symbol,
        name: asset.name,
        displayPriceDecimals: asset.displayPriceDecimals ?? null,
        priceLocal: null,
        priceCurrency: asset.priceCurrency,
        priceKrw: null,
        priceKrwState: 'unavailable',
        changeRate: null,
        assetPriceSnapshotId: null,
        priceCapturedAt: null,
        priceEffectiveAt: null,
        freshnessAgeSeconds: null,
        priceSource: null,
        reason: price.reason,
        message: price.message,
      };
    }

    const priceKrwAvailable = price.priceKrwState === 'available';

    return {
      type: 'asset_ticker',
      ...marketMetadata,
      assetId: asset.id,
      symbol: asset.symbol,
      name: asset.name,
      displayPriceDecimals: asset.displayPriceDecimals ?? null,
      priceLocal: price.currentPrice,
      priceCurrency: price.priceCurrency,
      priceKrw: priceKrwAvailable ? price.priceKrw : null,
      priceKrwState: price.priceKrwState,
      ...(priceKrwAvailable
        ? {}
        : {
            priceKrwReason: price.priceKrwReason,
            priceKrwMessage: price.priceKrwMessage,
          }),
      changeRate: price.changeRate,
      assetPriceSnapshotId: price.assetPriceSnapshotId,
      priceCapturedAt: price.priceCapturedAt,
      priceEffectiveAt: price.priceEffectiveAt,
      freshnessAgeSeconds: this.calculateFreshnessAgeSeconds(
        price.priceCapturedAt,
      ),
      priceSource: price.priceSource,
      ...(price.fxRateSource ? { fxRateSource: price.fxRateSource } : {}),
    };
  }

  /**
   * Realtime ticker built ONLY from the provider event, the in-memory asset
   * metadata cache, and the short-TTL FX cache. No asset row, no
   * asset_price_snapshots read, no per-event display-precision fetch — one
   * provider tick must not fan out into repeated DB work.
   *
   * `assetPriceSnapshotId` is null on purpose: the DB snapshot write is
   * decoupled (and throttled), so a realtime event claims no stored row.
   * Clients order these messages by capturedAt/effectiveAt, which every
   * realtime event carries.
   */
  private async buildRealtimeTickerMessageFromEvent(event: RealtimePriceEvent) {
    if (!event.assetId) {
      return null;
    }

    const metadata = await this.realtimeAssetMetadata.getMetadata(
      event.assetId,
    );
    // Unknown or inactive assets never fan out.
    if (!metadata) {
      return null;
    }

    const now = new Date();
    const marketState =
      metadata.assetType === 'crypto'
        ? null
        : resolveStockMarketSessionState(metadata, now);
    if (metadata.assetType !== 'crypto') {
      // Transport and snapshot ingestion continue; only live price use is gated.
      if (marketState?.state !== 'open') return null;
      const eligibility = resolveAssetProviderEligibility({
        asset: { ...metadata, currencyCode: metadata.priceCurrency },
        workflow: 'assets_with_price',
      });
      if (!eligibility.eligible) return null;
      // An ephemeral display source (Tiingo trial) replaces — never mixes
      // with — the stored provider for the assets it manages.
      const displaySourceNames =
        (await this.displayPrices?.displaySourceNames({
          id: metadata.assetId,
          symbol: metadata.symbol,
          market: metadata.market,
          assetType: metadata.assetType,
          priceCurrency: metadata.priceCurrency,
        })) ?? eligibility.sourceNames;
      const candidate = {
        id: '',
        sourceType: 'provider_api',
        sourceName: event.price.sourceName,
        effectiveAt: new Date(event.price.effectiveAt),
        capturedAt: new Date(event.price.capturedAt),
      };
      if (
        !Number.isFinite(candidate.effectiveAt.getTime()) ||
        !Number.isFinite(candidate.capturedAt.getTime())
      )
        return null;
      const selection = selectMarketAwareAssetPriceSnapshotBySourcePriority({
        asset: metadata,
        workflow: 'assets_with_price',
        candidates: [candidate],
        expectedSourceNames: displaySourceNames,
        now,
        freshnessThresholdSeconds: eligibility.freshnessThresholdSeconds,
        isPositiveValue: () =>
          isPositiveDecimal(new Prisma.Decimal(event.price.price)),
      });
      if (selection.state !== 'selected') return null;
    }

    const delayed = event.delayed;
    // A stored snapshot's `priceKrw` would belong to an OLDER local price, so
    // KRW is computed for THIS price from the currently eligible USD/KRW
    // selection (short-TTL cached) and reported unavailable when there is none.
    const krw = await this.buildRealtimePriceKrw(event);

    const ticker = {
      type: 'asset_ticker',
      ...(marketState
        ? { marketStatus: 'open', marketEvaluatedAt: now.toISOString() }
        : {}),
      assetId: metadata.assetId,
      symbol: metadata.symbol,
      name: metadata.name,
      displayPriceDecimals: metadata.displayPriceDecimals,
      realtime: !delayed,
      ...(delayed ? { delayed: true } : {}),
      snapshotState: event.snapshotState,
      ...(event.snapshotReason ? { snapshotReason: event.snapshotReason } : {}),
      priceLocal: event.price.price,
      priceCurrency: event.price.currencyCode,
      assetPriceSnapshotId: null,
      priceCapturedAt: event.price.capturedAt,
      priceEffectiveAt: event.price.effectiveAt,
      freshnessAgeSeconds: this.calculateFreshnessAgeSeconds(
        event.price.capturedAt,
      ),
      priceSource: {
        sourceType: 'provider_api',
        sourceName: event.price.sourceName,
      },
      changeRate: await this.assetsService.calculateChangeRate(
        {
          id: metadata.assetId,
          assetType: metadata.assetType,
          market: metadata.market,
        },
        {
          price: event.price.price,
          effectiveAt: new Date(event.price.effectiveAt),
        },
        now,
      ),
      ...(krw.state === 'available'
        ? {
            priceKrw: krw.priceKrw,
            priceKrwState: 'available' as const,
            ...(krw.fxRateSource ? { fxRateSource: krw.fxRateSource } : {}),
          }
        : {
            priceKrw: null,
            priceKrwState: 'unavailable' as const,
            priceKrwReason: krw.reason,
            priceKrwMessage: krw.message,
            ...(krw.fxRateSource ? { fxRateSource: krw.fxRateSource } : {}),
          }),
    };
    this.liveTickerAssets.set(ticker, metadata);
    return ticker;
  }

  /** Recheck the actual asset at delivery, including after buffered waits. */
  private canSendLiveStockTicker(ticker: Record<string, unknown>): boolean {
    const asset = this.liveTickerAssets.get(ticker);
    if (!asset || asset.assetType === 'crypto') return true;
    const now = new Date();
    const state = resolveStockMarketSessionState(asset, now);
    const effectiveAt = Date.parse(String(ticker.priceEffectiveAt));
    return (
      state?.state === 'open' &&
      effectiveAt >= state.currentSession.openTime.getTime() &&
      effectiveAt <= now.getTime()
    );
  }

  private async buildRealtimePriceKrw(
    event: RealtimePriceEvent,
  ): Promise<RealtimePriceKrwConversion> {
    try {
      return await this.assetsService.convertRealtimePriceToKrw({
        priceLocal: event.price.price,
        priceCurrency: event.price.currencyCode as CurrencyCode,
      });
    } catch {
      // A KRW conversion failure must never suppress the local realtime price.
      return {
        state: 'unavailable',
        reason: 'FX_RATE_UNAVAILABLE',
        message: 'USD/KRW FX rate snapshot is unavailable.',
        fxRateSource: null,
      };
    }
  }

  private async authenticate(request: IncomingMessage): Promise<string | null> {
    const token = this.extractToken(request);
    if (!token) {
      return null;
    }

    const secret = this.configService.get<string>('JWT_ACCESS_SECRET')?.trim();
    if (!secret) {
      return null;
    }

    try {
      const payload = await this.jwtService.verifyAsync<AccessTokenPayload>(
        token,
        { secret },
      );
      const userId =
        typeof payload.sub === 'string' && payload.sub.trim()
          ? payload.sub.trim()
          : null;
      if (!userId) {
        return null;
      }

      const user = await this.prisma.user.findUnique({
        where: {
          id: userId,
        },
        select: {
          status: true,
          tokenVersion: true,
        },
      });

      const tokenVersion = payload.tv === undefined ? 0 : payload.tv;
      return user?.status === UserStatus.active &&
        Number.isSafeInteger(tokenVersion) &&
        tokenVersion === (user.tokenVersion ?? 0)
        ? userId
        : null;
    } catch {
      return null;
    }
  }

  private extractToken(request: IncomingMessage): string | null {
    const host = request.headers.host ?? 'localhost';
    const url = new URL(request.url ?? '/', `http://${host}`);
    const queryToken = url.searchParams.get('token')?.trim();
    if (queryToken) {
      return queryToken;
    }

    const authorization = request.headers.authorization;
    if (Array.isArray(authorization) || !authorization) {
      return null;
    }

    const [scheme, token] = authorization.trim().split(/\s+/);
    return scheme === 'Bearer' && token ? token : null;
  }

  private sendInvalidSubscription(client: WebSocket) {
    this.sendError(
      client,
      'INVALID_SUBSCRIPTION',
      'Invalid asset_ticker subscription.',
    );
  }

  private sendCandleSubscriptionError(
    client: WebSocket,
    assetId: string,
    interval: string | null,
    code: string,
  ): void {
    this.sendJson(client, {
      type: 'subscription_error',
      channel: 'asset_candle',
      assetId,
      interval,
      code,
      message: 'Invalid asset_candle subscription.',
    });
  }

  private sendError(client: WebSocket, code: string, message: string) {
    this.sendJson(client, {
      type: 'error',
      code,
      message,
    });
  }

  private sendJson(client: WebSocket, payload: unknown): boolean {
    if (client.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      client.send(JSON.stringify(payload));
      return true;
    } catch {
      this.clients.delete(client);
      return false;
    }
  }

  private calculateFreshnessAgeSeconds(capturedAt: string): number {
    const capturedAtTime = Date.parse(capturedAt);
    if (Number.isNaN(capturedAtTime)) {
      return 0;
    }

    return Math.max(0, Math.floor((Date.now() - capturedAtTime) / 1000));
  }
}

function candleSubscriptionKey(
  assetId: string,
  interval: LiveCandleInterval,
): string {
  return `${assetId}\u0000${interval}`;
}

function parseCandleSubscriptionKey(key: string): [string, string] {
  const [assetId, interval] = key.split('\u0000');
  return [assetId, interval];
}

function snapshotTickerKey(ticker: {
  assetPriceSnapshotId: string | null;
  marketStatus?: string;
  extendedHoursSession?: string | null;
  changeRate?: string | null;
  priceEffectiveAt?: string | null;
  priceLocal?: string | null;
}): string | null {
  // An ephemeral (memory-only) price has no stored row id; its provider time
  // and value identify it so the poll path still sees a new observation.
  const priceKey =
    ticker.assetPriceSnapshotId ??
    (ticker.priceEffectiveAt
      ? `ephemeral:${ticker.priceEffectiveAt}:${ticker.priceLocal ?? ''}`
      : 'unavailable');
  // A pre-market/after-hours boundary is a market-state change even when the
  // shown price stays the same.
  const session =
    ticker.extendedHoursSession === undefined
      ? ''
      : `:${ticker.extendedHoursSession ?? 'none'}`;
  return `${ticker.marketStatus ?? ''}${session}:${priceKey}:${ticker.changeRate ?? 'unavailable'}`;
}
