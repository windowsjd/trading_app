import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it, type TestContext } from 'node:test';

const require = createRequire(import.meta.url);
const { friendLeagueHarness, result, row, unseen, list, item, pastRound, overview, coded, FINISHED, React, act } = require('../../../test/friendLeagueHarness.cjs');

const RESULT = 'GET /friend-leagues/league-1/rounds/round-0';
const SEEN = '/friend-leagues/league-1/rounds/round-0/seen';
const PARAMS = { leagueId: 'league-1', roundId: 'round-0' };

async function screen(t: TestContext, name: 'LeagueWinner' | 'LeagueResult', answer: any, options: Record<string, any> = {}) {
  const h = friendLeagueHarness({ ...options, answers: { [RESULT]: answer, [`POST ${SEEN}`]: { seen: true }, ...options.answers } });
  t.after(h.close);
  h.ui.reduced = !!options.reduced;
  const Screen = h.load(`src/screens/friendLeague/${name}Screen.tsx`).default;
  await h.start(() => React.createElement(Screen, { route: { params: PARAMS }, navigation: h.navigator }));
  await h.flush();
  /** The phone lays the page out: each part 60 high, 100 below its own parent's top. */
  h.layout = async () => {
    await act(async () => { for (const node of h.renderer.root.findAll((one: any) => typeof one.type === 'string' && typeof one.props.onLayout === 'function')) node.props.onLayout({ nativeEvent: { layout: { x: 0, y: 100, width: 390, height: 60 } } }); });
  };
  h.wait = async (ms: number) => { await act(async () => { await new Promise((done) => setTimeout(done, ms)); }); };
  h.seen = () => h.sent('POST', SEEN).length;
  return h;
}
const winner = (patch = {}) => result(patch);
const me = (rank: number, returnRate: string) => row('me', rank, returnRate, { nickname: 'mic', isMe: true });

describe('19 우승자 화면', () => {
  it('names the winner, the return and the server’s sentence, and counts as seen once', async (t) => {
    const h = await screen(t, 'LeagueWinner', winner());
    assert.equal(h.text('winner-title'), '주식 처음방 우승');
    assert.equal(h.text('winner-names'), '민수');
    assert.equal(h.text('winner-rate'), '+5.6%');
    assert.equal(h.text('winner-sentence'), '마지막 날 역전으로 1위에 올랐어요');
    assert.deepEqual(h.stack, [], 'nothing leaves by itself');
    await h.update(); await h.flush();
    assert.equal(h.seen(), 1);
    // The list and the home card stop announcing it.
    assert.equal(h.invalidations.includes('friendLeague/user-1/list') && h.invalidations.includes('friendLeague/user-1/home'), true);
    assert.equal(h.client.getQueryData(['friendLeague', 'user-1', 'league', 'league-1', 'rounds', 'round-0']).resultSeen, true);
    assert.equal(h.has('league-winner'), true, 'being seen now does not close it');
  });

  it('its buttons work at once: my result, the chat with words that are only written', async (t) => {
    const h = await screen(t, 'LeagueWinner', winner());
    assert.deepEqual([h.text('winner-result'), h.text('winner-chat')], ['내 결과와 전체 순위 보기', '채팅방에서 축하하기']);
    await h.press('winner-chat');
    await h.press('winner-result');
    await h.press('league-winner-close');
    assert.deepEqual(h.stack, [['popTo', 'LeagueChat', { leagueId: 'league-1', draft: '민수 우승 축하해!' }], ['popTo', 'LeagueResult', PARAMS], ['back']]);
    assert.equal(h.requests.some((request: any) => /messages/u.test(request.path)), false, 'nothing is sent');
  });

  it('a win of my own leads to the chat without words, and a league I left has no chat', async (t) => {
    const mine = await screen(t, 'LeagueWinner', winner({ headline: { kind: 'leading', tied: false, next: null }, standings: [me(1, '5.60'), row('minsu', 2, '4.80', { nickname: '민수' })] }));
    assert.deepEqual([mine.text('winner-names'), mine.text('winner-chat')], ['mic', '채팅방 가기']);
    await mine.press('winner-chat');
    assert.deepEqual(mine.stack, [['popTo', 'LeagueChat', { leagueId: 'league-1', draft: undefined }]]);
    const left = await screen(t, 'LeagueWinner', winner({ league: { isMember: false } }));
    assert.deepEqual([left.has('winner-result'), left.has('winner-chat')], [true, false]);
  });

  it('two winners stand one under the other; three or more as the first and how many', async (t) => {
    const tied = (count: number) => winner({ standings: ['민수', '지훈', '서연', '도현'].slice(0, count).map((nickname) => row(nickname, 1, '5.60', { nickname })).concat(me(count + 1, '1.00')) });
    const two = await screen(t, 'LeagueWinner', tied(2));
    assert.equal(two.node('winner-names').children.length, 2);
    assert.equal(two.text('winner-names'), '민수지훈');
    const three = await screen(t, 'LeagueWinner', tied(3));
    assert.equal(three.text('winner-names').replace(/\s/gu, ' '), '민수 외 2명');
    await three.press('winner-chat');
    assert.equal(three.stack[0][2].draft, '민수 외 2명 우승 축하해!');
  });

  it('a long name shrinks to its line and is cut only at the smallest size', async (t) => {
    const size = async (nickname: string) => {
      const h = await screen(t, 'LeagueWinner', winner({ standings: [row('a', 1, '5.60', { nickname }), me(2, '1.00')] }));
      const [name] = h.node('winner-names').findAll((node: any) => node.type === 'Text');
      return [Object.assign({}, ...name.props.style).fontSize, name.props.numberOfLines, name.props.allowFontScaling];
    };
    assert.deepEqual(await size('민수'), [84, 1, false]);
    const [six] = await size('여섯글자이름'), [twenty] = await size('스무글자까지쓸수있는아주긴닉네임을가진사람');
    assert.equal(six < 84 && six > 34, true);
    assert.equal(twenty, 34);
  });

  it('seen before, or with nobody to beat, it is my result instead', async (t) => {
    const again = await screen(t, 'LeagueWinner', winner({ resultSeen: true }));
    assert.deepEqual([again.stack, again.seen(), again.has('winner-names')], [[['popTo', 'LeagueResult', PARAMS]], 0, false]);
    const alone = await screen(t, 'LeagueWinner', winner({ round: { rankedCount: 1 } }));
    assert.deepEqual([alone.stack, alone.seen()], [[['popTo', 'LeagueResult', PARAMS]], 0]);
  });

  it('a result that cannot be read says so and is read again', async (t) => {
    let fail = true;
    const h = await screen(t, 'LeagueWinner', () => (fail ? new Error('Network Error') : winner()));
    assert.match(h.text(), /리그 결과를 불러오지 못했어요/u);
    assert.equal(h.seen(), 0);
    fail = false;
    const [retry] = h.renderer.root.findAll((node: any) => typeof node.type === 'string' && typeof node.props.onPress === 'function' && node.props.testID !== 'league-winner-close');
    await act(async () => retry.props.onPress()); await h.flush();
    assert.equal(h.text('winner-names'), '민수');
  });

  it('the fireworks rise behind the words, on native clocks, and stop with the screen', async (t) => {
    const h = await screen(t, 'LeagueWinner', winner());
    const shots = () => h.ids(/^winner-firework-\d+$/u);
    assert.equal(h.has('winner-fireworks'), false, 'they wait for the places of the words');
    await h.layout();
    const drawn = h.renderer.root.findAll((node: any) => typeof node.type === 'string' && ['winner-fireworks', 'winner-crown', 'winner-names', 'winner-result'].includes(node.props.testID)).map((node: any) => node.props.testID);
    assert.deepEqual(drawn, ['winner-fireworks', 'winner-crown', 'winner-names', 'winner-result'], 'the first drawn lies behind the others');
    assert.equal(h.node('winner-fireworks').props.pointerEvents, 'none');
    await h.wait(700);
    assert.deepEqual(shots(), ['winner-firework-0', 'winner-firework-1']);
    assert.equal(h.ui.animations.length > 0 && h.ui.animations.every((run: any) => run.options.useNativeDriver === true), true);
    // Another screen, or the app behind another one: nothing goes on. Back again, the next one rises.
    await h.app('background');
    assert.deepEqual(shots(), []);
    await h.wait(700);
    assert.deepEqual(shots(), []);
    await h.app('active');
    await h.wait(700);
    assert.deepEqual(shots(), ['winner-firework-2']);
    h.focused = false; await h.update();
    assert.deepEqual(shots(), []);
  });

  it('with Reduced Motion two open bursts stand still, and nothing else moves', async (t) => {
    const h = await screen(t, 'LeagueWinner', winner(), { reduced: true });
    await h.layout();
    await h.wait(300);
    assert.deepEqual(h.ids(/^winner-firework-\d+$/u), ['winner-firework-0', 'winner-firework-1']);
    assert.deepEqual([h.ui.animations.length, h.ui.loops.length], [0, 0]);
  });
});

describe('20 내 결과와 전체 순위', () => {
  it('my place, everyone’s returns, and the league that runs now', async (t) => {
    const h = await screen(t, 'LeagueResult', winner({ resultSeen: true }));
    assert.equal(h.label('league-result-title'), '나는 2위 민수와 0.8%p 차이였어요');
    assert.deepEqual(h.ids(/^league-standing-/u).map((id: string) => h.label(id)), [
      '1위, 민수, +5.6%', '2위, 나, mic, +4.8%', '3위, 지훈, +1.1%', '4위, 서연, 초보모드, +0.4%', '5위, 도현, -0.9%'], 'no 한 계단 상승 in a round that is over');
    assert.match(h.label('league-graph'), /^수익률 그래프\. 1위 민수 \+5\.6%, 나 2위 \+4\.8%/u);
    assert.deepEqual([h.text('league-result-share-button'), h.text('league-result-league')], ['결과 공유하기', '새로 시작한 리그 보기']);
    assert.equal(h.seen(), 0);
    await h.press('league-result-league');
    const [to, root, params] = h.stack[0];
    assert.deepEqual([to, root, params.screen, params.params.params.section, params.params.params.leagueId], ['popToRoot', 'MainTabs', 'CommunityTab', 'friendLeague', 'league-1']);
    await h.press('league-result-close');
    assert.deepEqual(h.navigation, [['back']]);
  });

  it('opened first by itself (one ranked member, or none) it is what makes the round seen', async (t) => {
    const h = await screen(t, 'LeagueResult', winner({ round: { rankedCount: 1 }, headline: { kind: 'leading', tied: false, next: null }, standings: [me(1, '5.60')] }));
    await h.update();
    assert.deepEqual([h.label('league-result-title'), h.seen()], ['이번 리그 우승했어요', 1]);
  });

  it('nobody traded: no graph and nothing to share, only the dates and who took part', async (t) => {
    const h = await screen(t, 'LeagueResult', winner({ round: { rankedCount: 0, winnerText: null }, headline: { kind: 'not_traded' }, graph: null, standings: [row('me', null, null, { nickname: 'mic', isMe: true })] }));
    assert.equal(h.label('league-result-title'), '이번 리그에는 거래한 사람이 없어요');
    assert.equal(h.text('league-result-period'), '2026년 12월 28일 ~ 2027년 1월 10일');
    assert.deepEqual([h.has('league-graph'), h.has('league-result-share-button'), h.label('league-standing-me')], [false, false, '나, mic, 거래 없음']);
  });

  it('a resting league: its owner starts it again, the others close', async (t) => {
    const paused = (isOwner: boolean) => winner({ resultSeen: true, league: { status: 'paused', isOwner } });
    const member = await screen(t, 'LeagueResult', paused(false));
    assert.deepEqual([member.text('league-result-done'), member.has('league-result-restart'), member.has('league-result-league')], ['닫기', false, false]);
    await member.press('league-result-done');
    assert.deepEqual(member.stack, [['back']]);
    let refuse = true;
    const owner = await screen(t, 'LeagueResult', paused(true), { answers: { 'POST /friend-leagues/league-1/restart': () => (refuse ? coded(409, 'FRIEND_LEAGUE_NOT_PAUSED') : { restarted: true }) } });
    await owner.press('league-result-restart'); await owner.flush();
    assert.equal(owner.has('league-result-restart-error'), true);
    assert.deepEqual([owner.stack, owner.sent('GET', '/friend-leagues/league-1/rounds/round-0').length], [[], 2], 'refused: what this screen knew is read again');
    refuse = false;
    await owner.press('league-result-restart'); await owner.flush();
    assert.equal(owner.stack[0][0], 'popToRoot');
  });

  it('a league I left, or one that closed, only closes', async (t) => {
    for (const league of [{ isMember: false }, { status: 'closed', isMember: false }]) {
      const h = await screen(t, 'LeagueResult', winner({ resultSeen: true, league }));
      assert.deepEqual([h.has('league-result-done'), h.has('league-result-league')], [true, false]);
    }
  });

  it('eleven members or more keep the box with its two jump buttons', async (t) => {
    const standings = Array.from({ length: 11 }, (_, index) => (index === 6 ? me(7, '3.00') : row(`n${index}`, index + 1, `${10 - index}.00`)));
    const h = await screen(t, 'LeagueResult', winner({ resultSeen: true, large: true, standings }));
    assert.deepEqual([h.has('league-standings-list'), h.has('league-jump-top'), h.has('league-jump-bottom')], [true, true, true]);
  });
});

describe('21 결과 공유', () => {
  const open = async (t: TestContext, answer = winner({ resultSeen: true })) => {
    const h = await screen(t, 'LeagueResult', answer);
    await h.press('league-result-share-button');
    /** The card's two pictures are drawn. */
    h.drawn = async () => { await act(async () => { for (const image of h.renderer.root.findAll((node: any) => node.type === 'Image' && typeof node.props.onLoad === 'function')) image.props.onLoad(); }); await h.flush(1); };
    return h;
  };
  const names = /민수|지훈|서연|도현/u;

  it('everyone’s places at first; both ways out wait until the picture is complete', async (t) => {
    const h = await open(t);
    assert.equal(h.label('league-result-share-preview'), '주식 처음방 최종 순위 공유 카드. 1위 민수 +5.6%, 2위 mic +4.8%, 3위 지훈 +1.1%, 4위 서연 +0.4%, 5위 도현 -0.9%');
    assert.deepEqual([h.disabled('league-result-share-open'), h.disabled('league-result-share-save'), h.has('league-result-share-preparing')], [true, true, true]);
    await h.drawn();
    assert.deepEqual([h.disabled('league-result-share-open'), h.disabled('league-result-share-save'), h.has('league-result-share-preparing')], [false, false, false]);
    assert.equal(h.text('league-card-invite'), '친구랑 가상트레이딩 리그 해보세요!');
    await h.press('league-result-share-open');
    assert.deepEqual(h.cards, [['capture'], ['share', '결과 공유']]);
    await h.press('league-result-share-save');
    assert.deepEqual(h.cards.slice(2), [['save']], 'the same picture is not made twice');
    assert.equal(h.text('league-result-share-status'), '사진 앱에 저장했어요.');
  });

  it('내 순위만: a new picture without anybody else’s name', async (t) => {
    const h = await open(t);
    await h.drawn();
    await h.press('league-result-share-save');
    await h.press('league-result-share-mine');
    assert.equal(h.has('league-result-share-status'), false);
    assert.equal(h.label('league-result-share-preview'), '주식 처음방 내 순위 공유 카드. mic, 5명 중 2위, +4.8%');
    assert.deepEqual([h.text('league-card-nickname'), h.text('league-card-place'), h.text('league-card-rate')], ['mic', '5명 중 2위', '+4.8%']);
    assert.equal(names.test(h.text('league-result-share-body')), false);
    await h.press('league-result-share-save');
    assert.deepEqual(h.cards.map(([name]: string[]) => name), ['capture', 'save', 'capture', 'save']);
  });

  it('without a place of my own only everyone’s card can be shared, and it says why', async (t) => {
    const standings = [...FINISHED.filter((one: any) => !one.isMe), row('me', null, null, { nickname: 'mic', isMe: true })];
    const h = await open(t, winner({ resultSeen: true, headline: { kind: 'not_traded' }, standings }));
    assert.equal(h.disabled('league-result-share-mine'), true);
    assert.match(h.text('league-result-share-note'), /전체 순위만/u);
  });

  it('a failed action says so and can be tried again; the sheet stays open while one runs', async (t) => {
    const h = await open(t);
    await h.drawn();
    h.card.capture = new Error('no snapshot');
    await h.press('league-result-share-open');
    assert.match(h.text('league-result-share-status'), /공유 이미지를 만들지 못했어요/u);
    let settle = (_outcome: string) => {};
    h.card = Object.assign(h.card, { capture: undefined, share: () => new Promise((done) => { settle = done as typeof settle; }) });
    await h.press('league-result-share-open');
    assert.deepEqual([h.node('league-result-share').props.dismissible, h.disabled('league-result-share-save')], [false, true]);
    await act(async () => settle('cancelled')); await h.flush(1);
    assert.deepEqual([h.node('league-result-share').props.dismissible, h.has('league-result-share-status')], [true, false], 'closing the phone’s own sheet is no failure');
  });
});

describe('a result that waits to be seen', () => {
  async function view(t: TestContext, results: any[], options: Record<string, any> = {}) {
    const h = friendLeagueHarness({ answers: { 'GET /friend-leagues': list([item()], { unseenResults: results }),
      [RESULT]: winner(), 'GET /friend-leagues/league-2': overview(), 'GET /friend-leagues/league-2/rounds/round-9': winner({ league: { leagueId: 'league-2' }, round: { roundId: 'round-9' } }), ...options.answers } });
    t.after(h.close);
    Object.assign(h, options.before);
    const View = h.load('src/screens/friendLeague/FriendLeagueView.tsx').default;
    await h.start(() => React.createElement(View, { onSelect: () => {}, ...options.props }));
    await h.flush();
    h.opened = () => h.navigation.map(([, { screen: name, params }]: any) => `${name} ${params.leagueId} ${params.roundId}`);
    return h;
  }

  it('opens when 친구 리그 is opened, once, league after league', async (t) => {
    const h = await view(t, [unseen(), unseen({ leagueId: 'league-2', roundId: 'round-9' })]);
    assert.deepEqual(h.opened(), ['LeagueWinner league-1 round-0']);
    // The winner screen lies over this one; back from it, the next league's result opens.
    h.focused = false; await h.update();
    assert.equal(h.opened().length, 1);
    h.focused = true; await h.update(); await h.flush();
    assert.deepEqual(h.opened(), ['LeagueWinner league-1 round-0', 'LeagueWinner league-2 round-9']);
    h.focused = false; await h.update(); h.focused = true; await h.update(); await h.flush();
    assert.equal(h.opened().length, 2, 'never again, even when the server was not told');
  });

  it('nobody to beat: my result opens without a winner screen', async (t) => {
    assert.deepEqual((await view(t, [unseen({ rankedCount: 1 })])).opened(), ['LeagueResult league-1 round-0']);
    assert.deepEqual((await view(t, [unseen({ rankedCount: 0 })])).opened(), ['LeagueResult league-1 round-0']);
  });

  it('waits while a message is written, an invitation is open, or the result cannot be read', async (t) => {
    const writing = await view(t, [unseen()], { before: { keyboard: true } });
    assert.deepEqual(writing.opened(), []);
    writing.focused = false; await writing.update();
    writing.keyboard = false; writing.focused = true; await writing.update(); await writing.flush();
    assert.deepEqual(writing.opened(), ['LeagueWinner league-1 round-0'], 'at the next visit');
    const inviting = await view(t, [unseen()], { props: { leagueId: 'league-1', invite: true },
      answers: { 'POST /friend-leagues/league-1/invite-link': new Error('offline'), 'GET /friend-leagues/league-1/friends': { friends: [] } } });
    assert.deepEqual(inviting.opened(), []);
    assert.deepEqual((await view(t, [unseen()], { answers: { [RESULT]: new Error('Network Error') } })).opened(), []);
  });

  it('지난 리그 결과 opens the round that is pressed', async (t) => {
    const h = friendLeagueHarness({ answers: { 'GET /friend-leagues/league-1/rounds': { leagueName: '주식 처음방', rounds: [pastRound(), pastRound({ roundId: 'round-7', winners: [], myRank: null, myReturnRate: null })] } } });
    t.after(h.close);
    const Rounds = h.load('src/screens/friendLeague/LeagueRoundsScreen.tsx').default;
    await h.start(() => React.createElement(Rounds, { route: { params: { leagueId: 'league-1' } }, navigation: h.navigator }));
    assert.equal(h.label('league-round-round-0'), '2026년 12월 14일 ~ 12월 27일, 민수 우승, 내 순위 4위, -1.2%');
    await h.press('league-round-round-0');
    await h.press('league-round-round-7');
    assert.deepEqual(h.stack, [['LeagueResult', { leagueId: 'league-1', roundId: 'round-0' }], ['LeagueResult', { leagueId: 'league-1', roundId: 'round-7' }]]);
  });
});
