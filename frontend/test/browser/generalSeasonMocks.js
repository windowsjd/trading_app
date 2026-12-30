// 일반모드 시즌 fixture transport (generalSeasonBrowser.cjs) over the full-app
// fixtures. `?gs=` inactive|upcoming|active|settling, or `entry` (a season runs
// and this member has not entered it); `?next=1` an approved next season soon to
// start, `?previous=` settled|settling|not_entered|none, `?long=1` long names and
// figures, `?untouched=1` an account with its starting balance and nothing else,
// `?lost=request|answer` the first entry never reaches the server, or
// its answer never comes back. Commands change the answers as the server would; `window.generalSeason` is the live state.
import { apiClient as existing } from './beginnerMocks';
import { futuresFixture } from '../futuresFixtures.cjs';
export { useMarketTickers, useAssetTicker, useAssetCandle, useAssetOrderBook, useFuturesOrderBook, getRequestGeneration } from './beginnerMocks';
const params = new URLSearchParams(location.search);
const long = params.get('long') === '1';
const untouched = params.get('untouched') === '1';
const response = (data) => ({ data: { success: true, data: structuredClone(data) } });
const refused = (status, code) => Object.assign(new Error(code), { response: { status, data: { success: false, error: { code, message: code } } } });
const name = (round) => (long ? `2027 일반모드 정규 시즌 ${round} 프리미엄 리그` : `2027 시즌 ${round}`);
const SEASON = { id: 'gs-1', name: name(1), status: 'active', startAt: '2027-01-01T15:00:00.000Z', endAt: '2027-03-31T15:00:00.000Z' };
// Ten days ahead of the browser's clock: Home announces it two weeks before.
const NEXT = { id: 'gs-2', name: name(2), status: 'upcoming', startAt: new Date(Date.now() + 864e6).toISOString(), endAt: new Date(Date.now() + 864e7).toISOString() };
const CAPTURED = '2027-01-05T03:00:00.000Z';
const total = long ? '123456789012.00000000' : '16500000.00000000';
const rate = long ? '123456.78000000' : '10.25000000';
const me = { state: 'ranked', reason: null, entryId: 'entry-3', baselineKrw: '15000000.00000000', baselineAt: SEASON.startAt, baselineReason: 'carry_over',
  totalAssetKrw: total, pnlKrw: '1500000.00000000', returnRate: rate, rank: long ? 12345 : 3, participantCount: long ? 98765 : 1240, tier: 'diamond', valuedAt: CAPTURED, rankingCapturedAt: CAPTURED };
const waiting = (reason) => ({ ...me, state: 'preparing', reason, totalAssetKrw: null, pnlKrw: null, returnRate: null, rank: null, participantCount: null, tier: null, rankingCapturedAt: null });
const entryRequired = { ...waiting('ENTRY_REQUIRED'), state: 'entry_required', entryId: null, baselineKrw: null, baselineAt: null, baselineReason: null, valuedAt: null };
const first = params.get('gs') === 'entry';
const state = window.generalSeason = { phase: first ? 'active' : params.get('gs') ?? 'inactive', next: params.get('next') === '1', used: 0,
  me: first ? entryRequired : me, entered: null, previous: params.get('previous') ?? 'settled', lost: params.get('lost'), commands: [], requests: [] };
function current() {
  const base = { state: state.phase, season: null, next: null, me: null, entry: null, reset: null, previous: null, latestSettled: null, adFundingClosed: false };
  if (state.phase === 'inactive') return base;
  if (state.phase === 'upcoming') return { ...base, next: { season: { ...SEASON, status: 'upcoming' } } };
  const running = state.phase === 'active', entering = running && state.me.state === 'entry_required';
  return { ...base, adFundingClosed: true, season: { ...SEASON, status: running ? 'active' : 'ended' }, me: running ? state.me : waiting('SEASON_SETTLING'),
    next: state.next ? { season: NEXT } : null,
    entry: entering ? { resetAvailable: state.previous !== 'pending', resetReason: state.previous === 'pending' ? 'PREVIOUS_SEASON_PENDING' : null, targetKrwBalance: '10000000.00000000' } : null,
    previous: state.previous === 'none' ? null : { season: results[0].season, state: state.previous === 'pending' ? 'settling' : state.previous, result: state.previous === 'settled' ? results[0] : null },
    latestSettled: state.previous === 'settled' ? { seasonId: 'old-2', settledAt: results[0].settledAt } : null,
    reset: running ? { limit: 1, used: state.used, remaining: 1 - state.used, available: state.used === 0 && !entering, reason: entering ? 'ENTRY_REQUIRED' : state.used ? 'RESET_ALREADY_USED' : null, targetKrwBalance: '10000000.00000000' } : null };
}
const TIERS = ['master', 'diamond', 'platinum', 'gold', 'silver', 'bronze'];
const row = (rank) => ({ rank, seasonParticipantId: `entry-${rank}`, userId: `gs-user-${rank}`, nickname: long && rank === 2 ? '아주긴닉네임대한민국LongNickname' : `트레이더${rank}`,
  profileImageUrl: null, provisionalTier: TIERS[Math.min(5, Math.floor(rank / 4))], finalTier: null, percentile: '10', returnRate: long && rank === 1 ? rate : `${40 - rank * 2}.5`,
  totalAssetKrw: '14000000.00000000', maxDrawdown: '0', totalFillCount: 3, reachedAt: null, isMe: rank === 3, friendRelation: null, capturedAt: CAPTURED });
function ranking(query) {
  const season = { ...SEASON, status: state.phase === 'active' ? 'active' : 'ended' };
  const settling = state.phase !== 'active';
  const scope = query.get('scope') ?? 'all', limit = Number(query.get('limit') ?? 50);
  const list = settling ? [] : Array.from({ length: scope === 'friends' ? 3 : 16 }, (_, index) => row(index + 1));
  return { state: settling ? 'unavailable' : 'available', ...(settling ? { reason: 'SEASON_SETTLING', message: '-' } : {}), scope, season, rankType: 'daily', rankingDate: '2027-01-05', capturedAt: CAPTURED,
    rankings: list.slice(0, limit), pagination: { limit, offset: 0, total: list.length, returned: Math.min(limit, list.length), nextOffset: null },
    myRanking: settling ? { state: 'unavailable', reason: 'SEASON_SETTLING', message: '-' } : state.me.state === 'ranked'
      ? { ...row(3), state: 'available', rank: me.rank, returnRate: rate, totalAssetKrw: total, provisionalTier: 'diamond' }
      : { state: 'unavailable', reason: state.me.reason, message: '-' } };
}
const results = [{ entryId: 'old-2', season: { ...SEASON, id: 'old-2', name: name(4), status: 'settled', startAt: '2026-09-30T15:00:00.000Z', endAt: '2026-12-31T15:00:00.000Z' }, rank: long ? 98765 : 12, participantCount: long ? 123456 : 1240,
  tier: 'gold', returnRate: rate, baselineKrw: '15000000.00000000', totalAssetKrw: total, pnlKrw: long ? '123441789012.00000000' : '1500000.00000000', settledAt: '2027-01-01T00:10:00.000Z' },
{ entryId: 'old-1', season: { ...SEASON, id: 'old-1', name: name(3), status: 'settled', startAt: '2026-06-30T15:00:00.000Z', endAt: '2026-09-30T15:00:00.000Z' }, rank: null, participantCount: 900,
  tier: null, returnRate: null, baselineKrw: '0.00000000', totalAssetKrw: '0.00000000', pnlKrw: '0.00000000', settledAt: '2026-10-01T00:10:00.000Z' }];

/** The orders a reset would cancel: one Spot limit order and one Futures limit entry; nothing else is open. `untouched` has none of them, and no holding. */
function pendingRead(path) {
  const page = (rows) => ({ pagination: { limit: 100, offset: 0, total: rows.length, returned: rows.length, nextOffset: null } });
  const gate = { enabled: true, canCreate: true, canUseLimit: true };
  const registered = '2027-01-04T05:00:00.000Z';
  if (untouched && path === 'wallets')
    return { wallets: [['securities', 'KRW'], ['securities', 'USD'], ['crypto_spot', 'USD'], ['crypto_futures', 'USD']].map(([walletScope, currencyCode], index) => ({
      id: `w${index}`, walletScope, currencyCode, balanceAmount: index ? '0.00000000' : '10000000.00000000', reservedAmount: '0.00000000' })) };
  // The base fixture's futures account already holds no position.
  if (untouched && path === 'positions') return { state: 'available', positions: [], ...page([]) };
  if (path === 'orders') {
    const orders = untouched ? [] : [{ id: 'o1', orderId: 'o1', asset: { id: 'a1', symbol: '005930', name: '삼성전자', market: 'KRX' }, submittedAt: registered, side: 'buy', orderType: 'limit',
      status: 'submitted', quantity: long ? '123456789.000000' : '10', limitPrice: long ? '1234567890' : '65000', currencyCode: 'KRW', conditionalChildId: null }];
    return { orders, ...page(orders) };
  }
  if (path === 'futures/limit-orders') {
    const orders = untouched ? [] : [{ id: 'f1', createdAt: registered, direction: 'short', marginMode: 'cross', leverage: 100, quantity: long ? '123456789.12345678' : '0.01', limitPrice: long ? '1234567890123456.12345678' : '120000',
      reservedAmount: long ? '12345678901234.12345678' : '12', instrument: futuresFixture('general-account').catalog.instruments[0] }];
    return { orders, ...page(orders) };
  }
  if (path === 'conditional-buy-orders' || path === 'conditional-sell-orders')
    return { conditionalOrders: [], capabilities: { ...gate, canCancel: true, markets: ['KRX', 'CRYPTO_SPOT'], maxLivePerAccount: 20, condition: gate, protection: gate }, ...page([]) };
  if (path === 'futures/conditional-entries') return { entries: [], capabilities: { enabled: true, canCreate: true, maxLivePerAccount: 20 }, ...page([]) };
  if (path === 'futures/tp-sl-settings') return { settings: [], capabilities: { enabled: true, canCreate: true, canCancel: true, maxLivePerAccount: 30 }, ...page([]) };
  if (path === 'entry-tp-sl-plans') return { plans: [], entry: null, capabilities: { spot: gate, futures: gate, canCancel: true, maxPendingPerAccount: 30, maxPerEntry: 10 }, ...page([]) };
  if (path === 'protections') return { capabilities: { enabled: false, canCreateSpot: false, canCreateFutures: false, canUseSpotLimit: false, canCancel: true }, groups: [], ...page([]) };
  return null;
}

export const apiClient = { ...existing,
  async get(path, config) {
    const url = new URL(path, 'https://fixture.invalid');
    if (url.pathname.startsWith('/general-seasons/')) state.requests.push(url.pathname);
    if (url.pathname === '/general-seasons/current') return response(current());
    if (url.pathname === '/general-seasons/ranking') return response(ranking(url.searchParams));
    if (url.pathname === '/general-seasons/results') return response({ results: state.phase === 'inactive' ? [] : state.previous === 'settled' ? results : results.slice(1), settling: ['settling', 'pending'].includes(state.previous) ? [results[0].season] : [] });
    if (url.pathname.startsWith('/trading-accounts/general-account/') && first) {
      const pending = pendingRead(url.pathname.slice('/trading-accounts/general-account/'.length));
      if (pending) return response({ tradingAccountId: 'general-account', ...pending });
    }
    return existing.get(path, config);
  },
  async post(path, body, config) {
    const entry = /^\/trading-accounts\/([^/]+)\/season-entry$/.exec(path);
    if (entry) {
      state.commands.push({ path, body });
      await new Promise((resolve) => setTimeout(resolve, 150));
      if (state.entered && state.entered !== body.choice) throw refused(409, 'GENERAL_SEASON_ALREADY_ENTERED');
      const lost = state.lost; state.lost = null;
      const dropped = () => Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' });
      if (lost === 'request') throw dropped();
      const duplicate = !!state.entered, baselineKrw = body.choice === 'reset' || untouched ? '10000000.00000000' : '19000000.00000000', at = '2027-01-06T00:00:00.000Z';
      state.entered = body.choice;
      state.me = { ...waiting('RANKING_PENDING'), baselineKrw, baselineAt: at, baselineReason: body.choice === 'reset' ? 'transition_reset' : 'carry_over' };
      if (lost === 'answer') throw dropped();
      return response({ tradingAccountId: entry[1], seasonId: body.seasonId, choice: body.choice, duplicate, enteredAt: at, baselineKrw, baselineAt: at });
    }
    const reset = /^\/trading-accounts\/([^/]+)\/season-reset$/.exec(path);
    if (!reset) return existing.post(path, body, config);
    state.commands.push({ path, body });
    await new Promise((resolve) => setTimeout(resolve, 150));
    if (state.used) throw refused(409, 'GENERAL_SEASON_RESET_ALREADY_USED');
    state.used = 1; state.me = { ...waiting('RANKING_PENDING'), baselineKrw: '10000000.00000000', baselineReason: 'season_reset', baselineAt: '2027-01-06T00:00:00.000Z' };
    return response({ tradingAccountId: reset[1], duplicate: false, resetId: 'reset-1', seasonId: body.seasonId, sequence: 1, resetAt: '2027-01-06T00:00:00.000Z', totalAssetKrw: '10000000.00000000', remaining: 0 });
  },
};
