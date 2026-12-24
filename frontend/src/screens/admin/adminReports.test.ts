import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { describe, it, type TestContext } from 'node:test';

const require = createRequire(import.meta.url);
const { interactionHarness, React, act } = require('../../../test/interactionTestHarness.cjs');
const { load } = require('../../../test/ledgerTestHarness.cjs');
const { QueryClient, QueryClientProvider } = require('@tanstack/react-query');

const httpError = (status: number, code: string) =>
  Object.assign(new Error(code), { isAxiosError: true, response: { status, data: { success: false, error: { code, message: code } } } });
const filed = (id: string, patch: Record<string, unknown> = {}) => ({
  id, reason: { code: 'ABUSE', label: '욕설·비방' }, note: null, createdAt: '2026-12-24T01:00:00.000Z', ...patch });
const row = (id: string, patch: Record<string, unknown> = {}) => ({
  ...filed(id), targetType: 'post', targetId: `target-${id}`, targetState: 'active', targetReportCount: 1, excerpt: `본문 ${id}`, ...patch });
const detail = (id: string, patch: Record<string, unknown> = {}) => ({
  report: { ...filed(id, { note: '반복해서 올립니다.' }), targetType: 'post', targetId: 'p1', targetState: 'active', targetReportCount: 3 },
  post: { id: 'p1', category: 'free', body: '신고된 글의 본문입니다.', createdAt: '2026-12-23T01:00:00.000Z', state: 'active', photoCount: 1,
    photos: [{ url: 'https://cdn.example/p1.jpg', width: 1200, height: 800 }] },
  comment: null, otherReports: [filed('r8', { note: '광고 같아요' }), filed('r7')], ...patch });

/** The real screens and API over a scripted server; `h.role` is what `me` says, `h.refuse` what the server decides. */
function harness(t: TestContext) {
  const ui = interactionHarness('android');
  ui.dimensions = { width: 360, height: 800, fontScale: 1 };
  const appListeners = new Set<(state: string) => void>();
  ui.native.AppState = { currentState: 'active', addEventListener: (_type: string, listener: (state: string) => void) => {
    appListeners.add(listener); return { remove: () => { appListeners.delete(listener); } }; } };
  const h: any = { requests: [] as string[], navigations: [] as unknown[][], refuse: null, reports: [] as unknown[], details: {} as Record<string, unknown>, total: null };
  ui.native.FlatList = (props: any) => React.createElement('FlatList', props, props.ListHeaderComponent,
    props.data.length ? props.data.map((item: any) => React.createElement(React.Fragment, { key: item.id }, props.renderItem({ item }))) : props.ListEmptyComponent, props.ListFooterComponent);
  const get = async (path: string) => {
    h.requests.push(path);
    if (h.hold) await h.hold;
    if (h.refuse) throw h.refuse;
    const url = new URL(path, 'https://fixture.invalid');
    const id = /\/operator\/community\/reports\/(.+)$/.exec(url.pathname)?.[1];
    if (id) {
      if (!h.details[id]) throw httpError(404, 'COMMUNITY_REPORT_NOT_FOUND');
      return { data: { data: h.details[id] } };
    }
    const offset = Number(url.searchParams.get('offset')), limit = Number(url.searchParams.get('limit'));
    const reports = h.reports.slice(offset, offset + limit);
    return { data: { data: { reports, pagination: { limit, offset, total: h.reports.length, returned: reports.length,
      nextOffset: offset + limit < h.reports.length ? offset + limit : null } } } };
  };
  const mocks = {
    '../../features/admin/reportAdminApi': load(resolve('src/features/admin/reportAdminApi.ts'), { '../../services/api/client': { apiClient: { get } } }),
    '../../features/community/api': { COMMUNITY_POST_CATEGORIES: [{ key: 'free', label: '자유' }, { key: 'theory', label: '이론' }] },
    '../../components/common/CTAButton': { __esModule: true, default: ({ testID, label, onPress }: any) => React.createElement('Pressable', { testID, onPress, accessibilityLabel: label }, label) },
    '../../components/states/ErrorNotice': { __esModule: true, default: ({ testID, message }: any) => React.createElement('Text', { testID }, message) },
    '../../components/states/WhaleLoader': { __esModule: true, default: 'WhaleLoader' },
  };
  const parts = ui.load('src/screens/admin/AdminReportParts.tsx', mocks);
  const screens: Record<string, any> = {
    list: ui.load('src/screens/admin/AdminReportsScreen.tsx', { ...mocks, './AdminReportParts': parts }).default,
    detail: ui.load('src/screens/admin/AdminReportScreen.tsx', { ...mocks, './AdminReportParts': parts }).default,
  };
  h.client = new QueryClient({ defaultOptions: { queries: { retry: 1, retryDelay: 1, staleTime: 5000 } } });
  h.signIn = (id: string, role: string) => act(() => { h.client.setQueryData(['me'], { id, role }); });
  h.client.setQueryData(['me'], { id: 'admin-1', role: 'admin' });
  h.front = 'list';
  const route = (name: 'list' | 'detail') => {
    const focus = new Set<() => void>();
    return { focus, navigate: (...args: unknown[]) => { h.navigations.push(args); }, isFocused: () => h.front === name,
      addListener: (_type: string, listener: () => void) => { focus.add(listener); return () => { focus.delete(listener); }; } };
  };
  const navigation = { list: route('list'), detail: route('detail') };
  h.settle = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((done) => setTimeout(done, 5)); }); };
  // `opened`: a report pushed over the list, which stays mounted under it as in the real stack.
  const tree = (opened: string | null) => React.createElement(QueryClientProvider, { client: h.client },
    React.createElement(screens.list, { navigation: navigation.list, route: {} }),
    opened ? React.createElement(screens.detail, { navigation: navigation.detail, route: { params: { reportId: opened } } }) : null);
  h.mount = async (opened: string | null = null) => {
    h.front = opened ? 'detail' : 'list';
    if (h.renderer) act(() => h.renderer.update(tree(opened))); else h.renderer = ui.render(tree(opened));
    await h.settle();
  };
  t.after(() => { act(() => h.renderer.unmount()); h.client.clear(); });
  h.focus = async (name: 'list' | 'detail' = h.front) => { h.front = name; act(() => { [...navigation[name].focus].forEach((listener) => listener()); }); await h.settle(); };
  h.app = async (...states: string[]) => { for (const state of states) act(() => { ui.native.AppState.currentState = state; [...appListeners].forEach((listener) => listener(state)); }); await h.settle(); };
  /** Leaves both report screens, as going back to the console does. */
  h.leave = async () => { act(() => h.renderer.update(React.createElement(React.Fragment))); await h.settle(); };
  h.stored = () => h.client.getQueryCache().findAll({ queryKey: ['admin', 'reports'] }).filter((query: any) => query.state.data !== undefined).length;
  h.blocked = () => h.nodes((id: string) => id === 'admin-reports-blocked').length;
  h.nodes = (match: (id: string) => boolean) => h.renderer.root.findAll((node: any) => typeof node.type === 'string' && match(node.props.testID ?? ''));
  h.has = (id: string) => h.nodes((testID: string) => testID === id).length > 0;
  const read = (node: any): string => (typeof node === 'string' ? node : (node?.children ?? []).map(read).join(''));
  h.text = (id: string) => read(h.nodes((testID: string) => testID === id)[0]);
  h.all = () => h.renderer.root.findAll((node: any) => node.type === 'Text').map(read).join('\n');
  h.rows = () => h.nodes((id: string) => /^admin-report-[a-z]+\d+$/.test(id)).map((node: any) => node.props.testID.replace('admin-report-', ''));
  h.press = async (id: string) => { act(() => h.nodes((testID: string) => testID === id)[0].props.onPress({ nativeEvent: {} })); await h.settle(); };
  h.more = async () => { act(() => h.renderer.root.findByType('FlatList').props.onEndReached()); await h.settle(); };
  return h;
}

describe('신고내역 관리 list', () => {
  it('shows each report: target, state, text, reason, time and the target\'s count, in the server\'s order; a row opens it', async (t) => {
    const h = harness(t);
    h.reports = [row('r3', { targetReportCount: 4 }),
      row('r2', { targetType: 'comment', targetState: 'deleted', excerpt: '지운 댓글', reason: { code: 'OTHER', label: '기타' } }),
      row('r1', { targetState: 'hidden', excerpt: null })];
    await h.mount();
    assert.deepEqual([h.requests, h.rows()], [['/operator/community/reports?limit=20&offset=0'], ['r3', 'r2', 'r1']]);
    assert.equal(h.text('admin-reports-total'), '전체 3건 · 최근 신고순');
    assert.equal(h.text('admin-report-r3'), '게시글정상본문 r3욕설·비방2026-12-24 10:00 · 누적 신고 4건');
    assert.deepEqual(['r3', 'r2', 'r1'].map((id) => h.text(`admin-report-${id}-state`)), ['정상', '삭제', '숨김']);
    assert.deepEqual([h.text('admin-report-r2-excerpt'), h.text('admin-report-r2-reason')], ['지운 댓글', '기타']);
    assert.equal(h.text('admin-report-r1-excerpt'), '보관 기간이 지나 내용이 지워졌습니다.', 'erased text is said to be gone');
    await h.press('admin-report-r2');
    assert.deepEqual(h.navigations, [['AdminReport', { reportId: 'r2' }]]);
  });

  it('pages through every report once, and reads the list again on return', async (t) => {
    const h = harness(t);
    h.reports = Array.from({ length: 45 }, (_, index) => row(`r${100 + index}`));
    await h.mount();
    assert.equal(h.rows().length, 20);
    // A report filed meanwhile moves every offset by one: the repeated row is listed once.
    h.reports.unshift(row('r99'));
    await h.more(); await h.more();
    assert.deepEqual([h.rows().length, new Set(h.rows()).size, h.rows().at(-1)], [45, 45, 'r144']);
    await h.more();
    assert.deepEqual(h.requests.map((path: string) => new URL(path, 'https://fixture.invalid').searchParams.get('offset')), ['0', '20', '40']);
    await h.focus();
    assert.equal(h.rows()[0], 'r99');
  });

  it('an empty list, a failed read and its retry', async (t) => {
    const h = harness(t);
    h.refuse = httpError(503, 'DATABASE_UNAVAILABLE');
    await h.mount();
    assert.equal(h.text('admin-reports-error'), '신고 내역을 불러오지 못했습니다.');
    h.refuse = null;
    await h.press('admin-reports-retry');
    assert.equal(h.text('admin-reports-empty'), '접수된 신고가 없습니다.');
  });
});

describe('신고 상세', () => {
  it('a reported post: reason, the reporter\'s words, text, photos and the other reports', async (t) => {
    const h = harness(t);
    h.reports = [row('r9')];
    h.details.r9 = detail('r9');
    await h.mount('r9');
    const info = h.text('admin-report-info');
    for (const part of ['게시글 (현재 정상)', '욕설·비방', '반복해서 올립니다.', '2026-12-24 10:00', '3건']) assert.equal(info.includes(part), true, part);
    assert.deepEqual([h.text('admin-report-post-body'), h.has('admin-report-comment'), h.has('admin-report-photo-0'), h.has('admin-report-photos-gone')],
      ['신고된 글의 본문입니다.', false, true, false]);
    assert.equal(h.text('admin-report-others').startsWith('같은 게시글의 다른 신고 2건'), true);
    assert.deepEqual([h.text('admin-report-other-r8').includes('광고 같아요'), h.has('admin-report-other-r7')], [true, true]);
  });

  it('a deleted comment stays readable with its post; what is gone is said to be gone', async (t) => {
    const h = harness(t);
    h.details.r9 = detail('r9', {
      report: { ...filed('r9'), targetType: 'comment', targetId: 'c1', targetState: 'deleted', targetReportCount: 60 },
      comment: { id: 'c1', body: '지워진 댓글의 원문', createdAt: '2026-12-23T02:00:00.000Z', state: 'deleted' },
      post: { ...detail('r9').post, state: 'hidden', photoCount: 2, photos: [] },
    });
    await h.mount('r9');
    assert.deepEqual([h.text('admin-report-comment-body'), h.text('admin-report-comment-state'), h.text('admin-report-post-state')], ['지워진 댓글의 원문', '삭제', '숨김']);
    assert.equal(h.text('admin-report-info').includes('입력한 내용이 없습니다.'), true);
    assert.equal(h.text('admin-report-photos-gone').startsWith('첨부 사진 2장은 볼 수 없습니다.'), true);
    assert.equal(h.text('admin-report-others').includes('최근 2건만 표시합니다.'), true);
    h.details.r9 = { ...h.details.r9 as object, comment: { id: 'c1', body: null, createdAt: '2026-12-23T02:00:00.000Z', state: 'deleted' } };
    await act(async () => { await h.client.refetchQueries(); }); await h.settle();
    assert.equal(h.text('admin-report-comment-body'), '보관 기간이 지나 내용이 지워졌습니다.');
  });

  it('an unknown report and a response of another shape are read errors, never guessed content', async (t) => {
    const h = harness(t);
    await h.mount('r9');
    assert.equal(h.text('admin-report-error'), '신고 내역을 찾을 수 없습니다.');
    h.details.r9 = detail('r9', { otherReports: undefined });
    await h.press('admin-report-retry');
    assert.equal(h.text('admin-report-error'), '신고 내역을 불러오지 못했습니다.');
  });
});

describe('who may read reports', () => {
  for (const role of ['operator', 'user']) {
    it(`${role}: nothing is requested or shown`, async (t) => {
      const h = harness(t);
      h.client.setQueryData(['me'], { id: 'member-1', role });
      h.details.r9 = detail('r9');
      await h.mount('r9');
      assert.deepEqual([h.requests, h.nodes((id: string) => id === 'admin-reports-blocked').length], [[], 2]);
    });
  }

  it('a role taken away by the server closes both screens and drops every report already read', async (t) => {
    const h = harness(t);
    h.reports = [row('r9'), row('r5')];
    h.details.r9 = detail('r9');
    await h.mount('r9');
    assert.equal(h.has('admin-report-post-body') && h.has('admin-report-r5'), true);
    h.refuse = httpError(403, 'ADMIN_FORBIDDEN');
    // Only the open report is read again; the list under it follows.
    await act(async () => { await h.client.refetchQueries({ queryKey: ['admin', 'reports', 'admin-1', 'detail', 'r9'] }); });
    await h.settle();
    assert.equal(h.nodes((id: string) => id === 'admin-reports-blocked').length, 2);
    assert.doesNotMatch(h.all(), /본문|욕설|반복해서/);
    assert.equal(h.stored(), 0);
    assert.equal(h.client.getQueryState(['me']).isInvalidated, true, 'the role is read again');
  });

  for (const [how, back] of [
    ['focus', (h: any) => h.focus('detail')],
    ['the app back from the background', (h: any) => h.app('inactive', 'background', 'active')],
  ] as const) {
    it(`an open report is read again on ${how}: one request, and a lost role closes it without a retry`, async (t) => {
      const h = harness(t);
      h.reports = [row('r9')];
      h.details.r9 = detail('r9');
      await h.mount('r9');
      h.requests.length = 0;
      await back(h);
      assert.deepEqual([h.requests, h.has('admin-report-post-body')], [['/operator/community/reports/r9'], true], 'only the screen in front');
      h.requests.length = 0;
      h.refuse = httpError(403, 'ADMIN_FORBIDDEN');
      await back(h);
      assert.equal(h.requests.filter((path: string) => path.endsWith('/r9')).length, 1, 'a refusal is final');
      assert.deepEqual([h.blocked(), h.stored()], [2, 0]);
      // Going back to the list, then the app again: nothing returns and nothing more is asked.
      const asked = h.requests.length;
      await h.mount(null);
      await h.focus('list'); await h.app('background', 'active');
      assert.deepEqual([h.requests.length, h.blocked(), h.rows(), h.stored()], [asked, 1, [], 0]);
      assert.doesNotMatch(h.all(), /본문|욕설|반복해서/);
      // Opening the screens anew (the role not read again yet) asks the server before showing anything.
      await h.leave(); await h.mount('r9');
      assert.deepEqual([h.blocked(), h.stored()], [2, 0]);
    });
  }

  it('the list in front is read again from the background, not after a momentary inactive', async (t) => {
    const h = harness(t);
    h.reports = [row('r5')];
    await h.mount();
    h.requests.length = 0;
    await h.app('inactive', 'active');
    assert.deepEqual(h.requests, []);
    h.front = 'another tab';
    await h.app('background', 'active');
    assert.deepEqual(h.requests, [], 'read when it is in front again');
    h.front = 'list';
    h.refuse = httpError(403, 'ADMIN_FORBIDDEN');
    await h.app('background', 'active');
    assert.deepEqual([h.requests.length, h.blocked(), h.rows(), h.stored()], [1, 1, [], 0]);
  });

  it('a lost connection or a server fault is not a lost role: what was read stays, with the usual one retry', async (t) => {
    const h = harness(t);
    h.reports = [row('r9')];
    h.details.r9 = detail('r9');
    await h.mount('r9');
    for (const failure of [Object.assign(new Error('Network Error'), { isAxiosError: true }), httpError(503, 'DATABASE_UNAVAILABLE')]) {
      h.refuse = failure; h.requests.length = 0;
      await h.app('background', 'active');
      assert.deepEqual([h.requests.length, h.blocked(), h.has('admin-report-post-body')], [2, 0, true]);
    }
    h.refuse = null;
    await h.app('background', 'active');
    assert.deepEqual([h.blocked(), h.has('admin-report-post-body')], [0, true]);
    // The report itself is gone: its old text does not stay.
    delete h.details.r9;
    await h.app('background', 'active');
    assert.deepEqual([h.text('admin-report-error'), h.has('admin-report-post-body'), h.blocked()], ['신고 내역을 찾을 수 없습니다.', false, 0]);
  });

  it('a report read before the role was lost cannot bring its text back when it answers late', async (t) => {
    const h = harness(t);
    h.reports = [row('r9')];
    h.details.r9 = detail('r9');
    await h.mount('r9');
    let answer!: () => void;
    const gate = new Promise<void>((done) => { answer = done; });
    h.hold = gate;
    act(() => { void h.client.refetchQueries({ queryKey: ['admin', 'reports', 'admin-1', 'detail', 'r9'] }); });
    h.hold = null;
    h.signIn('admin-1', 'user'); await h.settle();
    answer(); await h.settle();
    assert.deepEqual([h.blocked(), h.stored()], [2, 0]);
  });

  it('no report stays in the cache once its screen is closed', async (t) => {
    const h = harness(t);
    h.reports = [row('r9')];
    h.details.r9 = detail('r9');
    await h.mount('r9');
    assert.equal(h.stored(), 2);
    await h.mount(null);
    assert.equal(h.stored(), 1, 'the closed report is gone, the list under it stays');
    await h.leave();
    assert.equal(h.stored(), 0);
  });

  it('a role change seen by the app, another administrator and an ended session show none of the previous reports', async (t) => {
    const h = harness(t);
    h.reports = [row('r5')];
    await h.mount();
    assert.deepEqual(h.rows(), ['r5']);
    h.signIn('admin-1', 'user'); await h.settle();
    assert.deepEqual([h.has('admin-reports-blocked'), h.rows(), h.client.getQueryData(['admin', 'reports', 'admin-1', 'list']) === undefined], [true, [], true]);
    h.reports = [row('r6')];
    h.signIn('admin-2', 'admin'); await h.settle();
    assert.deepEqual(h.rows(), ['r6'], 'read for this administrator');
    // Logout clears the whole cache (sessionCache.ts).
    act(() => h.client.clear());
    await h.mount();
    assert.equal(h.client.getQueryData(['admin', 'reports', 'admin-2', 'list']) === undefined, true);
  });
});
