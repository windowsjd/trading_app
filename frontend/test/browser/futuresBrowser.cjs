// Production Futures screen, API, React Query, themed components and focus-scroll.
// Only public transport, account selection, navigation and font-scale are fixtures.
const path = require('node:path'), fs = require('node:fs'), http = require('node:http'), assert = require('node:assert/strict');
const esbuild = require('esbuild'), { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..'), out = process.env.FUTURES_BROWSER_OUTPUT ?? '/tmp/trading-f3-browser';
async function main() {
  fs.mkdirSync(out, { recursive: true });
  await esbuild.build({ entryPoints: [path.join(__dirname, 'futuresFixture.jsx')], outfile: path.join(out, 'bundle.js'), bundle: true, minify: true, platform: 'browser', format: 'iife', nodePaths: [path.join(root,'node_modules')], resolveExtensions: ['.web.tsx','.tsx','.web.ts','.ts','.web.js','.js','.jsx','.json'], mainFields: ['browser','module','main'], define: { global: 'globalThis', 'process.env.NODE_ENV': '"production"', __DEV__: 'false' }, loader: { '.png': 'dataurl' }, plugins: [{ name: 'fixtures', setup(b) {
    b.onResolve({filter:/^react-native$/},() => ({path:path.join(__dirname,'nativeWeb.jsx')}));
    b.onResolve({filter:/^@react-navigation\/(native|elements)$/},() => ({path:path.join(__dirname,'futuresMocks.js')}));
    b.onResolve({filter:/(services\/api\/client|TradingAccountContext|useFuturesOrderBook)$/},() => ({path:path.join(__dirname,'futuresMocks.js')}));
  }}], logLevel:'warning' });
  fs.writeFileSync(path.join(out,'index.html'), '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body,#root{height:100%;margin:0}</style><div id="root"></div><script src="/bundle.js"></script>');
  const server = http.createServer((req,res) => { const file=req.url.startsWith('/bundle.js')?'bundle.js':'index.html'; res.setHeader('Content-Type',file==='bundle.js'?'text/javascript':'text/html'); res.end(fs.readFileSync(path.join(out,file))); }).listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE_PATH,args:['--no-sandbox']}).catch(error=>{server.close();throw error;}); const page=await browser.newPage(); const errors=[],results=[];
  page.on('pageerror', e=>errors.push(e.message)); const base=`http://127.0.0.1:${server.address().port}`;
  await page.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  page.setDefaultTimeout(10000);
  try {
    for (const width of (process.env.FUTURES_BROWSER_WIDTHS??'320,360,390,430').split(',').map(Number)) for (const theme of ['light','dark']) for (const fontScale of [1,2]) for (const kind of ['open','isolated','cross','stale','empty','loading','error']) {
      await page.setViewportSize({width,height:width===320?568:844}); await page.emulateMedia({colorScheme:theme});
      await page.goto(`${base}/?viewport=1&kind=${kind}&fontScale=${fontScale}&account=${theme==='dark'?'B':'A'}`);
      if(kind==='loading'||kind==='error') await page.getByText(kind==='loading'?'선물 정보를 불러오고 있습니다.':'선물 정보를 불러오지 못했습니다.',{exact:true}).waitFor();
      else await page.getByTestId('futures-trade').waitFor();
      await page.evaluate(value=>window.futuresAppearance.setPreference(value),theme);
      await page.waitForFunction(value=>window.futuresAppearance.mode===value,theme);
      await page.waitForTimeout(70);
      // 2026-10-16: 체결·강제청산 기록 moved to 거래내역 > 선물 (recordBrowser futures screen); 2026-12-24: 주문 | 포지션 | 대기 tabs.
      if(kind==='cross') { assert.equal(await page.getByTestId('futures-view-history').count(),0); await page.getByTestId('futures-tab-pending').waitFor(); }
      const checkOverflow=async where=>assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('div,span')].flatMap(el=>{
        const r=el.getBoundingClientRect(),s=getComputedStyle(el); if (!r.width||!r.height) return [];
        // Skip only the invisible zero-sized clips used to measure the side names and the leverage label.
        const measure=el.closest('[data-testid="futures-direction-measure"], [data-testid="futures-trigger-measure"]');
        if(measure && !measure.clientWidth && !measure.clientHeight && getComputedStyle(measure).overflow==='hidden')return [];
        if (r.left < -1 || r.right > innerWidth+1) return [{text:el.textContent.slice(0,80),reason:'box',rect:[r.left,r.right]}];
        if(el.childNodes.length===1 && el.firstChild.nodeType===Node.TEXT_NODE){const ranges=[...el.textContent.matchAll(/\S+/gu)].flatMap(m=>{const range=document.createRange();range.setStart(el.firstChild,m.index);range.setEnd(el.firstChild,m.index+m[0].length);return [...range.getClientRects()];});return ranges.filter(t=>t.left<r.left-1||t.right>r.right+1||(s.overflow==='hidden'&&(t.top<r.top-1||t.bottom>r.bottom+1))).map(t=>({text:el.textContent,reason:'glyph',rect:[t.left,t.right,r.left,r.right]}));}return [];
      })),[],`${width}/${theme}/${fontScale}/${kind} ${where}`);
      await checkOverflow('order');
      const account=theme==='dark'?'B':'A';
      const tab=async name=>{await page.getByTestId(`futures-tab-${name}`).click();await page.waitForTimeout(60);};
      // A cross entry has no liquidation price of its own: the footer says so, never a number.
      if(kind==='cross'){ await page.getByTestId('futures-direction-short').click();
        // A short screen at a large font keeps only the button in the footer (useCompactTradingChrome).
        const liquidation=page.getByTestId('futures-footer-liquidation-value');
        if(width!==320 || fontScale===1) assert.equal(await liquidation.innerText(),'해당 없음'); else assert.equal(await liquidation.count(),0);
        assert.equal(await page.getByTestId('futures-leverage-select').evaluate(el=>[...el.querySelectorAll('*')].every(n=>getComputedStyle(n).textOverflow!=='ellipsis'||n.scrollWidth<=n.clientWidth+1)),true,'the leverage is never cut'); }
      if(['isolated','cross','stale'].includes(kind)){
        await tab('positions'); await page.getByTestId(`futures-position-${account}:position`).waitFor();
        assert.equal(await page.getByTestId('futures-footer').isVisible(),false,'the footer belongs to the 주문 tab');
        await checkOverflow('positions');
        if(kind==='cross') assert.doesNotMatch(await page.getByTestId(`futures-position-${account}:position-liquidation`).innerText(),/\d/);
        if(width===320 && fontScale===2) await page.screenshot({path:path.join(out,`${width}-${theme}-${fontScale}-${kind}-positions.png`)});
        await tab('pending'); await checkOverflow('pending');
        if(kind!=='stale') await tab('order');
      }
      if(kind==='stale'){
        await tab('positions');
        await page.getByTestId(`futures-position-${account}:position-close`).click();
        await page.getByTestId('futures-close-submit').scrollIntoViewIfNeeded();
        assert.notEqual(await page.getByTestId('futures-close-submit').getAttribute('aria-disabled'),'true');
        await page.getByTestId('futures-close-sheet-close').click();
        await page.getByTestId('futures-close-sheet').waitFor({state:'detached'});
        await tab('order');
      }
      if(kind==='open'){
        // $25.50 at Futures Last 102 is 0.25 contracts; leverage comes from its sheet.
        await page.getByTestId('futures-amount').fill('25.5');await page.getByTestId('futures-leverage-select').click();await page.getByTestId('futures-leverage-option-100').click();
      assert.equal(await page.evaluate(()=>window.futuresFixture.requests.length),0);
      await page.getByTestId('futures-leverage-apply').click();
        await page.getByTestId('futures-leverage-sheet').waitFor({state:'detached'});
        await page.getByTestId('futures-submit').click(); await page.getByTestId('order-confirm-submit').click();await page.getByText(/체결 완료/).waitFor();
        const requests=await page.evaluate(()=>window.futuresFixture.requests);assert.equal(requests.length,1);assert.equal(requests[0].body.quantity,'0.25');assert.equal(requests[0].body.leverage,100);
      }
      const label=`${width}-${theme}-${fontScale}-${kind}`; results.push(label);
      if(width===320 && fontScale===2 && ['isolated','cross','stale','open'].includes(kind)) { await page.screenshot({path:path.join(out,label+'.png'),fullPage:true}); await page.evaluate(()=>scrollTo(0,0)); await page.getByTestId('futures-trade').scrollIntoViewIfNeeded(); await page.screenshot({path:path.join(out,label+'-viewport.png')}); }
    }
    for(const mode of ['REDUCE_ONLY','DISABLED']) {
      await page.goto(`${base}/?viewport=1&kind=cross&mode=${mode}`); await page.getByTestId('futures-submit').waitFor();
      await page.getByTestId('futures-tab-positions').click();
      const close=page.getByTestId('futures-position-A:position-close');
      assert.equal((await close.getAttribute('aria-disabled'))==='true',mode==='DISABLED');
      if(mode==='REDUCE_ONLY'){
        await close.click();
        assert.notEqual(await page.getByTestId('futures-close-submit').getAttribute('aria-disabled'),'true');
      }
    }
    await page.setViewportSize({width:320,height:568});
    await page.goto(`${base}/?viewport=1&kind=open`); await page.getByTestId('futures-amount').fill('25.5');
    await page.getByTestId('futures-amount').focus(); await page.setViewportSize({width:320,height:300});
    await page.getByTestId('futures-amount').scrollIntoViewIfNeeded();
    assert.ok(await page.getByTestId('futures-amount').isVisible());
    await page.getByTestId('futures-submit').scrollIntoViewIfNeeded();
    await page.screenshot({path:path.join(out,'320-keyboard-resize.png')});
    await page.getByTestId('futures-submit').click(); await page.getByTestId('order-confirm-submit').click(); await page.getByText(/체결 완료/).waitFor();
    await page.setViewportSize({width:1280,height:900}); await page.goto(`${base}/?viewport=1&kind=cross`); await page.getByTestId('futures-screen').waitFor();
    await page.screenshot({path:path.join(out,'1280-cross.png')});
    await page.goto(`${base}/?viewport=1&kind=isolated`); await page.getByTestId('futures-screen').waitFor();await page.evaluate(()=>window.switchFuturesAccount('B'));await page.getByText('선택한 계정이 변경되었습니다.',{exact:true}).waitFor();
    assert.deepEqual(errors,[]); fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({layouts:results.length,results,errors,keyboard:'Web focus/viewport resize passed; native keyboard not run'},null,2)); console.log(`Futures browser: ${results.length} layouts and mode/account/keyboard-resize flows passed`);
  } finally {await browser.close();await new Promise(resolve=>server.close(resolve));}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
