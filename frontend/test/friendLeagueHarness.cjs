// 친구 리그 screens over one fixture server. The real API module, readers,
// hooks, rules, query client and components run; only HTTP, native hosts, the
// account selection, the socket and navigation are replaced.
const { resolve } = require('node:path');
const { generalSeasonHarness, sheetMocks, coded, React, act, query } = require('./generalSeasonHarness.cjs');
const source = (path) => require(resolve(__dirname, '../src', path));

// React Native's frame clock (useFocusedInputScroll): nothing is measured here.
globalThis.requestAnimationFrame ??= (callback) => setTimeout(callback, 0);
globalThis.cancelAnimationFrame ??= clearTimeout;

const HOUR = 3_600_000;
const TAB_BAR = React.createContext(49);
const START = '2026-12-28T00:30:00.000Z';
const row = (id, rank, returnRate, patch = {}) => ({ entryId: id, rank, returnRate, nickname: id, profileImageUrl: null, previousRank: rank,
  isMe: false, left: false, accountMode: 'general', ...patch });
/** 01's five members: I am second, 1.3%p behind 민수. */
const FIVE = [
  row('minsu', 1, '5.60', { nickname: '민수', previousRank: 2 }),
  row('me', 2, '4.30', { nickname: 'mic', previousRank: 1, isMe: true }),
  row('jihoon', 3, '1.20', { nickname: '지훈', accountMode: 'beginner' }),
  row('king', 4, '-0.90', { nickname: 'chart_king' }),
  row('sua', null, null, { nickname: '수아' }),
];
const ROUND = { roundId: 'round-1', roundNo: 1, status: 'running', startDate: '2026-12-28', endDate: '2027-01-10', daysLeft: 5, rankedCount: 4,
  capturedAt: '2027-01-05T03:00:00.000Z', winnerText: null };
const LEAGUE = { leagueId: 'league-1', name: '주식 처음방', status: 'active', memberCount: 5, maxMembers: 50, isOwner: false };
const HEADLINE = { kind: 'chasing', target: 'leader', rank: 2, nickname: '민수', gap: '1.3' };
const points = (...values) => values.map((value, index) => ({ at: new Date(Date.parse(START) + index * 24 * HOUR).toISOString(), returnRate: value.toFixed(2) }));
const GRAPH = { startAt: START, endAt: '2027-01-10T15:00:00.000Z', untilAt: new Date(Date.parse(START) + 48 * HOUR).toISOString(),
  series: [{ entryId: 'minsu', points: points(0, 2, 5.6) }, { entryId: 'me', points: points(0, 3, 4.3) }] };
/** The chat card before anyone wrote. */
const CARD = { messages: [], unread: 0, lastSeq: 0, notifyMessages: true, notifyRank: true };
const ME = { memberId: 'member-me', tradingAccountId: 'general-account', canChangeAccount: false };
const overview = (patch = {}) => ({ league: LEAGUE, round: ROUND, large: false, headline: HEADLINE, standings: FIVE, graph: GRAPH, me: ME, hasPastRounds: false, chat: CARD, ...patch });
const item = (patch = {}) => ({ leagueId: 'league-1', tradingAccountId: 'general-account', name: '주식 처음방', status: 'active', isOwner: false, memberCount: 5, daysLeft: 5, rank: 2, returnRate: '3.10', ...patch });
const list = (leagues = [item()], patch = {}) => ({ leagues, maxLeagues: 3, maxMembers: 50, invites: [], unseenResults: [], hasFormerResults: false, ...patch });
/** My link and code (06), and an app friend who is not in the league. */
const TOKEN = 'k7Vq2mZ9xL4sT0bN8cR5dW1eY6uI3oP_aGfHjKlQwXv';
const INVITE_LINK = { url: `https://league.example.com/l/${TOKEN}`, code: 'K7M2PQ', expiresInSeconds: 86_399 };
const friend = (nickname, state = 'none') => ({ userId: `user-${nickname}`, nickname, profileImageUrl: null, state });
/** One finished round of 지난 리그 결과. */
const pastRound = (patch = {}) => ({ ...ROUND, roundId: 'round-0', status: 'finalized', startDate: '2026-12-14', endDate: '2026-12-27', daysLeft: 0,
  leagueId: 'league-1', leagueName: '주식 처음방', winners: ['민수'], myRank: 4, myReturnRate: '-1.20', ...patch });
/** 20's round as the server answers it: I ended second, 0.8%p behind 민수. */
const FINISHED = [
  row('minsu', 1, '5.60', { nickname: '민수', previousRank: 2 }),
  row('me', 2, '4.80', { nickname: 'mic', previousRank: 1, isMe: true }),
  row('jihoon', 3, '1.10', { nickname: '지훈' }),
  row('seoyeon', 4, '0.40', { nickname: '서연', accountMode: 'beginner' }),
  row('dohyeon', 5, '-0.90', { nickname: '도현' }),
];
const result = ({ league, round, ...patch } = {}) => ({
  league: { leagueId: 'league-1', name: '주식 처음방', status: 'active', isMember: true, isOwner: false, ...league },
  round: { ...ROUND, roundId: 'round-0', status: 'finalized', daysLeft: 0, rankedCount: 5, winnerText: '마지막 날 역전으로 1위에 올랐어요', ...round },
  headline: { kind: 'chasing', target: 'leader', rank: 2, nickname: '민수', gap: '0.8' }, standings: FINISHED, large: false, graph: GRAPH, resultSeen: false, ...patch,
});
const unseen = (patch = {}) => ({ leagueId: 'league-1', leagueName: '주식 처음방', roundId: 'round-0', rankedCount: 4, ...patch });
/** An account to compete with; `owned: false`: the member has not opened that mode. */
const account = (mode, { owned = true, ...patch } = {}) => ({ mode, tradingAccountId: owned ? `${mode}-account` : null, seasonEntryRequired: false, ...patch });
const accounts = (...options) => ({ accounts: options, seasonRunning: false });

const MINUTE = 60_000;
const CHAT_START = Date.parse('2027-01-05T03:00:00.000Z');
const sender = (nickname, patch = {}) => ({ memberId: `member-${nickname}`, nickname, profileImageUrl: null, isMe: false, ...patch });
const MINE = sender('mic', { memberId: 'member-me', isMe: true });
/** One message as the server sends it: number `seq`, one minute after the one before. */
const message = (seq, patch = {}) => ({ messageId: `m${seq}`, seq, kind: 'text', sentAt: new Date(CHAT_START + seq * MINUTE).toISOString(), state: 'shown',
  sender: sender('민수'), clientRequestId: null, body: `${seq}번 메시지`, photos: [], trade: null, system: null, ...patch });
const systemLine = (seq, event, patch = {}) => message(seq, { kind: 'system', sender: null, body: null, system: { event, subject: null, object: null, endDate: null, ...patch } });

/**
 * A room as the server keeps it (contract §8): numbered messages, pages before
 * and after a number, one message per clientRequestId. `room.answers(id)` are
 * the harness answers of its league.
 */
function chatRoom(messages = [], { lastReadSeq = 0 } = {}) {
  const room = { messages: [...messages], lastReadSeq };
  room.lastSeq = () => room.messages.at(-1)?.seq ?? 0;
  room.add = (patch = {}) => { const added = message(room.lastSeq() + 1, patch); room.messages.push(added); return added; };
  room.frame = (...added) => ({ type: 'friend_league_messages', after: added[0].seq - 1, upTo: added.at(-1).seq, messages: added });
  const page = ({ params }) => {
    const limit = Number(params.limit);
    if (params.after !== undefined) {
      const rest = room.messages.filter((one) => one.seq > Number(params.after));
      return { messages: rest.slice(0, limit), hasMore: rest.length > limit, lastSeq: room.lastSeq(), lastReadSeq: room.lastReadSeq };
    }
    const rest = room.messages.filter((one) => one.seq < Number(params.before ?? Infinity));
    return { messages: rest.slice(-limit), hasMore: rest.length > limit, lastSeq: room.lastSeq(), lastReadSeq: room.lastReadSeq };
  };
  const receive = (clientRequestId, patch) => {
    const known = room.messages.find((one) => one.clientRequestId === clientRequestId);
    return known ? { message: known, replayed: true } : { message: room.add({ sender: MINE, clientRequestId, ...patch }), replayed: false };
  };
  room.text = ({ body }) => receive(body.clientRequestId, { body: body.body });
  room.photos = ({ body }) => receive(JSON.parse(body.get('payload')).clientRequestId, { kind: 'photo', body: null,
    photos: body.getAll('photos').map((_, index) => ({ url: `https://cdn.example.com/league-images/${index}.jpg`, width: 1200, height: 900 })) });
  room.read = ({ body }) => { room.lastReadSeq = Math.max(room.lastReadSeq, body.seq); return { lastReadSeq: room.lastReadSeq }; };
  room.answers = (leagueId = 'league-1') => ({
    [`GET /friend-leagues/${leagueId}/messages`]: page, [`POST /friend-leagues/${leagueId}/messages`]: room.text,
    [`POST /friend-leagues/${leagueId}/messages/photos`]: room.photos, [`POST /friend-leagues/${leagueId}/read`]: room.read,
  });
  return room;
}
/** The community rules every writer agrees to first. */
const bootstrap = (patch = {}) => ({ rulesVersion: 'v1', rulesAccepted: true, reasons: ['AD_SPAM', 'ABUSE', 'FLOOD', 'PERSONAL_INFO', 'ILLEGAL_OR_SOLICITATION', 'INAPPROPRIATE_MEDIA', 'OTHER']
  .map((code) => ({ code, label: code, description: `${code} 설명`, noteRequired: code === 'OTHER' })), maxPhotos: 4, postBodyMaxLength: 500, commentBodyMaxLength: 300,
me: { kind: 'public', userId: 'user-1', nickname: 'mic', profileImageUrl: null, tier: null }, activeSanction: null, ...patch });
/** A photo as the picker prepares it. */
const picked = (index) => ({ uri: `file:///photo-${index}.jpg`, name: `photo-${index}.jpg`, type: 'image/jpeg', width: 1200, height: 900 });

/** `h.answers['GET /friend-leagues']` … as in generalSeasonHarness; the signed-in member is user-1. */
function friendLeagueHarness({ answers = {}, ...options } = {}) {
  const h = generalSeasonHarness(options);
  h.scrolls = [];
  function FlatList({ ref, data = [], renderItem, keyExtractor, ListHeaderComponent, ListEmptyComponent, ListFooterComponent, ...props }) {
    React.useImperativeHandle(ref, () => ({ scrollToOffset: (to) => h.scrolls.push(to) }), []);
    return React.createElement('FlatList', props, ListHeaderComponent,
      data.length ? data.map((one, index) => React.createElement(React.Fragment, { key: keyExtractor(one, index) }, renderItem({ item: one, index }))) : ListEmptyComponent, ListFooterComponent);
  }
  Object.assign(h.ui.native, { KeyboardAvoidingView: 'KeyboardAvoidingView', TextInput: 'TextInput', Switch: 'Switch', FlatList, PixelRatio: { get: () => 3 },
    Keyboard: { ...h.ui.native.Keyboard, isVisible: () => !!h.keyboard } });
  h.ui.native.Easing.ease = (n) => n;
  h.client.setQueryData(['me'], { id: 'user-1', nickname: 'mic' });
  const { get } = h.transport.apiClient;
  // Axios puts `params` in the address.
  h.transport.apiClient.get = (path, config) => get(config?.params ? `${path}?${new URLSearchParams(Object.entries(config.params).map(([key, value]) => [key, String(value)]))}` : path);
  const session = { getSessionGeneration: () => h.generation, isCurrentSession: (owner) => owner === h.generation,
    assertCurrentSession: (owner) => { if (owner !== h.generation) throw new Error('session changed'); } };
  const readers = source('services/api/responseReaders.ts');
  const api = h.ui.load('src/features/friendLeague/api.ts', { '../../services/api/client': h.transport, '../../services/api/sessionOwnership': session,
    './dto': source('features/friendLeague/dto.ts'), './chat': source('features/friendLeague/chat.ts'), '../../services/api/responseReaders': readers });
  const blocksApi = h.ui.load('src/features/blocks/api.ts', { '../../services/api/client': h.transport, '../../services/api/responseReaders': readers });
  const communityApi = h.ui.load('src/features/community/api.ts', { '../../services/api/client': h.transport, '../../services/api/sessionOwnership': session });
  h.answers = { 'GET /friend-leagues': list(), 'GET /friend-leagues/league-1': overview(), 'GET /community/bootstrap': bootstrap(), ...answers };

  // The shared socket: which rooms are listened to, and what the server sends.
  const listeners = new Map();
  h.rooms = () => [...listeners.values()].map(({ leagueId }) => leagueId);
  h.emit = async (leagueId, payload) => {
    await act(async () => { for (const [listener, spec] of [...listeners]) if (spec.leagueId === leagueId) listener({ kind: 'message', payload: { leagueId, ...payload } }); });
    await h.flush();
  };
  h.socketStatus = async (status) => { await act(async () => { for (const listener of [...listeners.keys()]) listener({ kind: 'status', status }); }); await h.flush(); };
  const socket = { subscribe: (spec, listener) => { listeners.set(listener, spec); return () => listeners.delete(listener); } };

  h.copied = [];
  /** What the phone's share sheet was opened with; `h.shareFails`: it does not open. */
  h.shared = [];
  /** The device side of a shared card: what was captured, handed to the share sheet (with its title) or saved; `h.card` answers by name. */
  h.cards = [];
  h.card = {};
  const onDevice = (name, fallback) => async (...args) => {
    h.cards.push([name, ...args.filter((value) => typeof value === 'string')]);
    const next = h.card[name];
    if (typeof next === 'function') return next();
    if (next instanceof Error) throw next;
    return next ?? fallback;
  };
  /** What the gallery answers next: photos, nothing (cancelled) or an error; `h.picks` how many could be chosen. */
  h.gallery = [];
  h.picks = [];
  h.stack = [];
  /** A screen's own `navigation` prop. */
  h.navigator = { navigate: (...args) => h.stack.push(args), replace: (...args) => h.stack.push(['replace', ...args]), popTo: (...args) => h.stack.push(['popTo', ...args]), goBack: () => h.stack.push(['back']), canGoBack: () => true,
    setParams: (params) => h.stack.push(['setParams', params]), getParent: () => ({ popTo: (...args) => h.stack.push(['popToRoot', ...args]) }) };
  const load = h.load;
  h.load = (file, extra = {}) => load(file, {
    'react-native-svg': { __esModule: true, default: 'Svg', ...Object.fromEntries(['Path', 'Circle', 'Line', 'G', 'Rect', 'Defs', 'LinearGradient', 'RadialGradient', 'Stop'].map((name) => [name, name])) },
    '@react-navigation/bottom-tabs': { BottomTabBarHeightContext: TAB_BAR },
    '../../features/friendLeague/api': api,
    '../../features/blocks/api': blocksApi,
    '../../features/community/api': communityApi,
    '../../features/community/photoPicker': { pickCommunityPhotos: async (remaining) => {
      h.picks.push(remaining);
      const next = h.gallery.shift() ?? [];
      if (next instanceof Error) throw next;
      return next;
    } },
    '../../constants/env': { buildWsUrl: (path) => `wss://fixture.invalid${path}` },
    '../../services/ws/sharedRealtimeSocket': { getRealtimeSocketManager: () => socket },
    '../../utils/clipboard': { copyText: (text) => { h.copied.push(text); return true; } },
    '../../utils/shareText': { shareText: async (text, title) => { if (h.shareFails) throw new Error('no share sheet'); h.shared.push([title, text]); } },
    '../../features/share/shareImage': { SHARE_CAPTURE_SUPPORTED: true, captureShareCard: onDevice('capture', { uri: 'file:///card.png' }),
      openShareSheet: onDevice('share', 'shared'), saveToPhotos: onDevice('save', 'saved') },
    '../../features/me/api': { getMe: async () => { h.meReads = (h.meReads ?? 0) + 1; if (h.meError) throw h.meError; return { id: 'user-1', nickname: 'mic' }; } },
    '@react-navigation/native': { useIsFocused: () => h.focused, useNavigation: () => ({ canGoBack: () => true, goBack: () => h.navigation.push(['back']) }),
      usePreventRemove: (prevent, callback) => { h.guard = prevent ? callback : null; } },
    '../../components/common/InlineBottomSheet': sheetMocks['../../components/common/InlineBottomSheet'],
    '../../components/common/ScreenSheetHost': sheetMocks['../../components/common/ScreenSheetHost'],
    ...extra,
  });
  /** Every host with a testID, in drawing order. */
  h.ids = (pattern) => h.renderer.root.findAll((node) => typeof node.type === 'string' && pattern.test(node.props.testID ?? '')).map((node) => node.props.testID);
  h.type = async (id, text) => { const node = h.node(id); await act(async () => { node.props.onChangeText(text); }); await h.flush(1); };
  h.disabled = (id) => { const node = h.node(id); return node.props.disabled === true || node.props.state === 'disabled'; };
  return h;
}

module.exports = { friendLeagueHarness, chatRoom, message, systemLine, sender, MINE, CARD, CHAT_START, bootstrap, picked, row, FIVE, ROUND, LEAGUE, HEADLINE, GRAPH, START, ME, points, overview, item, list, pastRound, FINISHED, result, unseen, account, accounts, TOKEN, INVITE_LINK, friend, coded, sheetMocks, React, act, query };
