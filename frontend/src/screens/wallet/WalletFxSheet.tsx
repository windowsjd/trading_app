import { semantic } from '../../theme/tokens';
import { filterChip } from '../../theme/controlStyles';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
} from '../../theme/native';
import { useFocusedInputScroll } from '../../hooks/useFocusedInputScroll';
import ActionPressable from '../../components/common/ActionPressable';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useRootNavigation } from '../../app/navigation/navigationHooks';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { TEST_IDS } from '../../constants/testIds';
import {
  getCurrentFxRate,
  type FxExecuteDto,
  type FxQuoteDto,
} from '../../features/wallet/api';
import {
  executeTradingAccountFx,
  executeTradingAccountWalletTransfer,
  getTradingAccount,
  getTradingAccountFuturesCollateral,
  getTradingAccountWallets,
  quoteTradingAccountFx,
  quoteTradingAccountWalletTransfer,
  type WalletFxTransferDto,
  type WalletFxTransferQuoteDto,
} from '../../features/tradingAccount/api';
import { useTradingAccount } from '../../features/tradingAccount/TradingAccountContext';
import {
  getCapabilityBlockMessage,
  isSeasonNotActiveReason,
} from '../../features/tradingAccount/capabilities';
import {
  ACCOUNT_INTEGRITY_TITLE,
  findAccountIntegrityFailure,
} from '../../features/tradingAccount/accountIntegrityGate';
import {
  invalidateAfterFx,
  invalidateAfterWalletFxTransfer,
} from '../../features/tradingAccount/invalidation';
import {
  isFxResponseInScope,
  type FxRequestScope,
} from '../../features/wallet/fxAccountScope';
import {
  clearUncertainFxCommand,
  getUncertainFxCommand,
  setUncertainFxCommand,
  type UncertainFxCommand,
} from '../../features/wallet/fxUncertainCommand';
import {
  getFxExecuteSuccessDisplay,
  getFxWalletLabel,
  getWalletByIdentity,
  getWalletViewState,
  isFxIdempotencyConflictCode,
  isFxRequoteRequiredCode,
} from '../../features/wallet/mapper';
import {
  fxSourceAtRatio,
  fxSourceShare,
  otherFxCurrency,
  resolveFxAmounts,
  spendableDisplayAmount,
  type FxAmountEntry,
} from '../../features/wallet/fxAmountEntry';
import type { UsdWalletScope } from '../../features/wallet/walletFunding';
import { ERROR_CODE } from '../../models/enums/errorCode';
import type { WalletFxViewState } from '../../models/enums/viewState';
import {
  BLOCKED_REASON_MESSAGE,
  getApiErrorCode,
  getApiErrorInfo,
  getErrorMessageFromCode,
  mapFxErrorCodeToBlockedReason,
} from '../../services/api/errorMapper';
import { createIdempotencyKey } from '../../utils/idempotency';
import {
  futuresTransferAvailableAmount,
  transferAmountFits,
  transferAvailableAmount,
  transferErrorMessage,
  WalletBalanceCheckError,
  WalletTransferContractError,
} from '../../features/wallet/walletTransfer';
import { formatDisplayDecimal, formatMoney } from '../../utils/format';

import FullPageLoading from '../../components/states/FullPageLoading';
import ErrorState from '../../components/states/ErrorState';
import BlockedState from '../../components/states/BlockedState';
import {
  formatPreviewMoney,
  isPositiveInput,
  isPreviewFxAvailable,
} from '../../features/tradingAccount/indicativePreview';
import { runQuotedAction, type QuotedAction } from '../../features/tradingAccount/quotedAction';
import { useStaleRecheck } from '../../features/asset/useStaleRecheck';
import PreviewAmounts from '../../components/tradingAccount/PreviewAmounts';
import CTAButton from '../../components/common/CTAButton';
import Svg, { Path } from 'react-native-svg';
import { useAppearance } from '../../theme/appearance';
import OrderRatioControls from '../order/OrderRatioControls';
import FxReceipt from './FxReceipt';
import AdminDiagnosticPanel from '../../components/states/AdminDiagnosticPanel';
import { useFxRateUpdates } from '../../features/wallet/useFxRateUpdates';
import { FX_RATE_FALLBACK_INTERVAL_MS } from '../../features/wallet/fxRateUpdates';
import { useLearningAccess } from '../../features/quest/useLearningAccess';
import {
  captureQuestGuideCommand,
  publishQuestGuideFacts,
  questGuideTarget,
  registerQuestGuideReveal,
} from '../../features/quest/questGuideBridge';

type Currency = 'KRW' | 'USD';
type FxSuccessPayload = FxExecuteDto | WalletFxTransferDto;

type FxRequest = {
  scope: FxRequestScope;
  seasonUi: boolean;
  isGeneral: boolean;
  usdScope: UsdWalletScope;
  sourceWalletId?: string;
  destinationWalletId?: string;
  reportQuestCommand: ReturnType<typeof captureQuestGuideCommand>;
  payload: Parameters<typeof quoteTradingAccountFx>[1];
};
type FxAction = QuotedAction<FxRequest, FxQuoteDto | WalletFxTransferQuoteDto> & {
  uncertain?: boolean;
};

function buildRestoredAction(
  record: UncertainFxCommand,
  scope: FxRequestScope,
): FxAction {
  return {
    request: {
      scope,
      seasonUi: record.seasonUi,
      isGeneral: record.isGeneral,
      usdScope: record.usdScope,
      sourceWalletId: record.sourceWalletId,
      destinationWalletId: record.destinationWalletId,
      reportQuestCommand: captureQuestGuideCommand(),
      payload: {
        fromCurrency: record.fromCurrency,
        toCurrency: record.toCurrency,
        sourceAmount: record.sourceAmount,
      },
    },
    idempotencyKey: record.idempotencyKey,
    quote: record.quote,
    uncertain: true,
  };
}

const USD_WALLET_OPTIONS: ReadonlyArray<{ scope: UsdWalletScope; label: string }> = [
  { scope: 'securities', label: '증권 USD' },
  { scope: 'crypto_spot', label: '암호화폐 현물' },
  { scope: 'crypto_futures', label: '암호화폐 선물' },
];

type Props = {
  /** The direction the sheet opens on: KRW → USD unless the opener asks for USD → KRW. */
  initialFromCurrency?: Currency;
  /**
   * Whether the user can choose which USD wallet participates (증권 USD,
   * 암호화폐 현물, 암호화폐 선물). True on the Wallet tab; false when opened
   * to fund a specific wallet from an order screen or transfer return flow.
   */
  allowUsdWalletSelection?: boolean;
  /** 확인 on the receipt: close the sheet. */
  onDone?: () => void;
  /** 마켓으로 가기 on the receipt (no such button without it). */
  onGoMarket?: () => void;
  /** A committed exchange the host continues from (back to its transfer); no receipt then. */
  onExchanged?: (result: FxExecuteDto) => void;
  /** A command in flight: the sheet must not look closable/cancellable. */
  onBusyChange?: (busy: boolean) => void;
};
type FxDomainState = Extract<
  WalletFxViewState,
  | 'fx_quote_rejected'
  | 'fx_execute_requote_required'
  | 'fx_execute_rejected'
  | 'fx_idempotency_conflict'
>;

const FX_RATE_PARAMS = {
  baseCurrency: 'USD' as const,
  quoteCurrency: 'KRW' as const,
  refresh: false,
};
const FX_RATE_QUERY_KEY = QUERY_KEYS.wallet.fxRate(FX_RATE_PARAMS);

const QUOTE_EXPIRED_MESSAGE =
  '환전 견적이 만료되었습니다. 환전하기를 다시 눌러주세요.';
const REQUOTE_REQUIRED_MESSAGE =
  '환율이 변경되어 환전하지 못했습니다. 환전하기를 다시 눌러주세요.';
const IDEMPOTENCY_CONFLICT_MESSAGE =
  '이미 처리 중인 요청입니다. 환전 내역을 확인해주세요.';
const IDEMPOTENCY_PENDING_CODES = new Set([
  'IDEMPOTENCY_PENDING',
  'IDEMPOTENCY_PENDING_STALE',
]);
const SOURCE_BASIS_HELPER =
  '받는 통화에서 수수료가 차감됩니다. 실제 환전 금액은 실행 시 확정됩니다.';
const TARGET_BASIS_HELPER =
  '받을 금액에 맞춰 보낼 금액을 계산했습니다. 받는 통화에서 수수료가 차감되며, 실제 수령액은 실행 시 확정됩니다.';

function isUncertainFxExecuteError(error: unknown, hasQuote: boolean): boolean {
  if (!hasQuote || error instanceof WalletBalanceCheckError) return false;
  if (error instanceof WalletTransferContractError) return true;
  const info = getApiErrorInfo(error);
  if (!info.hasResponse) return true;
  if ((info.status ?? 0) >= 500) return true;
  const code = getApiErrorCode(error);
  return !!code && IDEMPOTENCY_PENDING_CODES.has(code);
}

function getFxDomainErrorMessage(
  code?: string | null,
  isGeneralAccount = false,
  isComposite = false,
) {
  if (
    code === ERROR_CODE.INSUFFICIENT_BALANCE ||
    code === ERROR_CODE.INSUFFICIENT_AVAILABLE_BALANCE ||
    code === 'INSUFFICIENT_FUTURES_FREE_COLLATERAL'
  ) {
    return '잔액이 부족합니다.';
  }
  if (code === 'IDEMPOTENCY_FAILED') {
    return '이전 환전 요청이 실행되지 않았습니다. 환전하기를 눌러 새로 진행해주세요.';
  }
  if (isGeneralAccount && isSeasonNotActiveReason(code)) {
    return '환전을 처리하지 못했습니다. 잠시 후 다시 시도해주세요.';
  }
  if (isComposite && code) {
    if (
      code === 'FUTURES_MARK_UNAVAILABLE' ||
      code === 'FUTURES_MARK_STALE'
    ) {
      return '현재 선물 지갑의 사용 가능 금액을 확인할 수 없습니다. 잠시 후 다시 시도해주세요.';
    }
    if (
      code === 'WALLET_TRANSFER_WALLET_NOT_FOUND' ||
      code === 'WALLET_TRANSFER_ROUTE_UNSUPPORTED' ||
      code === 'BEGINNER_FEATURE_LOCKED'
    ) {
      return transferErrorMessage(code);
    }
  }
  const blockedReason = mapFxErrorCodeToBlockedReason(code);
  return blockedReason
    ? BLOCKED_REASON_MESSAGE[blockedReason]
    : getErrorMessageFromCode(code);
}

/**
 * 환전 (증권 KRW ↔ 증권 USD / 암호화폐 현물 / 암호화폐 선물) in a bottom sheet
 * over the screen that opened it.
 *
 * - Securities KRW ↔ Securities USD uses the standalone FX API (`fx/quote`, `fx/execute`).
 * - Securities KRW ↔ Crypto Spot / Futures USD reuses the backend's atomic
 *   cross-currency composite API (`wallet-transfers/quote`, `wallet-transfers/execute`),
 *   which executes FX and the internal USD transfer inside one DB transaction
 *   with a single fee, full rollback, and Futures collateral checks.
 */
export default function WalletFxPanel({
  initialFromCurrency = 'KRW',
  allowUsdWalletSelection = true,
  onDone,
  onGoMarket,
  onExchanged,
  onBusyChange,
}: Props) {
  const inputScroll = useFocusedInputScroll();
  const { onInputBlur: clearInputFocus } = inputScroll;
  const krwFieldRef = useRef<View>(null);
  const usdFieldRef = useRef<View>(null);
  const queryClient = useQueryClient();
  const rootNavigation = useRootNavigation();
  const {
    selectedAccountId,
    capabilities,
    isLoading: accountsLoading,
    isError: accountsError,
    error: accountsFailure,
    isEmpty: noAccounts,
    refetchAccounts,
  } = useTradingAccount();

  /**
   * FX is bound to the account being viewed (작업 10 §A-4).
   *
   * `fxAccountId` is captured per render from the selection, but every quote
   * and execute closes over the id that produced THEM — and, more importantly,
   * an account change wipes the quote, its idempotency key, the amount, the
   * target wallet selection, and the success result before any of them can be
   * replayed against a different account.
   */
  const accountId = selectedAccountId ?? '';
  const hasAccount = !!selectedAccountId;

  const scopeRef = useRef<{ accountId: string; epoch: number }>({
    accountId,
    epoch: 0,
  });
  if (scopeRef.current.accountId !== accountId) {
    scopeRef.current = { accountId, epoch: scopeRef.current.epoch + 1 };
  }
  const readScope = (): FxRequestScope => ({
    accountId: scopeRef.current.accountId,
    scopeEpoch: scopeRef.current.epoch,
  });

  const storedUncertain = hasAccount ? getUncertainFxCommand(accountId) : null;
  const [uncertainCommand, setUncertainCommand] = useState<UncertainFxCommand | null>(
    storedUncertain,
  );
  const [draftAccountId, setDraftAccountId] = useState<string>(accountId);
  const activeUncertain =
    uncertainCommand && uncertainCommand.accountId === accountId
      ? uncertainCommand
      : storedUncertain;
  const isUncertain = !!activeUncertain;
  const draftIsCurrent = draftAccountId === accountId;

  const [fromCurrencyState, setFromCurrency] = useState<Currency>(
    storedUncertain?.fromCurrency ?? initialFromCurrency,
  );
  const [selectedUsdScope, setSelectedUsdScope] = useState<UsdWalletScope>(
    storedUncertain?.usdScope ?? 'securities',
  );
  const fromCurrency: Currency = activeUncertain
    ? activeUncertain.fromCurrency
    : draftIsCurrent
      ? fromCurrencyState
      : initialFromCurrency;
  const usdScope: UsdWalletScope = activeUncertain
    ? activeUncertain.usdScope
    : allowUsdWalletSelection
      ? draftIsCurrent
        ? selectedUsdScope
        : 'securities'
      : 'securities';
  const isComposite = usdScope !== 'securities';
  const sourceIsFutures = fromCurrency === 'USD' && usdScope === 'crypto_futures';

  // The field typed last, as typed; the other field is computed from it.
  const [entryState, setEntry] = useState<FxAmountEntry>(
    storedUncertain
      ? { currency: storedUncertain.fromCurrency, text: storedUncertain.sourceAmount }
      : { currency: initialFromCurrency, text: '' },
  );
  const entry: FxAmountEntry = activeUncertain
    ? { currency: activeUncertain.fromCurrency, text: activeUncertain.sourceAmount }
    : draftIsCurrent
      ? entryState
      : { currency: initialFromCurrency, text: '' };
  // The ratio that sized the amount to pay, while it still describes it.
  const [chosenRatio, setChosenRatio] = useState<number | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [domainError, setDomainError] = useState<string | null>(null);
  const [diagnosticError, setDiagnosticError] = useState<unknown>(
    storedUncertain?.lastError ?? null,
  );
  const [fxDomainState, setFxDomainState] = useState<FxDomainState | null>(null);
  const [successData, setSuccessData] = useState<FxSuccessPayload | null>(null);
  const [, setPreviewClock] = useState(0);
  useStaleRecheck(true, () => setPreviewClock((value) => value + 1));
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const actionRef = useRef<FxAction | null>(
    storedUncertain ? buildRestoredAction(storedUncertain, readScope()) : null,
  );
  const submitLockRef = useRef(false);
  const balanceFailureRead = useRef<{ wallets?: number; futures?: number }>({});
  const isCurrent = (request: FxRequest) =>
    mountedRef.current && isFxResponseInScope(request.scope, readScope());

  const fxTransferGate = useLearningAccess(accountId).gate('fxTransfer');

  const feeQuery = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.detail(accountId),
    queryFn: () => getTradingAccount(accountId),
    enabled: hasAccount,
  });

  const walletsQuery = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.wallets(accountId),
    queryFn: () => getTradingAccountWallets(accountId),
    enabled: hasAccount,
    refetchOnMount: 'always',
  });

  const futuresCollateralQuery = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.futuresCollateral(accountId),
    queryFn: () => getTradingAccountFuturesCollateral(accountId),
    enabled: hasAccount && sourceIsFutures && !successData,
    staleTime: 0,
    refetchOnMount: 'always',
    refetchInterval: hasAccount && sourceIsFutures && !successData ? 5000 : false,
  });

  const rateQuery = useQuery({
    queryKey: FX_RATE_QUERY_KEY,
    refetchInterval: FX_RATE_FALLBACK_INTERVAL_MS,
    queryFn: () =>
      getCurrentFxRate(
        FX_RATE_PARAMS.baseCurrency,
        FX_RATE_PARAMS.quoteCurrency,
        FX_RATE_PARAMS.refresh,
      ),
  });
  const fxRuntime = useFxRateUpdates(FX_RATE_QUERY_KEY, rateQuery.data?.validUntil);
  const availableRate =
    !rateQuery.isError && isPreviewFxAvailable(rateQuery.data, Date.now())
      ? rateQuery.data
      : null;

  const executeMutation = useMutation({
    mutationFn: async (action: FxAction) => {
      // A new intent uses a fresh wallet read (and fresh Futures collateral when
      // withdrawing from Futures). A retained quote/key reconciles an earlier
      // execution even if the refreshed wallet reflects its debit.
      if (!action.quote) {
        const fresh = await walletsQuery.refetch();
        if (!isCurrent(action.request)) return null;
        const freshData =
          fresh.isError || fresh.data?.tradingAccountId !== action.request.scope.accountId
            ? null
            : fresh.data;
        const sourceWallet = freshData
          ? action.request.payload.fromCurrency === 'KRW'
            ? getWalletByIdentity(freshData, 'securities', 'KRW')
            : getWalletByIdentity(freshData, action.request.usdScope, 'USD')
          : null;
        if (action.request.usdScope !== 'securities') {
          const destWallet = freshData
            ? action.request.payload.fromCurrency === 'KRW'
              ? getWalletByIdentity(freshData, action.request.usdScope, 'USD')
              : getWalletByIdentity(freshData, 'securities', 'KRW')
            : null;
          if (
            !sourceWallet?.id ||
            !destWallet?.id ||
            sourceWallet.id !== action.request.sourceWalletId ||
            destWallet.id !== action.request.destinationWalletId
          ) {
            throw new WalletBalanceCheckError(false);
          }
        }
        let available = transferAvailableAmount(sourceWallet);
        if (
          action.request.payload.fromCurrency === 'USD' &&
          action.request.usdScope === 'crypto_futures'
        ) {
          const collateral = await futuresCollateralQuery.refetch();
          if (!isCurrent(action.request)) return null;
          available =
            fresh.isError || collateral.isError
              ? null
              : futuresTransferAvailableAmount(
                  collateral.data,
                  action.request.scope.accountId,
                  sourceWallet,
                );
        }
        if (available === null) throw new WalletBalanceCheckError(false);
        if (!transferAmountFits(action.request.payload.sourceAmount, available)) {
          throw new WalletBalanceCheckError(true);
        }
      }

      if (action.request.usdScope !== 'securities') {
        return runQuotedAction<FxRequest, WalletFxTransferQuoteDto, WalletFxTransferDto>(
          action as QuotedAction<FxRequest, WalletFxTransferQuoteDto>,
          {
            quote: (request) =>
              quoteTradingAccountWalletTransfer(
                request.scope.accountId,
                {
                  sourceWalletId: request.sourceWalletId ?? '',
                  destinationWalletId: request.destinationWalletId ?? '',
                  amount: request.payload.sourceAmount,
                },
                request.payload.fromCurrency,
              ),
            execute: (request, quote, key) =>
              executeTradingAccountWalletTransfer(request.scope.accountId, quote, key),
            isCurrent: () => isCurrent(action.request),
          },
        );
      }

      return runQuotedAction<FxRequest, FxQuoteDto, FxExecuteDto>(
        action,
        {
          quote: (request) =>
            quoteTradingAccountFx(request.scope.accountId, request.payload),
          execute: (request, quote, key) =>
            executeTradingAccountFx(request.scope.accountId, {
              quoteId: quote.quoteId,
              fromCurrency: quote.fromCurrency,
              toCurrency: quote.toCurrency,
              sourceAmount: quote.sourceAmount,
              idempotencyKey: key,
            }),
          isCurrent: () => isCurrent(action.request),
        },
      );
    },
    retry: false,
    onSettled: () => {
      submitLockRef.current = false;
    },
    onSuccess: async (data, action) => {
      if (!data) return;
      const request = action.request;
      clearUncertainFxCommand(request.scope.accountId, action.idempotencyKey);
      if (isCurrent(request)) {
        actionRef.current = null;
        setUncertainCommand(null);
        if (request.usdScope === 'securities') {
          const fxResult = data.result as FxExecuteDto;
          // A beginner following QUEST 01 sees the guide's server-checked
          // completion instead of this sheet; the command itself is unchanged.
          const committed =
            typeof fxResult.exchangeId === 'string' &&
            !!fxResult.exchangeId &&
            fxResult.quoteId === data.quote.quoteId &&
            fxResult.fromCurrency === request.payload.fromCurrency &&
            fxResult.toCurrency === request.payload.toCurrency &&
            typeof fxResult.sourceAmount === 'string' &&
            isPositiveInput(fxResult.sourceAmount, 8) &&
            transferAmountFits(fxResult.sourceAmount, request.payload.sourceAmount) &&
            transferAmountFits(request.payload.sourceAmount, fxResult.sourceAmount);
          const adopted =
            committed &&
            request.reportQuestCommand({
              kind: 'fx',
              accountId: request.scope.accountId,
              fromCurrency: fxResult.fromCurrency,
              toCurrency: fxResult.toCurrency,
              summary: `받은 금액 ${getFxExecuteSuccessDisplay(fxResult).netTargetAmount}`,
            });
          // A host continuing elsewhere (back to its transfer) takes the result; else the receipt.
          if (committed && onExchanged) onExchanged(fxResult);
          else if (!adopted) setSuccessData(fxResult);
        } else {
          const compositeResult = data.result as WalletFxTransferDto;
          if (onExchanged && allowUsdWalletSelection) onExchanged(compositeResult.fx);
          else setSuccessData(compositeResult);
        }
        setEntry((current) => ({ currency: current.currency, text: '' }));
        setChosenRatio(null);
        setFxDomainState(null);
        setFieldError(null);
        setDomainError(null);
        setDiagnosticError(null);
      }
      // Invalidate the acting account even after a switch/unmount.
      await Promise.all([
        request.usdScope === 'securities'
          ? invalidateAfterFx(queryClient, request.scope.accountId, {
              seasonUi: request.seasonUi,
            })
          : invalidateAfterWalletFxTransfer(queryClient, request.scope.accountId, {
              seasonUi: request.seasonUi,
              futuresCollateral: request.usdScope === 'crypto_futures',
            }),
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.wallet.fxRate(FX_RATE_PARAMS) }),
      ]);
    },
    onError: (error, action) => {
      const uncertain = isUncertainFxExecuteError(error, !!action.quote);
      if (uncertain && action.quote) {
        action.uncertain = true;
        // Retain per-account in memory even after unmount or account switch so
        // reopening or returning to this account reconciles instead of duplicating.
        const record = setUncertainFxCommand({
          accountId: action.request.scope.accountId,
          idempotencyKey: action.idempotencyKey,
          quote: action.quote,
          usdScope: action.request.usdScope,
          fromCurrency: action.request.payload.fromCurrency,
          toCurrency: action.request.payload.toCurrency,
          sourceAmount: action.request.payload.sourceAmount,
          sourceWalletId: action.request.sourceWalletId,
          destinationWalletId: action.request.destinationWalletId,
          isGeneral: action.request.isGeneral,
          seasonUi: action.request.seasonUi,
          lastError: error,
        });
        // Refresh the acting account's wallets/ledger so any committed change
        // is observable if the user closes this sheet to check balances.
        void (action.request.usdScope === 'securities'
          ? invalidateAfterFx(queryClient, action.request.scope.accountId, {
              seasonUi: action.request.seasonUi,
            })
          : invalidateAfterWalletFxTransfer(queryClient, action.request.scope.accountId, {
              seasonUi: action.request.seasonUi,
              futuresCollateral: action.request.usdScope === 'crypto_futures',
            }));
        if (!isCurrent(action.request)) return;
        balanceFailureRead.current = {
          wallets: walletsQuery.dataUpdatedAt,
          futures: futuresCollateralQuery.dataUpdatedAt,
        };
        actionRef.current = action;
        setUncertainCommand(record);
        setFromCurrency(action.request.payload.fromCurrency);
        setSelectedUsdScope(action.request.usdScope);
        setEntry({
          currency: action.request.payload.fromCurrency,
          text: action.request.payload.sourceAmount,
        });
        setChosenRatio(null);
        setFieldError(null);
        setDomainError(null);
        setFxDomainState(null);
        setDiagnosticError(error);
        return;
      }

      // Definitive non-execution: the server checks committed replay before
      // status/expiry/balance validation, so a 4xx rejection or preflight check
      // confirms this command did not execute and clears any prior uncertainty.
      clearUncertainFxCommand(action.request.scope.accountId, action.idempotencyKey);
      if (!isCurrent(action.request)) return;
      balanceFailureRead.current = {
        wallets: walletsQuery.dataUpdatedAt,
        futures: futuresCollateralQuery.dataUpdatedAt,
      };
      action.uncertain = false;
      actionRef.current = null;
      setUncertainCommand(null);
      setDiagnosticError(error);
      const code = getApiErrorCode(error);
      if (isFxRequoteRequiredCode(code)) {
        setFxDomainState('fx_execute_requote_required');
        setDomainError(
          code === ERROR_CODE.QUOTE_EXPIRED
            ? QUOTE_EXPIRED_MESSAGE
            : REQUOTE_REQUIRED_MESSAGE,
        );
      } else if (
        isFxIdempotencyConflictCode(code) ||
        code === 'WALLET_TRANSFER_IDEMPOTENCY_CONFLICT'
      ) {
        setFxDomainState('fx_idempotency_conflict');
        setDomainError(IDEMPOTENCY_CONFLICT_MESSAGE);
      } else {
        setFxDomainState('fx_execute_rejected');
        setDomainError(
          error instanceof WalletBalanceCheckError
            ? error.message
            : error instanceof WalletTransferContractError
              ? error.message
              : getFxDomainErrorMessage(
                  code,
                  action.request.isGeneral,
                  action.request.usdScope !== 'securities',
                ),
        );
      }
    },
  });

  const toCurrency: Currency = otherFxCurrency(fromCurrency);

  const amounts = resolveFxAmounts({
    fromCurrency,
    entry,
    rate: availableRate,
    feeRate: !feeQuery.isError ? feeQuery.data?.feePolicy?.fxFeeRate : null,
    now: Date.now(),
  });
  const { preview, sourceAmount } = amounts;
  const entryText = entry.text.trim();

  const walletLookupState = useMemo(
    () =>
      getWalletViewState(walletsQuery.data, rateQuery.data, {
        walletIsLoading: walletsQuery.isLoading,
        walletIsError: walletsQuery.isError,
        rateIsLoading: rateQuery.isLoading,
        rateIsError: rateQuery.isError,
        walletError: walletsQuery.error,
        rateError: rateQuery.error,
      }),
    [
      walletsQuery.data,
      walletsQuery.isLoading,
      walletsQuery.isError,
      walletsQuery.error,
      rateQuery.data,
      rateQuery.isLoading,
      rateQuery.isError,
      rateQuery.error,
    ],
  );

  useEffect(() => {
    clearInputFocus();
    setDraftAccountId(accountId);
    const restored = accountId ? getUncertainFxCommand(accountId) : null;
    setChosenRatio(null);
    setFieldError(null);
    setDomainError(null);
    setFxDomainState(null);
    setSuccessData(null);
    if (restored) {
      setUncertainCommand(restored);
      setFromCurrency(restored.fromCurrency);
      setSelectedUsdScope(restored.usdScope);
      setEntry({ currency: restored.fromCurrency, text: restored.sourceAmount });
      setDiagnosticError(restored.lastError ?? null);
      actionRef.current = buildRestoredAction(restored, {
        accountId: scopeRef.current.accountId,
        scopeEpoch: scopeRef.current.epoch,
      });
    } else {
      setUncertainCommand(null);
      setFromCurrency(initialFromCurrency);
      setSelectedUsdScope('securities');
      setEntry({ currency: initialFromCurrency, text: '' });
      setDiagnosticError(null);
      actionRef.current = null;
    }
  }, [accountId, clearInputFocus, initialFromCurrency]);

  const pending = executeMutation.isPending;
  useEffect(() => {
    onBusyChange?.(pending);
  }, [onBusyChange, pending]);
  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);

  const scopedWallets =
    walletsQuery.data?.tradingAccountId === accountId ? walletsQuery.data : undefined;
  const krwWallet = getWalletByIdentity(scopedWallets, 'securities', 'KRW');
  const usdWallet = getWalletByIdentity(scopedWallets, usdScope, 'USD');
  const sourceWallet = fromCurrency === 'KRW' ? krwWallet : usdWallet;
  const destinationWallet = fromCurrency === 'KRW' ? usdWallet : krwWallet;
  const compositeIdsReady =
    !isComposite ||
    (typeof sourceWallet?.id === 'string' &&
      !!sourceWallet.id &&
      typeof destinationWallet?.id === 'string' &&
      !!destinationWallet.id &&
      sourceWallet.id !== destinationWallet.id);

  // Spendable (balance − reserved, or Futures free collateral when withdrawing
  // from Futures) as last read, for the wallets and the ratio; the balance check
  // below still waits for a settled read.
  const spendable = (currency: Currency): string | null => {
    if (!scopedWallets) return null;
    if (currency === 'KRW') return transferAvailableAmount(krwWallet);
    if (sourceIsFutures) {
      return futuresCollateralQuery.isError
        ? null
        : futuresTransferAvailableAmount(futuresCollateralQuery.data, accountId, usdWallet);
    }
    return transferAvailableAmount(usdWallet);
  };

  const balanceReady =
    !walletsQuery.isError &&
    !walletsQuery.isLoading &&
    !walletsQuery.isFetching &&
    (!sourceIsFutures ||
      (!futuresCollateralQuery.isError &&
        !futuresCollateralQuery.isLoading &&
        !futuresCollateralQuery.isFetching));
  const sourceAvailable = balanceReady ? spendable(fromCurrency) : null;
  const amountFits = !!sourceAmount && transferAmountFits(sourceAmount, sourceAvailable);
  const uncertainRetry = isUncertain;
  const insufficient =
    !!sourceAmount && sourceAvailable !== null && !amountFits && !uncertainRetry;

  useEffect(() => {
    const refreshed =
      walletsQuery.dataUpdatedAt !== balanceFailureRead.current.wallets ||
      (sourceIsFutures &&
        futuresCollateralQuery.dataUpdatedAt !== balanceFailureRead.current.futures);
    if (domainError === '잔액이 부족합니다.' && balanceReady && amountFits && refreshed) {
      setDomainError(null);
    }
  }, [
    amountFits,
    balanceReady,
    domainError,
    futuresCollateralQuery.dataUpdatedAt,
    sourceIsFutures,
    walletsQuery.dataUpdatedAt,
  ]);

  const viewState: WalletFxViewState =
    walletLookupState !== 'wallet_ready'
      ? walletLookupState
      : pending
        ? 'fx_execute_submitting'
        : fxDomainState ??
          (entryText && amounts.invalidReason ? 'fx_input_invalid' : 'fx_input_idle');

  const canReconcileUncertain =
    isUncertain &&
    !pending &&
    !successData &&
    !actionRef.current?.completed;

  const canExecute =
    canReconcileUncertain ||
    (walletLookupState === 'wallet_ready' &&
      compositeIdsReady &&
      !!availableRate &&
      !!preview &&
      !!sourceAmount &&
      amountFits &&
      capabilities?.canExchange &&
      !pending &&
      !successData &&
      !actionRef.current?.completed);

  const inputErrorMessage =
    fieldError ??
    (entryText ? amounts.invalidReason : null) ??
    (insufficient ? '잔액이 부족합니다.' : null);

  // What the beginner quest guide may point at next; it reads, never drives.
  const guideRate = availableRate
    ? 'available'
    : rateQuery.isLoading
      ? 'loading'
      : 'unavailable';
  useEffect(() => {
    publishQuestGuideFacts('fx', {
      screen: 'fx',
      accountId,
      blocked: !capabilities?.canExchange,
      fromCurrency,
      amountValid: !!sourceAmount && (amountFits || uncertainRetry),
      rate: guideRate,
      previewReady: !!sourceAmount && !!preview && !!availableRate,
      canExecute: !!canExecute,
      pending,
      failed: !!domainError,
    });
  });
  const { revealView } = inputScroll;
  useEffect(() => {
    registerQuestGuideReveal('fx', (node) => revealView(node, 'start'));
    return () => {
      registerQuestGuideReveal('fx', null);
      publishQuestGuideFacts('fx', null);
    };
  }, [revealView]);

  const resetFxActionState = () => {
    if (submitLockRef.current || isUncertain) return;
    actionRef.current = null;
    setFieldError(null);
    setDomainError(null);
    setDiagnosticError(null);
    setFxDomainState(null);
    setSuccessData(null);
  };
  const chooseDirection = (currency: Currency) => {
    if (submitLockRef.current || isUncertain) return;
    setDraftAccountId(accountId);
    setFromCurrency(currency);
    setChosenRatio(null);
    resetFxActionState();
  };
  const chooseUsdWallet = (scope: UsdWalletScope) => {
    if (submitLockRef.current || isUncertain || !allowUsdWalletSelection || scope === usdScope) return;
    setDraftAccountId(accountId);
    setSelectedUsdScope(scope);
    setChosenRatio(null);
    resetFxActionState();
  };
  const editAmount = (currency: Currency, text: string) => {
    if (submitLockRef.current || isUncertain) return;
    setDraftAccountId(accountId);
    setEntry({ currency, text });
    setChosenRatio(null);
    resetFxActionState();
  };

  // The ratio bar sizes the amount to pay from the paying wallet's spendable
  // balance; a typed amount (either field) moves the thumb back, never the text.
  const ratioBase = spendable(fromCurrency);
  const ratioDisabledReason =
    ratioBase === null
      ? sourceIsFutures && futuresCollateralQuery.isFetching
        ? '선물 지갑의 사용 가능 금액을 확인하고 있습니다.'
        : '보내는 지갑의 사용 가능 금액을 확인할 수 없습니다.'
      : !(Number(ratioBase) > 0)
        ? '보내는 지갑에 사용 가능한 금액이 없습니다.'
        : null;
  const activeRatio =
    !ratioDisabledReason &&
    chosenRatio !== null &&
    entry.currency === fromCurrency &&
    (chosenRatio === 0 ? !entry.text : fxSourceAtRatio(ratioBase, chosenRatio) === entry.text)
      ? chosenRatio
      : null;
  const displayedRatio = activeRatio ?? fxSourceShare(sourceAmount, ratioBase);
  const applyRatio = (value: number) => {
    if (submitLockRef.current || isUncertain || ratioDisabledReason || !Number.isFinite(value)) return;
    const ratio = Math.max(0, Math.min(1, value));
    const text = ratio === 0 ? '' : fxSourceAtRatio(ratioBase, ratio);
    if (text === null || (ratio > 0 && !(Number(text) > 0))) {
      setFieldError('계산된 환전 금액이 너무 작습니다.');
      return;
    }
    setDraftAccountId(accountId);
    setEntry({ currency: fromCurrency, text });
    setChosenRatio(ratio);
    resetFxActionState();
  };
  const retryWalletLookup = () => {
    void walletsQuery.refetch();
    void rateQuery.refetch();
    if (sourceIsFutures) void futuresCollateralQuery.refetch();
  };
  const executeQuote = () => {
    if (submitLockRef.current || !canExecute) return;
    if (isUncertain && activeUncertain) {
      // Reconcile the unresolved command with its exact original quote and
      // idempotency key without requiring fresh balance/rate/fee previews.
      const currentScope = readScope();
      const existing = actionRef.current;
      const action =
        existing &&
        existing.uncertain &&
        existing.quote &&
        existing.idempotencyKey === activeUncertain.idempotencyKey &&
        existing.request.scope.accountId === currentScope.accountId &&
        existing.request.scope.scopeEpoch === currentScope.scopeEpoch
          ? existing
          : buildRestoredAction(activeUncertain, currentScope);
      actionRef.current = action;
      setFieldError(null);
      setDomainError(null);
      setFxDomainState(null);
      submitLockRef.current = true;
      executeMutation.mutate(action);
      return;
    }
    if (!sourceAmount) return;
    if (isComposite && !fxTransferGate.allowed) {
      fxTransferGate.guard(() => undefined);
      return;
    }
    if (isComposite && (!sourceWallet?.id || !destinationWallet?.id)) return;
    setFieldError(null);
    setDomainError(null);
    setDiagnosticError(null);
    setFxDomainState(null);
    // A kept command is resent only while it pays what the form shows and targets
    // the exact same wallet pair. A changed wallet, direction, or amount is a new intent.
    const kept = actionRef.current?.request;
    if (
      kept &&
      (kept.payload.fromCurrency !== fromCurrency ||
        kept.payload.toCurrency !== toCurrency ||
        kept.payload.sourceAmount !== sourceAmount ||
        kept.usdScope !== usdScope ||
        kept.sourceWalletId !== sourceWallet?.id ||
        kept.destinationWalletId !== destinationWallet?.id)
    ) {
      actionRef.current = null;
    }
    actionRef.current ??= {
      request: {
        scope: readScope(),
        seasonUi: capabilities?.isSeason ?? false,
        isGeneral: capabilities?.isGeneral === true,
        usdScope,
        sourceWalletId: sourceWallet?.id,
        destinationWalletId: destinationWallet?.id,
        reportQuestCommand: captureQuestGuideCommand(),
        payload: { fromCurrency, toCurrency, sourceAmount },
      },
      idempotencyKey: createIdempotencyKey(isComposite ? 'wallet-fx-transfer' : 'fx'),
    };
    submitLockRef.current = true;
    executeMutation.mutate(actionRef.current);
  };

  if (accountsLoading) {
    return <FullPageLoading message="지갑 정보를 불러오는 중입니다." />;
  }

  if (accountsError) {
    return (
      <ErrorState
        error={accountsFailure}
        title="계정 정보를 불러오지 못했습니다."
        onRetry={() => void refetchAccounts()}
      />
    );
  }

  if (hasAccount && !isUncertain && viewState === 'wallet_loading') {
    return <FullPageLoading message="지갑 정보를 불러오는 중입니다." />;
  }

  if (noAccounts || !hasAccount) {
    return (
      <View style={styles.content}>
        <View style={styles.card} testID="wallet-fx-no-account">
          <Text style={styles.blockedTitle}>환전할 투자 계정이 없습니다.</Text>
          <Text style={styles.blockedMessage}>
            홈에서 투자 계정을 시작하거나 선택한 뒤 환전할 수 있습니다.
          </Text>
        </View>
      </View>
    );
  }

  const exchangeBlockMessage = capabilities?.canExchange
    ? null
    : getCapabilityBlockMessage(capabilities, capabilities?.exchangeBlockReason);

  if (exchangeBlockMessage && !isUncertain) {
    return (
      <View style={styles.content}>
        <View testID={TEST_IDS.tradingAccount.capabilityNotice} style={styles.card}>
          <Text style={styles.label}>환전</Text>
          <Text style={styles.blockedTitle}>환전이 제한된 계정입니다.</Text>
          <Text style={styles.blockedMessage}>{exchangeBlockMessage}</Text>
        </View>
      </View>
    );
  }

  const integrityFailure = findAccountIntegrityFailure([
    {
      section: '지갑',
      isError: walletsQuery.isError,
      error: walletsQuery.error,
      retry: () => void walletsQuery.refetch(),
    },
    {
      section: '선물 담보',
      isError: sourceIsFutures && futuresCollateralQuery.isError,
      error: futuresCollateralQuery.error,
      retry: () => void futuresCollateralQuery.refetch(),
    },
  ]);

  if (integrityFailure) {
    return (
      <View style={styles.content} testID={TEST_IDS.tradingAccount.integrityError}>
        <ErrorState
          error={integrityFailure.error}
          title={ACCOUNT_INTEGRITY_TITLE}
          message={integrityFailure.message}
          onRetry={integrityFailure.retry}
          diagnosticError={walletsQuery.error}
        />
      </View>
    );
  }

  if (!isUncertain && viewState === 'wallet_not_joined') {
    return (
      <BlockedState
        title="시즌 참가가 필요합니다."
        message="시즌에 참가해야 지갑과 환전 기능을 사용할 수 있습니다."
        actionLabel="시즌 참가하기"
        onAction={() => rootNavigation.navigate('SeasonJoin')}
      />
    );
  }

  if (!isUncertain && viewState === 'wallet_unavailable') {
    return (
      <ErrorState
        title="지갑 정보를 사용할 수 없습니다."
        message="지갑 정보가 아직 준비되지 않았습니다."
        onRetry={retryWalletLookup}
        error={walletsQuery.isError ? walletsQuery.error : undefined}
      />
    );
  }

  if (!isUncertain && (viewState === 'wallet_error' || !walletsQuery.data)) {
    return (
      <ErrorState
        title="지갑 정보를 불러오지 못했습니다."
        message="지갑 조회에 실패했습니다."
        onRetry={retryWalletLookup}
        error={walletsQuery.error}
      />
    );
  }

  const usdWalletName = getFxWalletLabel(usdScope, 'USD');
  const uncertainSourceLabel = activeUncertain
    ? activeUncertain.fromCurrency === 'KRW'
      ? '증권 KRW'
      : getFxWalletLabel(activeUncertain.usdScope, 'USD')
    : null;
  const uncertainDestLabel = activeUncertain
    ? activeUncertain.toCurrency === 'KRW'
      ? '증권 KRW'
      : getFxWalletLabel(activeUncertain.usdScope, 'USD')
    : null;
  const uncertainPendingOnServer =
    isUncertain && IDEMPOTENCY_PENDING_CODES.has(getApiErrorCode(diagnosticError) ?? '');

  // The sheet supplies keyboard room; the scroll keeps the input and CTA visible.
  return (
    <View ref={questGuideTarget('fx-viewport')} collapsable={false} style={styles.viewport}>
      <ScrollView
        ref={inputScroll.scrollRef}
        style={styles.scroll}
        onLayout={inputScroll.revealFocusedInput}
        onContentSizeChange={inputScroll.revealFocusedInput}
        onScroll={inputScroll.onScroll}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="none"
        testID={TEST_IDS.walletFx.screen}
        contentContainerStyle={styles.content}
      >
        {successData ? (
          <FxReceipt payload={successData} onGoMarket={onGoMarket}
            onDone={() => { if (onDone) onDone(); else setSuccessData(null); }} />
        ) : (
          <>
            {!availableRate && !rateQuery.isLoading ? (
              <View ref={questGuideTarget('fx-rate-error')} collapsable={false} style={styles.card} testID="fx-rate-unavailable">
                <Text style={styles.errorText}>
                  현재 환율을 사용할 수 없어 환전 기능이 잠시 중단되었습니다.
                </Text>
                <CTAButton
                  variant="neutral"
                  label={rateQuery.isFetching ? '환율 불러오는 중' : '환율 다시 불러오기'}
                  state={rateQuery.isFetching ? 'loading' : 'enabled'}
                  onPress={() => void rateQuery.refetch()}
                />
                <AdminDiagnosticPanel
                  error={rateQuery.error}
                  runtime={{
                    ...fxRuntime,
                    rateState: rateQuery.data?.state,
                    capturedAt: rateQuery.data?.capturedAt,
                    validUntil: rateQuery.data?.validUntil,
                    previewRateAvailable: false,
                    fallbackIntervalMs: FX_RATE_FALLBACK_INTERVAL_MS,
                    lastRestDataUpdatedAt: rateQuery.dataUpdatedAt,
                  }}
                />
              </View>
            ) : null}
            {availableRate &&
            (fxRuntime?.socketStatus === 'disconnected' ||
              fxRuntime?.socketStatus === 'reconnecting' ||
              fxRuntime?.socketStatus === 'auth_failed' ||
              fxRuntime?.subscriptionError === true) ? (
              <AdminDiagnosticPanel runtime={fxRuntime} />
            ) : null}

            {/* 증권 KRW stays fixed on top; the selected USD wallet sits below. */}
            <FxWalletField
              currency="KRW"
              walletName="증권 KRW"
              paying={fromCurrency === 'KRW'}
              spendable={spendable('KRW')}
              value={amounts.fields.KRW}
              editable={!pending && !isUncertain}
              fieldRef={krwFieldRef}
              inputRef={fromCurrency === 'KRW' ? questGuideTarget('fx-amount') : undefined}
              onChangeText={(text) => editAmount('KRW', text)}
              onFocus={() => inputScroll.onInputFocus(krwFieldRef.current)}
              onBlur={inputScroll.onInputBlur}
            />
            <View
              ref={questGuideTarget('fx-direction')}
              collapsable={false}
              style={styles.directionRow}
              testID="wallet-fx-direction-row"
              accessibilityRole="radiogroup"
              accessibilityLabel="환전 방향"
            >
              <DirectionArrow
                testID={TEST_IDS.walletFx.directionKrwUsd}
                direction="down"
                accessibilityLabel={`증권 KRW에서 ${usdWalletName}로 환전`}
                selected={fromCurrency === 'KRW'}
                disabled={pending || isUncertain}
                onPress={() => chooseDirection('KRW')}
              />
              <DirectionArrow
                testID={TEST_IDS.walletFx.directionUsdKrw}
                direction="up"
                accessibilityLabel={`${usdWalletName}에서 증권 KRW로 환전`}
                selected={fromCurrency === 'USD'}
                disabled={pending || isUncertain}
                onPress={() => chooseDirection('USD')}
              />
            </View>
            <FxWalletField
              currency="USD"
              walletName={usdWalletName}
              paying={fromCurrency === 'USD'}
              spendable={spendable('USD')}
              spendableLoading={sourceIsFutures && futuresCollateralQuery.isFetching}
              value={amounts.fields.USD}
              editable={!pending && !isUncertain}
              fieldRef={usdFieldRef}
              inputRef={fromCurrency === 'USD' ? questGuideTarget('fx-amount') : undefined}
              onChangeText={(text) => editAmount('USD', text)}
              onFocus={() => inputScroll.onInputFocus(usdFieldRef.current)}
              onBlur={inputScroll.onInputBlur}
              walletSelector={
                allowUsdWalletSelection ? (
                  <View
                    testID="fx-usd-wallet-selector"
                    style={styles.usdWalletOptions}
                    accessibilityRole="radiogroup"
                    accessibilityLabel="환전 USD 지갑 선택"
                  >
                    {USD_WALLET_OPTIONS.map((option) => {
                      const active = usdScope === option.scope;
                      const chipDisabled = pending || isUncertain;
                      return (
                        <ActionPressable
                          key={option.scope}
                          testID={`fx-usd-wallet-${option.scope}`}
                          accessibilityRole="radio"
                          accessibilityLabel={option.label}
                          accessibilityState={{ selected: active, checked: active, disabled: chipDisabled }}
                          aria-checked={active}
                          disabled={chipDisabled}
                          hitSlop={{ top: 4, bottom: 4 }}
                          style={[styles.usdWalletChip, active && filterChip.selected, chipDisabled && styles.chipDisabled]}
                          onPress={() => chooseUsdWallet(option.scope)}
                        >
                          <Text style={[styles.usdWalletChipText, active ? filterChip.selectedText : filterChip.text]}>
                            {option.label}
                          </Text>
                        </ActionPressable>
                      );
                    })}
                  </View>
                ) : null
              }
              extraNotice={
                !isUncertain &&
                sourceIsFutures &&
                spendable('USD') === null &&
                !futuresCollateralQuery.isFetching ? (
                  <View style={styles.collateralRetry}>
                    <Text testID="fx-futures-collateral-error" style={styles.errorText}>
                      현재 선물 지갑의 사용 가능 금액을 확인할 수 없습니다.
                    </Text>
                    <CTAButton
                      testID="fx-futures-collateral-retry"
                      variant="neutral"
                      label="사용 가능 금액 다시 확인"
                      state={pending ? 'disabled' : 'enabled'}
                      onPress={() => void futuresCollateralQuery.refetch()}
                    />
                  </View>
                ) : null
              }
            />

            {isUncertain && activeUncertain ? (
              <View
                testID="fx-uncertain-notice"
                style={styles.uncertainCard}
                accessibilityLiveRegion="polite"
              >
                <Text style={styles.uncertainTitle}>환전 결과를 확인하지 못했습니다</Text>
                <Text style={styles.uncertainSummary}>
                  {uncertainSourceLabel} → {uncertainDestLabel} ·{' '}
                  {formatMoney(activeUncertain.sourceAmount, activeUncertain.fromCurrency)}
                </Text>
                <Text style={styles.uncertainBody}>
                  {uncertainPendingOnServer
                    ? '이전 환전 요청이 아직 처리 중입니다. 중복 환전을 막기 위해 기존 요청을 유지하고 있습니다. 잠시 후 아래 버튼으로 같은 요청의 처리 결과를 다시 확인해주세요.'
                    : '네트워크 오류 등으로 처리 결과를 확인하지 못했습니다. 서버에서 이미 완료되었을 수 있어 중복 환전을 막기 위해 기존 요청을 유지하고 있습니다. 아래 버튼으로 같은 요청의 처리 결과를 다시 확인해주세요.'}
                </Text>
                <AdminDiagnosticPanel error={diagnosticError} />
              </View>
            ) : inputErrorMessage || domainError ? (
              <View style={styles.messages}>
                {inputErrorMessage ? <Text style={styles.errorText}>{inputErrorMessage}</Text> : null}
                {domainError ? <Text style={styles.errorText}>{domainError}</Text> : null}
                {domainError ? <AdminDiagnosticPanel error={diagnosticError} /> : null}
              </View>
            ) : null}

            {/* The beginner guide spotlights these with the amount (QUEST 01). */}
            <View ref={questGuideTarget('fx-ratio')} collapsable={false} style={styles.ratio}>
              <OrderRatioControls
                testID="wallet-fx-ratio"
                label="환전 비율"
                accessibilityLabel="보내는 지갑의 사용 가능 금액 중 환전할 비율"
                pickLabel="사용 가능 금액"
                value={displayedRatio}
                active={activeRatio}
                disabled={pending || isUncertain || !!ratioDisabledReason}
                reason={ratioDisabledReason}
                onChange={applyRatio}
              />
            </View>

            <View ref={questGuideTarget('fx-preview')} collapsable={false} style={styles.card} testID="fx-indicative-preview">
              <Text ref={questGuideTarget('fx-quote-title')} style={styles.label} testID="fx-quote-title">
                예상 환전 견적
              </Text>
              <PreviewAmounts
                rows={[
                  {
                    label: '적용 환율 (USD/KRW)',
                    value: availableRate
                      ? formatDisplayDecimal(availableRate.rate)
                      : rateQuery.isLoading
                        ? '불러오는 중'
                        : '-',
                    ref: questGuideTarget('fx-rate-row'),
                    testID: 'fx-preview-rate',
                  },
                  {
                    label: '예상 수수료',
                    value: preview ? formatPreviewMoney(preview.feeAmount, preview.feeCurrency) : '-',
                    ref: questGuideTarget('fx-fee-row'),
                    testID: 'fx-preview-fee',
                  },
                  {
                    label: '예상 수령액',
                    value: preview ? formatPreviewMoney(preview.netTargetAmount, toCurrency) : '-',
                    ref: questGuideTarget('fx-net-row'),
                    testID: 'fx-preview-net',
                  },
                ]}
              />
              {availableRate?.market?.state === 'closed' && availableRate.market.usingClosingRate ? (
                <Text style={styles.helper} testID="fx-closed-market-rate">
                  외환시장 휴장 중이라 마지막 환율을 적용합니다.
                </Text>
              ) : null}
              {preview && availableRate ? (
                <Text style={styles.helper}>
                  {amounts.basis === 'target' ? TARGET_BASIS_HELPER : SOURCE_BASIS_HELPER}
                </Text>
              ) : entryText && !amounts.invalidReason ? (
                <>
                  <Text style={styles.errorText}>
                    {!availableRate
                      ? '현재 환율이 없거나 오래되어 예상 금액을 계산할 수 없습니다.'
                      : feeQuery.isPending
                        ? '수수료 정보를 확인하는 중입니다.'
                        : '수수료 정보를 불러오지 못해 예상 금액을 계산할 수 없습니다.'}
                  </Text>
                  {feeQuery.isError ? <AdminDiagnosticPanel error={feeQuery.error} /> : null}
                  {feeQuery.isError ? (
                    <CTAButton
                      variant="neutral"
                      label="수수료 다시 불러오기"
                      onPress={() => void feeQuery.refetch()}
                    />
                  ) : null}
                </>
              ) : null}
            </View>
            <View ref={inputScroll.submitRef} collapsable={false}>
              <View ref={questGuideTarget('fx-submit')} collapsable={false}>
                <CTAButton
                  testID={TEST_IDS.walletFx.executeSubmit}
                  label={isUncertain ? '환전 결과 다시 확인' : '환전하기'}
                  state={pending ? 'loading' : canExecute ? 'enabled' : 'disabled'}
                  learningHint={!isUncertain && isComposite && fxTransferGate.locked ? fxTransferGate.message : null}
                  onPress={executeQuote}
                />
              </View>
            </View>
          </>
        )}
      </ScrollView>
    </View>
  );
}

/**
 * One wallet: its name and spendable amount (balance − reserved or Futures
 * free collateral, rounded down), optional USD wallet selector, and its amount
 * field — the amount to pay in the paying wallet, the amount to receive in the
 * other. Either can be typed.
 */
function FxWalletField({
  currency,
  walletName,
  paying,
  spendable,
  spendableLoading = false,
  value,
  editable,
  fieldRef,
  inputRef,
  walletSelector,
  extraNotice,
  onChangeText,
  onFocus,
  onBlur,
}: {
  currency: Currency;
  walletName: string;
  paying: boolean;
  spendable: string | null;
  spendableLoading?: boolean;
  value: string;
  editable: boolean;
  fieldRef: React.RefObject<View | null>;
  /** The quest guide's amount target, on the paying wallet's field. */
  inputRef?: ReturnType<typeof questGuideTarget>;
  walletSelector?: React.ReactNode;
  extraNotice?: React.ReactNode;
  onChangeText: (text: string) => void;
  onFocus: () => void;
  onBlur: () => void;
}) {
  const shown = spendableDisplayAmount(spendable, currency);
  const role = paying ? '보낼 금액' : '받을 금액 (예상)';
  return (
    <View style={styles.card} testID={`fx-wallet-${currency.toLowerCase()}`}>
      <View style={styles.walletHeader}>
        <Text style={styles.walletName} testID={`fx-wallet-${currency.toLowerCase()}-name`}>
          {walletName}
        </Text>
        <Text style={styles.walletSpendable} testID={`fx-wallet-${currency.toLowerCase()}-spendable`}>
          {shown === null
            ? spendableLoading
              ? '사용 가능 확인 중'
              : '사용 가능 -'
            : `사용 가능 ${formatMoney(shown, currency)}`}
        </Text>
      </View>
      {walletSelector}
      <View ref={fieldRef} collapsable={false} style={styles.field}>
        <Text style={styles.label}>{role}</Text>
        <TextInput
          ref={inputRef}
          testID={currency === 'KRW' ? TEST_IDS.walletFx.krwAmountInput : TEST_IDS.walletFx.usdAmountInput}
          accessibilityLabel={`${walletName} ${role}`}
          editable={editable}
          style={styles.input}
          value={value}
          onChangeText={onChangeText}
          keyboardType="decimal-pad"
          placeholder={role}
          onFocus={onFocus}
          onBlur={onBlur}
        />
      </View>
      {extraNotice}
    </View>
  );
}

/** A direction is an arrow alone; its spoken name says which way. */
function DirectionArrow({
  direction,
  selected,
  disabled,
  testID,
  accessibilityLabel,
  onPress,
}: {
  direction: 'down' | 'up';
  selected: boolean;
  disabled: boolean;
  testID: string;
  accessibilityLabel: string;
  onPress: () => void;
}) {
  const { colors } = useAppearance();
  return (
    <ActionPressable
      testID={testID}
      accessibilityRole="radio"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected, checked: selected, disabled }}
      aria-checked={selected}
      aria-disabled={disabled}
      disabled={disabled}
      style={[styles.arrow, selected && styles.arrowSelected]}
      onPress={onPress}
    >
      <Svg
        width={22}
        height={22}
        viewBox="0 0 24 24"
        fill="none"
        stroke={selected ? colors.onAccent : colors.muted}
        strokeWidth={2.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <Path d={direction === 'down' ? 'M12 4v16M5 13l7 7 7-7' : 'M12 20V4M5 11l7-7 7 7'} />
      </Svg>
    </ActionPressable>
  );
}

const styles = StyleSheet.create({
  viewport: { flexShrink: 1, minHeight: 0 },
  scroll: { flexGrow: 0 },
  content: { gap: 12, paddingTop: 4, paddingBottom: 4 },
  card: {
    borderWidth: 1,
    borderColor: semantic.border,
    borderRadius: 14,
    padding: 16,
    backgroundColor: semantic.surface,
    gap: 10,
  },
  // The wallet's name and what it can spend share a row; a long amount or a
  // large font wraps it under the name instead of clipping.
  walletHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    columnGap: 12,
    rowGap: 2,
  },
  walletName: { fontSize: 18, fontWeight: '700', lineHeight: 26, color: semantic.text, flexShrink: 0 },
  walletSpendable: {
    fontSize: 14,
    lineHeight: 21,
    color: semantic.secondary,
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  usdWalletOptions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  usdWalletChip: {
    ...filterChip.base,
    minHeight: 36,
    paddingHorizontal: 10,
    paddingVertical: 6,
    maxWidth: '100%',
  },
  usdWalletChipText: {
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    flexShrink: 1,
  },
  chipDisabled: { opacity: 0.5 },
  collateralRetry: { gap: 8 },
  field: { gap: 6 },
  directionRow: { flexDirection: 'row', justifyContent: 'center', gap: 12 },
  // Same size selected or not (the border only changes color).
  arrow: {
    width: 64,
    minHeight: 44,
    borderWidth: 2,
    borderColor: semantic.border,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: semantic.raised,
  },
  arrowSelected: { backgroundColor: semantic.selected, borderColor: semantic.text },
  uncertainCard: {
    borderWidth: 1,
    borderColor: semantic.warning,
    borderRadius: 12,
    padding: 14,
    backgroundColor: semantic.warningSurface,
    gap: 6,
  },
  uncertainTitle: {
    fontSize: 15,
    fontWeight: '700',
    lineHeight: 22,
    color: semantic.warning,
  },
  uncertainSummary: {
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 20,
    color: semantic.text,
    fontVariant: ['tabular-nums'],
  },
  uncertainBody: {
    fontSize: 13,
    lineHeight: 20,
    color: semantic.secondary,
  },
  messages: { gap: 6, paddingHorizontal: 4 },
  ratio: { paddingHorizontal: 4 },
  label: { fontSize: 13, color: semantic.secondary },
  helper: { fontSize: 14, color: semantic.secondary, lineHeight: 21, flexShrink: 1 },
  // Full text, wrapped: a capability notice that is cut to one ellipsised line
  // stops explaining why the button is gone.
  blockedTitle: { fontSize: 17, fontWeight: '700', lineHeight: 24 },
  blockedMessage: { fontSize: 14, color: semantic.secondary, lineHeight: 21 },
  errorText: { fontSize: 14, color: semantic.error },
  input: {
    borderWidth: 1,
    borderColor: semantic.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
    backgroundColor: semantic.input,
    fontSize: 16,
  },
});
