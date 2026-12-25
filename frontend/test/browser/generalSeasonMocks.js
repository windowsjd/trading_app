// 일반모드 시즌 fixture transport (generalSeasonBrowser.cjs) over the full-app
// fixtures. `?gs=` inactive|upcoming|active|settling, `?next=1` a next season
// whose choice is open, `?long=1` long names and figures. Commands change the
// answers as the server would; `window.generalSeason` is the live state.
import { apiClient as existing } from './beginnerMocks';
export { useMarketTickers, useAssetTicker, useAssetCandle, useAssetOrderBook, useFuturesOrderBook, getRequestGeneration } from './beginnerMocks';
const params = new URLSearchParams(location.search);
const long = params.get('long') === '1';
const response = (data) => ({ data: { success: true, data: structuredClone(data) } });
const refused = (status, code) => Object.assign(new Error(code), { response: { status, data: { success: false, error: { code, message: code } } } });
const name = (round) => (long ? `2027 일반모드 정규 시즌 ${round} 프리미엄 리그` : `2027 시즌 ${round}`);
const SEASON = { id: 'gs-1', name: name(1), status: 'active', startAt: '2027-01-01T15:00:00.000Z', endAt: '2027-03-31T15:00:00.000Z' };
const NEXT = { id: 'gs-2', name: name(2), status: 'upcoming', startAt: '2027-03-31T15:00:00.000Z', endAt: '2027-06-30T15:00:00.000Z' };
const CAPTURED = '2027-01-05T03:00:00.000Z';
const total = long ? '123456789012.00000000' : '16500000.00000000';
const rate = long ? '123456.78000000' : '10.25000000';
const me = { state: 'ranked', reason: null, entryId: 'entry-3', baselineKrw: '15000000.00000000', baselineAt: SEASON.startAt, baselineReason: 'season_start',
  totalAssetKrw: total, pnlKrw: '1500000.00000000', returnRate: rate, rank: long ? 12345 : 3, participantCount: long ? 98765 : 1240, tier: 'diamond', valuedAt: CAPTURED };
const waiting = (reason) => ({ ...me, state: 'preparing', reason, totalAssetKrw: null, pnlKrw: null, returnRate: null, rank: null, participantCount: null, tier: null });
const state = window.generalSeason = { phase: params.get('gs') ?? 'inactive', next: params.get('next') === '1', choice: 'carry_over', chosenAt: null, used: 0, me, commands: [], requests: [] };
const nextOf = (season) => ({ season, choiceOpensAt: '2026-12-01T00:00:00.000Z', choiceClosesAt: season.startAt, choiceOpen: true, choice: state.choice, chosenAt: state.chosenAt });
function current() {
  const base = { state: state.phase, season: null, next: null, me: null, reset: null, adFundingClosed: false };
  if (state.phase === 'inactive') return base;
  if (state.phase === 'upcoming') return { ...base, next: nextOf({ ...SEASON, status: 'upcoming' }) };
  const running = state.phase === 'active';
  return { ...base, adFundingClosed: true, season: { ...SEASON, status: running ? 'active' : 'ended' }, me: running ? state.me : waiting('SEASON_SETTLING'),
    next: state.next ? nextOf(NEXT) : null,
    reset: running ? { limit: 1, used: state.used, remaining: 1 - state.used, available: state.used === 0, reason: state.used ? 'RESET_ALREADY_USED' : null, targetKrwBalance: '10000000.00000000' } : null };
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

export const apiClient = { ...existing,
  async get(path, config) {
    const url = new URL(path, 'https://fixture.invalid');
    if (url.pathname.startsWith('/general-seasons/')) state.requests.push(url.pathname);
    if (url.pathname === '/general-seasons/current') return response(current());
    if (url.pathname === '/general-seasons/ranking') return response(ranking(url.searchParams));
    if (url.pathname === '/general-seasons/results') return response({ results: state.phase === 'inactive' ? [] : results });
    return existing.get(path, config);
  },
  async put(path, body) {
    state.commands.push({ path, body });
    if (!/^\/general-seasons\/[^/]+\/choice$/.test(path)) return existing.put(path, body);
    Object.assign(state, { choice: body.choice, chosenAt: '2026-12-25T00:00:00.000Z' });
    return response(nextOf(state.phase === 'upcoming' ? { ...SEASON, status: 'upcoming' } : NEXT));
  },
  async post(path, body, config) {
    const reset = /^\/trading-accounts\/([^/]+)\/season-reset$/.exec(path);
    if (!reset) return existing.post(path, body, config);
    state.commands.push({ path, body });
    await new Promise((resolve) => setTimeout(resolve, 150));
    if (state.used) throw refused(409, 'GENERAL_SEASON_RESET_ALREADY_USED');
    state.used = 1; state.me = { ...waiting('RANKING_PENDING'), baselineKrw: '10000000.00000000', baselineReason: 'season_reset', baselineAt: '2027-01-06T00:00:00.000Z' };
    return response({ tradingAccountId: reset[1], duplicate: false, resetId: 'reset-1', seasonId: body.seasonId, sequence: 1, resetAt: '2027-01-06T00:00:00.000Z', totalAssetKrw: '10000000.00000000', remaining: 0 });
  },
};
