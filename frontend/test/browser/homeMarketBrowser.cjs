// Real Home/Market screens, Query, date geometry, gestures and theme. HTTP only is fixture data.
// `--home-only` / `--market-only` run one half; `HOME_MARKET_WIDTHS=320,390` picks widths (default
// 320,360,390,430), so the parts can run side by side (each with its own HOME_MARKET_BROWSER_OUTPUT).
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const { chromium } = require('playwright');
const theme = require('./appearanceAssertions.cjs');
const root = path.resolve(__dirname, '../..');
const out = process.env.HOME_MARKET_BROWSER_OUTPUT ?? '/tmp/trading-home-market-browser';
const widths = (process.env.HOME_MARKET_WIDTHS ?? '320,360,390,430').split(',').map(Number);
async function run() {
  fs.mkdirSync(out, { recursive: true });
  await esbuild.build({
    entryPoints: [path.join(__dirname, 'rootTabsFixture.jsx')], outfile: path.join(out, 'bundle.js'), bundle: true, minify: true,
    platform: 'browser', format: 'iife', nodePaths: [path.join(root, 'node_modules')],
    resolveExtensions: ['.web.tsx', '.tsx', '.web.ts', '.ts', '.web.js', '.js', '.jsx', '.json'], mainFields: ['browser', 'module', 'main'],
    define: { global: 'globalThis', 'process.env.NODE_ENV': '"production"', __DEV__: 'false' },
    loader: { '.png': 'dataurl' },
    plugins: [{ name: 'fixture', setup(b) {
      b.onResolve({ filter: /^react-native$/ }, () => ({ path: path.join(__dirname, 'nativeWeb.jsx') }));
      b.onResolve({ filter: /(services\/api\/client|navigationHooks|useMarketTickers)$/ }, () => ({ path: path.join(__dirname, 'rootTabsMocks.js') }));
    } }], logLevel: 'warning',
  });
  fs.writeFileSync(path.join(out, 'index.html'), '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body,#root{height:100%;margin:0}</style><div id="root"></div><script>if(location.search.includes("screen=market"))document.getElementById("root").style.cssText="display:flex;flex-direction:column"</script><script src="/bundle.js"></script>');
  const server = http.createServer((req, res) => {
    const js = req.url.startsWith('/bundle.js'); res.setHeader('Content-Type', js ? 'text/javascript' : 'text/html');
    res.end(fs.readFileSync(path.join(out, js ? 'bundle.js' : 'index.html')));
  }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const base = `http://127.0.0.1:${server.address().port}`;
  const errors = [], records = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort());
  await page.addInitScript(() => {
    const p = new URLSearchParams(location.search);
    localStorage.setItem('selectedTradingAccountId:home-user', `${p.get('mode') ?? 'season'}-account`);
    localStorage.setItem('trading-app:appearance', 'system');
  });
  const id = name => page.getByTestId(name);
  const box = name => id(name).boundingBox();
  const assertGlyphBounds = async (name) => {
    const clipped = await id(name).evaluate(el => {
      const b = el.getBoundingClientRect(), clipped = [];
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        if (!walker.currentNode.textContent.trim()) continue;
        // Each word's own ink: the space a line wraps at hangs past its box and is not drawn.
        for (const match of walker.currentNode.textContent.matchAll(/\S+/gu)) {
          const r = document.createRange(); r.setStart(walker.currentNode, match.index); r.setEnd(walker.currentNode, match.index + match[0].length);
          for (const rect of r.getClientRects()) if (rect.width && (rect.left < b.left - 1 || rect.right > b.right + 1 || rect.top < b.top - 1 || rect.bottom > b.bottom + 1)) clipped.push(match[0]);
        }
      }
      return clipped;
    });
    assert.deepEqual(clipped, [], `${name} glyph clipping`);
  };
  try {
    if (!process.argv.includes('--market-only')) {
    for (const appearance of ['light', 'dark']) for (const width of widths)
      for (const fontScale of [1, 1.5, 2]) for (const mode of ['general', 'season']) {
        await page.setViewportSize({ width, height: 1100 });
        await page.emulateMedia({ colorScheme: appearance });
        await page.goto(`${base}/?screen=home&trend=1&long=1&mode=${mode}&fontScale=${fontScale}`);
        await id('home-total-asset').waitFor();
        assert.equal(await id('home-trend-chart').count(), 0);
        assert.equal(await id('home-trend-toggle').getAttribute('aria-expanded'), 'false');
        assert.equal(await page.evaluate(() => window.fixture.transport.equityRequests?.length ?? 0), 0);
        const icon = id('home-trend-disclosure');
        assert.equal(await icon.evaluate(el => getComputedStyle(el).borderTopWidth), '7px');
        const beforeToggle = await box('home-trend-toggle'), beforeHero = await box('home-summary-card'), beforeHoldings = await box('home-holdings');
        // The season's tier name shares the disclosure's row, or takes its own above it when both do not fit.
        const tier = mode === 'season' ? await box('home-tier') : null;
        const stacked = !!tier && tier.y + tier.height <= beforeToggle.y + 1, above = stacked ? tier : beforeHero;
        // Sharing the row, the taller of the two starts it (at large text the tier name is).
        const rowTop = tier && !stacked ? Math.min(tier.y, beforeToggle.y) : beforeToggle.y;
        const joined = rowTop - above.y - above.height;
        assert.ok(joined >= 0 && joined <= 8.5, `the disclosure joins the hero without a section gap: ${joined} ${JSON.stringify({ width, fontScale, mode })}`);
        assert.ok(beforeHoldings.y >= beforeToggle.y + beforeToggle.height, 'holdings stay under the disclosure');
        await id('home-trend-toggle').click();
        assert.equal(await icon.evaluate(el => getComputedStyle(el).borderBottomWidth), '7px');
        await id('home-trend-chart').locator('svg').waitFor();
        const toggle = await box('home-trend-toggle'), chart = await box('home-trend-chart'), holdings = await box('home-holdings');
        assert.ok(chart.y >= toggle.y + toggle.height && holdings.y >= chart.y + chart.height);
        assert.equal(await id('home-competition').count(), 0);
        const context = await box('home-account-context'), hero = await box('home-summary-card');
        assert.ok(context.y + context.height <= hero.y);
        for (const period of ['7d', '30d', '90d', '180d', '360d']) {
          await id(`home-trend-range-${period}`).click();
          await page.waitForFunction(range => window.fixture.transport.equityRequests.some(request => request.range === range), period);
          await id('home-trend-chart').locator('svg').waitFor();
          assert.equal(await id(`home-trend-range-${period}`).getAttribute('aria-selected'), 'true');
          await page.waitForFunction(id => document.querySelector(`[data-testid="${id}"]`).getBoundingClientRect().height >= 43.99, `home-trend-range-${period}`);
          await page.waitForFunction(() => ['7d', '30d', '90d', '180d', '360d'].every(period => {
            const element = document.querySelector(`[data-testid="home-trend-range-${period}"]`);
            const transform = getComputedStyle(element).transform;
            return transform === 'none' || transform === 'matrix(1, 0, 0, 1, 0, 0)';
          }));
          for (const p of ['7d', '30d', '90d', '180d', '360d']) {
            const b = await box(`home-trend-range-${p}`);
            assert.ok(b.x >= 0 && b.x + b.width <= width && b.height >= 43.99, JSON.stringify({ p, b, width, fontScale }));
          }
          const text = await id('home-trend-chart').textContent();
          assert.doesNotMatch(text, /최근 30일 ·|최신 값|선택 값/);
        }
        const svg = id('home-trend-chart').locator('svg');
        await svg.scrollIntoViewIfNeeded();
        const bounds = await svg.boundingBox();
        for (const ratio of [0, 0.5, 1]) {
          await page.mouse.move(bounds.x + 12 + ratio * (bounds.width - 24), bounds.y + bounds.height / 2);
          await id('line-chart-tooltip').waitFor();
          const tip = await box('line-chart-tooltip');
          assert.ok(tip.x >= bounds.x && tip.x + tip.width <= bounds.x + bounds.width + 1);
          assert.ok(tip.y >= bounds.y && tip.y + tip.height <= bounds.y + bounds.height + 1);
          const content = await id('line-chart-tooltip').textContent();
          assert.match(content, /2026-\d{2}-\d{2}/); assert.match(content, /1,234,567,890,123,4\d{2}원/);
          await assertGlyphBounds('line-chart-tooltip');
        }
        await theme.canvas(page, appearance);
        await theme.background(id('line-chart-tooltip'), appearance, 'raised');
        await assertGlyphBounds('home-trend-chart');
        if (fontScale === 1) await page.screenshot({ path: path.join(out, `trend-${mode}-${appearance}-${width}.png`), fullPage: true });
        await page.mouse.move(0, 0);
        await id('home-trend-toggle').click();
        assert.equal(await id('home-trend-chart').count(), 0);
        assert.equal(await icon.evaluate(el => getComputedStyle(el).borderTopWidth), '7px');
        records.push({ screen: 'home', mode, appearance, width, fontScale, periods: 5, tooltipPositions: 3 });
      }
    // Active range request for the outgoing account cannot appear in the incoming account.
    await page.goto(`${base}/?screen=home&header=1&trend=1&mode=season`);
    await id('home-total-asset').waitFor();
    await page.evaluate(() => { window.fixture.transport.trendDelay = 'season-account'; });
    await id('home-trend-toggle').click();
    await id('trading-account-switcher-trigger').click();
    await id('trading-account-switcher-option-general-account').click();
    await id('trading-account-general-summary').waitFor();
    await page.evaluate(() => { window.fixture.transport.trendDelay = null; window.fixture.transport.release(); });
    assert.equal(await id('home-trend-chart').count(), 0);
    await id('home-trend-toggle').click();
    await id('home-trend-chart').locator('svg').waitFor();
    assert.equal(await id('home-trend-range-30d').getAttribute('aria-selected'), 'true');
    }
    if (!process.argv.includes('--home-only')) {
    const sent = () => page.evaluate(() => window.fixture.transport.requests.filter(p => p.startsWith('/assets?')).at(-1)
      ?.split('?')[1]).then(query => Object.fromEntries(new URLSearchParams(query ?? '')));
    /** The latest list request carries all of `wanted` (null: the parameter is absent). */
    const waitSent = (wanted) => page.waitForFunction(wanted => {
      const last = window.fixture.transport.requests.filter(p => p.startsWith('/assets?')).at(-1);
      const query = new URLSearchParams(last?.split('?')[1]);
      return Object.entries(wanted).every(([key, value]) => query.get(key) === value);
    }, wanted);
    const inside = async (name, width) => {
      const b = await box(name);
      assert.ok(b && b.x >= 0 && b.x + b.width <= width + 0.5, `${name} inside ${width}: ${JSON.stringify(b)}`);
      return b;
    };
    const apart = (a, b, label) => assert.ok(a.x + a.width <= b.x + 0.5 || b.x + b.width <= a.x + 0.5
      || a.y + a.height <= b.y + 0.5 || b.y + b.height <= a.y + 0.5, `${label} overlap: ${JSON.stringify([a, b])}`);
    /** Glyphs of one row's name, star and price never touch each other. */
    const rowApart = async (testId, star, price) => {
      const boxes = await page.evaluate(([row, star, price]) => {
        const root = document.querySelector(`[data-testid="${row}"]`);
        const name = root.querySelector(`[data-testid^="market-name-"]`), change = root.querySelector(`[data-testid="${price}"]`);
        const glyphs = el => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect().toJSON(); };
        return [glyphs(name), root.querySelector(`[data-testid="${star}"] svg`).getBoundingClientRect().toJSON(), glyphs(change.parentElement)];
      }, [testId, star, price]);
      apart(boxes[0], boxes[1], `${testId} name/star`); apart(boxes[0], boxes[2], `${testId} name/price`); apart(boxes[1], boxes[2], `${testId} star/price`);
    };
    const pick = async (criterion) => {
      await id('market-sort-dropdown').click();
      await id(`market-sort-${criterion}`).click();
      await page.waitForFunction(() => !document.querySelector('[data-testid="market-sort-menu"]'));
    };
    const rows = () => page.locator('[data-testid^="market-item-"]').evaluateAll(els => els.map(el => el.dataset.testid.replace('market-item-', '')));
    for (const appearance of ['light', 'dark']) for (const width of widths)
      for (const fontScale of [1, 1.5, 2]) for (const financialPreference of ['red_blue', 'green_red']) {
      await page.setViewportSize({ width, height: 844 }); await page.emulateMedia({ colorScheme: appearance });
      await page.goto(`${base}/?screen=market&session=closed&long=1&fontScale=${fontScale}`);
      await id('market-sort-control').waitFor();
      await page.evaluate(preference => window.fixture.appearance.setFinancialPreference(preference), financialPreference);
      assert.equal(await id('market-sort-current').textContent(), '거래대금');
      assert.equal(await id('market-sort-desc').getAttribute('aria-checked'), 'true');
      assert.equal(await page.getByText('새로고침', { exact: true }).count(), 0);
      // The menu: closed until asked for, on screen, over the list without moving it; a tap outside changes nothing.
      assert.equal(await id('market-sort-menu').count(), 0);
      const firstRow = await box('market-item-asset-0'), before = await sent();
      await id('market-sort-dropdown').click();
      await page.waitForFunction(() => Number(getComputedStyle(document.querySelector('[data-testid="market-sort-menu"]') ?? document.body).opacity) === 1
        && document.querySelector('[data-testid="market-sort-menu"]')?.getBoundingClientRect().top > 0);
      assert.equal(await id('market-sort-dropdown').getAttribute('aria-expanded'), 'true');
      const menu = await inside('market-sort-menu', width), trigger = await box('market-sort-dropdown');
      assert.ok(Math.abs(menu.y - trigger.y - trigger.height) <= 1.5, 'the menu opens right under its button');
      assert.deepEqual(await box('market-item-asset-0'), firstRow, 'the list does not move');
      for (const [criterion, label, checked] of [['turnover', '거래대금', 'true'], ['changeRate', '등락률', 'false']]) {
        const option = id(`market-sort-${criterion}`);
        assert.deepEqual([await option.textContent(), await option.getAttribute('aria-checked')], [label, checked]);
        assert.ok((await box(`market-sort-${criterion}`)).height >= 44);
        await assertGlyphBounds(`market-sort-${criterion}`);
      }
      if (financialPreference === 'red_blue' && fontScale !== 1.5) await page.screenshot({ path: path.join(out, `menu-${appearance}-${width}-${fontScale}.png`) });
      await page.mouse.click(8, 836);
      await page.waitForFunction(() => !document.querySelector('[data-testid="market-sort-menu"]'));
      assert.deepEqual([await id('market-sort-current').textContent(), await sent()], ['거래대금', before]);
      for (const [criterion, direction, label] of [['turnover', 'asc', '거래대금'], ['changeRate', 'asc', '등락률'], ['changeRate', 'desc', '등락률'], ['turnover', 'desc', '거래대금']]) {
        await pick(criterion); await id(`market-sort-${direction}`).click();
        await page.waitForFunction(({ criterion, direction }) => window.fixture.transport.requests.some(url => {
          const p = new URL(url, location.origin).searchParams;
          return p.get('sortBy') === criterion && p.get('sortOrder') === direction;
        }), { criterion, direction });
        assert.equal(await id('market-sort-current').textContent(), label);
        assert.equal(await id('market-sort-dropdown').getAttribute('aria-label'), `정렬 기준, ${label}`);
        assert.equal(await id(`market-sort-${direction}`).getAttribute('aria-checked'), 'true');
        assert.equal(await id(`market-sort-${direction === 'asc' ? 'desc' : 'asc'}`).getAttribute('aria-checked'), 'false');
      }
      await assertGlyphBounds('market-sort-control'); await assertGlyphBounds('market-session-summary');
      const asc = await box('market-sort-asc'), desc = await box('market-sort-desc');
      assert.ok(Math.abs(asc.y + asc.height - desc.y) < 0.1, 'direction targets share only a boundary');
      const visualUp = await box('market-sort-asc-triangle'), visualDown = await box('market-sort-desc-triangle');
      assert.ok(Math.abs(visualDown.y - visualUp.y - visualUp.height - 2) < 0.1);
      const filter = await inside('market-favorites-filter', width);
      assert.ok(filter.width >= 44 && filter.height >= 44);
      apart(filter, asc, 'favorites/ascending'); apart(filter, desc, 'favorites/descending');
      apart(await box('market-sort-dropdown'), asc, 'criterion/ascending');
      apart(await box('market-session-summary'), await inside('market-sort-control', width), 'session/sort');
      for (const direction of ['asc', 'desc', 'asc', 'desc']) {
        const button = id(`market-sort-${direction}`), b = await box(`market-sort-${direction}`);
        const visual = await box(`market-sort-${direction}-triangle`);
        assert.equal(visual.width, 10); assert.equal(visual.height, 7);
        assert.equal(b.width, 44); assert.equal(b.height, 24);
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
        await page.mouse.down(); await page.waitForTimeout(130);
        const held = await button.evaluate(el => {
          const s = getComputedStyle(el);
          return { background: s.backgroundColor, border: s.borderTopWidth, transform: s.transform,
            children: el.children.length };
        });
        assert.deepEqual(held, { background: 'rgba(0, 0, 0, 0)', border: '0px', transform: 'none', children: 1 });
        await page.mouse.up();
        assert.equal(await button.getAttribute('aria-checked'), 'true');
      }
      const borderColor = direction => id(`market-sort-${direction}-triangle`).evaluate((el, direction) =>
        getComputedStyle(el)[direction === 'asc' ? 'borderBottomColor' : 'borderTopColor'], direction);
      assert.notEqual(await borderColor('asc'), await borderColor('desc'));
      const originalColors = [await borderColor('asc'), await borderColor('desc')];
      await page.evaluate(preference => window.fixture.appearance.setFinancialPreference(preference === 'red_blue' ? 'green_red' : 'red_blue'), financialPreference);
      assert.deepEqual([await borderColor('asc'), await borderColor('desc')], originalColors, 'sort directions ignore financial colors');
      await page.evaluate(preference => window.fixture.appearance.setFinancialPreference(preference), financialPreference);
      await id('market-sort-asc').focus(); await page.keyboard.press('Enter');
      assert.equal(await id('market-sort-asc').getAttribute('aria-checked'), 'true');
      await id('market-sort-desc').click();

      // 즐겨찾기: a star never opens its row; the filter is asked of the server and keeps the sort.
      await id('market-item-asset-0').waitFor();
      const star = n => id(`market-favorite-asset-${n}`);
      assert.equal(await star(1).getAttribute('aria-pressed'), 'false');
      await star(1).click(); await star(3).click();
      await page.waitForFunction(() => window.fixture.transport.favoriteRequests.length === 2);
      assert.deepEqual([await star(1).getAttribute('aria-pressed'), await star(3).getAttribute('aria-pressed'), await star(0).getAttribute('aria-pressed')], ['true', 'true', 'false']);
      assert.deepEqual(await page.evaluate(() => window.fixture.navigation.calls), []);
      await id('market-favorites-filter').click();
      await waitSent({ favoritesOnly: 'true', sortBy: 'turnover', sortOrder: 'desc', assetType: 'domestic_stock' });
      await page.waitForFunction(() => document.querySelectorAll('[data-testid^="market-item-"]').length === 2);
      assert.deepEqual([await rows(), await id('market-favorites-filter').getAttribute('aria-pressed')], [['asset-1', 'asset-3'], 'true']);
      await pick('changeRate'); await id('market-sort-asc').click();
      await waitSent({ favoritesOnly: 'true', sortBy: 'changeRate', sortOrder: 'asc' });
      await page.waitForFunction(() => document.querySelectorAll('[data-testid^="market-item-"]').length === 2);
      if (financialPreference === 'red_blue' && fontScale !== 1.5) await page.screenshot({ path: path.join(out, `favorites-${appearance}-${width}-${fontScale}.png`) });
      await star(3).click();
      await page.waitForFunction(() => document.querySelectorAll('[data-testid^="market-item-"]').length === 1);
      assert.deepEqual(await page.evaluate(() => window.fixture.transport.favoriteRequests),
        ['PUT /market-favorites/assets/asset-1', 'PUT /market-favorites/assets/asset-3', 'DELETE /market-favorites/assets/asset-3']);
      await id('market-favorites-filter').click();
      await id('market-item-asset-0').waitFor();
      assert.deepEqual([await id('market-favorites-filter').getAttribute('aria-pressed'), await id('market-sort-current').textContent()], ['false', '등락률'], 'the sort stays');
      await pick('turnover'); await id('market-sort-desc').click();

      for (const [assetType, tabId] of [['domestic_stock', 'domestic'], ['us_stock', 'us'], ['crypto', 'crypto']]) {
        await id(`market-tab-${tabId}`).click();
        await page.waitForFunction(type => window.fixture.transport.requests.some(url => new URL(url, location.origin).searchParams.get('assetType') === type), assetType);
        await id('market-item-asset-0').waitFor();
        for (const category of ['domestic', 'us', 'crypto']) {
          assert.equal(await id(`market-tab-${category}`).getAttribute('role'), 'tab');
          assert.equal(await id(`market-tab-${category}`).getAttribute('aria-selected'), String(category === tabId));
          await assertGlyphBounds(`market-tab-${category}`);
        }
        // One sliding thumb marks the selection and settles over the selected tab.
        await page.waitForFunction(tabId => {
          const thumb = document.querySelector('[data-testid="market-tabs-indicator"]').getBoundingClientRect();
          const tab = document.querySelector(`[data-testid="market-tab-${tabId}"]`).getBoundingClientRect();
          return Math.abs(thumb.x + thumb.width / 2 - tab.x - tab.width / 2) < 1.5;
        }, tabId);
        await assertGlyphBounds('market-session-summary');
        await assertGlyphBounds('market-sort-control');
        await assertGlyphBounds('market-item-asset-0');
        await rowApart('market-item-asset-0', 'market-favorite-asset-0', 'market-change-asset-0');
        assert.match(await id('market-session-summary').textContent(), assetType === 'crypto' ? /24시간 거래/ : /휴장 · 거래 종료/);
      }
      assert.equal(await page.getByText(/가격 기준/).count(), 0);
      assert.match(await id('market-session-summary').textContent(), /24시간 거래/);
      if (fontScale === 1) await page.screenshot({ path: path.join(out, `sort-${appearance}-${width}-${financialPreference}.png`) });
      await page.evaluate(() => {
        const q = window.fixture.client.getQueryCache().findAll().find(q => q.queryKey[0] === 'market' && q.queryKey.includes('crypto'));
        window.fixture.firstSortSnapshot = q.state.data.pages[0].sortSnapshot;
      });
      // The rows are virtualized: keep scrolling the list until the next page has rendered.
      for (let i = 0; i < 60 && !(await id('market-item-asset-20').count()); i += 1) {
        await page.mouse.move(width / 2, 700); await page.mouse.wheel(0, 700); await page.waitForTimeout(50);
      }
      await id('market-item-asset-20').waitFor();
      const next = await page.evaluate(() => window.fixture.transport.requests.find(p => p.includes('assetType=crypto') && p.includes('offset=20')));
      assert.equal(new URL(next, base).searchParams.get('sortSnapshot'), await page.evaluate(() => window.fixture.firstSortSnapshot));

      // 선물: its own list, sort control and stars, apart from the same coin's spot.
      await page.mouse.wheel(0, -30000);
      await id('crypto-product-futures').scrollIntoViewIfNeeded(); await id('crypto-product-futures').click();
      await id('futures-market-hype').waitFor();
      await inside('market-sort-control', width); await inside('market-favorites-filter', width);
      await assertGlyphBounds('market-sort-control'); await assertGlyphBounds('futures-list-summary');
      for (const contract of ['btc', 'hype']) {
        await assertGlyphBounds(`futures-market-${contract}`);
        await rowApart(`futures-market-${contract}`, `market-favorite-${contract}`, `futures-change-${contract}`);
      }
      await id('market-favorite-hype').click();
      await page.waitForFunction(() => window.fixture.transport.favoriteRequests.at(-1) === 'PUT /market-favorites/futures/hype');
      await id('market-favorites-filter').click();
      await id('futures-market-btc').waitFor({ state: 'detached' });
      assert.equal(await id('futures-market-hype').count(), 1);
      if (financialPreference === 'red_blue' && fontScale !== 1.5) await page.screenshot({ path: path.join(out, `futures-${appearance}-${width}-${fontScale}.png`) });
      await id('crypto-product-spot').click();
      await waitSent({ assetType: 'crypto', favoritesOnly: 'true' });
      await page.waitForFunction(() => document.querySelectorAll('[data-testid^="market-item-"]').length === 1);
      assert.deepEqual([await rows(), await page.evaluate(() => window.fixture.navigation.calls)], [['asset-1'], []], 'a contract\'s star is no spot star');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      await theme.canvas(page, appearance);
      records.push({ screen: 'market', appearance, width, fontScale, financialPreference, markets: ['domestic_stock', 'us_stock', 'crypto', 'futures'], sorts: 4, favorites: true, pagination: true });
    }
    // Search, sort and the favorites filter together; clearing the search keeps the other two.
    await page.goto(`${base}/?screen=market`);
    await id('market-favorite-asset-2').click();
    await id('market-search-input').fill('0059'); await waitSent({ search: '0059', sortBy: 'turnover' });
    await pick('changeRate'); await id('market-sort-asc').click();
    await waitSent({ search: '0059', sortBy: 'changeRate', sortOrder: 'asc', favoritesOnly: null });
    await id('market-favorites-filter').click();
    await waitSent({ search: '0059', sortBy: 'changeRate', sortOrder: 'asc', favoritesOnly: 'true' });
    await page.waitForFunction(() => document.querySelectorAll('[data-testid^="market-item-"]').length === 1);
    assert.deepEqual(await rows(), ['asset-2']);
    await id('market-search-input').fill('없는종목'); await waitSent({ search: '없는종목', favoritesOnly: 'true' });
    await page.getByText('즐겨찾기한 종목 중 검색 결과가 없습니다.').waitFor();
    await id('market-search-clear').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid^="market-item-"]').length === 1);
    assert.deepEqual([await rows(), await id('market-sort-current').textContent(), await id('market-favorites-filter').getAttribute('aria-pressed')], [['asset-2'], '등락률', 'true']);
    // Korean names are matched by the app's own table; the sort still goes to the server.
    await id('market-favorites-filter').click();
    await id('market-search-input').fill('삼성');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid^="market-item-"]').length > 1);
    await id('market-sort-desc').click();
    await waitSent({ sortBy: 'changeRate', sortOrder: 'desc' });
    }
    assert.deepEqual(errors, []);
    fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ status: 'PASS', records, errors }, null, 2));
    console.log(`PASS ${records.length} Home/Market layouts: five ranges, tooltip bounds, account switching; sort menu, favorites, search, pagination, futures`);
  } finally { await browser.close(); server.close(); }
}
run().catch(e => { console.error(e); process.exitCode = 1; });
