import { useTradingGuideFacts } from '../../features/quest/useTradingGuideFacts';
import { questNavigationAllowed } from '../../features/quest/questNavigationGuard';
import { walletFundingMessage, walletFundingState, type FundingAction } from '../../features/wallet/walletFunding';
import WalletFundingNotice from '../../components/tradingAccount/WalletFundingNotice';
import WalletFundingSheet, { type FundingRequest } from '../wallet/WalletFundingSheet';
import { useQuestGuide } from '../../features/quest/QuestGuideProvider';
import { captureQuestGuideCommand, questGuideTarget, registerQuestGuideReveal } from '../../features/quest/questGuideBridge';
import QuestTarget from '../../features/quest/QuestTarget';
import FuturesLimitEntryForm from './FuturesLimitEntryForm';
import FuturesConditionalEntryForm, {
  FuturesConditionalFields,
  emptyFuturesConditionalDraft,
  type FuturesConditionalDraft,
} from './FuturesConditionalEntryForm';
import FuturesInstrumentSheet from './FuturesInstrumentSheet';
import FuturesCloseResultSheet, { type FuturesClosed } from './FuturesCloseResultSheet';
import FuturesCloseSheet, { type FuturesCloseRequest } from './FuturesCloseSheet';
import FuturesAmountField from './FuturesAmountField';
import FuturesLeverageSelect, { type FuturesLeverageSheet } from './FuturesLeverageSelect';
import PendingOrders from '../asset/PendingOrders';
import SeasonEntryNotice from '../../components/tradingAccount/SeasonEntryNotice';
import { useSeasonEntryRequired } from '../../features/generalSeason/useGeneralSeason';
import OrderSideSegment from '../order/OrderSideSegment';
import OrderTypeSelect from '../order/OrderTypeSelect';
import OrderConfirmSheet, { confirmAssetLabel, useOrderConfirm, type OrderConfirmRow } from '../order/OrderConfirmSheet';
import { formatEnteredAmount } from '../order/stockOrderSummary';
import OrderNumberInput, { orderInputStyle } from '../order/OrderNumberInput';
import React, { useEffect, useRef, useState } from "react";
import TpSlSheet, { type TpSlTarget } from "../../features/conditional/tpsl/TpSlSheet";
import { tpSlCountSummary } from "../../features/conditional/tpSlModel";
import { getFuturesTpSlSettings } from "../../features/futures/tpSlApi";
import {
  Keyboard,
  KeyboardAvoidingView,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from "../../theme/native";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useIsFocused } from "@react-navigation/native";
import type { FuturesScreenProps } from "../../app/navigation/types";
import { useTradingAccount } from "../../features/tradingAccount/TradingAccountContext";
import { useAdminDiagnostics } from "../../features/auth/useAdminDiagnostics";
import { resolveAccountBinding } from "../../features/tradingAccount/accountBinding";
import { getTradingAccount } from "../../features/tradingAccount/api";
import { QUERY_KEYS } from "../../constants/queryKeys";
import {
  changeFuturesLeverage,
  executeFutures,
  getFuturesConditionalEntries,
  getFuturesInstruments,
  getFuturesPositions,
  getFuturesFinalSettlement,
  getFuturesInstrumentCandles,
  FUTURES_CHART_REFRESH_MS,
  type Direction,
  type MarginMode,
  type Operation,
  type FuturesCommand,
  type FuturesInstrument,
  type FuturesPosition,
  type FuturesPositions,
} from "../../features/futures/api";
import {
  freshFuturesEvaluation,
  freshFuturesEvidence,
  freshFuturesReference,
  futuresPriceBasisLabel,
  futuresServerNow,
  futuresActionAllowed,
  futuresInputError,
  futuresMarkNotice,
  positionCommand,
} from "../../features/futures/policy";
import { COLLATERAL_SHORT, MAINTENANCE_SHORT, futuresErrorMessage } from "../../features/futures/orderFeedback";
import { futuresCapAmount, futuresCapProblem, isCapRefusal } from "../../features/futures/entryLimit";
import { useFuturesEntryLimit } from "../../features/futures/useFuturesEntryLimit";
import {
  FUTURES_PREVIOUS_DAY_RETRY_MS,
  FUTURES_PREVIOUS_DAY_WINDOW,
  futuresPreviousDayChange,
  futuresPreviousDayChangeLabel,
  futuresPreviousDayChangeValue,
  futuresPreviousDayClose,
  futuresPreviousUtcDayStart,
} from "../../features/futures/detailDisplay";
import { futuresHolding, getFuturesPositionDisplay } from "../../features/futures/positionDisplay";
import {
  futuresAmountAtRatio,
  futuresAmountExceeds,
  futuresAmountRatio,
  futuresCapacityWithin,
  futuresEntryCapacity,
  futuresEntryEstimate,
  futuresEstimatedLiquidationPrice,
  futuresPrice,
  futuresQuantityForAmount,
} from "../../features/futures/orderSizing";
import {
  DEFAULT_ORDER_METHOD,
  getFuturesConditionalGate,
  getFuturesOrderMethodOptions,
  isOrderMethodSelectable,
  type OrderMethod,
} from '../../features/order/orderMethods';
import { BUY_COLOR, SELL_COLOR } from '../../features/order/sideColors';
import {
  getSessionGeneration,
  isCurrentSession,
} from "../../services/api/sessionOwnership";
import { getApiErrorInfo, getErrorMessageFromCode } from "../../services/api/errorMapper";
import { createIdempotencyKey } from "../../utils/idempotency";
import { formatAssetPrice, formatDisplayDecimal, formatUsd } from "../../utils/format";
import { useFocusedInputScroll } from "../../hooks/useFocusedInputScroll";
import { semantic } from "../../theme/tokens";
import { SafeAreaView, useSafeAreaInsets } from "../../theme/safeArea";
import CTAButton from "../../components/common/CTAButton";
import ErrorNotice from "../../components/states/ErrorNotice";
import ErrorState from "../../components/states/ErrorState";
import AdminDiagnosticPanel from "../../components/states/AdminDiagnosticPanel";
import FullPageLoading from "../../components/states/FullPageLoading";
import FuturesPositionCard from './FuturesPositionCard';
import FuturesOrderBookCard from './FuturesOrderBookCard';
import {
  FooterInsetSpacer,
  OrderAsidePortal,
  OrderAsideProvider,
  OrderAsideSlot,
  useOrderAsideFilled,
  useOrderPriceFill,
  useOrderPriceTarget,
} from '../order/OrderAside';
import {
  ChartToolIcon,
  FooterFigures,
  HeaderTool,
  OpenSection,
  OrderBookToolIcon,
  TradingFooter,
  TradingHeader,
  TradingStatusFrame,
  TradingTabs,
  useCompactTradingChrome,
  type FooterFigure,
} from '../order/TradingFrame';
import { useOrderTones } from '../order/orderTones';

export default function FuturesScreen(props: FuturesScreenProps) {
  const { accountId, instrumentId, direction } = props.route.params;
  // The sticky footer and the book's price fill belong to the keyed screen's
  // form; the provider outlives a re-key (each owner empties its own part).
  return (
    <OrderAsideProvider>
      <BoundFuturesScreen key={`${accountId}:${instrumentId ?? ""}:${direction ?? ""}:${getSessionGeneration()}`} {...props} />
    </OrderAsideProvider>
  );
}

export type FuturesTab = 'order' | 'positions' | 'pending';
const FUTURES_TABS = [
  { key: 'order', label: '주문', testID: 'futures-tab-order', target: 'futures-tab-order' },
  { key: 'positions', label: '포지션', testID: 'futures-tab-positions', target: 'futures-tab-positions' },
  { key: 'pending', label: '대기', testID: 'futures-tab-pending', target: 'futures-tab-pending' },
] as const;
/**
 * The order column's width under which `[격리 · 10x ▾]` and `[주문 유형 ▾]`
 * no longer fit one line (at 1x font): they stack, never clip.
 */
const TRIGGER_ROW_MIN_WIDTH = 200;
// The margin trigger beside 주문방식: the row's gap, then the chip's border,
// padding and label-chevron gap, and the ▾ (which grows with the font).
const TRIGGER_ROW_GAP = 6;
const TRIGGER_CHROME = 1 * 2 + 8 * 2 + 4;
const TRIGGER_CHEVRON = 12;
/** `격리 · 10x` at 14px bold before the device has measured it: the words, then each digit. */
const estimateTriggerLabel = (leverage: string, fontScale: number) => (3.3 + 0.65 * leverage.length) * 14 * fontScale;
/** Longer than the screen's 1 s re-render: it was not on screen meanwhile. */
const MARK_WATCH_GAP_MS = 3000;

/**
 * The futures trading screen in the order screens' frame (2026-12-24): a fixed
 * header (back, the contract picker, its Futures Last and 전일대비 as on the
 * detail, the chart and 호가 tools), the 주문 · 포지션 · 대기 tabs and, on 주문,
 * the sticky footer (가용 증거금, 예상 증거금, 예상 청산가 and the one main
 * button). 주문 shows the contract's book at the left (38%) and the trade form
 * at the right (62%: 롱/숏, `[격리 · 10x ▾] [주문 유형 ▾]`, the USD order
 * amount with − / + and quick ratios); folding the book gives the form the
 * whole width and ends its subscription. 포지션 lists the open positions (this
 * contract first) and 대기 the futures-only pending list (records are in the
 * central 거래 내역). Switching tabs or folding the book keeps every input and
 * request: the form stays mounted, hidden. The amount is the position's USD
 * notional; it becomes the contract quantity the existing commands take.
 * Two-way positions (2026-11-06): the form is the same whether or not a
 * position is held; an order of a direction opens it or adds to its open
 * position (never the other direction's), a held position's margin mode is
 * fixed, and changing leverage in the leverage sheet applies directly on
 * 설정하기. Reducing and closing stay in each card's 포지션 종료.
 * Futures keeps its own financial rules: execution on Futures Last, valuation
 * and liquidation on Mark (평가 기준가), an individual liquidation price for
 * isolated positions only.
 */
export function BoundFuturesScreen({ route, navigation }: FuturesScreenProps) {
  const accountId = route.params.accountId;
  const guide = useQuestGuide();
  const { width, fontScale } = useWindowDimensions();
  const isAdmin = useAdminDiagnostics();
  const { accounts, selectedAccountId, isLoading, isError, error, refetchAccounts } = useTradingAccount();
  const binding = resolveAccountBinding({
    boundAccountId: accountId,
    selectedAccountId,
    accounts,
    accountsLoading: isLoading,
  });
  const bound = binding.state === "bound";
  // The running general season waits for this member's choice: no new entry before it (closing stays).
  const seasonEntryRequired = useSeasonEntryRequired(accountId);
  const focused = useIsFocused();
  const queryClient = useQueryClient();
  const inputScroll = useFocusedInputScroll();
  // The 포지션 / 대기 lists scroll on their own (each tab keeps its place).
  const listScroll = useFocusedInputScroll();
  const insets = useSafeAreaInsets();
  const tones = useOrderTones();
  const [tab, setTab] = useState<FuturesTab>('order');
  // A list tab mounts on its first visit and stays (hidden) afterwards.
  const [visited, setVisited] = useState<ReadonlySet<FuturesTab>>(() => new Set(['order']));
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const selectTab = (next: FuturesTab) => {
    setTab(next);
    setVisited((previous) => (previous.has(next) ? previous : new Set([...previous, next])));
  };
  // The contract's book: shown by default, folded from the header.
  const [bookOpen, setBookOpen] = useState(true);
  // Small phones and large fonts with the keyboard up: the price line and the
  // footer's figures step aside for the field being typed.
  const chrome = useCompactTradingChrome();
  const { revealView } = inputScroll;
  const revealList = listScroll.revealView;
  useEffect(() => {
    // The guide scrolls the open tab's own list (never for the fixed header, tabs and footer).
    registerQuestGuideReveal('futures', (node) => (tabRef.current === 'order' ? revealView : revealList)(node, 'start'));
    return () => { registerQuestGuideReveal('futures', null); };
  }, [revealView, revealList]);
  const goBack = () => {
    if (navigation.canGoBack?.() === false) navigation.navigate('Market');
    else navigation.goBack();
  };
  const [, setClock] = useState(Date.now());
  const clock = Date.now();
  // When this contract's Mark was last seen fresh (or first watched): only how
  // long a member has gone without one, for what the screen says. Written
  // during render like `scope`; no order or limit reads it.
  const markSeen = useRef({ instrumentId: "", at: clock, renderedAt: clock });
  const [selectedId, setSelectedId] = useState(route.params.instrumentId ?? "");
  const [instrumentSheetOpen, setInstrumentSheetOpen] = useState(false);
  // The detail's 매수하기 / 매도하기 open a new long / short entry; long otherwise.
  const [direction, setDirection] = useState<Direction>(route.params.direction ?? "long");
  // The user's own margin mode and leverage choices for a new entry. Null
  // follows the open position of the selected direction (its fixed margin mode,
  // its current leverage), else 격리 and 1x.
  const [marginChoice, setMarginChoice] = useState<MarginMode | null>(null);
  const [leverageChoice, setLeverageChoice] = useState<string | null>(null);
  const [leverageSheet, setLeverageSheet] = useState<FuturesLeverageSheet>(null);
  const [controlsWidth, setControlsWidth] = useState(0);
  const [triggerLabelWidth, setTriggerLabelWidth] = useState(0);
  // A flat side is an explicit target too. Never re-bind an open draft to a fill.
  const leverageTarget = useRef<{
    epoch: number;
    instrumentId: string;
    direction: Direction;
    position?: Pick<FuturesPosition, 'id' | 'leverage' | 'quantity' | 'averageEntryPrice' | 'marginMode'>;
  } | null>(null);
  // The USD order amount: the notional to open, add or reduce (never contracts).
  const [amount, setAmount] = useState("");
  // The quick ratio the amount was written from (kept through cent rounding).
  const [chosenRatio, setChosenRatio] = useState<number | null>(null);
  const [ratioMessage, setRatioMessage] = useState<string | null>(null);
  // Like the spot order form, every contract starts at 시장가.
  const [method, setMethod] = useState<OrderMethod>(DEFAULT_ORDER_METHOD);
  const [methodSheetOpen, setMethodSheetOpen] = useState(false);
  const [limitPrice, setLimitPrice] = useState("");
  const [limitBusy, setLimitBusy] = useState(false);
  const [conditionalDraft, setConditionalDraft] = useState<FuturesConditionalDraft>(emptyFuturesConditionalDraft);
  const [conditionalBusy, setConditionalBusy] = useState(false);
  // The one position card whose TP/SL panel is open.
  const [tpSlTarget, setTpSlTarget] = useState<TpSlTarget | null>(null);
  // The position whose 포지션 종료 sheet is open, that sheet's last refusal,
  // and the confirmed fill whose result shows in its place (16).
  const [closeTarget, setCloseTarget] = useState<string | null>(null);
  const [closeError, setCloseError] = useState<{ cause: unknown; message: string } | null>(null);
  const [closed, setClosed] = useState<FuturesClosed | null>(null);
  // Last refusal or lost-answer error of a direct leverage change from the sheet.
  const [leverageError, setLeverageError] = useState<{ cause: unknown; message: string } | null>(null);
  const [uncertainLeverage, setUncertainLeverage] = useState<number | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [collateralAttempted, setCollateralAttempted] = useState(false);
  const [notice, setNotice] = useState<string | { positionId: string; leverage: number; message: string } | null>(null);
  // 이체 into the Futures wallet, opened over this screen (the selected account,
  // which a bound screen is); leaving the screen or the account closes it.
  const [funding, setFunding] = useState<FundingRequest | null>(null);
  useEffect(() => { if (!bound || !focused) setFunding(null); }, [bound, focused]);
  const scope = useRef({ key: "", epoch: 0, mounted: true });
  const session = getSessionGeneration();
  const scopeKey = `${accountId}:${selectedAccountId}:${bound}:${session}`;
  if (scope.current.key !== scopeKey)
    scope.current = {
      key: scopeKey,
      epoch: scope.current.epoch + 1,
      mounted: true,
    };
  const action = useRef<{
    /** The trade form or a position's 포지션 종료 sheet: where its result is shown. */
    origin: 'form' | 'close';
    /** A close's contract, for its result. */
    symbol?: string;
    reportQuestCommand: ReturnType<typeof captureQuestGuideCommand>;
    signature: string;
    command: FuturesCommand;
    epoch: number;
    session: number;
    uncertain?: boolean;
  } | null>(null);
  const submitLock = useRef(false);
  useEffect(() => {
    scope.current.mounted = true;
    return () => {
      scope.current.mounted = false;
    };
  }, []);
  // The freshness clock runs while this screen is on screen: under the
  // full-screen chart or behind another tab it re-rendered this whole screen
  // every second for nothing (an unfocused screen already counts as unwatched).
  useEffect(() => {
    if (!focused) return undefined;
    setClock(Date.now());
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [focused]);
  const instruments = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.futures.instruments(accountId),
    queryFn: ({ signal }) => getFuturesInstruments(accountId, signal),
    enabled: bound && focused,
    refetchInterval: 2000,
    retry: false,
  });
  const positions = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.futures.positions(accountId),
    queryFn: ({ signal }) => getFuturesPositions(accountId, signal),
    enabled: bound && focused,
    refetchInterval: 2000,
    retry: false,
  });
  // Live conditional entries; their capabilities gate a new 조건주문.
  const conditionalEntries = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.futures.conditionalEntries(accountId, 'open'),
    queryFn: ({ signal }) => getFuturesConditionalEntries(accountId, 'open', signal),
    enabled: bound && focused,
    refetchInterval: 4000,
    retry: false,
  });
  // Live independent 손절가/익절가 of the open lifetimes (counts on the cards).
  const tpSl = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.futures.tpSl(accountId, 'open'),
    queryFn: ({ signal }) => getFuturesTpSlSettings(accountId, 'open', signal),
    enabled: bound && focused,
    refetchInterval: 4000,
    retry: false,
  });
  const tpSlRows = !tpSl.isError && tpSl.data?.tradingAccountId === accountId ? tpSl.data.settings : null;
  const final = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.futures.finalSettlement(accountId),
    queryFn: ({ signal }) => getFuturesFinalSettlement(accountId, signal),
    enabled: bound && focused,
    retry: false,
  });
  // 전일대비 in the header: the detail's basis (this contract's settled 1d
  // close of the previous UTC day against its fresh Futures Last), read for
  // the contract the screen shows; never Spot or Mark.
  const instrumentsClock = futuresServerNow(instruments.data, clock);
  const dayInstrumentId = selectedId || (instruments.isError ? undefined : instruments.data?.instruments[0]?.id)
    || positions.data?.positions[0]?.instrumentId || "";
  const dayInstrument = (instruments.isError ? undefined : instruments.data?.instruments.find((i) => i.id === dayInstrumentId))
    ?? positions.data?.positions.find((p) => p.instrumentId === dayInstrumentId)?.instrument;
  const daily = useQuery({
    queryKey: QUERY_KEYS.futuresMarket.previousDayCandles(dayInstrumentId, futuresPreviousUtcDayStart(instrumentsClock)),
    queryFn: ({ signal }) => getFuturesInstrumentCandles(dayInstrumentId, FUTURES_PREVIOUS_DAY_WINDOW, signal),
    enabled: bound && focused && !!dayInstrument,
    refetchInterval: (query) => (bound && focused
      ? futuresPreviousDayClose(query.state.data, dayInstrument, instrumentsClock)
        ? FUTURES_CHART_REFRESH_MS['1d'] : FUTURES_PREVIOUS_DAY_RETRY_MS
      : false),
    retry: false,
  });
  // The 5x cap on the account's Futures positions (never in beginner mode),
  // with what it would do to the limit entry being written.
  const limitDraft = method === "limit" ? futuresQuantityForAmount(amount, futuresPrice(limitPrice), "") : null;
  const entryLimit = useFuturesEntryLimit({
    accountId,
    enabled: binding.state === "bound" && binding.account.mode !== "beginner" && focused && tab === "order",
    draft: limitDraft?.state === "ready" && dayInstrumentId
      ? { instrumentId: dayInstrumentId, direction, quantity: limitDraft.quantity, limitPrice: limitPrice.trim() } : null,
  });
  // The account's trade fee rate, the policy the server charges (shared with
  // the spot order form's cache entry). The ratio slider keeps room for it.
  const tradingAccount = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.detail(accountId),
    queryFn: () => getTradingAccount(accountId),
    enabled: bound,
  });
  const feeRate = !tradingAccount.isError && tradingAccount.data?.id === accountId
    ? tradingAccount.data.feePolicy?.tradeFeeRate ?? null
    : null;
  const current = (request: { epoch: number; session: number }) =>
    scope.current.mounted &&
    request.epoch === scope.current.epoch &&
    isCurrentSession(request.session);
  const mutation = useMutation({
    mutationFn: (request: NonNullable<typeof action.current>) =>
      executeFutures(accountId, request.command),
    onSuccess: (result, request) => {
      if (!isCurrentSession(request.session)) return;
      for (const queryKey of [
        QUERY_KEYS.tradingAccount.quests(accountId),
        QUERY_KEYS.tradingAccount.futures.all(accountId),
        QUERY_KEYS.tradingAccount.protections.all(accountId),
        QUERY_KEYS.tradingAccount.futuresCollateral(accountId),
        QUERY_KEYS.tradingAccount.walletsAll(accountId),
        QUERY_KEYS.tradingAccount.portfolioAll(accountId),
        QUERY_KEYS.tradingAccount.generalSeason.qualificationAll(accountId),
        QUERY_KEYS.ranking.all,
        QUERY_KEYS.record.all,
      ])
        void queryClient.invalidateQueries({ queryKey });
      if (!current(request)) return;
      const execution = result.execution;
      const practiced = request.reportQuestCommand({ kind: 'futures', accountId, positionId: execution.positionId, direction: execution.direction, operation: execution.operation, leverage: execution.leverage, quantityAfter: execution.positionAfter.quantity, summary: '선물 실행 기록이 확인됐어요.' });
      action.current = null;
      if (request.origin === 'close') {
        // The sheet closes on its fill; the trade form's draft is left as it was.
        setCloseTarget(null);
        setCloseError(null);
        // A beginner quest's own close is reviewed by its guide, as its orders are.
        if (!practiced) setClosed({ accountId, executionId: execution.id, whole: execution.operation === 'close', symbol: request.symbol ?? '',
          direction: execution.direction, leverage: execution.leverage });
        return;
      }
      setFailure(null);
      setAmount("");
      setChosenRatio(null);
      // The chosen leverage stays; positions refresh carries the latest state.
      setNotice(
        `${operationLabel[result.execution.operation]} 체결 완료 · 수수료 $${formatUsd(result.execution.feeAmount)}`,
      );
    },
    onError: (error, request) => {
      if (current(request)) {
        const info = getApiErrorInfo(error);
        // Only a lost or failed response may have executed: that one keeps its
        // key for the same-request check. A clear refusal (4xx) did not fill.
        request.uncertain = !info.hasResponse || (info.status ?? 0) >= 500;
        if (!request.uncertain) action.current = null;
        const message = futuresErrorMessage(info.serverCode, request.uncertain, error);
        if (isCapRefusal(info.serverCode))
          void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.tradingAccount.futures.entryLimits(accountId) });
        if (request.origin === 'close') { setCloseError({ cause: error, message }); return; }
        setFailure(error);
        setNotice(message);
      }
    },
    onSettled: () => {
      submitLock.current = false;
    },
  });
  // Direct leverage change of an open position on 설정하기 (idempotent on uncertain answer).
  const leverageAction = useRef<{
    accountId: string;
    positionId: string;
    command: { leverage: number; fromLeverage: number; idempotencyKey: string };
    epoch: number;
    session: number;
    uncertain?: boolean;
  } | null>(null);
  const leverageMutation = useMutation({
    mutationFn: async (request: NonNullable<typeof leverageAction.current>) => {
      const result = await changeFuturesLeverage(request.accountId, request.positionId, request.command);
      if (result.tradingAccountId !== request.accountId || result.position.id !== request.positionId ||
          result.position.leverage !== request.command.leverage ||
          result.leverageChange.fromLeverage !== request.command.fromLeverage ||
          result.leverageChange.toLeverage !== request.command.leverage)
        throw new Error('FUTURES_LEVERAGE_RESULT_MISMATCH');
      return result;
    },
    onSuccess: (result, request) => {
      if (!isCurrentSession(request.session)) return;
      const id = request.accountId;
      const positionsKey = QUERY_KEYS.tradingAccount.futures.positions(id);
      // A pre-change poll must not restore its old snapshot on cancellation.
      void queryClient.cancelQueries({ queryKey: positionsKey });
      queryClient.setQueryData<FuturesPositions>(positionsKey, (previous) => {
        if (!previous || previous.tradingAccountId !== id || queryClient.getQueryState(positionsKey)?.status !== 'success')
          return undefined;
        // A late receipt (including a replay) cannot supersede a newer lifetime or update.
        const held = previous.positions.find(item => item.id === request.positionId);
        if (!held || Date.parse(held.updatedAt ?? previous.evaluatedAt) > Date.parse(result.changedAt)) return undefined;
        // Only entry terms are confirmed by the receipt. Drop the old valuation
        // for every observer until GET positions replaces it as a whole.
        return {
          ...previous,
          positions: previous.positions.map((item) => item.id !== request.positionId ? item : {
            ...item,
            ...result.position,
            updatedAt: result.changedAt,
            markState: 'unavailable_or_stale',
            markPrice: null,
            markEvidence: null,
            markNotional: null,
            markUnrealizedPnl: null,
            roi: null,
            risk: null,
          }),
          collateral: { ...result.collateral, freeCollateral: null },
          cross: { ...previous.cross, metrics: null },
        };
      });
      for (const queryKey of [
        QUERY_KEYS.tradingAccount.futures.all(id),
        QUERY_KEYS.tradingAccount.futuresCollateral(id),
        QUERY_KEYS.tradingAccount.walletsAll(id),
        QUERY_KEYS.tradingAccount.portfolioAll(id),
      ])
        void queryClient.invalidateQueries({ queryKey });
      if (!current(request)) return;
      leverageTarget.current = null;
      leverageAction.current = null;
      setUncertainLeverage(null);
      setLeverageError(null);
      setLeverageChoice(null);
      setLeverageSheet(null);
      setFailure(null);
      setNotice({
        positionId: request.positionId,
        leverage: result.position.leverage,
        message: `레버리지 ${result.leverageChange.fromLeverage}x → ${result.leverageChange.toLeverage}x 변경 완료`,
      });
    },
    onError: (error, request) => {
      if (!isCurrentSession(request.session)) return;
      const info = getApiErrorInfo(error);
      // Refresh the original account even if the user has since left the screen.
      request.uncertain = !info.hasResponse || (info.status ?? 0) >= 500;
      if (request.uncertain || info.serverCode === 'FUTURES_POSITION_CHANGED' || info.serverCode === 'FUTURES_POSITION_NOT_FOUND')
        void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.tradingAccount.futures.positions(request.accountId) });
      if (!current(request)) return;
      if (!request.uncertain) {
        leverageAction.current = null;
        setUncertainLeverage(null);
      } else {
        setUncertainLeverage(request.command.leverage);
      }
      setLeverageError({
        cause: error,
        message: request.uncertain
          ? '변경 여부를 확인해야 해요. 같은 요청으로 다시 확인해 주세요.'
          : info.serverCode === 'BEGINNER_FEATURE_LOCKED'
            ? getErrorMessageFromCode(info.serverCode)
            : futuresErrorMessage(info.serverCode, false),
      });
    },
  });
  const confirm = useOrderConfirm();
  const pendingResult = !!action.current?.uncertain && current(action.current);
  const retryResult = () => {
    if (!action.current || !pendingResult || submitLock.current) return;
    submitLock.current = true;
    mutation.mutate(action.current);
  };
  // The terms the form shows for a contract: an open position always owns its
  // leverage (changed directly via 설정하기); a new entry uses the user's choices.
  const formTerms = (contractId: string | undefined) => {
    const held = positions.data?.positions.find((p) => p.instrumentId === contractId && p.direction === direction);
    return {
      held,
      marginMode: marginChoice ?? held?.marginMode ?? 'isolated',
      leverage: held ? String(held.leverage) : (leverageChoice ?? '1'),
    };
  };
  const guideTerms = formTerms(selectedId || instruments.data?.instruments[0]?.id || positions.data?.positions[0]?.instrumentId);
  const practicePosition = positions.data?.positions.find(p => p.id === guide?.active?.positionId)
    ?? positions.data?.positions.find(p => p.instrumentId === selectedId && p.direction === direction)
    ?? positions.data?.positions.find(p => p.instrumentId === selectedId);
  useTradingGuideFacts({ screen: 'futures', accountId, tab, direction, leverage: Number(guideTerms.leverage), marginMode: guideTerms.marginMode,
    leverageSheet: leverageSheet ?? undefined, positionSheetOpen: !!closeTarget || !!tpSlTarget || !!closed, confirmOpen: confirm.asked !== null,
    positionId: practicePosition?.id, positionDirection: practicePosition?.direction, pending: mutation.isPending,
    blocked: (guide?.active?.step === 5 ? positions.data?.capabilities.canClose : positions.data?.capabilities.canOpen) !== true }, focused && bound);
  // The stack header and the tab bar are hidden here: every state keeps a way back.
  const status = (node: React.ReactNode) => <TradingStatusFrame onBack={goBack} title="암호화폐 선물">{node}</TradingStatusFrame>;
  if (binding.state === "loading")
    return status(<FullPageLoading message="선물 계정을 확인하고 있습니다." />);
  if (isError)
    return status(<ErrorState error={error} title="계정 정보를 불러오지 못했습니다." onRetry={() => void refetchAccounts()} />);
  if (!bound)
    return status(
      <View style={[styles.card, styles.unbound]}>
        <Text style={styles.heading}>선택한 계정이 변경되었습니다.</Text>
        <Text style={styles.muted}>마켓에서 선물 상품을 다시 선택해주세요.</Text>
        <CTAButton label="마켓으로" onPress={() => navigation.navigate("Market")} />
      </View>,
    );
  if (positions.isPending || instruments.isPending)
    return status(<FullPageLoading message="선물 정보를 불러오고 있습니다." />);
  // Do not render a previous successful financial value after a failed refresh.
  if (positions.isError || !positions.data)
    return status(
      <ErrorState
        error={positions.error}
        title="선물 정보를 불러오지 못했습니다."
        message="잠시 후 다시 시도해주세요."
        onRetry={() => void positions.refetch()}
      />,
    );
  const data = positions.data;
  const allInstruments = instruments.isError
    ? []
    : (instruments.data?.instruments ?? []);
  const instrument =
    allInstruments.find((i) => i.id === selectedId) ??
    data.positions.find((p) => p.instrumentId === selectedId)?.instrument ??
    (selectedId ? undefined : allInstruments[0] ?? data.positions[0]?.instrument);
  // The open position of the selected contract AND direction: an order adds
  // to it; the other direction's position is never touched from the form.
  const { held: position, marginMode, leverage } = formTerms(instrument?.id);
  const selectedOperation: Operation = position ? "increase" : "open";
  // A position's margin mode is fixed for its lifetime: another mode cannot add to it.
  const marginLocked = !!position && marginMode !== position.marginMode;
  // Each read is judged on its own server clock (evaluatedAt + time since the
  // request was sent), not on the device clock: a device a second or two ahead
  // of the server made a fresh Mark flash "Mark 확인 불가" before every poll.
  const positionsNow = futuresServerNow(data, clock);
  const instrumentsNow = futuresServerNow(instruments.data, clock);
  // The position the 포지션 종료 sheet is open for, read live (null once gone),
  // with its own Mark (as its card shows it) and its own Futures Last.
  const closePosition = closeTarget ? data.positions.find((p) => p.id === closeTarget) ?? null : null;
  const closeView = closePosition ? {
    markFresh: getFuturesPositionDisplay(futuresHolding(closePosition), data.evaluatedAt, positionsNow).fresh,
    referenceFresh: !!futuresPrice(closePosition.referencePrice)
      && freshFuturesReference(closePosition.referencePriceEvidence, positionsNow),
  } : { markFresh: false, referenceFresh: false };
  const timely = freshFuturesEvaluation(data.evaluatedAt, positionsNow);
  const crossFresh = data.positions
    .filter((p) => p.marginMode === "cross")
    .every(
      (p) =>
        p.markState === "fresh" && freshFuturesEvidence(p.markEvidence, positionsNow),
    );
  const markFresh =
    !!futuresPrice(position ? position.markPrice : instrument?.markPrice) &&
    timely &&
    crossFresh &&
    (position
      ? position.markState === "fresh" &&
        freshFuturesEvidence(position.markEvidence, positionsNow)
      : freshFuturesEvaluation(instruments.data?.evaluatedAt, instrumentsNow) &&
        instrument?.markState === "fresh" &&
        freshFuturesEvidence(instrument.markEvidence, instrumentsNow));
  // The screen re-renders every second while in front. Out of focus (the chart
  // screen over it) or after a longer silence (the app in the background) it
  // was not reading, so a Mark gone stale meanwhile is timed again from now.
  const seen = markSeen.current;
  const unwatched = !focused || clock - seen.renderedAt > MARK_WATCH_GAP_MS;
  if (markFresh || unwatched || seen.instrumentId !== (instrument?.id ?? ""))
    markSeen.current = { instrumentId: instrument?.id ?? "", at: clock, renderedAt: clock };
  else seen.renderedAt = clock;
  // A short gap is the Mark's own recovery: an admin sees it at once, a member
  // only once it lasts (FUTURES_MARK_NOTICE_DELAY_MS); until then the Mark is
  // being checked. Orders still follow markFresh below, never this.
  const markMissingForMs = clock - markSeen.current.at;
  const markNotice = futuresMarkNotice(markFresh, markMissingForMs, isAdmin);
  const reference = position
    ? position.referencePrice
    : instrument?.referencePrice;
  const referenceFresh =
    !!reference &&
    freshFuturesReference(
      position
        ? position.referencePriceEvidence
        : instrument?.referencePriceEvidence,
      position ? positionsNow : instrumentsNow,
    );
  const selectedLeverage = leverage;
  const orderDirection = direction;
  const orderMarginMode = marginMode;
  const baseSymbol = instrument?.underlying.symbol.replace(/USDT$/u, "") ?? "";
  // The price an amount becomes contracts at: the current Futures Last for
  // 시장가, the entry price for 지정가, and for 조건주문 the watch (시장가 after
  // the trigger) or its limit price. Without a valid one nothing is converted.
  const marketPrice = futuresPrice(referenceFresh ? reference : null);
  const conditionalLimit = conditionalDraft.executionType === "limit";
  const basisPrice = method === "limit"
    ? futuresPrice(limitPrice)
    : method === "conditional"
      ? futuresPrice(conditionalLimit ? conditionalDraft.limitPrice : conditionalDraft.triggerPrice)
      : marketPrice;
  const unpriced = method === "limit"
    ? "진입 지정가를 입력하면 계약 수량을 계산합니다."
    : method === "conditional"
      ? conditionalLimit ? "주문가격(지정가)을 입력하면 계약 수량을 계산합니다." : "감시가격을 입력하면 계약 수량을 계산합니다."
      : "현재 선물 Last를 확인할 수 없어 계약 수량을 계산할 수 없습니다.";
  const sizing = futuresQuantityForAmount(amount, basisPrice, unpriced);
  // The form only enters (a new position or an add); a reduce or close is the
  // position card's 포지션 종료.
  const effectiveOperation: Operation = selectedOperation;
  const selectedQuantity = sizing.state === "ready" ? sizing.quantity : "";
  const amountError = sizing.state === "invalid" || sizing.state === "unpriced" || sizing.state === "tooSmall"
    ? sizing.message : null;
  const inputError = amountError ?? futuresInputError(
    selectedQuantity,
    selectedLeverage,
    effectiveOperation,
    position,
  );
  const covered = allInstruments.some((i) => i.id === instrument?.id);
  const allowed =
    focused &&
    !seasonEntryRequired &&
    !pendingResult &&
    covered &&
    !!instrument &&
    !marginLocked &&
    futuresActionAllowed(
      data.capabilities,
      effectiveOperation,
      markFresh,
      referenceFresh,
    );
  // A command in flight, an unresolved result or a held limit/conditional
  // entry keeps the contract, side and method that request was made with.
  const locked = mutation.isPending || pendingResult || limitBusy || conditionalBusy || leverageMutation.isPending;
  const collateralKnown = timely && crossFresh;
  // 100% of an entry: what the free collateral carries after margin, fee and
  // the server's Cross/maintenance checks (an estimate; the server decides).
  const capacity = method !== "conditional" && !markFresh
    ? { state: "unavailable" as const, reason: "mark" as const }
    : futuresEntryCapacity({
      freeCollateral: collateralKnown ? data.collateral.freeCollateral : null,
      crossBase: collateralKnown ? data.cross.metrics?.crossBaseCollateral : null,
      liquidationBuffer: collateralKnown ? data.cross.metrics?.liquidationBuffer : null,
      leverage: Number(selectedLeverage),
      feeRate,
      marginMode: orderMarginMode,
      direction: orderDirection,
      price: basisPrice,
      // Deferred estimates keep the existing fill-time pricing assumption.
      // Market/limit entries still require fresh Mark evidence above.
      deferred: method !== "market",
      mark: method === "market" && markFresh ? (position?.markPrice ?? instrument?.markPrice ?? null) : null,
      opening: !position,
    });
  // 100% is the smaller of the collateral and the room under the 5x cap. A
  // market entry counts at Mark there; a limit entry at its price.
  const { cap } = entryLimit;
  const capAmount = futuresCapAmount(cap, method === "market"
    ? { price: marketPrice, mark: futuresPrice(position?.markPrice ?? instrument?.markPrice) } : null);
  const sized = futuresCapacityWithin(capacity, capAmount);
  const ratioBase = sized.state === "ready" ? sized.max : null;
  const ratioReason = capacity.state === "unavailable"
    ? capacity.reason === "fee"
      ? tradingAccount.isError ? "수수료 정보를 확인할 수 없어 비율을 계산할 수 없습니다." : "수수료 정보를 확인하는 중입니다."
      : capacity.reason === "mark"
        ? markNotice ? "평가 기준가를 확인할 수 없어 주문 가능 금액을 계산할 수 없습니다." : "가격을 확인하는 중입니다."
        : capacity.reason === "price" ? unpriced
        : capacity.reason === "maintenance" ? MAINTENANCE_SHORT
          : "사용 가능한 담보를 평가하는 중입니다."
    : cap.state === "checking" ? "총자산을 확인하는 중입니다."
    : cap.state === "unknown" ? "총자산을 확인할 수 없어 비율을 계산할 수 없습니다."
    : ratioBase === "0" ? "주문가능 금액이 없습니다." : null;
  const amountAtRatio = (ratio: number) => (ratioBase ? futuresAmountAtRatio(ratioBase, ratio) : null);
  // The chosen quick ratio survives cent rounding only while it still writes this amount.
  const activeRatio = !ratioReason && chosenRatio !== null
    && (chosenRatio === 0 ? amount === "" : amountAtRatio(chosenRatio) === amount.trim())
    ? chosenRatio : null;
  const displayedRatio = activeRatio ?? (ratioReason ? 0 : futuresAmountRatio(amount, ratioBase));
  // Live pre-checks (the server still decides): no free collateral, or an
  // amount above what it carries, is refused here; unknown is never short.
  // The cap is judged for a conditional entry only when it fires.
  const capProblem = method === "conditional" ? null : futuresCapProblem(cap, capAmount, inputError ? "" : amount);
  const entryProblem = capProblem ? capProblem
    : method === "conditional" || !markFresh || !selectedQuantity || inputError
    ? null
    : capacity?.state === "unavailable" && capacity.reason === "maintenance"
      ? MAINTENANCE_SHORT
      : (collateralKnown && hasNoFreeCollateral(data.collateral.freeCollateral))
          || (capacity?.state === "ready" && futuresAmountExceeds(amount, capacity.limit))
        ? COLLATERAL_SHORT : null;
  const collateralShort = entryProblem === COLLATERAL_SHORT;
  const riskBlocked = entryProblem === MAINTENANCE_SHORT;
  const currentNotice = typeof notice === 'string' ? notice
    : notice && position?.id === notice.positionId && position.leverage === notice.leverage ? notice.message : null;
  const orderNotice = collateralAttempted ? (collateralShort ? COLLATERAL_SHORT : null)
    // The live line already says what the server's cap refusal did.
    : capProblem && failure && isCapRefusal(getApiErrorInfo(failure).serverCode) ? null : currentNotice;
  const clearFailure = () => {
    setCollateralAttempted(false);
    setFailure(null);
    setNotice(null);
  };
  const changeAmount = (value: string) => {
    if (locked) return;
    setAmount(value);
    setChosenRatio(null);
    setRatioMessage(null);
    clearFailure();
  };
  const applyRatio = (value: number) => {
    if (locked || !Number.isFinite(value)) return;
    const ratio = Math.max(0, Math.min(1, value));
    clearFailure();
    if (ratioReason) { setRatioMessage(ratioReason); return; }
    setRatioMessage(null);
    if (ratio === 0) { setAmount(""); setChosenRatio(0); return; }
    const next = amountAtRatio(ratio);
    if (!next || next === "0") { setRatioMessage("계산된 금액이 너무 작습니다."); return; }
    setAmount(next);
    setChosenRatio(ratio);
  };
  // The margin mode and leverage the form shows next: the open position of
  // that contract and direction if there is one (followed), else the values
  // shown now (kept, as before for a new position).
  const keepTerms = (contractId: string | undefined, side: Direction) => {
    const held = data.positions.some((p) => p.instrumentId === contractId && p.direction === side);
    setMarginChoice(held ? null : marginMode);
    setLeverageChoice(held ? null : leverage);
  };
  const switchDirection = (next: Direction) => {
    if (locked || next === direction) return;
    handleLeverageSheetChange(null);
    keepTerms(instrument?.id, next);
    setDirection(next);
    clearFailure();
  };
  const choose = (id: string, side: Direction = direction) => {
    if (submitLock.current || pendingResult || limitBusy || conditionalBusy || leverageMutation.isPending) return;
    setInstrumentSheetOpen(false);
    handleLeverageSheetChange(null);
    keepTerms(id, side);
    setSelectedId(id);
    setDirection(side);
    // Another contract's amount and ratio never carry over.
    setAmount("");
    setChosenRatio(null);
    setRatioMessage(null);
    clearFailure();
    action.current = null;
    // Another contract starts at 시장가 without a limit draft (the spot rule).
    setMethod(DEFAULT_ORDER_METHOD);
    setMethodSheetOpen(false);
    setLimitPrice("");
    setConditionalDraft(emptyFuturesConditionalDraft);
  };
  const conditionalGate = getFuturesConditionalGate({
    isLoading: conditionalEntries.isPending,
    isError: conditionalEntries.isError,
    data: conditionalEntries.data?.tradingAccountId === accountId ? conditionalEntries.data : null,
  });
  const methodOptions = getFuturesOrderMethodOptions(conditionalGate);
  const selectedMethodOption = methodOptions.find((option) => option.method === method);
  // A method the position state no longer allows stays shown, never submits.
  const methodUnavailableReason = selectedMethodOption?.availability.state === 'unavailable'
    ? selectedMethodOption.availability.reason : null;
  const selectMethod = (next: OrderMethod) => {
    const option = methodOptions.find((item) => item.method === next);
    if (!option || !isOrderMethodSelectable(option) || submitLock.current || pendingResult || limitBusy || conditionalBusy) return;
    setMethodSheetOpen(false);
    if (next === method) return;
    // A new method never inherits the previous method's limit or trigger draft.
    setMethod(next);
    setLimitPrice("");
    setConditionalDraft(emptyFuturesConditionalDraft);
    clearFailure();
    setRatioMessage(null);
  };
  /** The market entry's gates, applied before asking and again right before sending. */
  const entryReady = () => {
    if (method !== 'market' || !allowed || inputError || riskBlocked || capProblem || submitLock.current || !instrument) return false;
    if (collateralShort) {
      setFailure(null);
      setNotice(null);
      setCollateralAttempted(true);
      return false;
    }
    setCollateralAttempted(false);
    return true;
  };
  // The confirm sheet's order: the entered amount and terms. The contract
  // quantity follows Futures Last, as in the form, and is sent as shown.
  const entrySignature = JSON.stringify([accountId, instrument?.id, position?.id, effectiveOperation, direction, marginMode, leverage, method, amount.trim()]);
  /** The entry button: asks first; nothing is sent yet. */
  const requestEntry = () => { if (entryReady()) confirm.ask(entrySignature); };
  const submit = () => { if (entryReady()) send(); };
  /** The market open or add. */
  const send = (quantity = selectedQuantity) => {
    if (!instrument || submitLock.current) return;
    const signature = JSON.stringify([
      scope.current.epoch,
      instrument.id,
      position?.id,
      effectiveOperation,
      quantity,
      selectedLeverage,
      direction,
      marginMode,
    ]);
    if (action.current?.signature !== signature) {
      const key = createIdempotencyKey("futures");
      action.current = {
        origin: 'form',
        reportQuestCommand: captureQuestGuideCommand(),
        signature,
        epoch: scope.current.epoch,
        session,
        command: position
          ? {
              ...positionCommand(position, "increase", quantity, key),
              leverage: Number(leverage),
            }
          : {
              instrumentId: instrument.id,
              operation: "open",
              direction,
              marginMode,
              leverage: Number(leverage),
              quantity,
              idempotencyKey: key,
            },
      };
    }
    submitLock.current = true;
    setFailure(null);
    setNotice(null);
    setRatioMessage(null);
    mutation.mutate(action.current);
  };
  // A position's 포지션 종료 sheet sends the existing reduce or close command of
  // that position on this screen's one command path (same key on a retry, the
  // same lock, refresh and quest report); only where its result shows differs.
  const submitClose = (target: FuturesPosition, { operation: op, quantity }: FuturesCloseRequest) => {
    if (submitLock.current || pendingResult || limitBusy || conditionalBusy) return;
    const signature = JSON.stringify([scope.current.epoch, 'close', target.id, op, op === 'close' ? target.quantity : quantity]);
    if (action.current?.signature !== signature) {
      action.current = {
        origin: 'close',
        symbol: target.instrument.underlying.symbol,
        reportQuestCommand: captureQuestGuideCommand(),
        signature,
        epoch: scope.current.epoch,
        session,
        command: positionCommand(target, op, quantity, createIdempotencyKey("futures")),
      };
    }
    submitLock.current = true;
    setCloseError(null);
    mutation.mutate(action.current);
  };
  // The position sheets open over the screen without the form's keyboard; a
  // close waits like every other command (its card button is off meanwhile).
  const openTpSl = (positionId: string) => {
    Keyboard.dismiss();
    setTpSlTarget({ type: 'futures_position', accountId, positionId });
  };
  const openClose = (positionId: string) => {
    if (submitLock.current || pendingResult) return;
    Keyboard.dismiss();
    setCloseError(null);
    setCloseTarget(positionId);
  };
  // A position card's top (name and side, PnL, 수익률): trade that contract
  // in that direction — the form follows the position's terms, another
  // contract's draft never carries over, and nothing is ordered by the tap.
  const tradeFrom = (target: FuturesPosition) => {
    if (submitLock.current || pendingResult || limitBusy || conditionalBusy || leverageMutation.isPending) return;
    Keyboard.dismiss();
    if (target.instrumentId !== instrument?.id) choose(target.instrumentId, target.direction);
    else {
      if (target.direction !== direction) {
        handleLeverageSheetChange(null);
        setDirection(target.direction);
        clearFailure();
      }
      setMarginChoice(null);
      setLeverageChoice(null);
    }
    selectTab('order');
    inputScroll.scrollRef.current?.scrollTo({ y: 0, animated: true });
  };
  const handleLeverageSheetChange = (next: FuturesLeverageSheet) => {
    if (leverageMutation.isPending) return;
    if (next === null || leverageSheet === null) {
      leverageTarget.current = next && instrument ? {
        epoch: scope.current.epoch,
        instrumentId: instrument.id,
        direction,
        position,
      } : null;
      setLeverageError(null);
      setUncertainLeverage(null);
      leverageAction.current = null;
    }
    setLeverageSheet(next);
  };
  const leverageBlockedReason = position
    ? marginLocked
      ? `보유 ${position.direction === 'long' ? '롱' : '숏'} 포지션은 ${position.marginMode === 'cross' ? '교차' : '격리'}로 고정돼 있어 이 모드에서 레버리지를 변경할 수 없어요.`
      : !data.capabilities.canIncrease
        ? '현재 거래 제한 상태에서는 포지션 레버리지를 변경할 수 없어요.'
        : null
    : null;
  const applyLeverage = (nextLeverage: number) => {
    if (locked || !scope.current.mounted || !isCurrentSession(session)) return;
    const target = leverageTarget.current;
    const pending = leverageAction.current;
    // Block repeated taps even before React renders the pending mutation.
    if (pending && !pending.uncertain) return;
    const retry = pending?.command.leverage === nextLeverage ? pending : null;
    const latest = queryClient.getQueryState<FuturesPositions>(QUERY_KEYS.tradingAccount.futures.positions(accountId));
    const held = latest?.data?.positions.find(p => p.instrumentId === instrument?.id && p.direction === direction);
    const opened = target?.position;
    const targetChanged = !target || target.epoch !== scope.current.epoch ||
      target.instrumentId !== instrument?.id || target.direction !== direction ||
      opened?.id !== position?.id || opened?.id !== held?.id;
    const termsChanged = held && (!opened || held.tradingAccountId !== accountId ||
      held.marginMode !== opened.marginMode || held.quantity !== opened.quantity ||
      held.averageEntryPrice !== opened.averageEntryPrice ||
      (held.leverage !== opened.leverage && held.leverage !== retry?.command.leverage));
    if (!focused || targetChanged || termsChanged ||
        latest?.status !== 'success' || latest.data?.tradingAccountId !== accountId) {
      leverageTarget.current = null;
      setLeverageError({ cause: null, message: '포지션 상태가 바뀌어 레버리지를 변경하지 않았어요. 최신 상태를 확인하고 다시 열어 주세요.' });
      return;
    }
    if (!held || (!retry && nextLeverage === held.leverage)) {
      if (!held) {
        setLeverageChoice(String(nextLeverage));
        clearFailure();
      }
      handleLeverageSheetChange(null);
      return;
    }
    if (leverageBlockedReason || !latest.data.capabilities.canIncrease) {
      setLeverageError({ cause: null, message: leverageBlockedReason ?? '현재 거래 제한 상태에서는 포지션 레버리지를 변경할 수 없어요.' });
      return;
    }
    // Even if polling now shows the desired leverage, replay exactly the
    // original request, including its fromLeverage, to confirm a lost answer.
    const request = retry ? { ...retry, uncertain: false } : {
      accountId,
      positionId: held.id,
      epoch: target.epoch,
      session,
      command: {
        leverage: nextLeverage,
        fromLeverage: held.leverage,
        idempotencyKey: createIdempotencyKey('futures-leverage'),
      },
    };
    leverageAction.current = request;
    setLeverageError(null);
    clearFailure();
    leverageMutation.mutate(request);
  };
  // The entry's estimates (the server decides): 예상 수량 and 예상 수수료 under
  // the amount, 예상 증거금 and 예상 청산가 in the footer. A Cross entry has no
  // individual liquidation price (its collateral is evaluated together).
  const estimateLines: string[] = [];
  let estimatedMargin: string | null = null;
  let estimatedFee: string | null = null;
  let estimatedLiquidation: string | null = null;
  if (sizing.state === "ready") {
    estimateLines.push(`예상 수량 ${formatDisplayDecimal(sizing.quantity)} ${baseSymbol}`);
    const estimate = futuresEntryEstimate(amount, Number(selectedLeverage), feeRate);
    if (estimate) {
      estimatedMargin = estimate.margin;
      estimatedFee = estimate.fee;
      if (estimate.fee !== null) estimateLines.push(`예상 수수료 $${formatUsd(estimate.fee)}`);
    }
    const estimatedLiq = futuresEstimatedLiquidationPrice({
      marginMode: orderMarginMode,
      direction: orderDirection,
      leverage: Number(selectedLeverage),
      quantity: sizing.quantity,
      price: basisPrice,
      displayPriceDecimals: instrument?.underlying.displayPriceDecimals,
      feeRate,
      position: position && !marginLocked ? position : null,
    });
    if (!marginLocked && (!position || position.risk) && estimatedLiq.state === 'ready' && instrument)
      estimatedLiquidation = formatAssetPrice(estimatedLiq.price, 'USD', instrument.underlying.displayPriceDecimals);
  }
  const freeCollateral = collateralKnown ? data.collateral.freeCollateral : null;
  // The Futures wallet for a new entry or an increase only (a reduce or close
  // needs no money): empty when this read's balance is exactly zero; all held
  // as margin or by orders when a known free collateral is none; else silent.
  const fundingState = timely
    ? walletFundingState(data.collateral.balanceAmount, freeCollateral === null ? null : hasNoFreeCollateral(freeCollateral) ? '0' : freeCollateral)
    : null;
  const openFunding = (action: FundingAction) => {
    if (action.kind === 'transfer' && questNavigationAllowed('WalletTransfer'))
      setFunding({ kind: 'transfer', destination: action.destination });
  };
  const amountLabel = selectedOperation === "increase" ? "추가 금액 (USD)" : "주문 금액 (USD)";
  // The footer's figures, the same for every 주문방식 (a 조건주문 reserves
  // nothing at registration: its margin is the estimate once it fires).
  const footerFigures: FooterFigure[] = [
    {
      label: '가용 증거금', testID: 'futures-available-collateral',
      targetRef: focused ? questGuideTarget('futures-funding') : undefined,
      value: freeCollateral === null ? '평가 대기' : `$${formatUsd(freeCollateral)}`,
      tone: freeCollateral === null ? 'muted' : undefined,
    },
    {
      label: '예상 증거금', testID: 'futures-footer-margin',
      value: estimatedMargin ? `$${formatUsd(estimatedMargin)}` : '-', tone: estimatedMargin ? undefined : 'muted',
    },
    orderMarginMode === 'cross'
      ? { label: '예상 청산가', testID: 'futures-footer-liquidation', value: '해당 없음', tone: 'muted',
        accessibilityLabel: '예상 청산가 해당 없음. 교차 포지션은 공동 담보로 평가돼요.' }
      : { label: '예상 청산가', testID: 'futures-footer-liquidation', value: estimatedLiquidation ?? '-',
        tone: estimatedLiquidation ? undefined : 'muted' },
  ];
  // The confirm sheet's lines around each method's own (its type and prices).
  // A 조건주문's figures are the estimate once it fires (`deferred`).
  const confirmRows = (own: readonly OrderConfirmRow[], deferred = false): OrderConfirmRow[] => {
    const expected = deferred ? '발동 시 예상' : '예상';
    return [
      { label: '종목', value: instrument ? confirmAssetLabel(instrument.underlying) : '-', testID: 'order-confirm-asset' },
      { label: '구분', value: `${directionLabel[orderDirection]} ${operationVerb[effectiveOperation]}`, testID: 'order-confirm-side' },
      ...own,
      { label: '마진 모드', value: orderMarginMode === 'cross' ? '교차' : '격리' },
      { label: '레버리지', value: `${selectedLeverage}x`, testID: 'order-confirm-leverage' },
      { label: '주문 금액', value: formatEnteredAmount(amount, 'USD'), testID: 'order-confirm-amount' },
      { label: '예상 수량', value: selectedQuantity ? `${formatDisplayDecimal(selectedQuantity)} ${baseSymbol}` : '-', testID: 'order-confirm-quantity' },
      ...(deferred ? [{ label: '등록 시 예약 담보', value: '없음', testID: 'order-confirm-reserved' }] : []),
      { label: `${expected} 수수료`, value: estimatedFee === null ? '-' : `$${formatUsd(estimatedFee)}`, testID: 'order-confirm-fee' },
      // A Cross entry has no liquidation price of its own.
      ...(estimatedLiquidation ? [{ label: `${expected} 청산가`, value: estimatedLiquidation, testID: 'order-confirm-liquidation' }] : []),
      { label: `${expected} 증거금`, value: estimatedMargin ? `$${formatUsd(estimatedMargin)}` : '-', testID: 'order-confirm-total', strong: true },
    ];
  };
  const stackedControls = width / fontScale < 360;
  // "(Short)" cannot fit half the column at large fonts: the segment shows 롱/숏
  // (the spoken names keep Long/Short). This estimate only decides until the
  // segment has measured the full names in the device's font (OrderSideSegment).
  const compactSides = width < 220 * fontScale + 80;
  // Subscribed only while drawn: this screen in front, the 주문 tab, the book open.
  const bookShown = !!instrument && bookOpen && tab === 'order';
  const estimatedOrderColumnWidth = bookShown ? Math.max(0, (width - 24 - 8) * 0.62) : Math.max(0, width - 24);
  const effectiveControlsWidth = controlsWidth > 0 ? controlsWidth : estimatedOrderColumnWidth;
  // `[격리 · 10x ▾] [주문 유형 ▾]` on one line wherever both fit (360dp and up
  // beside the book at 1x); stacked, never clipped, in a narrower column — also
  // when the margin trigger's own label (a held 100x) would not fit its half.
  const triggerLabelRoom = (effectiveControlsWidth - TRIGGER_ROW_GAP) / 2 - TRIGGER_CHROME - TRIGGER_CHEVRON * fontScale;
  const stackedTriggers = effectiveControlsWidth / fontScale < TRIGGER_ROW_MIN_WIDTH
    || (triggerLabelWidth || estimateTriggerLabel(leverage, fontScale)) > triggerLabelRoom;
  const lastText = instrument && referenceFresh ? price(reference, instrument) : "시세 확인 불가";
  // 전일대비 on the detail's policy: the fresh Futures Last against this
  // contract's settled previous UTC day close (unknown reads `전일대비 -`).
  const dayChange = futuresPreviousDayChange({
    last: reference ?? null,
    lastFresh: referenceFresh,
    previousClose: instrument && instrument.id === dayInstrumentId ? futuresPreviousDayClose(daily.data, instrument, instrumentsNow) : null,
  });
  const marginLockedText = marginLocked && position
    ? `보유 ${position.direction === 'long' ? '롱' : '숏'} 포지션은 ${position.marginMode === 'cross' ? '교차' : '격리'}로 고정돼 있어요. ${position.marginMode === 'cross' ? '교차' : '격리'}로만 추가할 수 있어요.`
    : null;
  // 포지션: this contract's positions first (long and short each their own), then the rest.
  const orderedPositions = [
    ...data.positions.filter((p) => p.instrumentId === instrument?.id),
    ...data.positions.filter((p) => p.instrumentId !== instrument?.id),
  ];
  const marketSubmit = (
    <QuestTarget id="futures-submit"><CTAButton
      label={`${directionLabel[orderDirection]} ${operationVerb[effectiveOperation]}`}
      testID="futures-submit"
      style={{ backgroundColor: orderDirection === 'long' ? BUY_COLOR : SELL_COLOR }}
      onPress={requestEntry}
      state={
        mutation.isPending
          ? "loading"
          : allowed && !inputError && !riskBlocked && !capProblem
            ? "enabled"
            : "disabled"
      }
    /></QuestTarget>
  );
  const listPadding = { paddingBottom: insets.bottom + 32 };
  return (
    <SafeAreaView edges={['left', 'right']} style={styles.screen}>
      <View onLayout={chrome.onTopLayout}>
        <TradingHeader
          compact={chrome.compact}
          onBack={goBack}
          name={instrument?.underlying.symbol ?? '선물 상품'}
          nameTestID="futures-instrument-select"
          nameAccessibilityLabel={instrument ? `선물 상품 변경, ${instrument.underlying.symbol}` : '선물 상품 선택'}
          nameAccessibilityHint="선물 상품 목록을 엽니다"
          onNamePress={allInstruments.length ? () => setInstrumentSheetOpen(true) : undefined}
          nameDisabled={locked}
          nameTargetRef={focused ? questGuideTarget('futures-instrument') : undefined}
          caption={
            <View style={styles.caption} testID="futures-header-caption">
              {instrument ? <Text style={styles.captionText}>{instrument.underlying.name}</Text> : null}
              <Text style={styles.badge}>무기한</Text>
            </View>
          }
          price={lastText}
          priceTestID="futures-header-last"
          priceLabel="선물 Last · USD"
          change={{
            text: futuresPreviousDayChangeValue(dayChange),
            accessibilityLabel: futuresPreviousDayChangeLabel(dayChange),
            direction: dayChange?.gt(0) ? 'up' : dayChange?.lt(0) ? 'down' : null,
            testID: 'futures-day-change',
          }}
          tools={instrument ? (
            <>
              {/* The contract's chart on its own screen, over this one (the form stays as it is). */}
              <HeaderTool testID="futures-open-chart" accessibilityLabel="전체화면 차트 열기"
                onPress={() => navigation.navigate('FuturesChart', {
                  accountId,
                  instrumentId: instrument.id,
                  symbol: instrument.underlying.symbol,
                  displayPriceDecimals: instrument.underlying.displayPriceDecimals,
                })}>
                <ChartToolIcon />
              </HeaderTool>
              <HeaderTool testID="futures-order-book-toggle" accessibilityLabel={bookOpen ? '호가 접기' : '호가 펼치기'}
                expanded={bookOpen} disabled={tab !== 'order'} onPress={() => setBookOpen((open) => !open)}>
                <OrderBookToolIcon open={bookOpen} />
              </HeaderTool>
            </>
          ) : null}
        >
          {/* A missing price limits new entries (orders still follow the fresh evidence checks). */}
          {instrument && markNotice === "diagnostic" ? (
            <>
              <Text testID="futures-mark-diagnostic" style={styles.warning}>
                Mark가 없거나 오래되었습니다. Open/Increase는 제한되며,
                현재가가 유효하면 Reduce/Close를 요청할 수 있습니다.
              </Text>
              <AdminDiagnosticPanel runtime={{
                instrumentId: instrument.id,
                markState: position ? position.markState : instrument.markState,
                markEffectiveAt: (position ? position.markEvidence : instrument.markEvidence)?.effectiveAt,
                positionsEvaluatedAt: data.evaluatedAt,
                instrumentsEvaluatedAt: instruments.data?.evaluatedAt,
                readTimely: timely,
                crossMarkFresh: crossFresh,
                markMissingForMs,
              }} />
            </>
          ) : instrument && markNotice === "member" ? (
            <Text testID="futures-mark-notice" style={styles.warning}>
              가격 확인이 지연되어 신규 진입과 추가 주문이 잠시 제한될 수 있습니다.
            </Text>
          ) : null}
        </TradingHeader>
        <TradingTabs testID="futures-tabs" value={tab} onChange={selectTab}
          tabs={FUTURES_TABS.map((item) => ({ ...item, targetRef: focused ? questGuideTarget(item.target) : undefined }))} />
      </View>
      {/* Android draws edge to edge, so the keyboard no longer resizes the
          window (adjustResize): pad for it on both platforms. The header is
          inside this screen (no stack header), so no offset. */}
      <KeyboardAvoidingView style={styles.screen} behavior="padding" keyboardVerticalOffset={0}>
        <View ref={questGuideTarget('futures-viewport')} collapsable={false} style={styles.body}>
          <View style={[styles.pane, tab !== 'order' && styles.hidden]} testID="futures-tab-order-body">
            <ScrollView
              ref={inputScroll.scrollRef}
              style={styles.scroll}
              contentContainerStyle={styles.content}
              keyboardShouldPersistTaps="handled"
              onScroll={inputScroll.onScroll}
              scrollEventThrottle={16}
              onLayout={inputScroll.revealFocusedInput}
              onContentSizeChange={inputScroll.revealFocusedInput}
              testID="futures-screen"
            >
              {seasonEntryRequired ? <SeasonEntryNotice /> : null}
              {/* The book left (38%), the form right (62%); folded, the form takes the whole width. */}
              <View style={styles.tradingRow} testID="futures-trading-columns">
                {instrument ? (
                  // Folded (or on another tab) the column takes no width and its book holds no subscription.
                  <View style={[styles.bookColumn, !bookShown && styles.hidden]} testID="futures-price-column">
                    <FuturesBookColumn key={instrument.id} instrumentId={instrument.id} lastPrice={lastText}
                      active={bound && focused} open={bookShown} />
                  </View>
                ) : null}
                <View style={[styles.orderColumn, bookShown && styles.orderBesideBook]} testID="futures-trade">
                  {pendingResult ? (
                    <View style={styles.pendingResult}>
                      <Text style={styles.warning}>
                        이전 요청의 체결 여부를 확인해야 합니다. 포지션이나 운영 모드가
                        바뀌어도 같은 요청으로 결과를 확인합니다.
                      </Text>
                      <CTAButton
                        testID="futures-retry"
                        label="이전 체결 결과 확인"
                        onPress={retryResult}
                        state={mutation.isPending ? "loading" : "enabled"}
                      />
                    </View>
                  ) : null}
                  {data.capabilities.tradingMode !== 'ENABLED' ? (
                    <Text testID="futures-mode-notice" style={styles.warning}>{modeLabel[data.capabilities.tradingMode]}</Text>
                  ) : null}
                  {instruments.isError ? (
                    <ErrorNotice error={instruments.error} style={styles.warning}
                      message="상품 목록을 불러오지 못했습니다. 보유 포지션에서 다시 선택할 수 있습니다." />
                  ) : null}
                  {!instrument ? (
                    <Text style={styles.muted}>현재 검증된 선물 상품이 없습니다.</Text>
                  ) : (
                    <>
                      {/* Two-way: 롱/숏, margin mode and leverage are always offered; an
                          order of a direction adds to its open position, never to the other. */}
                      <View ref={questGuideTarget('futures-direction')} collapsable={false}>
                        <OrderSideSegment
                          testID="futures-direction"
                          side={direction === 'long' ? 'buy' : 'sell'}
                          labels={{ buy: directionLabel.long, sell: directionLabel.short }}
                          compactLabels={{ buy: '롱', sell: '숏' }}
                          compactAtFirst={compactSides}
                          accessibilityLabels={{ buy: directionLabel.long, sell: directionLabel.short }}
                          testIDs={{ buy: 'futures-direction-long', sell: 'futures-direction-short' }}
                          disabled={locked}
                          onChange={(side) => switchDirection(side === 'buy' ? 'long' : 'short')}
                        />
                      </View>
                      {position ? (
                        <Text testID="futures-position-add-hint" style={styles.helper}>
                          보유 {position.direction === 'long' ? '롱' : '숏'} 포지션에 추가 · {position.marginMode === 'cross' ? '교차' : '격리'} {position.leverage}x
                        </Text>
                      ) : null}
                      {/* `[격리 · 10x ▾] [주문 유형 ▾]`: margin mode and leverage in one sheet, then 주문방식. */}
                      <View
                        style={styles.controls}
                        onLayout={(event) => {
                          const nextWidth = event.nativeEvent.layout.width;
                          if (nextWidth > 0 && Math.abs(nextWidth - controlsWidth) >= 1) setControlsWidth(nextWidth);
                        }}
                      >
                        <View testID="futures-margin-leverage-row" style={[styles.controlsRow, stackedTriggers && styles.controlsRowStacked]}>
                          <View ref={questGuideTarget('futures-margin')} collapsable={false} style={stackedTriggers ? styles.fullSlot : styles.triggerSlot}>
                            <FuturesLeverageSelect
                              leverage={Number(leverage)}
                              marginMode={marginMode}
                              onMarginModeChange={(value) => { if (locked) return; setMarginChoice(value); clearFailure(); }}
                              marginNotice={marginLockedText}
                              disabled={locked}
                              busy={leverageMutation.isPending}
                              blockedReason={leverageBlockedReason}
                              error={leverageError}
                              uncertainLeverage={uncertainLeverage}
                              onDraftChange={() => { if (leverageError) setLeverageError(null); }}
                              sheet={locked && !leverageMutation.isPending ? null : leverageSheet}
                              onSheetChange={handleLeverageSheetChange}
                              onTriggerLabelWidth={setTriggerLabelWidth}
                              onChange={applyLeverage}
                            />
                          </View>
                          <View style={stackedTriggers ? styles.fullSlot : styles.triggerSlot}>
                            <OrderTypeSelect
                              compact
                              method={method}
                              options={methodOptions}
                              disabled={locked}
                              open={methodSheetOpen && !locked}
                              onOpen={() => setMethodSheetOpen(true)}
                              onClose={() => setMethodSheetOpen(false)}
                              onSelect={selectMethod}
                            />
                          </View>
                        </View>
                        {marginLockedText ? (
                          <Text testID="futures-margin-locked" accessibilityLiveRegion="polite" style={styles.error}>{marginLockedText}</Text>
                        ) : null}
                      </View>
                      {methodUnavailableReason ? (
                        <>
                          <Text testID="futures-method-unavailable" style={styles.error}>{methodUnavailableReason}</Text>
                          <OrderAsidePortal name="footer"><FooterFigures figures={footerFigures} /></OrderAsidePortal>
                        </>
                      ) : (
                        <>
                          {method === 'conditional' ? (
                            <FuturesConditionalFields draft={conditionalDraft} onChange={setConditionalDraft} disabled={locked}
                              lastPrice={referenceFresh ? reference ?? null : null}
                              onInputFocus={inputScroll.onInputFocus} onInputBlur={inputScroll.onInputBlur} />
                          ) : method === 'limit' ? (
                            <FuturesLimitPriceField
                              value={limitPrice}
                              disabled={locked}
                              onChange={(value) => { setLimitPrice(value); clearFailure(); }}
                              onInputFocus={inputScroll.onInputFocus}
                              onInputBlur={inputScroll.onInputBlur}
                            />
                          ) : null}
                          {/* The beginner entry step spotlights the amount and its ratio controls (QUEST 09·10). */}
                          <FuturesAmountField
                            variant="order"
                            label={amountLabel}
                            amount={amount}
                            onChange={changeAmount}
                            editable={!locked}
                            estimate={estimateLines}
                            ratioLabel="주문 금액 비율"
                            ratio={displayedRatio}
                            activeRatio={activeRatio}
                            ratioDisabled={!!ratioReason}
                            ratioReason={ratioReason}
                            onRatio={applyRatio}
                            amountTarget={questGuideTarget('futures-amount')}
                            ratioTarget={questGuideTarget('futures-ratio')}
                            onInputFocus={inputScroll.onInputFocus}
                            onInputBlur={inputScroll.onInputBlur}
                          />
                          {amount.trim() && inputError ? (
                            <Text testID="futures-amount-error" accessibilityLiveRegion="polite" style={styles.error}>{inputError}</Text>
                          ) : null}
                          {fundingState ? (
                            <WalletFundingNotice testID="futures-wallet-funding" product="crypto_futures"
                              message={walletFundingMessage('crypto_futures', fundingState)} onAction={openFunding} disabled={locked} />
                          ) : collateralShort || orderNotice === COLLATERAL_SHORT ? (
                            <WalletFundingNotice testID="futures-funding-actions" product="crypto_futures" message={null}
                              onAction={openFunding} disabled={locked} />
                          ) : null}
                          {ratioMessage ? (
                            <Text testID="futures-ratio-message" accessibilityLiveRegion="polite" style={styles.error}>{ratioMessage}</Text>
                          ) : null}
                          {riskBlocked && method !== 'conditional' ? (
                            <Text testID="futures-collateral-insufficient" accessibilityLiveRegion="polite" style={styles.error}>
                              {entryProblem}
                            </Text>
                          ) : null}
                          {capProblem && method === 'market' ? (
                            <Text testID="futures-entry-limit" accessibilityLiveRegion="polite" style={styles.error}>{capProblem}</Text>
                          ) : null}
                          {method === 'limit' ? (
                            <FuturesLimitEntryForm key={`${accountId}:${instrument.id}`} accountId={accountId} instrumentId={instrument.id}
                              unit={instrument.underlying.symbol.replace(/USDT$/u, '')} direction={direction} marginMode={marginMode} leverage={leverage}
                              quantity={selectedQuantity} amount={amount} limitPrice={limitPrice}
                              allowed={bound && focused && !seasonEntryRequired && covered && data.capabilities[position ? 'canIncrease' : 'canOpen'] && markFresh
                                && !inputError && !riskBlocked && !capProblem && !pendingResult && !marginLocked && !leverageMutation.isPending}
                              collateralError={collateralShort ? COLLATERAL_SHORT : null}
                              capProblem={capProblem}
                              cancelNotice={entryLimit.cancelNotice}
                              footer={footerFigures}
                              confirmRows={confirmRows}
                              onBusy={setLimitBusy} />
                          ) : method === 'conditional' ? (
                            <FuturesConditionalEntryForm key={`${accountId}:${instrument.id}`} accountId={accountId} instrumentId={instrument.id}
                              direction={direction} marginMode={marginMode} leverage={leverage} quantity={selectedQuantity} draft={conditionalDraft}
                              onDraftChange={setConditionalDraft}
                              lastPrice={referenceFresh ? reference ?? null : null} displayDecimals={instrument.underlying.displayPriceDecimals}
                              allowed={bound && focused && !seasonEntryRequired && covered && data.capabilities[position ? 'canIncrease' : 'canOpen'] && referenceFresh
                                && !inputError && !pendingResult && !marginLocked && !leverageMutation.isPending
                                && conditionalGate.state === 'ready' && conditionalGate.enabled}
                              footer={footerFigures}
                              confirmRows={confirmRows}
                              onBusy={setConditionalBusy} />
                          ) : (
                            <OrderAsidePortal name="footer">
                              <FooterFigures figures={footerFigures} />
                              {marketSubmit}
                            </OrderAsidePortal>
                          )}
                        </>
                      )}
                      {/* A refusal or the fill result reads in the form, above the footer. */}
                      {orderNotice ? (
                        failure ? (
                          <ErrorNotice
                            error={failure}
                            message={orderNotice}
                            style={styles.notice}
                            testID="futures-order-notice"
                          />
                        ) : (
                          <Text accessibilityRole="alert" style={styles.notice} testID="futures-order-notice">
                            {orderNotice}
                          </Text>
                        )
                      ) : null}
                    </>
                  )}
                </View>
              </View>
              <FooterInsetSpacer />
            </ScrollView>
          </View>
          {visited.has('positions') ? (
            <View style={[styles.pane, tab !== 'positions' && styles.hidden]} testID="futures-tab-positions-body">
              <ScrollView ref={tab === 'positions' ? listScroll.scrollRef : undefined} style={styles.scroll} onScroll={listScroll.onScroll}
                scrollEventThrottle={16} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.list, listPadding]}
                testID="futures-lists">
                {!data.positions.length ? (
                  <Text style={styles.empty} testID="futures-positions-empty">포지션이 없습니다.</Text>
                ) : (
                  <View testID="futures-positions-list">
                    {orderedPositions.map((p) => (
                      <FuturesPositionCard key={p.id} position={p} evaluatedAt={data.evaluatedAt} now={positionsNow}
                        disabled={locked} capabilities={data.capabilities}
                        tpSlSummary={tpSlRows ? tpSlCountSummary(tpSlRows.filter((row) => row.positionId === p.id)) : null}
                        onTrade={() => tradeFrom(p)} onTpSl={() => openTpSl(p.id)} onClose={() => openClose(p.id)} />
                    ))}
                  </View>
                )}
                {data.cross.positionIds.length > 0 ? (
                  <OpenSection title="교차(Cross) 공동 담보" testID="futures-cross" style={[styles.openBlock, { borderTopColor: tones.divider }]}>
                    {timely && crossFresh && data.cross.metrics ? (
                      <View style={styles.metrics}>
                        <Metric columns={stackedControls ? 1 : 2} label="교차 equity" value={usd(data.cross.metrics.crossEquity)} />
                        <Metric columns={stackedControls ? 1 : 2} label="초기 증거금 요구액" value={usd(data.cross.metrics.crossInitialMarginRequirement)} />
                        <Metric columns={stackedControls ? 1 : 2} label="유지 증거금 + 종료 수수료" value={usd(data.cross.metrics.crossMaintenanceRequirement)} />
                        <Metric columns={stackedControls ? 1 : 2} label="청산 여유" value={usd(data.cross.metrics.liquidationBuffer)} />
                      </View>
                    ) : (
                      <Text style={styles.warning}>
                        평가 기준가를 확인할 수 없어 위험 평가를 표시하지 않습니다.
                      </Text>
                    )}
                    <Text style={styles.muted}>
                      교차 포지션은 공동 평가되며, 개별 청산가는 제공하지 않습니다.
                    </Text>
                  </OpenSection>
                ) : null}
                {!final.isError && final.data?.settlement ? (
                  <OpenSection style={[styles.openBlock, { borderTopColor: tones.divider }]} testID="futures-final-settlement"
                    title={`${[
                      "시즌 최종 종료",
                      futuresPriceBasisLabel(
                        final.data.settlement.closes?.some((c) => !!c.price?.lastPriceSnapshot)
                          ? "futures_last"
                          : final.data.settlement.closes?.length
                            ? "spot_last"
                            : undefined,
                      ),
                    ].filter(Boolean).join(" · ")} 체결`}>
                    <View style={styles.metrics}>
                      <Metric columns={stackedControls ? 1 : 2} label="실현 손익" value={usd(final.data.settlement.realizedPnl)} />
                      <Metric columns={stackedControls ? 1 : 2} label="종료 수수료" value={usd(final.data.settlement.feeAmount)} />
                      <Metric columns={stackedControls ? 1 : 2} label="실제 현금 정산" value={usd(final.data.settlement.settledCash)} />
                      <Metric columns={stackedControls ? 1 : 2} label="미충당 손실" value={usd(final.data.settlement.bankruptcyShortfall)} />
                    </View>
                  </OpenSection>
                ) : null}
              </ScrollView>
            </View>
          ) : null}
          {visited.has('pending') ? (
            <View style={[styles.pane, tab !== 'pending' && styles.hidden]} testID="futures-tab-pending-body">
              <ScrollView ref={tab === 'pending' ? listScroll.scrollRef : undefined} style={styles.scroll} onScroll={listScroll.onScroll}
                scrollEventThrottle={16} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.list, listPadding]}>
                {/* Futures orders and settings only (the spot order screen lists stock and crypto Spot). */}
                <PendingOrders key={accountId} accountId={accountId} isFocused={focused && tab === 'pending'}
                  seasonUi={binding.account.mode === "season"} scope="futures" />
              </ScrollView>
            </View>
          ) : null}
        </View>
        {/* Keep 가용 증거금 mounted while the beginner guide is explaining it on compact screens. */}
        {tab === 'order' ? <FuturesFooter compact={chrome.compact && guide?.highlightedTarget !== 'futures-funding'} onLayout={chrome.onFooterLayout} /> : null}
      </KeyboardAvoidingView>
      {method === 'market' ? (
        <OrderConfirmSheet
          confirm={confirm}
          signature={entrySignature}
          side={orderDirection === 'long' ? 'buy' : 'sell'}
          title={`${directionLabel[orderDirection]} ${operationVerb[effectiveOperation]} 확인`}
          rows={confirmRows([{ label: '주문 유형', value: '시장가', testID: 'order-confirm-type' }])}
          notes={['예상 수량과 금액은 현재 선물 Last로 계산했어요. 실제 체결가격과 증거금은 체결 시점에 정해져요.']}
          confirmLabel={orderDirection === 'long' ? '롱 확인' : '숏 확인'}
          blockedReason={allowed && !inputError && !entryProblem ? null
            : entryProblem ?? inputError ?? '지금은 진입할 수 없어요. 가격과 거래 상태를 확인해 주세요.'}
          onConfirm={submit}
        />
      ) : null}
      <TpSlSheet target={focused && tpSlTarget?.accountId === accountId ? tpSlTarget : null} onClose={() => setTpSlTarget(null)} />
      <FuturesCloseSheet
        open={focused && !!closeTarget}
        position={closePosition}
        markFresh={closeView.markFresh}
        referenceFresh={closeView.referenceFresh}
        capabilities={data.capabilities}
        busy={mutation.isPending}
        held={limitBusy || conditionalBusy}
        uncertain={pendingResult}
        error={closeError}
        onSubmit={(request) => { if (closePosition) submitClose(closePosition, request); }}
        onRetry={retryResult}
        onClose={() => setCloseTarget(null)}
      />
      <FuturesCloseResultSheet closed={closed?.accountId === accountId ? closed : null} onClose={() => setClosed(null)}
        onHistory={(historyAccountId) => navigation.navigate('TradeHistory', { accountId: historyAccountId, market: 'futures' })} />
      {/* 이체 over this screen: closes on success; the next reads carry the new balance and margin. */}
      <WalletFundingSheet testID="futures" request={funding} visible={focused && bound} closeOnSuccess onClose={() => setFunding(null)} />
      <FuturesInstrumentSheet
        visible={instrumentSheetOpen && !locked}
        instruments={allInstruments}
        selectedId={instrument?.id}
        onSelect={choose}
        onClose={() => setInstrumentSheetOpen(false)}
      />
    </SafeAreaView>
  );
}

/**
 * The contract's book beside the form, with the price fill: a tapped row goes
 * to the form's current price field (진입 지정가, 감시가격 or 발동 시 지정가격).
 */
function FuturesBookColumn({ instrumentId, lastPrice, active, open }: { instrumentId: string; lastPrice: string; active: boolean; open: boolean }) {
  const target = useOrderPriceFill();
  return <FuturesOrderBookCard instrumentId={instrumentId} lastPrice={lastPrice} active={active} open={open} target={target} />;
}

/** 진입 지정가: the 지정가 entry's price, also filled from a tapped book row. */
function FuturesLimitPriceField({ value, disabled, onChange, onInputFocus, onInputBlur }: {
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
  onInputFocus?: (input: View | null) => void;
  onInputBlur?: () => void;
}) {
  useOrderPriceTarget(disabled ? null : { label: '진입 지정가', fill: onChange });
  return (
    <View style={styles.group}>
      <Text style={styles.label}>진입 지정가 (USD)</Text>
      <OrderNumberInput
        accessibilityLabel="선물 진입 지정가"
        testID="futures-limit-price"
        value={value}
        onChangeText={onChange}
        editable={!disabled}
        keyboardType="decimal-pad"
        placeholder="지정가 입력"
        style={styles.input}
        onFieldFocus={onInputFocus}
        onBlur={onInputBlur}
      />
    </View>
  );
}

/** The sticky footer: drawn when the form fills it (not while it loads or fails). */
function FuturesFooter({ compact, onLayout }: {
  compact: boolean;
  onLayout: (event: LayoutChangeEvent) => void;
}) {
  const filled = useOrderAsideFilled('footer');
  return filled ? (
    <TradingFooter testID="futures-footer" compact={compact} onLayout={onLayout}>
      <OrderAsideSlot name="footer" />
    </TradingFooter>
  ) : null;
}
const directionLabel = { long: "롱(Long)", short: "숏(Short)" };
const operationLabel = {
  open: "신규 진입(Open)",
  increase: "수량 추가(Increase)",
  reduce: "수량 감소(Reduce)",
  close: "전량 종료(Close)",
};
const operationVerb = { open: "진입", increase: "수량 추가", reduce: "수량 감소", close: "전량 종료" };
const modeLabel = {
  ENABLED: "거래 가능",
  REDUCE_ONLY: "위험 축소만 가능 · Reduce/Close",
  DISABLED: "선물 거래 비활성 · 조회만 가능",
};
function usd(value: string | null | undefined) {
  return value == null ? "평가 대기" : `$${formatUsd(value)}`;
}
function price(
  value: string | null | undefined,
  instrument: FuturesInstrument,
) {
  return value == null
    ? "시세 확인 불가"
    : formatAssetPrice(
        value,
        "USD",
        instrument.underlying.displayPriceDecimals,
      );
}
/** Fixed columns keep a short last row aligned with the rows above it. */
const COLUMN_WIDTH = { 1: '100%', 2: '46%', 3: '30%' } as const;
function Metric({ label, value, columns }: { label: string; value: string; columns: 1 | 2 | 3 }) {
  return (
    <View style={[styles.metric, { width: COLUMN_WIDTH[columns] }]}>
      <Text style={styles.muted}>{label}</Text>
      <Text selectable style={styles.value}>{value}</Text>
    </View>
  );
}
/** A known zero/negative free collateral; unknown (null) never counts as short. */
function hasNoFreeCollateral(value: string | null) {
  if (value === null || !/^-?\d+(\.\d+)?$/.test(value.trim())) return false;
  return Number(value) <= 0;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: semantic.surface },
  body: { flex: 1 },
  pane: { flex: 1 },
  hidden: { display: 'none' },
  scroll: { flex: 1 },
  // 12px sides (the book and the form share the width), 12px between sections.
  content: { paddingHorizontal: 12, paddingTop: 12, paddingBottom: 24, gap: 12 },
  list: { paddingHorizontal: 16, paddingTop: 4, gap: 0 },
  caption: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 6, rowGap: 2, minWidth: 0 },
  captionText: { fontSize: 12, lineHeight: 17, color: semantic.muted, flexShrink: 1, minWidth: 0 },
  badge: { fontSize: 11, lineHeight: 15, color: semantic.secondary, paddingHorizontal: 6, paddingVertical: 1, backgroundColor: semantic.raised, borderRadius: 4, overflow: 'hidden' },
  tradingRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, minWidth: 0 },
  bookColumn: { flex: 38, minWidth: 0, overflow: 'hidden' },
  orderColumn: { flex: 1, minWidth: 0, gap: 12 },
  orderBesideBook: { flex: 62 },
  pendingResult: { gap: 10, padding: 12, borderRadius: 8, backgroundColor: semantic.warningSurface, minWidth: 0 },
  group: { gap: 4, minWidth: 0 },
  // `[격리 · 10x ▾] [주문 유형 ▾]`: two equal halves; stacked in a narrow column.
  controls: { gap: 8, minWidth: 0 },
  controlsRow: { flexDirection: 'row', alignItems: 'stretch', gap: 6, minWidth: 0 },
  controlsRowStacked: { flexDirection: 'column', alignItems: 'stretch', gap: 8 },
  fullSlot: { width: '100%', minWidth: 0 },
  triggerSlot: { flex: 1, flexBasis: 0, minWidth: 0 },
  label: { fontSize: 12, color: semantic.muted },
  helper: { fontSize: 12, color: semantic.secondary },
  input: { ...orderInputStyle },
  error: { fontSize: 12, color: semantic.error },
  warning: { color: semantic.warning, fontSize: 13, lineHeight: 20 },
  notice: { fontSize: 14, lineHeight: 23, color: semantic.text },
  card: { padding: 14, borderRadius: 12, backgroundColor: semantic.surface, gap: 10, minWidth: 0 },
  // An open block under the positions: a thin rule above, no card.
  openBlock: { borderTopWidth: 1, paddingTop: 16, marginTop: 8, paddingBottom: 8, gap: 10 },
  unbound: { margin: 16 },
  heading: { fontSize: 16, fontWeight: "700", lineHeight: 24, color: semantic.text },
  muted: { color: semantic.secondary, fontSize: 13, lineHeight: 20, flexShrink: 1 },
  empty: { color: semantic.secondary, fontSize: 14, lineHeight: 21, paddingVertical: 24, textAlign: 'center' },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 10 },
  metric: { minWidth: 0, gap: 2 },
  value: { fontSize: 15, lineHeight: 23, color: semantic.text, flexShrink: 1, fontVariant: ["tabular-nums"] },
});
