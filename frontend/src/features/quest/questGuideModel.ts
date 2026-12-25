import { TRADING_GUIDE_STEPS, isTradingQuest } from './tradingGuideSteps.ts';
import { canStartQuest } from './questProgress.ts';
import type { TradeGuideScreen, TradeGuideFacts } from './questGuideBridge.ts';
/**
 * The beginner quest spotlight, as pure data (no React, no react-native).
 *
 * A guide session only decides WHAT to point at and WHAT to say. It follows
 * the real Wallet screens through the facts they publish, so a step can never
 * claim a state the form is not in: a USD → KRW direction sends the guide back
 * to the direction step, a cleared amount back to the amount step, an
 * unavailable rate to the rate retry. Executing is always the user's own press
 * of the existing button; the guide has no command of its own.
 *
 * Completion is the server's: a session celebrates only after (1) it started
 * on a quest the server had NOT proven yet, (2) the screen reported its own
 * successful, matching command, and (3) a fresh server read proves the quest.
 */
import type {
  FxGuideFacts,
  QuestGuideCommand,
  QuestGuideScreen,
  QuestGuideTargetId,
  TransferGuideFacts,
  WalletGuideFacts,
} from './questGuideBridge.ts';
import type { BeginnerQuestKey, BeginnerQuests } from './questProgress.ts';
import { QUEST_CARDS, QUEST_GUIDE_COPY } from './questContent.ts';

export type FocusedGuideScreen = QuestGuideScreen | 'quests' | 'other';
export type GuidePhase = 'guiding' | 'verifying' | 'celebrating' | 'replaySucceeded' | 'returning' | 'unconfirmed' | 'completedElsewhere';

export interface GuideSession {
  id: number;
  accountId: string;
  quest: BeginnerQuestKey;
  /** Already proven at start: practice again without repeating the completion reward. */
  replay: boolean;
  /** 1-based step on the practice screen; the Wallet entry button is step 0. */
  step: number;
  phase: GuidePhase;
  /** Display copy of the adopted command's outcome. */
  summary: string | null;
  orderId?: string;
  assetId?: string;
  positionId?: string;
}

/** `transfer`: the order form's own 이체 sheet (opening it moves no money). */
export type GuideAction = 'next' | 'exit' | 'retry' | 'back' | 'transfer';

export interface GuideCard {
  title: string;
  body: string;
  hint: string | null;
  tone: 'info' | 'warning';
  /** "2/6"-style position, or null for state messages. */
  stepLabel: string | null;
  next: 'enabled' | 'disabled' | null;
  busy: boolean;
  /** A problem with the form the step waits on, said beside the actions (e.g. 잔액이 부족합니다.). */
  notice: string | null;
  /** Secondary actions in display order. */
  actions: GuideAction[];
}

export type GuideView =
  | { kind: 'none' }
  | {
    kind: 'spotlight';
    /** Changes with the step's state (e.g. an amount becoming valid). */
    key: string;
    /** Same for one step on one set of targets: the card updates in place. */
    anchor: string;
    screen: QuestGuideScreen;
    step: number;
    targets: QuestGuideTargetId[];
    placement: 'auto' | 'top-right';
    card: GuideCard;
  }
  | { kind: 'message'; key: string; anchor: string; screen: QuestGuideScreen; card: GuideCard }
  | { kind: 'celebration'; key: string; quest: BeginnerQuestKey; title: string; summary: string | null; leaving: boolean; replay: boolean };

export type GuideFacts = {
  practice?: Partial<Record<TradeGuideScreen, TradeGuideFacts | null>>;
  wallet: WalletGuideFacts | null;
  fx: FxGuideFacts | null;
  transfer: TransferGuideFacts | null;
};

export const PRACTICE_SCREEN: Record<'exchange' | 'transfer', 'fx' | 'transfer'> = { exchange: 'fx', transfer: 'transfer' };
export const VIEWPORT_TARGET: Record<QuestGuideScreen, QuestGuideTargetId> = {
  market: 'market-viewport', asset: 'asset-viewport', order: 'order-viewport', futures: 'futures-viewport',
  holdings: 'order-viewport', protection: 'order-viewport', limitReview: 'order-viewport',
  wallet: 'wallet-viewport',
  fx: 'fx-viewport',
  transfer: 'transfer-viewport',
};
/**
 * Targets in an order screen's fixed chrome (2026-12-24): its tabs and the
 * sticky footer's main button. They never scroll, so they are seen against
 * the whole screen rather than the scrolling viewport between them.
 */
export const CHROME_TARGETS: ReadonlySet<QuestGuideTargetId> = new Set<QuestGuideTargetId>([
  'order-tab-order', 'order-tab-holdings', 'order-tab-pending', 'order-submit',
  'futures-tab-order', 'futures-tab-positions', 'futures-tab-pending', 'futures-submit', 'futures-instrument', 'futures-funding',
]);
/** A list target whose own header scrolls with it: the spotlight starts below that header. */
export const HEADER_TARGET: Partial<Record<QuestGuideTargetId, QuestGuideTargetId>> = {
  'market-assets': 'market-list-header',
};
/** Both quests: the Wallet entry button, then five steps on the practice screen. */
export const PRACTICE_STEPS = 5;
const TOTAL_STEPS = PRACTICE_STEPS + 1;
const NONE: GuideView = { kind: 'none' };
const copy = QUEST_GUIDE_COPY;

type CopyBlock = { title: string; body: string };

function card(block: CopyBlock, options: Partial<GuideCard> = {}): GuideCard {
  return {
    title: block.title,
    body: options.body ?? block.body,
    hint: options.hint ?? null,
    tone: options.tone ?? 'info',
    stepLabel: options.stepLabel ?? null,
    next: options.next ?? null,
    busy: options.busy ?? false,
    notice: options.notice ?? null,
    actions: options.actions ?? ['exit'],
  };
}

const stepLabel = (step: number) => `${step + 1}/${TOTAL_STEPS}`;

function spotlight(
  session: GuideSession,
  screen: QuestGuideScreen,
  step: number,
  variant: string,
  targets: QuestGuideTargetId[],
  guideCard: GuideCard,
  placement: 'auto' | 'top-right' = 'auto',
): GuideView {
  return {
    kind: 'spotlight',
    key: `${session.id}:${screen}:${step}:${variant}`,
    anchor: `${session.id}:${screen}:${step}:${targets.join(',')}`,
    screen,
    step,
    targets,
    placement,
    card: { ...guideCard, stepLabel: stepLabel(step) },
  };
}

function message(session: GuideSession, screen: QuestGuideScreen, variant: string, guideCard: GuideCard): GuideView {
  return { kind: 'message', key: `${session.id}:${screen}:message:${variant}`, anchor: `${session.id}:${screen}:message`, screen, card: guideCard };
}

const clampStep = (step: number) => Math.min(Math.max(Math.trunc(step) || 1, 1), PRACTICE_STEPS);

/** The furthest step the CURRENT form state supports. */
export function effectiveExchangeStep(step: number, fx: FxGuideFacts): number {
  const wanted = clampStep(step);
  if (wanted >= 2 && fx.fromCurrency !== 'KRW') return 1;
  if (wanted >= 3 && !fx.amountValid) return 2;
  return wanted;
}

export function effectiveTransferStep(step: number, transfer: TransferGuideFacts): number {
  const wanted = clampStep(step);
  if (wanted >= 2 && transfer.source !== 'securities') return 1;
  if (wanted >= 3 && transfer.destination !== 'crypto_spot') return 2;
  if (wanted >= 4 && !(transfer.amountValid && transfer.amountFits)) return 3;
  return wanted;
}

function entryView(session: GuideSession, wallet: WalletGuideFacts | null): GuideView {
  if (!wallet || wallet.accountId !== session.accountId) return NONE;
  if (wallet.actions === 'hidden') {
    return message(session, 'wallet', 'unavailable', card(copy.wallet.unavailable, { tone: 'warning' }));
  }
  if (wallet.actions === 'disabled') {
    return message(session, 'wallet', 'disabled', card(copy.wallet.disabled, { tone: 'warning' }));
  }
  if (isTradingQuest(session.quest)) return NONE;
  const entry = copy[session.quest].entry;
  return spotlight(session, 'wallet', 0, 'entry',
    [session.quest === 'exchange' ? 'wallet-exchange' : 'wallet-transfer'],
    card(entry, { hint: entry.hint }), 'top-right');
}

function exchangeView(session: GuideSession, fx: FxGuideFacts | null): GuideView {
  if (!fx || fx.accountId !== session.accountId) return NONE;
  const c = copy.exchange;
  if (fx.blocked) return message(session, 'fx', 'blocked', card(c.blocked, { tone: 'warning' }));
  const step = effectiveExchangeStep(session.step, fx);
  if (step === 1) {
    const ok = fx.fromCurrency === 'KRW';
    return spotlight(session, 'fx', 1, ok ? 'ok' : 'wrong', ['fx-direction'], card(c.direction, {
      body: ok ? c.direction.body : c.direction.wrong,
      tone: ok ? 'info' : 'warning',
      next: ok ? 'enabled' : 'disabled',
    }));
  }
  if (step === 2) {
    // The amount and the ratio slider and buttons that can size it (2026-11-10).
    return spotlight(session, 'fx', 2, fx.amountValid ? 'ok' : 'empty', ['fx-amount', 'fx-ratio'], card(c.amount, {
      hint: fx.amountValid ? null : c.amount.hint,
      next: fx.amountValid ? 'enabled' : 'disabled',
    }));
  }
  if (fx.rate === 'loading') return message(session, 'fx', 'rate-loading', card(c.rateLoading, { busy: true }));
  if (fx.rate === 'unavailable') {
    return spotlight(session, 'fx', step, 'rate-unavailable', ['fx-rate-error'], card(c.rateUnavailable, { tone: 'warning' }));
  }
  if (step < 5 && !fx.previewReady) {
    return spotlight(session, 'fx', step, 'preview-unavailable', ['fx-preview'], card(c.previewUnavailable, { tone: 'warning' }));
  }
  if (step === 3) return spotlight(session, 'fx', 3, 'quote', ['fx-quote-title', 'fx-rate-row'], card(c.quote, { next: 'enabled' }));
  if (step === 4) return spotlight(session, 'fx', 4, 'fee', ['fx-fee-row', 'fx-net-row'], card(c.fee, { next: 'enabled' }));
  const variant = fx.pending ? 'pending' : fx.failed ? 'failed' : fx.canExecute ? 'ready' : 'unavailable';
  return spotlight(session, 'fx', 5, variant, ['fx-submit'], card(c.submit, {
    body: fx.pending ? c.submit.pending : fx.failed ? c.submit.failed : fx.canExecute ? c.submit.body : c.submit.unavailable,
    tone: variant === 'failed' || variant === 'unavailable' ? 'warning' : 'info',
    busy: fx.pending,
  }));
}

function transferView(session: GuideSession, transfer: TransferGuideFacts | null): GuideView {
  if (!transfer || transfer.accountId !== session.accountId) return NONE;
  const c = copy.transfer;
  if (transfer.blocked) return message(session, 'transfer', 'blocked', card(c.blocked, { tone: 'warning' }));
  // A matching success is adopted before this point; any other receipt is a different route.
  if (transfer.succeeded) return message(session, 'transfer', 'other-route', card(c.otherRoute, { tone: 'warning' }));
  const step = effectiveTransferStep(session.step, transfer);
  if (step === 1) {
    const ok = transfer.source === 'securities';
    return spotlight(session, 'transfer', 1, ok ? 'ok' : 'wrong', ['transfer-source'], card(c.source, {
      body: ok ? c.source.body : c.source.wrong, tone: ok ? 'info' : 'warning', next: ok ? 'enabled' : 'disabled',
    }));
  }
  if (step === 2) {
    const ok = transfer.destination === 'crypto_spot';
    return spotlight(session, 'transfer', 2, ok ? 'ok' : 'wrong', ['transfer-destination'], card(c.destination, {
      body: ok ? c.destination.body : c.destination.wrong, tone: ok ? 'info' : 'warning', next: ok ? 'enabled' : 'disabled',
    }));
  }
  if (step === 3) {
    if (transfer.nothingToSend) {
      return spotlight(session, 'transfer', 3, 'empty-wallet', ['transfer-amount', 'transfer-available'],
        card(c.amount, { body: c.amount.empty, tone: 'warning' }));
    }
    const ok = transfer.amountValid && transfer.amountFits;
    return spotlight(session, 'transfer', 3, ok ? 'ok' : 'invalid', ['transfer-amount', 'transfer-ratio'], card(c.amount, {
      hint: ok ? null : c.amount.hint, next: ok ? 'enabled' : 'disabled',
    }));
  }
  if (step === 4) {
    return spotlight(session, 'transfer', 4, 'review', ['transfer-amount', 'transfer-available'], card(c.review, { next: 'enabled' }));
  }
  const variant = transfer.pending ? 'pending' : transfer.failed ? 'failed' : transfer.canExecute ? 'ready' : 'unavailable';
  return spotlight(session, 'transfer', 5, variant, ['transfer-submit'], card(c.submit, {
    body: transfer.pending ? c.submit.pending : transfer.failed ? c.submit.failed
      : transfer.canExecute ? c.submit.body : c.submit.unavailable,
    tone: variant === 'failed' || variant === 'unavailable' ? 'warning' : 'info',
    busy: transfer.pending,
  }));
}

/** What the overlay shows for this session, focus and form state. */
export function resolveGuideView(session: GuideSession | null, focused: FocusedGuideScreen, facts: GuideFacts): GuideView {
  if (!session) return NONE;
  if (session.phase === 'celebrating' || session.phase === 'replaySucceeded' || session.phase === 'returning') {
    return {
      kind: 'celebration',
      key: `${session.id}:celebration`,
      quest: session.quest,
      title: session.replay ? '실습을 완료했어요.' : QUEST_CARDS[session.quest].completed,
      summary: session.summary,
      leaving: session.phase === 'returning',
      replay: session.replay,
    };
  }
  if (isTradingQuest(session.quest)) return tradingGuideView(session, focused, facts);
  const practice = PRACTICE_SCREEN[session.quest];
  // Other tabs (and the quest list, which shows its own state) pause the overlay.
  if (focused !== 'wallet' && focused !== practice) return NONE;
  const screen: QuestGuideScreen = focused;
  // A slow server read never holds the user: 안내 종료 keeps the trade and its record.
  if (session.phase === 'verifying') {
    return message(session, screen, 'verifying', card(copy.verifying, { hint: session.summary, busy: true }));
  }
  if (session.phase === 'unconfirmed') {
    return message(session, screen, 'unconfirmed', card(copy.unconfirmed, {
      hint: session.summary, tone: 'warning', actions: ['retry', 'back'],
    }));
  }
  if (session.phase === 'completedElsewhere') {
    return message(session, screen, 'completed-elsewhere', card(copy.completedElsewhere, { actions: ['back', 'exit'] }));
  }
  if (focused === 'wallet') return entryView(session, facts.wallet);
  return session.quest === 'exchange' ? exchangeView(session, facts.fx) : transferView(session, facts.transfer);
}

const GUIDE_TAB = { order: '주문', holdings: '보유', positions: '포지션' } as const;

/**
 * The tab a trading step's target is drawn on (null: the fixed header, or a
 * sheet over the screen). Holdings and their 익절/손절 설정 are on 보유, a
 * futures position on 포지션, the form and its limit review on 주문.
 */
export function guideStepTab(screen: TradeGuideScreen, target: string): keyof typeof GUIDE_TAB | null {
  if (screen === 'order') {
    if (target === 'asset-holdings' || target === 'asset-protection') return 'holdings';
    return target.startsWith('order-') || target === 'limit-review' ? 'order' : null;
  }
  if (screen === 'futures') {
    if (target === 'futures-position') return 'positions';
    return ['futures-funding', 'futures-direction', 'futures-margin', 'futures-amount', 'futures-ratio', 'futures-submit'].includes(target)
      ? 'order' : null;
  }
  return null;
}

/** Starting needs a known baseline; QUEST 02 also needs QUEST 01 proven. */
function tradingGuideView(session: GuideSession, focused: FocusedGuideScreen, facts: GuideFacts): GuideView {
  if (!isTradingQuest(session.quest) || !['market', 'asset', 'order', 'futures'].includes(focused)) return NONE;
  const screen = focused as TradeGuideScreen;
  if (session.phase === 'verifying') return message(session, screen, 'verifying', card(copy.verifying, { busy: true }));
  if (session.phase === 'unconfirmed') return message(session, screen, 'unconfirmed', card(copy.unconfirmed, { actions: ['retry', 'back'], tone: 'warning' }));
  if (session.phase === 'completedElsewhere') return message(session, screen, 'elsewhere', card(copy.completedElsewhere, { actions: ['back', 'exit'] }));
  const steps = TRADING_GUIDE_STEPS[session.quest];
  let index = session.step;
  const protection = facts.practice?.protection;
  if (session.quest === 'protection' && index === 0 && protection?.accountId === session.accountId && protection.protectionEditing) index = 1;
  const step = steps[index];
  if (!step || step.screen !== focused) return NONE;
  const form = facts.practice?.[screen];
  if (!form || form.accountId !== session.accountId) return NONE;
  // The order form's own 이체 / 환전 sheet is the user's: the guide steps aside
  // and comes back to the same step when it closes.
  if (screen === 'order' && form.fundingOpen) return NONE;
  // So is the 주문 확인 sheet: its own button sends the order, or 취소 returns.
  if (form.confirmOpen) return NONE;
  // So do a position's own sheets (포지션 종료 closes it there, at 100% unless changed).
  if (screen === 'futures' && form.positionSheetOpen) return NONE;
  const wantedAssetType = session.quest === 'krStock' ? 'domestic_stock' : session.quest === 'usStock' ? 'us_stock' : 'crypto';
  if ((screen === 'asset' || screen === 'order') && form.assetType && form.assetType !== wantedAssetType) {
    return message(session, screen, 'wrong-market', card({ title: '실습 시장 확인', body: '이번 퀘스트의 시장에 해당하는 종목을 선택해 주세요. 퀘스트 목록으로 돌아가 다시 시작할 수 있어요.' }, { actions: ['back', 'exit'] }));
  }
  const holding = facts.practice?.holdings;
  const review = facts.practice?.limitReview;
  // The order screens' tabs (2026-12-24): a step drawn on a tab the user is
  // not on points at that tab first, and resumes on it.
  const wantedTab = guideStepTab(screen, step.target);
  if (wantedTab && form.tab && form.tab !== wantedTab) {
    const tab = GUIDE_TAB[wantedTab];
    const view = spotlight(session, screen, index, `tab:${wantedTab}`, [`${screen === 'futures' ? 'futures' : 'order'}-tab-${wantedTab}` as QuestGuideTargetId],
      card({ title: `${tab} 탭`, body: `위쪽의 ${tab} 탭을 눌러 주세요. 이어서 ${step.title} 단계를 진행해요.` }));
    if (view.kind === 'spotlight') view.card.stepLabel = `${index + 1}/${steps.length}`;
    return view;
  }
  // Holdings (and the TP/SL button on them) are listed on the 보유 tab;
  // without a visible holding the practice quantity is prepared on 주문 with
  // a normal market buy.
  const holdingStep = ['asset-holdings', 'asset-protection'].includes(step.target);
  if (screen === 'order' && ['protection', 'marketSell'].includes(session.quest) && holdingStep
    && holding?.accountId === session.accountId && holding.assetId === session.assetId && holding.holdingsVisible === false) {
    return message(session, screen, 'prepare-holding', card({ title: '실습 수량 준비', body: '보유 탭에서 현재 종목의 보유수량과 수익률을 확인해 주세요. 보유수량이 없다면 주문 탭에서 매수를 선택해 시장가로 다시 매수한 뒤 이어서 진행할 수 있어요.' }));
  }
  // The TP/SL practice runs in the holding's sheet and is gated by the sheet's
  // own state; the order form above it belongs to another method.
  const blocked = session.quest === 'protection'
    ? protection?.accountId === session.accountId && protection.assetId === session.assetId && protection.blocked === true
    : form.blocked;
  if (blocked) return message(session, screen, 'operationally-unavailable', card({ title: '거래 가능 상태 확인', body: '현재는 화면에 안내된 거래 제한이 적용돼요. 휴장·시세 미준비·운영 중지 상태를 확인해 주세요. 퀘스트 목록으로 돌아가 다른 실습을 선택할 수도 있어요.' }, { actions: ['back', 'exit'] }));
  let ready = !!step.next;
  let hint: string | null = null;
  let notice: string | null = null;
  let actions: GuideAction[] = ['exit'];
  // Only the order form's own steps depend on the chosen side and type.
  if (screen === 'order' && step.target.startsWith('order-')) {
    const wantedSide = session.quest === 'marketSell' ? 'sell' : 'buy';
    const wantedType = session.quest === 'limitBuy' ? 'limit' : 'market';
    if (form.side !== wantedSide || form.orderType !== wantedType) {
      const label = wantedType === 'limit' ? '지정가를' : '시장가를';
      // Forms start at 시장가; another practiced method is picked from the 주문방식 field.
      if (form.side === wantedSide && form.methodSheetOpen) {
        return spotlight(session, screen, index, 'choose-order', [`order-method-${wantedType}`],
          card({ title: '주문 방식 확인', body: `목록에서 ${label} 선택해 주세요.` }));
      }
      return spotlight(session, screen, index, 'choose-order', ['order-type'], card({ title: '주문 방식 확인', body: form.side !== wantedSide
        ? `${wantedSide === 'buy' ? '매수' : '매도'} · ${label} 선택해 주세요.`
        : `주문방식을 눌러 ${label} 선택해 주세요.` }));
    }
    if (step.target === 'order-input') ready = ready && form.amountValid === true;
    // The form's own balance check, fee included (never the guide's): said in
    // the card, which may cover the form's line, with its 이체 sheet when this
    // wallet takes a transfer.
    if (form.insufficientBalance) {
      notice = form.insufficientBalance;
      if (form.transferFunding) actions = ['transfer', 'exit'];
    }
  }
  if (step.target === 'asset-holdings' && session.orderId) ready = ready && holding?.accountId === session.accountId && holding.assetId === session.assetId && holding.holdingsVisible === true;
  if (step.target === 'limit-review') ready = ready && review?.accountId === session.accountId && review.orderResolved === true;
  if (step.target === 'protection-editor') ready = ready && protection?.tpSlReady === true;
  if (step.target === 'futures-direction') ready = ready && form.direction === (session.quest === 'futuresShort' ? 'short' : 'long');
  if (step.target === 'futures-margin') ready = ready && (form.leverage ?? 0) > 1;
  // Leverage is picked in a sheet over the form. The list points at its 2x row
  // (one row, so the card never covers the choice it asks for); 직접 설정하기
  // has an input and a slider, so the guide steps aside until it closes.
  if (step.target === 'futures-margin' && form.leverageSheet === 'custom') return NONE;
  if (step.target === 'futures-margin' && form.leverageSheet === 'list') {
    const view = spotlight(session, screen, index, 'leverage-list', ['futures-leverage-suggested'],
      card(step, { body: '1배보다 높은 레버리지를 선택해 주세요. 예를 들어 2배를 선택하면 돼요.' }));
    if (view.kind === 'spotlight') view.card.stepLabel = `${index + 1}/${steps.length}`;
    return view;
  }
  // The practice adopts only a NEW position in its quest's direction; an entry
  // into an open one of that direction adds to it. Two-way: the other
  // direction never stands in the way. Before every quest is complete (a
  // first run) the server holds any second open in that direction until the
  // open one is closed; a replay (all complete) may use another contract.
  const practiceDirection = session.quest === 'futuresShort' ? 'short' : 'long';
  if (screen === 'futures' && session.step < 5 && form.positionId && form.positionDirection === practiceDirection) {
    hint = `이 종목에는 ${practiceDirection === 'short' ? '숏' : '롱'} 포지션이 이미 있어요. 이 퀘스트는 새 포지션의 진입부터 종료까지 연습해야 해요. ${session.replay
      ? '이 포지션을 전량 종료하거나 다른 종목을 선택해 주세요.' : '이 포지션을 먼저 전량 종료해 주세요.'}`;
  }
  if (!ready && step.next && step.pendingHint) hint ??= step.pendingHint;
  const view = spotlight(session, screen, index, `${ready ? 'ready' : 'practice'}${notice ? ':short' : ''}`, step.targets ?? [step.target],
    card(step, { next: step.next ? ready ? 'enabled' : 'disabled' : null, hint, notice, actions }));
  if (view.kind === 'spotlight') view.card.stepLabel = `${index + 1}/${steps.length}`;
  return view;
}

export function startGuideSession(id: number, accountId: string, quest: BeginnerQuestKey, progress: BeginnerQuests | null): GuideSession | null {
  if (!accountId || !progress) return null;
  if (!canStartQuest(quest, progress)) return null;
  if (isTradingQuest(quest)) {
    const replay = progress[quest].completed;
    const saved = !replay ? progress[quest].steps[0].referenceId : null;
    const assetId = quest === 'limitBuy' ? progress.practice.limitAssetId : progress.practice.spotAssetId;
    const review = !!saved && ['marketBuy', 'limitBuy'].includes(quest);
    const positionId = quest === 'futuresLong' ? progress.practice.longPositionId : quest === 'futuresShort' ? progress.practice.shortPositionId : null;
    return { id, accountId, quest, replay, step: review ? 7 : positionId && !replay ? 5 : 0, phase: 'guiding', summary: null,
      ...(review ? { orderId: saved, assetId: assetId ?? undefined } : {}),
      ...(['protection', 'marketSell'].includes(quest) ? { assetId: progress.practice.spotAssetId ?? undefined } : {}),
      ...(positionId && !replay ? { positionId } : {}) };
  }
  return { id, accountId, quest, replay: progress[quest].completed, step: 1, phase: 'guiding', summary: null };
}

/**
 * Where an active guide lets its practice go: the bottom tab(s), their screens
 * and the 이체 / 환전 sheets ('WalletTransfer', 'WalletFx', not routes).
 * Everything else waits for 안내 종료. Spot practice may explore any listed
 * asset (the guide itself flags a wrong market) and top up the paying wallet
 * from the order screen's own sheet; futures funding may top up the futures
 * USD wallet. Either funds by 이체 or, with no USD left anywhere, 환전 first.
 * Either practice may open its own chart screen (AssetChart, FuturesChart).
 */
const GUIDE_ROUTES = {
  exchange: ['WalletTab', 'Wallet', 'WalletFx'],
  transfer: ['WalletTab', 'Wallet', 'WalletTransfer'],
  spot: ['MarketTab', 'Market', 'AssetDetail', 'Order', 'AssetChart', 'WalletTransfer', 'WalletFx'],
  futures: ['MarketTab', 'Market', 'FuturesDetail', 'Futures', 'FuturesChart', 'WalletTab', 'Wallet', 'WalletTransfer', 'WalletFx'],
} as const;

function guideRoutes(quest: BeginnerQuestKey): readonly string[] {
  if (quest === 'exchange' || quest === 'transfer') return GUIDE_ROUTES[quest];
  return quest === 'futuresLong' || quest === 'futuresShort' ? GUIDE_ROUTES.futures : GUIDE_ROUTES.spot;
}

export function guideAllowsRoute(quest: BeginnerQuestKey, name: string): boolean {
  return guideRoutes(quest).includes(name);
}

/** The bottom tabs a quest's practice uses; futures funding is topped up in the Wallet tab. */
export function guidePracticeTabs(quest: BeginnerQuestKey): readonly string[] {
  return guideRoutes(quest).filter(name => name.endsWith('Tab'));
}

/**
 * The navigation guard holds the user on the practice path, so this only sees
 * a move it could not hold (a native back gesture, a restored state): focus on
 * another tab — the quest list included — or an unrelated screen ends the
 * guide, and the next start is a new guide from the server's progress. A
 * celebration's own return to the list is not a departure.
 */
export function leaveGuideTab(session: GuideSession, tab: string | null, route: string | null = null): GuideSession | null {
  if (tab === null || ['celebrating', 'replaySucceeded', 'returning'].includes(session.phase)) return session;
  return guideAllowsRoute(session.quest, tab) && (route === null || guideAllowsRoute(session.quest, route)) ? session : null;
}

/** Returning to the Wallet root means the practice screen was closed: start it over. */
export function followGuideFocus(session: GuideSession, focused: FocusedGuideScreen): GuideSession {
  if (isTradingQuest(session.quest)) {
    if (session.phase !== 'guiding') return session;
    // The first step that lives on the order screen (marketSell: holdings; protection: all of it).
    const firstOrderStep = session.quest === 'marketSell' ? 1 : session.quest === 'protection' ? 0 : 3;
    if (focused === 'order' && session.step < firstOrderStep) return { ...session, step: firstOrderStep };
    if (focused === 'asset' && session.step === 0 && !['protection', 'marketSell'].includes(session.quest)) return { ...session, step: 1 };
    return session;
  }
  return session.phase === 'guiding' && focused === 'wallet' && session.step !== 1 ? { ...session, step: 1 } : session;
}

export function advanceGuide(session: GuideSession, fromStep: number): GuideSession {
  if (session.phase !== 'guiding') return session;
  return { ...session, step: isTradingQuest(session.quest) ? Math.min(fromStep + 1, TRADING_GUIDE_STEPS[session.quest].length - 1) : Math.min(clampStep(fromStep) + 1, PRACTICE_STEPS) };
}

/** The only commands that can complete each quest on the server. */
export function commandMatchesQuest(quest: BeginnerQuestKey, command: QuestGuideCommand): boolean {
  if (isTradingQuest(quest)) {
    if (quest === 'protection') return command.kind === 'protection';
    if (quest === 'futuresLong' || quest === 'futuresShort') return command.kind === 'futures' && command.direction === (quest === 'futuresLong' ? 'long' : 'short') && command.leverage > 1;
    return command.kind === 'spot' && command.assetType === (quest === 'krStock' ? 'domestic_stock' : quest === 'usStock' ? 'us_stock' : 'crypto')
      && command.side === (quest === 'marketSell' ? 'sell' : 'buy') && command.orderType === (quest === 'limitBuy' ? 'limit' : 'market');
  }
  return quest === 'exchange'
    ? command.kind === 'fx' && command.fromCurrency === 'KRW' && command.toCurrency === 'USD'
    : command.kind === 'transfer' && command.currency === 'USD'
      && command.source === 'securities' && command.destination === 'crypto_spot';
}

/**
 * A screen's committed command. Only a matching command of THIS account and a
 * live session is adopted. First completion waits for ledger-derived progress;
 * a replay succeeds only on this run's committed command, never old progress.
 */
export function claimGuideCommand(session: GuideSession | null, accountId: string, command: QuestGuideCommand): {
  session: GuideSession | null;
  claimed: boolean;
} {
  if (!session || session.phase !== 'guiding' || session.accountId !== accountId || command.accountId !== accountId
    || !commandMatchesQuest(session.quest, command)) {
    return { session, claimed: false };
  }
  if (command.kind === 'spot' && ['marketBuy', 'limitBuy', 'krStock', 'usStock'].includes(session.quest)) {
    return { session: { ...session, step: 7, assetId: command.assetId, orderId: command.orderId, summary: command.summary }, claimed: true };
  }
  if (command.kind === 'protection' && session.assetId && command.assetId !== session.assetId) return { session, claimed: false };
  if (command.kind === 'futures') {
    if (command.operation === 'open') return { session: { ...session, step: 5, positionId: command.positionId, summary: command.summary }, claimed: true };
    if (!['close', 'reduce'].includes(command.operation) || command.quantityAfter !== '0.00000000' && Number(command.quantityAfter) !== 0 || command.positionId !== session.positionId) return { session, claimed: false };
  }
  return { session: { ...session, phase: session.replay ? 'replaySucceeded' : 'verifying', summary: command.summary }, claimed: true };
}

/** A fresh server read decides: celebrate only what the ledger proves. */
export function settleGuideVerification(session: GuideSession, progress: BeginnerQuests | null): GuideSession {
  if (session.phase !== 'verifying') return session;
  return { ...session, phase: progress?.[session.quest].completed ? session.replay ? 'replaySucceeded' : 'celebrating' : 'unconfirmed' };
}

/** Proven without this session's command (e.g. another device): no celebration. */
export function observeGuideProgress(session: GuideSession, progress: BeginnerQuests, commandPending: boolean): GuideSession {
  if (session.phase !== 'guiding' || session.orderId || session.positionId || session.replay || commandPending || !progress[session.quest].completed) return session;
  return { ...session, phase: 'completedElsewhere' };
}

export type GuideRect = { x: number; y: number; width: number; height: number };

export function unionRects(rects: GuideRect[]): GuideRect | null {
  if (rects.length === 0) return null;
  const left = Math.min(...rects.map(rect => rect.x));
  const top = Math.min(...rects.map(rect => rect.y));
  const right = Math.max(...rects.map(rect => rect.x + rect.width));
  const bottom = Math.max(...rects.map(rect => rect.y + rect.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function intersectRects(a: GuideRect, b: GuideRect): GuideRect | null {
  const left = Math.max(a.x, b.x);
  const top = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return right > left && bottom > top ? { x: left, y: top, width: right - left, height: bottom - top } : null;
}

export function sameRect(a: GuideRect | null, b: GuideRect | null, tolerance = 1): boolean {
  if (!a || !b) return a === b;
  return Math.abs(a.x - b.x) <= tolerance && Math.abs(a.y - b.y) <= tolerance
    && Math.abs(a.width - b.width) <= tolerance && Math.abs(a.height - b.height) <= tolerance;
}

export function inflateRect(rect: GuideRect, by: number): GuideRect {
  return { x: rect.x - by, y: rect.y - by, width: rect.width + by * 2, height: rect.height + by * 2 };
}

/** The part of `rect` below `header`, unless less than `min` of it would remain. */
export function clipBelow(rect: GuideRect, header: GuideRect, min: number): GuideRect {
  const top = header.y + header.height;
  const bottom = rect.y + rect.height;
  return top > rect.y && bottom - top >= min ? { ...rect, y: top, height: bottom - top } : rect;
}

/**
 * Where the step card goes: inside `area` (the visible screen region above any
 * keyboard), never on the highlighted control. When the card is taller than
 * the room on either side, it takes the roomier side with `maxHeight` and its
 * text scrolls inside it; only when not even `minHeight` (the actions and a
 * couple of lines) fits does it fall back to `overlaps`.
 */
export function placeGuideCard(input: {
  area: GuideRect;
  hole: GuideRect | null;
  card: { width: number; height: number; minHeight?: number };
  placement: 'auto' | 'top-right';
}): { x: number; y: number; maxHeight: number | null; overlaps: boolean } {
  const { area, hole, card } = input;
  const gutter = 12;
  const gap = 12;
  const minHeight = Math.min(card.height, card.minHeight ?? card.height);
  const minX = area.x + gutter;
  const maxX = Math.max(minX, area.x + area.width - gutter - card.width);
  const clampX = (x: number) => Math.min(Math.max(x, minX), maxX);
  const top = area.y + gutter;
  const bottom = area.y + area.height - gutter;
  const clampY = (y: number, height = card.height) => Math.min(Math.max(y, top), Math.max(top, bottom - height));
  const at = (x: number, y: number, maxHeight: number | null = null) => ({
    x, y, maxHeight,
    overlaps: !!hole && !!intersectRects({ x, y, width: card.width, height: maxHeight ?? card.height }, hole),
  });
  if (!hole) {
    const room = bottom - top;
    return card.height <= room
      ? at(clampX(area.x + (area.width - card.width) / 2), clampY(bottom - card.height))
      : at(clampX(area.x + (area.width - card.width) / 2), top, Math.max(minHeight, room));
  }
  if (input.placement === 'top-right') {
    const corner = at(maxX, top);
    if (!corner.overlaps && top + card.height <= bottom) return corner;
  }
  const x = clampX(hole.x + hole.width / 2 - card.width / 2);
  const below = hole.y + hole.height + gap;
  const roomBelow = bottom - below;
  const roomAbove = hole.y - gap - top;
  if (card.height <= roomBelow && (card.height > roomAbove || roomBelow >= roomAbove)) return at(x, below);
  if (card.height <= roomAbove) return at(x, hole.y - gap - card.height);
  // Too tall for either side: the roomier side, with the text scrolling inside.
  const room = Math.max(roomBelow, roomAbove);
  if (room >= minHeight) return roomBelow >= roomAbove ? at(x, below, roomBelow) : at(x, top, roomAbove);
  // Not even the smallest card fits beside it (a control taller than the
  // screen, large text): the smallest card, its text scrolling, at the edge
  // with more room, so it covers as little of the control as it can.
  return roomBelow >= roomAbove ? at(x, Math.max(top, bottom - minHeight), minHeight) : at(x, top, minHeight);
}

export type GuideCardPlacement = {
  x: number;
  y: number;
  maxHeight: number | null;
  overlaps: boolean;
  compact: boolean;
};

/**
 * Places the step card with the smallest sacrifice:
 *  1. Full card (label, title, body, actions) inside `area` (the preferred
 *     safe viewport area), without scrolling or covering `hole`.
 *  2. Full card inside `expandedArea` (the whole safe area above any keyboard),
 *     when the scrolling viewport alone is too tight (fixed header / footer).
 *  3. Compact card (body + actions, dropping the quest label and title) inside
 *     `area` if it fits without scrolling or overlapping; otherwise inside
 *     `expandedArea` (scrolling its text inside `maxHeight` if still needed,
 *     and only reporting `overlaps` when not even `minHeight` fits anywhere in
 *     `expandedArea`).
 */
export function layoutGuideCard(input: {
  area: GuideRect;
  expandedArea?: GuideRect;
  hole: GuideRect | null;
  card: { width: number; fullHeight: number; compactHeight: number; minHeight: number };
  placement: 'auto' | 'top-right';
}): GuideCardPlacement {
  const { area, hole, card, placement } = input;
  const expanded = input.expandedArea ?? area;
  const canExpand = !sameRect(area, expanded);
  const fits = (result: ReturnType<typeof placeGuideCard>) => result.maxHeight === null && !result.overlaps;

  const fullInArea = placeGuideCard({ area, hole, placement, card: { width: card.width, height: card.fullHeight } });
  if (fits(fullInArea)) return { ...fullInArea, compact: false };

  if (canExpand) {
    const fullExpanded = placeGuideCard({ area: expanded, hole, placement, card: { width: card.width, height: card.fullHeight } });
    if (fits(fullExpanded)) return { ...fullExpanded, compact: false };
  }

  const compactCard = { width: card.width, height: card.compactHeight, minHeight: card.minHeight };
  const compactInArea = placeGuideCard({ area, hole, placement, card: compactCard });
  if (fits(compactInArea)) return { ...compactInArea, compact: true };

  if (canExpand) {
    const compactExpanded = placeGuideCard({ area: expanded, hole, placement, card: compactCard });
    if (!compactExpanded.overlaps || compactInArea.overlaps) return { ...compactExpanded, compact: true };
  }

  return { ...compactInArea, compact: true };
}
