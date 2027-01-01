import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it, type TestContext } from 'node:test';

const require = createRequire(import.meta.url);
const { friendLeagueHarness, coded, React, act } = require('../../../test/friendLeagueHarness.cjs');

const ROOT = '/operator/friend-leagues/reports';
const LIST = `GET ${ROOT}`;
const filed = (id: string, patch = {}) => ({ id, reason: { code: 'AD_SPAM', label: '광고·홍보' }, note: null, createdAt: '2027-01-05T03:10:00.000Z', resolvedAt: null, ...patch });
const report = (id: string, patch = {}) => ({ ...filed(id), target: 'message', messageState: 'active', leagueName: '주식 처음방', nickname: '도현', targetReportCount: 1, ...patch });
const row = (id: string, patch = {}) => ({ ...report(id), excerpt: '오픈채팅 링크 줄게', photoCount: 0, trade: null, ...patch });
const page = (reports: unknown[], patch = {}) => ({ reports, openCount: reports.length, pagination: { limit: 20, offset: 0, total: reports.length, returned: reports.length, nextOffset: null }, ...patch });
const said = (patch = {}) => ({ sentAt: '2027-01-05T03:00:00.000Z', body: '오픈채팅 링크 줄게', trade: null, photoCount: 0, photos: [], ...patch });
const detail = (patch = {}, over = {}) => ({ report: report('r1', { note: '계속 불러요', targetReportCount: 2, ...patch }),
  member: { userId: 'user-9', nickname: '도현', profileImageUrl: null }, messages: [said()], otherReports: [filed('r2')], ...over });

async function open(t: TestContext, file: string, answers: Record<string, unknown>, role = 'admin') {
  const h = friendLeagueHarness({ answers });
  t.after(h.close);
  h.client.setQueryData(['me'], { id: 'user-1', nickname: 'mic', role });
  h.managed = [];
  const Screen = h.load(`src/screens/admin/${file}.tsx`, {
    '../../services/api/client': h.transport,
    '../community/CommunitySheets': { AccountManageSheet: ({ visible, targetUserId }: any) => (visible ? React.createElement('Sheet', { testID: 'account-sheet', targetUserId }) : null) },
    '../community/useCommunityWrite': { useCommunityBootstrap: () => ({ data: { reasons: [] } }) },
  }).default;
  const navigation = { ...h.navigator, addListener: () => () => {}, isFocused: () => true };
  await h.start(() => React.createElement(Screen, { navigation, route: { params: { reportId: 'r1' } } }));
  await h.flush();
  h.rows = () => h.ids(/^admin-chat-report-r\d+$/u).map((id: string) => id.replace('admin-chat-report-', ''));
  return h;
}

describe('신고내역 관리 › 채팅', () => {
  it('lists every chat report in the server’s order, those still to settle first', async (t) => {
    const h = await open(t, 'AdminReportsScreen', {
      'GET /operator/community/reports': { reports: [], pagination: { limit: 20, offset: 0, total: 0, returned: 0, nextOffset: null } },
      [LIST]: page([
        row('r1', { targetReportCount: 3 }),
        row('r2', { target: 'photo', excerpt: '이거 봐', photoCount: 2 }),
        row('r3', { target: 'trade', excerpt: null, trade: { market: 'spot', asset: { market: 'KRX', symbol: '005930', name: 'Samsung Electronics' }, action: '매도', returnRate: '2.40' } }),
        row('r4', { target: 'member', messageState: null, excerpt: null }),
        row('r5', { resolvedAt: '2027-01-05T04:00:00.000Z', messageState: 'gone', excerpt: null }),
      ], { openCount: 4 }),
    });
    assert.equal(h.sent('GET', ROOT).length, 0, 'the community’s reports come first');
    await h.press('admin-reports-source-chat');
    assert.deepEqual(h.rows(), ['r1', 'r2', 'r3', 'r4', 'r5']);
    assert.equal(h.text('admin-chat-reports-open'), '처리 전 4건 · 처리 전 신고부터');
    assert.match(h.text('admin-chat-report-r1'), /^메시지처리 전오픈채팅 링크 줄게광고·홍보도현 · 주식 처음방.*누적 신고 3건$/u);
    assert.deepEqual(['r2', 'r3', 'r5'].map((id) => h.text(`admin-chat-report-${id}-excerpt`)),
      ['이거 봐 · 사진 2장', '삼성전자 매도 +2.4%', '보관 기간이 지나 내용이 지워졌습니다.']);
    assert.equal(h.text('admin-chat-report-r5-state'), '처리 완료');
    await h.press('admin-chat-report-r3');
    assert.deepEqual(h.stack, [['AdminChatReport', { reportId: 'r3' }]]);
  });

  it('a failed read is an error with a retry, an empty one says so', async (t) => {
    const h = await open(t, 'AdminReportsScreen', { 'GET /operator/community/reports': new Error('Network Error'), [LIST]: coded(404, 'NOT_FOUND') });
    await h.press('admin-reports-source-chat');
    assert.equal(h.has('admin-chat-reports-error'), true);
    h.answers[LIST] = page([]);
    await h.press('admin-chat-reports-retry');
    assert.equal(h.has('admin-chat-reports-empty'), true);
  });
});

describe('채팅 신고 상세', () => {
  it('shows the copy kept at the report, the photos and the other reports, never who reported', async (t) => {
    const photo = { url: 'https://cdn.example.com/league-images/a.jpg', width: 1200, height: 900 };
    const h = await open(t, 'AdminChatReportScreen', { [`${LIST}/r1`]: { ...detail({ target: 'photo' }, { messages: [said({ photoCount: 2, photos: [photo] })] }), reporter: { nickname: '신고한사람' } } });
    const info = h.text('admin-chat-report-info');
    for (const part of ['사진 (현재 채팅방에 있음)', '도현', '주식 처음방', '광고·홍보', '계속 불러요', '2건']) assert.equal(info.includes(part), true, part);
    assert.match(h.text('admin-chat-report-messages'), /오픈채팅 링크 줄게사진 1장은 지워져서 볼 수 없습니다/u);
    assert.equal(h.node('admin-chat-report-photo-0').props.source.uri, photo.url);
    assert.match(h.text('admin-chat-report-others'), /다른 신고 1건/u);
    assert.doesNotMatch(h.text(), /신고한사람/u);
  });

  it('deleting the message is asked first and leaves the report open; settling closes it', async (t) => {
    const REMOVE = `POST ${ROOT}/r1/remove-message`, SETTLE = `POST ${ROOT}/r1/resolve`;
    const h = await open(t, 'AdminChatReportScreen', { [`${LIST}/r1`]: detail(), [REMOVE]: new Error('Network Error'), [SETTLE]: { reportId: 'r1', settled: 2, replayed: false } });
    await h.press('admin-chat-report-remove');
    assert.match(h.text('admin-chat-report-confirm'), /메시지를 삭제할까요\?/u);
    assert.equal(h.sent('POST', `${ROOT}/r1/remove-message`).length, 0);
    await h.press('admin-chat-report-confirm-confirm');
    assert.equal(h.has('admin-chat-report-confirm-error'), true);
    h.answers[REMOVE] = { reportId: 'r1', replayed: false };
    h.answers[`${LIST}/r1`] = detail({ messageState: 'deleted' });
    await h.press('admin-chat-report-confirm-confirm');
    assert.deepEqual([h.has('admin-chat-report-confirm'), h.has('admin-chat-report-remove'), h.has('admin-chat-report-settle')], [false, false, true]);
    assert.match(h.text('admin-chat-report-info'), /현재 삭제됨/u);

    h.answers[`${LIST}/r1`] = detail({ messageState: 'deleted', resolvedAt: '2027-01-05T05:00:00.000Z' });
    await h.press('admin-chat-report-settle');
    await h.press('admin-chat-report-confirm-confirm');
    assert.deepEqual([h.sent('POST', `${ROOT}/r1/resolve`).length, h.text('admin-chat-report-state'), h.has('admin-chat-report-settle')], [1, '처리 완료', false]);
  });

  it('the member’s account is managed from here while it exists', async (t) => {
    const h = await open(t, 'AdminChatReportScreen', { [`${LIST}/r1`]: detail() });
    await h.press('admin-chat-report-account');
    assert.equal(h.node('account-sheet').props.targetUserId, 'user-9');
    const gone = await open(t, 'AdminChatReportScreen', { [`${LIST}/r1`]: detail({ nickname: '탈퇴한 회원', messageState: 'gone' }, { member: null, messages: [] }) });
    assert.deepEqual([gone.has('admin-chat-report-account'), gone.has('admin-chat-report-remove')], [false, false]);
    assert.match(gone.text('admin-chat-report-info'), /탈퇴한 회원 \(탈퇴한 계정\)/u);
  });

  it('nobody but an administrator sees or asks for a report; a role taken away closes the screen', async (t) => {
    const member = await open(t, 'AdminChatReportScreen', { [`${LIST}/r1`]: detail() }, 'operator');
    assert.deepEqual([member.has('admin-reports-blocked'), member.sent('GET', `${ROOT}/r1`).length], [true, 0]);
    const h = await open(t, 'AdminChatReportScreen', { [`${LIST}/r1`]: detail(), [`POST ${ROOT}/r1/resolve`]: coded(403, 'ADMIN_FORBIDDEN') });
    await h.press('admin-chat-report-settle');
    await h.press('admin-chat-report-confirm-confirm');
    assert.equal(h.has('admin-reports-blocked'), true);
    assert.doesNotMatch(h.text(), /오픈채팅|도현/u);
    await act(async () => { await h.client.refetchQueries({ queryKey: ['admin', 'reports'] }); });
    assert.equal(h.has('admin-chat-report-info'), false);
  });
});
