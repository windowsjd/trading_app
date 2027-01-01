import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import {
  RealtimeSocketManager,
  type RealtimeSubscriptionEvent,
  type WebSocketLike,
} from "./realtimeSocketManager.ts";

class FakeSocket implements WebSocketLike {
  static instances: FakeSocket[] = [];
  url: string;
  sent: string[] = [];
  closed: Array<{ code?: number; reason?: string }> = [];
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: { code?: number }) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    FakeSocket.instances.push(this);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close(code?: number, reason?: string) {
    this.closed.push({ code, reason });
  }

  open() {
    this.onopen?.({});
  }

  receive(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }

  drop(code = 1006) {
    this.onclose?.({ code });
  }
}

function createManager(overrides: { token?: string | null } = {}) {
  FakeSocket.instances = [];
  const manager = new RealtimeSocketManager("wss://app.example/api/v1/ws", {
    createSocket: (url) => new FakeSocket(url),
    getToken: async () => overrides.token ?? "token-1",
    reconnectDelaysMs: [1, 1, 1],
  });
  return manager;
}

function collect(): {
  events: RealtimeSubscriptionEvent[];
  listener: (event: RealtimeSubscriptionEvent) => void;
} {
  const events: RealtimeSubscriptionEvent[] = [];
  return { events, listener: (event) => events.push(event) };
}

function sentFrames(socket: FakeSocket): Array<Record<string, unknown>> {
  return socket.sent.map((frame) => JSON.parse(frame));
}

describe("RealtimeSocketManager", () => {
  it('routes estimated quotes on their own channel, never to the order book', async () => {
    const manager = createManager();
    const estimate = collect(); const otherAsset = collect(); const book = collect();
    const offEstimate = manager.subscribe({ channel: 'asset_estimated_quote', assetId: 'aapl' }, estimate.listener);
    const offOther = manager.subscribe({ channel: 'asset_estimated_quote', assetId: 'msft' }, otherAsset.listener);
    const offBook = manager.subscribe({ channel: 'asset_order_book', assetId: 'aapl' }, book.listener);
    await delay(5); const socket = FakeSocket.instances[0]; socket.open();
    assert.deepEqual(
      sentFrames(socket).filter(f => f.channel === 'asset_estimated_quote').map(f => [f.type, f.assetId]),
      [['subscribe', 'aapl'], ['subscribe', 'msft']],
    );
    socket.receive({ type: 'subscribed', channel: 'asset_estimated_quote', assetId: 'aapl' });
    socket.receive({ type: 'asset_estimated_quote', assetId: 'aapl', bid: { price: '1', size: '1' } });
    socket.receive({ type: 'asset_estimated_quote', bid: { price: '1', size: '1' } });
    socket.receive({ type: 'subscription_error', channel: 'asset_estimated_quote', assetId: 'msft', code: 'UNSUPPORTED_ASSET' });
    assert.equal(estimate.events.filter(e => e.kind === 'message' && e.payload.type === 'asset_estimated_quote').length, 1);
    assert.equal(otherAsset.events.filter(e => e.kind === 'message' && e.payload.type === 'asset_estimated_quote').length, 0);
    assert.ok(otherAsset.events.some(e => e.kind === 'message' && e.payload.code === 'UNSUPPORTED_ASSET'));
    assert.equal(book.events.filter(e => e.kind === 'message').length, 0);
    offEstimate();
    assert.ok(sentFrames(socket).some(f => f.type === 'unsubscribe' && f.channel === 'asset_estimated_quote' && f.assetId === 'aapl'));
    offOther(); offBook(); assert.equal(socket.closed.length, 1);
  });

  it('routes USDⓈ-M contract books by instrument, never to a Spot ladder of the same underlying', async () => {
    const manager = createManager();
    const contract = collect(); const otherContract = collect(); const spot = collect();
    const offContract = manager.subscribe({ channel: 'futures_order_book', instrumentId: 'inst-btc' }, contract.listener);
    const offOther = manager.subscribe({ channel: 'futures_order_book', instrumentId: 'inst-eth' }, otherContract.listener);
    const offSpot = manager.subscribe({ channel: 'asset_order_book', assetId: 'btc' }, spot.listener);
    await delay(5); const first = FakeSocket.instances[0]; first.open();
    const contractFrames = sentFrames(first).filter(f => f.channel === 'futures_order_book');
    assert.deepEqual(contractFrames.map(f => [f.type, f.instrumentId, 'assetId' in f]),
      [['subscribe', 'inst-btc', false], ['subscribe', 'inst-eth', false]]);
    first.receive({ type: 'futures_order_book', instrumentId: 'inst-btc', asks: [], bids: [] });
    first.receive({ type: 'futures_order_book', asks: [], bids: [] });
    first.receive({ type: 'asset_order_book', assetId: 'btc', asks: [], bids: [] });
    first.receive({ type: 'subscription_error', channel: 'futures_order_book', instrumentId: 'inst-eth', code: 'UNSUPPORTED_INSTRUMENT' });
    const data = (events: RealtimeSubscriptionEvent[], type: string) =>
      events.filter(e => e.kind === 'message' && e.payload.type === type).length;
    assert.equal(data(contract.events, 'futures_order_book'), 1);
    assert.equal(data(otherContract.events, 'futures_order_book'), 0);
    assert.equal(data(spot.events, 'futures_order_book'), 0);
    assert.equal(data(spot.events, 'asset_order_book'), 1);
    assert.equal(data(contract.events, 'asset_order_book'), 0);
    assert.equal(data(otherContract.events, 'subscription_error'), 1);
    assert.equal(data(contract.events, 'subscription_error'), 0);
    first.drop(); await delay(10); const second = FakeSocket.instances[1]; second.open();
    assert.deepEqual(sentFrames(second).filter(f => f.channel === 'futures_order_book').map(f => f.instrumentId).sort(), ['inst-btc', 'inst-eth']);
    assert.ok(contract.events.some(e => e.kind === 'restored'));
    offContract();
    assert.ok(sentFrames(second).some(f => f.type === 'unsubscribe' && f.channel === 'futures_order_book' && f.instrumentId === 'inst-btc'));
    offOther(); offSpot(); assert.equal(second.closed.length, 1);
  });

  it('shares and restores reference-counted order book subscriptions without disturbing ticker/candle', async () => {
    const manager = createManager();
    const book = collect(); const other = collect(); const ticker = collect(); const candle = collect();
    const offTicker = manager.subscribe({ channel: 'asset_ticker', assetId: 'btc' }, ticker.listener);
    const offCandle = manager.subscribe({ channel: 'asset_candle', assetId: 'btc', interval: '5m' }, candle.listener);
    const offBook = manager.subscribe({ channel: 'asset_order_book', assetId: 'btc' }, book.listener);
    const offOther = manager.subscribe({ channel: 'asset_order_book', assetId: 'eth' }, other.listener);
    await delay(5); const first = FakeSocket.instances[0]; first.open();
    first.receive({ type: 'subscribed', channel: 'asset_order_book', assetId: 'btc' });
    const late = collect(); const offLate = manager.subscribe({ channel: 'asset_order_book', assetId: 'btc' }, late.listener);
    assert.ok(late.events.some(e => e.kind === 'message' && e.payload.type === 'subscribed'));
    assert.equal(sentFrames(first).filter(f => f.channel === 'asset_order_book' && f.assetId === 'btc').length, 1);
    first.receive({ type: 'asset_order_book', assetId: 'btc', asks: [], bids: [] });
    first.receive({ type: 'asset_order_book', asks: [], bids: [] });
    assert.equal(book.events.filter(e => e.kind === 'message' && e.payload.type === 'asset_order_book').length, 1);
    assert.equal(other.events.filter(e => e.kind === 'message').length, 0);
    assert.equal(ticker.events.filter(e => e.kind === 'message').length, 0);
    assert.equal(candle.events.filter(e => e.kind === 'message').length, 0);
    assert.equal(FakeSocket.instances.length, 1);
    first.drop(); await delay(10); const second = FakeSocket.instances[1]; second.open();
    assert.deepEqual(sentFrames(second).map(f => f.channel).sort(), ['asset_candle', 'asset_order_book', 'asset_order_book', 'asset_ticker']);
    assert.ok(book.events.some(e => e.kind === 'restored'));
    offBook(); assert.equal(sentFrames(second).filter(f => f.type === 'unsubscribe').length, 0);
    offLate(); assert.equal(sentFrames(second).filter(f => f.type === 'unsubscribe' && f.assetId === 'btc' && f.channel === 'asset_order_book').length, 1);
    assert.equal(second.closed.length, 0);
    second.receive({ type: 'asset_ticker', assetId: 'btc' });
    second.receive({ type: 'asset_candle', assetId: 'btc', interval: '5m' });
    assert.equal(ticker.events.filter(e => e.kind === 'message').length, 1);
    assert.equal(candle.events.filter(e => e.kind === 'message').length, 1);
    offOther(); offTicker(); offCandle(); assert.equal(second.closed.length, 1);
  });

  it("shares FX with price channels, isolates pairs and restores the FX subscription", async () => {
    const manager = createManager();
    const fx = collect();
    const ticker = collect();
    const offPrice = manager.subscribe({ channel: 'asset_ticker', assetId: 'a1' }, ticker.listener);
    const offFx = manager.subscribe({ channel: 'fx_rate', pair: 'USD/KRW' }, fx.listener);
    await delay(5);
    assert.equal(FakeSocket.instances.length, 1);
    const first = FakeSocket.instances[0];
    first.open();
    first.receive({ type: 'subscribed', channel: 'fx_rate', pair: 'USD/KRW' });
    first.receive({ type: 'fx_rate_updated', channel: 'fx_rate', pair: 'EUR/KRW' });
    first.receive({ type: 'fx_rate_updated', channel: 'fx_rate', pair: 'USD/KRW' });
    assert.equal(fx.events.filter(e => e.kind === 'message').length, 2);
    assert.equal(ticker.events.filter(e => e.kind === 'message').length, 0);
    const late = collect();
    const offLate = manager.subscribe({ channel: 'fx_rate', pair: 'USD/KRW' }, late.listener);
    assert.ok(late.events.some(e => e.kind === 'message' && e.payload.type === 'subscribed'));
    assert.equal(sentFrames(first).filter(f => f.channel === 'fx_rate').length, 1);
    first.drop();
    await delay(10);
    const second = FakeSocket.instances[1];
    second.open();
    assert.ok(sentFrames(second).some(f => f.channel === 'fx_rate' && f.pair === 'USD/KRW' && !('assetId' in f)));
    assert.ok(fx.events.some(e => e.kind === 'restored'));
    offFx(); offLate(); offPrice();
    assert.ok(sentFrames(second).some(f => f.channel === 'fx_rate' && f.type === 'unsubscribe'));
    assert.equal(second.closed.length, 1);
  });

  it("shares ONE socket between ticker and candle subscriptions", async () => {
    const manager = createManager();
    const ticker = collect();
    const candle = collect();
    manager.subscribe({ channel: "asset_ticker", assetId: "a1" }, ticker.listener);
    manager.subscribe(
      { channel: "asset_candle", assetId: "a1", interval: "5m" },
      candle.listener,
    );
    await delay(5);
    assert.equal(FakeSocket.instances.length, 1);
    const socket = FakeSocket.instances[0];
    assert.ok(socket.url.includes("token=token-1"));
    socket.open();
    const frames = sentFrames(socket);
    assert.deepEqual(frames, [
      { type: "subscribe", channel: "asset_ticker", assetId: "a1" },
      { type: "subscribe", channel: "asset_candle", assetId: "a1", interval: "5m" },
    ]);
  });

  it("reference-counts duplicate subscriptions and unsubscribes on the last release", async () => {
    const manager = createManager();
    const first = collect();
    const second = collect();
    const off1 = manager.subscribe(
      { channel: "asset_ticker", assetId: "a1" },
      first.listener,
    );
    await delay(5);
    const socket = FakeSocket.instances[0];
    socket.open();
    socket.receive({ type: "subscribed", channel: "asset_ticker", assetId: "a1" });

    const off2 = manager.subscribe(
      { channel: "asset_ticker", assetId: "a1" },
      second.listener,
    );
    await delay(5);
    // No duplicate subscribe frame; the late joiner gets a replayed ack.
    assert.equal(
      sentFrames(socket).filter((frame) => frame.type === "subscribe").length,
      1,
    );
    assert.ok(
      second.events.some(
        (event) =>
          event.kind === "message" &&
          (event.payload as { type?: string }).type === "subscribed",
      ),
    );

    off1();
    assert.equal(
      sentFrames(socket).filter((frame) => frame.type === "unsubscribe").length,
      0,
    );
    off2();
    assert.equal(
      sentFrames(socket).filter((frame) => frame.type === "unsubscribe").length,
      1,
    );
    // Last subscription gone: the shared socket closes.
    assert.equal(socket.closed.length, 1);
  });

  it("keeps the socket alive while another hook still subscribes", async () => {
    const manager = createManager();
    const ticker = collect();
    const candle = collect();
    const offTicker = manager.subscribe(
      { channel: "asset_ticker", assetId: "a1" },
      ticker.listener,
    );
    manager.subscribe(
      { channel: "asset_candle", assetId: "a1", interval: "5m" },
      candle.listener,
    );
    await delay(5);
    const socket = FakeSocket.instances[0];
    socket.open();
    offTicker();
    assert.equal(socket.closed.length, 0);
    assert.equal(manager.getSubscriptionCount(), 1);
  });

  it("routes ticker and candle messages only to their own subscriptions", async () => {
    const manager = createManager();
    const ticker = collect();
    const candle = collect();
    manager.subscribe({ channel: "asset_ticker", assetId: "a1" }, ticker.listener);
    manager.subscribe(
      { channel: "asset_candle", assetId: "a1", interval: "5m" },
      candle.listener,
    );
    await delay(5);
    const socket = FakeSocket.instances[0];
    socket.open();
    socket.receive({ type: "asset_ticker", assetId: "a1", priceLocal: "1" });
    socket.receive({
      type: "asset_candle",
      assetId: "a1",
      interval: "5m",
      candle: {},
    });
    socket.receive({ type: "asset_candle", assetId: "a1", interval: "15m" });

    const tickerMessages = ticker.events.filter((event) => event.kind === "message");
    const candleMessages = candle.events.filter((event) => event.kind === "message");
    assert.equal(tickerMessages.length, 1);
    assert.equal(
      (tickerMessages[0] as { payload: { type: string } }).payload.type,
      "asset_ticker",
    );
    // The 15m snapshot must not reach the 5m subscription.
    assert.equal(candleMessages.length, 1);
    assert.equal(
      (candleMessages[0] as { payload: { interval: string } }).payload.interval,
      "5m",
    );
  });

  it("restores every active subscription after a reconnect and emits restored", async () => {
    const manager = createManager();
    const ticker = collect();
    const candle = collect();
    manager.subscribe({ channel: "asset_ticker", assetId: "a1" }, ticker.listener);
    manager.subscribe(
      { channel: "asset_candle", assetId: "a1", interval: "5m" },
      candle.listener,
    );
    await delay(5);
    const first = FakeSocket.instances[0];
    first.open();
    first.drop(1006);
    await delay(10);
    assert.equal(FakeSocket.instances.length, 2);
    const second = FakeSocket.instances[1];
    second.open();
    const frames = sentFrames(second);
    assert.equal(frames.filter((frame) => frame.type === "subscribe").length, 2);
    assert.ok(ticker.events.some((event) => event.kind === "restored"));
    assert.ok(candle.events.some((event) => event.kind === "restored"));
  });

  it("stops reconnecting after an auth failure (1008) and reports auth_failed", async () => {
    const manager = createManager();
    const ticker = collect();
    manager.subscribe({ channel: "asset_ticker", assetId: "a1" }, ticker.listener);
    await delay(5);
    const socket = FakeSocket.instances[0];
    socket.open();
    socket.drop(1008);
    await delay(10);
    assert.equal(FakeSocket.instances.length, 1);
    assert.ok(
      ticker.events.some(
        (event) => event.kind === "status" && event.status === "auth_failed",
      ),
    );
  });

  it("treats an UNAUTHORIZED error message as terminal auth failure", async () => {
    const manager = createManager();
    const ticker = collect();
    manager.subscribe({ channel: "asset_ticker", assetId: "a1" }, ticker.listener);
    await delay(5);
    const socket = FakeSocket.instances[0];
    socket.open();
    socket.receive({ type: "error", code: "UNAUTHORIZED" });
    await delay(10);
    assert.equal(FakeSocket.instances.length, 1);
    assert.ok(
      ticker.events.some(
        (event) => event.kind === "status" && event.status === "auth_failed",
      ),
    );
  });

  it("routes channel control messages (resync_required) to the matching subscription", async () => {
    const manager = createManager();
    const candle5m = collect();
    const candle15m = collect();
    manager.subscribe(
      { channel: "asset_candle", assetId: "a1", interval: "5m" },
      candle5m.listener,
    );
    manager.subscribe(
      { channel: "asset_candle", assetId: "a1", interval: "15m" },
      candle15m.listener,
    );
    await delay(5);
    const socket = FakeSocket.instances[0];
    socket.open();
    socket.receive({
      type: "resync_required",
      channel: "asset_candle",
      assetId: "a1",
      interval: "5m",
    });
    const got5m = candle5m.events.filter(
      (event) =>
        event.kind === "message" &&
        (event.payload as { type?: string }).type === "resync_required",
    );
    const got15m = candle15m.events.filter(
      (event) =>
        event.kind === "message" &&
        (event.payload as { type?: string }).type === "resync_required",
    );
    assert.equal(got5m.length, 1);
    assert.equal(got15m.length, 0);
  });

  it("reconnects with a fresh token on demand without dropping subscriptions", async () => {
    let token = "token-1";
    FakeSocket.instances = [];
    const manager = new RealtimeSocketManager("wss://app.example/api/v1/ws", {
      createSocket: (url) => new FakeSocket(url),
      getToken: async () => token,
      reconnectDelaysMs: [1],
    });
    const ticker = collect();
    manager.subscribe({ channel: "asset_ticker", assetId: "a1" }, ticker.listener);
    await delay(5);
    FakeSocket.instances[0].open();
    token = "token-2";
    manager.reconnectWithFreshToken();
    await delay(5);
    assert.equal(FakeSocket.instances.length, 2);
    assert.ok(FakeSocket.instances[1].url.includes("token=token-2"));
    assert.equal(manager.getSubscriptionCount(), 1);
    FakeSocket.instances[1].open();
    assert.equal(
      sentFrames(FakeSocket.instances[1]).filter(
        (frame) => frame.type === "subscribe",
      ).length,
      1,
    );
  });
});

// Diagnostic updates are memory notifications, never additional WS frames.
describe('shared runtime evidence', () => {
  const spec = { channel: 'asset_ticker', assetId: 'a1' } as const;
  it('records connect, close, backoff, restore/re-ACK and last-subscriber teardown', async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 10000 });
    FakeSocket.instances = [];
    const manager = new RealtimeSocketManager('wss://app/api/v1/ws', {
      createSocket: url => new FakeSocket(url), getToken: async () => 'secret-token', reconnectDelaysMs: [1000, 2000],
    });
    const observed = collect();
    const off = manager.subscribe(spec, observed.listener);
    assert.equal(manager.getRuntimeSnapshot().lastTransitionReason, 'initial_connect');
    assert.equal(manager.getStatus(), 'connecting');
    await Promise.resolve();
    const first = FakeSocket.instances[0]; first.open();
    assert.equal(manager.getRuntimeSnapshot().lastConnectedAt, 10000);
    assert.equal(manager.getSubscriptionRuntime(spec)?.subscription.subscriptionSent, true);
    assert.equal(manager.getSubscriptionRuntime(spec)?.subscription.subscriptionAcked, false);
    first.receive({ type: 'subscribed', ...spec });
    const ack = manager.getSubscriptionRuntime(spec)!;
    assert.equal(ack.subscription.acknowledgedAt, 10000);
    t.mock.timers.tick(100);
    const late = collect(); const offLate = manager.subscribe(spec, late.listener);
    assert.equal(manager.getSubscriptionRuntime(spec)?.subscription.acknowledgedAt, 10000, 'replay is not a new ACK');
    assert.equal(first.sent.length, 1);
    first.drop(1006);
    const disconnected = manager.getRuntimeSnapshot();
    assert.equal(disconnected.currentStatus, 'disconnected');
    assert.equal(disconnected.lastTransitionReason, 'socket_closed');
    assert.equal(disconnected.lastCloseCode, 1006);
    assert.equal(disconnected.lastDisconnectedAt, 10100);
    assert.equal(disconnected.reconnectAttempt, 1);
    assert.equal(disconnected.nextReconnectDelayMs, 1000);
    assert.equal(manager.getSubscriptionRuntime(spec)?.subscription.subscriptionAcked, false);
    assert.equal(manager.getSubscriptionRuntime(spec)?.subscription.acknowledgedAt, 10000, 'last good ACK retained');
    t.mock.timers.tick(1000); await Promise.resolve();
    assert.equal(manager.getRuntimeSnapshot().lastTransitionReason, 'reconnect_started');
    const second = FakeSocket.instances[1]; second.open();
    assert.equal(second.sent.length, 1);
    assert.equal(manager.getSubscriptionRuntime(spec)?.subscription.lastRestoredAt, 11100);
    assert.equal(manager.getRuntimeSnapshot().reconnectAttempt, 0);
    second.receive({ type: 'subscribed', ...spec });
    assert.equal(manager.getSubscriptionRuntime(spec)?.subscription.acknowledgedAt, 11100);
    assert.ok(observed.events.some(e => e.kind === 'restored'));
    off(); assert.equal(second.sent.length, 1);
    offLate(); assert.equal(second.sent.length, 2);
    assert.equal(manager.getStatus(), 'idle');
    assert.equal(manager.getRuntimeSnapshot().lastTransitionReason, 'no_subscribers_teardown');
    assert.equal(manager.getRuntimeSnapshot().activeSubscriptionCount, 0);
    assert.equal(manager.getSubscriptionRuntime(spec), null);
    assert.doesNotMatch(JSON.stringify(observed.events.filter(e => e.kind === 'runtime')), /secret-token|wss:|token=/);
  });

  for (const source of ['close', 'auth_failed', 'UNAUTHORIZED']) {
    it(`records ${source} auth failure and stops reconnect`, async (t) => {
      t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 10000 });
      const manager = createManager(); const off = manager.subscribe(spec, () => {});
      await Promise.resolve(); const socket = FakeSocket.instances[0]; socket.open();
      if (source === 'close') socket.drop(1008);
      else socket.receive({ type: source === 'UNAUTHORIZED' ? 'error' : source, code: source, message: 'secret raw reason' });
      const runtime = manager.getRuntimeSnapshot();
      assert.equal(runtime.currentStatus, 'auth_failed');
      assert.equal(runtime.lastTransitionReason, source === 'close' ? 'auth_failed_close' : 'auth_failed_control');
      assert.equal(runtime.authFailureSource, source === 'close' ? 'close_1008' : source === 'UNAUTHORIZED' ? 'unauthorized_control' : 'auth_failed_control');
      assert.equal(runtime.nextReconnectDelayMs, null);
      t.mock.timers.tick(30000); await Promise.resolve();
      assert.equal(FakeSocket.instances.length, 1);
      assert.doesNotMatch(JSON.stringify(runtime), /secret raw/);
      off();
    });
  }

  it('preserves token-loader fallback and socket-create retry with safe reasons', async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 10000 });
    const runtimes: unknown[] = []; let creates = 0;
    const manager = new RealtimeSocketManager('wss://app/api/v1/ws', {
      getToken: async () => { throw new Error('private credential'); },
      createSocket: url => { creates++; if (creates === 1) throw new Error('private URL'); return new FakeSocket(url); },
      reconnectDelaysMs: [1000, 2000],
    });
    const off = manager.subscribe(spec, event => { if (event.kind === 'runtime') runtimes.push(event.runtime); });
    await Promise.resolve();
    assert.equal(manager.getRuntimeSnapshot().lastTransitionReason, 'socket_create_failed');
    assert.equal(manager.getRuntimeSnapshot().lastTokenLoadFailedAt, 10000);
    assert.equal(manager.getRuntimeSnapshot().reconnectAttempt, 1);
    assert.ok(JSON.stringify(runtimes).includes('token_load_failed'));
    assert.doesNotMatch(JSON.stringify(runtimes), /private credential|private URL|wss:/);
    t.mock.timers.tick(1000); await Promise.resolve();
    assert.equal(creates, 2);
    off();
  });

  it('records scoped/unknown subscription errors without secrets or new frames, and isolates throwing listeners', async () => {
    const manager = createManager();
    const badOff = manager.subscribe(spec, () => { throw new Error('bad listener'); });
    const good = collect(); const off = manager.subscribe(spec, good.listener);
    await Promise.resolve(); const socket = FakeSocket.instances[0]; socket.open();
    socket.receive({ type: 'subscription_error', ...spec, code: 'SUBSCRIPTION_LIMIT', message: 'private error' });
    assert.equal(manager.getSubscriptionRuntime(spec)?.subscription.lastSubscriptionErrorCode, 'SUBSCRIPTION_LIMIT');
    assert.equal(manager.getSubscriptionRuntime(spec)?.subscription.lastSubscriptionErrorScope, 'subscription');
    socket.receive({ type: 'error', code: 'SECRET_CREDENTIAL' });
    assert.equal(manager.getSubscriptionRuntime(spec)?.subscription.lastSubscriptionErrorCode, 'not_observed');
    assert.equal(manager.getSubscriptionRuntime(spec)?.subscription.lastSubscriptionErrorScope, 'unscoped_control');
    assert.ok(good.events.some(e => e.kind === 'message'));
    assert.equal(socket.sent.length, 1);
    const copy = manager.getSubscriptionRuntime(spec)!; copy.subscription.subscriptionSent = false;
    assert.equal(manager.getSubscriptionRuntime(spec)?.subscription.subscriptionSent, true);
    badOff(); off();
  });

  it('keeps manual fresh-token restoration and records its cause before opening', async () => {
    const manager = createManager(); const events = collect(); const off = manager.subscribe(spec, events.listener);
    await Promise.resolve(); const first = FakeSocket.instances[0]; first.open();
    manager.reconnectWithFreshToken();
    assert.equal(manager.getRuntimeSnapshot().lastTransitionReason, 'manual_token_refresh');
    assert.ok(manager.getRuntimeSnapshot().lastDisconnectedAt);
    await Promise.resolve(); const second = FakeSocket.instances[1]; second.open();
    assert.equal(second.sent.length, 1);
    assert.ok(events.events.some(e => e.kind === 'restored'));
    assert.equal(first.closed.length, 1);
    off();
  });
});

describe("RealtimeSocketManager renews a refused token once (2026-11-06)", () => {
  function renewing(renew: (refused: string | null) => Promise<string | null>) {
    let token = "expired";
    const asked: Array<string | null> = [];
    FakeSocket.instances = [];
    const manager = new RealtimeSocketManager("wss://app.example/api/v1/ws", {
      createSocket: (url) => new FakeSocket(url),
      getToken: async () => token,
      reconnectDelaysMs: [1],
      renewToken: async (refused) => {
        asked.push(refused);
        const next = await renew(refused);
        if (next) token = next;
        return next;
      },
    });
    const ticker = collect();
    manager.subscribe({ channel: "asset_ticker", assetId: "a1" }, ticker.listener);
    return { manager, ticker, asked };
  }
  const subscribes = (socket: FakeSocket) => sentFrames(socket).filter((frame) => frame.type === "subscribe").length;

  it("a reconnect refused for its stored (expired) token comes back on the renewed one and resubscribes", async () => {
    const h = renewing(async () => "fresh");
    await delay(5);
    FakeSocket.instances[0].open();
    FakeSocket.instances[0].drop(1008);
    await delay(10);
    assert.deepEqual(h.asked, ["expired"]);
    assert.equal(FakeSocket.instances.length, 2);
    assert.ok(FakeSocket.instances[1].url.includes("token=fresh"));
    FakeSocket.instances[1].open();
    assert.equal(subscribes(FakeSocket.instances[1]), 1);
    assert.equal(h.manager.getStatus(), "connected");
  });

  it("no newer token (signed out, refresh without a verdict): it stays auth_failed as before", async () => {
    const h = renewing(async () => null);
    await delay(5);
    FakeSocket.instances[0].open();
    FakeSocket.instances[0].receive({ type: "error", code: "UNAUTHORIZED" });
    await delay(10);
    assert.equal(FakeSocket.instances.length, 1);
    assert.equal(h.manager.getStatus(), "auth_failed");
  });

  it("a renewed token refused too is not renewed again (no refresh loop)", async () => {
    let next = 0;
    const h = renewing(async () => `fresh-${++next}`);
    await delay(5);
    FakeSocket.instances[0].open();
    FakeSocket.instances[0].drop(1008);
    await delay(10);
    FakeSocket.instances[1].open();
    FakeSocket.instances[1].drop(1008);
    await delay(10);
    assert.deepEqual(h.asked, ["expired"]);
    assert.equal(FakeSocket.instances.length, 2);
    assert.equal(h.manager.getStatus(), "auth_failed");
  });

  it("once a subscription was accepted, a later refusal renews again", async () => {
    let next = 0;
    const h = renewing(async () => `fresh-${++next}`);
    await delay(5);
    FakeSocket.instances[0].open();
    FakeSocket.instances[0].drop(1008);
    await delay(10);
    FakeSocket.instances[1].open();
    FakeSocket.instances[1].receive({ type: "subscribed", channel: "asset_ticker", assetId: "a1" });
    FakeSocket.instances[1].drop(1008);
    await delay(10);
    assert.deepEqual(h.asked, ["expired", "fresh-1"]);
    assert.equal(FakeSocket.instances.length, 3);
    assert.ok(FakeSocket.instances[2].url.includes("token=fresh-2"));
  });
});

describe("RealtimeSocketManager: friend league rooms", () => {
  const messages = (events: RealtimeSubscriptionEvent[]) =>
    events.flatMap((event) => (event.kind === "message" ? [event.payload.type] : []));
  const turn = () => new Promise((done) => setImmediate(done));

  it("a room hears only its own league, prices hear nothing of it", async () => {
    const manager = createManager();
    const first = collect(); const second = collect(); const price = collect();
    const offFirst = manager.subscribe({ channel: "friend_league", leagueId: "league-1" }, first.listener);
    const offSecond = manager.subscribe({ channel: "friend_league", leagueId: "league-2" }, second.listener);
    const offPrice = manager.subscribe({ channel: "asset_ticker", assetId: "a1" }, price.listener);
    await delay(5); const [socket] = FakeSocket.instances; socket.open();
    assert.equal(FakeSocket.instances.length, 1, "the app's one socket carries the chat too");
    assert.deepEqual(
      sentFrames(socket).filter((frame) => frame.channel === "friend_league"),
      [{ type: "subscribe", channel: "friend_league", leagueId: "league-1" }, { type: "subscribe", channel: "friend_league", leagueId: "league-2" }],
    );
    socket.receive({ type: "subscribed", channel: "friend_league", leagueId: "league-1", lastSeq: 4 });
    socket.receive({ type: "friend_league_messages", leagueId: "league-1", after: 4, upTo: 5, messages: [] });
    socket.receive({ type: "friend_league_updated", leagueId: "league-2" });
    // A frame that names no league, or one nobody listens to, reaches nobody.
    socket.receive({ type: "friend_league_messages", after: 5, upTo: 6, messages: [] });
    socket.receive({ type: "friend_league_messages", leagueId: "league-9", after: 0, upTo: 1, messages: [] });
    assert.deepEqual(messages(first.events), ["subscribed", "friend_league_messages"]);
    assert.deepEqual(messages(second.events), ["friend_league_updated"]);
    assert.deepEqual(messages(price.events), []);
    offFirst();
    assert.deepEqual(sentFrames(socket).at(-1), { type: "unsubscribe", channel: "friend_league", leagueId: "league-1" });
    offSecond(); offPrice();
  });

  it("asks again while the server has not answered, and stops once it has", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const manager = createManager();
    const off = manager.subscribe({ channel: "friend_league", leagueId: "league-1" }, () => {});
    const offPrice = manager.subscribe({ channel: "asset_ticker", assetId: "a1" }, () => {});
    await turn(); const [socket] = FakeSocket.instances; socket.open();
    const asked = (channel: string) => sentFrames(socket).filter((frame) => frame.type === "subscribe" && frame.channel === channel).length;
    assert.equal(asked("friend_league"), 1);
    t.mock.timers.tick(2000); assert.equal(asked("friend_league"), 2);
    t.mock.timers.tick(5000); assert.equal(asked("friend_league"), 3);
    socket.receive({ type: "subscribed", channel: "friend_league", leagueId: "league-1", lastSeq: 0 });
    t.mock.timers.tick(60_000); assert.equal(asked("friend_league"), 3);
    assert.equal(asked("asset_ticker"), 1, "the price channels are asked once, as before");
    off(); offPrice();
  });

  it("a room left or a socket lost asks no more; a new socket asks for every room again", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const manager = createManager();
    const kept = collect();
    const offLeft = manager.subscribe({ channel: "friend_league", leagueId: "league-1" }, () => {});
    const offKept = manager.subscribe({ channel: "friend_league", leagueId: "league-2" }, kept.listener);
    await turn(); const [first] = FakeSocket.instances; first.open();
    offLeft();
    first.receive({ type: "subscribed", channel: "friend_league", leagueId: "league-2", lastSeq: 3 });
    const before = first.sent.length;
    t.mock.timers.tick(60_000);
    assert.equal(first.sent.length, before);
    first.drop(); t.mock.timers.tick(1); await turn(); await turn();
    const second = FakeSocket.instances[1]; second.open();
    assert.deepEqual(sentFrames(second), [{ type: "subscribe", channel: "friend_league", leagueId: "league-2" }]);
    assert.equal(kept.events.some((event) => event.kind === "status" && event.status === "reconnecting"), true);
    offKept();
  });
});
