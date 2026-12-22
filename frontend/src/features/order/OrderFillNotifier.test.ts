import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it, mock } from 'node:test';
const require = createRequire(import.meta.url);
const { interactionHarness, React } = require('../../../test/interactionTestHarness.cjs');
const { create, act } = require('react-test-renderer');
const { QueryClient, QueryClientProvider } = require('@tanstack/react-query');
const fillEvents = require('./fillEvents.ts');
// The same guard module instance the notifier loads (native require cache).
const questGuard = require('../quest/questNavigationGuard.ts');
const tracker = require('./fillTracker.ts');

type Row = Record<string, unknown>;
const asset = { id: 'samsung', name: '삼성전자', symbol: '005930' };
const submitted = (orderId: string) => ({ orderId, side: 'buy', orderType: 'limit', status: 'submitted', quantity: '3.000000', asset });
const executed = (orderId: string, extra: Row = {}) => ({ ...submitted(orderId), status: 'executed', executedAt: '2026-10-13T06:40:00.000Z', ...extra });
const seasonAccount = { id: 'season', mode: 'season', status: 'active', season: { seasonStatus: 'active' } };

function notifierHarness() {
  const ui = interactionHarness('android');
  const h: any = {
    accounts: [{ id: 'general', mode: 'general', status: 'active', season: null }, seasonAccount],
    pending: { general: [], season: [] } as Record<string, Row[]>,
    watches: { general: [], season: [] } as Record<string, Row[]>,
    sellWatches: { general: [], season: [] } as Record<string, Row[]>,
    sellEnabled: true,
    sellDetails: {} as Record<string, Row>,
    watchEnabled: true,
    details: {} as Record<string, Row>,
    watchDetails: {} as Record<string, Row>,
    reads: [] as string[],
    navigation: [] as unknown[],
    announcements: [] as string[],
    generation: 1,
    // 발동·체결 알림 feed: what the server lists after a cursor, per account.
    events: { general: [], season: [] } as Record<string, Row[]>,
    eventTotal: {} as Record<string, number>,
    eventReads: [] as Array<[string, string | null]>,
    eventErrors: { general: [], season: [] } as Record<string, unknown[]>,
    serverTime: '2026-11-05T01:00:00.000Z',
    cursors: new Map<string, unknown>(),
    ui,
  };
  ui.native.AppState = { currentState: 'active', addEventListener: (_: string, fn: (s: string) => void) => { h.appState = fn; return { remove() {} }; } };
  ui.native.AccessibilityInfo = { announceForAccessibility: (message: string) => h.announcements.push(message) };
  const page = (rows: Row[], tradingAccountId: string) => ({ state: 'available', tradingAccountId, orders: rows,
    pagination: { limit: 100, offset: 0, total: rows.length, returned: rows.length, nextOffset: null } });
  const Notifier = ui.load('src/features/order/OrderFillNotifier.tsx', {
    '../tradingAccount/TradingAccountContext': { useTradingAccount: () => ({ accounts: h.accounts }) },
    '../tradingAccount/accountDisplay': { getAccountDisplay: (account: Row) => ({ title: account.id === 'season' ? '시즌 계정' : '일반모드' }) },
    '../tradingAccount/api': {
      getPendingOrderEvents: async (id: string, after: string | null) => {
        h.eventReads.push([id, after]);
        const failure = h.eventErrors[id]?.shift();
        if (failure) throw failure;
        const events = after ? h.events[id] ?? [] : [];
        return { tradingAccountId: id, serverTime: h.serverTime, events, total: h.eventTotal[id] ?? events.length };
      },
      getTradingAccountOrders: async (id: string) => { h.reads.push(`orders:${id}`); return page(h.pending[id], id); },
      getTradingAccountOrder: async (id: string, orderId: string) => {
        h.reads.push(`detail:${id}:${orderId}`);
        if (h.detailGate) await h.detailGate;
        if (h.detailError) throw h.detailError;
        const order = h.details[`${id}:${orderId}`];
        if (!order) throw new Error('network');
        return { order, execution: { state: order.status } };
      },
    },
    '../conditional/conditionalBuyApi': {
      getConditionalBuyOrders: async (id: string) => {
        h.reads.push(`watches:${id}`);
        return { tradingAccountId: id, capabilities: { enabled: h.watchEnabled }, conditionalOrders: h.watches[id],
          pagination: { limit: 100, offset: 0, total: h.watches[id].length, returned: h.watches[id].length, nextOffset: null } };
      },
      getConditionalBuyOrder: async (id: string, watchId: string) => {
        h.reads.push(`watch:${id}:${watchId}`);
        if (!h.watchDetails[`${id}:${watchId}`]) throw new Error('network');
        return { tradingAccountId: id, conditionalOrder: h.watchDetails[`${id}:${watchId}`], duplicate: false };
      },
    },
    '../conditional/conditionalSellApi': {
      getConditionalSellOrders: async (id: string) => {
        h.reads.push(`sell-watches:${id}`);
        return { tradingAccountId: id, capabilities: { enabled: h.sellEnabled }, conditionalOrders: h.sellWatches[id],
          pagination: { limit: 100, offset: 0, total: h.sellWatches[id].length, returned: h.sellWatches[id].length, nextOffset: null } };
      },
      getConditionalSellOrder: async (id: string, watchId: string) => {
        h.reads.push(`sell-watch:${id}:${watchId}`);
        if (!h.sellDetails[`${id}:${watchId}`]) throw new Error('network');
        return { tradingAccountId: id, conditionalOrder: h.sellDetails[`${id}:${watchId}`], duplicate: false };
      },
    },
    '../../services/api/sessionOwnership': { getSessionGeneration: () => h.generation, isCurrentSession: (owner: number) => owner === h.generation },
    './pendingEventStorage': {
      readPendingEventCursor: async (id: string) => h.cursors.get(id) ?? null,
      writePendingEventCursor: async (id: string, cursor: unknown) => { h.cursors.set(id, cursor); },
    },
    '../../app/navigation/navigationRef': { rootNavigationRef: { isReady: () => h.navReady !== false, navigate: (...args: unknown[]) => h.navigation.push(args) } },
    'react-native-safe-area-context': { SafeAreaInsetsContext: React.createContext(null), initialWindowMetrics: { insets: { top: 30, bottom: 0, left: 0, right: 0 } } },
  }).default;
  h.client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const element = () => React.createElement(QueryClientProvider, { client: h.client }, React.createElement(Notifier));
  h.mount = async () => { await act(async () => { h.renderer = create(element()); }); await h.settle(); };
  h.update = async () => { await act(async () => { h.renderer.update(element()); }); await h.settle(); };
  h.settle = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
  h.refresh = async () => { await act(async () => { await h.client.refetchQueries(); }); await h.settle(); };
  h.banner = () => h.renderer.root.findAll((node: any) => node.props.testID === 'order-fill-banner-title' && typeof node.type === 'string')
    .map((node: any) => [node.props.children].flat().join(''));
  h.detail = () => h.renderer.root.findAll((node: any) => node.props.testID === 'order-fill-banner-detail' && typeof node.type === 'string')
    .map((node: any) => [node.props.children].flat().join(''));
  h.finishAnimations = async () => act(async () => { ui.animations.splice(0).forEach((animation: any) => animation.finish()); });
  h.pressHistory = async () => act(async () => h.renderer.root.findAll((node: any) => node.props.testID === 'order-fill-banner-history' && typeof node.type === 'string')[0].props.onPress());
  h.notOpened = () => h.renderer.root.findAll((node: any) => node.props.testID === 'order-fill-banner-not-opened' && typeof node.type === 'string')
    .map((node: any) => [node.props.children].flat().join(''));
  h.detailReads = (orderId: string) => h.reads.filter((read: string) => read.endsWith(`:${orderId}`) && read.startsWith('detail:')).length;
  // Background and back: the app's own re-sync point.
  h.foreground = async () => { await act(async () => h.appState('background')); await h.settle(); await act(async () => h.appState('active')); await h.settle(); };
  h.close = async () => { await act(async () => h.renderer.unmount()); h.client.clear(); };
  return h;
}

describe('real-fill banner', () => {
  it('ignores past fills and open orders at first read, then announces a later execution once', async (t) => {
    const h = notifierHarness();
    h.pending.general = [submitted('o1')];
    await h.mount(); t.after(h.close);
    assert.deepEqual(h.banner(), []);
    h.pending.general = [];
    h.details['general:o1'] = executed('o1');
    await h.refresh();
    assert.deepEqual(h.banner(), ['삼성전자 매수 체결 완료']);
    assert.deepEqual(h.detail(), ['일반모드 · 체결 수량 3']);
    assert.deepEqual(h.announcements, ['삼성전자 매수 체결 완료. 일반모드 · 체결 수량 3']);
    const detailReads = h.reads.filter((read: string) => read.startsWith('detail:')).length;
    await h.refresh();
    await h.update();
    assert.equal(h.reads.filter((read: string) => read.startsWith('detail:')).length, detailReads, 'no re-resolve on refetch/re-render');
    assert.equal(h.banner().length, 1);
  });

  it('finds an old limit order among many open ones (complete set, not a first page)', async (t) => {
    const h = notifierHarness();
    h.pending.general = Array.from({ length: 60 }, (_, i) => submitted(`o${i}`));
    await h.mount(); t.after(h.close);
    h.pending.general = h.pending.general.slice(1);
    h.details['general:o0'] = executed('o0');
    await h.refresh();
    assert.deepEqual(h.banner(), ['삼성전자 매수 체결 완료']);
    assert.deepEqual(h.reads.filter((read: string) => read.startsWith('detail:')), ['detail:general:o0']);
  });

  it('stays silent for a cancel, a LOC that closed above the limit or expired, and an unreadable result', async (t) => {
    const h = notifierHarness();
    h.pending.general = [submitted('c1'), submitted('loc-unfilled'), submitted('loc-expired'), submitted('unknown')];
    await h.mount(); t.after(h.close);
    h.pending.general = [];
    h.details['general:c1'] = { ...submitted('c1'), status: 'canceled', cancelReason: 'user_canceled' };
    h.details['general:loc-unfilled'] = { ...submitted('loc-unfilled'), status: 'canceled', limitOnClose: { status: 'unfilled' } };
    h.details['general:loc-expired'] = { ...submitted('loc-expired'), status: 'canceled', limitOnClose: { status: 'expired' } };
    await h.refresh();
    assert.deepEqual(h.banner(), []);
  });

  it('says LOC for a confirmed close fill', async (t) => {
    const h = notifierHarness();
    h.pending.general = [submitted('loc-1')];
    await h.mount(); t.after(h.close);
    h.pending.general = [];
    h.details['general:loc-1'] = executed('loc-1', { limitOnClose: { status: 'filled', closePrice: '69000' } });
    await h.refresh();
    assert.deepEqual(h.banner(), ['삼성전자 LOC 매수 체결 완료']);
  });

  it('follows a Conditional BUY to its linked order: triggered is silent, the order fill is announced', async (t) => {
    const h = notifierHarness();
    h.watches.general = [{ id: 'w1', state: 'watching' }, { id: 'w2', state: 'watching' }];
    await h.mount(); t.after(h.close);
    // w1 triggered (still live): nothing. w2 left the live list: its order executed.
    h.watches.general = [{ id: 'w1', state: 'triggered' }];
    h.watchDetails['general:w2'] = { id: 'w2', state: 'filled', order: { orderId: 'o-c', status: 'executed' } };
    h.details['general:o-c'] = executed('o-c', { orderType: 'market' });
    await h.refresh();
    assert.deepEqual(h.banner(), ['삼성전자 매수 체결 완료']);
    assert.deepEqual(h.detail(), ['일반모드 · 조건주문 · 체결 수량 3']);
    assert.equal(h.reads.includes('watch:general:w1'), false);
  });

  it('a watch that placed a limit order is announced only when that order fills', async (t) => {
    const h = notifierHarness();
    h.watches.general = [{ id: 'w3', state: 'watching' }];
    await h.mount(); t.after(h.close);
    h.watches.general = [];
    h.watchDetails['general:w3'] = { id: 'w3', state: 'order_pending', order: { orderId: 'o-l', status: 'submitted' } };
    h.pending.general = [submitted('o-l')];
    await h.refresh();
    assert.deepEqual(h.banner(), []);
    h.pending.general = [];
    h.details['general:o-l'] = executed('o-l');
    await h.refresh();
    assert.deepEqual(h.detail(), ['일반모드 · 조건주문 · 체결 수량 3']);
  });

  it("opens the history of the order's own account, not the selected one", async (t) => {
    const h = notifierHarness();
    h.pending.season = [submitted('s1')];
    await h.mount(); t.after(h.close);
    h.pending.season = [];
    h.details['season:s1'] = executed('s1', { side: 'sell' });
    await h.refresh();
    assert.deepEqual(h.banner(), ['삼성전자 매도 체결 완료']);
    assert.deepEqual(h.detail(), ['시즌 계정 · 체결 수량 3']);
    await act(async () => h.renderer.root.findAll((node: any) => node.props.testID === 'order-fill-banner-history' && typeof node.type === 'string')[0].props.onPress());
    assert.deepEqual(h.navigation, [['TradeHistory', { accountId: 'season' }]]);
    await h.finishAnimations();
    assert.deepEqual(h.banner(), [], 'the banner leaves after the action');
  });

  it('shows several fills one at a time', async (t) => {
    const h = notifierHarness();
    h.pending.general = [submitted('a'), submitted('b')];
    await h.mount(); t.after(h.close);
    h.pending.general = [];
    h.details['general:a'] = executed('a');
    h.details['general:b'] = executed('b', { side: 'sell' });
    await h.refresh();
    assert.equal(h.banner().length, 1);
    const first = h.banner()[0];
    await act(async () => h.renderer.root.findAll((node: any) => node.props.testID === 'order-fill-banner-history' && typeof node.type === 'string')[0].props.onPress());
    await h.finishAnimations();
    assert.equal(h.banner().length, 1);
    assert.notEqual(h.banner()[0], first);
  });

  it("accepts hand-offs only for the signed-in user's accounts and drops everything on a session change", async (t) => {
    const h = notifierHarness();
    await h.mount(); t.after(h.close);
    await act(async () => fillEvents.emitOrderFillEvent({ kind: 'filled', accountId: 'someone-else', order: executed('x1') }));
    assert.deepEqual(h.banner(), []);
    await act(async () => fillEvents.emitOrderFillEvent({ kind: 'filled', accountId: 'general', order: executed('x2') }));
    await act(async () => fillEvents.emitOrderFillEvent({ kind: 'filled', accountId: 'general', order: executed('x2') }));
    assert.equal(h.banner().length, 1, 'a repeated hand-off is the same fill');
    h.generation += 1;
    h.accounts = [];
    await h.update();
    assert.deepEqual(h.banner(), [], "a new session never shows the previous user's fill");
  });

  it('shows a foreground liquidation once, after a fill already on screen, and opens its liquidation history', async (t) => {
    const h = notifierHarness();
    await h.mount(); t.after(h.close);
    const liquidation = (accountId: string, liquidationId: string) => fillEvents.emitOrderFillEvent({
      kind: 'liquidation', accountId, liquidationId, title: '선물 강제청산', detail: '일반모드 · BTC 롱 포지션이 강제청산되었어요.',
    });
    await act(async () => liquidation('someone-else', 'liq-x'));
    assert.deepEqual(h.banner(), [], 'an account this session does not watch is ignored');
    await act(async () => fillEvents.emitOrderFillEvent({ kind: 'filled', accountId: 'general', order: executed('x9') }));
    await act(async () => liquidation('general', 'liq-1'));
    await act(async () => liquidation('general', 'liq-1'));
    // One banner at a time: the fill first, the liquidation queued behind it.
    assert.deepEqual(h.banner(), ['삼성전자 매수 체결 완료']);
    await h.pressHistory();
    await h.finishAnimations();
    assert.deepEqual(h.banner(), ['선물 강제청산']);
    assert.deepEqual(h.detail(), ['일반모드 · BTC 롱 포지션이 강제청산되었어요.']);
    await h.pressHistory();
    const [name, params] = h.navigation.at(-1);
    assert.equal(name, 'TradeHistory');
    assert.deepEqual({ ...params, pushAt: undefined }, { accountId: 'general', market: 'futures', futuresView: 'liquidations', pushAt: undefined });
    assert.equal(typeof params.pushAt, 'number', 'an open history selects the liquidation view again');
    await h.finishAnimations();
    assert.deepEqual(h.banner(), [], 'the repeated delivery of the same liquidation is not shown again');
    await act(async () => liquidation('general', 'liq-1'));
    assert.deepEqual(h.banner(), [], 'nor later');
  });

  it('pauses reads in the background and re-reads on return', async (t) => {
    const h = notifierHarness();
    h.pending.general = [submitted('o1')];
    await h.mount(); t.after(h.close);
    await act(async () => h.appState('background'));
    await h.settle();
    h.pending.general = [];
    h.details['general:o1'] = executed('o1');
    const before = h.reads.length;
    await h.settle();
    assert.equal(h.reads.length, before);
    await act(async () => h.appState('active'));
    await h.settle();
    assert.deepEqual(h.banner(), ['삼성전자 매수 체결 완료']);
  });
});

describe('발동·체결 알림 (the server event feed)', () => {
  const at = '2026-11-05T00:59:00.000Z';
  const spotFill = (orderId: string, extra: Row = {}) => ({ key: `fill:spot_order:${orderId}`, type: 'fill', market: 'spot', origin: 'limit', side: 'buy',
    direction: null, asset: { ...asset, market: 'KRX' }, quantity: '3.00000000', price: '70000.00000000', currencyCode: 'KRW', executionType: null, at, visibleAt: at, ...extra });
  const trigger = (id: string, extra: Row = {}) => ({ key: `trigger:conditional_buy:${id}`, type: 'trigger', market: 'spot', origin: 'condition', side: 'buy',
    direction: null, asset: { ...asset, market: 'KRX' }, quantity: null, price: '70000.00000000', currencyCode: 'KRW', executionType: 'limit', at, visibleAt: at, ...extra });
  const btc = { id: 'btc', symbol: 'BTCUSDT', name: 'Bitcoin', market: 'BINANCE' };
  const futuresFill = (id: string) => ({ key: `fill:futures_execution:${id}`, type: 'fill', market: 'futures', origin: 'futures_condition', side: null,
    direction: 'short', asset: btc, quantity: '0.01000000', price: '68000.00000000', currencyCode: 'USD', executionType: null, at, visibleAt: at });
  const stored = (cursor = '2026-11-05T00:50:00.000Z', seen: string[] = []) => ({ cursor, seen });

  it('a first read on this device only sets the cursor; what happens next is announced, a met condition never as 체결', async (t) => {
    const h = notifierHarness();
    h.events.general = [spotFill('old')];
    await h.mount(); t.after(h.close);
    assert.deepEqual(h.eventReads.filter(([id]: [string]) => id === 'general'), [['general', null]], 'no cursor: nothing is asked for');
    assert.deepEqual(h.banner(), [], 'no history replay on a fresh start');
    assert.deepEqual(h.cursors.get('general'), stored(h.serverTime));
    h.events.general = [trigger('c1')];
    h.serverTime = '2026-11-05T01:00:30.000Z';
    await h.refresh();
    assert.deepEqual(h.eventReads.at(-2), ['general', '2026-11-05T01:00:00.000Z']);
    assert.deepEqual(h.banner(), ['삼성전자 조건주문 매수 조건 충족']);
    assert.deepEqual(h.detail(), ['일반모드 · 감시가격 70000 도달 · 처리 결과는 거래 내역에서 확인할 수 있어요']);
    assert.doesNotMatch(`${h.banner()}${h.detail()}`, /체결/);
    // Its order later fills: that is the second, distinct notice.
    h.events.general = [trigger('c1'), spotFill('c1-order', { origin: 'condition' })];
    await h.refresh();
    await h.pressHistory();
    assert.deepEqual(h.navigation.at(-1), ['TradeHistory', { accountId: 'general' }]);
    await h.finishAnimations();
    assert.deepEqual(h.banner(), ['삼성전자 매수 체결 완료']);
    assert.deepEqual(h.detail(), ['일반모드 · 조건주문 · 체결 수량 3']);
    await h.pressHistory(); await h.finishAnimations();
    await h.refresh();
    assert.deepEqual(h.banner(), [], 'the look-back sends both again: neither is shown twice');
  });

  it('reopening shows what happened while the app was closed, once, and a fill the order reads found is not repeated', async (t) => {
    const h = notifierHarness();
    h.cursors.set('general', stored('2026-11-05T00:50:00.000Z', ['trigger:conditional_buy:seen']));
    h.pending.general = [submitted('o1')];
    h.events.general = [trigger('seen'), spotFill('closed-fill')];
    await h.mount(); t.after(h.close);
    assert.deepEqual(h.eventReads.filter(([id]: [string]) => id === 'general'), [['general', '2026-11-05T00:50:00.000Z']]);
    assert.deepEqual(h.banner(), ['삼성전자 매수 체결 완료']);
    assert.deepEqual((h.cursors.get('general') as { seen: string[] }).seen, ['trigger:conditional_buy:seen', 'fill:spot_order:closed-fill']);
    await h.pressHistory(); await h.finishAnimations();
    // o1 fills now: the order reads announce it first, the feed then lists the same order.
    h.pending.general = [];
    h.details['general:o1'] = executed('o1');
    await h.refresh();
    assert.deepEqual(h.banner(), ['삼성전자 매수 체결 완료']);
    h.events.general = [spotFill('o1')];
    await h.pressHistory(); await h.finishAnimations();
    await h.refresh();
    assert.deepEqual(h.banner(), [], 'one notice per order between the feed and the order reads');
  });

  it("a Futures fill names the account it belongs to and opens that account's Futures executions", async (t) => {
    const h = notifierHarness();
    h.cursors.set('season', stored());
    h.events.season = [futuresFill('e1')];
    await h.mount(); t.after(h.close);
    assert.deepEqual(h.banner(), ['Bitcoin 숏 진입 체결 완료']);
    assert.deepEqual(h.detail(), ['시즌 계정 · 선물 조건주문 · 체결 수량 0.01']);
    assert.deepEqual(h.eventReads.filter(([id]: [string]) => id === 'general'), [['general', null]], "the other account's feed is its own");
    await h.pressHistory();
    const [name, params] = h.navigation.at(-1);
    assert.equal(name, 'TradeHistory');
    assert.deepEqual({ ...params, pushAt: undefined }, { accountId: 'season', market: 'futures', futuresView: 'executions', pushAt: undefined });
  });

  it('a cursor the server refuses is dropped without replaying; a failed read keeps the cursor for the next one', async (t) => {
    const h = notifierHarness();
    h.cursors.set('general', stored());
    h.eventErrors.general = [{ response: { status: 400, data: { error: { code: 'INVALID_EVENT_CURSOR', message: 'bad cursor' } } } }];
    h.events.general = [spotFill('would-replay')];
    await h.mount(); t.after(h.close);
    assert.deepEqual(h.eventReads.filter(([id]: [string]) => id === 'general'), [['general', '2026-11-05T00:50:00.000Z'], ['general', null]]);
    assert.deepEqual(h.banner(), []);
    assert.deepEqual(h.cursors.get('general'), stored(h.serverTime));
    // An unknown failure (no response, retried once) changes nothing: the next read uses the same cursor.
    h.events.general = [];
    h.eventErrors.general = [new Error('Network Error'), new Error('Network Error')];
    const cursor = h.serverTime;
    h.serverTime = '2026-11-05T01:01:00.000Z';
    await h.refresh();
    assert.deepEqual(h.cursors.get('general'), stored(cursor));
    assert.deepEqual(h.banner(), []);
    await h.refresh();
    assert.deepEqual(h.eventReads.filter(([id]: [string]) => id === 'general').at(-1), ['general', cursor]);
    assert.deepEqual(h.cursors.get('general'), stored(h.serverTime));
  });

  it('reads nothing in the background; back in the foreground it catches up at once', async (t) => {
    const h = notifierHarness();
    h.cursors.set('general', stored());
    await h.mount(); t.after(h.close);
    await act(async () => h.appState('background'));
    await h.settle();
    const before = h.eventReads.length;
    h.events.general = [spotFill('while-away', { origin: 'loc', side: 'sell' })];
    await h.settle();
    assert.equal(h.eventReads.length, before);
    await act(async () => h.appState('active'));
    await h.settle();
    assert.equal(h.eventReads.length > before, true);
    assert.deepEqual(h.banner(), ['삼성전자 LOC 매도 체결 완료']);
  });

  it('many at once are one banner at a time; the count of the rest never calls a condition 체결', async (t) => {
    const h = notifierHarness();
    h.cursors.set('general', stored());
    h.events.general = [spotFill('a'), spotFill('b'), spotFill('c'), trigger('t1')];
    h.eventTotal.general = 54;
    await h.mount(); t.after(h.close);
    assert.equal(h.banner().length, 1);
    for (let i = 0; i < 2; i += 1) { await h.pressHistory(); await h.finishAnimations(); }
    assert.deepEqual(h.banner(), ['삼성전자 매수 체결 완료']);
    assert.match(h.detail()[0], /외 51건$/);
  });
});

describe('unresolved fill reads (detail read failures)', () => {
  it('a real fill whose detail read keeps failing is not forgotten: it is announced once the server answers', async (t) => {
    const h = notifierHarness();
    h.pending.general = [submitted('o1')];
    await h.mount(); t.after(h.close);
    h.pending.general = [];
    // The order executed, but its detail read fails: unknown, not a cancel.
    await h.refresh();
    assert.equal(h.detailReads('o1'), 1);
    assert.deepEqual(h.banner(), []);
    // List re-reads do not hammer the detail read before its backoff.
    await h.refresh();
    await h.refresh();
    assert.equal(h.detailReads('o1'), 1);
    // Three more failed checks (past the old 3-attempt bound) at re-sync points.
    for (const expected of [2, 3, 4]) {
      await h.foreground();
      assert.equal(h.detailReads('o1'), expected);
      assert.deepEqual(h.banner(), []);
    }
    h.details['general:o1'] = executed('o1');
    await h.foreground();
    assert.deepEqual(h.banner(), ['삼성전자 매수 체결 완료']);
    await h.foreground();
    await h.refresh();
    assert.equal(h.detailReads('o1'), 5, 'answered: never read again');
    assert.equal(h.banner().length, 1);
  });

  it('retries on its own foreground backoff timer, and never in the background', async (t) => {
    mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-13T06:00:00.000Z') });
    const realSetTimeout = globalThis.setTimeout;
    const scheduled: Array<{ fn: () => void; ms: number }> = [];
    globalThis.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => {
      if ((ms ?? 0) === tracker.FILL_RETRY_BASE_MS || (ms ?? 0) === 2 * tracker.FILL_RETRY_BASE_MS) {
        scheduled.push({ fn, ms: ms ?? 0 });
        return 0;
      }
      return realSetTimeout(fn, ms, ...rest);
    }) as typeof setTimeout;
    t.after(() => { globalThis.setTimeout = realSetTimeout; mock.timers.reset(); });
    const h = notifierHarness();
    h.pending.general = [submitted('o1')];
    await h.mount(); t.after(h.close);
    h.pending.general = [];
    // The mocked clock is frozen: move it so the re-read is a new read.
    mock.timers.tick(10);
    await h.refresh();
    assert.equal(h.detailReads('o1'), 1);
    assert.deepEqual(scheduled.map((entry) => entry.ms), [tracker.FILL_RETRY_BASE_MS], 'one timer, 15 s');
    mock.timers.tick(tracker.FILL_RETRY_BASE_MS);
    await act(async () => scheduled.shift()!.fn());
    await h.settle();
    assert.equal(h.detailReads('o1'), 2);
    assert.deepEqual(scheduled.map((entry) => entry.ms), [2 * tracker.FILL_RETRY_BASE_MS], 'backs off to 30 s');
    // In the background the timer is cleared and nothing is read.
    await act(async () => h.appState('background'));
    await h.settle();
    const before = h.reads.length;
    mock.timers.tick(10 * tracker.FILL_RETRY_BASE_MS);
    await h.settle();
    assert.equal(h.reads.length, before);
    h.details['general:o1'] = executed('o1');
    await act(async () => h.appState('active'));
    await h.settle();
    assert.deepEqual(h.banner(), ['삼성전자 매수 체결 완료']);
    assert.equal(h.detailReads('o1'), 3);
  });

  it('one detail read at a time per order, so one announcement', async (t) => {
    const h = notifierHarness();
    h.pending.general = [submitted('o1')];
    await h.mount(); t.after(h.close);
    h.pending.general = [];
    await h.refresh();
    let release!: () => void;
    h.detailGate = new Promise<void>((resolve) => { release = resolve; });
    h.details['general:o1'] = executed('o1');
    await act(async () => h.appState('background'));
    await act(async () => h.appState('active'));
    await act(async () => h.appState('background'));
    await act(async () => h.appState('active'));
    await h.settle();
    assert.equal(h.detailReads('o1'), 2, 'the second wake found the read still running');
    h.detailGate = null;
    await act(async () => release());
    await h.settle();
    assert.deepEqual(h.banner(), ['삼성전자 매수 체결 완료']);
  });

  it('a definite refusal (404) stops asking and announces nothing', async (t) => {
    const h = notifierHarness();
    h.pending.general = [submitted('o1')];
    await h.mount(); t.after(h.close);
    h.pending.general = [];
    h.detailError = { isAxiosError: true, response: { status: 404, data: { error: { code: 'ORDER_NOT_FOUND' } } } };
    await h.refresh();
    h.detailError = null;
    h.details['general:o1'] = executed('o1');
    await h.foreground();
    assert.equal(h.detailReads('o1'), 1);
    assert.deepEqual(h.banner(), []);
  });

  it('a failed watch read is kept too; its linked order fill is announced as conditional', async (t) => {
    const h = notifierHarness();
    h.watches.general = [{ id: 'w1', state: 'watching' }];
    await h.mount(); t.after(h.close);
    h.watches.general = [];
    await h.refresh();
    assert.equal(h.reads.filter((read: string) => read === 'watch:general:w1').length, 1);
    h.watchDetails['general:w1'] = { id: 'w1', state: 'filled', order: { orderId: 'o-c', status: 'executed' } };
    h.details['general:o-c'] = executed('o-c', { orderType: 'market' });
    await h.foreground();
    assert.deepEqual(h.banner(), ['삼성전자 매수 체결 완료']);
    assert.deepEqual(h.detail(), ['일반모드 · 조건주문 · 체결 수량 3']);
  });

  it('watching and triggered stay silent even when re-checked', async (t) => {
    const h = notifierHarness();
    h.watches.general = [{ id: 'w1', state: 'watching' }];
    await h.mount(); t.after(h.close);
    h.watches.general = [];
    await h.refresh();
    h.watchDetails['general:w1'] = { id: 'w1', state: 'triggered', order: null };
    await h.foreground();
    assert.deepEqual(h.banner(), []);
  });

  it("a session change drops the previous user's unresolved targets", async (t) => {
    const h = notifierHarness();
    h.pending.general = [submitted('o1')];
    await h.mount(); t.after(h.close);
    h.pending.general = [];
    await h.refresh();
    assert.equal(h.detailReads('o1'), 1);
    h.generation += 1;
    await h.update();
    h.details['general:o1'] = executed('o1');
    await h.foreground();
    assert.equal(h.detailReads('o1'), 1, 'the new session never re-reads it');
    assert.deepEqual(h.banner(), []);
  });
});

describe('내역 보기 and the beginner guide', () => {
  async function filled(t: any, accountId = 'season') {
    const h = notifierHarness();
    h.pending[accountId] = [submitted('s1')];
    await h.mount(); t.after(h.close);
    h.pending[accountId] = [];
    h.details[`${accountId}:s1`] = executed('s1');
    await h.refresh();
    assert.equal(h.banner().length, 1);
    return h;
  }

  it('an active guide holds the move: no navigation, the guide is told, the banner stays and says why', async (t) => {
    const h = await filled(t);
    let held = 0;
    const onBlocked = () => { held += 1; };
    questGuard.setQuestNavigationGuard(onBlocked, 'limitBuy');
    t.after(() => questGuard.setQuestNavigationGuard(onBlocked, null));
    await h.pressHistory();
    await h.settle();
    assert.deepEqual(h.navigation, []);
    assert.equal(held, 1, 'the guide shows its 안내 종료 notice');
    assert.deepEqual(h.notOpened(), ['학습 안내 중이라 거래 내역을 열지 않았어요. 안내를 종료한 뒤 다시 눌러 주세요.']);
    assert.deepEqual(h.announcements.slice(-1), ['학습 안내 중이라 거래 내역을 열지 않았어요. 안내를 종료한 뒤 다시 눌러 주세요.']);
    await h.finishAnimations();
    assert.deepEqual(h.banner(), ['삼성전자 매수 체결 완료'], 'not dismissed as if it had opened');
    // 안내 종료 lifts the guard; the same banner now opens the order's own account.
    questGuard.setQuestNavigationGuard(onBlocked, null);
    await h.pressHistory();
    assert.deepEqual(h.navigation, [['TradeHistory', { accountId: 'season' }]]);
    await h.finishAnimations();
    assert.deepEqual(h.banner(), []);
  });

  it('navigation that is not ready yet is reported, not treated as opened', async (t) => {
    const h = await filled(t, 'general');
    h.navReady = false;
    await h.pressHistory();
    assert.deepEqual(h.navigation, []);
    assert.deepEqual(h.notOpened(), ['지금은 거래 내역을 열 수 없어요. 잠시 후 다시 눌러 주세요.']);
    await h.finishAnimations();
    assert.equal(h.banner().length, 1);
    h.navReady = true;
    await h.pressHistory();
    assert.deepEqual(h.navigation, [['TradeHistory', { accountId: 'general' }]]);
  });
});

describe('banner timing', () => {
  it('leaves by itself after the visible time and skips motion under Reduced Motion', () => {
    const ui = interactionHarness('android');
    ui.native.AccessibilityInfo = { announceForAccessibility: () => {} };
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const done: string[] = [];
      for (const reduced of [false, true]) {
        ui.reduced = reduced;
        ui.animations.length = 0;
        const Banner = ui.load('src/features/order/OrderFillBanner.tsx', {
          'react-native-safe-area-context': { SafeAreaInsetsContext: React.createContext(null), initialWindowMetrics: null },
        });
        const notice = { id: `a:${reduced}`, accountId: 'a', orderId: 'o', title: '비트코인 매수 체결 완료', detail: null };
        let renderer: any;
        act(() => { renderer = create(React.createElement(Banner.default, { notice, onDone: () => done.push(notice.id), onOpenHistory: () => {} })); });
        assert.equal(ui.animations.length, reduced ? 0 : 1);
        act(() => { mock.timers.tick(Banner.FILL_BANNER_VISIBLE_MS - 1); });
        assert.deepEqual(done.filter((id) => id === notice.id), []);
        act(() => { mock.timers.tick(1); });
        if (!reduced) act(() => ui.animations.forEach((animation: any) => animation.finish()));
        assert.deepEqual(done.filter((id) => id === notice.id), [notice.id]);
        act(() => renderer.unmount());
      }
    } finally {
      mock.timers.reset();
    }
  });

  it('a held 내역 보기 keeps the banner past its usual time, then it leaves', () => {
    const ui = interactionHarness('android');
    ui.native.AccessibilityInfo = { announceForAccessibility: () => {} };
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const done: string[] = [];
      const Banner = ui.load('src/features/order/OrderFillBanner.tsx', {
        'react-native-safe-area-context': { SafeAreaInsetsContext: React.createContext(null), initialWindowMetrics: null },
      });
      const notice = { id: 'a:held', accountId: 'a', orderId: 'o', title: '비트코인 매수 체결 완료', detail: null };
      let renderer: any;
      act(() => { renderer = create(React.createElement(Banner.default, { notice, onDone: () => done.push(notice.id), onOpenHistory: () => 'held' })); });
      act(() => { mock.timers.tick(1000); });
      act(() => renderer.root.findAll((node: any) => node.props.testID === 'order-fill-banner-history' && typeof node.type === 'string')[0].props.onPress());
      act(() => { mock.timers.tick(Banner.FILL_BANNER_VISIBLE_MS); });
      act(() => ui.animations.forEach((animation: any) => animation.finish()));
      assert.deepEqual(done, [], 'still showing the reason');
      act(() => { mock.timers.tick(Banner.FILL_BANNER_HELD_MS - Banner.FILL_BANNER_VISIBLE_MS); });
      act(() => ui.animations.forEach((animation: any) => animation.finish()));
      assert.deepEqual(done, [notice.id]);
      act(() => renderer.unmount());
    } finally {
      mock.timers.reset();
    }
  });
});

describe('SELL intents (condition, stop-loss, take-profit) and LOC SELL', () => {
  const sellExecuted = (orderId: string, extra: Row = {}) => ({ ...executed(orderId), side: 'sell', ...extra });
  it('announces the real sale behind a stop-loss once, named as 손절, never the trigger', async (t) => {
    const h = notifierHarness();
    h.sellWatches.general = [{ id: 'sl-1', state: 'watching' }];
    await h.mount(); t.after(h.close);
    assert.deepEqual(h.banner(), []);
    // Fired and sold in one worker pass: the intent leaves the live list.
    h.sellWatches.general = [];
    h.sellDetails['general:sl-1'] = { id: 'sl-1', kind: 'stop_loss', state: 'filled', order: { orderId: 'o-sl', status: 'executed' } };
    h.details['general:o-sl'] = sellExecuted('o-sl');
    await h.refresh();
    assert.deepEqual(h.banner(), ['삼성전자 매도 체결 완료']);
    assert.deepEqual(h.detail(), ['일반모드 · 손절 · 체결 수량 3']);
    await h.refresh();
    assert.equal(h.banner().length, 1, 'one banner per order');
    assert.equal(h.detailReads('o-sl'), 1);
  });

  it('a limit take-profit waits as an open order; only its later fill is announced', async (t) => {
    const h = notifierHarness();
    h.sellWatches.general = [{ id: 'tp-1', state: 'watching' }];
    await h.mount(); t.after(h.close);
    h.sellWatches.general = [];
    h.sellDetails['general:tp-1'] = { id: 'tp-1', kind: 'take_profit', state: 'order_pending', order: { orderId: 'o-tp', status: 'submitted' } };
    h.pending.general = [{ ...submitted('o-tp'), side: 'sell' }];
    await h.refresh();
    assert.deepEqual(h.banner(), [], 'an accepted limit sell is not a fill');
    h.pending.general = [];
    h.details['general:o-tp'] = sellExecuted('o-tp');
    await h.refresh();
    assert.deepEqual(h.banner(), ['삼성전자 매도 체결 완료']);
    assert.deepEqual(h.detail(), ['일반모드 · 익절 · 체결 수량 3']);
  });

  it('stays silent for a failed setting (nothing left to sell), a canceled one and a LOC SELL that missed', async (t) => {
    const h = notifierHarness();
    h.sellWatches.general = [{ id: 'f-1', state: 'watching' }, { id: 'c-1', state: 'watching' }];
    h.pending.general = [{ ...submitted('loc-s'), side: 'sell' }];
    await h.mount(); t.after(h.close);
    h.sellWatches.general = [];
    h.pending.general = [];
    h.sellDetails['general:f-1'] = { id: 'f-1', kind: 'condition', state: 'failed', failureCode: 'CONDITIONAL_SELL_QUANTITY_UNAVAILABLE', order: null };
    h.sellDetails['general:c-1'] = { id: 'c-1', kind: 'condition', state: 'canceled', terminalReason: 'position_closed', order: null };
    h.details['general:loc-s'] = { ...submitted('loc-s'), side: 'sell', status: 'canceled', limitOnClose: { status: 'unfilled' } };
    await h.refresh();
    assert.deepEqual(h.banner(), []);
  });

  it('names a LOC SELL close fill and a registration made on this device is followed at once', async (t) => {
    const h = notifierHarness();
    await h.mount(); t.after(h.close);
    await act(async () => fillEvents.emitOrderFillEvent({ kind: 'watch', side: 'sell', accountId: 'general', watchId: 'new-1' }));
    await act(async () => fillEvents.emitOrderFillEvent({ kind: 'order', accountId: 'general', orderId: 'loc-2' }));
    h.sellDetails['general:new-1'] = { id: 'new-1', kind: 'condition', state: 'filled', order: { orderId: 'o-new', status: 'executed' } };
    h.details['general:o-new'] = sellExecuted('o-new');
    h.details['general:loc-2'] = sellExecuted('loc-2', { limitOnClose: { status: 'filled' } });
    await h.refresh();
    // Both fills are announced, one banner at a time.
    const shown = [h.banner()[0]];
    await act(async () => h.renderer.root.findAll((node: any) => node.props.testID === 'order-fill-banner-history' && typeof node.type === 'string')[0].props.onPress());
    await h.finishAnimations();
    shown.push(h.banner()[0]);
    assert.deepEqual(shown.sort(), ['삼성전자 LOC 매도 체결 완료', '삼성전자 매도 체결 완료']);
    assert.ok(h.reads.includes('sell-watch:general:new-1'));
  });

  it('invalidates the acting account holdings/positions on automatic spot fills, futures fills and liquidations without touching other accounts', async (t) => {
    const { QUERY_KEYS } = require('../../constants/queryKeys.ts');
    const h = notifierHarness();
    h.cursors.set('general', { cursor: '2026-11-05T00:00:00.000Z', seen: [] });
    h.cursors.set('season', { cursor: '2026-11-05T00:00:00.000Z', seen: [] });
    await h.mount(); t.after(h.close);

    // Seed spot holdings and futures positions for both accounts.
    const generalHoldings = QUERY_KEYS.tradingAccount.holdings('general');
    const seasonHoldings = QUERY_KEYS.tradingAccount.holdings('season');
    const generalFutures = QUERY_KEYS.tradingAccount.futures.positions('general');
    const seasonFutures = QUERY_KEYS.tradingAccount.futures.positions('season');
    for (const key of [generalHoldings, seasonHoldings, generalFutures, seasonFutures]) {
      h.client.setQueryData(key, { seeded: true });
    }

    // Automatic Spot fill on general invalidates general holdings only.
    h.events.general = [{
      key: 'fill:spot_order:spot-1', type: 'fill', market: 'spot', origin: 'limit',
      side: 'buy', direction: null, asset: { id: 'samsung', symbol: '005930', name: '삼성전자', market: 'KRX' },
      quantity: '1', price: '70000', currencyCode: 'KRW', executionType: 'limit',
      at: '2026-11-05T00:30:00.000Z', visibleAt: '2026-11-05T00:30:00.000Z',
    }];
    await act(async () => {
      await h.client.refetchQueries({ queryKey: QUERY_KEYS.tradingAccount.pendingOrderEvents('general') });
    });
    await h.settle();
    assert.equal(h.client.getQueryState(generalHoldings)?.isInvalidated, true);
    assert.equal(h.client.getQueryState(seasonHoldings)?.isInvalidated, false);
    assert.equal(h.client.getQueryState(generalFutures)?.isInvalidated, false);

    // Automatic Futures fill on season invalidates season futures only.
    h.events.general = [];
    h.events.season = [{
      key: 'fill:futures:fut-1', type: 'fill', market: 'futures', origin: 'futures_limit',
      side: null, direction: 'long', asset: { id: 'btc', symbol: 'BTCUSDT', name: 'Bitcoin', market: 'BINANCE' },
      quantity: '0.1', price: '67000', currencyCode: 'USD', executionType: 'limit',
      at: '2026-11-05T00:40:00.000Z', visibleAt: '2026-11-05T00:40:00.000Z',
    }];
    await act(async () => {
      await h.client.refetchQueries({ queryKey: QUERY_KEYS.tradingAccount.pendingOrderEvents('season') });
    });
    await h.settle();
    assert.equal(h.client.getQueryState(seasonFutures)?.isInvalidated, true);
    assert.equal(h.client.getQueryState(generalFutures)?.isInvalidated, false);

    // Foreground liquidation event on general invalidates general futures.
    await act(async () => fillEvents.emitOrderFillEvent({
      kind: 'liquidation', accountId: 'general', liquidationId: 'liq-1',
      title: '선물 강제청산', detail: 'BTC 롱 포지션이 청산되었습니다.',
    }));
    await h.settle();
    assert.equal(h.client.getQueryState(generalFutures)?.isInvalidated, true);
  });
});
