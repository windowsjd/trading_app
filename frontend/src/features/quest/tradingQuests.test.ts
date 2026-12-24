import assert from 'node:assert/strict';
import { test } from 'node:test';
import { questProgress, questPayload, questProgressInProgress } from '../../../test/questFixtures.ts';
import { BEGINNER_QUEST_KEYS, canStartQuest, parseBeginnerQuests } from './questProgress.ts';
import { startGuideSession, followGuideFocus, claimGuideCommand, settleGuideVerification, observeGuideProgress, resolveGuideView, guideStepTab } from './questGuideModel.ts';
import { TRADING_GUIDE_STEPS } from './tradingGuideSteps.ts';
import { QUEST_CARDS } from './questContent.ts';
const account='beginner-1';
const spot={kind:'spot' as const,accountId:account,assetId:'crypto-1',assetType:'crypto',side:'buy',orderType:'market',orderId:'new-fill',summary:'실제 체결'};
// A pending quest follows the order; a completed one (다시하기) starts only while
// its practice is open: QUEST 01·02 (funding) always, QUEST 03 during QUEST
// 04·05 (a practice holding may be bought again), everything after all ten.
const startable:Record<number,string>={0:'TFFFFFFFFF',1:'TTFFFFFFFF',2:'TTTFFFFFFF',3:'TTTTFFFFFF',4:'TTTFTFFFFF',
  5:'TTFFFTFFFF',6:'TTFFFFTTTT',7:'TTFFFFFTTT',10:'TTTTTTTTTT'};
for(const [count,expected] of Object.entries(startable))test(`foundation ${count}: the current practice starts; a passed practice waits for all ten`,()=>{
  const progress=questProgress(Number(count));
  assert.equal(BEGINNER_QUEST_KEYS.map(key=>canStartQuest(key,progress)?'T':'F').join(''),expected);
});
test('advanced quests are independent, including Short before Long and US before KR',()=>{
  const payload=questPayload(6);const done=questPayload(10);
  payload.quests[7]=done.quests[7];payload.quests[9]=done.quests[9];
  const progress=parseBeginnerQuests(payload,account);
  for(const key of ['krStock','usStock','futuresLong','futuresShort'] as const)assert.equal(canStartQuest(key,progress),true);
  // As the server reports it, the completed US and Short practices close
  // (다시하기 waits for every quest) while the pending two still start.
  const staged={...progress,learningPermissions:{...progress.learningPermissions,usStockMarketBuy:false,futuresShortOpen:false}};
  for(const key of ['krStock','futuresLong'] as const)assert.equal(canStartQuest(key,staged),true);
  for(const key of ['usStock','futuresShort'] as const)assert.equal(canStartQuest(key,staged),false);
  // The legacy key keeps its QUEST 06 meaning for deployed apps; the staged
  // permissions are what the server enforces.
  assert.equal(progress.learningAccess.allTrading,true);
  assert.equal(progress.learningPermissions.allTrading,false);
});
test('a click/quote/old progress never replaces committed fill plus holdings review',()=>{
  const session=startGuideSession(1,account,'marketBuy',questProgress(2))!;
  assert.equal(session.phase,'guiding');
  assert.equal(claimGuideCommand(session,account,{...spot,accountId:'foreign'}).claimed,false);
  assert.equal(claimGuideCommand(session,account,{...spot,orderType:'limit'}).claimed,false);
  const fill=claimGuideCommand(session,account,spot).session!;
  assert.equal(fill.step,7);assert.equal(fill.phase,'guiding');assert.equal(fill.orderId,'new-fill');
  assert.equal(settleGuideVerification({...fill,phase:'verifying'},questProgress(2)).phase,'unconfirmed');
  assert.equal(settleGuideVerification({...fill,phase:'verifying'},questProgress(3)).phase,'celebrating');
});
// Holdings (with TP/SL and limit review) are listed under the order form only.
const orderForm=(patch={})=>({screen:'order' as const,accountId:account,assetId:'crypto-1',assetType:'crypto',side:'buy' as const,orderType:'market' as const,...patch});
test('holdings Next requires the matching account and asset valuation to be visible',()=>{
  const session=claimGuideCommand(startGuideSession(1,account,'marketBuy',questProgress(2)),account,spot).session!;
  for(const visible of [false,true]) {
    const view=resolveGuideView(session,'order',{wallet:null,fx:null,transfer:null,practice:{order:orderForm(),holdings:{screen:'holdings',accountId:account,assetId:'crypto-1',holdingsVisible:visible}}});
    assert.equal(view.kind,'spotlight');if(view.kind==='spotlight'){assert.equal(view.card.next,visible?'enabled':'disabled');assert.deepEqual(view.targets,['asset-holdings']);}
  }
  // The detail screen no longer has holdings: nothing is pointed at there.
  const detail=resolveGuideView(session,'asset',{wallet:null,fx:null,transfer:null,practice:{asset:{screen:'asset',accountId:account,assetId:'crypto-1',assetType:'crypto'},holdings:{screen:'holdings',accountId:account,assetId:'crypto-1',holdingsVisible:true}}});
  assert.equal(detail.kind,'none');
});
test('review steps below the order form ignore the form side/type check',()=>{
  const session=claimGuideCommand(startGuideSession(1,account,'marketBuy',questProgress(2)),account,spot).session!;
  const view=resolveGuideView(session,'order',{wallet:null,fx:null,transfer:null,practice:{order:orderForm({side:'sell',orderType:'limit'}),holdings:{screen:'holdings',accountId:account,assetId:'crypto-1',holdingsVisible:true}}});
  assert.equal(view.kind,'spotlight');if(view.kind==='spotlight')assert.deepEqual(view.targets,['asset-holdings']);
});
test('marketSell: 매도하기 on the detail, then holdings and the sell form on the order screen',()=>{
  const session=startGuideSession(5,account,'marketSell',questProgress(4))!;
  assert.equal(session.step,0);
  const sell=resolveGuideView(session,'asset',{wallet:null,fx:null,transfer:null,practice:{asset:{screen:'asset',accountId:account,assetId:'crypto-1',assetType:'crypto'}}});
  assert.equal(sell.kind,'spotlight');if(sell.kind==='spotlight')assert.deepEqual(sell.targets,['asset-sell']);
  const atOrder=followGuideFocus(session,'order');
  assert.equal(atOrder.step,1,'arriving at the order screen reviews holdings first');
  const facts=(visible:boolean)=>({wallet:null,fx:null,transfer:null,practice:{order:orderForm({side:'sell'}),holdings:{screen:'holdings' as const,accountId:account,assetId:session.assetId,holdingsVisible:visible}}});
  const prepare=resolveGuideView(atOrder,'order',facts(false));
  assert.equal(prepare.kind,'message');if(prepare.kind==='message')assert.equal(prepare.card.title,'실습 수량 준비');
  const holdings=resolveGuideView(atOrder,'order',facts(true));
  assert.equal(holdings.kind,'spotlight');if(holdings.kind==='spotlight')assert.deepEqual(holdings.targets,['asset-holdings']);
  assert.equal(followGuideFocus({...atOrder,step:3},'order').step,3);
});
test('protection: the practiced holding’s 익절/손절 설정 on 보유, then its sheet editor and 등록하기',()=>{
  const session=startGuideSession(6,account,'protection',questProgress(3))!;
  assert.equal(followGuideFocus(session,'order').step,0);
  const holdings={screen:'holdings' as const,accountId:account,assetId:session.assetId,holdingsVisible:true};
  const facts=(order:Record<string,unknown>,protection:Record<string,unknown>|null=null,visible=true)=>({wallet:null,fx:null,transfer:null,
    practice:{order:orderForm({assetId:session.assetId,side:'sell',...order}),holdings:{...holdings,holdingsVisible:visible},...(protection?{protection:{screen:'protection' as const,accountId:account,assetId:session.assetId,...protection}}:{})}});
  // 손절가/익절가 is no 주문방식: the guide points at the holding card’s button, whatever the form shows.
  for(const order of [{orderType:'market'},{orderType:'market',methodSheetOpen:true},{side:'buy',orderType:'market'},{orderType:'market',blocked:true}]){
    const view=resolveGuideView(session,'order',facts(order));
    assert.equal(view.kind,'spotlight');
    if(view.kind==='spotlight'){assert.deepEqual(view.targets,['asset-protection']);assert.match(view.card.body,/보유 탭의 현재 종목에서 익절\/손절 설정을 눌러/);assert.equal(view.card.next??null,null,'pressing the button moves on, not 다음');}
  }
  // The holdings are on 보유 (2026-12-24): from 주문 the guide points at that tab first.
  const onOrder=resolveGuideView(session,'order',facts({orderType:'market',tab:'order'}));
  assert.equal(onOrder.kind==='spotlight'&&onOrder.targets.join(),'order-tab-holdings');
  if(onOrder.kind==='spotlight')assert.match(onOrder.card.body,/위쪽의 보유 탭을 눌러 주세요/);
  const onHoldings=resolveGuideView(session,'order',facts({orderType:'market',tab:'holdings'}));
  assert.equal(onHoldings.kind==='spotlight'&&onHoldings.targets.join(),'asset-protection');
  // The open sheet mounts the editor: its readiness gates 다음, then 등록하기.
  for(const ready of [false,true]){
    const editor=resolveGuideView(session,'order',facts({orderType:'market'},{protectionEditing:true,tpSlReady:ready}));
    assert.equal(editor.kind,'spotlight');
    if(editor.kind==='spotlight'){assert.deepEqual(editor.targets,['protection-editor']);assert.equal(editor.card.next,ready?'enabled':'disabled');}
  }
  const submit=resolveGuideView({...session,step:2},'order',facts({orderType:'market'},{protectionEditing:true,tpSlReady:true}));
  if(submit.kind==='spotlight'){assert.deepEqual(submit.targets,['protection-submit']);assert.match(submit.card.body,/등록하기를 눌러/);}else assert.fail('등록하기 is pointed at');
  // Without a visible holding there is no card to press: prepare the practice quantity first.
  const prepare=resolveGuideView(session,'order',facts({orderType:'market'},null,false));
  assert.equal(prepare.kind,'message');if(prepare.kind==='message')assert.equal(prepare.card.title,'실습 수량 준비');
  // The sheet’s own gate (not the form’s) stops the practice.
  const blocked=resolveGuideView(session,'order',facts({orderType:'market'},{protectionEditing:true,tpSlReady:false,blocked:true}));
  assert.equal(blocked.kind,'message');if(blocked.kind==='message')assert.equal(blocked.card.title,'거래 가능 상태 확인');
  // One stop-loss or take-profit is a registration; another asset is not this practice.
  const command={kind:'protection' as const,accountId:account,assetId:session.assetId!,summary:'등록'};
  assert.equal(claimGuideCommand(session,account,command).session?.phase,'verifying');
  assert.equal(claimGuideCommand(session,account,{...command,assetId:'other'}).claimed,false);
});
test('navigation updates preserve an already advanced order step',()=>{
  const session=startGuideSession(1,account,'marketBuy',questProgress(2))!;
  assert.equal(followGuideFocus({...session,step:5},'order').step,5);
  assert.equal(followGuideFocus(session,'order').step,3);
});
test('limit registration waits for terminal result review and survives reconnect',()=>{
  const payload=questPayload(5);payload.quests[5]=questPayload(6).quests[5];
  payload.quests[5].status='in_progress';payload.quests[5].completedStepCount=1;payload.quests[5].steps[1]={stepId:'limit_result_reviewed',completed:false,completedAt:null,referenceId:null};payload.practice.limitAssetId='crypto-1';
  const session=startGuideSession(2,account,'limitBuy',parseBeginnerQuests(payload,account))!;
  assert.equal(session.step,7);assert.equal(session.orderId,'limitBuy-ref');
  const view=resolveGuideView(session,'order',{wallet:null,fx:null,transfer:null,practice:{order:orderForm(),limitReview:{screen:'limitReview',accountId:account,orderResolved:false}}});
  assert.equal(view.kind,'spotlight');if(view.kind==='spotlight'){assert.equal(view.card.next,'disabled');assert.deepEqual(view.targets,['limit-review']);}
});
test('futures requires leverage, direction and manual full close of the same lifetime',()=>{
  const session=startGuideSession(3,account,'futuresShort',questProgress(6))!;
  const command={kind:'futures' as const,accountId:account,positionId:'lifetime-1',direction:'short',operation:'open',leverage:2,quantityAfter:'1.00000000',summary:'체결'};
  assert.equal(claimGuideCommand(session,account,{...command,leverage:1}).claimed,false);
  assert.equal(claimGuideCommand(session,account,{...command,direction:'long'}).claimed,false);
  const opened=claimGuideCommand(session,account,command).session!;
  for(const patch of [{operation:'reduce',quantityAfter:'0.5'},{operation:'close',quantityAfter:'0',positionId:'foreign'},{operation:'liquidation',quantityAfter:'0'}])assert.equal(claimGuideCommand(opened,account,{...command,...patch}).claimed,false);
  assert.equal(claimGuideCommand(opened,account,{...command,operation:'close',quantityAfter:'0'}).session?.phase,'verifying');
});
test('futures leverage step: the spotlight follows the leverage sheets, then 다음 needs more than 1x',()=>{
  const session={...startGuideSession(3,account,'futuresLong',questProgress(6))!,step:3};
  assert.equal(TRADING_GUIDE_STEPS.futuresLong[3].target,'futures-margin');
  const view=(form:Record<string,unknown>)=>resolveGuideView(session,'futures',{wallet:null,fx:null,transfer:null,
    practice:{futures:{screen:'futures' as const,accountId:account,direction:'long',marginMode:'isolated',leverage:1,...form}}});
  // One row (2x), so the card is placed beside it and never covers the choice.
  const list=view({leverageSheet:'list'});
  if(list.kind==='spotlight'){assert.deepEqual(list.targets,['futures-leverage-suggested']);assert.equal(list.card.next,null);assert.match(list.card.body,/1배보다 높은 레버리지/);assert.equal(list.card.stepLabel,'4/6');}else assert.fail('the 2x row is pointed at');
  // 직접 설정하기 (input, slider, 설정하기): the guide steps aside until it closes.
  assert.equal(view({leverageSheet:'custom',leverage:2}).kind,'none');
  for(const [leverage,next] of [[1,'disabled'],[2,'enabled']] as const){
    const closed=view({leverage});
    if(closed.kind==='spotlight'){assert.deepEqual(closed.targets,['futures-margin']);assert.equal(closed.card.next,next);}else assert.fail('the controls are pointed at');
  }
});
test('futures close step: the card is pointed at, and the guide steps aside while a position sheet is open',()=>{
  const session={...startGuideSession(3,account,'futuresLong',questProgress(6))!,step:5,positionId:'lifetime-1'};
  const view=(form:Record<string,unknown>)=>resolveGuideView(session,'futures',{wallet:null,fx:null,transfer:null,
    practice:{futures:{screen:'futures' as const,accountId:account,direction:'long',marginMode:'isolated',leverage:2,positionId:'lifetime-1',...form}}});
  const card=view({});
  if(card.kind==='spotlight'){assert.deepEqual(card.targets,['futures-position']);assert.match(card.card.body,/포지션 탭에서 같은 포지션의 미실현손익과 청산가격을 확인해 주세요\. 포지션 종료를 누르고, 열린 화면에서 100%로 포지션 종료를 실행해 주세요/);assert.doesNotMatch(card.card.body,/전량 종료를 선택/);}
  else assert.fail('the position card is pointed at');
  // 포지션 종료 (or 손절가/익절가) over the screen is the user's: no card covers its controls.
  assert.equal(view({positionSheetOpen:true}).kind,'none');
  assert.equal(view({positionSheetOpen:false}).kind,'spotlight');
  // The order screen's tabs (2026-12-24): the position is listed on 포지션; from
  // 주문 the guide points at that tab first, then at the same card there.
  const onOrder=view({tab:'order'});
  assert.equal(onOrder.kind,'spotlight');
  if(onOrder.kind==='spotlight'){assert.deepEqual(onOrder.targets,['futures-tab-positions']);assert.match(onOrder.card.body,/위쪽의 포지션 탭을 눌러 주세요/);assert.equal(onOrder.card.stepLabel,'6/'+TRADING_GUIDE_STEPS.futuresLong.length);}
  const onPositions=view({tab:'positions'});
  assert.equal(onPositions.kind==='spotlight'&&onPositions.targets.join(),'futures-position');
  // A step drawn on 주문 (the amount and 진입) points back at 주문 from 포지션.
  const amount=resolveGuideView({...session,step:TRADING_GUIDE_STEPS.futuresLong.findIndex(s=>s.target==='futures-submit')},'futures',{wallet:null,fx:null,transfer:null,
    practice:{futures:{screen:'futures' as const,accountId:account,direction:'long',marginMode:'isolated',leverage:2,tab:'positions'}}});
  assert.equal(amount.kind==='spotlight'&&amount.targets.join(),'futures-tab-order');
});
test('trading steps live on one tab each: holdings on 보유, positions on 포지션, the form on 주문, the header on none',()=>{
  assert.equal(guideStepTab('order','asset-protection'),'holdings');
  assert.equal(guideStepTab('order','asset-holdings'),'holdings');
  assert.equal(guideStepTab('order','order-quantity'),'order');
  assert.equal(guideStepTab('order','limit-review'),'order');
  assert.equal(guideStepTab('futures','futures-position'),'positions');
  for(const target of ['futures-funding','futures-direction','futures-margin','futures-amount','futures-ratio','futures-submit'])assert.equal(guideStepTab('futures',target),'order',target);
  // The fixed header (종목 바꾸기) is on every tab.
  assert.equal(guideStepTab('futures','futures-instrument'),null);
  assert.equal(guideStepTab('market','order-quantity'),null);
});
// Two-way positions (2026-11-06): a contract holds its LONG and SHORT apart and
// a same-direction entry adds to the open one. The guide says so, and keeps the
// quest's own rule (a NEW position from entry to close) apart from it (2026-11-07).
test('futures guide copy is two-way: no One-way rule; long and short held apart, a same-direction entry adds up',()=>{
  for(const quest of ['futuresLong','futuresShort'] as const){
    const step=TRADING_GUIDE_STEPS[quest][1];
    assert.equal(step.target,'futures-instrument');
    assert.equal(step.body,'거래 가능한 선물 상품을 선택해 주세요. 같은 종목에서 롱과 숏 포지션을 각각 보유할 수 있어요. 같은 방향으로 추가 진입하면 기존 포지션에 합산돼요.');
  }
  assert.doesNotMatch(JSON.stringify([TRADING_GUIDE_STEPS,QUEST_CARDS]),/One-way|one-way|단방향|반대 포지션|먼저 종료해야/);
});
test('futures entry steps: only a position in the quest direction asks for a new practice position; the other direction never does',()=>{
  const hints={
    futuresLong:{first:'이 종목에는 롱 포지션이 이미 있어요. 이 퀘스트는 새 포지션의 진입부터 종료까지 연습해야 해요. 이 포지션을 먼저 전량 종료해 주세요.',
      replay:'이 종목에는 롱 포지션이 이미 있어요. 이 퀘스트는 새 포지션의 진입부터 종료까지 연습해야 해요. 이 포지션을 전량 종료하거나 다른 종목을 선택해 주세요.'},
    futuresShort:{first:'이 종목에는 숏 포지션이 이미 있어요. 이 퀘스트는 새 포지션의 진입부터 종료까지 연습해야 해요. 이 포지션을 먼저 전량 종료해 주세요.',
      replay:'이 종목에는 숏 포지션이 이미 있어요. 이 퀘스트는 새 포지션의 진입부터 종료까지 연습해야 해요. 이 포지션을 전량 종료하거나 다른 종목을 선택해 주세요.'},
  };
  for(const quest of ['futuresLong','futuresShort'] as const)for(const replay of [false,true]){
    // A first run (QUEST 06 done) or a replay (all ten done, full trading).
    const started=startGuideSession(3,account,quest,questProgress(replay?10:6))!;
    assert.equal(started.replay,replay);
    const own=quest==='futuresLong'?'long':'short';const other=own==='long'?'short':'long';
    const card=(step:number,form:Record<string,unknown>)=>{
      const view=resolveGuideView({...started,step},'futures',{wallet:null,fx:null,transfer:null,
        practice:{futures:{screen:'futures' as const,accountId:account,direction:own,marginMode:'isolated',leverage:2,...form}}});
      if(view.kind!=='spotlight')return assert.fail(`step ${step} is pointed at`);
      return view.card;
    };
    const label=`${quest} ${replay?'replay':'first'}`;
    for(const step of [1,2,3,4]){
      assert.equal(card(step,{}).hint,null,`${label} ${step}: nothing open`);
      assert.equal(card(step,{positionId:'p-other',positionDirection:other}).hint,null,`${label} ${step}: the other direction only`);
      assert.equal(card(step,{positionId:'p-own',positionDirection:own}).hint,hints[quest][replay?'replay':'first'],`${label} ${step}`);
      // Whichever direction the form shows now, the quest's direction decides.
      assert.equal(card(step,{direction:other,positionId:'p-own',positionDirection:own}).hint,hints[quest][replay?'replay':'first'],`${label} ${step}: form on ${other}`);
    }
    // Guidance only: the instrument step's 다음 stays as it was, with or without the hint.
    assert.equal(card(1,{positionId:'p-own',positionDirection:own}).next,'enabled');
    // The close step is the practice's own position: no hint there.
    assert.equal(card(5,{positionId:'p-own',positionDirection:own}).hint,null,`${label} close step`);
  }
});
test('replay preserves completion and returns without fireworks only after new practice',()=>{
  // A passed practice cannot be replayed before every quest is complete.
  assert.equal(startGuideSession(4,account,'marketBuy',questProgress(6)),null);
  const session=startGuideSession(4,account,'marketBuy',questProgress(10))!;
  assert.equal(observeGuideProgress(session,questProgress(10),false).phase,'guiding');
  const filled=claimGuideCommand(session,account,spot).session!;
  assert.equal(settleGuideVerification({...filled,phase:'verifying'},questProgress(10)).phase,'replaySucceeded');
});
test('the client rejects forged unlocks and out-of-order financial evidence',()=>{
  const forged=questPayload(2);forged.learningAccess.allTrading=true;
  assert.throws(()=>parseBeginnerQuests(forged,account));
  const unordered=questPayload(6);unordered.quests[4].steps[0].completedAt=unordered.quests[3].steps[0].completedAt;
  assert.throws(()=>parseBeginnerQuests(unordered,account));
});
test('a new guide resumes from the ledger, never from a remembered step: no repeated fill, order or position',()=>{
  // QUEST 03 filled, holdings not reviewed: review on that asset's order screen.
  const filled=startGuideSession(7,account,'marketBuy',questProgressInProgress(2,'fill-1',{spotAssetId:'crypto-1'}))!;
  assert.deepEqual([filled.step,filled.orderId,filled.assetId,filled.replay],[7,'fill-1','crypto-1',false]);
  assert.equal(TRADING_GUIDE_STEPS.marketBuy[filled.step].target,'asset-holdings');
  // QUEST 06 registered, result not reviewed: the open order (and its reservation) is reviewed.
  const limit=startGuideSession(8,account,'limitBuy',questProgressInProgress(5,'limit-1',{limitAssetId:'crypto-1'}))!;
  assert.deepEqual([limit.step,limit.orderId,limit.assetId],[7,'limit-1','crypto-1']);
  assert.equal(TRADING_GUIDE_STEPS.limitBuy[limit.step].target,'limit-review');
  // Futures opened, not closed: straight to closing that same position.
  const long=startGuideSession(9,account,'futuresLong',questProgressInProgress(8,'open-1',{longPositionId:'position-1'}))!;
  assert.deepEqual([long.step,long.positionId],[5,'position-1']);
  assert.equal(TRADING_GUIDE_STEPS.futuresLong[long.step].target,'futures-position');
  // Nothing proven yet: the practice starts at its first step.
  assert.equal(startGuideSession(10,account,'marketBuy',questProgress(2))!.step,0);
});
test('no guide copy offers a resume that no longer exists',()=>{
  assert.doesNotMatch(JSON.stringify(TRADING_GUIDE_STEPS),/이어하기/);
});
test('another practiced method: the guide opens the 주문방식 field and then points at the practiced row', () => {
  const views = (quest: 'marketBuy' | 'limitBuy' | 'marketSell', form: Record<string, unknown>) => {
    const started = startGuideSession(1, account, quest, questProgress(10));
    assert.ok(started, quest);
    // The order-type step of each practice (marketSell starts on the order screen).
    const session = { ...started, step: quest === 'marketSell' ? 2 : 3 };
    return resolveGuideView(session, 'order', { wallet: null, fx: null, transfer: null,
      practice: { order: orderForm({ side: quest === 'marketSell' ? 'sell' : 'buy', ...form }) } });
  };
  for (const [quest, label, row] of [['marketBuy', '시장가', 'order-method-market'], ['limitBuy', '지정가', 'order-method-limit'], ['marketSell', '시장가', 'order-method-market']] as const) {
    const closed = views(quest, { orderType: undefined, methodSheetOpen: false });
    assert.equal(closed.kind, 'spotlight');
    if (closed.kind === 'spotlight') {
      assert.deepEqual(closed.targets, ['order-type']);
      assert.match(closed.card.body, new RegExp(`주문방식을 눌러 ${label}`));
    }
    const open = views(quest, { orderType: undefined, methodSheetOpen: true });
    if (open.kind === 'spotlight') assert.deepEqual(open.targets, [row]);
    else assert.fail('the open sheet is spotlighted');
    // LOC and conditional are other methods, never the practiced one.
    for (const other of ['loc', 'conditional']) {
      const view = views(quest, { orderType: other });
      if (view.kind === 'spotlight') assert.deepEqual(view.targets, ['order-type']);
      else assert.fail(other);
    }
  }
  const chosen = views('marketBuy', { orderType: 'market' });
  if (chosen.kind === 'spotlight') assert.deepEqual(chosen.targets, ['order-type']);
  else assert.fail('the chosen method explains itself on the field');
  if (chosen.kind === 'spotlight') assert.equal(chosen.card.next, 'enabled');
  // Forms start at 시장가: a market practice reads its step at once, while the
  // limit practice is sent to the 주문방식 field from that default.
  const fromDefault = views('limitBuy', { orderType: 'market', methodSheetOpen: false });
  if (fromDefault.kind === 'spotlight') {
    assert.deepEqual(fromDefault.targets, ['order-type']);
    assert.match(fromDefault.card.body, /주문방식을 눌러 지정가/);
  } else assert.fail('the limit practice points at the field');
  const sellDefault = views('marketSell', { orderType: 'market' });
  if (sellDefault.kind === 'spotlight') assert.equal(sellDefault.card.next, 'enabled');
  else assert.fail('the market sell practice reads its step');
});
test('short of usable cash: the card says the form’s own reason with its 이체 sheet, and 다음 waits', () => {
  // QUEST 03 step 5/8 (금액과 수량), as in the 10 USD + 0.01 USD fee report.
  const session = { ...startGuideSession(1, account, 'marketBuy', questProgress(2))!, step: 4 };
  const at = (form: Record<string, unknown>) => resolveGuideView(session, 'order', { wallet: null, fx: null, transfer: null, practice: { order: orderForm(form) } });
  const short = at({ amountValid: false, insufficientBalance: '잔액이 부족합니다.', transferFunding: true });
  if (short.kind !== 'spotlight') assert.fail('the amount step stays up');
  // The amount with its own ratio slider and buttons (2026-11-10).
  assert.deepEqual(short.targets, ['order-input', 'order-ratio']);
  assert.equal(short.card.stepLabel, '5/8');
  assert.equal(short.card.notice, '잔액이 부족합니다.', 'exactly the form’s line');
  assert.deepEqual(short.card.actions, ['transfer', 'exit']);
  assert.equal(short.card.next, 'disabled');
  assert.equal(short.card.title, '금액과 수량', 'title and instruction stay');
  // Enough (after a transfer or a smaller amount): the notice goes by itself.
  const enough = at({ amountValid: true, transferFunding: true });
  if (enough.kind !== 'spotlight') assert.fail('the amount step');
  assert.deepEqual([enough.card.notice, enough.card.actions, enough.card.next], [null, ['exit'], 'enabled']);
  assert.equal(enough.anchor, short.anchor, 'the same card, updated in place');
  // An invalid amount is not a balance problem.
  const invalid = at({ amountValid: false, transferFunding: true });
  if (invalid.kind !== 'spotlight') assert.fail('the amount step');
  assert.deepEqual([invalid.card.notice, invalid.card.actions, invalid.card.next], [null, ['exit'], 'disabled']);
  // A wallet without a transfer route (증권 KRW) only says it.
  const krw = at({ assetType: 'crypto', amountValid: false, insufficientBalance: '잔액이 부족합니다.' });
  if (krw.kind !== 'spotlight') assert.fail('the amount step');
  assert.deepEqual([krw.card.notice, krw.card.actions], ['잔액이 부족합니다.', ['exit']]);
  // Later order steps keep saying it; the sheet itself is the user's, so the guide steps aside.
  const submit = resolveGuideView({ ...session, step: 6 }, 'order', { wallet: null, fx: null, transfer: null,
    practice: { order: orderForm({ amountValid: false, insufficientBalance: '잔액이 부족합니다.', transferFunding: true }) } });
  if (submit.kind !== 'spotlight') assert.fail('the submit step');
  assert.deepEqual([submit.card.notice, submit.card.actions], ['잔액이 부족합니다.', ['transfer', 'exit']]);
  assert.equal(at({ amountValid: false, insufficientBalance: '잔액이 부족합니다.', transferFunding: true, fundingOpen: true }).kind, 'none');
  // A SELL practice never gets a buy-wallet notice.
  const sell = { ...startGuideSession(1, account, 'marketSell', questProgress(10))!, step: 3 };
  const selling = resolveGuideView(sell, 'order', { wallet: null, fx: null, transfer: null, practice: { order: orderForm({ side: 'sell', amountValid: false }) } });
  if (selling.kind !== 'spotlight') assert.fail('the sell amount step');
  assert.deepEqual([selling.card.notice, selling.card.actions], [null, ['exit']]);
});
// 2026-11-10: a step spotlights every control it asks for (QUEST 06 both
// prices, the ratio slider and buttons, a futures entry's amount), essential first.
test('amount steps spotlight their price and ratio controls with the input; 다음 waits for both values', () => {
  const at = (quest: 'limitBuy' | 'marketSell' | 'marketBuy', form: Record<string, unknown>) => {
    const progress = questProgress(quest === 'limitBuy' ? 5 : quest === 'marketSell' ? 4 : 2);
    const session = { ...startGuideSession(1, account, quest, progress)!, step: quest === 'marketSell' ? 3 : 4 };
    return resolveGuideView(session, 'order', { wallet: null, fx: null, transfer: null, practice: { order: orderForm(form) } });
  };
  const limit = at('limitBuy', { orderType: 'limit', amountValid: false });
  if (limit.kind !== 'spotlight') assert.fail('the QUEST 06 amount step');
  assert.deepEqual(limit.targets, ['order-input', 'order-price', 'order-ratio']);
  assert.equal(limit.card.title, '지정가격과 매수 금액');
  assert.match(limit.card.body, /지정가격과 매수 금액을 모두 입력/);
  assert.equal(limit.card.next, 'disabled', 'one value alone (or none) is not enough');
  assert.equal(limit.card.hint, '지정가격과 매수 금액을 모두 입력하면 다음을 누를 수 있어요.');
  const both = at('limitBuy', { orderType: 'limit', amountValid: true });
  if (both.kind !== 'spotlight') assert.fail('the QUEST 06 amount step');
  assert.deepEqual([both.card.next, both.card.hint], ['enabled', null]);
  assert.equal(both.anchor, limit.anchor, 'the same card, updated in place');
  // QUEST 05 sells by amount now; the card says what that amount means.
  const sell = at('marketSell', { side: 'sell', amountValid: false });
  if (sell.kind !== 'spotlight') assert.fail('the QUEST 05 amount step');
  assert.deepEqual(sell.targets, ['order-input', 'order-ratio']);
  assert.equal(sell.card.title, '매도 금액');
  assert.match(sell.card.body, /매도할 금액\(USD\)/);
  assert.match(sell.card.body, /수수료를 빼기 전의 예상 매도대금/);
  assert.match(sell.card.body, /100%는 매도 가능한 수량 전체/);
  assert.equal(sell.card.hint, '매도 금액을 입력하거나 비율을 선택하면 다음을 누를 수 있어요.');
  const market = at('marketBuy', { amountValid: false });
  if (market.kind !== 'spotlight') assert.fail('the QUEST 03 amount step');
  assert.deepEqual(market.targets, ['order-input', 'order-ratio']);
  assert.match(market.card.body, /아래 비율로 정해/);
  // Steps without a value to enter keep their single target and no hint.
  const marketType = resolveGuideView({ ...startGuideSession(1, account, 'marketBuy', questProgress(2))!, step: 3 }, 'order',
    { wallet: null, fx: null, transfer: null, practice: { order: orderForm() } });
  if (marketType.kind !== 'spotlight') assert.fail('the 주문방식 step');
  assert.deepEqual([marketType.targets, marketType.card.hint], [['order-type'], null]);
});
test('a futures entry spotlights its amount input and ratio controls with 진입, each its own target', () => {
  for (const quest of ['futuresLong', 'futuresShort'] as const) {
    const step = TRADING_GUIDE_STEPS[quest][4];
    // Separate targets (2026-11-11): one at a time, each fits beside the card on a small screen.
    assert.deepEqual([step.target, step.targets], ['futures-submit', ['futures-submit', 'futures-amount', 'futures-ratio']]);
    assert.match(step.body, /주문 금액을 입력하거나 비율로 정하고/);
  }
  // Every other futures step keeps one target (leverage sits in futures-margin).
  assert.deepEqual(TRADING_GUIDE_STEPS.futuresLong.filter((step) => step.targets).map((step) => step.target), ['futures-submit']);
});
