// 친구 리그 fixture transport (friendLeagueBrowser.cjs) over the full-app
// fixtures: the design's own members and figures (docs … friend-league/screens).
// `?league=` five|large|none|paused|owner|preparing|first|start|two|full3|failed;
// `?result=1` an unopened result (`?ended=` how that round ended), `?invites=2` friends' invitations, `?long=1` long names.
// Commands change the answers as the server would; `window.friendLeague` is the live state.
import { apiClient as existing } from './generalSeasonMocks';
export { useMarketTickers, useAssetTicker, useAssetCandle, useAssetOrderBook, useFuturesOrderBook, getRequestGeneration } from './generalSeasonMocks';

const params = new URLSearchParams(location.search);
const kind = params.get('league') ?? 'five';
const long = params.get('long') === '1';
const response = (data) => ({ data: { success: true, data: structuredClone(data) } });
const refused = (status, code) => Object.assign(new Error(code), { response: { status, data: { success: false, error: { code, message: code } } } });
const DAY = 86_400_000, START = Date.parse('2026-12-28T01:00:00.000Z');
const name = (value, stretched) => (long ? stretched : value);

const FIVE = [
  ['민수', '4.40', 2, [0, -0.6, 0.3, 1, 0.6, 0.7, 0.8, 2, 3.1, 4.4]], ['me', '3.10', 1, [0, 0.8, 1.6, 2.4, 2.1, 2.2, 2, 2.9, 3.4, 3.1]],
  ['지훈', '0.60', 3, [0, 1.2, 0.8, 0.3, 0.9, 0.9, 0.9, 0.2, 0.5, 0.6], 'beginner'], ['서연', '-0.80', 4, [0, -0.3, -1, -1.6, -1.2, -1.2, -1.3, -0.9, -1.1, -0.8]], ['도현', null, null, []],
];
const LARGE = ('준호 12.4|민지 9.8|시우 8.1|하준 7.3|서윤 6.6|도윤 6.1|예린 5.4|주원 4.9|지아 4.5|건우 4.1|수빈 3.8|현서 3.4|은우 3.1|채원 2.8|재윤 2.5|유진 2.2|me 1.9|태호 1.7|소율 1.4|승현 1.2|다은 1.0|정우 0.8|'
  + '가은 0.6|민재 0.4|하린 0.3|성민 0.1|나연 -0.1|우진 -0.3|지원 -0.5|동현 -0.8|세아 -1.0|규민 -1.3|혜진 -1.6|상우 -1.9|유나 -2.3|찬영 -2.6|보라 -3.0|진호 -3.4|미소 -3.9|영재 -4.3|수아 -4.8|태윤 -5.4|아름 -6.1|경민 -6.9|'
  + '예은 -7.8|석진 -8.8|다빈 -9.9|한결 -11.3').split('|').map((entry) => entry.split(' '));
const LARGE_LINES = { 준호: [0, 1.1, 0.7, 2.6, 4.1, 3.8, 6.2, 8.9, 10.6, 12.4], 유진: [0, -0.8, 0.4, 1.6, 1.1, 2.4, 3.1, 2.6, 2.9, 2.2], me: [0, 0.6, 1.5, 0.9, -0.4, 0.3, -0.6, 0.4, 1.2, 1.9], 태호: [0, -0.5, -1.4, -0.9, 0.2, 1.3, 0.8, 1.6, 1, 1.7] };
const at = (index) => new Date(START + index * DAY).toISOString();
const line = (id, values) => ({ entryId: id, points: values.map((value, index) => ({ at: at(index), returnRate: value.toFixed(2) })) });
const NICK = { 민수: name('민수', '수익률천재민수입니다'), 지훈: name('지훈', 'JihoonTheTrader') };
const standing = ([id, rate, previousRank, , mode], index) => ({ entryId: id, nickname: id === 'me' ? 'mic' : NICK[id] ?? id, profileImageUrl: null, isMe: id === 'me',
  accountMode: mode ?? 'general', rank: rate === null ? null : index + 1, returnRate: rate === null ? null : Number(rate).toFixed(2), previousRank: rate === null ? null : previousRank ?? index + 1, left: false });
const chasing = (target, rank, nickname, gap) => ({ kind: 'chasing', target, rank, nickname, gap });
const ROUND = { roundId: 'round-2', roundNo: 2, status: 'running', startDate: '2026-12-28', endDate: '2027-01-10', daysLeft: 5, rankedCount: 4, capturedAt: at(9), winnerText: null };
const board = (rows, series, headline, large = false) => ({ headline, large, standings: rows.map(standing),
  graph: { startAt: at(0), endAt: '2027-01-10T15:00:00.000Z', untilAt: at(9), series } });
const EMPTY = { headline: null, large: false, standings: [], graph: null };
const me = (canChangeAccount = false) => ({ memberId: 'member-me', tradingAccountId: 'general-account', canChangeAccount });
const league = (patch) => ({ leagueId: 'league-1', name: name('주식 처음방', '투자동아리친구들모여라스무글자리그방'), status: 'active', isOwner: false, memberCount: 5, maxMembers: 50, ...patch });

const LEAGUES = {
  five: { league: league(), round: ROUND, ...board(FIVE, FIVE.slice(0, 4).map(([id, , , values]) => line(id, values)), chasing('leader', 2, NICK['민수'], '1.3')), me: me(), hasPastRounds: true },
  large: { league: league({ leagueId: 'league-2', name: '투자 동아리', memberCount: 48 }), round: { ...ROUND, rankedCount: 48 },
    ...board(LARGE, ['준호', '유진', 'me', '태호'].map((id) => line(id, LARGE_LINES[id])), chasing('above', 17, '유진', '0.3'), true), me: me(), hasPastRounds: true },
  start: { league: league(), round: { ...ROUND, roundNo: 1, startDate: '2027-01-05', endDate: '2027-01-18', daysLeft: 13, rankedCount: 0, capturedAt: null },
    ...board(FIVE.map(([id]) => [id, null, null, []]), [], { kind: 'not_traded' }), me: me(true), hasPastRounds: false },
  first: { league: league(), round: { ...ROUND, daysLeft: 0 }, ...board([FIVE[1], FIVE[0], ...FIVE.slice(2)], FIVE.slice(0, 4).map(([id, , , values]) => line(id, values)),
    { kind: 'leading', tied: false, next: { rank: 2, nickname: NICK['민수'], gap: '1.3' } }), me: me(), hasPastRounds: false },
  paused: { league: league({ status: 'paused' }), round: null, ...EMPTY, me: me(), hasPastRounds: true },
  owner: { league: league({ status: 'paused', isOwner: true }), round: null, ...EMPTY, me: me(), hasPastRounds: true },
  preparing: { league: league(), round: null, ...EMPTY, me: me(), hasPastRounds: true },
};
const past = (patch) => ({ ...ROUND, roundId: 'round-1', roundNo: 1, status: 'finalized', startDate: '2026-12-14', endDate: '2026-12-27', daysLeft: 0, winnerText: '마지막 날 추월했어요',
  leagueId: 'league-1', leagueName: league().name, myRank: 2, myReturnRate: '4.80', winners: ['민수'], ...patch });
const PAST = [past(), past({ roundId: 'round-0', startDate: '2026-11-30', endDate: '2026-12-13', winners: ['mic', '지훈', '서연'], myRank: 1, myReturnRate: '12.30' }),
  past({ roundId: 'round-00', startDate: '2026-11-16', endDate: '2026-11-29', winners: [], myRank: null, myReturnRate: null, winnerText: null })];

// ---- a round that is over (19-21): `?ended=` two|three|me|idle|untraded|large|paused|left, else the design's own end
const ended = params.get('ended') ?? '';
const DAILY = { 민수: [0, -0.6, 0.3, 1, 0.6, 0.7, 0.8, 2, 3.1, 4.4, 3.9, 4.8, 5.2, 4.6, 5.6], me: [0, 0.8, 1.6, 2.4, 2.1, 2.2, 2, 2.9, 3.4, 3.1, 3.6, 4.3, 5.5, 5.1, 4.8],
  지훈: [0, 1.2, 0.8, 0.3, 0.9, 0.9, 0.9, 0.2, 0.5, 0.6, 1.4, 0.9, -0.4, 0.3, 1.1], 서연: [0, -0.3, -1, -1.6, -1.2, -1.2, -1.3, -0.9, -1.1, -0.8, -0.5, -0.2, 0.3, 0.1, 0.4],
  도현: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, -0.3, -0.8, -0.5, -1.2, -0.9] };
const END = Object.entries(DAILY).map(([id, values]) => [id, values.at(-1), null, values]);
const swapped = (first, second) => [first, second, ...END.slice(2)];
const FINAL = { me: swapped(['me', 5.6, null, DAILY['민수']], ['민수', 4.8, null, DAILY.me]), untraded: [END[0], ...END.slice(2), ['me', null, null, []]], idle: END.map(([id]) => [id, null, null, []]), large: LARGE }[ended] ?? END;
const result = () => {
  const tied = { two: 2, three: 3 }[ended] ?? 1;
  const lines = ended === 'large' ? ['준호', '유진', 'me', '태호'].map((id) => line(id, LARGE_LINES[id])) : FINAL.filter(([, rate]) => rate !== null).map(([id, , , values]) => line(id, values));
  const headline = ended === 'me' ? { kind: 'leading', tied: false, next: { rank: 2, nickname: NICK['민수'], gap: '0.8' } } : ended === 'large' ? chasing('above', 17, '유진', '0.3')
    : ['untraded', 'idle'].includes(ended) ? { kind: 'not_traded' } : chasing('leader', 2, NICK['민수'], '0.8');
  const standings = board(FINAL, lines, null).standings.map((row, index) => (index < tied && tied > 1 ? { ...row, isMe: false, entryId: `winner-${index}`, nickname: ['민수', '서연', '도현'][index], rank: 1, returnRate: '5.60' } : row));
  return { league: { leagueId: 'league-1', name: league().name, status: ended === 'paused' || ended === 'idle' ? 'paused' : 'active', isMember: ended !== 'left', isOwner: ended === 'paused' },
    round: { ...ROUND, roundId: 'round-1', status: 'finalized', daysLeft: 0, rankedCount: standings.filter((row) => row.rank !== null).length,
      winnerText: ended === 'idle' ? null : tied > 1 ? '수익률까지 똑같은 공동 우승이에요' : '마지막 날 역전으로 1위에 올랐어요' },
    ...board(FINAL, lines, headline, ended === 'large'), graph: lines.length ? { startAt: at(0), endAt: '2027-01-10T15:00:00.000Z', untilAt: '2027-01-10T15:00:00.000Z', series: lines } : null, standings, resultSeen: state.seen };
};

const shown = { full3: ['five', 'large', 'first'], two: ['five', 'large'], none: [] }[kind] ?? [kind];
const state = window.friendLeague = { order: shown.map((key) => LEAGUES[key]?.league.leagueId ?? 'league-1'), requests: [],
  byId: Object.fromEntries(shown.map((key) => LEAGUES[key]).filter(Boolean).map((value) => [value.league.leagueId, value])), result: params.get('result') === '1', seen: params.get('seen') === '1' };
if (kind === 'full3') { state.byId['league-1'] = LEAGUES.five; state.byId['league-3'] = { ...LEAGUES.first, league: league({ leagueId: 'league-3', name: '회사 동기' }) }; state.order = ['league-1', 'league-2', 'league-3']; }
const mine = (value) => value.standings.find((row) => row.isMe);
const item = (value) => ({ leagueId: value.league.leagueId, tradingAccountId: params.get('rooms') === 'other' ? 'beginner-account' : value.me.tradingAccountId, name: value.league.name, status: value.league.status, isOwner: value.league.isOwner, memberCount: value.league.memberCount,
  daysLeft: value.round?.daysLeft ?? null, rank: mine(value)?.rank ?? null, returnRate: mine(value)?.returnRate ?? null });
const unseen = () => (state.result ? [{ leagueId: 'league-1', leagueName: league().name, roundId: 'round-1', rankedCount: result().round.rankedCount }] : []);
/** Direct invitations that wait for an answer (`?invites=n`), and the app friends of 06. */
state.invites = [{ inviteId: 'invite-1', leagueName: league().name, inviterNickname: NICK['민수'] }, { inviteId: 'invite-2', leagueName: '코인 연구소', inviterNickname: '서연' }].slice(0, Number(params.get('invites') ?? 0));
state.friends = [['재민', 'none'], [name('hana', '수익률천재하나입니다짱'), 'none'], ['도윤', 'invited'], ...(long ? [['태오', 'removed'], ['유진', 'none'], ['세아', 'none'], ['찬영', 'none']] : [])]
  .map(([nickname, invited2]) => ({ userId: `user-${nickname}`, nickname, profileImageUrl: null, state: invited2 }));
/** 23's figures (`?behind=1`): two leagues of the account that is about to be reset. */
const behind = () => [['주식 처음방', 5, 3, '-12.40'], ['대학 동기 리그', 12, 4, '-6.10']].map(([title, daysLeft, rank, returnRate], index) =>
  ({ ...item(LEAGUES.five), leagueId: `league-${index + 1}`, name: long && index === 0 ? league().name : title, daysLeft, rank, returnRate }));
const list = () => ({ leagues: params.get('behind') === '1' ? behind() : state.order.map((id) => item(state.byId[id])), maxLeagues: 3, maxMembers: 50, invites: state.invites, unseenResults: unseen(), hasFormerResults: params.get('former') === '1' });
function home() {
  const value = state.byId[state.order[0]];
  if (!value) return { result: unseen()[0] ?? null, league: null };
  const rival = value.headline?.nickname ?? value.headline?.next?.nickname;
  const points = (test) => value.graph?.series.find((one) => test(value.standings.find((row) => row.entryId === one.entryId)))?.points ?? [];
  return { result: unseen()[0] ?? null, league: { leagueId: value.league.leagueId, name: value.league.name, status: value.league.status, daysLeft: value.round?.daysLeft ?? null,
    headline: value.headline, points: points((row) => row.isMe), rivalPoints: rival ? points((row) => row.nickname === rival) : [] } };
}
const accounts = () => ({ accounts: [{ mode: 'general', tradingAccountId: params.get('own') === 'beginner' ? null : 'general-account', seasonEntryRequired: params.get('gs') === 'entry' },
  { mode: 'beginner', tradingAccountId: 'beginner-account', seasonEntryRequired: false }], seasonRunning: ['active', 'entry'].includes(params.get('gs')) });
const invited = LEAGUES.five;
const preview = (body) => {
  if (body.code && body.code !== 'K7M2PQ') throw refused(404, 'FRIEND_LEAGUE_CODE_NOT_FOUND');
  if (body.token === 'ended') throw refused(410, 'FRIEND_LEAGUE_INVITE_EXPIRED');
  return { league: { leagueId: 'league-1', name: invited.league.name, status: 'active', memberCount: 5 }, daysLeft: 5, inviterNickname: NICK['민수'],
    isMember: state.order.includes('league-1'), lockedTradingAccountId: null };
};

// ---- the league chat (07): the design's own conversation, one room per league
const clock = (time) => new Date(`2027-01-05T${time}:00+09:00`).toISOString();
/** A drawing in place of a photo: a chart on a desk. */
const DESK = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="780"><rect width="1200" height="780" fill="#e8ecef"/><rect y="560" width="1200" height="220" fill="#c9ad8a"/><rect x="180" y="90" width="720" height="450" rx="16" fill="#11151a"/><path d="M260 250v80M340 210v90M420 300v70M500 260v90M580 340v80M660 400v60M740 380v80M820 430v50" stroke="#4d8df0" stroke-width="34"/><rect x="480" y="540" width="120" height="50" fill="#2a3038"/><rect x="230" y="660" width="620" height="60" rx="10" fill="#f6f7f8"/></svg>')}`;
const SENDERS = { 민수: NICK['민수'], 지훈: NICK['지훈'] };
const from = (who) => (who === 'me' ? { memberId: 'member-me', nickname: 'mic', profileImageUrl: null, isMe: true } : { memberId: `member-${who}`, nickname: SENDERS[who] ?? who, profileImageUrl: null, isMe: false });
const said = (who, time, patch) => ({ kind: 'text', state: 'shown', sender: from(who), sentAt: clock(time), clientRequestId: null, body: null, photos: [], trade: null, system: null, ...(typeof patch === 'string' ? { body: patch } : patch) });
const event = (time, name2, patch) => ({ ...said('me', time, {}), kind: 'system', sender: null, system: { event: name2, subject: null, object: null, endDate: null, ...patch } });
const numbered = (list2) => list2.map((one, index) => ({ messageId: `m${index + 1}`, seq: index + 1, ...one }));
const TALK = numbered([
  event('09:01', 'round_started', { endDate: '2027-01-10' }), event('09:20', 'joined', { subject: '도현' }),
  said('서연', '12:47', '다들 뭐 들고 있어?'),
  said('지훈', '13:02', { kind: 'photo', photos: [{ url: DESK, width: 1200, height: 780 }] }), said('지훈', '13:02', long ? '어제 샀는데 이게 뭐야 https주소처럼아주아주길게이어지는말도화면밖으로나가지않아야해요abcdefghijklmnopqrstuvwxyz' : '어제 샀는데 이게 뭐야'),
  event('14:20', 'leader_changed', { subject: NICK['민수'], object: 'mic' }),
  said('민수', '14:21', '드디어 1위'), said('me', '14:22', '아직 5일 남았어'),
  said('me', '14:25', { kind: 'trade', trade: { market: 'spot', asset: long ? { market: 'NASDAQ', symbol: 'LONGX', name: 'Alphabet Inc. Class A Common Stock' } : { market: 'KRX', symbol: '005930', name: 'Samsung Electronics' }, action: name('매도', '일부 매도'), returnRate: '2.40' } }),
  said('도현', '14:30', '나 이제 시작하려는데 뭐부터 해야 돼?'),
]);
const BIG = numbered([said('준호', '14:28', '다음 모임 때 매매 복기 같이 하자'), said('민지', '14:30', '좋아, 이번 주는 반도체로?')]);
state.rooms = { 'league-1': params.get('chat') === 'empty' ? [] : TALK, 'league-2': BIG };
state.unread = { 'league-1': 1, 'league-2': 24 };
state.notify = { 'league-1': { notifyMessages: true, notifyRank: true }, 'league-2': { notifyMessages: false, notifyRank: true } };
state.failSends = params.get('chat') === 'failed';
const roomOf = (id) => (state.rooms[id] ??= []);
const readable = (message) => message.kind !== 'system' && message.state === 'shown';
const card = (id) => ({ messages: roomOf(id).filter(readable).slice(-2), unread: state.unread[id] ?? 0, lastSeq: roomOf(id).at(-1)?.seq ?? 0, notifyMessages: true, notifyRank: true, ...state.notify[id] });
/** A message arrives: `window.friendLeague.say('league-1', '민수', '안녕')`. */
state.say = (id, who, patch) => {
  const room = roomOf(id), seq = (room.at(-1)?.seq ?? 0) + 1;
  const message = { messageId: `m${seq}`, seq, ...said(who, '14:31', patch) };
  room.push(message);
  state.emit(id, { type: 'friend_league_messages', after: seq - 1, upTo: seq, messages: [message] });
  return message;
};
const listeners = new Map();
state.emit = (leagueId, payload) => { for (const [listener, spec] of [...listeners]) if (spec.leagueId === leagueId) listener({ kind: 'message', payload: { leagueId, ...payload } }); };
/** The app's shared socket, answered from this page. */
export const getRealtimeSocketManager = () => ({ subscribe: (spec, listener) => {
  listeners.set(listener, spec);
  setTimeout(() => { if (listeners.has(listener)) listener({ kind: 'message', payload: { type: 'subscribed', channel: 'friend_league', leagueId: spec.leagueId, lastSeq: roomOf(spec.leagueId).at(-1)?.seq ?? 0 } }); }, 0);
  return () => listeners.delete(listener);
} });
const photoFile = (index) => ({ uri: DESK, name: `photo-${index}.jpg`, type: 'image/jpeg', width: 1200, height: 780 });
export const pickCommunityPhotos = async (remaining) => Array.from({ length: Math.min(remaining, Number(params.get('photos') ?? 1)) }, (_, index) => ({ ...photoFile(index), uri: `${DESK}#${Date.now()}-${index}` }));

const MEMBERS = [['me', 'general'], ['민수', 'general', true], ['지훈', 'beginner'], ['서연', 'general'], ['도현', 'general']];
state.owner = params.get('role') === 'member' ? '민수' : 'me';
state.members = MEMBERS.map(([who, accountMode]) => ({ ...from(who), isMe: who === 'me', accountMode, blockId: null, key: who }));
state.removed = [{ memberId: 'member-old', nickname: 'chart_king', profileImageUrl: null, removedOn: '2027-01-03' }];
const members = () => ({ isOwner: state.owner === 'me', members: state.members.map(({ key, ...one }) => ({ ...one, isOwner: key === state.owner })), removed: state.owner === 'me' ? state.removed : [] });
function chat(method, leagueId, part, id, act, body, query) {
  const room = roomOf(leagueId), lastSeq = room.at(-1)?.seq ?? 0;
  if (part === 'members' && !id) return members();
  if (part === 'members') {
    const member = state.members.find((one) => one.memberId === id);
    if (act === 'remove') { state.members = state.members.filter((one) => one !== member); state.removed = [{ memberId: id, nickname: member.nickname, profileImageUrl: null, removedOn: '2027-01-05' }, ...state.removed]; return { removed: true }; }
    if (act === 'allow') { state.removed = state.removed.filter((one) => one.memberId !== id); return { allowed: true }; }
    state.owner = member.key;
    return { ownerMemberId: id };
  }
  if (part === 'membership') { state.order = state.order.filter((other) => other !== leagueId); return { left: true, closed: false }; }
  if (part === 'notifications') {
    state.notify[leagueId] = { ...card(leagueId), ...(body.messages === undefined ? {} : { notifyMessages: body.messages }), ...(body.rank === undefined ? {} : { notifyRank: body.rank }) };
    const { notifyMessages, notifyRank } = state.notify[leagueId];
    state.notify[leagueId] = { notifyMessages, notifyRank };
    return state.notify[leagueId];
  }
  if (part === 'read') { state.unread[leagueId] = 0; return { lastReadSeq: body.seq }; }
  if (part === 'media') return { messages: room.filter((one) => readable(one) && (one.photos.length || one.trade)).reverse(), hasMore: false };
  if (part !== 'messages') return undefined;
  if (method === 'DELETE') { const at = room.findIndex((one) => one.messageId === id); room[at] = { ...room[at], state: 'deleted', body: null, photos: [], trade: null }; return { messageId: id }; }
  if (method === 'POST') {
    if (state.failSends) throw new Error('Network Error');
    if (id === 'trades') {
      const trade = shared(body.tradeKey);
      if (room.some((one) => one.tradeKey === body.tradeKey)) throw refused(409, 'FRIEND_LEAGUE_TRADE_ALREADY_SHARED');
      const message = { messageId: `m${lastSeq + 1}`, seq: lastSeq + 1, ...said('me', '14:32', { kind: 'trade', trade, body: body.body ?? null }), clientRequestId: body.clientRequestId };
      room.push({ ...message, tradeKey: body.tradeKey });
      return { message, replayed: false };
    }
    const photos = id === 'photos';
    const clientRequestId = photos ? JSON.parse(body.get('payload')).clientRequestId : body.clientRequestId;
    const message = { messageId: `m${lastSeq + 1}`, seq: lastSeq + 1, ...said('me', '14:32', photos ? { kind: 'photo', photos: body.getAll('photos').map(() => ({ url: DESK, width: 1200, height: 780 })) } : body.body), clientRequestId };
    room.push(message);
    return { message, replayed: false };
  }
  const { after, before, limit } = query;
  const rest = room.filter((one) => (after !== undefined ? one.seq > after : one.seq < (before ?? Infinity)));
  return { messages: after !== undefined ? rest.slice(0, limit) : rest.slice(-limit), hasMore: rest.length > limit, lastSeq, lastReadSeq: 0 };
}

// ---- reports and blocks (12, 13) and the administrators' chat reports (`?me=admin`)
const blocked = (blockId, nickname, blockedOn) => ({ blockId, kind: nickname === null ? 'anonymous' : 'member', nickname, profileImageUrl: null, blockedOn });
state.blocks = params.get('blocks') === 'none' ? [] : [blocked('block-1', 'chart_king', '2027-01-04'), blocked('block-2', name('돈벌자77', '수익률천재민수입니다짱'), '2026-12-28'), blocked('block-3', null, '2026-12-20')];
/** Their messages stay as a line, as the room's next read says. */
const hide = (member) => {
  const block = blocked(`block-${member.key}`, member.nickname, '2027-01-05');
  state.blocks.unshift(block); member.blockId = block.blockId;
  for (const id of Object.keys(state.rooms)) state.rooms[id] = state.rooms[id].map((one) => (one.sender?.memberId === member.memberId ? { ...one, state: 'blocked', sender: null, body: null, photos: [], trade: null } : one));
  return block;
};
const REPORTS = [['report-1', 'message', 'chart_king', { excerpt: '수익 보장해 드려요. 단톡방 링크 드릴게요', targetReportCount: 2 }], ['report-2', 'photo', '지훈', { excerpt: '어제 샀는데 이게 뭐야', photoCount: 1, reason: { code: 'INAPPROPRIATE_MEDIA', label: '부적절한 사진' } }],
  ['report-3', 'trade', '민수', { trade: { market: 'spot', asset: { market: 'KRX', symbol: '005930', name: 'Samsung Electronics' }, action: '매도', returnRate: '2.40' }, reason: { code: 'OTHER', label: '기타' } }],
  ['report-4', 'member', name('돈벌자77', '수익률천재민수입니다짱'), { messageState: null, resolvedAt: clock('13:00') }]]
  .map(([id, target, nickname, patch]) => ({ id, target, nickname, leagueName: league().name, reason: { code: 'AD_SPAM', label: '광고·리딩방' }, note: id === 'report-1' ? '들어오자마자 계속 불러요' : null, createdAt: clock('14:40'), resolvedAt: null,
    messageState: 'active', targetReportCount: 1, excerpt: null, photoCount: 0, trade: null, ...patch }));
state.reports = REPORTS;
function admin(id, act) {
  if (!id) return { reports: state.reports, openCount: state.reports.filter((one) => !one.resolvedAt).length, pagination: { limit: 20, offset: 0, total: state.reports.length, returned: state.reports.length, nextOffset: null } };
  const at = state.reports.findIndex((one) => one.id === id), { excerpt, photoCount, trade, ...report } = state.reports[at];
  if (act === 'remove-message') { state.reports[at] = { ...state.reports[at], messageState: 'deleted' }; return { reportId: id, replayed: false }; }
  if (act === 'resolve') { state.reports[at] = { ...state.reports[at], resolvedAt: clock('15:00') }; return { reportId: id, settled: 1, replayed: false }; }
  return { report, member: { userId: 'user-9', nickname: report.nickname, profileImageUrl: null }, messages: [{ sentAt: clock('14:38'), body: excerpt, trade, photoCount, photos: photoCount ? [{ url: DESK, width: 1200, height: 780 }] : [] }],
    otherReports: report.targetReportCount > 1 ? [{ id: 'report-9', reason: { code: 'FLOOD', label: '도배' }, note: null, createdAt: clock('14:39'), resolvedAt: null }] : [] };
}
function safety(method, path, body) {
  const [, first, second, third, fourth, fifth] = path.split('/').map(decodeURIComponent);
  if (first === 'operator' && second === 'friend-leagues') return admin(fourth, fifth);
  if (first === 'blocks' && method === 'GET') return { blocks: state.blocks };
  if (first === 'blocks' && method === 'POST') return { block: hide(state.members.find((one) => one.memberId === body.memberId)) };
  if (first === 'blocks') {
    state.blocks = state.blocks.filter((one) => one.blockId !== second);
    for (const member of state.members) if (member.blockId === second) member.blockId = null;
    return { blockId: second };
  }
  if (first === 'friend-leagues' && third === 'reports') {
    const member = state.members.find((one) => one.memberId === (body.memberId ?? state.rooms[second].find((message) => message.messageId === body.messageId)?.sender.memberId));
    if (body.block && member) hide(member);
    return { replayed: false, blocked: !!body.block };
  }
  return undefined;
}

function answer(method, path, body, query) {
  const [, , leagueId, part, id, act] = path.split('/').map(decodeURIComponent);
  if (kind === 'failed') throw new Error('Network Error');
  if (path === '/friend-leagues' && method === 'GET') return list();
  if (path === '/friend-leagues' && method === 'POST') {
    state.byId['league-9'] = { ...LEAGUES.start, league: league({ leagueId: 'league-9', name: body.name, isOwner: true, memberCount: 1 }), standings: LEAGUES.start.standings.filter((row) => row.isMe) };
    state.order.unshift('league-9');
    return { leagueId: 'league-9', created: true };
  }
  if (leagueId === 'home') return home();
  if (leagueId === 'accounts') return accounts();
  if (leagueId === 'results') return { rounds: PAST };
  if (leagueId === 'join' && part === 'preview') return preview(body);
  if (leagueId === 'join') { state.byId['league-1'] = invited; state.order.unshift('league-1'); state.invites = state.invites.filter((one) => one.inviteId !== body.inviteId); return { leagueId: 'league-1', joined: true }; }
  if (leagueId === 'invites') { state.invites = state.invites.filter((one) => one.inviteId !== part); return { inviteId: part }; }
  const value = state.byId[leagueId];
  if (!value) throw refused(404, 'FRIEND_LEAGUE_NOT_FOUND');
  if (!part) return { ...value, league: { ...value.league, isOwner: value.league.isOwner || state.owner === 'me' }, chat: card(leagueId) };
  const answered = chat(method, leagueId, part, id, act, body, query ?? {});
  if (answered !== undefined) return answered;
  if (part === 'viewed') { state.order = [leagueId, ...state.order.filter((other) => other !== leagueId)]; return { viewed: true }; }
  if (part === 'restart') { state.byId[leagueId] = { ...LEAGUES.start, league: { ...value.league, status: 'active' } }; return { restarted: true }; }
  if (part === 'rounds' && !id) return { leagueName: value.league.name, rounds: PAST };
  if (part === 'rounds' && act === 'seen') { state.seen = true; state.result = false; return { seen: true }; }
  if (part === 'rounds') return result();
  if (part === 'invite-link') return { url: 'https://league.example.com/l/k7Vq2mZ9xL4sT0bN8cR5dW1eY6uI3oP_aGfHjKlQwXv', code: 'K7M2PQ', expiresInSeconds: Number(params.get('left') ?? 86_399) };
  if (part === 'friends') return { friends: state.friends };
  if (part === 'invites') { state.friends = state.friends.map((one) => (one.userId === body.userId ? { ...one, state: 'invited' } : one)); return { userId: body.userId, state: 'invited' }; }
  throw new Error(`Unexpected ${method} ${path} ${act ?? ''}`);
}
/** The community rules the chat shares (community contract §6): agreed to unless `?rules=0`; `?rules=restricted` only reads. */
const REASONS = [['AD_SPAM', '광고·리딩방', '리딩방 홍보, 외부 채팅방 유도'], ['ABUSE', '욕설·비방', '다른 회원을 공격하는 글'], ['FLOOD', '도배', '같은 글을 반복하는 글'], ['PERSONAL_INFO', '개인정보 노출', '연락처, 주소 같은 개인정보'],
  ['ILLEGAL_OR_SOLICITATION', '불법·종목 선동', '특정 종목 매수를 부추기는 글'], ['INAPPROPRIATE_MEDIA', '부적절한 사진', '불쾌감을 주는 사진'], ['OTHER', '기타', '그 밖의 이유']];
state.rules = params.get('rules') !== '0';
/** 거래 완료 and their results (14, 15, 17): the design's own trades. `?part=1`: only a part of the holding was sold. */
const TRADES = [
  { kind: 'spot', key: 'spot:asset-1', assetId: 'asset-1', symbol: long ? 'LONGX' : '005930', name: long ? 'Alphabet Inc. Class A Common Stock' : 'Samsung Electronics', market: long ? 'NAS' : 'KRX', assetType: long ? 'us_stock' : 'domestic_stock',
    currencyCode: long ? 'USD' : 'KRW', buyAmount: '840840.00000000', realizedPnl: long ? '-1234567.89000000' : '20180.00000000', returnRate: long ? '-12345.67000000' : '2.40000000', completedAt: clock('14:24'), lastSellOrderId: 'sell-1',
    averageBuyPrice: '84000.00000000', averageSellPrice: '86100.00000000', displayPriceDecimals: null, ...(params.get('part') === '1' ? { partial: { percent: '30.00000000' } } : {}) },
  { kind: 'futures', key: 'futures:position-1', assetId: 'asset-btc', symbol: 'BTCUSDT', name: 'Bitcoin', market: 'BINANCE', direction: 'long', currencyCode: 'USD', entryMargin: '92.00000000', realizedPnl: '17.47000000', returnRate: '18.98913043',
    positionId: 'position-1', leverage: 10, marginMode: 'isolated', closeKind: 'closed', completedAt: clock('21:10'), averageEntryPrice: '92000.00000000', averageExitPrice: '93840.00000000', displayPriceDecimals: 1,
    ...(params.get('part') === '1' ? { partial: { percent: '50.00000000' } } : {}) },
];
/** The server's own reading of a shared trade (backend chat-trade.ts). */
const shared = (key) => {
  const trade = TRADES.find((one) => one.key === key || (one.kind === 'spot' && `order:${one.lastSellOrderId}` === key));
  return { market: trade.kind, asset: { market: trade.market, symbol: trade.symbol, name: trade.name }, returnRate: Number(trade.returnRate).toFixed(2),
    action: trade.kind === 'spot' ? (trade.partial ? '일부 매도' : '매도') : (trade.partial ? '롱 일부 종료' : '롱 종료') };
};
/** The app's share layer: this page has no phone behind it. */
export const SHARE_CAPTURE_SUPPORTED = true;
export const captureShareCard = async () => ({ uri: 'file:///card.png' });
export const openShareSheet = async () => 'shared';
export const saveToPhotos = async () => 'saved';
const community = { 'GET /community/bootstrap': () => ({ rulesVersion: 'v1', rulesAccepted: state.rules, reasons: REASONS.map(([code, label, description]) => ({ code, label, description, noteRequired: code === 'OTHER' })), maxPhotos: 4,
  postBodyMaxLength: 500, commentBodyMaxLength: 300, me: { kind: 'public', userId: 'home-user', nickname: 'mic', profileImageUrl: null, tier: null }, activeSanction: params.get('rules') === 'restricted' ? { reason: 'ABUSE', until: '2027-01-12T00:00:00.000Z' } : null }),
'POST /community/rules/consent': () => { state.rules = true; return { rulesVersion: 'v1', acceptedAt: clock('14:31') }; } };
const call = (method, fallback) => async (path, body, config) => {
  const [clean] = path.split('?');
  if (community[`${method} ${clean}`]) return response(community[`${method} ${clean}`]());
  if (clean === '/me' && method === 'GET' && params.get('me') === 'admin') { const { data } = await fallback(path, body, config); return response({ ...data.data, role: 'admin' }); }
  if (method === 'GET' && /^\/trading-accounts\/[^/]+\/orders$/.test(clean)) return response({ tradingAccountId: clean.split('/')[2], orders: [], pagination: { limit: 30, offset: 0, total: 0, returned: 0, nextOffset: null } });
  if (method === 'GET' && clean.endsWith('/completed-trades')) return response({ tradingAccountId: clean.split('/')[2], items: TRADES, hasMore: false });
  const safe = safety(method, clean, body);
  if (safe !== undefined) { state.requests.push({ method, path: clean, body: method === 'GET' ? null : body }); return response(safe); }
  if (!clean.startsWith('/friend-leagues')) return fallback(path, body, config);
  state.requests.push({ method, path: clean, body: method === 'GET' ? null : body });
  await new Promise((resolve) => setTimeout(resolve, Number(params.get('delay') ?? 0)));
  return response(answer(method, clean, body, method === 'GET' ? body?.params : undefined));
};
export const apiClient = { ...existing, get: call('GET', (path, config) => existing.get(path, config)), post: call('POST', (...args) => existing.post(...args)),
  put: call('PUT', (...args) => existing.put(...args)), delete: call('DELETE', (...args) => existing.delete(...args)) };
