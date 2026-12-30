import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it, type TestContext } from 'node:test';
import { QUERY_KEYS } from '../../constants/queryKeys.ts';

const require = createRequire(import.meta.url);
const { generalSeasonHarness, active, entryRequired, resultRow, upcoming, INACTIVE, RANKED, SEASON_1, SEASON_2, React } = require('../../../test/generalSeasonHarness.cjs');

/**
 * GeneralSeasonSync, mounted once in MainTabs: what the server changes reaches
 * open screens without a restart or a new sign-in. The poll clock itself is
 * generalSeasonPollMs (rules.test.ts); here a re-read stands for one tick.
 */
const CURRENT = '/general-seasons/current';
const keys = QUERY_KEYS.tradingAccount;

async function sync(t: TestContext, options: Record<string, unknown> = {}) {
  const h = generalSeasonHarness(options);
  t.after(h.close);
  const Sync = h.load('src/features/generalSeason/useGeneralSeason.ts', { './api': h.api }).default;
  await h.start(() => React.createElement(Sync));
  h.reads = () => h.sent('GET', CURRENT).length;
  h.changed = async (current: unknown) => {
    h.current = current; h.invalidations.length = 0;
    await h.client.refetchQueries({ queryKey: keys.generalSeason.current(h.account.id) }); await h.flush();
  };
  h.dropped = (key: readonly unknown[]) => h.invalidations.includes(key.join('/'));
  return h;
}

describe('GeneralSeasonSync', () => {
  it('reads for a general account only: season, beginner and no account ask nothing', async (t) => {
    for (const mode of ['season', 'beginner', null]) {
      const h = await sync(t, { mode });
      await h.app('background'); await h.app('active');
      assert.equal(h.reads(), 0, String(mode));
    }
    const h = await sync(t);
    assert.equal(h.reads(), 1);
  });

  it('a first answer, and the same answer again, refresh nothing', async (t) => {
    const h = await sync(t, { current: active() });
    assert.equal(h.invalidations.length, 0);
    await h.changed(active());
    assert.equal(h.invalidations.length, 0);
  });

  it('coming back to the app reads at once', async (t) => {
    const h = await sync(t, { current: INACTIVE });
    await h.app('background');
    assert.equal(h.reads(), 1);
    h.current = active();
    await h.app('active');
    assert.equal(h.reads(), 2);
    assert.equal(h.client.getQueryData(keys.generalSeason.current('general-account')).state, 'active');
  });

  it('a season that starts with the assets carried over refreshes the leaderboard, not the balances', async (t) => {
    const h = await sync(t, { current: upcoming() });
    await h.changed(active());
    assert.equal(h.dropped(keys.generalSeason.rankingAll('general-account')), true);
    assert.equal(h.dropped(keys.generalSeason.resultsAll), true);
    assert.equal(h.dropped(keys.walletsAll('general-account')), false);
  });

  it('a transition reset, and a reset made on another device, refresh every balance, holding and order', async (t) => {
    for (const baselineReason of ['transition_reset', 'season_reset']) {
      const h = await sync(t, { current: active() });
      await h.changed(active({ me: { ...RANKED, baselineReason, baselineAt: '2027-02-01T00:00:00.000Z', baselineKrw: '10000000.00000000' } }));
      for (const key of [keys.walletsAll('general-account'), keys.portfolioAll('general-account')])
        assert.equal(h.dropped(key), true, `${baselineReason} ${key[1]}`);
      assert.equal(h.dropped(keys.generalSeason.rankingAll('general-account')), true);
    }
  });

  it('settlement ending and the next season taking over refresh the past results', async (t) => {
    const h = await sync(t, { current: active({ state: 'settling', season: { ...SEASON_1, status: 'ended' }, reset: null }) });
    await h.changed(active({ season: { ...SEASON_2, status: 'active' }, me: { ...RANKED, baselineAt: SEASON_2.startAt } }));
    assert.equal(h.dropped(keys.generalSeason.resultsAll), true);
  });

  it('settlement that finishes while the running season stays the same refreshes the results, once', async (t) => {
    const settling = { season: SEASON_1, state: 'settling', result: null };
    const h = await sync(t, { current: entryRequired({ previous: settling }) });
    const settled = entryRequired({ previous: { season: SEASON_1, state: 'settled', result: resultRow() },
      latestSettled: { seasonId: 'gs-1', settledAt: '2027-04-01T00:10:00.000Z' } });
    await h.changed(settled);
    assert.equal(h.dropped(keys.generalSeason.resultsAll), true);
    assert.equal(h.dropped(keys.walletsAll('general-account')), false);
    await h.changed(settled);
    assert.equal(h.invalidations.length, 0);
  });

  it('coming back to the app reads the results on screen again, whichever account is selected', async (t) => {
    for (const mode of ['general', 'season']) {
      const h = await sync(t, { mode, current: active() });
      h.invalidations.length = 0;
      await h.app('background');
      assert.equal(h.dropped(keys.generalSeason.resultsAll), false, mode);
      await h.app('active');
      assert.equal(h.dropped(keys.generalSeason.resultsAll), true, mode);
    }
  });

  it('a read that works again after failing refreshes what may have been missed', async (t) => {
    const h = await sync(t, { current: active() });
    await h.changed(new Error('Network Error'));
    assert.equal(h.invalidations.length, 0);
    await h.changed(active());
    assert.equal(h.dropped(keys.generalSeason.resultsAll), true);
    assert.equal(h.dropped(keys.generalSeason.rankingAll('general-account')), true);
    await h.changed(active());
    assert.equal(h.invalidations.length, 0);
  });

  it('two general accounts never compare with each other', async (t) => {
    const h = await sync(t, { current: active() });
    h.account = { ...h.account, id: 'general-other' };
    h.current = active({ me: { ...RANKED, baselineReason: 'season_reset', baselineAt: '2027-02-01T00:00:00.000Z' } });
    h.invalidations.length = 0;
    await h.update();
    assert.equal(h.reads(), 2);
    assert.equal(h.invalidations.length, 0);
    // Selecting a season account keeps nothing of the general season on screen.
    h.account = { id: 'season-account', mode: 'season', status: 'active', season: null };
    await h.update();
    await h.app('active');
    assert.equal(h.reads(), 2);
  });

  it('invalidates ranking cache when rank, tier, participantCount or rankingCapturedAt changes — and skips when already at that snapshot', async (t) => {
    const t1 = '2027-01-05T03:00:00.000Z';
    const t2 = '2027-01-05T03:05:00.000Z';
    const t3 = '2027-01-05T03:05:00.001Z';
    const h = await sync(t, { current: active({ me: { ...RANKED, rank: 2, tier: 'diamond', participantCount: 10, rankingCapturedAt: t1 } }) });
    // Ranking cache holds T1; /current moves to T2 → only rankingAll is invalidated (not results/qualification/wallets).
    const pubKey = keys.generalSeason.ranking('general-account', { scope: 'all', seasonId: 'gs-1', rankType: 'daily', limit: 3, offset: 0 });
    h.client.setQueryData(pubKey, { state: 'available', season: SEASON_1, rankType: 'daily', capturedAt: t1, pagination: { limit: 3, offset: 0, total: 10, returned: 3, nextOffset: 3 }, rankings: [], myRanking: { state: 'available', rank: 2, provisionalTier: 'diamond', returnRate: '10.00000000', totalAssetKrw: '16500000.00000000', seasonParticipantId: 'entry-me', capturedAt: t1 } });
    await h.changed(active({ me: { ...RANKED, rank: 3, tier: 'platinum', participantCount: 10, rankingCapturedAt: t2 } }));
    assert.equal(h.dropped(keys.generalSeason.rankingAll('general-account')), true);
    assert.equal(h.dropped(keys.generalSeason.resultsAll), false);
    assert.equal(h.dropped(keys.generalSeason.qualificationAll('general-account')), false);
    assert.equal(h.dropped(keys.walletsAll('general-account')), false);
    // Ranking cache is already at T3 (e.g. Ranking tab synced /current); /current updating to T3 causes zero invalidation loop.
    h.client.setQueryData(pubKey, { state: 'available', season: SEASON_1, rankType: 'daily', capturedAt: t3, pagination: { limit: 3, offset: 0, total: 11, returned: 3, nextOffset: 3 }, rankings: [], myRanking: { state: 'available', rank: 3, provisionalTier: 'platinum', returnRate: '10.00000000', totalAssetKrw: '16500000.00000000', seasonParticipantId: 'entry-me', capturedAt: t3 } });
    await h.changed(active({ me: { ...RANKED, rank: 3, tier: 'platinum', participantCount: 11, rankingCapturedAt: t3 } }));
    assert.equal(h.invalidations.length, 0);
  });

  it('rejects an out-of-order /current response older than the cached snapshot (Scenario 4)', async (t) => {
    const t1 = '2027-01-05T03:00:00.000Z';
    const t2 = '2027-01-05T03:05:00.000Z';
    const h = await sync(t, { current: active({ me: { ...RANKED, rank: 3, tier: 'platinum', rankingCapturedAt: t2 } }) });
    await h.changed(active({ me: { ...RANKED, rank: 2, tier: 'diamond', rankingCapturedAt: t1 } }));
    const stored = h.client.getQueryData(keys.generalSeason.current('general-account'));
    assert.equal(stored.me.rank, 3);
    assert.equal(stored.me.tier, 'platinum');
    assert.equal(stored.me.rankingCapturedAt, t2);
  });

  it('ignores ranking sync writes after the session generation changes (Scenario 8)', async (t) => {
    const h = generalSeasonHarness({ current: active() });
    t.after(h.close);
    const mod = h.load('src/features/generalSeason/useGeneralSeason.ts', { './api': h.api });
    const currentKey = keys.generalSeason.current('general-account');
    h.client.setQueryData(currentKey, active({ me: { ...RANKED, rank: 2, tier: 'diamond', rankingCapturedAt: '2027-01-05T03:00:00.000Z' } }));
    const oldGeneration = h.generation;
    h.generation += 1;
    mod.syncCurrentFromGeneralRanking(h.client, 'general-account', {
      state: 'available', season: SEASON_1, rankType: 'daily', rankingDate: '2027-01-05', capturedAt: '2027-01-05T03:05:00.000Z',
      pagination: { limit: 3, offset: 0, total: 10, returned: 3, nextOffset: 3 }, rankings: [],
      myRanking: { state: 'available', seasonParticipantId: 'entry-me', rank: 3, provisionalTier: 'platinum', finalTier: null, returnRate: '0', totalAssetKrw: '10001751.00000000', capturedAt: '2027-01-05T03:05:00.000Z' },
    }, oldGeneration);
    assert.equal(h.client.getQueryData(currentKey).me.rank, 2);
    assert.equal(h.invalidations.length, 0);
  });
});

describe('지난 시즌 결과 cache', () => {
  it('belongs to one member, and follows itself only while a season is being settled', async (t) => {
    const h = generalSeasonHarness({ mode: 'season' });
    t.after(h.close);
    h.answers['GET /general-seasons/results'] = { results: [], settling: [SEASON_1] };
    const { useGeneralSeasonResults } = h.load('src/features/generalSeason/useGeneralSeason.ts', { './api': h.api });
    const Reader = () => { h.read = useGeneralSeasonResults(); return null; };
    await h.start(() => React.createElement(Reader));
    const query = () => h.client.getQueryCache().find({ queryKey: keys.generalSeason.results('user-1') });
    const interval = () => query().observers[0].options.refetchInterval(query());
    assert.equal(query() !== undefined, true);
    assert.equal(interval(), 60_000);
    h.answers['GET /general-seasons/results'] = { results: [resultRow()], settling: [] };
    await h.client.refetchQueries({ queryKey: keys.generalSeason.resultsAll }); await h.flush();
    assert.equal(h.read.data.results.length, 1);
    assert.equal(interval(), false);
    // Another member: their own entry, never this one's list for a frame.
    h.client.setQueryData(['me'], { id: 'user-2' });
    h.answers['GET /general-seasons/results'] = () => new Promise(() => undefined);
    await h.update();
    assert.equal(h.read.data === undefined, true);
  });
});
