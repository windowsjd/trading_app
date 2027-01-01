import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it, type TestContext } from 'node:test';

const require = createRequire(import.meta.url);
const { friendLeagueHarness, message, sender, coded, React } = require('../../../test/friendLeagueHarness.cjs');

const REPORT = 'POST /friend-leagues/league-1/reports';
const member = (patch = {}) => ({ memberId: 'member-2', nickname: '도현', profileImageUrl: null, isMe: false, isOwner: false, accountMode: 'general', blockId: null, ...patch });
const words = (patch = {}) => ({ kind: 'message', message: message(3, { sender: sender('도현'), body: '여기 들어오면 매일 수익나요 오픈채팅 링크 줄게', ...patch }) });

async function open(t: TestContext, target: unknown, answers = {}) {
  const h = friendLeagueHarness({ answers: { [REPORT]: { replayed: false, blocked: true }, ...answers } });
  t.after(h.close);
  const Screen = h.load('src/screens/friendLeague/LeagueReportScreen.tsx').default;
  await h.start(() => React.createElement(Screen, { navigation: h.navigator, route: { params: { leagueId: 'league-1', target } } }));
  await h.flush();
  h.bodies = () => h.sent('POST', '/friend-leagues/league-1/reports').map((request: any) => request.body);
  return h;
}

describe('12 신고하기', () => {
  it('says whose message it is, needs a reason, and blocks as well unless that is taken off', async (t) => {
    const h = await open(t, words());
    assert.equal(h.text('league-report-target'), '도현님의 메시지여기 들어오면 매일 수익나요 오픈채팅 링크 줄게');
    assert.deepEqual(h.ids(/^league-report-[A-Z_]+$/u).map((id: string) => id.replace('league-report-', '')),
      ['AD_SPAM', 'ABUSE', 'FLOOD', 'PERSONAL_INFO', 'ILLEGAL_OR_SOLICITATION', 'INAPPROPRIATE_MEDIA', 'OTHER']);
    assert.deepEqual([h.disabled('league-report-submit'), h.node('league-report-block').props['aria-checked']], [true, true], 'no reason is chosen for me');
    await h.press('league-report-AD_SPAM');
    await h.type('league-report-note', '  오픈채팅으로 부르고 있어요 ');
    await h.press('league-report-submit');
    assert.deepEqual(h.bodies(), [{ messageId: 'm3', reason: 'AD_SPAM', block: true, note: '오픈채팅으로 부르고 있어요' }]);
    assert.match(h.text('league-report-done'), /신고를 접수했어요.*도현님의 메시지와 글은 이제 보이지 않아요/su);
    assert.equal(['blocks', 'community', 'friendLeague', 'friends'].every((key) => h.invalidations.includes(key)), true, 'what shows them is read again');
    await h.press('league-report-close');
    assert.deepEqual(h.stack, [['back']]);
  });

  it('without the block nothing of theirs changes; reporting again says it was already filed', async (t) => {
    const h = await open(t, words(), { [REPORT]: { replayed: true, blocked: false } });
    await h.press('league-report-block');
    await h.press('league-report-OTHER');
    await h.press('league-report-submit');
    assert.deepEqual(h.bodies(), [{ messageId: 'm3', reason: 'OTHER', block: false }]);
    assert.match(h.text('league-report-done'), /이미 신고한 메시지예요/u);
    assert.doesNotMatch(h.text('league-report-done'), /보이지 않아요/u);
    assert.equal(h.invalidations.includes('blocks'), false);
  });

  it('a refusal keeps everything chosen and can be sent again', async (t) => {
    const h = await open(t, words(), { [REPORT]: coded(429, 'COMMUNITY_RATE_LIMITED') });
    await h.press('league-report-ABUSE');
    await h.type('league-report-note', '욕설을 해요');
    await h.press('league-report-submit');
    assert.deepEqual([h.has('league-report-error'), h.node('league-report-note').props.value, h.node('league-report-ABUSE').props['aria-checked']], [true, '욕설을 해요', true]);
    h.answers[REPORT] = { replayed: false, blocked: true };
    await h.press('league-report-submit');
    assert.deepEqual([h.has('league-report-done'), h.bodies().length], [true, 2]);
  });

  it('a photo and a shared trade say what they are; a gone sender cannot be blocked', async (t) => {
    const photo = { url: 'https://cdn.example.com/league-images/a.jpg', width: 1200, height: 900 };
    const photos = await open(t, words({ kind: 'photo', body: null, photos: [photo, { ...photo, url: `${photo.url}?2` }] }));
    assert.match(photos.label('league-report-target'), /^도현님의 사진, 사진 2장$/u);
    const trade = await open(t, words({ kind: 'trade', body: '봐봐', trade: { market: 'spot', asset: { market: 'KRX', symbol: '005930', name: 'Samsung Electronics' }, action: '매도', returnRate: '2.40' } }));
    assert.match(trade.label('league-report-target'), /^도현님의 매매 공유, 삼성전자 매도 \+2\.4%\n봐봐$/u);
    const gone = await open(t, words({ sender: sender('탈퇴한 회원', { memberId: null }) }), { [REPORT]: { replayed: false, blocked: false } });
    assert.equal(gone.has('league-report-block'), false);
    await gone.press('league-report-FLOOD'); await gone.press('league-report-submit');
    assert.deepEqual(gone.bodies(), [{ messageId: 'm3', reason: 'FLOOD', block: false }]);
  });

  it('a member is reported by name; one already blocked is not offered again', async (t) => {
    const h = await open(t, { kind: 'member', member: member() });
    assert.match(h.text('league-report-target'), /신고할 멤버도현/u);
    await h.press('league-report-PERSONAL_INFO'); await h.press('league-report-submit');
    assert.deepEqual(h.bodies(), [{ memberId: 'member-2', reason: 'PERSONAL_INFO', block: true }]);
    const blocked = await open(t, { kind: 'member', member: member({ blockId: 'b1' }) }, { [REPORT]: { replayed: false, blocked: false } });
    assert.equal(blocked.has('league-report-block'), false);
  });
});
