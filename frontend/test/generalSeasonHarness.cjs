// 일반모드 시즌 screens over one fixture server. The real API module, hook,
// rules, query client and components run; only HTTP, native hosts, the account
// selection and navigation are replaced.
const { resolve } = require('node:path');
const { interactionHarness, React, act } = require('./interactionTestHarness.cjs');
const query = require('@tanstack/react-query');
const { INACTIVE } = require('./generalSeasonMock.cjs');

const DAY = 86_400_000;
const iso = (offsetMs) => new Date(Date.now() + offsetMs).toISOString();

const SEASON_1 = { id: 'gs-1', name: '2027 시즌 1', status: 'active', startAt: '2027-01-01T15:00:00.000Z', endAt: '2027-03-31T15:00:00.000Z' };
const SEASON_2 = { id: 'gs-2', name: '2027 시즌 2', status: 'upcoming', startAt: '2027-03-31T15:00:00.000Z', endAt: '2027-06-30T15:00:00.000Z' };
const RANKED = { state: 'ranked', reason: null, entryId: 'entry-me', baselineKrw: '15000000.00000000', baselineAt: '2027-01-01T15:00:00.000Z',
  baselineReason: 'carry_over', totalAssetKrw: '16500000.00000000', pnlKrw: '1500000.00000000', returnRate: '10.00000000',
  rank: 3, participantCount: 1240, tier: 'diamond', valuedAt: '2027-01-05T03:00:00.000Z', rankingCapturedAt: '2027-01-05T03:00:00.000Z' };
const PREPARING = { ...RANKED, state: 'preparing', reason: 'RANKING_PENDING', totalAssetKrw: null, pnlKrw: null, returnRate: null, rank: null, participantCount: null, tier: null, rankingCapturedAt: null };
const RESET = { limit: 1, used: 0, remaining: 1, available: true, reason: null, targetKrwBalance: '10000000.00000000' };

/** Not entered yet: the member still has to choose 이어가기 or 초기화. */
const ENTRY_REQUIRED = { ...PREPARING, state: 'entry_required', reason: 'ENTRY_REQUIRED', entryId: null, baselineKrw: null, baselineAt: null, baselineReason: null, valuedAt: null };
const ENTRY_OFFER = { resetAvailable: true, resetReason: null, targetKrwBalance: '10000000.00000000' };
/** One `/general-seasons/results` row. */
const resultRow = (patch = {}) => ({ entryId: 'entry-1', season: { ...SEASON_1, status: 'settled' }, rank: 12, participantCount: 1240, tier: 'gold',
  returnRate: '23.45000000', baselineKrw: '15000000.00000000', totalAssetKrw: '18517500.00000000', pnlKrw: '3517500.00000000',
  settledAt: '2027-04-01T00:10:00.000Z', ...patch });

/** `/general-seasons/current` while a season runs. */
const active = (patch = {}) => ({ ...INACTIVE, state: 'active', season: SEASON_1, me: RANKED, reset: RESET, adFundingClosed: true, ...patch });
/** The same season before this member entered it. */
const entryRequired = (patch = {}) => active({ me: ENTRY_REQUIRED, entry: ENTRY_OFFER,
  reset: { ...RESET, available: false, reason: 'ENTRY_REQUIRED' }, ...patch });
/** The approved next season, starting in ten days: near enough to be announced. */
const nextSeason = (patch = {}) => ({ season: { ...SEASON_2, startAt: iso(10 * DAY), endAt: iso(100 * DAY), ...patch } });
const upcoming = (patch = {}) => ({ ...INACTIVE, state: 'upcoming', next: { season: { ...SEASON_1, status: 'upcoming' } }, ...patch });

const coded = (status, code, details) =>
  Object.assign(new Error(code), { response: { status, data: { success: false, error: { code, message: code, ...(details ? { details } : {}) } } } });

const strings = (node) => node.children.flatMap((child) => (typeof child === 'string' ? [child] : strings(child)));

/** The sheet's and button's own motion and layout have their suites; here they are thin hosts. */
const sheetMocks = {
  '../../components/common/ScreenSheetHost': { __esModule: true, SheetPortal: ({ children }) => children, ScreenSheetHost: ({ children }) => children },
  '../../components/common/InlineBottomSheet': { __esModule: true, default: ({ visible, children, testID, title, onClose, dismissible }) =>
    (visible ? React.createElement('Sheet', { testID, title, onClose, dismissible }, children) : null) },
  '../../components/common/CTAButton': { __esModule: true, default: ({ testID, label, state = 'enabled', onPress }) =>
    React.createElement('Button', { testID, state, onPress: state === 'enabled' ? onPress : undefined }, label) },
  '../../components/states/ErrorNotice': { __esModule: true, default: ({ testID, message, error }) =>
    React.createElement('Notice', { testID, code: error?.response?.data?.error?.code ?? null }, message ?? '') },
};

/**
 * `h.answers[key]` (method + path without query) is an answer or a function of
 * the request; an Error is thrown. Every request is recorded in `h.requests`.
 */
function generalSeasonHarness({ current = active(), mode = 'general', platform = 'android', width = 390, fontScale = 1 } = {}) {
  const ui = interactionHarness(platform);
  ui.dimensions = { width, height: 844, fontScale };
  const h = { ui, requests: [], navigation: [], invalidations: [], current, generation: 1, appListeners: new Set(), focused: true,
    account: mode && { id: `${mode}-account`, mode, status: 'active', season: null }, answers: {} };
  const answer = async (method, path, body) => {
    const url = new URL(path, 'https://fixture.invalid');
    const request = { method, path: url.pathname, params: Object.fromEntries(url.searchParams), body };
    h.requests.push(request);
    const key = `${method} ${url.pathname}`;
    const held = key in h.answers ? h.answers[key] : key === 'GET /general-seasons/current' ? h.current : undefined;
    const value = typeof held === 'function' ? await held(request) : held;
    if (value === undefined) throw new Error(`Unexpected ${key}`);
    if (value instanceof Error) throw value;
    return { data: { success: true, data: value } };
  };
  h.transport = { __esModule: true, apiClient: {
    get: (path) => answer('GET', path), put: (path, body) => answer('PUT', path, body), post: (path, body) => answer('POST', path, body),
    delete: (path) => answer('DELETE', path),
  } };
  h.client = new query.QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  h.client.setQueryData(['me'], { id: 'user-1' });
  const invalidate = h.client.invalidateQueries.bind(h.client);
  h.client.invalidateQueries = (config, options) => { h.invalidations.push((config?.queryKey ?? []).join('/')); return invalidate(config, options); };
  const together = (list) => ({ start: () => list.forEach((step) => step.start()), stop: () => list.forEach((step) => step.stop()) });
  ui.native.Animated.sequence = together;
  Object.assign(ui.native.Easing, { sin: (n) => n, linear: (n) => n, in: (fn) => fn, inOut: (fn) => fn, bezier: () => (n) => n });
  ui.native.StyleSheet.absoluteFill = ui.native.StyleSheet.absoluteFillObject;
  Object.assign(ui.native, {
    StatusBar: 'StatusBar',
    SafeAreaView: 'SafeAreaView',
    AppState: { currentState: 'active', addEventListener: (_, listener) => { h.appListeners.add(listener); return { remove: () => h.appListeners.delete(listener) }; } },
    Keyboard: { addListener: () => ({ remove() {} }), dismiss() {} },
    BackHandler: { addEventListener: () => ({ remove() {} }) },
    FlatList: ({ data = [], renderItem, keyExtractor, ListHeaderComponent, ListEmptyComponent, ListFooterComponent, testID, refreshControl }) =>
      React.createElement('FlatList', { testID, refreshControl }, ListHeaderComponent,
        data.length ? data.map((item, index) => React.createElement(React.Fragment, { key: keyExtractor(item) }, renderItem({ item, index }))) : ListEmptyComponent,
        ListFooterComponent),
  });
  const rankingApi = ui.load('src/features/ranking/api.ts', { '../../services/api/client': h.transport });
  const api = ui.load('src/features/generalSeason/api.ts', {
    '../../services/api/client': h.transport,
    '../ranking/api': rankingApi,
    '../tradingAccount/accountScope': require(resolve(__dirname, '../src/features/tradingAccount/accountScope.ts')),
  });
  h.api = api;
  h.mocks = (extra = {}) => ({
    '../../features/generalSeason/api': api,
    '../../features/ranking/api': rankingApi,
    '../../features/tradingAccount/TradingAccountContext': { useTradingAccount: () => ({ selectedAccount: h.account, selectedAccountId: h.account?.id ?? null }) },
    '../../features/me/api': { getMe: async () => ({ nickname: 'me', profileImageUrl: null }) },
    '../../app/navigation/navigationHooks': { useRootNavigation: () => ({ navigate: (...args) => h.navigation.push(args) }) },
    '@react-navigation/native': { useIsFocused: () => h.focused,
      // The navigator asks this before it removes the screen (h.back plays its part).
      usePreventRemove: (prevent, callback) => { h.guard = prevent ? callback : null; } },
    '@react-navigation/elements': { useHeaderHeight: () => 56 },
    '../../services/api/sessionOwnership': { getSessionGeneration: () => h.generation, isCurrentSession: (owner) => owner === h.generation },
    ...extra,
  });
  h.load = (file, extra) => ui.load(file, h.mocks(extra));
  h.flush = async (ms = 5) => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((done) => setTimeout(done, ms)); }); };
  /** `element` is a function so an account or prop change re-renders with the new values. */
  h.start = async (element) => {
    const tree = () => React.createElement(query.QueryClientProvider, { client: h.client }, element());
    h.renderer = ui.render(tree());
    h.update = async () => { await act(async () => h.renderer.update(tree())); await h.flush(); };
    await h.flush();
    return h;
  };
  /** Android's back button or the iOS swipe: the screen's guard answers, or the navigator goes back. Returns what it did. */
  h.back = async (type = 'GO_BACK') => {
    const { guard } = h;
    if (!guard) return 'left';
    await act(async () => { guard({ data: { action: { type } } }); });
    await h.flush();
    return 'kept';
  };
  h.app = async (state) => { await act(async () => { h.appListeners.forEach((listener) => listener(state)); }); await h.flush(); };
  h.node = (id) => h.renderer.root.findAll((node) => typeof node.type === 'string' && node.props.testID === id)[0];
  h.has = (id) => h.node(id) !== undefined;
  h.text = (id) => { const node = id ? h.node(id) : h.renderer.root; return node ? strings(node).join('') : ''; };
  h.label = (id) => h.node(id)?.props.accessibilityLabel;
  h.press = async (id) => { const node = h.node(id); if (!node) throw new Error(`missing ${id}`); await act(async () => { node.props.onPress?.(); }); await h.flush(); };
  h.sent = (method, path) => h.requests.filter((request) => request.method === method && request.path === path);
  h.close = async () => { await act(async () => h.renderer?.unmount()); h.client.clear(); };
  return h;
}

module.exports = { generalSeasonHarness, sheetMocks, active, entryRequired, upcoming, nextSeason, resultRow, coded, iso, SEASON_1, SEASON_2, RANKED, PREPARING,
  ENTRY_REQUIRED, ENTRY_OFFER, RESET, INACTIVE, React, act, query };
