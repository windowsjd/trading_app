import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Text, View } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import ActionPressable from '../../components/common/ActionPressable';
import CTAButton from '../../components/common/CTAButton';
import SegmentedControl from '../../components/common/SegmentedControl';
import ErrorNotice from '../../components/states/ErrorNotice';
import { QUERY_KEYS } from '../../constants/queryKeys';
import {
  createConditionalSellOrder,
  type ConditionalSellCapabilitiesDto,
  type ConditionalSellCreateDto,
  type ConditionalSellExecutionType,
  type ConditionalSellLegDto,
  type ConditionalSellOrderDto,
} from '../../features/conditional/conditionalSellApi';
import {
  SELL_EXECUTION_TYPE_LABEL,
  SELL_REFERENCE_HINT,
  SELL_REFERENCE_LABEL,
  SELL_TRIGGER_CONDITION_LABEL,
  getConditionalSellKindLabel,
  getConditionalSellResultNotice,
  getSellLegDraftError,
  type SellLegDraft,
} from '../../features/conditional/conditionalSellDisplay';
import {
  getTriggerDirectionText,
  isTriggerDirectionValid,
  type TriggerCondition,
} from '../../features/conditional/autoDirection';
import {
  DIRECTION_REQUIRED,
  LIVE_PRICE_UNAVAILABLE,
  OFF_SESSION_REGISTRATION_NOTICE,
  getConditionalRegistrationErrorMessage,
  resolveConditionalDirectionMode,
  shouldRefreshAfterRegistrationError,
} from '../../features/conditional/directionMode';
import {
  conditionalExpectedAmount,
  conditionalSellQuantityAtRatio,
  getConditionalSellRatioBlock,
  ratioOfCapacity,
} from '../../features/conditional/conditionalRatio';
import { formatPreviewMoney } from '../../features/tradingAccount/indicativePreview';
import { useTriggerDirection } from '../../features/conditional/useTriggerDirection';
import { emitOrderFillEvent } from '../../features/order/fillEvents';
import { SELL_COLOR } from '../../features/order/sideColors';
import { getApiErrorCode, getApiErrorInfo, getErrorMessageFromCode } from '../../services/api/errorMapper';
import { createIdempotencyKey } from '../../utils/idempotency';
import { formatDisplayDecimal } from '../../utils/format';
import OrderNumberInput, { orderInputStyle } from './OrderNumberInput';
import OrderRatioControls from './OrderRatioControls';
import OrderStepperField from './OrderStepperField';
import TriggerDirectionChoice from './TriggerDirectionChoice';
import TriggerPriceLabel from './TriggerPriceLabel';
import { OrderAsidePortal, useOrderPriceTarget } from './OrderAside';
import { FooterFigures } from './TradingFrame';
import OrderConfirmSheet, { confirmAssetLabel, useOrderConfirm } from './OrderConfirmSheet';
import { formatEnteredAmount } from './stockOrderSummary';

type LearningGate = { allowed: boolean; locked: boolean; message: string | null; guard: (work: () => void) => void };
type Request = { accountId: string; epoch: number; body: ConditionalSellCreateDto };

const EMPTY_LEG: SellLegDraft = { triggerPrice: '', executionType: 'market', limitPrice: '', quantity: '' };
const ID = 'sell-condition';

const UNCERTAIN_CREATE = '등록 결과를 확인하지 못했어요. 대기 목록의 매도 설정을 먼저 확인해 주세요. 같은 내용으로 다시 누르면 중복 없이 다시 확인해요.';
export const SELL_WATCH_NOTICE = '감시 중에는 수량을 예약하지 않아요. 발동할 때 다른 주문이 예약하지 않은 수량만 매도해요.';
// The footer's 발동 시 예상 매도대금 (2026-12-24 follow-up): the line under the
// figures keeps 감시 중 예약 없음 and says the amount is before fees; the form's
// notice gives its price basis and that it is no fill.
export const SELL_FOOTER_NOTE = '감시 중 예약 없음 · 예상 금액은 수수료 차감 전';
export const SELL_EXPECTED_NOTICE = {
  market: '발동 시 예상 매도대금은 매도 기준가로 계산했어요. 시장가로 발동하면 체결가격에 따라 달라질 수 있어요.',
  limit: '발동 시 예상 매도대금은 발동 시 지정가격으로 계산했어요. 실제 체결금액과 다를 수 있어요.',
} as const;

/**
 * A new SELL condition on an open KRX/US/crypto Spot holding (조건주문 매도):
 * a 매도 기준가 (the price that decides the sale, not its fill price), market
 * or limit execution and its own target quantity, typed or picked as a share
 * of the holding (ratio controls). During the session (and always for crypto)
 * 이상/이하 follows that price against the fresh current price; while a
 * stock market is closed the user chooses it and the
 * server watches from the next regular session (2026-10-18); an unknown
 * market state registers nothing. Nothing is reserved while watching; several
 * settings may target more than the holding, and a firing one sells at most
 * the unreserved remainder at that moment — the server sizes and validates
 * everything. 손절가/익절가 are set from the holding card's sheet, not here.
 */
export default function SellIntentForm({
  accountId,
  asset,
  capabilities,
  blockedReason,
  holding,
  available,
  reserved,
  currentPrice,
  marketStatus = null,
  learning,
  onInputFocus,
  onInputBlur,
  onRefreshPrice,
}: {
  accountId: string;
  asset: { assetType?: string | null; settlementCurrency?: string | null; symbol?: string | null; name?: string | null; market?: string | null; id: string };
  capabilities: ConditionalSellCapabilitiesDto | null;
  /** Account/asset/holding gates the order form already resolved. */
  blockedReason: string | null;
  /** The server's holding quantity; null while unknown. */
  holding: string | null;
  /** Holding minus other orders' reservations; null when the server did not say. */
  available: string | null;
  reserved: string | null;
  /** The screen's fresh current price: the reference for 이상/이하. */
  currentPrice: string | null;
  /** The screen's market state: automatic or chosen 이상/이하. */
  marketStatus?: string | null;
  learning: LearningGate;
  onInputFocus?: (input: View | null) => void;
  onInputBlur?: () => void;
  /** Reads the screen's price and market state again. */
  onRefreshPrice?: () => void;
}) {
  const queryClient = useQueryClient();
  const currency = asset.settlementCurrency ?? '';
  const stock = asset.assetType === 'domestic_stock' || asset.assetType === 'us_stock';
  const family = capabilities?.condition;
  const canUseLimit = family?.canUseLimit === true;
  const directionMode = resolveConditionalDirectionMode({
    assetType: asset.assetType, marketStatus, offSessionMarkets: family?.offSessionMarkets,
  });
  const manual = directionMode.mode === 'manual';
  const [leg, setLeg] = useState<SellLegDraft>(EMPTY_LEG);
  // Which price an order-book tap types: 매도 기준가 unless the user is on
  // the post-trigger limit price.
  const [priceField, setPriceField] = useState<'trigger' | 'limit'>('trigger');
  // Automatic only in session: a closed market's last price is no reference.
  const trigger = useTriggerDirection(leg.triggerPrice, manual ? null : currentPrice, SELL_REFERENCE_LABEL);
  const [chosenCondition, setChosenCondition] = useState<TriggerCondition | null>(null);
  // Every closed period starts without a choice; nothing is ever assumed.
  useEffect(() => {
    if (!manual) setChosenCondition(null);
  }, [manual]);
  const condition = directionMode.mode === 'auto' ? trigger.condition : manual ? chosenCondition : null;
  // The pick that produced the quantity (kept only while it still does).
  const [chosenRatio, setChosenRatio] = useState<number | null>(null);
  const [ratioNotice, setRatioNotice] = useState<string | null>(null);
  const [directionNotice, setDirectionNotice] = useState<string | null>(null);
  const [registered, setRegistered] = useState<ConditionalSellOrderDto[] | null>(null);
  // The original error only; its public copy is mapped where it is shown.
  const [error, setError] = useState<{ cause: unknown; uncertain: boolean } | null>(null);
  // An uncertain create keeps its exact key and body for a same-intent retry;
  // any edit makes a new intent with a new key.
  const actionRef = useRef<Request | null>(null);
  const scopeRef = useRef({ epoch: 0, mounted: true });
  useEffect(() => {
    const scope = scopeRef.current;
    scope.mounted = true;
    return () => {
      scope.mounted = false;
    };
  }, []);
  const isCurrent = (request: Request) => scopeRef.current.mounted && request.epoch === scopeRef.current.epoch;

  const confirm = useOrderConfirm();
  const mutation = useMutation({
    mutationFn: (request: Request) => createConditionalSellOrder(request.accountId, request.body),
    retry: false,
    onSuccess: async (result, request) => {
      // The intents are the server's record now, wherever the user went.
      for (const row of result.conditionalOrders)
        emitOrderFillEvent({ kind: 'watch', side: 'sell', accountId: request.accountId, watchId: row.id });
      if (isCurrent(request)) {
        actionRef.current = null;
        setRegistered(result.conditionalOrders);
        setError(null);
        setLeg(EMPTY_LEG);
        setChosenRatio(null);
        setChosenCondition(null);
      }
      await queryClient.invalidateQueries({ queryKey: QUERY_KEYS.tradingAccount.conditionalSell.all(request.accountId) });
    },
    onError: (cause, request) => {
      if (!isCurrent(request)) return;
      const info = getApiErrorInfo(cause);
      const uncertain = !info.hasResponse || (info.status ?? 0) >= 500;
      if (!uncertain) actionRef.current = null;
      // The server's own price had already crossed the watch price: decide
      // the direction again from the latest price before another try.
      if (info.serverCode === 'CONDITIONAL_SELL_ALREADY_MET') trigger.reset();
      // The server saw another price or session than this screen: read both again.
      if (shouldRefreshAfterRegistrationError(info.serverCode)) onRefreshPrice?.();
      setError({ cause, uncertain });
    },
  });
  const pending = mutation.isPending;

  const edit = (update: () => void) => {
    if (pending) return;
    update();
    actionRef.current = null;
    scopeRef.current.epoch += 1;
    setRegistered(null);
    setError(null);
    setDirectionNotice(null);
    setRatioNotice(null);
  };
  const patchLeg = (patch: Partial<SellLegDraft>) => edit(() => setLeg((previous) => ({ ...previous, ...patch })));

  const legError = getSellLegDraftError(leg, { assetType: asset.assetType, holding })
    ?? (leg.executionType === 'limit' && !canUseLimit ? '지정가 발동은 현재 운영 상태에서 이용할 수 없어요.' : null);
  // Automatic: no usable current price (a price failure, never a closure) or a
  // watch price equal to it. Chosen: nothing chosen yet. Blocked: the cause.
  const directionError = directionMode.mode === 'blocked' ? directionMode.reason
    : manual ? chosenCondition ? null : DIRECTION_REQUIRED
      : trigger.direction.state === 'no_reference' ? LIVE_PRICE_UNAVAILABLE
        : trigger.direction.state === 'equal' ? getTriggerDirectionText(trigger.direction, leg.triggerPrice, currency, undefined, SELL_REFERENCE_LABEL) : null;
  const draftError = legError ?? directionError;
  // A chosen direction reads like an automatic one once a valid price is typed.
  const triggerEntered = trigger.direction.state !== 'empty' && trigger.direction.state !== 'invalid';
  const directionText = getTriggerDirectionText(manual && chosenCondition && triggerEntered
    ? { state: 'ready', condition: chosenCondition } : trigger.direction, leg.triggerPrice, currency, undefined, SELL_REFERENCE_LABEL);
  // The market moved past the watch price after the direction was decided.
  const crossed = !manual && !!condition && !!currentPrice && !isTriggerDirectionValid(condition, leg.triggerPrice, currentPrice);
  const createBlocked = !family?.canCreate ? '현재 조건주문 매도를 새로 등록할 수 없어요.' : null;
  const canSubmit = !blockedReason && !createBlocked && !draftError && !pending;
  // The footer's estimate of an accepted setting only (the direction does not
  // change it), at the setting's quantity like the ordinary SELL preview; '-'
  // otherwise, never a guessed amount.
  const expectedAmount = legError ? null : conditionalExpectedAmount({
    executionType: leg.executionType, triggerPrice: leg.triggerPrice, limitPrice: leg.limitPrice, size: leg.quantity, sizeIsAmount: false,
  });
  const expectedText = expectedAmount ? formatPreviewMoney(expectedAmount, currency) : '-';
  const typed = !!(leg.triggerPrice.trim() || leg.quantity.trim() || leg.limitPrice.trim());
  const result = registered ? getConditionalSellResultNotice(registered) : null;
  // Ratio picks: a share of the HOLDING (nothing is reserved while watching;
  // the server sizes the sale from the unreserved part when it fires).
  const ratioInput = { holding, wholeShares: stock && leg.executionType === 'limit' };
  const ratioBlock = getConditionalSellRatioBlock(ratioInput);
  const ratioDisabled = pending || !!blockedReason || !!createBlocked || !!ratioBlock;
  const quantityAtRatio = (ratio: number) => (ratioBlock ? null : conditionalSellQuantityAtRatio(ratioInput, ratio));
  const activeRatio = !ratioBlock && chosenRatio !== null
    && (chosenRatio === 0 ? leg.quantity === '' : quantityAtRatio(chosenRatio) === leg.quantity) ? chosenRatio : null;
  const shownRatio = activeRatio ?? (ratioBlock ? 0 : ratioOfCapacity(leg.quantity, quantityAtRatio(1)));
  const applyRatio = (value: number) => {
    if (ratioDisabled || !Number.isFinite(value)) return;
    const ratio = Math.max(0, Math.min(1, value));
    const next = ratio === 0 ? '' : quantityAtRatio(ratio);
    if (next === null) {
      setRatioNotice('계산된 수량이 너무 작아요.');
      return;
    }
    patchLeg({ quantity: next });
    setChosenRatio(ratio);
  };

  const bookField = leg.executionType === 'limit' ? priceField : 'trigger';
  useOrderPriceTarget(pending ? null : {
    label: bookField === 'limit' ? '발동 시 지정가격' : SELL_REFERENCE_LABEL,
    fill: (value) => patchLeg(bookField === 'limit' ? { limitPrice: value } : { triggerPrice: value }),
  });
  const quantityUnit = stock ? '주' : (asset.symbol ?? '').replace(/USDT$/u, '');

  const legBody = (): ConditionalSellLegDto => ({
    triggerPrice: leg.triggerPrice.trim(),
    executionType: leg.executionType,
    ...(leg.executionType === 'limit' ? { limitPrice: leg.limitPrice.trim() } : {}),
    quantity: leg.quantity.trim(),
  });
  // Everything the confirm sheet shows and the registration sends.
  const signature = JSON.stringify([accountId, asset.id, condition, legBody()]);
  /** The form's own gates, applied before asking and again right before sending. */
  const readyToSend = () => {
    if (!learning.allowed && !actionRef.current) {
      learning.guard(() => undefined);
      return false;
    }
    if (!canSubmit || !condition) return false;
    setError(null);
    // Never send an automatic direction the latest price no longer supports;
    // a chosen one (market closed) is sent as chosen.
    if (!actionRef.current && directionMode.mode === 'auto') {
      const changed = trigger.recheck(currentPrice);
      if (changed) { setDirectionNotice(changed); return false; }
    }
    setDirectionNotice(null);
    return true;
  };
  /** The register button: asks first. A result still unknown is re-checked as the same request. */
  const requestSubmit = () => {
    if (!readyToSend()) return;
    if (actionRef.current) submit();
    else confirm.ask(signature);
  };
  const submit = () => {
    if (!readyToSend() || !condition) return;
    actionRef.current ??= {
      accountId,
      epoch: scopeRef.current.epoch,
      body: { kind: 'condition', assetId: asset.id, triggerCondition: condition, ...legBody(),
        idempotencyKey: createIdempotencyKey('conditional_sell') },
    };
    mutation.mutate(actionRef.current);
  };

  const fields = () => {
    const id = ID;
    const over = available !== null && Number(leg.quantity) > 0 && Number(leg.quantity) > Number(available)
      && (holding === null || Number(leg.quantity) <= Number(holding));
    return (
      <View style={styles.legFields}>
        <View style={styles.group}>
          <TriggerPriceLabel side="sell" currency={currency} testID={`${id}-trigger-price`} notices={[
            ...(manual ? [{ text: OFF_SESSION_REGISTRATION_NOTICE, testID: 'sell-off-session-notice' }] : []),
            { text: SELL_WATCH_NOTICE, testID: 'sell-watch-notice' },
          ]} />
          <OrderNumberInput
            testID={`${id}-trigger-price`}
            accessibilityLabel={`${SELL_REFERENCE_LABEL} ${currency}`}
            editable={!pending}
            style={orderInputStyle}
            value={leg.triggerPrice}
            onChangeText={(value) => patchLeg({ triggerPrice: value })}
            keyboardType="decimal-pad"
            placeholder={`${SELL_REFERENCE_LABEL} 입력`}
            onFieldFocus={(input) => { setPriceField('trigger'); onInputFocus?.(input); }}
            onBlur={onInputBlur}
          />
          {manual ? (
            <>
              <Text style={styles.label}>감시 방향 · 정규장 외 시간이라 직접 선택해요</Text>
              <TriggerDirectionChoice
                testID="sell-trigger"
                value={chosenCondition}
                disabled={pending}
                onChange={(next) => edit(() => setChosenCondition(next))}
              />
              {chosenCondition && triggerEntered && directionText ? (
                <Text testID="sell-trigger-direction" accessibilityLiveRegion="polite" style={styles.direction}>
                  {`감시 조건 · ${directionText}`}
                </Text>
              ) : null}
            </>
          ) : directionMode.mode === 'blocked' ? (
            <Text testID="sell-trigger-direction" accessibilityLiveRegion="polite" style={styles.error}>
              {directionMode.reason}
            </Text>
          ) : trigger.direction.state === 'no_reference' ? (
            <>
              <Text testID="sell-trigger-direction" accessibilityLiveRegion="polite" style={styles.error}>
                {LIVE_PRICE_UNAVAILABLE}
              </Text>
              {onRefreshPrice ? (
                <ActionPressable
                  testID="sell-price-refresh"
                  accessibilityRole="button"
                  accessibilityLabel="시세 다시 불러오기"
                  disabled={pending}
                  onPress={onRefreshPrice}
                  style={styles.chip}
                >
                  <Text style={styles.chipText}>시세 다시 불러오기</Text>
                </ActionPressable>
              ) : null}
            </>
          ) : (
            <>
              <Text style={styles.label}>감시 방향 · 현재가 기준 자동</Text>
              <TriggerDirectionChoice testID="sell-trigger-auto" readOnly
                value={trigger.direction.state === 'ready' ? trigger.condition : null} />
              {directionText ? (
                <Text testID="sell-trigger-direction" accessibilityLiveRegion="polite"
                  style={trigger.direction.state === 'ready' ? styles.direction : styles.error}>
                  {trigger.direction.state === 'ready' ? `감시 조건 · ${directionText}` : directionText}
                </Text>
              ) : null}
            </>
          )}
          {crossed ? (
            <Text testID="sell-intent-already-met" style={styles.warning}>
              현재가가 매도 기준가를 지났어요. 등록할 때 감시 방향을 다시 확인해요.
            </Text>
          ) : null}
          <Text testID={`${id}-trigger-hint`} style={styles.helper}>{SELL_REFERENCE_HINT}</Text>
        </View>
        <View style={styles.group}>
          <Text style={styles.label}>발동 시 주문방식</Text>
          <SegmentedControl
            testID={`${id}-execution`}
            accessibilityLabel="발동 시 주문방식"
            compact
            value={leg.executionType}
            onChange={(next: ConditionalSellExecutionType) => patchLeg({ executionType: next, ...(next === 'market' ? { limitPrice: '' } : {}) })}
            options={(['market', 'limit'] as const).map((value) => ({
              key: value,
              label: SELL_EXECUTION_TYPE_LABEL[value],
              testID: `${id}-execution-${value}`,
              disabled: pending || (value === 'limit' && !canUseLimit),
            }))}
          />
        </View>
        {leg.executionType === 'limit' ? (
          <View style={styles.group}>
            <Text style={styles.label}>발동 시 지정가격 ({currency})</Text>
            <OrderNumberInput
              testID={`${id}-limit-price`}
              accessibilityLabel={`발동 시 지정가격 ${currency}`}
              editable={!pending}
              style={orderInputStyle}
              value={leg.limitPrice}
              onChangeText={(value) => patchLeg({ limitPrice: value })}
              keyboardType="decimal-pad"
              placeholder="지정가격 입력"
              onFieldFocus={(input) => { setPriceField('limit'); onInputFocus?.(input); }}
              onBlur={onInputBlur}
            />
          </View>
        ) : null}
        <View style={styles.group}>
          <Text style={styles.label}>매도 수량</Text>
          <OrderStepperField
            unit={stock ? 'share' : 'quantity'}
            quantityUnit={stock ? undefined : quantityUnit}
            subject="매도 수량"
            disabled={pending}
            testID={`${id}-quantity`}
            accessibilityLabel="매도 수량"
            editable={!pending}
            style={orderInputStyle}
            value={leg.quantity}
            onChangeText={(value) => {
              patchLeg({ quantity: value });
              setChosenRatio(null);
            }}
            keyboardType="decimal-pad"
            placeholder="수량 입력"
            onFieldFocus={onInputFocus}
            onBlur={onInputBlur}
          />
          {over ? (
            <Text testID={`${id}-quantity-notice`} style={styles.warning}>
              지금 발동하면 매도 가능 수량({formatDisplayDecimal(available)})만 매도돼요. 다른 주문이 예약한 수량은 쓰지 않아요.
            </Text>
          ) : null}
        </View>
        <OrderRatioControls
          variant="order"
          testID={`${id}-ratio`}
          label="수량 비율"
          accessibilityLabel="매도 수량 비율, 보유 수량 기준"
          pickLabel="보유 수량의"
          tint={stock ? SELL_COLOR : undefined}
          value={shownRatio}
          active={activeRatio}
          disabled={ratioDisabled}
          reason={blockedReason || createBlocked ? null : ratioBlock}
          notice={ratioNotice}
          onChange={applyRatio}
        />
      </View>
    );
  };

  return (
    <View style={styles.form} testID="sell-condition-form">
      {fields()}
      <Text testID="sell-intent-holding" style={styles.helper}>
        보유 {holding !== null ? formatDisplayDecimal(holding) : '-'}
        {available !== null ? ` · 매도 가능 ${formatDisplayDecimal(available)}` : ''}
        {reserved !== null && Number(reserved) > 0 ? ` (다른 주문 예약 ${formatDisplayDecimal(reserved)})` : ''}
      </Text>
      {expectedAmount ? (
        <Text testID="sell-intent-expected-notice" style={styles.helper}>{SELL_EXPECTED_NOTICE[leg.executionType]}</Text>
      ) : null}
      {blockedReason || createBlocked ? (
        <Text testID="sell-intent-blocked" style={styles.error}>{blockedReason ?? createBlocked}</Text>
      ) : null}
      {typed && draftError && draftError !== directionError ? (
        <Text testID="sell-intent-input-error" style={styles.error}>{draftError}</Text>
      ) : null}
      {directionNotice ? (
        <Text testID="sell-direction-changed" accessibilityLiveRegion="polite" style={styles.warning}>{directionNotice}</Text>
      ) : null}
      {error ? (
        <ErrorNotice error={error.cause}
          message={error.uncertain ? UNCERTAIN_CREATE
            : getConditionalRegistrationErrorMessage(getApiErrorCode(error.cause)) ?? getErrorMessageFromCode(getApiErrorCode(error.cause))}
          testID="sell-intent-error" style={styles.error} />
      ) : null}
      {registered && result ? (
        <View testID="sell-intent-registered" accessibilityLiveRegion="polite" style={RESULT_SURFACE[result.tone]}>
          <Text testID="sell-intent-registered-title" style={[styles.resultTitle, RESULT_TITLE[result.tone]]}>{result.title}</Text>
          {result.detail ? <Text style={styles.helper}>{result.detail}</Text> : null}
          {registered.map((row) => (
            <Text key={row.id} style={styles.helper}>
              {getConditionalSellKindLabel(row.kind)} · {SELL_REFERENCE_LABEL} {formatDisplayDecimal(row.triggerPrice)} {currency}{' '}
              {SELL_TRIGGER_CONDITION_LABEL[row.triggerCondition] ?? ''} 시{' '}
              {row.executionType === 'limit' && row.limitPrice ? `지정가 ${formatDisplayDecimal(row.limitPrice)} ${currency}` : '시장가'}
              {' '}매도 · 설정 수량 {formatDisplayDecimal(row.quantity)}
            </Text>
          ))}
          <Text style={styles.helper}>{result.next}</Text>
        </View>
      ) : null}
      {/* The sticky footer: a watch registration, not a reservation. */}
      <OrderAsidePortal name="footer">
        <FooterFigures figures={[
          // The server's sellable quantity only: '-' while it is unknown (never
          // the holding in its place), and a known 0 reads 0.
          { label: '매도 가능', testID: 'sell-intent-available',
            value: available !== null ? `${formatDisplayDecimal(available)}${stock ? '주' : ` ${quantityUnit}`}`.trim() : '-' },
          { label: '발동 시 예상 매도대금', testID: 'sell-intent-expected-amount', value: expectedText,
            tone: expectedAmount ? undefined : 'muted' },
        ]} note={{ text: SELL_FOOTER_NOTE, testID: 'sell-intent-reservation' }} />
        <CTAButton
          testID="sell-intent-submit"
          label={actionRef.current && error ? '같은 내용으로 다시 확인' : '조건주문 매도 등록'}
          style={{ backgroundColor: SELL_COLOR }}
          state={pending ? 'loading' : canSubmit ? 'enabled' : 'disabled'}
          learningHint={learning.locked ? learning.message : null}
          onPress={requestSubmit}
        />
      </OrderAsidePortal>
      <OrderConfirmSheet
        confirm={confirm}
        signature={signature}
        side="sell"
        title="조건주문 매도 확인"
        rows={[
          { label: '종목', value: confirmAssetLabel(asset), testID: 'order-confirm-asset' },
          { label: '구분', value: '매도' },
          { label: '주문 유형', value: `조건주문 · 발동 시 ${SELL_EXECUTION_TYPE_LABEL[leg.executionType]}`, testID: 'order-confirm-type' },
          { label: SELL_REFERENCE_LABEL, value: `${formatEnteredAmount(leg.triggerPrice, currency)}${condition ? ` ${SELL_TRIGGER_CONDITION_LABEL[condition] ?? ''}` : ''}`.trim(), testID: 'order-confirm-price' },
          leg.executionType === 'limit' && { label: '발동 시 지정가격', value: formatEnteredAmount(leg.limitPrice, currency) },
          { label: '매도 수량', value: `${formatEnteredAmount(leg.quantity, null)}${stock ? '주' : ` ${quantityUnit}`}`, testID: 'order-confirm-quantity' },
          { label: '등록 시 예약 수량', value: '없음', testID: 'order-confirm-reserved' },
          { label: '발동 시 예상 매도대금', value: expectedText, testID: 'order-confirm-total', strong: true },
        ]}
        notes={[SELL_EXPECTED_NOTICE[leg.executionType], '예상 금액은 수수료 차감 전 금액이에요.', SELL_WATCH_NOTICE, manual && OFF_SESSION_REGISTRATION_NOTICE]}
        confirmLabel="조건주문 등록 확인"
        blockedReason={canSubmit && learning.allowed ? null : blockedReason ?? createBlocked ?? draftError ?? '지금은 등록할 수 없어요.'}
        onConfirm={submit}
      />
    </View>
  );
}

// Plain objects: loaded by harnesses with minimal native mocks.
const styles = {
  form: { gap: 12, minWidth: 0 },
  group: { gap: 4, minWidth: 0 },
  legFields: { gap: 10, minWidth: 0 },
  label: { fontSize: 12, color: semantic.muted, flexShrink: 1 },
  helper: { fontSize: 12, lineHeight: 17, color: semantic.secondary },
  warning: { fontSize: 12, lineHeight: 17, color: semantic.warning },
  error: { fontSize: 12, lineHeight: 17, color: semantic.error },
  direction: { fontSize: 13, lineHeight: 19, fontWeight: '600', color: semantic.info },
  chip: {
    alignSelf: 'flex-start',
    minHeight: 32,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: semantic.border,
    backgroundColor: semantic.raised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipText: { fontSize: 12, lineHeight: 16, fontWeight: '600', color: semantic.text },
  resultTitle: { fontSize: 14, lineHeight: 20, fontWeight: '700' },
} as const;

const resultSurface = { gap: 4, padding: 10, borderRadius: 10 } as const;
const RESULT_SURFACE = {
  success: { ...resultSurface, backgroundColor: semantic.successSurface },
  progress: { ...resultSurface, backgroundColor: semantic.infoSurface },
  ended: { ...resultSurface, backgroundColor: semantic.raised },
  error: { ...resultSurface, backgroundColor: semantic.errorSurface },
} as const;
const RESULT_TITLE = {
  success: { color: semantic.success },
  progress: { color: semantic.info },
  ended: { color: semantic.text },
  error: { color: semantic.error },
} as const;
