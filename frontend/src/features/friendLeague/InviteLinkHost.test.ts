import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { describe, it, type TestContext } from 'node:test';
import { QUERY_KEYS } from '../../constants/queryKeys.ts';

const require = createRequire(import.meta.url);
const React = require('react');
const { act, create } = require('react-test-renderer');
const { QueryClient, QueryClientProvider } = require('@tanstack/react-query');
const { load } = require('../../../test/ledgerTestHarness.cjs');
const guard = require('../quest/questNavigationGuard.ts');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const TOKEN = 'k7Vq2mZ9xL4sT0bN8cR5dW1eY6uI3oP_aGfHjKlQ-Xv';
const NEWER = TOKEN.split('').reverse().join('');
const link = (token: string) => `leagueoftrading://league-invite/${token}`;
const KEY = 'friendLeague:pendingInvite:v1';
const GENERAL = { selectedAccount: { id: 'acct-a', mode: 'general' } };

/** The host beside a root navigator: links of the phone, its storage, the route in front and the session. */
function harness(t: TestContext, { first = null, kept = null, os = 'android' }: { first?: string | null; kept?: object | null; os?: string } = {}) {
  const h = {
    route: 'Splash', account: { selectedAccount: null } as any, opened: [] as unknown[], resets: [] as any[], stored: new Map<string, string>(),
    routes: [] as Array<() => void>, links: [] as Array<(event: { url: string }) => void>, notices: [] as any[], banner: null as any, renderer: null as any,
  };
  if (kept) h.stored.set(KEY, JSON.stringify(kept));
  const navigation = {
    isReady: () => true, getRootState: () => ({ index: 0, routes: [{ name: h.route }] }),
    addListener: (_: string, listener: () => void) => { h.routes.push(listener); return () => { h.routes = h.routes.filter((one) => one !== listener); }; },
    navigate: (...args: unknown[]) => h.opened.push(args), reset: (state: unknown) => h.resets.push(state),
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // The real storage module over the phone's own key-value store.
  const storage = load(resolve('src/features/friendLeague/pendingInviteStorage.ts'), { '@react-native-async-storage/async-storage': { __esModule: true, default: {
    getItem: async (key: string) => h.stored.get(key) ?? null, setItem: async (key: string, value: string) => { h.stored.set(key, value); }, removeItem: async (key: string) => { h.stored.delete(key); },
  } } });
  const Host = load(resolve('src/features/friendLeague/InviteLinkHost.tsx'), {
    'react-native': {
      Platform: { OS: os }, AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
      Linking: { getInitialURL: async () => first, addEventListener: (_: string, listener: (event: { url: string }) => void) => {
        h.links.push(listener);
        return { remove: () => { h.links = h.links.filter((one) => one !== listener); } };
      } },
    },
    './pendingInviteStorage': storage,
    '../notifications/nativePush': { nativePush: { supported: false } }, './nativePush': { nativePush: { supported: false } },
    './api': {}, '../order/fillEvents': {},
    '../../app/navigation/navigationRef': { rootNavigationRef: navigation },
    '../quest/questNavigationGuard': guard,
    '../tradingAccount/TradingAccountContext': { useTradingAccount: () => h.account },
    '../../components/common/TopNoticeBanner': { __esModule: true, default: (props: any) => { h.banner = props; if (props.notice && h.notices.at(-1)?.id !== props.notice.id) h.notices.push(props.notice); return null; } },
  }).default;
  const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
  t.after(async () => { if (h.renderer) await act(async () => h.renderer.unmount()); client.clear(); });
  return {
    h, settle,
    mount: async () => { await act(async () => { h.renderer = create(React.createElement(QueryClientProvider, { client }, React.createElement(Host))); }); await settle(); },
    go: async (route: string, account = h.account) => { h.route = route; h.account = account; await act(async () => { h.routes.forEach((listener) => listener()); }); await settle(); },
    signIn: async () => { await act(async () => { client.setQueryData(QUERY_KEYS.me, { id: 'user-1' }); }); await settle(); },
    tap: async (url: string) => { await act(async () => { h.links.forEach((listener) => listener({ url })); }); await settle(); },
  };
}
const question = (token: string) => ['FriendLeague', { screen: 'LeagueJoin', params: { token } }];

describe('a link that opens the app', () => {
  it('signed in: 05 opens over the screen in front, once per tap, and nothing is joined by itself', async (t) => {
    const x = harness(t, { first: link(TOKEN) });
    await x.mount();
    assert.deepEqual(x.h.opened, [], 'the session is still being restored');
    await x.signIn();
    await x.go('MainTabs', GENERAL);
    assert.deepEqual(x.h.opened, [question(TOKEN)]);
    assert.equal(x.h.stored.has(KEY), false, 'shown: nothing is left to remember');
    assert.deepEqual(x.h.notices, []);
    await x.go('FriendLeague');
    await x.go('MainTabs');
    assert.equal(x.h.opened.length, 1);
    // The same link pressed again in the messenger opens its question again; so does the https one.
    await x.tap(link(TOKEN));
    await x.tap(`https://trading-app-qtsw.onrender.com/l/${NEWER}`);
    assert.deepEqual(x.h.opened, [question(TOKEN), question(TOKEN), question(NEWER)]);
  });

  it('signed out: it says so, waits through login and the mode choice, then opens', async (t) => {
    const x = harness(t);
    await x.mount();
    await x.go('AuthStack');
    await x.tap(link(TOKEN));
    assert.deepEqual([x.h.notices.at(-1)?.detail, x.h.banner.actionLabel], ['로그인하면 초대를 열어드려요.', undefined]);
    assert.equal(JSON.parse(x.h.stored.get(KEY) ?? '{}').token, TOKEN, 'kept if the app ends meanwhile');
    await x.signIn();
    await x.go('ModeSelection');
    assert.equal(x.h.notices.at(-1)?.detail, '모드를 고르면 초대를 열어드려요.');
    assert.deepEqual(x.h.opened, []);
    await x.go('MainTabs', GENERAL);
    assert.deepEqual(x.h.opened, [question(TOKEN)]);
    assert.equal(x.h.banner.notice, null);
  });

  it('a notice that was read does not come back for the same invitation and step', async (t) => {
    const x = harness(t);
    await x.mount();
    await x.go('AuthStack');
    await x.tap(link(TOKEN));
    await act(async () => { x.h.banner.onDone(); });
    await x.settle();
    assert.equal(x.h.banner.notice, null);
  });

  it('a visitor without an account reads the same in the tabs, with a way to log in', async (t) => {
    const x = harness(t);
    await x.mount();
    await x.go('MainTabs');
    await x.tap(link(TOKEN));
    assert.deepEqual([x.h.notices.at(-1)?.title, x.h.banner.actionLabel, x.h.opened.length], ['친구 리그 초대를 받았어요', '로그인', 0]);
    let outcome = '';
    await act(async () => { outcome = x.h.banner.onAction(); });
    assert.equal(outcome, 'opened');
    assert.equal(x.h.resets[0].routes[0].name, 'AuthStack');
  });

  it('is still there after the app was ended before the login was finished, for a day', async (t) => {
    const kept = harness(t, { kept: { token: TOKEN, at: Date.now() - 60 * 60_000 } });
    await kept.mount(); await kept.signIn(); await kept.go('MainTabs', GENERAL);
    assert.deepEqual(kept.h.opened, [question(TOKEN)]);
    const old = harness(t, { kept: { token: TOKEN, at: Date.now() - 25 * 60 * 60_000 } });
    await old.mount(); await old.signIn(); await old.go('MainTabs', GENERAL);
    assert.deepEqual(old.h.opened, []);
    // A newer link replaces the one that waited.
    const both = harness(t, { first: link(NEWER), kept: { token: TOKEN, at: Date.now() - 60_000 } });
    await both.mount(); await both.signIn(); await both.go('MainTabs', GENERAL);
    assert.deepEqual(both.h.opened, [question(NEWER)]);
  });

  it('a quest guide under way keeps it: its notice shows once, and 05 opens when the guide ends', async (t) => {
    let shown = 0;
    const owner = () => { shown += 1; };
    t.after(() => guard.setQuestNavigationGuard(owner, null));
    const x = harness(t);
    await x.mount(); await x.signIn(); await x.go('MainTabs', { selectedAccount: { id: 'acct-b', mode: 'beginner' } });
    guard.setQuestNavigationGuard(owner, 'exchange');
    await x.tap(link(TOKEN));
    await x.go('MainTabs');
    assert.deepEqual([shown, x.h.opened.length], [1, 0]);
    // Its return to the quest list lifts the guard first; the invitation follows it.
    guard.setQuestNavigationGuard(owner, null);
    await x.settle();
    assert.deepEqual(x.h.opened, []);
    await act(async () => { await new Promise((done) => setTimeout(done, 700)); });
    assert.deepEqual(x.h.opened, [question(TOKEN)]);
  });

  it('other links open nothing, and web has none', async (t) => {
    const x = harness(t, { first: 'leagueoftrading://' });
    await x.mount(); await x.signIn(); await x.go('MainTabs', GENERAL);
    await x.tap('leagueoftrading://somewhere/else');
    assert.deepEqual([x.h.opened, x.h.notices, x.h.stored.size], [[], [], 0]);
    const web = harness(t, { first: link(TOKEN), os: 'web' });
    await web.mount();
    assert.equal(web.h.links.length, 0);
  });
});
