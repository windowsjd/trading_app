import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { it, type TestContext } from 'node:test';
import { TEST_IDS } from '../../constants/testIds.ts';

const require = createRequire(import.meta.url);
const { interactionHarness, React, act, flatten } = require('../../../test/interactionTestHarness.cjs');

const account = (id: string, mode: string, season: object | null = null) => ({ id, mode, status: 'active', openedAt: '2026-09-01T00:00:00Z', closedAt: null, season });
const SEASON = account('season-1', 'season', { seasonId: 's1', seasonName: 'Season 1', seasonStatus: 'active', participantStatus: 'active' });
const ENDED = account('season-0', 'season', { seasonId: 's0', seasonName: 'Season 0', seasonStatus: 'settled', participantStatus: 'active' });

/** The real MY boxes around the real account switcher; only its data hooks and the sheet frame are stand-ins. */
function setup(t: TestContext, context: Record<string, unknown> = {}) {
  const ui = interactionHarness('android');
  const h: any = { selected: [] as string[], opened: [] as string[], resets: [] as unknown[], refetches: 0 };
  h.context = { accounts: [SEASON, ENDED, account('general-1', 'general'), account('beginner-1', 'beginner')],
    selectedAccount: SEASON, isLoading: false, isError: false, isEmpty: false, ...context };
  const module = ui.load('src/screens/my/MyScreen.tsx', {
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView', useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }) },
    '@tanstack/react-query': { useQuery: (options: any) => {
      if (options.queryKey[0] === 'ranking') h.rankingRead = true;
      return { isSuccess: false, refetch: async () => {} };
    } },
    './useMySeasonBadges': { useMySeasonBadges: () => ({ query: { refetch: async () => {} }, badgeCount: 2 }) },
    './MyProfileEditor': { default: 'MyProfileEditor', __esModule: true },
    '../../features/season/api': { getCurrentSeason: () => {} },
    '../../features/me/api': { getMe: () => {} },
    '../../features/record/api': { getMySeasonRecords: () => {} },
    '../../features/auth/useLogout': { useLogout: () => () => {} },
    '../../features/tradingAccount/TradingAccountContext': { useTradingAccount: () => ({ ...h.context, selectedAccountId: h.context.selectedAccount?.id ?? null,
      selectAccount: (id: string) => { h.selected.push(id); h.context.selectedAccount = h.context.accounts.find((entry: any) => entry.id === id); h.rerender?.(); },
      refetchAccounts: () => { h.refetches += 1; } }) },
    '../../features/tradingAccount/useOpenGeneralAccount': {
      useOpenGeneralAccount: () => ({ isPending: false, error: null, start() {} }), useOpenBeginnerAccount: () => ({ isPending: false, error: null, start() {} }) },
    '../../app/navigation/navigationHooks': { useRootNavigation: () => ({ navigate() {}, getState: () => ({ index: 0, routes: [{ name: 'MainTabs', state: { index: 1, routes: [
      { name: 'HomeTab', state: { routes: [{ name: 'Home' }] } }, { name: 'MyTab', state: { routes: [{ name: 'Overall' }] } }] } }] }),
    reset: (state: unknown) => { h.resets.push(state); } }) },
    '../../components/common/ActionPressable': { default: ui.ActionPressable, __esModule: true },
    '../common/ActionPressable': { default: ui.ActionPressable, __esModule: true },
    '../common/CTAButton': { default: 'CTAButton', __esModule: true },
    '../common/BottomSheetBackdrop': { default: ({ visible, children }: { visible: boolean; children: unknown }) => (visible ? children : null), __esModule: true },
    ...Object.fromEntries(['FullPageLoading', 'ErrorState'].map((name) => ['../../components/states/' + name, { default: name, __esModule: true }])),
  });
  function Page() {
    const summary = module.useMyProfileSummary();
    return React.createElement(module.MyProfileOverview, { me: { id: 'me', nickname: '사용자', email: 'a@example.test', profileImageUrl: null },
      modeLabel: summary.modeLabel, seasonCount: 3, badgeCount: summary.badgeCount,
      onOpenRecords: () => h.opened.push('Record'), onOpenBadges: () => h.opened.push('Badges') });
  }
  h.renderer = ui.render(React.createElement(Page));
  t.after(() => act(() => h.renderer.unmount()));
  h.rerender = () => h.renderer.update(React.createElement(Page));
  h.node = (id: string) => h.renderer.root.findAll((node: any) => typeof node.type === 'string' && node.props.testID === id)[0];
  h.box = (id: string) => h.renderer.root.findAll((node: any) => node.type === 'Pressable' && node.props.testID === id)[0];
  h.press = (id: string) => act(() => h.box(id).props.onPress({ nativeEvent: {} }));
  h.rows = () => h.renderer.root.findAll((node: any) => node.type === 'Pressable' && String(node.props.testID).startsWith('trading-account-switcher-option-'))
    .map((node: any) => node.props.testID.replace('trading-account-switcher-option-', ''));
  h.sheet = () => h.node(TEST_IDS.tradingAccount.switcherSheet) !== undefined;
  return h;
}
const BOXES = ['my-quick-mode', 'my-quick-seasons', TEST_IDS.my.badgeMenu];

it('the three boxes share one form: a label, a value and an action with the same ›', (t) => {
  const h = setup(t);
  const texts = (id: string) => h.box(id).findAllByType('Text').map((node: any) => node.props.children);
  assert.deepEqual(BOXES.map(texts), [
    ['투자 모드', '시즌모드', '계정변경 ›'], ['참여 시즌 수', '3개', '전적 보기 ›'], ['내 뱃지', '2개', '보유 뱃지 ›']]);
  const look = (id: string) => [h.box(id), ...h.box(id).findAllByType('Text')].map((node: any) => JSON.stringify(flatten(node.props.style)));
  assert.deepEqual([look(BOXES[1]), look(BOXES[2])], [look(BOXES[0]), look(BOXES[0])], 'size, color and spacing are one style');
  assert.equal(BOXES.every((id) => h.box(id).props.accessibilityRole === 'button'), true);
  h.press('my-quick-seasons'); h.press(TEST_IDS.my.badgeMenu);
  assert.deepEqual([h.opened, h.sheet(), h.rankingRead], [['Record', 'Badges'], false, undefined]);
});

it('the whole mode box opens the shared account sheet, whose switch updates the box and restarts the other tabs', (t) => {
  const h = setup(t);
  assert.equal(h.sheet(), false);
  h.press('my-quick-mode');
  // The same rows and rules as Home's: a settled season's account is not offered.
  assert.deepEqual([h.sheet(), h.rows()], [true, ['season-1', 'general-1', 'beginner-1']]);
  h.press(TEST_IDS.tradingAccount.switcherOption('season-1'));
  assert.deepEqual([h.selected, h.resets.length, h.sheet()], [[], 0, false], 'the current account changes nothing');
  for (const [id, label] of [['general-1', '일반모드'], ['beginner-1', '초보모드'], ['season-1', '시즌모드']]) {
    h.press('my-quick-mode');
    h.press(TEST_IDS.tradingAccount.switcherOption(id));
    act(() => h.rerender());
    assert.deepEqual([h.node('my-quick-mode-value').props.children, h.sheet()], [label, false]);
  }
  assert.deepEqual(h.selected, ['general-1', 'beginner-1', 'season-1']);
  const tabs = h.resets[0].routes[0].state.routes;
  assert.deepEqual(tabs, [{ name: 'HomeTab' }, { name: 'MyTab', state: { routes: [{ name: 'Overall' }] } }], 'Home starts over with the new account; MY stays');
});

it('no account is no mode; a loading list cannot be opened and a failed one is read again', (t) => {
  const none = setup(t, { accounts: [], selectedAccount: null, isEmpty: true });
  assert.equal(none.node('my-quick-mode-value').props.children, '-');
  none.press('my-quick-mode');
  assert.deepEqual([none.sheet(), none.rows()], [true, []], 'the sheet offers to start an account');
  const loading = setup(t, { accounts: [], selectedAccount: null, isLoading: true });
  assert.equal(loading.box('my-quick-mode').props.disabled, true);
  const failed = setup(t, { accounts: [], selectedAccount: null, isError: true });
  failed.press('my-quick-mode');
  assert.deepEqual([failed.refetches, failed.sheet()], [1, false]);
});
