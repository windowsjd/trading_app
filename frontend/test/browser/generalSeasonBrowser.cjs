// RN Web check of 일반모드 시즌 (2026-12-25) in the full app fixture: Home's
// season and next-season rows, the header's 초기화 and its sheet, 새 시즌 참여
// (its opening, the two ways to start with the assets and canceled orders behind
// their rows, the reset's own confirmation, and what an account that has only its
// starting balance begins with), 리그 (ranking, settling), 지난 시즌 결과 and 전적's switch at
// 320/360/390/430px × 1x/1.3x/2x fonts × light/dark, short and long values. Text
// never leaves the screen or its clip box, nothing scrolls sideways, sheets and
// their buttons stay on screen (a forced overflow proves the detector), then the
// flows: reset once, enter a season (이어가기, 초기화, 참여하기, a lost answer, a
// result settled meanwhile), and a season that starts and ends while the app is
// open. The 2026-12-28 steps were written into this script but not run yet.
// Same external esbuild/Playwright runtime as the other scripts (see README).
// GENERAL_SEASON_QUICK=1: 320/2x and 390/1x only.
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const assert = require('node:assert/strict');
const esbuild = require('esbuild'), { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..');
const out = process.env.GENERAL_SEASON_OUTPUT ?? '/tmp/trading-general-season';

/** In page: every visible text outside the screen or its clipping ancestor, and sideways scrolling. */
function inspect(scope) {
  const problems = [];
  const host = scope ? [...document.querySelectorAll(`[data-testid="${scope}"]`)].find((el) => el.checkVisibility()) : document.body;
  if (!host) return [`missing ${scope}`];
  const drawn = (el) => { for (let node = el; node; node = node.parentElement) { const s = getComputedStyle(node); if (Number(s.opacity) < 0.05 || s.visibility === 'hidden' || s.display === 'none' || node.getAttribute('aria-hidden') === 'true') return false; } return true; };
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode, el = node.parentElement;
    if (!node.textContent.trim() || el.closest('script,style') || !drawn(el)) continue;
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
      if (cut) { problems.push(`clipped: ${text}`); break; }
    }
  }
  if (document.scrollingElement.scrollWidth > innerWidth + 1) problems.push('page scrolls sideways');
  return problems;
}

async function run() {
  fs.mkdirSync(out, { recursive: true });
  await esbuild.build({
    entryPoints: [path.join(__dirname, 'mainTabHeadersFixture.jsx')], outfile: path.join(out, 'app.js'),
    bundle: true, minify: true, platform: 'browser', format: 'iife', nodePaths: [path.join(root, 'node_modules')],
    resolveExtensions: ['.web.tsx', '.tsx', '.web.ts', '.ts', '.web.js', '.js', '.jsx', '.json'],
    mainFields: ['browser', 'module', 'main'], loader: { '.png': 'dataurl' },
    define: { global: 'globalThis', 'process.env.NODE_ENV': '"production"', __DEV__: 'false' },
    plugins: [{ name: 'general-season-fixtures', setup(b) {
      b.onResolve({ filter: /^react-native$/ }, () => ({ path: path.join(__dirname, 'generalSeasonNativeWeb.jsx') }));
      b.onResolve({ filter: /(services\/api\/client|useMarketTickers|useAssetTicker|useAssetCandle|useAssetOrderBook|useFuturesOrderBook)$/ }, () => ({ path: path.join(__dirname, 'generalSeasonMocks.js') }));
      b.onResolve({ filter: /screens\/auth\/SplashScreen$/ }, () => ({ path: path.join(__dirname, 'navigationBootstrap.jsx') }));
    } }], logLevel: 'warning',
  });
  const server = http.createServer((req, res) => {
    const script = req.url.startsWith('/app.js');
    res.setHeader('Content-Type', script ? 'text/javascript' : 'text/html');
    res.end(script ? fs.readFileSync(path.join(out, 'app.js')) : '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body,#root{height:100%;margin:0}#root{display:flex;flex-direction:column}</style><div id="root"></div><script src="/app.js"></script>');
  }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.BROWSER_EXECUTABLE_PATH ? { executablePath: process.env.BROWSER_EXECUTABLE_PATH } : {}) });
  const base = `http://127.0.0.1:${server.address().port}`;
  const failures = [], errors = [];
  let checked = 0;
  const open = async ({ width, height = 740, fontScale = 1, theme = 'light', query, account = 'general' }) => {
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/*', (route) => (route.request().url().startsWith(base) ? route.continue() : route.abort()));
    await page.addInitScript(({ theme: mode, account: selected }) => {
      localStorage.setItem('selectedTradingAccountId:home-user', `${selected}-account`);
      localStorage.setItem('trading-app:appearance', mode);
    }, { theme, account });
    await page.goto(`${base}/?account=${account}&holdings=1&fxState=available&fontScale=${fontScale}&theme=${theme}&topInset=24&bottomInset=34&${query}`);
    const id = (value) => page.getByTestId(value).filter({ visible: true }).first();
    await id('home-account-title').waitFor();
    return { page, id };
  };
  const settle = (page) => page.evaluate(async () => { for (let i = 0; i < 12; i += 1) await new Promise((resolve) => requestAnimationFrame(resolve)); });
  /** Text fit of what is on screen, plus the named controls being whole and on screen. */
  const check = async (page, tag, scope, controls = []) => {
    await settle(page);
    const problems = await page.evaluate(inspect, scope);
    for (const control of controls) {
      const box = await page.getByTestId(control).filter({ visible: true }).first().evaluate((el) => {
        el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { fits: r.left >= -0.5 && r.right <= innerWidth + 0.5 && r.top >= -0.5 && r.bottom <= innerHeight + 0.5, hit: !!at && el.contains(at), height: r.height };
      });
      // Header buttons are 36 drawn and 44 to touch (HomeHeaderButton's hitSlop).
      if (!box.fits || !box.hit || box.height < (control.startsWith('home-reset') || control.startsWith('home-guide') ? 35.5 : 43.5)) problems.push(`${control} ${JSON.stringify(box)}`);
    }
    checked += 1;
    if (process.env.GENERAL_SEASON_SHOTS !== '0') await page.screenshot({ path: path.join(out, `${tag}.png`) });
    if (problems.length) failures.push(`${tag}: ${[...new Set(problems)].join(' | ')}`);
  };
  const top = (page, testId) => page.getByTestId(testId).filter({ visible: true }).first().evaluate((el) => el.scrollIntoView({ block: 'center' }));

  /** One scrolling screen from top to bottom, a view at a time, with the controls that stay below it. */
  const sweep = async (page, tag, testId, controls = ['season-entry-next']) => {
    const views = await page.getByTestId(testId).filter({ visible: true }).first().evaluate((el) => { el.scrollTop = 0; return Math.ceil(el.scrollHeight / (el.clientHeight - 60)); });
    for (let view = 0; view < views; view += 1) {
      await page.getByTestId(testId).filter({ visible: true }).first().evaluate((el, n) => { el.scrollTop = n * (el.clientHeight - 60); }, view);
      await check(page, `${tag}-${view + 1}`, testId, controls);
    }
  };

  /** A screen or sheet that has just arrived takes no press for its first moment (useArrivalGuard, 400 ms). */
  const arrived = (page) => page.waitForTimeout(500);

  /** 새 시즌 참여, opened by Home itself: its opening, both picks, the pending orders and the reset's confirmation. */
  const entryLayout = async ([width, fontScale, theme, long]) => {
    const tag = `${width}-${fontScale}x-${theme}${long ? '-long' : ''}-entry`;
    const { page, id } = await open({ width, fontScale, theme, query: `gs=entry&previous=${long ? 'settled' : 'pending'}${long ? '&long=1' : ''}` });
    await id('season-entry-opening').waitFor(); await id('season-entry-next').waitFor();
    await check(page, `${tag}-opening`, 'season-entry-opening', ['season-entry-exit', 'season-entry-next']);
    await id('season-entry-next').click();
    await id('season-entry-screen').waitFor(); await id('season-entry-carry_over-amount').waitFor();
    await check(page, `${tag}-unpicked`, 'season-entry-screen', ['season-entry-back', 'season-entry-next']);
    await id('season-entry-assets-toggle').click(); await id('home-holdings').waitFor();
    await sweep(page, tag, 'season-entry-screen');
    await id('season-entry-carry_over').click();
    await check(page, `${tag}-carry`, 'season-entry-screen', ['season-entry-carry_over', 'season-entry-reset', 'season-entry-next']);
    if (long) {
      await id('season-entry-reset').click(); await id('season-entry-orders-toggle').click(); await id('pending-item-futures_limit-f1').waitFor();
      await top(page, 'season-entry-orders');
      await check(page, `${tag}-orders`, 'season-entry-screen', ['season-entry-orders-toggle', 'season-entry-next']);
      await id('season-entry-next').click(); await id('season-entry-reset-run').waitFor();
      await check(page, `${tag}-reset`, 'season-entry-reset-sheet', ['season-entry-reset-cancel', 'season-entry-reset-run']);
    }
    await page.close();
  };

  /** The other way in: nothing but the starting balance, so what it begins with, then the season's start. */
  const startLayout = async ([width, fontScale, theme, long]) => {
    const tag = `${width}-${fontScale}x-${theme}${long ? '-long' : ''}-start`;
    const { page, id } = await open({ width, fontScale, theme, query: `gs=entry&previous=none&untouched=1${long ? '&long=1' : ''}` });
    await id('season-entry-opening').waitFor(); await id('season-entry-next').waitFor();
    await check(page, `${tag}-opening`, 'season-entry-opening', ['season-entry-exit', 'season-entry-next']);
    await id('season-entry-next').click(); await id('season-entry-start').waitFor();
    await check(page, tag, 'season-entry-start', ['season-entry-back', 'season-entry-next']);
    await top(page, 'season-entry-tiers');
    await check(page, `${tag}-tiers`, 'season-entry-start', ['season-entry-next']);
    await arrived(page);
    await id('season-entry-next').click(); await id('season-entry-intro').waitFor();
    await check(page, `${tag}-intro`, 'season-entry-intro', ['season-entry-market', 'season-entry-home']);
    await page.close();
  };

  const layout = async ([width, fontScale, theme, long]) => {
    const tag = `${width}-${fontScale}x-${theme}${long ? '-long' : ''}`, size = { width, fontScale, theme }, extra = long ? '&long=1' : '';
    const { page, id } = await open({ ...size, query: `gs=active&next=1${extra}` });
    await id('home-general-season-current').waitFor();
    await check(page, `${tag}-home`, null, ['home-reset-button', 'home-guide-button']);
    await top(page, 'home-general-season-next');
    await check(page, `${tag}-home-season`, 'home-general-season', ['home-general-season-current']);
    await page.evaluate(() => window.fixture.navigationRef.navigate('MainTabs', { screen: 'CommunityTab', params: { screen: 'Community', params: { section: 'ranking' } } }));
    await id('ranking-item-gs-user-4').waitFor();
    await check(page, `${tag}-league`, null, ['league-section-ranking', 'league-section-friendLeague', 'league-section-community']);
    // Past seasons are read from MY › 전적 (the header has no button for them).
    await page.evaluate(() => window.fixture.navigationRef.navigate('MainTabs', { screen: 'MyTab', params: { screen: 'Record' } }));
    await id('general-season-result-old-2').waitFor();
    await check(page, `${tag}-results`, 'general-season-results');
    await top(page, 'general-season-result-old-1-unranked');
    await check(page, `${tag}-results-unranked`, 'general-season-results');
    await page.evaluate(() => window.fixture.navigationRef.navigate('MainTabs', { screen: 'HomeTab' }));
    await id('home-reset-button').click(); await id('season-reset-start').waitFor();
    await check(page, `${tag}-reset`, 'season-reset-sheet', ['season-reset-start']);
    await id('season-reset-start').click(); await id('season-reset-run').waitFor();
    await check(page, `${tag}-reset-confirm`, 'season-reset-sheet', ['season-reset-cancel', 'season-reset-run']);
    await page.close();
  };

  const flows = {
    // The detector: an overflowing name must be reported.
    detector: async () => {
      const { page, id } = await open({ width: 320, query: 'gs=active' });
      await id('home-general-season-name').waitFor();
      await id('home-general-season-name').evaluate((el) => { el.style.whiteSpace = 'nowrap'; el.style.fontSize = '80px'; });
      await settle(page);
      assert.equal((await page.evaluate(inspect, null)).length > 0, true, 'the detector must see a forced overflow');
      await page.close();
    },
    // Without a season: 보상, 리그, no season row, no general-season ranking or results on screen.
    inactive: async () => {
      const { page, id } = await open({ width: 390, query: 'gs=inactive' });
      await id('home-reward-button').waitFor();
      assert.equal(await page.getByTestId('home-general-season').count(), 0);
      assert.equal(await page.getByTestId('home-reset-button').count(), 0);
      assert.equal(await page.locator('a[role="tab"]').filter({ has: page.getByText('리그', { exact: true }) }).count(), 1);
      await page.screenshot({ path: path.join(out, 'inactive-home.png') });
      await page.close();
    },
    // One reset: two steps, one command, then the count is spent and the button says why.
    reset: async () => {
      const { page, id } = await open({ width: 360, query: 'gs=active' });
      await id('home-reset-button').click();
      await id('season-reset-start').click();
      assert.equal(await page.evaluate(() => window.generalSeason.commands.length), 0, 'nothing is sent before the second step');
      await id('season-reset-run').dblclick();
      await id('season-reset-done').waitFor();
      const commands = await page.evaluate(() => window.generalSeason.commands);
      assert.deepEqual([commands.length, commands[0].path, commands[0].body.seasonId], [1, '/trading-accounts/general-account/season-reset', 'gs-1']);
      await check(page, 'flow-reset-done', 'season-reset-sheet', ['season-reset-close']);
      await id('season-reset-close').click();
      await id('home-general-season-note').waitFor();
      await id('home-reset-button').click();
      await id('season-reset-blocked').waitFor();
      await check(page, 'flow-reset-used', 'season-reset-sheet');
      await page.close();
    },
    // 이어가기: Home opens the screen, looking decides nothing, trading waits with the way back, one confirm enters.
    carryOver: async () => {
      const { page, id } = await open({ width: 390, query: 'gs=entry' });
      await id('season-entry-opening').waitFor();
      await id('season-entry-exit').click();
      await id('home-general-season-entry').waitFor();
      await page.waitForTimeout(800);
      assert.equal(await page.getByTestId('season-entry-opening').filter({ visible: true }).count(), 0, 'closing it does not open it again');
      assert.equal(await page.evaluate(() => window.generalSeason.commands.length), 0);
      await check(page, 'flow-entry-home', null, ['home-general-season-current']);
      await page.locator('a[role="tab"]').filter({ has: page.getByText('지갑', { exact: true }) }).click();
      await id('season-entry-notice').waitFor();
      await check(page, 'flow-entry-wallet', null, ['season-entry-notice-open']);
      await id('season-entry-notice-open').click();
      await id('season-entry-opening').waitFor();
      await id('season-entry-next').click(); await id('season-entry-screen').waitFor();
      await id('season-entry-next').click();
      assert.equal(await page.evaluate(() => window.generalSeason.commands.length), 0, 'nothing is sent before a pick');
      await page.evaluate(() => window.fixture.navigationRef.goBack());
      await id('season-entry-opening').waitFor();
      await id('season-entry-next').click(); await id('season-entry-carry_over').click();
      await id('season-entry-next').dblclick();
      await id('season-entry-done').waitFor();
      const commands = await page.evaluate(() => window.generalSeason.commands);
      assert.deepEqual(commands, [{ path: '/trading-accounts/general-account/season-entry', body: { seasonId: 'gs-1', choice: 'carry_over' } }]);
      await check(page, 'flow-entry-done', 'season-entry-done', ['season-entry-close']);
      await id('season-entry-close').click();
      await page.waitForTimeout(500);
      assert.equal(await page.getByTestId('season-entry-notice').filter({ visible: true }).count(), 0, 'the wallet works again without a restart');
      assert.equal(await page.locator('a[role="tab"][aria-selected="true"]').filter({ has: page.getByText('지갑', { exact: true }) }).count(), 1, 'it goes back to where it was opened');
      await page.close();
    },
    // 초기화: its own confirmation; a lost answer is asked again and never runs twice.
    entryReset: async () => {
      const { page, id } = await open({ width: 360, fontScale: 1.3, theme: 'dark', query: 'gs=entry&previous=none&lost=request' });
      await id('season-entry-next').click(); await id('season-entry-reset').click();
      await id('season-entry-next').click(); await id('season-entry-reset-run').waitFor();
      assert.equal(await page.evaluate(() => window.generalSeason.commands.length), 0, 'nothing is sent before the second confirmation');
      await arrived(page);
      await id('season-entry-reset-run').dblclick();
      await id('season-entry-uncertain').waitFor();
      await check(page, 'flow-entry-uncertain', null, ['season-entry-recheck']);
      await id('season-entry-recheck').click(); await id('season-entry-done').waitFor();
      const commands = await page.evaluate(() => window.generalSeason.commands.map((command) => command.body));
      assert.deepEqual(commands, [{ seasonId: 'gs-1', choice: 'reset' }, { seasonId: 'gs-1', choice: 'reset' }]);
      await check(page, 'flow-entry-reset-done', 'season-entry-done', ['season-entry-close']);
      await page.close();
    },
    // The answer is lost but the server entered: the screen says what is true, and asks for nothing.
    entryLostAnswer: async () => {
      const { page, id } = await open({ width: 320, fontScale: 2, query: 'gs=entry&lost=answer' });
      await id('season-entry-next').click();
      await id('season-entry-carry_over').click(); await id('season-entry-next').click();
      await id('season-entry-entered').waitFor();
      await check(page, 'flow-entry-entered', 'season-entry-entered', ['season-entry-close']);
      assert.equal(await page.evaluate(() => window.generalSeason.commands.length), 1);
      await page.close();
    },
    // Only the starting balance: nothing to choose, one 이어가기, the season's start, then the market.
    entryStart: async () => {
      const { page, id } = await open({ width: 390, query: 'gs=entry&previous=none&untouched=1' });
      await id('season-entry-next').click(); await id('season-entry-start').waitFor();
      assert.equal(await page.getByTestId('season-entry-choice').filter({ visible: true }).count(), 0);
      await arrived(page);
      await id('season-entry-next').dblclick();
      await id('season-entry-intro').waitFor();
      assert.deepEqual(await page.evaluate(() => window.generalSeason.commands.map((command) => command.body)), [{ seasonId: 'gs-1', choice: 'carry_over' }]);
      await id('season-entry-market').click();
      await page.locator('a[role="tab"][aria-selected="true"]').filter({ has: page.getByText('마켓', { exact: true }) }).waitFor();
      assert.equal(await page.getByTestId('season-entry-intro').filter({ visible: true }).count(), 0);
      await page.close();
    },
    // The previous season is still being settled: the opening and the reset say so, and the result appears by itself.
    entrySettling: async () => {
      const { page, id } = await open({ width: 390, query: 'gs=entry&previous=pending' });
      await id('season-entry-previous-settling').waitFor();
      await id('season-entry-next').click(); await id('season-entry-reset-note').waitFor();
      await page.evaluate(async () => { window.generalSeason.previous = 'settled'; await window.fixture.client.refetchQueries({ queryKey: ['tradingAccount', 'generalSeason'] }); });
      await id('season-entry-reset-note').waitFor({ state: 'detached' });
      await id('season-entry-back').click(); await id('season-entry-previous').waitFor();
      await check(page, 'flow-entry-settled', 'season-entry-opening', ['season-entry-next']);
      await page.close();
    },
    // Before the first season nothing is chosen; the season then starts and ends with the app open.
    season: async () => {
      const { page, id } = await open({ width: 390, query: 'gs=upcoming' });
      await id('home-reward-button').waitFor();
      await page.waitForTimeout(800);
      assert.equal(await page.getByTestId('season-entry-opening').count(), 0, 'nothing opens before the season starts');
      await id('home-general-season-next').waitFor();
      await check(page, 'flow-upcoming', null);
      const phase = async (value) => page.evaluate(async (next) => { window.generalSeason.phase = next; await window.fixture.client.refetchQueries({ queryKey: ['tradingAccount', 'generalSeason'] }); }, value);
      await phase('active');
      await id('home-reset-button').waitFor(); await id('home-general-season-rank').waitFor();
      const league = page.locator('a[role="tab"]').filter({ has: page.getByText('리그', { exact: true }) });
      await league.click(); await id('ranking-item-gs-user-1').waitFor();
      await phase('settling');
      await page.getByText(/결과를 집계하고 있/u).filter({ visible: true }).first().waitFor();
      await check(page, 'flow-settling', null);
      await phase('inactive');
      // Nothing was chosen in the header, so 리그 opens on 친구 리그 now; 랭킹 says why it is empty.
      await page.locator('[data-testid="league-section-friendLeague"][aria-selected="true"]').waitFor();
      await id('league-section-ranking').click();
      await page.getByText('지금은 진행 중인 시즌이 없어요.').filter({ visible: true }).waitFor();
      await page.close();
    },
    // 전적: the switch, and season mode's account without any general season row.
    record: async () => {
      const { page, id } = await open({ width: 320, fontScale: 2, query: 'gs=active' });
      await page.evaluate(() => window.fixture.navigationRef.navigate('MainTabs', { screen: 'MyTab', params: { screen: 'Record' } }));
      await id('record-mode-general').waitFor(); await id('general-season-result-old-2').waitFor();
      await check(page, 'flow-record', null, ['record-mode-season', 'record-mode-general']);
      await page.close();
      const season = await open({ width: 390, query: 'gs=active', account: 'season' });
      await settle(season.page);
      assert.equal(await season.page.getByTestId('home-general-season').count(), 0);
      assert.equal((await season.page.evaluate(() => window.generalSeason.requests)).length, 0, 'a season account reads no general season');
      await season.page.close();
    },
  };
  try {
    const layouts = [];
    for (const width of [320, 360, 390, 430]) for (const fontScale of [1, 1.3, 2]) for (const theme of ['light', 'dark'])
      layouts.push([width, fontScale, theme, theme === 'dark']);
    const jobs = [...(process.env.GENERAL_SEASON_QUICK === '1' ? [[320, 2, 'dark', true], [390, 1, 'light', false]] : layouts).flatMap((item) => [[item.join('/'), () => layout(item)], [`${item.join('/')}/entry`, () => entryLayout(item)], [`${item.join('/')}/start`, () => startLayout(item)]]),
      ...Object.entries(flows)];
    const only = process.env.GENERAL_SEASON_ONLY?.split(',');
    const queue = only ? jobs.filter(([name]) => only.includes(name)) : jobs;
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let job = queue.shift(); job; job = queue.shift()) await job[1]().catch((error) => failures.push(`${job[0]}: ${String(error.message).split('\n').slice(0, 3).join(' ')}`));
    }));
    for (const failure of failures) console.log(`✗ ${failure}`);
    for (const error of new Set(errors)) console.log(`page error: ${error}`);
    console.log(JSON.stringify({ checked, failures: failures.length, pageErrors: errors.length, out }));
    process.exitCode = failures.length || errors.length ? 1 : 0;
  } finally {
    await browser.close(); server.close();
  }
}
run().catch((error) => { console.error(error); process.exitCode = 1; });
