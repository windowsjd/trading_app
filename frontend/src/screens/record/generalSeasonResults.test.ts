import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it, type TestContext } from 'node:test';

const require = createRequire(import.meta.url);
const { generalSeasonHarness, active, resultRow: result, INACTIVE, SEASON_1, SEASON_2, React } = require('../../../test/generalSeasonHarness.cjs');

/** 지난 시즌 결과 and 전적's 시즌모드 | 일반모드 switch, over `/general-seasons/results`. */
const PATH = 'GET /general-seasons/results';

async function start(t: TestContext, file: string, results: unknown, { settling = [], ...options }: Record<string, unknown> = {}) {
  const h = generalSeasonHarness(options);
  t.after(h.close);
  h.answers[PATH] = results instanceof Error ? results : { results, settling };
  const Screen = h.load(file, {
    // Season mode's own list, unchanged; its reads have their own suites.
    './RecordSeasonListScreen': { __esModule: true, default: () => React.createElement('SeasonRecords', { testID: 'season-records' }) },
  }).default;
  await h.start(() => React.createElement(Screen, { navigation: { navigate() {} }, route: {} }));
  return h;
}
const RESULTS = 'src/screens/record/GeneralSeasonResultsScreen.tsx';
const RECORD = 'src/screens/record/RecordModesScreen.tsx';

describe('지난 시즌 결과', () => {
  it('shows each settled season’s own final figures with its last day, not the exclusive end', async (t) => {
    const second = result({ entryId: 'entry-2', season: { ...SEASON_2, status: 'settled' }, rank: 1, tier: 'master', returnRate: '-4.5', pnlKrw: '-450000.00000000', baselineKrw: '10000000.00000000', totalAssetKrw: '9550000.00000000' });
    const h = await start(t, RESULTS, [second, result()]);
    const text = h.text('general-season-result-gs-1');
    for (const part of ['2027 시즌 1', '2027.01.02 ~ 2027.03.31', '최종 순위 · 1,240명 중', '#12', '+23.45%', '시즌 수익률', '18,517,500원', '최종 자산', '시작 자산15,000,000원', '시즌 손익+3,517,500원'])
      assert.equal(text.includes(part), true, part);
    const other = h.text('general-season-result-gs-2');
    for (const part of ['2027.04.01 ~ 2027.06.30', '#1', '9,550,000원', '-450,000원']) assert.equal(other.includes(part), true, part);
    assert.doesNotMatch(h.text(), /보상|상품|수령/u);
  });

  it('a season closed without a rank keeps its figures and says so', async (t) => {
    const h = await start(t, RESULTS, [result({ rank: null, tier: null, returnRate: null, baselineKrw: '0.00000000' })]);
    assert.match(h.text('general-season-result-gs-1-unranked'), /순위 없이 마감한 시즌입니다/u);
    assert.doesNotMatch(h.text(), /#\d|0위|\+0/u);
  });

  it('below the final-ranking criteria: the rank’s place says so and every figure stays', async (t) => {
    const h = await start(t, RESULTS, [result({ rank: null, tier: null, finalQualified: false }), result({ entryId: 'entry-2', season: { ...SEASON_2, status: 'settled' }, finalQualified: true })]);
    const text = h.text('general-season-result-gs-1');
    for (const part of ['최종 랭킹 자격 미충족', '+23.45%', '18,517,500원', '시즌 손익+3,517,500원']) assert.equal(text.includes(part), true, part);
    assert.equal(h.has('general-season-result-gs-1-unranked'), false, 'one reason, not two');
    assert.doesNotMatch(text, /#\d/u);
    assert.match(h.text('general-season-result-gs-2'), /#12/u);
  });

  it('no settled season is an empty state, a failed read can be retried', async (t) => {
    const empty = await start(t, RESULTS, []);
    assert.equal(empty.has('general-season-results-empty'), true);
    assert.match(empty.text(), /아직 끝난 시즌이 없습니다/u);
    const failed = await start(t, RESULTS, new Error('Network Error'));
    assert.match(failed.text(), /지난 시즌 결과를 불러오지 못했습니다/u);
    assert.doesNotMatch(failed.text(), /아직 끝난 시즌이 없습니다/u);
  });
});

describe('지난 시즌 결과 while a season is being settled', () => {
  const settling = [{ ...SEASON_2, status: 'ended' }];

  it('says the season is being worked out — never that no season has ended — and keeps the earlier results', async (t) => {
    const first = await start(t, RESULTS, [], { settling: [{ ...SEASON_1, status: 'ended' }] });
    assert.match(first.text('general-season-settling-gs-1'), /2027 시즌 1.*2027\.01\.02 ~ 2027\.03\.31.*시즌 결과를 집계하고 있어요/u);
    assert.doesNotMatch(first.text(), /아직 끝난 시즌이 없습니다/u);
    const later = await start(t, RESULTS, [result()], { settling });
    assert.equal(later.has('general-season-settling-gs-2') && later.has('general-season-result-gs-1'), true);
    // Nothing about the season being settled looks like a result.
    assert.doesNotMatch(later.text('general-season-settling-gs-2'), /#|%|원/u);
  });

  it('the settled result takes its place on the open screen without leaving it', async (t) => {
    const h = await start(t, RESULTS, [result()], { settling });
    h.answers[PATH] = { results: [result({ entryId: 'entry-2', season: { ...SEASON_2, status: 'settled' }, rank: 4 }), result()], settling: [] };
    await h.client.invalidateQueries({ queryKey: ['tradingAccount', 'generalSeasonResults'] }); await h.flush();
    assert.equal(h.has('general-season-settling-gs-2'), false);
    assert.equal(h.has('general-season-result-gs-2') && h.has('general-season-result-gs-1'), true);
    assert.equal(h.requests.filter((request: { path: string }) => request.path === '/general-seasons/results').length, 2);
  });
});

describe('전적', () => {
  it('without a general season it is season mode’s record screen, as before', async (t) => {
    for (const results of [[], new Error('404')]) {
      const h = await start(t, RECORD, results, { current: INACTIVE });
      assert.equal(h.has('season-records'), true);
      assert.equal(h.has('record-mode-general'), false);
    }
  });

  it('opens on the selected account’s mode and never mixes the two lists', async (t) => {
    const h = await start(t, RECORD, [result()]);
    assert.equal(h.has('general-season-result-gs-1'), true);
    assert.equal(h.has('season-records'), false);
    await h.press('record-mode-season');
    assert.deepEqual([h.has('season-records'), h.has('general-season-result-gs-1')], [true, false]);
    const season = await start(t, RECORD, [result()], { mode: 'season' });
    assert.deepEqual([season.has('season-records'), season.has('general-season-result-gs-1')], [true, false]);
    await season.press('record-mode-general');
    assert.equal(season.has('general-season-result-gs-1'), true, 'reachable from a season account too');
  });

  it('a season account whose general season is still being settled has the switch too', async (t) => {
    const h = await start(t, RECORD, [], { mode: 'season', settling: [{ ...SEASON_1, status: 'ended' }] });
    await h.press('record-mode-general');
    assert.equal(h.has('general-season-settling-gs-1'), true);
  });

  it('during the first season there is the switch, and no result yet', async (t) => {
    const h = await start(t, RECORD, [], { current: active() });
    assert.equal(h.has('record-mode-general'), true);
    assert.equal(h.has('general-season-results-empty'), true);
  });
});
