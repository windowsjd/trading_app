import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it, type TestContext } from 'node:test';

const require = createRequire(import.meta.url);
const { friendLeagueHarness, coded, React } = require('../../../test/friendLeagueHarness.cjs');

const blocked = (blockId: string, nickname: string | null, blockedOn: string) =>
  ({ blockId, kind: nickname === null ? 'anonymous' : 'member', nickname, profileImageUrl: null, blockedOn });
const TWO = [blocked('b1', '도현', '2027-01-05'), blocked('b2', null, '2026-12-20')];

async function open(t: TestContext, answers: Record<string, unknown> = {}) {
  const h = friendLeagueHarness({ answers: { 'GET /blocks': { blocks: TWO }, ...answers } });
  t.after(h.close);
  const Screen = h.load('src/screens/my/BlockedUsersScreen.tsx').default;
  await h.start(() => React.createElement(Screen));
  await h.flush();
  h.rows = () => h.ids(/^blocked-user-b/u);
  return h;
}

describe('13 차단한 사용자', () => {
  it('names a blocked member; an anonymous author is a day and nothing else', async (t) => {
    const h = await open(t);
    assert.deepEqual(h.rows(), ['blocked-user-b1', 'blocked-user-b2']);
    assert.match(h.text('blocked-user-b1'), /^도현1월 5일 차단차단 해제$/u);
    assert.match(h.text('blocked-user-b2'), /^익명 작성자12월 20일 차단차단 해제$/u);
    assert.match(h.text(), /상대에게는 알리지 않아요/u);
  });

  it('차단 해제 takes the row away, says it, and reads again what was hidden', async (t) => {
    const h = await open(t, { 'DELETE /blocks/b1': { blockId: 'b1' } });
    h.answers['GET /blocks'] = { blocks: TWO.slice(1) };
    await h.press('blocked-user-unblock-b1');
    assert.deepEqual([h.sent('DELETE', '/blocks/b1').length, h.rows()], [1, ['blocked-user-b2']]);
    assert.match(h.text('blocked-users-ended'), /도현님을 차단 해제했어요/u);
    assert.equal(['community', 'friendLeague', 'friends'].every((key) => h.invalidations.includes(key)), true);
    h.answers['DELETE /blocks/b2'] = { blockId: 'b2' };
    h.answers['GET /blocks'] = { blocks: [] };
    await h.press('blocked-user-unblock-b2');
    assert.match(h.text('blocked-users-ended'), /^익명 작성자를 차단 해제했어요\.$/u);
    assert.equal(h.has('blocked-users-empty'), true);
  });

  it('a refusal keeps the row; one ended elsewhere leaves with the next read', async (t) => {
    const h = await open(t, { 'DELETE /blocks/b1': new Error('Network Error') });
    await h.press('blocked-user-unblock-b1');
    assert.deepEqual([h.has('blocked-users-error'), h.rows().length, h.has('blocked-users-ended')], [true, 2, false]);
    h.answers['DELETE /blocks/b1'] = coded(404, 'USER_BLOCK_NOT_FOUND');
    h.answers['GET /blocks'] = { blocks: TWO.slice(1) };
    await h.press('blocked-user-unblock-b1');
    assert.deepEqual(h.rows(), ['blocked-user-b2']);
  });

  it('a list that could not be read, or of another shape, is an error and never an empty list', async (t) => {
    for (const answer of [new Error('Network Error'), { blocks: [{ blockId: 'b1', kind: 'someone' }] }]) {
      const h = await open(t, { 'GET /blocks': answer });
      assert.deepEqual([h.has('blocked-users-empty'), h.rows()], [false, []]);
      assert.match(h.text(), /차단한 사용자를 불러오지 못했어요/u);
    }
  });
});
