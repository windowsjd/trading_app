// Futures order layout (RN Web, real FuturesScreen): the form left of the
// contract book at every phone width, font scale and theme; the USD amount,
// ratio, leverage and margin-mode sheets; the ladder's width/collapse; and
// the submit button's ink after a refused (409) order; since 2026-10-16 also no
// 선물 지갑 card or header description and the 격리/교차 help copy. Transport, account
// selection and navigation are fixtures (futuresMocks.js); `?viewport=1` gives
// a device-sized root so sheets anchor to the visible bottom like the app.
// Run: NODE_PATH=<playwright+esbuild> BROWSER_EXECUTABLE_PATH=<chromium> node test/browser/futuresOrderLayoutBrowser.cjs
// FUTURES_LAYOUT_QUICK=1 checks 320 and 430 only.
const path = require('node:path'), fs = require('node:fs'), http = require('node:http'), assert = require('node:assert/strict');
const esbuild = require('esbuild'), { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..'), out = process.env.FUTURES_LAYOUT_OUTPUT ?? path.join(require('node:os').tmpdir(), 'futures-order-layout-browser');

/** Words cut by a clipping ancestor or the viewport (scroll containers may hold more). */
function clipped() {
  const hidden = (el) => { for (let n = el; n && n.nodeType === 1; n = n.parentElement) { const s = getComputedStyle(n); if (n.getAttribute('aria-hidden') === 'true' || Number(s.opacity) === 0 || s.visibility === 'hidden' || s.display === 'none') return true; } return false; };
  const problems = [];
  for (const el of document.querySelectorAll('body *')) {
    const texts = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim());
    if (!texts.length || hidden(el)) continue;
    for (const node of texts) for (const match of node.textContent.matchAll(/\S+/gu)) {
      const range = document.createRange(); range.setStart(node, match.index); range.setEnd(node, match.index + match[0].length);
      // A Latin word broken across lines ("(Lon" / "g)") reads as two words.
      // (Huge numbers may wrap at their separators by design.)
      const lines = new Set([...range.getClientRects()].filter((r) => r.width).map((r) => Math.round(r.top)));
      if (lines.size > 1 && /[A-Za-z]{2}/u.test(match[0]) && !/[가-힣]/u.test(match[0])) problems.push({ text: match[0], reason: 'split', at: el.closest('[data-testid]')?.dataset.testid ?? el.tagName });
      for (const r of range.getClientRects()) {
        if (!r.width) continue;
        // Per axis, the first scroll container can bring the word into view: stop there.
        let xScroll = false, yScroll = false;
        const where = (a) => a.closest('[data-testid]')?.dataset.testid ?? a.tagName;
        for (let a = el; a && a !== document.body && !(xScroll && yScroll); a = a.parentElement) {
          const s = getComputedStyle(a), b = a.getBoundingClientRect();
          if (!xScroll) {
            if (['auto', 'scroll'].includes(s.overflowX)) xScroll = true;
            else if (['hidden', 'clip'].includes(s.overflowX) && (r.left < b.left - 1 || r.right > b.right + 1)) problems.push({ text: match[0], reason: 'x-clip', at: where(a) });
          }
          if (!yScroll) {
            if (['auto', 'scroll'].includes(s.overflowY)) yScroll = true;
            else if (['hidden', 'clip'].includes(s.overflowY) && (r.top < b.top - 1 || r.bottom > b.bottom + 1)) problems.push({ text: match[0], reason: 'y-clip', at: where(a) });
          }
        }
        if (!xScroll && (r.left < -1 || r.right > innerWidth + 1)) problems.push({ text: match[0], reason: 'viewport', at: where(el) });
      }
    }
  }
  return problems.slice(0, 10);
}

async function main() {
  fs.mkdirSync(out, { recursive: true });
  await esbuild.build({ entryPoints: [path.join(__dirname, 'futuresFixture.jsx')], outfile: path.join(out, 'bundle.js'), bundle: true, minify: true, platform: 'browser', format: 'iife', nodePaths: [path.join(root, 'node_modules')], resolveExtensions: ['.web.tsx', '.tsx', '.web.ts', '.ts', '.web.js', '.js', '.jsx', '.json'], mainFields: ['browser', 'module', 'main'], define: { global: 'globalThis', 'process.env.NODE_ENV': '"production"', __DEV__: 'false' }, loader: { '.png': 'dataurl' }, plugins: [{ name: 'fixtures', setup(b) {
    b.onResolve({ filter: /^react-native$/ }, () => ({ path: path.join(__dirname, 'nativeWeb.jsx') }));
    b.onResolve({ filter: /^@react-navigation\/(native|elements)$/ }, () => ({ path: path.join(__dirname, 'futuresMocks.js') }));
    b.onResolve({ filter: /(services\/api\/client|TradingAccountContext|useFuturesOrderBook)$/ }, () => ({ path: path.join(__dirname, 'futuresMocks.js') }));
  } }], logLevel: 'warning' });
  fs.writeFileSync(path.join(out, 'index.html'), '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body,#root{height:100%;margin:0}</style><div id="root"></div><script src="/bundle.js"></script>');
  const server = http.createServer((req, res) => { const file = req.url.startsWith('/bundle.js') ? 'bundle.js' : 'index.html'; res.setHeader('Content-Type', file === 'bundle.js' ? 'text/javascript' : 'text/html'); res.end(fs.readFileSync(path.join(out, file))); }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE_PATH, args: ['--no-sandbox'] }).catch((error) => { server.close(); throw error; });
  const page = await browser.newPage(); const errors = [], results = [];
  // This check is about layout: a monotonic Date keeps the fixtures' 1s-old
  // evidence fresh when the host wall clock steps backwards (WSL steps ~2s
  // every ~30s, which briefly fails freshness closed and disables the submit).
  if (process.env.FUTURES_LAYOUT_WALL_CLOCK !== '1') await page.addInitScript(() => {
    const RealDate = Date, base = RealDate.now(), start = performance.now();
    const now = () => Math.round(base + (performance.now() - start));
    class MonotonicDate extends RealDate { constructor(...args) { if (args.length) super(...args); else super(now()); } static now() { return now(); } }
    window.Date = MonotonicDate;
  });
  page.on('pageerror', (e) => errors.push(e.message));
  const base = `http://127.0.0.1:${server.address().port}`;
  await page.route('**/*', (r) => (r.request().url().startsWith(base) ? r.continue() : r.abort()));
  const id = (testId) => page.getByTestId(testId);
  const box = (testId) => id(testId).first().boundingBox();
  const open = async (query, theme) => {
    await page.goto(`${base}/?viewport=1&${query}`); await id('futures-trade').waitFor();
    await page.evaluate((value) => window.futuresAppearance.setPreference(value), theme);
    await page.waitForFunction((value) => window.futuresAppearance.mode === value, theme);
    await page.waitForTimeout(80);
  };
  // The element itself (or its content) receives a tap at its centre.
  const hittable = async (testId) => {
    await id(testId).first().evaluate((el) => el.scrollIntoView({ block: 'center' }));
    // Let any smooth scroll still running settle before the hit test.
    await page.waitForTimeout(120);
    const result = await id(testId).first().evaluate((el) => { const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { ok: !!hit && (el === hit || el.contains(hit)), disabled: el.getAttribute('aria-disabled'), hit: hit?.closest('[data-testid]')?.dataset.testid ?? hit?.tagName, at: new Date().toISOString() }; });
    if (!result.ok) console.error('not hittable', testId, JSON.stringify(result));
    return result.ok;
  };
  const sheetSettled = (testId) => page.waitForFunction((tid) => { const el = document.querySelector(`[data-testid="${tid}"]`); return !el; }, testId);
  page.setDefaultTimeout(10000);
  const tab = async (name) => { await id(`futures-tab-${name}`).click(); await page.waitForTimeout(80); };
  // The chip whose share sized the amount; typing or another leverage clears it.
  const pickedRatios = () => page.evaluate(() => [25, 50, 75, 100].filter((n) => document.querySelector(`[data-testid="futures-ratio-${n}"]`).getAttribute('aria-pressed') === 'true'));
  try {
    // `FUTURES_LAYOUT_WIDTHS=320,360` runs some of the widths (parts can run side by side).
    const widths = process.env.FUTURES_LAYOUT_WIDTHS?.split(',').map(Number) ?? (process.env.FUTURES_LAYOUT_QUICK ? [320, 430] : [320, 360, 390, 430]);
    for (const width of widths) for (const fontScale of [1, 1.5, 2]) for (const theme of ['light', 'dark']) for (const kind of ['open', 'isolated']) {
      const label = `${width}-${fontScale}-${theme}-${kind}`;
      await page.setViewportSize({ width, height: width === 320 ? 568 : 844 }); await page.emulateMedia({ colorScheme: theme });
      await open(`kind=${kind}&fontScale=${fontScale}&account=${theme === 'dark' ? 'B' : 'A'}`, theme);
      // Side by side (2026-12-24): the book takes the left 38%, the form the rest, both on screen.
      const form = await box('futures-trade'), book = await box('futures-price-column');
      assert.ok(form && book && form.width > 80 && book.width > 60, `${label}: both columns laid out`);
      assert.ok(book.x + book.width <= form.x + 1 && form.y < book.y + book.height && book.y < form.y + form.height, `${label}: the book left of the form`);
      assert.ok(Math.abs(book.width / (book.width + form.width) - 0.38) < 0.03, `${label}: 38/62 (${book.width}/${form.width})`);
      assert.ok(form.x + form.width <= width + 1, `${label}: the form stays on screen`);
      // `[격리 · 1x ▾] [주문 유형 ▾]`: one row, or two full rows; the leverage is never cut.
      const margin = await box('futures-leverage-select'), method = await box('order-type-select');
      const beside = margin.x + margin.width <= method.x + 1 && Math.abs(margin.y - method.y) < 1;
      assert.ok(beside || (margin.y + margin.height <= method.y + 1 && Math.abs(margin.width - method.width) < 1), `${label}: trigger row ${JSON.stringify([margin, method])}`);
      if (width === 320 && fontScale === 2) assert.equal(beside, false, `${label}: stacked`);
      assert.ok(await id('futures-leverage-select').evaluate((el) => [...el.querySelectorAll('*')].every((node) =>
        getComputedStyle(node).textOverflow !== 'ellipsis' || node.scrollWidth <= node.clientWidth + 1)), `${label}: whole leverage shown`);
      // Positions and pending orders have their own full-width tabs; the footer stays with 주문.
      await tab('positions');
      const lists = await box('futures-lists'); assert.ok(lists && lists.width > width - 40, `${label}: positions full width`);
      assert.equal(await id('futures-footer').isVisible(), false, `${label}: no order footer over the positions`);
      assert.deepEqual(await page.evaluate(clipped), [], `${label}: clipped positions text`);
      await tab('order');
      // 2026-10-16: no 선물 지갑 summary card and no header description; Last and Mark keep their names.
      assert.equal(await id('futures-wallet').count(), 0, `${label}: no wallet card`);
      assert.equal(await page.getByText(/USD 가상 무기한 계약/).count(), 0, `${label}: no header description`);
      // 2026-11-06: the Last / Mark row over the form is gone (the book keeps the current price).
      assert.deepEqual(await page.locator('[aria-label="현재가 Last"], [aria-label="Mark 가격"], [data-testid="futures-prices"]').count(), 0, `${label}: no price row`);
      assert.equal(await page.getByTestId('futures-order-book-last').count(), 1, `${label}: the book's current price`);
      assert.deepEqual(await page.evaluate(clipped), [], `${label}: clipped text`);
      if (kind === 'open') {
        for (const target of ['futures-amount', 'futures-ratio-25', 'futures-ratio-100', 'futures-leverage-select', 'order-type-select']) assert.ok(await hittable(target), `${label}: ${target} tappable`);
        // A short screen at a large font keeps only the button in the footer (useCompactTradingChrome).
        if (await id('futures-available-collateral-value').count()) assert.equal(await id('futures-available-collateral-value').textContent(), '$9,995');
        else assert.ok(width === 320 && fontScale > 1, `${label}: footer figures shown`);
        await id('futures-ratio-25').click();
        assert.notEqual(await id('futures-amount').inputValue(), '', `${label}: 25% writes an amount`);
        // Enabled by the amount, the submit takes the tap.
        assert.ok(await hittable('futures-submit'), `${label}: futures-submit tappable`);
        // Local collateral preflight: the error in the form over an enabled button,
        // with zero transport calls, even at the narrowest/largest font layout.
        await id('futures-amount').fill('99999999');
        assert.notEqual(await id('futures-submit').getAttribute('aria-disabled'), 'true');
        await id('futures-submit').click(); await id('futures-order-notice').waitFor();
        assert.equal(await id('futures-order-notice').textContent(), '사용 가능한 담보가 부족합니다. 주문 금액이나 레버리지를 조정해주세요.');
        assert.equal(await page.evaluate(() => window.futuresFixture.requests.length), 0);
        assert.equal(await id('order-confirm-submit').count(), 0, `${label}: nothing to confirm for a refused draft`);
        assert.ok(await hittable('futures-order-notice'), `${label}: the error is reachable above the footer`);
        assert.deepEqual(await page.evaluate(clipped), [], `${label}: collateral error is not clipped`);
        if (width === 320 && fontScale === 2) {
          await id('futures-order-notice').scrollIntoViewIfNeeded();
          await page.screenshot({ path: path.join(out, `${label}-local-refusal.png`) });
        }
        await id('futures-amount').fill('51');
        assert.equal(await id('futures-order-notice').count(), 0);
        await id('futures-ratio-100').click();
        assert.equal(await id('futures-collateral-insufficient').count(), 0, `${label}: 100% fits the collateral`);
        assert.deepEqual(await pickedRatios(), [100]);
        const full = await id('futures-amount').inputValue();
        assert.deepEqual(await page.evaluate(clipped), [], `${label}: clipped text with an amount`);
        // Leverage: a preset, then 직접 설정하기.
        // Sheets rise for 280ms: measure the settled sheet, not the motion.
        await id('futures-leverage-select').click(); await id('futures-leverage-option-10').waitFor(); await page.waitForTimeout(350);
        assert.ok(await hittable('futures-leverage-option-100') && await hittable('futures-leverage-input') && await hittable('futures-leverage-slider'), `${label}: leverage rows reachable`);
        assert.deepEqual(await page.evaluate(clipped), [], `${label}: leverage sheet text`);
        if (width === 320 && fontScale === 2) await page.screenshot({ path: path.join(out, `${label}-leverage-sheet.png`) });
        await id('futures-leverage-option-10').click();
        assert.equal(await id('futures-leverage-value').textContent(), '1x');
        assert.equal(await page.evaluate(() => window.futuresFixture.requests.length), 0);
        await id('futures-leverage-apply').click(); await sheetSettled('futures-leverage-sheet');
        assert.equal(await id('futures-leverage-value').textContent(), '10x');
        assert.deepEqual([await id('futures-amount').inputValue(), await pickedRatios()], [full, []], `${label}: at 10x the same amount is no longer 100%`);
        await id('futures-leverage-select').click(); await id('futures-leverage-input').waitFor();
        await page.waitForTimeout(350);
        assert.equal(await id('futures-leverage-input').inputValue(), '10');
        await id('futures-leverage-input').fill('101'); await id('futures-leverage-error').waitFor();
        assert.equal(await id('futures-leverage-apply').getAttribute('aria-disabled'), 'true');
        await id('futures-leverage-input').fill('36');
        await id('futures-leverage-slider').press('ArrowRight');
        assert.equal(await id('futures-leverage-input').inputValue(), '37');
        assert.equal(await id('futures-leverage-value').textContent(), '10x');
        assert.equal(await page.evaluate(() => window.futuresFixture.requests.length), 0);
        assert.ok(await hittable('futures-leverage-apply'), `${label}: 설정하기 reachable`);
        assert.deepEqual(await page.evaluate(clipped), [], `${label}: custom sheet text`);
        if (width === 320 && fontScale === 2) await page.screenshot({ path: path.join(out, `${label}-leverage-custom.png`) });
        await id('futures-leverage-apply').click(); await sheetSettled('futures-leverage-sheet');
        assert.equal(await id('futures-leverage-value').textContent(), '37x');
        // 증거금 모드 is switched in the same sheet; its ⓘ explains the modes only in its own.
        await id('futures-leverage-select').click(); await id('futures-margin-info').waitFor(); await page.waitForTimeout(350);
        assert.equal(await page.getByText(/선물 지갑의 담보를 함께 사용하는/).count(), 0);
        await id('futures-margin-info').click(); await id('futures-margin-info-body').waitFor(); await page.waitForTimeout(350);
        assert.deepEqual((await id('futures-margin-info-body').innerText()).split('\n').filter(Boolean), [
          '격리 (Isolated)', '이 포지션에 사용할 증거금을 따로 정해두는 방식입니다. 다른 교차 포지션과 담보를 공유하지 않습니다.',
          '교차 (Cross)', '여러 교차 포지션이 선물 지갑의 담보를 함께 사용하는 방식입니다. 한 포지션의 손익이 다른 교차 포지션에도 영향을 줄 수 있습니다.',
        ], `${label}: help sheet copy`);
        assert.deepEqual(await page.evaluate(clipped), [], `${label}: help sheet text`);
        if (width === 320 && fontScale === 2) await page.screenshot({ path: path.join(out, `${label}-margin-help.png`) });
        await id('futures-margin-info-sheet-close').click(); await sheetSettled('futures-margin-info-sheet');
        await id('futures-leverage-sheet-close').click(); await sheetSettled('futures-leverage-sheet');
        assert.equal(await id('futures-leverage-value').textContent(), '37x', `${label}: closing keeps the leverage`);
        // Both sides now fit without horizontal scrolling.
        for (const side of ['asks', 'bids']) {
          const fits = await id(`asset-order-book-${side}`).evaluate((el) =>
            [el, ...el.querySelectorAll('div')].every((row) => row.scrollWidth <= row.clientWidth + 1));
          assert.ok(fits, `${label}: ${side} fits the book`);
        }
        await id('futures-order-book-toggle').click(); await page.waitForFunction(() => !document.querySelector('[data-testid="asset-order-book"]'));
        const folded = await box('futures-trade');
        assert.ok(folded.width > width - 40, `${label}: folded, the form takes the whole width`);
        assert.equal(await id('futures-amount').inputValue(), full, `${label}: folding keeps the amount`);
        assert.deepEqual(await page.evaluate(clipped), [], `${label}: folded form text`);
        await id('futures-order-book-toggle').click(); await id('asset-order-book').waitFor();
      } else {
        // Two-way (2026-11-06): the form only enters — on the held short's side it
        // adds to that short; reducing is the card's 포지션 종료 (futuresCloseSheetBrowser).
        await id('futures-direction-short').scrollIntoViewIfNeeded();
        await id('futures-direction-short').click();
        assert.equal(await id('futures-operation-reduce').count(), 0, `${label}: no reduce in the form`);
        assert.equal(await id('futures-amount').getAttribute('aria-label'), '추가 금액 (USD)');
        assert.match(await id('futures-submit').textContent(), /수량 추가/);
        assert.match(await id('futures-position-add-hint').textContent(), /보유 숏 포지션에 추가 · 격리 100x/);
        await id('futures-amount').fill('51');
        // A focused amount keeps the screen on itself (useFocusedInputScroll): done typing.
        await id('futures-amount').evaluate((el) => el.blur());
        assert.ok(await hittable('futures-submit'), `${label}: submit tappable`);
        assert.deepEqual(await page.evaluate(clipped), [], `${label}: add form text`);
      }
      if (fontScale !== 1.5 && (width === 320 || width === 430)) {
        await page.evaluate(() => document.querySelector('[data-testid="futures-screen"]').scrollTo(0, 0));
        await id('futures-trading-columns').scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(out, `${label}.png`) });
      }
      results.push(label);
    }
    // A short keyboard-sized viewport: the amount and the submit stay reachable.
    await page.setViewportSize({ width: 320, height: 300 });
    await open('kind=open&fontScale=1.5', 'light');
    await id('futures-amount').fill('51'); await id('futures-amount').focus();
    assert.ok(await hittable('futures-amount') && await hittable('futures-submit'), 'keyboard-sized viewport');
    await id('futures-amount').fill('99999999'); await id('futures-amount').focus(); await id('futures-submit').click();
    assert.ok(await hittable('futures-submit') && await hittable('futures-order-notice'), 'keyboard-sized viewport with refusal');
    assert.deepEqual(await page.evaluate(clipped), [], 'keyboard-sized viewport with refusal text');
    // The order button after a refused (409) order: no frozen ink, usable again, reason under it.
    await page.setViewportSize({ width: 390, height: 844 });
    const ink = [];
    for (const method of ['market', 'limit']) for (const [query, kind] of [['free=0', 'local'], ['execute=409&executeDelay=60', '409'], ['execute=409&executeDelay=0', '409-immediate']]) {
      const label = `${method}-${kind}`;
      await open(`kind=open&${query}`, 'light');
      if (method === 'limit') { await id('order-type-select').click(); await id('order-method-limit').click(); await page.waitForTimeout(350); await id('futures-limit-price').fill('100'); }
      const submitId = method === 'market' ? 'futures-submit' : 'futures-limit-submit';
      const noticeId = method === 'market' ? 'futures-order-notice' : 'futures-limit-notice';
      await id('futures-amount').fill('51');
      await id(submitId).scrollIntoViewIfNeeded(); await page.waitForTimeout(150);
      const b = await box(submitId);
      await page.mouse.move(b.x + b.width / 3, b.y + b.height / 2); await page.mouse.down(); await page.waitForTimeout(70); await page.mouse.up();
      // The local refusal shows before anything is asked; the server's comes after 주문 확인.
      if (kind !== 'local') await id('order-confirm-submit').click();
      await id(noticeId).waitFor();
      assert.equal(await id(noticeId).textContent(), '사용 가능한 담보가 부족합니다. 주문 금액이나 레버리지를 조정해주세요.');
      assert.ok(await hittable(noticeId), `${label}: the reason is reachable above the footer`);
      assert.equal(await page.evaluate(() => window.futuresFixture.requests.length), kind === 'local' ? 0 : 1);
      await page.waitForTimeout(500);
      const state = await id(submitId).evaluate((submit) => {
        const inkEl = [...submit.querySelectorAll('div')].find((n) => { const s = getComputedStyle(n); return s.position === 'absolute' && s.width === '64px' && s.height === '64px' && s.borderRadius === '32px'; });
        const surface = [...submit.querySelectorAll('div')].find((n) => getComputedStyle(n).transform.startsWith('matrix'));
        return { disabled: submit.getAttribute('aria-disabled'), busy: submit.getAttribute('aria-busy'), inkOpacity: inkEl ? Number(getComputedStyle(inkEl).opacity) : null, transform: surface ? getComputedStyle(surface).transform : null };
      });
      ink.push({ label, ...state });
      assert.equal(state.inkOpacity, 0, `${label}: the ink faded out (${JSON.stringify(state)})`);
      assert.notEqual(state.disabled, 'true', `${label}: the button is enabled again`);
      assert.notEqual(state.busy, 'true', `${label}: loading ended`);
      assert.ok(state.transform === null || state.transform === 'matrix(1, 0, 0, 1, 0, 0)', `${label}: press scale released`);
      assert.equal(await id('futures-retry').count(), 0, `${label}: a refusal is not an unknown result`);
      await page.screenshot({ path: path.join(out, `390-${label}-after.png`) });
    }
    // Live Mark transitions: stale and missing clear the ratio's capacity and
    // disable every ratio control; manual amounts survive recovery.
    const evidence = [];
    for (const mark of ['fresh', 'missing', 'stale']) for (const last of ['fresh', 'missing']) {
      await open(`kind=open&mark=${mark}&last=${last}`, 'light');
      await id('futures-amount').fill('51');
      const disabled = mark !== 'fresh' || last === 'missing';
      for (const ratio of [25, 50, 75, 100]) assert.equal(await id(`futures-ratio-${ratio}`).getAttribute('aria-disabled') === 'true', disabled);
      assert.equal(await id('futures-submit').getAttribute('aria-disabled') === 'true', disabled);
      assert.deepEqual(await pickedRatios(), []);
      // A member's just-missing Mark is being checked; the technical wording waits for a lasting gap (FuturesScreen.test).
      if (mark !== 'fresh') assert.match(await id('futures-ratio-reason').textContent(), /가격을 확인하는 중입니다/);
      await page.evaluate(async () => { window.futuresFixture.options = { freeCollateral: '70', crossBase: '70', liquidationBuffer: '70' }; await window.refreshFuturesFixture(); });
      await page.waitForFunction(() => !document.querySelector('[data-testid="futures-ratio-100"]').disabled);
      assert.equal(await id('futures-amount').inputValue(), '51');
      await id('futures-ratio-100').click();
      assert.equal(await id('futures-amount').inputValue(), '69.58');
      evidence.push({ mark, last, disabled, recovered: true });
    }
    // A lost response asks for the same-request check instead.
    await open('kind=open&execute=network', 'light');
    await id('futures-amount').fill('51'); await id('futures-submit').click(); await id('order-confirm-submit').click(); await id('futures-retry').waitFor();
    assert.match(await id('futures-order-notice').textContent(), /체결을 확인하지 못했습니다/);
    // Record the fonts that actually painted the Korean error, so a headless
    // environment with missing Hangul glyphs cannot masquerade as a font check.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('DOM.enable'); await cdp.send('CSS.enable');
    const { root: documentNode } = await cdp.send('DOM.getDocument');
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: documentNode.nodeId, selector: '[data-testid="futures-order-notice"]' });
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
    if (process.env.FUTURES_LAYOUT_KOREAN_FONT) assert.ok(fonts.some((font) => font.familyName === process.env.FUTURES_LAYOUT_KOREAN_FONT && font.glyphCount > 0), `Korean glyph font: ${JSON.stringify(fonts)}`);
    assert.deepEqual(errors, []);
    fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({ layouts: results.length, results, ink, evidence, fonts, errors, scope: 'RN Web; native Android/iOS rendering, IME and haptics not exercised' }, null, 2));
    console.log(`Futures order layout browser: ${results.length} layouts, sheets, ladder, keyboard-size and 409 ink checks passed`);
  } finally { await browser.close(); await new Promise((resolve) => server.close(resolve)); }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
