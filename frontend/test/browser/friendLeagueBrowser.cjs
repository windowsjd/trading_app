// 친구 리그 in the full app fixture (RN Web): 리그 탭, 01–05 and the home card (22)
// at 320/390px × 1x/1.3x/2x fonts × light/dark with the design's own figures. Text never
// leaves the screen or its clip box, nothing scrolls sideways, controls are whole and
// at least 44 high. Same external esbuild/Playwright runtime as the other scripts (README).
// FRIEND_LEAGUE_ONLY=<name,name> runs only the views whose name starts so; FRIEND_LEAGUE_WIDTHS=390.
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const assert = require('node:assert/strict');
const esbuild = require('esbuild'), { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..');
const out = process.env.FRIEND_LEAGUE_OUTPUT ?? '/tmp/trading-friend-league';

/** In page: every visible text outside the screen or its clipping ancestor, and sideways scrolling. */
function inspect({ scope = null, ellipsis = false }) {
  const problems = [];
  // A stretched name may end in …, a return or a sentence never.
  // The chat card's last messages are one line each by design.
  const oneLine = (el) => getComputedStyle(el).textOverflow === 'ellipsis' || (!!el.parentElement?.closest('[data-testid^="league-chat-last-"]') && getComputedStyle(el.parentElement).textOverflow === 'ellipsis');
  const shortened = (el) => (ellipsis || el.closest('[data-testid^="league-chat-last-"]')) && oneLine(el) && !/^[+-]?[\d,.]+%$/.test(el.textContent.trim());
  const host = scope ? [...document.querySelectorAll(`[data-testid="${scope}"]`)].find((el) => el.checkVisibility()) : document.body;
  if (!host) return [`missing ${scope}`];
  const drawn = (el) => { for (let node = el; node; node = node.parentElement) { const s = getComputedStyle(node); if (Number(s.opacity) < 0.05 || s.visibility === 'hidden' || s.display === 'none' || node.getAttribute('aria-hidden') === 'true') return false; } return true; };
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode, el = node.parentElement;
    if (!node.textContent.trim() || el.closest('script,style') || !drawn(el)) continue;
    if (shortened(el)) {
      const r = el.getBoundingClientRect();
      if ((el.scrollWidth > el.clientWidth && r.width < 24) || r.left < -0.5 || r.right > innerWidth + 0.5) problems.push(`off screen: ${node.textContent}`);
      continue;
    }
    // Word by word: the space a line ends with may hang past its box.
    const words = [...node.textContent.matchAll(/\S+/gu)].flatMap((word) => {
      const range = document.createRange(); range.setStart(node, word.index); range.setEnd(node, word.index + word[0].length);
      return [...range.getClientRects()].map((r) => [r, word[0]]);
    });
    for (const [r, text] of words) {
      if (r.width === 0 || r.bottom < 0 || r.top > innerHeight) continue;
      if (r.left < -0.5 || r.right > innerWidth + 0.5) { problems.push(`off screen: ${text}`); break; }
      let cut = false;
      for (let box = el; box && box !== document.body; box = box.parentElement) {
        const s = getComputedStyle(box), b = box.getBoundingClientRect();
        if (/hidden|clip/.test(s.overflowX) && (r.left < b.left - 1 || r.right > b.right + 1)) { cut = true; break; }
      }
      if (cut) { problems.push(`clipped: ${text} (${el.closest('[data-testid]')?.dataset.testid})`); break; }
    }
  }
  if (document.scrollingElement.scrollWidth > innerWidth + 1) problems.push('page scrolls sideways');
  return problems;
}

async function run() {
  fs.mkdirSync(out, { recursive: true });
  const bundle = path.join(out, `app-${process.pid}.js`);
  await esbuild.build({
    entryPoints: [path.join(__dirname, 'mainTabHeadersFixture.jsx')], outfile: bundle,
    bundle: true, minify: true, platform: 'browser', format: 'iife', nodePaths: [path.join(root, 'node_modules')],
    resolveExtensions: ['.web.tsx', '.tsx', '.web.ts', '.ts', '.web.js', '.js', '.jsx', '.json'],
    mainFields: ['browser', 'module', 'main'], loader: { '.png': 'dataurl' },
    define: { global: 'globalThis', 'process.env.NODE_ENV': '"production"', __DEV__: 'false' },
    plugins: [{ name: 'friend-league-fixtures', setup(b) {
      b.onResolve({ filter: /^react-native$/ }, () => ({ path: path.join(__dirname, 'generalSeasonNativeWeb.jsx') }));
      b.onResolve({ filter: /(services\/ws\/sharedRealtimeSocket|community\/photoPicker|share\/shareImage)$/ }, () => ({ path: path.join(__dirname, 'friendLeagueMocks.js') }));
      b.onResolve({ filter: /(services\/api\/client|useMarketTickers|useAssetTicker|useAssetCandle|useAssetOrderBook|useFuturesOrderBook)$/ }, () => ({ path: path.join(__dirname, 'friendLeagueMocks.js') }));
      b.onResolve({ filter: /screens\/auth\/SplashScreen$/ }, () => ({ path: path.join(__dirname, 'navigationBootstrap.jsx') }));
    } }], logLevel: 'warning',
  });
  const script = fs.readFileSync(bundle);
  const server = http.createServer((req, res) => {
    const js = req.url.startsWith('/app.js');
    res.setHeader('Content-Type', js ? 'text/javascript' : 'text/html');
    res.end(js ? script : '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body,#root{height:100%;margin:0}#root{display:flex;flex-direction:column}*{word-break:keep-all}</style><div id="root"></div><script src="/app.js"></script>');
  }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.BROWSER_EXECUTABLE_PATH ? { executablePath: process.env.BROWSER_EXECUTABLE_PATH } : {}) });
  const base = `http://127.0.0.1:${server.address().port}`;
  const failures = [], errors = [];
  let checked = 0;

  const open = async ({ width, height = 844, fontScale = 1, theme = 'light', query, account = 'general', moving = false }) => {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2, reducedMotion: moving ? 'no-preference' : 'reduce' });
    if (moving) await page.clock.install();
    page.on('pageerror', (error) => errors.push(error.message));
    page.setDefaultTimeout(12_000);
    await page.route('**/*', (route) => (route.request().url().startsWith(base) ? route.continue() : route.abort()));
    await page.addInitScript(({ theme: mode, account: selected }) => {
      localStorage.setItem('selectedTradingAccountId:home-user', `${selected}-account`);
      localStorage.setItem('trading-app:appearance', mode);
    }, { theme, account });
    await page.goto(`${base}/?account=${account}&holdings=1&fxState=available&fontScale=${fontScale}&theme=${theme}&topInset=24&bottomInset=20&${query}`);
    const id = (value) => page.getByTestId(value).filter({ visible: true }).first();
    const go = (screen, target) => page.evaluate(([name, to]) => window.fixture.navigationRef.navigate(name, to), [screen, target]);
    await id('home-account-context').waitFor();
    return { page, id, go, league: () => go('MainTabs', { screen: account === 'season' ? 'RankingTab' : 'CommunityTab',
      params: { screen: account === 'season' ? 'Ranking' : 'Community', params: { section: 'friendLeague' }, pop: true } }) };
  };
  const settle = (page) => page.evaluate(async () => { for (let i = 0; i < 12; i += 1) await new Promise((resolve) => requestAnimationFrame(resolve)); });
  /** Text fit of what is on screen, plus the named controls being whole, on screen and on top. */
  const check = async (page, tag, scope, controls = []) => {
    await settle(page);
    const problems = await page.evaluate(inspect, { scope, ellipsis: tag.includes('-long') });
    for (const control of controls) {
      const box = await page.getByTestId(control).filter({ visible: true }).first().evaluate((el) => {
        el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { fits: r.left >= -0.5 && r.right <= innerWidth + 0.5 && r.top >= -0.5 && r.bottom <= innerHeight + 0.5, hit: !!at && el.contains(at), height: r.height };
      });
      if (!box.fits || !box.hit || box.height < 43.5) problems.push(`${control} ${JSON.stringify(box)}`);
    }
    checked += 1;
    if (process.env.FRIEND_LEAGUE_SHOTS !== '0') await page.screenshot({ path: path.join(out, `${tag}.png`) });
    if (problems.length) failures.push(`${tag}: ${[...new Set(problems)].join(' | ')}`);
  };
  /** The rest of a scrolling screen, a view at a time. */
  const sweep = async (page, tag, testId) => {
    const views = await page.getByTestId(testId).filter({ visible: true }).first().evaluate((el) => Math.ceil(el.scrollHeight / (el.clientHeight - 60)));
    for (let view = 1; view < views; view += 1) {
      await page.getByTestId(testId).filter({ visible: true }).first().evaluate((el, n) => { el.scrollTop = n * (el.clientHeight - 60); }, view);
      await check(page, `${tag}-scroll${view}`, testId);
    }
  };

  /** 거래 내역 › 거래 완료 › 공유 of one trade; `tag`: checked and captured here. */
  const share = async (options, tag, key, query, leagues = 'five') => {
    const { page, id, go } = await open({ ...options, query: `league=${leagues}${query}${options.long ? '&long=1' : ''}` });
    await go('TradeHistory', { accountId: 'general-account' }); await id('trade-history-completed').click(); await id(`completed-trade-${key}-share`).click();
    await id('trade-share-chat').waitFor(); await page.waitForTimeout(400);
    if (!tag) return page;
    await check(page, tag, 'trade-share-sheet', ['trade-share-sheet-close', 'trade-share-metric-rate', 'trade-share-chat', 'trade-share-open', 'trade-share-save']);
    await id('trade-share-metric-rate').click(); await id('trade-share-scroll').evaluate((el) => { el.scrollTop = 0; });
    await check(page, `${tag}-rate`, 'trade-share-sheet');
    return page;
  };
  const VIEWS = {
    '01': async (options, tag) => {
      const { page, id, league } = await open({ ...options, query: `league=five&gs=active${options.long ? '&long=1' : ''}` });
      await league(); await id('league-standings').waitFor();
      await check(page, tag, null, ['league-section-ranking', 'league-section-friendLeague', 'league-section-community', 'league-name', 'league-invite']);
      await sweep(page, tag, 'league-main');
      return page;
    },
    '01-invited': async (options, tag) => {
      const { page, id, league } = await open({ ...options, query: `league=five&invites=2${options.long ? '&long=1' : ''}` });
      await league(); await id('league-invite-invite-2').waitFor(); await check(page, tag, null, ['league-invite-invite-1', 'league-invite-invite-2', 'league-name']);
      return page;
    },
    '01-first': async (options, tag) => { const { page, id, league } = await open({ ...options, query: 'league=first' }); await league(); await id('league-standings').waitFor(); await check(page, tag, null); return page; },
    '01-start': async (options, tag) => { const { page, id, league } = await open({ ...options, query: 'league=start' }); await league(); await id('league-standings').waitFor(); await check(page, tag, null); return page; },
    '01-paused': async (options, tag) => { const { page, id, league } = await open({ ...options, query: 'league=owner' }); await league(); await id('league-paused').waitFor(); await check(page, tag, null, ['league-restart', 'league-past-rounds']); return page; },
    '01-switcher': async (options, tag) => {
      const { page, id, league } = await open({ ...options, query: 'league=full3&former=1' });
      await league(); await id('league-name').click(); await id('league-switch-league-2').waitFor(); await page.waitForTimeout(400);
      await check(page, tag, 'league-switcher', ['league-switch-league-1', 'league-switcher-results']);
      return page;
    },
    '02': async (options, tag) => {
      const { page, id, league } = await open({ ...options, query: 'league=large&gs=active' });
      await league(); await id('league-standings').waitFor(); await settle(page);
      await check(page, tag, null);
      await page.getByTestId('league-main').evaluate((el) => { el.scrollTop = el.scrollHeight; }); await check(page, `${tag}-list`, null, ['league-jump-top', 'league-jump-bottom']);
      const row = await id('league-standing-me').boundingBox(), box = await id('league-standings-list').boundingBox();
      if (row.y < box.y - 1 || row.y + row.height > box.y + box.height + 1) failures.push(`${tag}: my row is not inside the list ${JSON.stringify({ row, box })}`);
      const rate = await page.evaluate(() => {
        const jumps = [...document.querySelectorAll('[data-testid^="league-jump-"]')].map((el) => el.getBoundingClientRect());
        const box = document.querySelector('[data-testid="league-standings-list"]').getBoundingClientRect();
        return [...document.querySelectorAll('[data-testid^="league-standing-"]')].flatMap((el) => [...el.querySelectorAll('*')].filter((node) => !node.children.length && node.textContent.trim())
          .map((node) => node.getBoundingClientRect())).filter((r) => r.top < box.bottom && r.bottom > box.top && jumps.some((j) => r.right > j.left && r.left < j.right && r.bottom > j.top && r.top < j.bottom)).length;
      });
      if (rate) failures.push(`${tag}: ${rate} texts under the jump buttons`);
      return page;
    },
    '03': async (options, tag) => { const { page, id, league } = await open({ ...options, query: 'league=none&former=1', account: options.account ?? 'beginner' }); await league(); await id('league-empty').waitFor(); await check(page, tag, null, ['league-empty-create', 'league-empty-join']); return page; },
    '03-invited': async (options, tag) => {
      const { page, id, league } = await open({ ...options, query: 'league=none&invites=1', account: options.account ?? 'beginner' });
      await league(); await id('league-invite-invite-1').click(); await id('league-join-decline').click(); await id('league-empty').waitFor(); await page.waitForTimeout(400);
      if (await page.getByTestId('league-invite-invite-1').count()) failures.push(`${tag}: a declined invitation is still shown`);
      await page.evaluate(() => { window.friendLeague.invites = [{ inviteId: 'invite-2', leagueName: '코인 연구소', inviterNickname: '서연' }]; window.fixture.client?.invalidateQueries(); });
      await league(); return page;
    },
    '06': async (options, tag) => {
      const { page, id, league } = await open({ ...options, query: `league=five${options.long ? '&long=1&left=71000' : ''}` });
      await page.evaluate(() => { window.shared = []; navigator.share = async (content) => { window.shared.push(content.text); }; });
      await league(); await id('league-invite').click(); await id('league-invite-life').waitFor(); await id('league-friend-invite-user-재민').waitFor(); await page.waitForTimeout(400);
      await check(page, tag, 'league-invite-sheet', ['league-invite-send', 'league-friend-invite-user-재민', 'league-invite-copy', 'league-invite-sheet-close']);
      const codeLines = await id('league-invite-code').evaluate((el) => { const range = document.createRange(); range.selectNodeContents(el); return new Set([...range.getClientRects()].map((box) => Math.round(box.top))).size; });
      if (codeLines !== 1) failures.push(`${tag}: the code to read out is on ${codeLines} lines`);
      await id('league-invite-send').click(); await id('league-friend-invite-user-재민').click(); await id('league-invite-copy').click(); await settle(page);
      const said = await page.evaluate(() => window.shared[0] ?? '');
      if (!/^.+님이 .+에 초대했어요\. 2주 동안 수익률로 겨뤄봐요!\nhttps:\/\/league\.example\.com\/l\/\S{43}\n앱이 없다면/u.test(said)) failures.push(`${tag}: shared ${JSON.stringify(said)}`);
      await check(page, `${tag}-asked`, 'league-invite-sheet', options.long ? ['league-invite-friends-more'] : []);
      return page;
    },
    '04': async (options, tag) => {
      const { page, id, go } = await open({ ...options, query: 'league=none&gs=active' });
      await go('FriendLeague', { screen: 'LeagueCreate' }); await id('league-account-general').waitFor();
      await id('league-create-name').fill('주식 처음방'); await settle(page);
      await check(page, tag, 'league-create', ['league-create-back', 'league-create-submit', 'league-account-beginner']);
      await id('league-create-submit').click(); await id('league-invite-life').waitFor(); await page.waitForTimeout(400);
      await check(page, `${tag}-invite`, 'league-invite-sheet', ['league-invite-send']);
      return page;
    },
    '05': async (options, tag) => {
      const { page, id, go } = await open({ ...options, query: 'league=none&gs=active' });
      await go('FriendLeague', { screen: 'LeagueJoin' }); await id('league-join-code').fill('k7m2pq'); await id('league-join-league').waitFor(); await id('league-account-beginner').click();
      await check(page, tag, 'league-join', ['league-join-submit', 'league-account-general']);
      return page;
    },
    '05-invite': async (options, tag) => {
      const { page, id, go } = await open({ ...options, query: 'league=none' });
      await go('FriendLeague', { screen: 'LeagueJoin', params: { inviteId: 'invite-1' } }); await id('league-join-league').waitFor();
      await check(page, tag, 'league-join', ['league-join-submit', 'league-join-decline']);
      return page;
    },
    '05-ended': async (options, tag) => { const { page, go } = await open({ ...options, query: 'league=none' }); await go('FriendLeague', { screen: 'LeagueJoin', params: { token: 'ended' } }); await page.getByText('초대를 열지 못했어요.').waitFor(); await check(page, tag, 'league-join'); return page; },
    '20-list': async (options, tag) => { const { page, id, go } = await open({ ...options, query: 'league=five' }); await go('FriendLeague', { screen: 'LeagueRounds', params: { leagueId: 'league-1' } }); await id('league-round-round-1').waitFor(); await check(page, tag, 'league-rounds', ['league-rounds-back']); return page; },
    '07': async (options, tag) => {
      const { page, id, go } = await open({ ...options, query: `league=five${options.long ? '&long=1' : ''}` });
      await go('FriendLeague', { screen: 'LeagueChat', params: { leagueId: 'league-1' } }); await id('chat-message-m10').waitFor();
      await check(page, tag, 'league-chat', ['league-chat-back', 'league-chat-menu', 'league-chat-photo', 'league-chat-input', 'league-chat-send']);
      await page.getByTestId('league-chat-list').evaluate((el) => { el.scrollTop = el.scrollHeight; }); await check(page, `${tag}-top`, 'league-chat');
      return page;
    },
    '07-write': async (options, tag) => {
      const { page, id, go } = await open({ ...options, query: 'league=five&chat=failed' });
      await go('FriendLeague', { screen: 'LeagueChat', params: { leagueId: 'league-1' } }); await id('chat-message-m10').waitFor();
      await id('league-chat-input').fill('이건 못 가는 말'); await id('league-chat-send').click(); await id('chat-outgoing-retry').waitFor();
      await page.evaluate(() => window.friendLeague.say('league-1', '민수', '다들 보고 있지?'));
      await id('chat-message-m11').waitFor();
      await check(page, tag, 'league-chat', ['chat-outgoing-retry', 'chat-outgoing-discard']);
      return page;
    },
    '07-menu': async (options, tag) => {
      const { page, id, go } = await open({ ...options, query: 'league=five' });
      await go('FriendLeague', { screen: 'LeagueChat', params: { leagueId: 'league-1' } }); await id('chat-message-m8').waitFor();
      await id('chat-message-m8').scrollIntoViewIfNeeded();
      const box = await id('chat-message-m8').boundingBox(); await page.mouse.move(box.x + 20, box.y + 12); await page.mouse.down(); await page.waitForTimeout(500); await page.mouse.up();
      await id('league-message-delete').waitFor(); await page.waitForTimeout(400);
      await check(page, tag, 'league-message-sheet', ['league-message-copy', 'league-message-delete']);
      await id('league-message-delete').click(); await id('league-message-delete-confirm').waitFor(); await page.waitForTimeout(400);
      await check(page, `${tag}-delete`, null, ['league-message-delete-cancel', 'league-message-delete-confirm']);
      return page;
    },
    '08': async (options, tag) => {
      const { page, id, go } = await open({ ...options, query: `league=five${options.long ? '&long=1' : ''}` });
      await go('FriendLeague', { screen: 'LeagueChatMenu', params: { leagueId: 'league-1' } }); await id('league-menu-leave').waitFor();
      await check(page, tag, 'league-menu', ['league-menu-back', 'league-menu-members', 'league-menu-media', 'league-menu-leave']);
      await id('league-menu-leave').click(); await id('league-leave-confirm').waitFor(); await page.waitForTimeout(400);
      await check(page, `${tag}-leave`, null, ['league-leave-cancel', 'league-leave-confirm']);
      return page;
    },
    '09': async (options, tag) => {
      const { page, id, go } = await open({ ...options, query: 'league=five&photos=2' });
      await go('FriendLeague', { screen: 'LeagueChat', params: { leagueId: 'league-1' } }); await id('chat-message-m10').waitFor();
      await id('league-chat-photo').click(); await id('league-photo-submit').waitFor(); await page.waitForTimeout(400);
      await check(page, tag, 'league-photo-send', ['league-photo-cancel', 'league-photo-submit', 'league-photo-add']);
      return page;
    },
    '10': async (options, tag) => {
      const { page, id, go } = await open({ ...options, query: `league=five${options.long ? '&long=1' : ''}` });
      await go('FriendLeague', { screen: 'LeagueMembers', params: { leagueId: 'league-1' } }); await id('league-member-more-member-지훈').waitFor();
      await check(page, `${tag}-list`, 'league-members', ['league-members-back', 'league-member-more-member-민수']);
      await id('league-member-more-member-지훈').click(); await id('league-member-action-remove').waitFor(); await page.waitForTimeout(400);
      await check(page, tag, null, ['league-member-action-owner', 'league-member-action-remove', 'league-member-sheet-close']);
      await id('league-member-action-remove').click(); await id('league-member-confirm-confirm').waitFor(); await page.waitForTimeout(400);
      await check(page, tag.replace('10', '11'), null, ['league-member-confirm-cancel', 'league-member-confirm-confirm']);
      await id('league-member-confirm-confirm').click(); await id('league-removed-open').waitFor(); await page.waitForTimeout(400); await id('league-removed-open').click();
      await id('league-removed-allow-member-old').waitFor(); await page.waitForTimeout(400);
      await check(page, `${tag}-removed`, null, ['league-removed-allow-member-old']);
      return page;
    },
    '12': async (options, tag) => {
      const { page, id, go } = await open({ ...options, query: `league=five${options.long ? '&long=1' : ''}` });
      const message = await page.evaluate(() => window.friendLeague.rooms['league-1'].find((one) => one.messageId === 'm5'));
      await go('FriendLeague', { screen: 'LeagueReport', params: { leagueId: 'league-1', target: { kind: 'message', message } } }); await id('league-report-AD_SPAM').click();
      await check(page, tag, 'league-report', ['league-report-back', 'league-report-OTHER', 'league-report-note', 'league-report-block', 'league-report-submit']);
      await id('league-report-submit').click(); await id('league-report-done').waitFor();
      await check(page, `${tag}-done`, 'league-report', ['league-report-close']);
      return page;
    },
    '12-start': async (options, tag) => {
      const { page, id, go } = await open({ ...options, query: 'league=five' });
      await go('FriendLeague', { screen: 'LeagueChat', params: { leagueId: 'league-1' } }); await id('chat-message-m7').waitFor();
      await id('chat-message-m7').scrollIntoViewIfNeeded();
      const box = await id('chat-message-m7').boundingBox(); await page.mouse.move(box.x + 20, box.y + 12); await page.mouse.down(); await page.waitForTimeout(500); await page.mouse.up();
      await id('league-message-report').waitFor(); await page.waitForTimeout(400);
      await check(page, tag, 'league-message-sheet', ['league-message-copy', 'league-message-report', 'league-message-block']);
      await id('league-message-block').click(); await id('league-block-confirm').waitFor(); await page.waitForTimeout(400);
      await check(page, `${tag}-block`, null, ['league-block-cancel', 'league-block-confirm']);
      await id('league-block-confirm').click(); await page.getByText('차단한 멤버의 메시지').first().waitFor(); await page.waitForTimeout(400);
      await check(page, `${tag}-blocked`, 'league-chat');
      await id('league-chat-menu').click(); await id('league-menu-report').click(); await id('league-report-whom-member-지훈').waitFor(); await page.waitForTimeout(400);
      await check(page, `${tag}-whom`, null, ['league-report-whom-member-지훈', 'league-report-whom-close']);
      return page;
    },
    '13': async (options, tag) => {
      const { page, id, go } = await open({ ...options, query: `league=five${options.long ? '&long=1' : ''}` });
      await go('MainTabs', { screen: 'MyTab', params: { screen: 'Settings', initial: false } }); await id('settings-blocked-users').evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await check(page, `${tag}-settings`, null, ['settings-blocked-users']);
      await id('settings-blocked-users').click(); await id('blocked-users-screen').waitFor(); await page.waitForTimeout(400);
      await check(page, tag, null, ['blocked-user-unblock-block-1', 'blocked-user-unblock-block-3']);
      await id('blocked-user-unblock-block-2').click(); await id('blocked-users-ended').waitFor();
      await check(page, `${tag}-ended`, null, ['blocked-user-unblock-block-3']);
      return page;
    },
    'admin': async (options, tag) => {
      const { page, id, go } = await open({ ...options, query: `league=five&me=admin${options.long ? '&long=1' : ''}` });
      await go('MainTabs', { screen: 'MyTab', params: { screen: 'AdminReports', initial: false } }); await id('admin-reports-source-chat').click(); await id('admin-chat-report-report-1').waitFor(); await page.waitForTimeout(400);
      await check(page, tag, null, ['admin-reports-source-chat', 'admin-chat-report-report-2']);
      await id('admin-chat-report-report-2').click(); await id('admin-chat-report-settle').waitFor(); await page.waitForTimeout(400);
      await check(page, `${tag}-report`, null, ['admin-chat-report-settle', 'admin-chat-report-remove', 'admin-chat-report-account']);
      await id('admin-chat-report-remove').click(); await id('admin-chat-report-confirm-confirm').waitFor(); await page.waitForTimeout(400);
      await check(page, `${tag}-remove`, null, ['admin-chat-report-confirm-cancel', 'admin-chat-report-confirm-confirm']);
      return page;
    },
    // 수익 공유 (14 a whole sale, 15 a part, 17 futures) and 18 the room it goes to.
    '14': async (options, tag) => share(options, tag, 'spot:asset-1', ''),
    '15': async (options, tag) => share(options, tag, 'spot:asset-1', '&part=1'),
    '17': async (options, tag) => share(options, tag, 'futures:position-1', ''),
    '18': async (options, tag) => {
      const page = await share(options, null, 'spot:asset-1', '', 'full3');
      const id = (value) => page.getByTestId(value).filter({ visible: true }).first();
      await id('trade-share-chat').click(); await id('league-trade-room-league-1').click(); await page.waitForTimeout(400);
      await check(page, tag, 'league-trade', ['league-trade-close', 'league-trade-room-league-1', 'league-trade-words', 'league-trade-send']);
      await id('league-trade-words').fill('오늘은 여기까지!'); await id('league-trade-send').click(); await id('league-chat').waitFor(); await page.getByText('오늘은 여기까지!').first().waitFor(); await page.waitForTimeout(400);
      await check(page, `${tag}-sent`, 'league-chat');
      if (await page.getByTestId('trade-share-sheet').filter({ visible: true }).count()) failures.push(`${tag}: the share sheet is still open over the room`);
      return page;
    },
    '18-none': async (options, tag) => {
      const page = await share(options, null, 'spot:asset-1', '&rooms=other');
      const id = (value) => page.getByTestId(value).filter({ visible: true }).first();
      await id('trade-share-chat').click(); await id('league-trade-none').waitFor(); await page.waitForTimeout(400);
      await check(page, tag, 'league-trade', ['league-trade-close']);
      return page;
    },
    // 19 the winner screen standing still (Reduced Motion), and at the design's four moments; 20 my result; 21 its card.
    '19': async (options, tag) => {
      for (const [part, ended] of [['', ''], ['-two', 'two'], ['-three', 'three'], ['-me', 'me']]) {
        const { page, id, go } = await open({ ...options, query: `league=five&ended=${ended}${options.long ? '&long=1' : ''}` });
        await go('FriendLeague', { screen: 'LeagueWinner', params: { leagueId: 'league-1', roundId: 'round-1' } }); await page.getByTestId('winner-firework-1').waitFor({ state: 'attached' });
        await check(page, `${tag}${part}`, 'league-winner', ['league-winner-close', 'winner-result', 'winner-chat']);
        const [title, sentence] = [await id('winner-title').boundingBox(), await id('winner-sentence').boundingBox()];
        if (title.y + title.height > (await id('winner-crown').boundingBox()).y + 24) failures.push(`${tag}${part}: the crown lies over the league’s name`);
        if (sentence.y + sentence.height > (await id('winner-result').boundingBox()).y && options.fontScale !== 2) failures.push(`${tag}${part}: the sentence is under the buttons`);
        if (part !== '-me') await page.close(); else return page;
      }
    },
    '19-moments': async (options, tag) => {
      const { page, id, go } = await open({ ...options, query: 'league=five&result=1', moving: true });
      await page.clock.pauseAt(await page.evaluate(() => Date.now() + 50));
      await go('FriendLeague', { screen: 'LeagueWinner', params: { leagueId: 'league-1', roundId: 'round-1' } });
      for (let ms = 0; ms < 2000 && !(await page.getByTestId('winner-fireworks').count()); ms += 4) await page.clock.runFor(4);
      let now = 0;
      for (const ms of [300, 900, 1500, 3600]) { await page.clock.runFor(ms - now); now = ms; await page.screenshot({ path: path.join(out, `${tag}-${ms}ms.png`) }); }
      const flying = async () => page.locator('[data-testid^="winner-firework-"]').count();
      if (!(await flying())) failures.push(`${tag}: no firework after 3.6 s`);
      // Ten, then about one every three seconds; nothing is left behind.
      await page.clock.runFor(30_000 - now);
      const calm = await flying();
      if (calm > 2) failures.push(`${tag}: ${calm} fireworks at once after the opening`);
      await id('winner-chat').click(); await page.clock.runFor(1500);
      if (await flying()) failures.push(`${tag}: fireworks go on under the chat`);
      const draft = await id('league-chat-input').inputValue();
      if (draft !== '민수 우승 축하해!') failures.push(`${tag}: the chat opened with ${JSON.stringify(draft)}`);
      checked += 1;
      return page;
    },
    '19-open': async (options, tag) => {
      const { page, id, league } = await open({ ...options, query: 'league=five&result=1' });
      await league(); await id('winner-result').waitFor();
      await id('league-winner-close').click(); await id('league-main').waitFor(); await page.waitForTimeout(500);
      if (await page.getByTestId('league-winner').filter({ visible: true }).count()) failures.push(`${tag}: the winner screen opened again`);
      await check(page, tag, 'league-main', ['league-past-rounds']);
      await id('league-past-rounds').click(); await id('league-round-round-1').click(); await id('league-result-title').waitFor();
      await id('league-result-league').click(); await id('league-main').waitFor(); await page.waitForTimeout(400);
      if (await page.getByTestId('league-result').filter({ visible: true }).count()) failures.push(`${tag}: the result is still open over the league`);
      return page;
    },
    '20': async (options, tag) => {
      const buttons = { '': 'league', '-me': 'league', '-untraded': 'league', '-large': 'league', '-idle': 'done', '-paused': 'restart' };
      for (const part of Object.keys(buttons)) {
        const { page, id, go } = await open({ ...options, query: `league=five&seen=1&ended=${part.slice(1)}${options.long ? '&long=1' : ''}` });
        await go('FriendLeague', { screen: 'LeagueWinner', params: { leagueId: 'league-1', roundId: 'round-1' } }); await id('league-result-title').waitFor(); await page.waitForTimeout(300);
        await check(page, `${tag}${part}`, 'league-result', ['league-result-close', `league-result-${buttons[part]}`, ...(part === '-idle' ? [] : ['league-result-share-button'])]);
        if (options.fontScale === 2 || part === '-large') await sweep(page, `${tag}${part}`, 'league-result-scroll');
        if (part !== '-paused') await page.close(); else return page;
      }
    },
    '21': async (options, tag) => {
      for (const [part, ended] of [['', ''], ['-large', 'large'], ['-untraded', 'untraded']]) {
        const { page, id, go } = await open({ ...options, query: `league=five&seen=1&ended=${ended}${options.long ? '&long=1' : ''}` });
        await go('FriendLeague', { screen: 'LeagueResult', params: { leagueId: 'league-1', roundId: 'round-1' } }); await id('league-result-share-button').click();
        await page.waitForFunction(() => document.querySelector('[data-testid="league-result-share-open"]')?.getAttribute('aria-disabled') !== 'true'); await page.waitForTimeout(400);
        await check(page, `${tag}${part}`, 'league-result-share', ['league-result-share-close', 'league-result-share-open', 'league-result-share-save']);
        if (part !== '-untraded') { await id('league-result-share-mine').click(); await check(page, `${tag}${part}-mine`, 'league-result-share'); }
        const card = page.getByTestId('league-card').filter({ visible: true }).first();
        const words = await card.innerText();
        if (part !== '-untraded' && /민수|지훈|서연|준호|유진/u.test(words)) failures.push(`${tag}${part}: my card names ${JSON.stringify(words)}`);
        // The picture itself, at the size it is captured.
        if (options.width === 390 && options.theme !== 'dark' && !options.fontScale) {
          for (const scope of part === '-untraded' ? ['all'] : ['mine', 'all']) {
            await id(`league-result-share-${scope}`).click(); await settle(page);
            const drawn = await card.evaluate((el) => { const copy = el.cloneNode(true); copy.dataset.testid = 'card-copy'; copy.style.cssText += ';position:fixed;left:0;top:0;z-index:9999'; document.body.append(copy); return el.offsetWidth; });
            await page.setViewportSize({ width: Math.ceil(drawn), height: Math.ceil((drawn * 16) / 9) });
            await page.getByTestId('card-copy').screenshot({ path: path.join(out, `${tag}${part}-card-${scope}.png`) });
            await page.evaluate(() => document.querySelector('[data-testid="card-copy"]').remove()); await page.setViewportSize({ width: options.width, height: 844 });
          }
        }
        if (part !== '-untraded') await page.close(); else return page;
      }
    },
    // 23 between the words and the buttons of a reset's last question: the free one, and 새 시즌 참여's.
    '23': async (options, tag) => {
      const query = `league=five&behind=1${options.long ? '&long=1' : ''}`;
      const { page, id } = await open({ ...options, query: `${query}&gs=active` });
      await id('home-reset-button').click(); await id('season-reset-start').click(); await id('league-reset-notice').waitFor(); await page.waitForTimeout(400);
      await check(page, tag, 'season-reset-sheet', ['season-reset-cancel', 'season-reset-run']);
      await page.close();
      const entry = await open({ ...options, query: `${query}&gs=entry` });
      await entry.go('GeneralSeasonEntry'); await entry.id('season-entry-next').click(); await entry.id('season-entry-reset').click(); await entry.id('season-entry-next').click();
      await entry.id('league-reset-notice').waitFor(); await entry.page.waitForTimeout(400);
      await check(entry.page, `${tag}-entry`, 'season-entry-reset-sheet', ['season-entry-reset-cancel', 'season-entry-reset-run']);
      return entry.page;
    },
    'photo': async (options, tag) => {
      const { page, id, go } = await open({ ...options, query: 'league=five' });
      await go('FriendLeague', { screen: 'LeagueMedia', params: { leagueId: 'league-1' } });
      await id('league-media-photo-m4-0').click(); await id('league-photos-0').waitFor(); await page.waitForTimeout(400);
      await check(page, tag, 'league-photos', ['league-photos-close']);
      // The photo fills the room under the bar: a browser's page has no height of its own.
      const area = await id('league-photos-area').boundingBox(), photo = await id('league-photos-0').boundingBox();
      if (photo.height !== area.height || photo.width !== area.width || area.height < 300) failures.push(`${tag}: the photo has no room ${JSON.stringify({ area, photo })}`);
      return page;
    },
    'media': async (options, tag) => { const { page, id, go } = await open({ ...options, query: 'league=five' }); await go('FriendLeague', { screen: 'LeagueMedia', params: { leagueId: 'league-1' } }); await id('league-media-photo-m4-0').waitFor(); await check(page, tag, 'league-media', ['league-media-back']); return page; },
    '22': async (options, tag) => {
      for (const [part, query] of [['', 'league=five&gs=active'], ['-none', 'league=none'], ['-result', 'league=five&result=1']]) {
        const { page, id } = await open({ ...options, query }); await id('home-friend-league').waitFor();
        await id('home-friend-league').evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await check(page, `${tag}${part}`, 'home-friend-league', ['home-friend-league']);
        if (part !== '-result') await page.close(); else return page;
      }
    },
    'ranking-none': async (options, tag) => {
      const { page, id, go } = await open({ ...options, query: 'league=five' });
      await go('MainTabs', { screen: 'CommunityTab', params: { screen: 'Community', params: { section: 'ranking' } } }); await page.getByText('지금은 진행 중인 시즌이 없어요.').waitFor();
      await check(page, tag, null, ['league-section-friendLeague']); await id('league-section-friendLeague').click(); await id('league-main').waitFor();
      return page;
    },
  };
  const widths = (process.env.FRIEND_LEAGUE_WIDTHS ?? '320,390').split(',').map(Number);
  const only = process.env.FRIEND_LEAGUE_ONLY?.split(',');
  const variants = widths.flatMap((width) => (width === 390 ? [{ width }, { width, theme: 'dark' }, { width, fontScale: 1.3 }] : [{ width }, { width, fontScale: 2 }, { width, fontScale: 2, theme: 'dark', long: true, height: 640 }]));
  const jobs = Object.entries(VIEWS).filter(([name]) => !only || only.includes(name)).flatMap(([name, view]) => variants.map((options) => async () => {
    const tag = [name, options.width, options.fontScale ?? 1, options.theme ?? 'light', options.long ? 'long' : ''].filter(Boolean).join('-');
    try { await (await view(options, tag)).close(); } catch (error) { failures.push(`${tag}: ${error.message.split('\n').slice(0, 3).join(' ')}`); }
  }));
  const lanes = Number(process.env.FRIEND_LEAGUE_LANES ?? 6);
  await Promise.all(Array.from({ length: lanes }, async () => { while (jobs.length) await jobs.shift()(); }));
  // The detector itself: a forced overflow must be seen.
  const { page } = await open({ width: 320, query: 'league=five' });
  await page.evaluate(() => { const el = document.createElement('div'); el.textContent = '넘침'; el.style.cssText = 'position:fixed;top:40px;left:310px;white-space:nowrap'; document.body.append(el); });
  assert.equal((await page.evaluate(inspect, {})).some((problem) => problem.startsWith('off screen')), true, 'the overflow detector works');
  await browser.close(); server.close(); fs.rmSync(bundle);
  console.log(JSON.stringify({ checked, failures, errors, out }, null, 1));
  if (failures.length || errors.length) process.exitCode = 1;
}
run().then(() => process.exit(process.exitCode ?? 0), (error) => { console.error(error); process.exit(1); });
