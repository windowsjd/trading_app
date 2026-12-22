import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { describe, it, type TestContext } from 'node:test';
import { QUERY_KEYS } from '../../constants/queryKeys.ts';
import { clearSessionCache } from '../auth/sessionCache.ts';
import type { FriendUser } from './api.ts';
import { semantic } from '../../theme/tokens.ts';
const require = createRequire(import.meta.url);
const React = require('react');
const { QueryClient, QueryClientProvider } = require('@tanstack/react-query');
const { create, act } = require('react-test-renderer');
const { elements, load } = require('../../../test/ledgerTestHarness.cjs');
const user: FriendUser = { userId: 'target', nickname: '아주긴친구닉네임'.repeat(8), profileImageUrl: null, relationship: 'friend', requestId: 'relationship' };
function screenHarness() {
  const slots: unknown[] = []; let index = 0;
  const mutations: any[] = [], navigations: any[] = [], alerts: any[] = [];
  const query: any = { data: { pages: [{ users: [user], pagination: { nextOffset: null } }] }, refetch: async () => {}, hasNextPage: false };
  const h: any = { mutations, navigations, alerts, query, option: null, mutationOption: null, refreshes: [] as unknown[] };
  const Screen = load(resolve('src/screens/friends/FriendsScreen.tsx'), {
    react: { ...React, useRef: (value: any) => ({ current: value }), useEffect() {}, useCallback: (fn: any) => fn, useState: (initial: any) => { const i = index++; if (!(i in slots)) slots[i] = initial; return [slots[i], (value: any) => { slots[i] = value; }]; } },
    '../../components/states/AdminDiagnosticPanel': { default: 'AdminDiagnosticPanel', __esModule: true },
    'react-native': { FlatList: 'FlatList', View: 'View', Text: 'Text', Image: 'Image', TextInput: 'TextInput', StyleSheet: { create: (value: any) => value }, Alert: { alert: (...args: any[]) => alerts.push(args) } },
    'react-native-svg': { default: 'Svg', Circle: 'Circle', Path: 'Path', __esModule: true },
    '@react-navigation/native': { useFocusEffect: () => {} },
    '@tanstack/react-query': { useQueryClient: () => ({}), useInfiniteQuery: (option: any) => { h.option = option; return query; }, useMutation: (option: any) => { h.mutationOption = option; return { reset() {}, mutate: (value: any) => mutations.push(value) }; } },
    '../../features/friends/api': { getFriends: (...args: any[]) => args, changeFriendship: () => {} },
    '../../features/friends/cache': { refreshFriendship: async (_client: unknown, change: unknown) => { h.refreshes.push(change); } },
    '../../components/states/InlineEmptyState': { __esModule: true, default: 'InlineEmptyState' },
  }).default;
  h.render = (route?: unknown) => { index = 0; return Screen({ navigation: { navigate: (...args: any[]) => navigations.push(args) }, route }); };
  return h;
}
function pressText(tree: any, text: string) {
  const button = elements(tree, 'Pressable').find((node: any) => elements(node, 'Text').some((child: any) => child.props.children === text));
  assert.ok(button, `Missing button ${text}`); button.props.onPress();
}
describe('friends user flow', () => {
  it('a friend-request push opens 받은 요청; without it the list opens', () => {
    const pushed = screenHarness();
    const tree = pushed.render({ params: { tab: 'requests' } });
    assert.deepEqual(pushed.option.queryKey, QUERY_KEYS.friends.requests);
    const tabs = elements(tree.props.ListHeaderComponent, 'Pressable').filter((node: any) => node.props.accessibilityRole === 'tab');
    assert.deepEqual(tabs.map((node: any) => node.props['aria-selected']), [false, true, false]);
    const plain = screenHarness();
    plain.render();
    assert.deepEqual(plain.option.queryKey, QUERY_KEYS.friends.list);
  });
  it('searches the submitted nickname with its own key and server pagination', () => {
    const h = screenHarness(); let tree = h.render();
    pressText(tree.props.ListHeaderComponent, '친구 찾기'); tree = h.render();
    assert.equal(h.option.enabled, false);
    elements(tree.props.ListHeaderComponent, 'TextInput')[0].props.onChangeText('  친구  ');
    tree = h.render();
    elements(tree.props.ListHeaderComponent, 'Pressable').find(node => node.props.accessibilityLabel === '친구 검색').props.onPress();
    tree = h.render();
    assert.deepEqual(h.option.queryKey, QUERY_KEYS.friends.search('친구'));
    assert.deepEqual(h.option.queryFn({ pageParam: 30 }), ['search', '친구', 30, undefined]);
    assert.equal(h.option.getNextPageParam({ pagination: { nextOffset: 60 } }), 60);
  });
  it('shares trimmed keyboard/icon search, ignores blanks and hides only the search-before empty state', () => {
    const h = screenHarness();
    pressText(h.render().props.ListHeaderComponent, '친구 찾기');
    let tree = h.render();
    assert.equal(tree.props.ListEmptyComponent === null, true);
    const input = () => elements(tree.props.ListHeaderComponent, 'TextInput')[0];
    const search = () => elements(tree.props.ListHeaderComponent, 'Pressable').find(node => node.props.accessibilityLabel === '친구 검색');
    assert.equal(input().props.returnKeyType, 'search');
    assert.equal(search().props.disabled, true);
    input().props.onChangeText('   '); tree = h.render(); input().props.onSubmitEditing(); tree = h.render();
    assert.equal(h.option.enabled, false);
    input().props.onChangeText('  검색어  '); tree = h.render(); input().props.onSubmitEditing(); tree = h.render();
    assert.deepEqual(h.option.queryKey, QUERY_KEYS.friends.search('검색어'));
    assert.equal(tree.props.ListEmptyComponent.props.title, '검색 결과가 없습니다.');
    input().props.onChangeText(''); tree = h.render(); input().props.onSubmitEditing(); tree = h.render();
    assert.deepEqual(h.option.queryKey, QUERY_KEYS.friends.search('검색어'), 'blank submit keeps the previous search');
    const tabs = elements(tree.props.ListHeaderComponent, 'Pressable').filter(node => node.props.accessibilityRole === 'tab');
    assert.deepEqual(tabs.map(node => node.props['aria-selected']), [false, false, true]);
    pressText(tree.props.ListHeaderComponent, '친구 목록'); tree = h.render();
    assert.equal(tree.props.ListEmptyComponent.props.title, '아직 친구가 없습니다.');
  });
  it('sends requests, accepts/rejects incoming requests and disables pending requests', () => {
    const h = screenHarness(), tree = h.render();
    for (const [relationship, labels] of [['none', ['친구 요청']], ['received', ['수락', '거절']], ['sent', []]] as const) {
      const row = tree.props.renderItem({ item: { ...user, relationship } });
      const buttons = elements(row).filter((node: any) => node.props.label);
      assert.deepEqual(buttons.map((node: any) => node.props.label), labels);
      buttons.forEach((node: any) => node.props.onPress());
    }
    assert.deepEqual(h.mutations.map((change: any) => change.action), ['request', 'accept', 'reject']);
  });
  it('opens a friend portfolio and removes only after the delete action', () => {
    const h = screenHarness(), tree = h.render(), row = tree.props.renderItem({ item: user });
    elements(row, 'Pressable')[0].props.onPress();
    assert.deepEqual(h.navigations, [['UserSeasonSummary', { userId: 'target' }]]);
    elements(row).find((node: any) => node.props.label === '친구 삭제').props.onPress();
    assert.equal(h.mutations.length, 0);
    h.alerts[0][2].find((button: any) => button.text === '삭제').onPress();
    assert.equal(h.mutations[0].action, 'remove');
    const inactive = tree.props.renderItem({ item: { ...user, active: false } });
    assert.equal(elements(inactive, 'Pressable')[0].props.disabled, true);
    assert.ok(elements(row, 'Text').some((node: any) => node.props.children === user.nickname));
    assert.ok(elements(row, 'Text').every((node: any) => node.props.numberOfLines === undefined));
  });
  it('a friend row offers only 친구 삭제 (red), without the redundant 친구 label; other rows keep their wording', () => {
    const h = screenHarness(), tree = h.render();
    const row = tree.props.renderItem({ item: user });
    assert.equal(elements(row, 'Text').some((node: any) => node.props.children === '친구'), false);
    const buttons = elements(row).filter((node: any) => node.props.label);
    assert.deepEqual(buttons.map((node: any) => `${node.props.label}/${node.props.tone ?? 'plain'}`), ['친구 삭제/danger']);
    const sent = tree.props.renderItem({ item: { ...user, relationship: 'sent' } });
    assert.ok(elements(sent, 'Text').some((node: any) => node.props.children === '요청 보냄 · 수락 대기 중'));
    const inactive = tree.props.renderItem({ item: { ...user, active: false } });
    assert.ok(elements(inactive, 'Text').some((node: any) => node.props.children === '현재 이용할 수 없는 사용자입니다.'));
  });
  it('친구 삭제 alone is drawn in the error colors; request, accept, reject and 더 보기 keep the plain button', () => {
    const h = screenHarness();
    h.query.hasNextPage = true;
    const tree = h.render();
    const look = (node: any) => {
      const pressable = node.type(node.props);
      const box = Object.assign({}, ...[pressable.props.style].flat().filter(Boolean));
      const text = Object.assign({}, ...[elements(pressable, 'Text')[0].props.style].flat().filter(Boolean));
      return { box, text };
    };
    const button = (item: any, label: string) => elements(tree.props.renderItem({ item })).find((node: any) => node.props.label === label);
    const remove = look(button(user, '친구 삭제'));
    assert.deepEqual([remove.box.backgroundColor, remove.text.color, remove.text.fontWeight], [semantic.errorSurface, semantic.error, '600']);
    for (const [relationship, label] of [['none', '친구 요청'], ['received', '수락'], ['received', '거절']] as const) {
      const plain = look(button({ ...user, relationship }, label));
      assert.deepEqual([plain.box.backgroundColor, plain.text.color], [semantic.raised, undefined], label);
    }
    const more = look(tree.props.ListFooterComponent);
    assert.deepEqual([more.box.backgroundColor, more.text.color], [semantic.raised, undefined]);
  });
  it('the three tabs are semibold; the selected one keeps its surface and color', () => {
    const h = screenHarness(), tree = h.render({ params: { tab: 'requests' } });
    const tabs = elements(tree.props.ListHeaderComponent, 'Pressable').filter((node: any) => node.props.accessibilityRole === 'tab');
    const rows = tabs.map((node: any) => {
      const box = Object.assign({}, ...[node.props.style].flat().filter(Boolean));
      const text = Object.assign({}, ...[elements(node, 'Text')[0].props.style].flat().filter(Boolean));
      return [elements(node, 'Text')[0].props.children, text.fontWeight, text.color ?? '-', box.backgroundColor].join('/');
    });
    assert.deepEqual(rows, [
      `친구 목록/600/-/${semantic.raised}`,
      `받은 요청/600/${semantic.secondaryActionForeground}/${semantic.secondaryActionSurface}`,
      `친구 찾기/600/-/${semantic.raised}`,
    ]);
  });
  it('취소 keeps the friend; a refused removal re-reads the relationship and keeps the row the server still lists', async () => {
    const h = screenHarness(), tree = h.render(), row = tree.props.renderItem({ item: user });
    elements(row).find((node: any) => node.props.label === '친구 삭제').props.onPress();
    const [title, message, buttons] = h.alerts[0];
    assert.equal(`${title}/${message}`, `친구 삭제/${user.nickname}님을 친구에서 삭제할까요?`);
    const cancel = buttons.find((button: any) => button.text === '취소');
    assert.equal(cancel.style, 'cancel');
    cancel.onPress?.();
    assert.equal(h.mutations.length, 0, 'cancel removes nothing');
    buttons.find((button: any) => button.text === '삭제').onPress();
    assert.equal(h.mutations.length, 1);
    await h.mutationOption.onError(new Error('offline'), { action: 'remove', user });
    assert.deepEqual(h.refreshes, [{ action: 'remove', user }]);
    assert.equal(h.alerts.at(-1)[0], '친구 관계 확인');
    // Nothing is removed on the app's own: the list is the server's answer.
    const again = h.render();
    assert.deepEqual(again.props.data.map((item: any) => item.userId), ['target']);
    await h.mutationOption.onSuccess({}, { action: 'remove', user });
    assert.equal(h.refreshes.length, 2, 'a success refreshes the friend list, ranking and portfolio access');
  });
  it('uses separate incoming/list keys and distinguishes error from empty', () => {
    const h = screenHarness(); let tree = h.render();
    assert.deepEqual(h.option.queryKey, QUERY_KEYS.friends.list);
    pressText(tree.props.ListHeaderComponent, '받은 요청'); tree = h.render();
    assert.deepEqual(h.option.queryKey, QUERY_KEYS.friends.requests);
    h.query.isError = true; tree = h.render();
    assert.equal(tree.props.ListEmptyComponent === null, true);
  });
});
describe('friend API and targeted cache updates', () => {
  it('uses only v1-relative friend operations with no account or email payload', async () => {
    const calls: any[] = [];
    const client = Object.fromEntries(['get', 'post', 'delete'].map((method) => [method, async (...args: any[]) => { calls.push([method, ...args]); return { data: { data: { users: [] } } }; }]));
    const api = load(resolve('src/features/friends/api.ts'), { '../../services/api/client': { apiClient: client } });
    await api.getFriends('search', '친구', 30);
    await api.changeFriendship({ action: 'request', user });
    await api.changeFriendship({ action: 'accept', user });
    await api.changeFriendship({ action: 'reject', user });
    await api.changeFriendship({ action: 'remove', user });
    assert.deepEqual(calls.slice(1), [['post', '/friends/requests', { userId: 'target' }], ['post', '/friends/requests/relationship/accept'], ['post', '/friends/requests/relationship/reject'], ['delete', '/friends/relationship']]);
    assert.ok(calls[0][1].includes('offset=30'));
    assert.doesNotMatch(JSON.stringify(calls), /email|tradingAccount|api\/v2/);
  });
  it('reads one relationship by user id; an answer for another id, of an unknown kind or empty is an error, never "none"', async () => {
    const calls: string[] = [];
    const answers: unknown[] = [];
    const api = load(resolve('src/features/friends/api.ts'), { '../../services/api/client': { apiClient: {
      get: async (path: string) => { calls.push(path); return { data: { data: answers.shift() } }; },
    } } });
    answers.push({ userId: 'user/1', relationship: 'sent', requestId: 'request-1' });
    assert.deepEqual(await api.getFriendRelationship('user/1'), { userId: 'user/1', relationship: 'sent', requestId: 'request-1' });
    assert.deepEqual(calls, ['/friends/relationships/user%2F1']);
    for (const answer of [{ userId: 'other', relationship: 'friend', requestId: 'x' }, { userId: 'user/1', relationship: 'blocked', requestId: null }, null]) {
      answers.push(answer);
      await assert.rejects(api.getFriendRelationship('user/1'), /친구 관계를 확인할 수 없습니다/);
    }
  });
  it('revokes cached portfolio and friend ranking without clearing other accounts/rankings', async () => {
    const client = new QueryClient();
    const cache = load(resolve('src/features/friends/cache.ts'), {});
    const own = ['tradingAccount', 'portfolio', 'mine'];
    const all = QUERY_KEYS.ranking.list({ scope: 'all' });
    const friends = QUERY_KEYS.ranking.infiniteList({ scope: 'friends' });
    const summary = QUERY_KEYS.ranking.userSeasonSummary('target');
    for (const key of [own, all, friends, summary, QUERY_KEYS.friends.list]) client.setQueryData(key, { private: true });
    await cache.refreshFriendship(client, { action: 'remove', user });
    assert.equal(client.getQueryData(summary), undefined);
    assert.equal(client.getQueryData(friends), undefined);
    assert.deepEqual(client.getQueryData(own), { private: true });
    assert.deepEqual(client.getQueryData(all), { private: true });
    assert.equal(client.getQueryState(QUERY_KEYS.friends.list).isInvalidated, true);
    client.clear();
  });
});
/** Unified MY hub (`OverallScreen`) with mocked profile and pending-request count. */
function overallMenu(pendingCount: number, dimensions = { width: 390, height: 844, fontScale: 1 }) {
  const navigations: string[] = [];
  const Screen = load(resolve('src/screens/my/OverallScreen.tsx'), {
    'react-native': {
      ScrollView: 'ScrollView',
      Text: 'Text',
      View: 'View',
      Platform: { OS: 'android' },
      StyleSheet: { create: (value: any) => value },
      useWindowDimensions: () => dimensions,
    },
    'react-native-svg': { default: 'Svg', Path: 'Path', __esModule: true },
    '../../theme/appearance': {
      useAppearance: () => ({ mode: 'light', preference: 'dark', financialPreference: 'red_blue', colors: { secondary: '#536170' } }),
    },
    '../../features/friends/usePendingFriendRequests': { usePendingFriendRequestCount: () => pendingCount },
    '../../features/auth/useLogout': { useLogout: () => () => {} },
    '../../components/common/LogoutButton': { default: 'LogoutButton', __esModule: true },
    '../../components/states/SectionSkeleton': { default: 'SectionSkeleton', __esModule: true },
    '../../components/states/ErrorState': { default: 'ErrorState', __esModule: true },
    './MyScreen': {
      MyProfileOverview: 'MyProfileOverview',
      useMyProfileSummary: () => ({
        me: { id: 'me', nickname: 'tester', email: 'test@example.com', profileImageUrl: null, role: 'user' },
        ranking: { tier: 'Gold', rank: '12' },
        modeLabel: '시즌모드',
        seasonCount: 3,
        badgeCount: 2,
        showsSeasonUi: true,
        integrityFailure: null,
        meQuery: { isError: false, error: null, refetch: async () => {} },
        rankingQuery: { isError: false, error: null, refetch: async () => {} },
        recordsQuery: { isError: false, error: null, refetch: async () => {} },
        badgesQuery: { isError: false, error: null, refetch: async () => {} },
        refresh: { refreshControl: null },
      }),
    },
  }).default;
  const tree = Screen({ navigation: { navigate: (route: string) => navigations.push(route) } });
  const rows = elements(tree, 'Pressable').filter((node: any) => String(node.props.testID ?? '').startsWith('overall-'));
  const dots = (row: any) => elements(row, 'View').filter((node: any) => node.props.testID === 'overall-Friends-request-dot');
  return { tree, navigations, rows, dots, row: (route: string) => rows.find((node: any) => node.props.testID === `overall-${route}`) };
}

describe('overall menu and server privacy setting', () => {
  it('places profile overview at the top and routes directly to friends, records, notices, inquiry and settings without MY 1-depth', () => {
    const menu = overallMenu(0);
    assert.equal(elements(menu.tree, 'MyProfileOverview').length, 1);
    assert.equal(menu.row('My') === undefined, true);
    menu.rows.forEach((node: any) => node.props.onPress());
    assert.deepEqual(menu.navigations, ['Friends', 'Record', 'Notices', 'Inquiry', 'Settings']);
  });
  it('uses compact 56dp open rows with icons, meta summaries, hairlines and chevrons', () => {
    const menu = overallMenu(0);
    assert.equal(menu.rows.length, 5);
    for (const row of menu.rows) {
      const { borderWidth, borderRadius, backgroundColor, minHeight, paddingVertical, flexDirection, justifyContent, borderBottomColor } = row.props.style;
      assert.deepEqual([borderWidth, borderRadius, backgroundColor, minHeight, paddingVertical, flexDirection, justifyContent, borderBottomColor],
        [undefined, undefined, undefined, 56, 14, 'row', 'space-between', semantic.border], row.props.testID);
      assert.equal('borderBottomWidth' in row.props.style, true, row.props.testID);
      assert.equal(elements(row, 'Svg').length, 1, row.props.testID);
    }
    const settingsMeta = elements(menu.row('Settings'), 'Text').find((node: any) => node.props.testID === 'overall-Settings-meta');
    assert.equal(settingsMeta?.props.children, '다크 · 빨강/파랑');
    const recordMeta = elements(menu.row('Record'), 'Text').find((node: any) => node.props.testID === 'overall-Record-meta');
    assert.equal(recordMeta?.props.children, '3개 시즌');
  });
  it('shows pending friend request dot and count only while received requests wait', () => {
    const none = overallMenu(0);
    assert.equal(none.rows.some((row: any) => none.dots(row).length > 0), false, 'no dot without pending requests');
    assert.equal(none.row('Friends').props.accessibilityLabel === undefined, true);
    const pending = overallMenu(2);
    const friends = pending.row('Friends');
    const [dot] = pending.dots(friends);
    assert.equal(dot === undefined, false);
    assert.deepEqual(pending.rows.filter((row: any) => pending.dots(row).length > 0).map((row: any) => row.props.testID), ['overall-Friends']);
    const meta = elements(friends, 'Text').find((node: any) => node.props.testID === 'overall-Friends-meta');
    assert.equal(meta?.props.children, '요청 2건');
    assert.equal(meta?.props.numberOfLines === undefined, true, 'meta wraps rather than clipping');
    assert.equal(friends.props.accessibilityLabel, '친구, 받은 친구 요청 2건');

    // Narrow screen / large fontScale stacks meta beneath the menu label cleanly without clipping.
    const narrow = overallMenu(2, { width: 320, height: 700, fontScale: 1.5 });
    const narrowSettingsMeta = elements(narrow.row('Settings'), 'Text').find((node: any) => node.props.testID === 'overall-Settings-meta');
    assert.equal(narrowSettingsMeta?.props.children, '다크 · 빨강/파랑');
    assert.equal(narrowSettingsMeta?.props.numberOfLines === undefined, true);
    assert.equal(narrow.dots(narrow.row('Friends')).length, 1);
  });
  it('renders the persisted Boolean and updates /me cache before PATCH resolves', async () => {
    const mutations: any[] = [], options: any[] = [], saved: any[] = [];
    const data = { id: 'me', nickname: 'me', portfolioPublic: false };
    let cached = data;
    const Screen = load(resolve('src/screens/my/SettingsScreen.tsx'), {
      react: { ...React, useState: (value: any) => [value, () => {}], useEffect: () => {}, useRef: (value: any) => ({ current: value }) },
      '../../components/states/AdminDiagnosticPanel': { default: 'AdminDiagnosticPanel', __esModule: true },
      'react-native': { View: 'View', Text: 'Text', SafeAreaView: 'SafeAreaView', ScrollView: 'ScrollView', Switch: 'Switch', Platform: { OS: 'android' }, TextInput: 'TextInput', Alert: { alert: () => {} }, StyleSheet: { create: (value: any) => value } },
      '@tanstack/react-query': {
        useQuery: () => ({ data }),
        useQueryClient: () => ({
          getQueryData: () => cached,
          setQueryData: (...args: any[]) => { cached = typeof args[1] === 'function' ? args[1](cached) : args[1]; saved.push(args); },
          cancelQueries: async () => {},
          invalidateQueries: async () => {},
        }),
        useMutation: (option: any) => { options.push(option); return { isPending: false, mutate: (value: any) => mutations.push(value) }; },
      },
      '../../features/me/api': { getMe: () => {}, updateMe: async (value: any) => value },
      '../../features/me/profileImage': { selectProfileImage: async () => null },
      '../../features/me/profileImageCache': { applyProfileImageResponse: async () => {} },
      '../../features/auth/useLogout': { useLogout: () => () => {} },
      '../../components/states/FullPageLoading': { default: 'Loading' }, '../../components/states/ErrorState': { default: 'Error' },
      '../../features/notifications/NotificationSettingsSection': { default: 'NotificationSettingsSection', __esModule: true },
      '../../features/adMeasurement/AdMeasurementSettingsSection': { default: 'AdMeasurementSettingsSection', __esModule: true },
    }).default;
    const toggle = elements(Screen({}), 'Switch')[0];
    assert.equal(toggle.props.value, false);
    toggle.props.onValueChange(true);
    assert.deepEqual(mutations, [true]);
    const privacy = options.find(option => option.onSettled);
    const context = await privacy.onMutate(true);
    assert.equal(cached.portfolioPublic, true);
    assert.equal(cached.nickname, 'me');
    assert.deepEqual(await privacy.mutationFn(true), { portfolioPublic: true });
    await privacy.onSuccess({ ...data, portfolioPublic: true }, true, context);
    assert.deepEqual(cached, { ...data, portfolioPublic: true });
    assert.equal(saved.at(-1)[0], QUERY_KEYS.me);
  });
});

/** usePendingFriendRequests over a real QueryClient and the real friends API module. */
function pendingHarness(t: TestContext) {
  const h: any = { reads: [] as string[], incoming: [] as FriendUser[], failure: null as unknown, values: [] as boolean[],
    focused: true, appListeners: [] as Array<(state: string) => void> };
  h.client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const api = load(resolve('src/features/friends/api.ts'), { '../../services/api/client': { apiClient: { get: async (path: string) => {
    h.reads.push(path);
    if (h.gate) await h.gate;
    if (h.failure) throw h.failure;
    const users = h.incoming;
    return { data: { data: { users, pagination: { limit: 30, offset: 0, total: users.length, returned: users.length, nextOffset: null } } } };
  } } } });
  let focusEffect: () => void = () => {};
  const { usePendingFriendRequests } = load(resolve('src/features/friends/usePendingFriendRequests.ts'), {
    './api': api,
    // Focus = mount; `h.focus()` is a return to the screen.
    '@react-navigation/native': { useFocusEffect: (effect: () => void) => { focusEffect = effect; React.useEffect(() => effect(), [effect]); },
      useIsFocused: () => h.focused },
    'react-native': { AppState: { currentState: 'active', addEventListener: (_: string, listener: (state: string) => void) => {
      h.appListeners.push(listener); return { remove: () => { h.appListeners = h.appListeners.filter((item: unknown) => item !== listener); } };
    } } },
  });
  function Probe() { h.values.push(usePendingFriendRequests()); return null; }
  const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 10)); });
  h.value = () => h.values.at(-1);
  h.mount = async () => { await act(async () => { h.renderer = create(React.createElement(QueryClientProvider, { client: h.client }, React.createElement(Probe))); }); };
  h.settle = settle;
  h.focus = async () => { await act(async () => focusEffect()); await settle(); };
  h.unmount = async () => { if (h.renderer) await act(async () => h.renderer.unmount()); h.renderer = null; };
  h.app = async (state: string) => { await act(async () => { h.appListeners.forEach((listener: (value: string) => void) => listener(state)); }); await settle(); };
  h.rerender = async () => { await act(async () => { h.renderer.update(React.createElement(QueryClientProvider, { client: h.client }, React.createElement(Probe))); }); };
  h.interval = () => h.client.getQueryCache().find({ queryKey: QUERY_KEYS.friends.requests })?.observers[0]?.options.refetchInterval;
  t.after(async () => { await h.unmount(); h.client.clear(); });
  return h;
}
const request = (id: string): FriendUser => ({ ...user, userId: id, nickname: id, relationship: 'received', requestId: `request-${id}` });

describe('MY 전체 친구 dot: pending received requests', () => {
  it("reads the server's 받은 요청 list and is true only once it holds a request", async (t) => {
    const h = pendingHarness(t);
    h.incoming = [request('a')];
    let release = () => {};
    h.gate = new Promise<void>((done) => { release = done; });
    await h.mount();
    await h.settle();
    assert.equal(h.reads.length > 0, true, 'the read is out');
    assert.equal(h.value(), false, 'unknown while the first read is out');
    h.gate = null;
    release();
    await h.settle();
    assert.equal(h.value(), true);
    assert.equal(h.reads.every((path: string) => path.startsWith('/friends/requests?')), true, h.reads.join());
    // The 친구 screen's 받은 요청 entry: one cache entry for both.
    assert.equal(h.client.getQueryData(QUERY_KEYS.friends.requests).pages[0].users.length, 1);
  });

  it('stays off with no received request', async (t) => {
    const h = pendingHarness(t);
    await h.mount();
    await h.settle();
    assert.equal(h.value(), false);
  });

  it('clears after the last request is accepted or rejected, and comes back on return when a new one arrives', async (t) => {
    const cache = load(resolve('src/features/friends/cache.ts'), {});
    for (const action of ['accept', 'reject'] as const) {
      const h = pendingHarness(t);
      h.incoming = [request('a')];
      await h.mount();
      await h.settle();
      assert.equal(h.value(), true, action);
      // The 친구 screen's answer refreshes the shared entries (refreshFriendship).
      h.incoming = [];
      await act(async () => { await cache.refreshFriendship(h.client, { action, user: request('a') }); });
      await h.settle();
      assert.equal(h.value(), false, `${action}: no request left`);
      // Someone sends a new one while the member is elsewhere: shown on return.
      h.incoming = [request('b')];
      await h.focus();
      assert.equal(h.value(), true, `${action}: a new request on return`);
      await h.unmount();
    }
  });

  it('a failed read never shows a dot', async (t) => {
    const h = pendingHarness(t);
    h.failure = Object.assign(new Error('network'), { code: 'ERR_NETWORK' });
    h.incoming = [request('a')];
    await h.mount();
    await h.settle();
    assert.equal(h.value(), false, 'first read failed');
    h.failure = null;
    await h.focus();
    assert.equal(h.value(), true);
    h.failure = Object.assign(new Error('network'), { code: 'ERR_NETWORK' });
    await h.focus();
    assert.equal(h.value(), false, 'the latest read failed: not confirmed');
  });

  it('re-reads every 30 s only while MY 전체 is in front with the app active; back from the background it reads at once', async (t) => {
    const h = pendingHarness(t);
    await h.mount();
    await h.settle();
    assert.equal(h.interval(), 30_000);
    // The app in the background: no interval, nothing read.
    const before = h.reads.length;
    await h.app('background');
    assert.deepEqual([h.interval(), h.reads.length], [false, before]);
    // A request arrived meanwhile and no push came: shown as soon as the app is back.
    h.incoming = [request('late')];
    await h.app('active');
    assert.deepEqual([h.interval(), h.reads.length, h.value()], [30_000, before + 1, true]);
    // Another screen in front: no interval (its return reads again, as before).
    h.focused = false;
    await h.rerender();
    assert.equal(h.interval(), false);
    await h.app('background');
    await h.app('active');
    assert.equal(h.reads.length, before + 1, 'no read for a screen that is not in front');
  });

  it("another member signing in never sees the previous member's requests", async (t) => {
    const h = pendingHarness(t);
    h.incoming = [request('a')];
    await h.mount();
    await h.settle();
    assert.equal(h.value(), true);
    // Sign-out leaves the tabs and clears every cached read; the next member starts over.
    await h.unmount();
    clearSessionCache(h.client);
    h.incoming = [];
    h.values.length = 0;
    await h.mount();
    assert.equal(h.value(), false, 'nothing carried over while the new read is out');
    await h.settle();
    assert.deepEqual([...new Set(h.values)], [false]);
  });
});
