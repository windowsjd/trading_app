// RN-Web interaction flows of the order screens (2026-12-24 follow-up), beside
// the per-screen render check (orderScreenRevampBrowser.cjs, whose detectors
// and fixture bundler this reuses). With the real OrderScreen / FuturesScreen
// over fixture transport it types and taps through:
// - KRX buy/sell (market, limit) with their footer totals; US fractional
//   shares and LOC; crypto Spot with order-book taps filling the price;
//   futures long/short and the conditional entry;
// - conditional BUY/SELL: the watch price, the post-trigger limit price (typed
//   and from the book), 발동 시 예상 주문금액 / 예상 매도대금 and 감시 중 예약 없음
//   in the footer, a refused draft reading '-';
// - 매도 가능: the server's figure, '-' while unknown and 0 when none, never the
//   holding (ordinary and conditional footers);
// - book fold/unfold, tabs (주문/보유/대기, 포지션) keeping the draft, an asset
//   switch starting a fresh form;
// - the footer pinned with the scroll body ending above it (also scrolled to
//   the end), keyboard (Tab) access to the inputs and the order button, and a
//   keyboard-sized viewport keeping the focused input and the button reachable;
// - 주문 확인 for every method of stock, crypto Spot and Futures orders: nothing
//   sent before the confirm, 취소 keeping the inputs, one order for two presses;
// at 360/light/1x, 320/dark/2x and 430/light/1.5x (long names, long amounts),
// with no clipped/overlapping text or figure broken between its digits.
// Requires external esbuild and Playwright (see README). `ORDER_FLOWS_QUICK=1`
// runs 360/light/1x and 320/dark/2x only; output `ORDER_FLOWS_OUTPUT`.
// RN Web only: no device keyboard, IME, safe area or native fonts.
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { textIssues, brokenFigures, bundle } = require('./orderScreenRevampBrowser.cjs');

const out = process.env.ORDER_FLOWS_OUTPUT ?? '/tmp/trading-order-flows-browser';
const TRADING_FILTER = /(services\/api\/client|TradingAccountContext|navigationHooks|useAssetTicker|useAssetCandle|useAssetOrderBook|useFuturesOrderBook|useMarketTickers)$/;
const FUTURES_FILTER = /(services\/api\/client|TradingAccountContext|useFuturesOrderBook)$/;

async function run() {
  fs.mkdirSync(out, { recursive: true });
  const trading = await bundle('trading', 'tradingFixture.jsx', 'tradingMocks.js', TRADING_FILTER, out);
  const futures = await bundle('futures', 'futuresFixture.jsx', 'futuresMocks.js', FUTURES_FILTER, out);
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], executablePath: process.env.BROWSER_EXECUTABLE_PATH });
  const report = [];
  const configs = [[360, 'light', 1], [320, 'dark', 2], [430, 'light', 1.5]];
  const flows = [];
  // `ORDER_FLOWS_WIDTHS=360,320` runs only those widths (the parts can run side by side).
  const widths = process.env.ORDER_FLOWS_WIDTHS?.split(',').map(Number);
  try {
    for (const [width, appearance, fontScale] of (process.env.ORDER_FLOWS_QUICK === '1' ? configs.slice(0, 2) : configs).filter(([width]) => !widths || widths.includes(width))) {
      const height = 800;
      const page = await browser.newPage({ viewport: { width, height } });
      await page.addInitScript(() => localStorage.setItem('trading-app:appearance', 'system'));
      await page.emulateMedia({ colorScheme: appearance });
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      const tag = `${width}-${appearance}-${fontScale}x`;
      const id = (testId) => page.getByTestId(testId).first();
      const box = (testId) => id(testId).boundingBox();
      const value = async (testId) => (await id(`${testId}-value`).innerText()).replace(/\s+/gu, ' ').trim();
      const count = (testId) => page.getByTestId(testId).count();
      const settle = (ms = 200) => page.waitForTimeout(ms);
      const shot = (name) => page.screenshot({ path: path.join(out, `${name}-${tag}.png`) });
      const open = async (query) => {
        await page.goto(`${trading.base}/?screen=order&viewport=1&fontScale=${fontScale}&side=buy&${query}`);
        await id('order-type-select').waitFor();
        await settle(250);
      };
      const method = async (key) => {
        await id('order-type-select').click();
        // Pressed once it has slid up: scrolling to a moving row would scroll the whole page.
        await id(`order-method-${key}`).waitFor();
        await settle(400);
        await id(`order-method-${key}`).click();
        await page.waitForFunction(() => !document.querySelector('[data-testid="order-method-sheet"]'));
      };
      /** The footer is on screen, full width, and the visible body ends at its top. */
      const footerPinned = async (footerId, bodyId, where) => {
        const footer = await box(footerId);
        assert.ok(footer && footer.y >= 0 && footer.y + footer.height <= height + 1 && footer.width >= width - 2, `${footerId} pinned (${where}) ${JSON.stringify(footer)}`);
        const body = await page.evaluate((bodyId) => document.querySelector(`[data-testid="${bodyId}"]`).getBoundingClientRect().bottom, bodyId);
        assert.ok(body <= footer.y + 1, `${bodyId} ends above the footer (${where}) ${body} > ${footer.y}`);
        return footer;
      };
      /** Scrolled to its end, the body's last content still clears the footer. */
      const endClearsFooter = async (bodyId, footerId, where) => {
        const result = await page.evaluate(({ bodyId, footerId }) => {
          const body = document.querySelector(`[data-testid="${bodyId}"]`);
          const scroller = [body, ...body.querySelectorAll('div')].find((el) => /auto|scroll/u.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1);
          if (scroller) scroller.scrollTop = scroller.scrollHeight;
          const footerTop = document.querySelector(`[data-testid="${footerId}"]`).getBoundingClientRect().top;
          // The lowest drawn glyph or control in the body.
          let lowest = 0;
          for (const el of body.querySelectorAll('input, [role="button"], [role="slider"]')) {
            const r = el.getBoundingClientRect();
            if (r.width && r.height && getComputedStyle(el).visibility !== 'hidden') lowest = Math.max(lowest, r.bottom);
          }
          return { scrolled: !!scroller, lowest, footerTop };
        }, { bodyId, footerId });
        assert.ok(result.lowest <= result.footerTop + 1, `${bodyId}: the last control clears the footer when scrolled to the end (${where}) ${JSON.stringify(result)}`);
        await page.evaluate((bodyId) => {
          const body = document.querySelector(`[data-testid="${bodyId}"]`);
          for (const el of [body, ...body.querySelectorAll('div')]) if (el.scrollTop) el.scrollTop = 0;
        }, bodyId);
      };
      /** Text and figure detectors over the order screen's parts. */
      const record = async (name, scopes, figures = '[data-testid="order-footer"] [data-testid$="-value"]') => {
        const issues = [];
        for (const scope of scopes) issues.push(...await textIssues(page, scope));
        issues.push(...await brokenFigures(page, figures));
        report.push({ flow: `${name}-${tag}`, issues, errors: [...errors] });
        await shot(name);
      };
      const spot = ['trading-header', 'order-tabs', 'asset-trading-columns', 'order-footer'];

      // 1. KRX: market/limit BUY totals, then SELL with the server's sellable quantity.
      {
        const where = `krx ${tag}`;
        await open('krx=1&asset=SAMSUNG&stock=1&holding=12&reserved=4');
        await id('order-quantity-input').fill('2');
        await settle();
        assert.equal(await id('order-footer-total').locator('div').first().innerText(), '예상 결제금액', `market label (${where})`);
        assert.equal(await value('order-footer-total'), '140,140원', `market total (${where})`);
        await method('limit');
        await id('order-limit-price-input').fill('69000');
        await id('order-quantity-input').fill('2');
        await settle();
        assert.equal(await value('order-footer-total'), '138,138원', `limit reservation (${where})`);
        await footerPinned('order-footer', 'order-tab-order-body', where);
        await record('krx-buy-limit', spot);
        await id('asset-detail-sell-button').click();
        await settle();
        assert.equal(await value('order-sell-capacity'), '8주', `sellable 12 − 4 reserved (${where})`);
        await method('market');
        await id('order-quantity-input').fill('3');
        await settle();
        assert.equal(await value('order-footer-total'), '209,790원', `market sell proceeds after fees (${where})`);
        await record('krx-sell-market', spot);
        flows.push(where);
      }

      // 2. 매도 가능: unknown reads '-', none reads 0 — ordinary and conditional footers.
      for (const [query, expected] of [['', '-'], ['&reserved=12', '0주']]) {
        const where = `sellable ${expected} ${tag}`;
        await open(`krx=1&asset=SAMSUNG&stock=1&holding=12&sell=enabled${query}`);
        await id('asset-detail-sell-button').click();
        await settle();
        assert.equal(await value('order-sell-capacity'), expected, `ordinary footer (${where})`);
        assert.notEqual(await value('order-sell-capacity'), '12주', `never the holding (${where})`);
        await method('conditional');
        assert.equal(await value('sell-intent-available'), expected, `conditional footer (${where})`);
        flows.push(where);
      }

      // 3. Conditional BUY (KRX): watch price, then the post-trigger limit price; the estimate and no reservation.
      {
        const where = `krx-conditional-buy ${tag}`;
        await open('krx=1&asset=SAMSUNG&stock=1&holding=12&otherHolding=1&conditional=enabled');
        await method('conditional');
        const empty = await box('order-footer');
        const note = async (testId) => (await id(testId).innerText()).trim();
        assert.deepEqual([await value('conditional-expected-amount'), await note('conditional-reservation')],
          ['-', '감시 중 예약 없음 · 예상 금액은 수수료 제외'], `empty draft (${where})`);
        await id('conditional-trigger-price').fill('69000');
        await id('conditional-size').fill('3');
        await settle();
        assert.equal(await value('conditional-expected-amount'), '207,000원', `quantity × 감시가격 (${where})`);
        assert.match(await id('conditional-expected-notice').innerText(), /감시가격으로 계산했어요/u, `market basis notice (${where})`);
        assert.match(await note('conditional-reservation'), /^감시 중 예약 없음/u, `still no reservation (${where})`);
        // Side by side, the footer keeps its height when the estimate appears (a figure,
        // not a new row). Stacked label · value rows (narrow + large font) may give a long
        // value its own line, as every footer does; it must still leave most of the screen.
        const filled = await box('order-footer');
        const stacked = await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="order-footer"] [data-testid="trading-footer-figures"]')).flexDirection === 'column');
        if (!stacked) assert.ok(Math.abs(filled.height - empty.height) <= 1, `footer height steady (${where}) ${empty.height} → ${filled.height}`);
        else assert.ok(filled.height <= height * 0.5, `stacked footer within half the screen (${where}) ${filled.height}`);
        report.push({ flow: `footer-height-${tag}`, stacked, empty: empty.height, filled: filled.height, issues: [], errors: [] });
        await id('conditional-execution-limit').click();
        await settle();
        assert.equal(await value('conditional-expected-amount'), '-', `no limit price yet (${where})`);
        await id('conditional-limit-price').fill('68500');
        await settle();
        assert.equal(await value('conditional-expected-amount'), '205,500원', `quantity × 지정가격 (${where})`);
        await footerPinned('order-footer', 'order-tab-order-body', where);
        await record('krx-conditional-buy', spot);
        await endClearsFooter('order-tab-order-body', 'order-footer', where);
        // Tabs keep the whole draft (method, both prices, the size).
        await id('order-tab-holdings').click();
        await id('account-holdings').waitFor();
        assert.equal(await id('order-footer').isVisible(), false, `footer hidden on 보유 (${where})`);
        await id('order-tab-pending').click();
        await settle(400);
        assert.equal(await id('order-footer').isVisible(), false, `footer hidden on 대기 (${where})`);
        await id('order-tab-order').click();
        await settle();
        assert.deepEqual([await id('order-type-select-value').innerText(), await id('conditional-trigger-price').inputValue(),
          await id('conditional-limit-price').inputValue(), await id('conditional-size').inputValue()],
        ['조건주문', '69000', '68500', '3'], `draft kept across tabs (${where})`);
        assert.equal(await value('conditional-expected-amount'), '205,500원', `estimate kept (${where})`);
        // A refused draft (whole shares only for a limit execution) shows no amount.
        await id('conditional-size').fill('2.5');
        await settle();
        assert.equal(await value('conditional-expected-amount'), '-', `refused draft (${where})`);
        flows.push(where);
      }

      // 4. Conditional SELL (KRX): 매도 기준가 / limit estimate before fees, from the server's sellable quantity.
      {
        const where = `krx-conditional-sell ${tag}`;
        await open('krx=1&asset=SAMSUNG&stock=1&holding=12&reserved=4&sell=enabled');
        await id('asset-detail-sell-button').click();
        await method('conditional');
        assert.deepEqual([await value('sell-intent-available'), await value('sell-intent-expected-amount'), (await id('sell-intent-reservation').innerText()).trim()],
          ['8주', '-', '감시 중 예약 없음 · 예상 금액은 수수료 차감 전'], `empty setting (${where})`);
        await id('sell-condition-trigger-price').fill('71000');
        await id('sell-condition-quantity').fill('4');
        await settle();
        assert.equal(await value('sell-intent-expected-amount'), '284,000원', `quantity × 매도 기준가 (${where})`);
        assert.match(await id('sell-intent-expected-notice').innerText(), /매도 기준가로 계산했어요/u, `market basis notice (${where})`);
        await id('sell-condition-execution-limit').click();
        await id('sell-condition-limit-price').fill('72000');
        await settle();
        assert.equal(await value('sell-intent-expected-amount'), '288,000원', `quantity × 지정가격 (${where})`);
        await record('krx-conditional-sell', spot);
        await id('sell-condition-quantity').fill('13');
        await settle();
        assert.equal(await value('sell-intent-expected-amount'), '-', `above the holding (${where})`);
        flows.push(where);
      }

      // 5. US: fractional market shares, LOC, and a fractional SELL.
      {
        const where = `us ${tag}`;
        await open('us=1&asset=AAPL&stock=1&holding=5&reserved=0&usOfficial=1&loc=enabled&locSell=enabled');
        await id('order-quantity-input').fill('0.5');
        await settle();
        assert.equal(await value('order-summary-quantity'), '0.5주', `fractional quantity (${where})`);
        assert.match(await value('order-footer-total'), /^\$\d/u, `USD total (${where})`);
        await method('loc');
        await id('order-limit-price-input').fill('250');
        await id('order-quantity-input').fill('2');
        await settle();
        assert.match(await value('order-footer-total'), /^\$\d/u, `LOC total (${where})`);
        await record('us-loc-buy', spot);
        await id('asset-detail-sell-button').click();
        await settle();
        assert.equal(await value('order-sell-capacity'), '5주', `US sellable (${where})`);
        await method('market');
        await id('order-quantity-input').fill('0.25');
        await settle();
        assert.equal(await value('order-summary-quantity'), '0.25주', `fractional SELL (${where})`);
        await record('us-sell-fraction', spot);
        flows.push(where);
      }

      // 6. Crypto Spot: book taps fill the price (limit and both conditional prices), fold/unfold, asset switch.
      {
        const where = `crypto ${tag}`;
        await open('asset=SUI&holding=3&reserved=1&conditional=enabled');
        assert.equal(await count('asset-order-book'), 1, `book shown (${where})`);
        await method('limit');
        const ask = await id('asset-order-book-asks-1').innerText();
        await id('asset-order-book-asks-1').click();
        await settle();
        const filled = await id('order-limit-price-input').inputValue();
        assert.ok(filled && ask.replace(/,/gu, '').includes(filled), `a book row fills the limit price (${where}) ${filled} / ${ask}`);
        await id('order-quantity-input').fill('10');
        await settle();
        await record('crypto-limit-buy', spot);
        // Fold: the book (and its subscription) goes; the form takes the width and keeps its inputs.
        const row = await box('asset-trading-columns');
        await id('asset-order-book-toggle').click();
        await page.waitForFunction(() => !document.querySelector('[data-testid="asset-order-book"]'));
        assert.ok((await box('asset-order-column')).width >= row.width - 2, `folded form full width (${where})`);
        assert.equal(await id('order-quantity-input').inputValue(), '10', `fold keeps the draft (${where})`);
        await id('asset-order-book-toggle').click();
        await id('asset-order-book').waitFor();
        // Conditional: the book fills the watch price, or the limit price once that field is focused.
        await method('conditional');
        await id('asset-order-book-bids-1').click();
        await settle();
        const trigger = await id('conditional-trigger-price').inputValue();
        assert.notEqual(trigger, '', `the book fills the watch price (${where})`);
        await id('conditional-execution-limit').click();
        await id('conditional-limit-price').focus();
        await id('asset-order-book-asks-2').click();
        await settle();
        assert.notEqual(await id('conditional-limit-price').inputValue(), '', `the book fills the post-trigger limit price (${where})`);
        assert.equal(await id('conditional-trigger-price').inputValue(), trigger, `the watch price stays (${where})`);
        await id('conditional-size').fill('100');
        await settle();
        assert.equal(await value('conditional-expected-amount'), '$100', `the principal itself (${where})`);
        assert.match(await id('conditional-expected-notice').innerText(), /입력한 매수 원금/u, `crypto notice (${where})`);
        await record('crypto-conditional-buy', spot);
        await id('asset-detail-sell-button').click();
        await method('market');
        assert.equal(await value('order-sell-capacity'), '2 SUI', `crypto sellable 3 − 1 (${where})`);
        // Another asset starts a fresh form (same account).
        await id('order-quantity-input').fill('1');
        await id('asset-change-pair').click();
        await id('market-item-BNB').click();
        await page.waitForFunction(() => document.querySelector('[data-testid="order-quantity-input"]')?.value === '');
        assert.match(await id('asset-change-pair').innerText(), /BNB/u, `switched to BNB (${where})`);
        assert.equal(await id('order-type-select-value').innerText(), '시장가', `the method starts over (${where})`);
        flows.push(where);
      }

      // 7. Keyboard: Tab reaches the inputs, typing fills them, and Tab then reaches the
      // (now enabled) order button; a focused input stays above the footer.
      {
        const where = `keyboard ${tag}`;
        await open('krx=1&asset=SAMSUNG&stock=1&holding=12');
        await method('limit');
        const focusedId = () => page.evaluate(() => document.activeElement?.closest('[data-testid]')?.dataset.testid ?? null);
        const tabTo = async (target, limit = 40) => {
          const reached = [];
          for (let i = 0; i < limit; i += 1) {
            await page.keyboard.press('Tab');
            const focused = await focusedId();
            if (focused && !reached.includes(focused)) reached.push(focused);
            if (focused === target) return reached;
          }
          assert.fail(`Tab reaches ${target} (${where}) ${JSON.stringify(reached)}`);
        };
        await page.evaluate(() => document.activeElement?.blur());
        // A disabled order button is skipped (nothing typed yet): the inputs come first.
        const before = await tabTo('order-limit-price-input');
        assert.equal(before.includes('order-execute-submit'), false, `no disabled button in the Tab order (${where})`);
        await page.keyboard.type('69000');
        await page.keyboard.press('Tab');
        assert.equal(await focusedId(), 'order-quantity-input', `price then quantity (${where})`);
        await page.keyboard.type('2');
        await settle();
        assert.equal(await id('order-quantity-input').inputValue(), '2', `typed through the keyboard (${where})`);
        assert.equal(await value('order-footer-total'), '138,138원', `typed total (${where})`);
        const after = await tabTo('order-execute-submit');
        assert.ok(after.length > 0, `the enabled order button is reachable from the quantity (${where})`);
        await id('order-quantity-input').focus();
        const field = await box('order-quantity-input'), footer = await box('order-footer');
        assert.ok(field.y + field.height <= footer.y + 1, `the focused input clears the footer (${where})`);
        // A keyboard-sized viewport: the focused input and the button both reachable.
        await page.setViewportSize({ width, height: 420 });
        await id('order-quantity-input').focus();
        await settle(300);
        const small = await box('order-quantity-input'), smallFooter = await box('order-footer'), submit = await box('order-execute-submit');
        assert.ok(small.y >= 0 && small.y + small.height <= smallFooter.y + 1, `focused input visible at 420px (${where}) ${JSON.stringify({ small, smallFooter })}`);
        assert.ok(submit.y + submit.height <= 420 + 1, `order button on screen at 420px (${where})`);
        await record('keyboard-420', spot);
        await page.setViewportSize({ width, height });
        flows.push(where);
      }

      // 8. Futures: long and short entries, the conditional entry's two prices, tabs keeping the draft.
      for (const kind of ['open', 'isolated']) {
        const where = `futures-${kind} ${tag}`;
        await page.goto(`${futures.base}/?viewport=1&fontScale=${fontScale}&kind=${kind}`);
        await id('futures-trade').waitFor();
        await settle(500);
        for (const direction of ['long', 'short']) {
          await id(`futures-direction-${direction}`).click();
          await id('futures-amount').fill('51');
          await settle();
          assert.notEqual(await value('futures-footer-margin'), '-', `${direction}: estimated margin (${where})`);
          const disabled = (await id('futures-submit').getAttribute('aria-disabled')) === 'true';
          if (kind === 'open' && direction === 'short') {
            // The fixture's Mark (9.8e15) is far above Last (102): a new short would open
            // below maintenance, and the form says why instead of a silent disabled button.
            assert.equal(disabled, true, `new short refused (${where})`);
            assert.match(await id('futures-tab-order-body').innerText(), /유지 증거금을 충족하지 못합니다/u, `the reason is shown (${where})`);
          } else assert.equal(disabled, false, `${direction}: submit enabled (${where})`);
        }
        await footerPinned('futures-footer', 'futures-tab-order-body', where);
        await record(`futures-${kind}-short`, ['trading-header', 'futures-tabs', 'futures-trading-columns', 'futures-footer'],
          '[data-testid="futures-footer"] [data-testid$="-value"]');
        await id('futures-tab-positions').click();
        await settle(400);
        assert.equal(await id('futures-footer').isVisible(), false, `footer hidden on 포지션 (${where})`);
        await id('futures-tab-order').click();
        await settle();
        assert.equal(await id('futures-amount').inputValue(), '51', `amount kept across tabs (${where})`);
        if (kind === 'open') {
          await method('conditional');
          await id('futures-conditional-trigger-price').fill('100');
          await id('futures-conditional-execution-limit').click();
          await id('futures-conditional-limit-price').fill('99.5');
          await settle();
          assert.deepEqual([await id('futures-conditional-trigger-price').inputValue(), await id('futures-conditional-limit-price').inputValue()],
            ['100', '99.5'], `both prices typed (${where})`);
          await record('futures-conditional', ['trading-header', 'futures-trading-columns', 'futures-footer'],
            '[data-testid="futures-footer"] [data-testid$="-value"]');
        }
        flows.push(where);
      }

      // 9. 주문 확인 (2026-12-24): the order button only opens the sheet — nothing is sent
      // (not even a quote) until its own button is pressed; 취소 keeps every input; two
      // presses in one frame send one order. Every method of the three order forms.
      {
        const tradingUrl = (query) => `${trading.base}/?screen=order&viewport=1&fontScale=${fontScale}&side=buy&${query}`;
        const futuresUrl = `${futures.base}/?viewport=1&fontScale=${fontScale}&kind=open`;
        const krx = tradingUrl('krx=1&asset=SAMSUNG&stock=1&holding=12&conditional=enabled&sell=enabled&limitSell=enabled&reserved=0');
        const crypto = tradingUrl('asset=SUI&holding=3&reserved=0&conditional=enabled&sell=enabled');
        // [name, url, sell?, method, inputs, submit, the request that places it, expected body]
        const orders = [
          ['krx-market', krx, false, 'market', { 'order-quantity-input': '2' }, 'order-execute-submit', '/orders', { side: 'buy', quantity: '2' }],
          ['krx-limit', krx, false, 'limit', { 'order-limit-price-input': '69000', 'order-quantity-input': '2' }, 'order-execute-submit', '/orders', { side: 'buy', orderType: 'limit', limitPrice: '69000', quantity: '2' }],
          ['krx-conditional', krx, false, 'conditional', { 'conditional-trigger-price': '69000', 'conditional-size': '3' }, 'conditional-submit', '/conditional-buy-orders', { triggerPrice: '69000', executionType: 'market', quantity: '3' }],
          ['krx-sell-limit', krx, true, 'limit', { 'order-limit-price-input': '71000', 'order-quantity-input': '4' }, 'order-execute-submit', '/orders', { side: 'sell', orderType: 'limit', limitPrice: '71000', quantity: '4' }],
          ['crypto-market', crypto, false, 'market', { 'order-quantity-input': '100' }, 'order-execute-submit', '/orders', { side: 'buy', amount: '100' }],
          ['crypto-limit', crypto, false, 'limit', { 'order-limit-price-input': '0.8', 'order-quantity-input': '100' }, 'order-execute-submit', '/orders', { side: 'buy', orderType: 'limit', limitPrice: '0.8', amount: '100' }],
          ['crypto-conditional', crypto, false, 'conditional', { 'conditional-trigger-price': '0.8', 'conditional-size': '100' }, 'conditional-submit', '/conditional-buy-orders', { triggerPrice: '0.8', amount: '100' }],
          ['crypto-sell-conditional', crypto, true, 'conditional', { 'sell-condition-trigger-price': '0.9', 'sell-condition-quantity': '2' }, 'sell-intent-submit', '/conditional-sell-orders', { kind: 'condition', triggerPrice: '0.9', quantity: '2' }],
          ['futures-market', futuresUrl, false, 'market', { 'futures-amount': '51' }, 'futures-submit', '/execute', { operation: 'open', direction: 'long' }],
          ['futures-limit', futuresUrl, false, 'limit', { 'futures-limit-price': '100', 'futures-amount': '51' }, 'futures-limit-submit', '/limit-orders', { direction: 'long', limitPrice: '100' }],
          ['futures-conditional', futuresUrl, false, 'conditional', { 'futures-conditional-trigger-price': '100', 'futures-amount': '51' }, 'futures-conditional-submit', '/conditional-entries', { direction: 'long', triggerPrice: '100' }],
        ];
        const requests = () => page.evaluate(() => (window.fixture?.state ?? window.futuresFixture).requests.map(({ path, body }) => ({ path, body })));
        const sheetGone = () => page.waitForFunction(() => !document.querySelector('[data-testid="order-confirm"]'));
        for (const [name, url, sell, key, inputs, submit, endpoint, expected] of orders) {
          const where = `confirm-${name} ${tag}`;
          await page.goto(url);
          await id('order-type-select').waitFor();
          await settle(300);
          if (sell) { await id('asset-detail-sell-button').click(); await settle(); }
          if (key !== 'market') await method(key);
          for (const [field, text] of Object.entries(inputs)) await id(field).fill(text);
          await settle();
          const label = await id('order-type-select-value').innerText();
          const kept = async () => {
            const typed = {};
            for (const field of Object.keys(inputs)) typed[field] = await id(field).inputValue();
            return { typed, label: await id('order-type-select-value').innerText() };
          };

          // The first press asks; both buttons are on screen; nothing has been sent.
          await id(submit).click();
          await id('order-confirm-submit').waitFor();
          await settle(400);
          const sheet = await box('order-confirm');
          for (const button of ['order-confirm-cancel', 'order-confirm-submit']) {
            const b = await box(button);
            assert.ok(b.x >= 0 && b.x + b.width <= width + 1 && b.y >= 0 && b.y + b.height <= height + 1 && b.height >= 40, `${button} reachable (${where}) ${JSON.stringify(b)}`);
          }
          assert.ok(sheet, `sheet open (${where})`);
          assert.ok((await id('order-confirm-type').innerText()).includes(label), `the chosen method is asked (${where})`);
          assert.deepEqual(await requests(), [], `nothing sent before the confirm (${where})`);
          // The rows scroll under the fixed buttons (large fonts), so each part is read on its own.
          await record(`confirm-${name}`, ['order-confirm-title', 'order-confirm-scroll', 'order-confirm-cancel', 'order-confirm-submit']);

          await id('order-confirm-cancel').click();
          await sheetGone();
          assert.deepEqual(await kept(), { typed: inputs, label }, `취소 keeps the inputs (${where})`);
          assert.deepEqual(await requests(), [], `취소 sends nothing (${where})`);

          // Two presses before a render: one order.
          await id(submit).click();
          await id('order-confirm-submit').waitFor();
          await settle(400);
          await id('order-confirm-submit').evaluate((button) => { button.click(); button.click(); });
          await page.waitForFunction((end) => (window.fixture?.state ?? window.futuresFixture).requests.some((r) => r.path.endsWith(end)), endpoint);
          await sheetGone();
          await settle(400);
          const placed = (await requests()).filter((r) => r.path.endsWith(endpoint));
          assert.equal(placed.length, 1, `one order for repeated presses (${where})`);
          for (const [field, wanted] of Object.entries(expected))
            assert.equal(String(placed[0].body[field]), wanted, `${field} sent as typed (${where})`);
          assert.ok(placed[0].body.idempotencyKey, `idempotency key (${where})`);
          flows.push(where);
        }
      }
      await page.close();
    }
  } finally {
    fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({ flows, report }, null, 2));
    await browser.close();
    trading.server.close();
    futures.server.close();
  }
  const bad = report.filter((entry) => entry.issues.length || entry.errors.length);
  console.log(JSON.stringify({ flows: flows.length, screens: report.length, problems: bad.length, out }, null, 2));
  if (bad.length) console.log(JSON.stringify(bad.slice(0, 30), null, 2));
  process.exit(bad.length ? 1 : 0);
}

run().catch((error) => { console.error(error); process.exit(1); });
