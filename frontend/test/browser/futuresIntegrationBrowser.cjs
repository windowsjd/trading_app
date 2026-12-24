// Production Market -> Futures navigation, entry form, holdings and pending
// views. Only transport/account/font-scale/native navigation are fixture inputs.
const path=require('node:path'),fs=require('node:fs'),http=require('node:http'),assert=require('node:assert/strict');
const esbuild=require('esbuild'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'../..'),out=process.env.FUTURES_INTEGRATION_BROWSER_OUTPUT??'/tmp/trading-futures-integration-browser';
async function overflow(page){return page.evaluate(()=>[...document.querySelectorAll('div,span,input')].flatMap(el=>{
 const r=el.getBoundingClientRect(),s=getComputedStyle(el);if(!r.width||!r.height)return[];
 // Only what can paint: clip the box to its overflow-clipping ancestors (a press
 // ripple scales far past its button but stays inside the button's clip).
 let left=r.left,right=r.right;
 for(let node=el.parentElement;node;node=node.parentElement){if(getComputedStyle(node).overflowX!=='visible'){const b=node.getBoundingClientRect();left=Math.max(left,b.left);right=Math.min(right,b.right);}}
 if(right>left&&(left < -1 || right > innerWidth+1))return[{text:el.textContent.slice(0,100),reason:'box',rect:[left,right]}];
 if(el.childNodes.length===1&&el.firstChild.nodeType===Node.TEXT_NODE)return [...el.textContent.matchAll(/\S+/gu)].flatMap(m=>{const range=document.createRange();range.setStart(el.firstChild,m.index);range.setEnd(el.firstChild,m.index+m[0].length);return [...range.getClientRects()].filter(t=>t.left<r.left-1||t.right>r.right+1||(s.overflow==='hidden'&&(t.top<r.top-1||t.bottom>r.bottom+1))).map(()=>({text:el.textContent,reason:'glyph'}));});
 return[];
}));}
async function main(){
 fs.mkdirSync(out,{recursive:true});const mocks=path.join(__dirname,'tradingMocks.js');
 await esbuild.build({entryPoints:[path.join(__dirname,'tradingFixture.jsx')],outfile:path.join(out,'bundle.js'),bundle:true,minify:true,platform:'browser',format:'iife',nodePaths:[path.join(root,'node_modules')],resolveExtensions:['.web.tsx','.tsx','.web.ts','.ts','.web.js','.js','.jsx','.json'],mainFields:['browser','module','main'],define:{global:'globalThis','process.env.NODE_ENV':'"production"',__DEV__:'false'},loader:{'.png':'dataurl'},plugins:[{name:'fixtures',setup(b){
 b.onResolve({filter:/^react-native$/},()=>({path:path.join(__dirname,'nativeWeb.jsx')}));
 b.onResolve({filter:/^@react-navigation\/(native|elements)$/},()=>({path:mocks}));
 b.onResolve({filter:/(services\/api\/client|TradingAccountContext|navigationHooks|useAssetTicker|useAssetCandle|useAssetOrderBook|useFuturesOrderBook|useMarketTickers)$/},()=>({path:mocks}));
 }}],logLevel:'warning'});
 const html='<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body,#root{height:100%;margin:0}</style><div id="root"></div><script src="/bundle.js"></script>';
 const server=http.createServer((req,res)=>{res.setHeader('Content-Type',req.url.startsWith('/bundle.js')?'text/javascript':'text/html');res.end(req.url.startsWith('/bundle.js')?fs.readFileSync(path.join(out,'bundle.js')):html);}).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE_PATH,args:['--no-sandbox']}).catch(error=>{server.close();throw error;});let page;
 const base=`http://127.0.0.1:${server.address().port}`,errors=[],results=[];
 try{
 const widths=(process.env.FUTURES_INTEGRATION_WIDTHS??'320,360,390,430').split(',').map(Number);
 for(const width of widths) for(const theme of ['light','dark']) for(const fontScale of [1,2]) for(const scenario of ['market','limit-long','limit-short','holdings','pending-limit','pending-protection','pending-futures-only','pending-spot-only','pending-empty','limit-long-sl-error','limit-long-tp-error','limit-short-sl-error','limit-short-tp-error']){
  // Dispose each owned context, including navigation history and renderer state,
  // so the expanded layout matrix stays inside the same memory budget.
  if(page) await page.close();
  page=await browser.newPage();page.setDefaultTimeout(10000);
  page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  // 대기 on the order screen lists Spot, on the futures screen Futures.
  const futuresPending=scenario==='pending-futures-only';
  const screen=scenario==='market'?'market':scenario.startsWith('limit-')||futuresPending?'futures':'order';
  // 지정가 through the 주문방식 sheet; the next steps start once it has closed.
  const pickLimit=async()=>{await page.getByTestId('order-type-select').click();await page.getByTestId('order-method-limit').click();
   await page.waitForFunction(()=>!document.querySelector('[data-testid="order-method-sheet"]'));};
  await page.setViewportSize({width,height:width===320?568:844});await page.emulateMedia({colorScheme:theme});
  await page.goto(`${base}/?screen=${screen}&asset=SUI&longName=1&plans=enabled&sell=enabled&valuation=1&pending=1&pendingKind=${scenario==='pending-futures-only'?'futures-only':scenario==='pending-spot-only'?'spot-only':scenario==='pending-empty'?'none':'mixed'}&fontScale=${fontScale}&protection=${scenario==='pending-protection'?'holding':'editor'}`);
  await page.waitForFunction(()=>window.tradingAppearance);await page.evaluate(v=>window.tradingAppearance.setPreference(v),theme);
  if(scenario==='market'){
   await page.getByRole('tab',{name:'암호화폐',exact:true}).click();
   assert.equal(await page.getByTestId('crypto-product-spot').getAttribute('aria-selected'),'true');
   await page.getByTestId('crypto-product-futures').click();await page.getByTestId('futures-market-btc').waitFor();
   assert.deepEqual(await overflow(page),[],`${width}/${theme}/${fontScale}/market-selector`);
   // A row opens the contract's detail first (chart, 매도하기/매수하기), as a spot row does.
   await page.getByTestId('futures-market-btc').click({position:{x:24,y:24}});await page.getByTestId('futures-detail-screen').waitFor();
   assert.deepEqual(await overflow(page),[],`${width}/${theme}/${fontScale}/futures-detail`);
   await page.getByTestId('futures-detail-long').click();await page.getByTestId('futures-screen').waitFor();
   assert.equal(await page.evaluate(()=>window.fixture.state.instrumentId),'btc');
  }else if(scenario.endsWith('-error')){
   const long=scenario.startsWith('limit-long'),sl=scenario.includes('-sl-');
   await pickLimit();
   await page.getByRole('tab',{name:long?'롱(Long)':'숏(Short)',exact:true}).click();
   await page.getByTestId('futures-amount').fill('100');await page.getByTestId('futures-limit-price').fill('100');
   await page.getByTestId('futures-limit-tp-sl-button').click();
   const field=sl?'tp-sl-stop-loss':'tp-sl-take-profit';
   await page.getByTestId(field+'-toggle').click();
   await page.getByTestId(field+'-trigger-price').fill('100');
   await page.getByTestId(field+'-ratio-50').click();
   const below=long===sl;
   assert.equal(await page.getByTestId('tp-sl-draft-error').innerText(),`${sl?'손절':'익절'}가는 진입 가격보다 ${below?'낮게':'높게'} 입력해주세요.`);
   assert.equal(await page.getByTestId('tp-sl-submit').getAttribute('aria-disabled'),'true');
   assert.equal(await page.evaluate(()=>window.fixture.state.requests.length),0,'invalid attachment must stop before API transport');
  }else if(scenario.startsWith('limit-')){
   await pickLimit();
   await page.getByRole('tab',{name:scenario==='limit-long'?'롱(Long)':'숏(Short)',exact:true}).click();
   // 증거금 모드 is chosen in the [증거금 · 레버리지] sheet.
   await page.getByTestId('futures-leverage-select').click();
   await page.getByRole('tab',{name:scenario==='limit-long'?'교차(Cross)':'격리(Isolated)',exact:true}).click();
   await page.getByTestId('futures-leverage-option-100').click();
   assert.equal(await page.evaluate(()=>window.fixture.state.requests.length),0);
   await page.getByTestId('futures-leverage-apply').click();
   await page.waitForFunction(()=>!document.querySelector('[data-testid="futures-leverage-sheet"]'));
   // A 16-digit USD amount: the long-number layout of the amount field.
   await page.getByTestId('futures-amount').fill('9999999999999999');
   await page.getByTestId('futures-limit-price').fill('1234567890123456.12345678');
   await page.getByTestId('futures-limit-tp-sl-button').click();
   for(const kind of ['stop-loss','take-profit']){
    const below=(scenario==='limit-long')===(kind==='stop-loss');
    await page.getByTestId(`tp-sl-${kind}-toggle`).click();
    await page.getByTestId(`tp-sl-${kind}-trigger-price`).fill(below?'1234567890123456.12345677':'1234567890123456.12345679');
    await page.getByTestId(`tp-sl-${kind}-ratio-50`).click();
   }
   await page.getByTestId('tp-sl-submit').click();
   await page.getByTestId('tp-sl-drafts').waitFor();
   assert.deepEqual(await overflow(page),[],`${scenario} plans`);
   await page.getByTestId('tp-sl-sheet-close').click();
   await page.getByTestId('tp-sl-sheet').waitFor({state:'detached'});
   assert.equal(await page.getByTestId('futures-limit-tp-sl-button-summary').innerText(),'익절 1건 · 손절 1건');
  }else if(scenario==='holdings'){
   await page.getByTestId('order-tab-holdings').click();
   await page.getByTestId('holding-SUI-tp-sl').click();await page.getByTestId('tp-sl-spot-holding').waitFor();
   assert.equal(await page.getByTestId('order-tab-holdings').getAttribute('aria-selected'),'true');
  }else{
   // Limit orders and legacy protections now share the pending list.
   await page.getByTestId(futuresPending?'futures-tab-pending':'order-tab-pending').click();
   await page.getByTestId('pending-list').waitFor();
   const spot=!['pending-futures-only','pending-empty'].includes(scenario);
   const futures=futuresPending;
   if(scenario==='pending-empty') await page.getByText('대기 중인 주문이 없습니다.',{exact:true}).waitFor();
   else await page.getByText(`대기 ${(spot?2:0)+(futures?2:0)}건`,{exact:true}).waitFor();
   for(const side of ['buy','sell'])assert.equal(await page.getByTestId('pending-item-spot_limit-'+side).count(),spot?1:0);
   assert.equal(await page.getByTestId('pending-item-spot_limit-child').count(),0);
   for(const side of ['long','short'])assert.equal(await page.getByTestId('pending-item-futures_limit-entry-'+side).count(),futures?1:0);
   if(scenario==='pending-protection') await page.getByTestId('pending-protections').waitFor();
   assert.equal(await page.getByTestId('pending-protections').count(),scenario==='pending-protection'?1:0);
   assert.equal(await page.getByText('대기 중인 주문이 없습니다.',{exact:true}).count(),scenario==='pending-empty'?1:0);
   assert.equal(await page.locator('[data-testid^="pending-source-error-"]').count(),0);
  }
  await page.waitForTimeout(60);assert.deepEqual(await overflow(page),[],`${width}/${theme}/${fontScale}/${scenario}`);
  const label=`${width}-${theme}-${fontScale}-${scenario}`;results.push(label);
  if(width===320&&fontScale===2){const target=scenario.endsWith('-error')?'tp-sl-draft-error':scenario.startsWith('limit-')?'futures-limit-submit':scenario==='market'?'futures-screen':scenario==='holdings'?'tp-sl-spot-holding':scenario==='pending-protection'?'pending-protections':'pending-list';await page.getByTestId(target).scrollIntoViewIfNeeded();await page.screenshot({path:path.join(out,label+'.png')});}
 }
 assert.deepEqual(errors,[]);fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({layouts:results.length,results,errors,scope:'RN Web real screens; native IME/device not exercised'},null,2));console.log(`Futures integration browser PASS ${results.length} layouts and Market navigation`);
 }finally{await browser.close();await new Promise(r=>server.close(r));}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
