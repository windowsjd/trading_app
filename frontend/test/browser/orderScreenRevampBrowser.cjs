// RN-Web render check of the order screens after the 2026-12-24 revamp:
// stock KRX / long values / US, crypto spot (+ long name) and futures
// (no position / isolated / cross) × 320/360/390/430 × light/dark × font 1x/2x.
// Header + 주문|보유|대기 (포지션) tabs + sticky footer, the 38/62 book split and
// its fold, drafts kept across tabs, the footer only on 주문, and no clipped or
// overlapping text, sideways scroll or figure broken between its digits.
// Requires external esbuild and Playwright (see README). `ORDER_REVAMP_QUICK=1`
// runs 360/light/1x and 320/dark/2x only.
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..');
const dir = __dirname;
const out = process.env.ORDER_REVAMP_OUTPUT ?? '/tmp/trading-order-revamp-browser';

async function textIssues(page, testId) {
  return page.evaluate((testId) => {
    const scopes = [...document.querySelectorAll(`[data-testid="${testId}"]`)];
    if (!scopes.length) return [`missing ${testId}`];
    const visible = (el) => {
      for (let node = el; node && node !== document.body; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (node.getAttribute('aria-hidden') === 'true' || parseFloat(style.opacity) < 0.05 || style.visibility === 'hidden' || style.display === 'none') return false;
      }
      return true;
    };
    const issues = [], boxes = [];
    for (const scope of scopes) for (const el of scope.querySelectorAll('div, span')) {
      const own = [...el.childNodes].filter((node) => node.nodeType === 3 && node.textContent.trim());
      if (!own.length || !visible(el)) continue;
      const style = getComputedStyle(el);
      if (style.textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth + 1) issues.push(`ellipsis: ${el.textContent.slice(0, 40)}`);
      for (const node of own) {
        const range = document.createRange();
        for (const match of node.textContent.matchAll(/\S+/gu)) {
          range.setStart(node, match.index); range.setEnd(node, match.index + match[0].length);
          for (const rect of range.getClientRects()) {
            if (!rect.width) continue;
            boxes.push({ text: match[0], left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom });
            for (let parent = el.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
              const ps = getComputedStyle(parent);
              const scrollsX = /auto|scroll/u.test(ps.overflowX), scrollsY = /auto|scroll/u.test(ps.overflowY);
              const box = parent.getBoundingClientRect();
              const cutX = ps.overflowX !== 'visible' && !scrollsX && (rect.right > box.right + 1 || rect.left < box.left - 1);
              const cutY = ps.overflowY !== 'visible' && !scrollsY && (rect.bottom > box.bottom + 1 || rect.top < box.top - 1);
              if (cutX || cutY) { issues.push(`cut: ${match[0]}`); break; }
              if (scrollsX || scrollsY) break;
            }
          }
        }
      }
    }
    for (let i = 0; i < boxes.length; i += 1) for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i], b = boxes[j];
      const x = Math.min(a.right, b.right) - Math.max(a.left, b.left), y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (x > 2 && y > 2) issues.push(`overlap: ${a.text} / ${b.text}`);
    }
    if (document.documentElement.scrollWidth > innerWidth + 1) issues.push(`page scrolls sideways: ${document.documentElement.scrollWidth}`);
    return issues;
  }, testId);
}

/** Figures that must stay on one line (no break between digits). */
async function brokenFigures(page, selector) {
  return page.evaluate((selector) => [...document.querySelectorAll(selector)].flatMap((el) => {
    if (!el.offsetParent || /\s/u.test(el.textContent.trim())) return [];
    const range = document.createRange(); range.selectNodeContents(el);
    const tops = new Set([...range.getClientRects()].filter((r) => r.width).map((r) => Math.round(r.top)));
    return tops.size > 1 ? [`broken: ${el.textContent}`] : [];
  }), selector);
}

async function bundle(name, entry, mocks, filter, outRoot = out) {
  const target = path.join(outRoot, name);
  fs.mkdirSync(target, { recursive: true });
  await esbuild.build({
    entryPoints: [path.join(dir, entry)], outfile: path.join(target, 'bundle.js'), bundle: true, minify: true,
    platform: 'browser', format: 'iife', nodePaths: [path.join(root, 'node_modules')],
    resolveExtensions: ['.web.tsx', '.tsx', '.web.ts', '.ts', '.web.js', '.js', '.jsx', '.json'],
    mainFields: ['browser', 'module', 'main'],
    define: { global: 'globalThis', 'process.env.NODE_ENV': '"production"', __DEV__: 'false' },
    loader: { '.png': 'dataurl' },
    plugins: [{ name: 'boundaries', setup(b) {
      b.onResolve({ filter: /^react-native$/ }, () => ({ path: path.join(dir, 'nativeWeb.jsx') }));
      b.onResolve({ filter: /^@react-navigation\/(native|elements)$/ }, () => ({ path: path.join(dir, mocks) }));
      b.onResolve({ filter }, () => ({ path: path.join(dir, mocks) }));
      b.onResolve({ filter: /CandlestickChartRenderer$/ }, (args) => args.importer.endsWith('rendererProbe.jsx') ? undefined : ({ path: path.join(dir, 'rendererProbe.jsx') }));
    } }],
    logLevel: 'warning',
  });
  fs.writeFileSync(path.join(target, 'index.html'), '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body,#root{height:100%;margin:0}</style><div id="root"></div><script src="/bundle.js"></script>');
  const server = http.createServer((req, res) => {
    const js = req.url.startsWith('/bundle.js');
    res.setHeader('Content-Type', js ? 'text/javascript' : 'text/html');
    res.end(fs.readFileSync(path.join(target, js ? 'bundle.js' : 'index.html')));
  }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

async function run() {
  const trading = await bundle('trading', 'tradingFixture.jsx', 'tradingMocks.js',
    /(services\/api\/client|TradingAccountContext|navigationHooks|useAssetTicker|useAssetCandle|useAssetOrderBook|useFuturesOrderBook|useMarketTickers)$/);
  const futures = await bundle('futures', 'futuresFixture.jsx', 'futuresMocks.js', /(services\/api\/client|TradingAccountContext|useFuturesOrderBook)$/);
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], executablePath: process.env.BROWSER_EXECUTABLE_PATH });
  const report = [];
  const quick = process.env.ORDER_REVAMP_QUICK === '1';
  let selfTested = false;
  const combos = [];
  for (const width of (process.env.ORDER_REVAMP_WIDTHS ?? '320,360,390,430').split(',').map(Number)) for (const appearance of ['light', 'dark']) for (const fontScale of [1, 2]) combos.push([width, appearance, fontScale]);
  const stocks = [
    { name: 'krx', query: 'krx=1&asset=SAMSUNG&stock=1&holding=12&otherHolding=1', method: 'limit', price: '69000', quantity: '2' },
    { name: 'krx-long', query: 'krx=1&asset=SAMSUNG&stock=1&holding=1234&krxPrice=12720000&longName=1&krwBalance=987654321098', method: 'limit', price: '12720000', quantity: '7654' },
    { name: 'us', query: 'us=1&asset=AAPL&stock=1&holding=5', quantity: '2' },
    { name: 'crypto', query: 'asset=SUI&holding=3', method: 'limit', book: true },
    { name: 'crypto-long', query: 'asset=SUI&longName=1', book: true },
  ];
  try {
    for (const [width, appearance, fontScale] of quick ? [[360, 'light', 1], [320, 'dark', 2]] : combos) {
      const page = await browser.newPage({ viewport: { width, height: 800 } });
      await page.addInitScript(() => localStorage.setItem('trading-app:appearance', 'system'));
      await page.emulateMedia({ colorScheme: appearance });
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      const tag = `${width}-${appearance}-${fontScale}x`;
      const box = (id) => page.getByTestId(id).first().boundingBox();
      const shot = (name) => page.screenshot({ path: path.join(out, `${name}-${tag}.png`) });
      const footerCheck = async (id, where) => {
        const f = await box(id);
        assert.ok(f && f.y >= 0 && f.y + f.height <= 800 + 1 && f.width >= width - 2, `${id} pinned at the bottom (${where}) ${JSON.stringify(f)}`);
        return f;
      };
      for (const scenario of stocks) {
        const where = `${scenario.name} ${tag}`;
        await page.goto(`${trading.base}/?screen=order&viewport=1&fontScale=${fontScale}&side=buy&${scenario.query}`);
        await page.getByTestId('order-type-select').waitFor();
        if (scenario.method && scenario.method !== 'market') {
          await page.getByTestId('order-type-select').click();
          await page.getByTestId(`order-method-${scenario.method}`).click();
          await page.waitForTimeout(450);
        }
        if (scenario.price) await page.getByTestId('order-limit-price-input').fill(scenario.price);
        if (scenario.quantity) await page.getByTestId('order-quantity-input').fill(scenario.quantity);
        await page.waitForTimeout(200);
        const footer = await footerCheck('order-footer', where);
        const row = await box('asset-trading-columns');
        const form = await box('asset-order-column');
        if (scenario.book) {
          const book = await box('asset-price-column');
          const ratio = book.width / row.width;
          assert.ok(Math.abs(ratio - 0.38) < 0.03, `book 38% (${where}) ${ratio}`);
          assert.ok(form.x >= book.x + book.width - 1, `form right of the book (${where})`);
          assert.equal(await page.getByTestId('asset-order-book-toggle').count(), 1, `book toggle (${where})`);
        } else {
          assert.equal(await page.getByTestId('asset-order-book-toggle').count(), 0, `no stock book toggle (${where})`);
          assert.ok(form.width >= row.width - 2, `stock form full width (${where})`);
        }
        // The scroll area ends where the footer starts (no content under it).
        const scroller = await page.evaluate(() => {
          const el = document.querySelector('[data-testid="order-tab-order-body"]');
          const r = el.getBoundingClientRect();
          return { bottom: r.bottom };
        });
        assert.ok(scroller.bottom <= footer.y + 1, `body ends above the footer (${where}) ${scroller.bottom} > ${footer.y}`);
        report.push({ shot: `${scenario.name}-order-${tag}`, issues: [
          ...await textIssues(page, 'trading-header'), ...await textIssues(page, 'order-tabs'),
          ...await textIssues(page, 'asset-trading-columns'), ...await textIssues(page, 'order-footer'),
          ...await brokenFigures(page, '[data-testid="order-footer"] [data-testid$="-value"], [data-testid="order-price"]')], errors: [...errors] });
        if (!selfTested && !report.at(-1).issues.length) {
          // Negative controls: the detectors must fire on a forced overflow and a forced digit break.
          await page.evaluate(() => {
            const total = document.querySelector('[data-testid="order-footer-total-value"]');
            total.dataset.saved = total.textContent;
            total.textContent = '999,999,999,999,999,999,999,999원';
            total.style.whiteSpace = 'nowrap';
            total.parentElement.style.overflow = 'hidden';
          });
          const forcedCut = await textIssues(page, 'order-footer');
          assert.ok(forcedCut.some((issue) => /^cut: 999/u.test(issue)), `the detector catches clipped text ${JSON.stringify(forcedCut.slice(0, 3))}`);
          await page.evaluate(() => {
            const total = document.querySelector('[data-testid="order-footer-total-value"]');
            total.style.whiteSpace = '';
            total.style.wordBreak = 'break-all';
            total.style.width = '40px';
          });
          const forcedBreak = await brokenFigures(page, '[data-testid="order-footer-total-value"]');
          assert.ok(forcedBreak.length === 1, `the detector catches a broken figure ${JSON.stringify(forcedBreak)}`);
          selfTested = true;
          await page.reload();
          await page.getByTestId('order-type-select').waitFor();
          if (scenario.method && scenario.method !== 'market') {
            await page.getByTestId('order-type-select').click();
            await page.getByTestId(`order-method-${scenario.method}`).click();
            await page.waitForTimeout(450);
          }
          if (scenario.price) await page.getByTestId('order-limit-price-input').fill(scenario.price);
          if (scenario.quantity) await page.getByTestId('order-quantity-input').fill(scenario.quantity);
          await page.waitForTimeout(200);
        }
        await shot(`${scenario.name}-order`);
        if (scenario.book) {
          await page.getByTestId('asset-order-book-toggle').click();
          await page.waitForTimeout(250);
          const folded = await box('asset-order-column');
          assert.ok(folded.width >= row.width - 2, `folded form full width (${where})`);
          report.push({ shot: `${scenario.name}-folded-${tag}`, issues: await textIssues(page, 'asset-trading-columns'), errors: [...errors] });
          await shot(`${scenario.name}-folded`);
          await page.getByTestId('asset-order-book-toggle').click();
        }
        // 보유
        await page.getByTestId('order-tab-holdings').click();
        await page.getByTestId('account-holdings').waitFor();
        await page.waitForTimeout(250);
        assert.equal(await page.getByTestId('order-footer').isVisible(), false, `footer hidden on 보유 (${where})`);
        const holdings = await box('account-holdings');
        assert.ok(holdings.width >= width - 40, `보유 full width (${where}) ${holdings.width}`);
        report.push({ shot: `${scenario.name}-holdings-${tag}`, issues: [...await textIssues(page, 'order-tab-holdings-body'), ...await textIssues(page, 'trading-header'),
          ...await brokenFigures(page, '[data-testid="order-holding-value"]')], errors: [...errors] });
        await shot(`${scenario.name}-holdings`);
        // 대기
        await page.getByTestId('order-tab-pending').click();
        await page.waitForTimeout(400);
        assert.equal(await page.getByTestId('order-footer').isVisible(), false, `footer hidden on 대기 (${where})`);
        report.push({ shot: `${scenario.name}-pending-${tag}`, issues: await textIssues(page, 'order-tab-pending-body'), errors: [...errors] });
        await shot(`${scenario.name}-pending`);
        // Back on 주문 the draft is kept.
        await page.getByTestId('order-tab-order').click();
        await page.waitForTimeout(150);
        if (scenario.quantity) assert.equal(await page.getByTestId('order-quantity-input').inputValue(), scenario.quantity, `draft kept (${where})`);
      }
      // Futures: isolated + open positions, and a cross account.
      for (const kind of ['open', 'isolated', 'cross']) {
        const where = `futures-${kind} ${tag}`;
        await page.goto(`${futures.base}/?viewport=1&fontScale=${fontScale}&kind=${kind}`);
        await page.getByTestId('futures-trade').waitFor();
        await page.waitForTimeout(500);
        await footerCheck('futures-footer', where);
        const row = await box('futures-trading-columns');
        const book = await box('futures-price-column');
        const ratio = book.width / row.width;
        assert.ok(Math.abs(ratio - 0.38) < 0.03, `futures book 38% (${where}) ${ratio}`);
        const trigger = await box('futures-margin-leverage-row');
        report.push({ shot: `futures-${kind}-order-${tag}`, triggerHeight: trigger?.height, issues: [
          ...await textIssues(page, 'trading-header'), ...await textIssues(page, 'futures-tabs'),
          ...await textIssues(page, 'futures-trading-columns'), ...await textIssues(page, 'futures-footer'),
          ...await brokenFigures(page, '[data-testid="futures-footer"] [data-testid$="-value"]')], errors: [...errors] });
        await shot(`futures-${kind}-order`);
        await page.getByTestId('futures-order-book-toggle').click();
        await page.waitForTimeout(250);
        const folded = await box('futures-trade');
        assert.ok(folded.width >= row.width - 2, `futures folded full width (${where})`);
        report.push({ shot: `futures-${kind}-folded-${tag}`, issues: await textIssues(page, 'futures-trading-columns'), errors: [...errors] });
        await shot(`futures-${kind}-folded`);
        await page.getByTestId('futures-order-book-toggle').click();
        await page.getByTestId('futures-tab-positions').click();
        await page.waitForTimeout(400);
        assert.equal(await page.getByTestId('futures-footer').isVisible(), false, `futures footer hidden on 포지션 (${where})`);
        report.push({ shot: `futures-${kind}-positions-${tag}`, issues: await textIssues(page, 'futures-tab-positions-body'), errors: [...errors] });
        await shot(`futures-${kind}-positions`);
        await page.getByTestId('futures-tab-pending').click();
        await page.waitForTimeout(400);
        report.push({ shot: `futures-${kind}-pending-${tag}`, issues: await textIssues(page, 'futures-tab-pending-body'), errors: [...errors] });
        await shot(`futures-${kind}-pending`);
      }
      // Unified margin/leverage sheet.
      await page.getByTestId('futures-tab-order').click();
      await page.getByTestId('futures-leverage-select').click();
      await page.waitForTimeout(500);
      await shot('futures-leverage-sheet');
      await page.close();
    }
  } finally {
    fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
    await browser.close();
    trading.server.close();
    futures.server.close();
  }
  const bad = report.filter((entry) => entry.issues.length || entry.errors.length);
  assert.equal(selfTested, true, 'the negative controls ran');
  console.log(JSON.stringify({ screens: report.length, problems: bad.length, detectorSelfTest: selfTested, out }, null, 2));
  if (bad.length) console.log(JSON.stringify(bad.slice(0, 30), null, 2));
  process.exit(bad.length ? 1 : 0);
}

// orderFlowsBrowser.cjs reuses the detectors and the fixture bundler.
module.exports = { textIssues, brokenFigures, bundle };
if (require.main === module) run().catch((error) => { console.error(error); process.exit(1); });
