import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { FuturesConditionalEntry, FuturesLimitOrder } from '../futures/api';
import { buildPendingHistory } from './pendingHistory.ts';

// 종료 이력: a Futures limit entry that ended without a fill (2026-12-30), for a user whose push is off.
const instrument = { underlying: { symbol: 'BTCUSDT', name: '비트코인' } };
const limit = (id: string, terminalReason: string | null, patch: Record<string, unknown> = {}) => ({
  id, tradingAccountId: 'A', instrumentId: 'btc', direction: 'long', status: 'canceled', terminalReason, instrument,
  createdAt: '2026-12-30T00:00:00.000Z', endedAt: '2026-12-30T01:00:00.000Z', ...patch,
}) as unknown as FuturesLimitOrder;

describe('종료 이력 of Futures limit entries', () => {
  it('names the cap, and keeps the owner’s own cancel apart', () => {
    const items = buildPendingHistory({ canceledFuturesLimits: [limit('cap', 'effective_leverage_exceeded'), limit('mine', 'user_canceled', { direction: 'short' }), limit('other', 'something_new')] });
    const of = (id: string) => items.find((item) => item.key === `futures_limit:${id}`)!;
    assert.deepEqual([of('cap').typeLabel, of('cap').stateLabel, of('cap').reason], ['선물 지정가 · 롱', '주문 취소', '선물 포지션이 총자산의 5배를 넘게 되어 체결되지 않았어요.']);
    assert.deepEqual([of('mine').typeLabel, of('mine').stateLabel], ['선물 지정가 · 숏', '사용자 취소']);
    assert.doesNotMatch(`${of('other').stateLabel}${of('other').reason ?? ''}`, /something_new|5배/u, 'an unknown reason is never shown raw');
  });

  it('a live or filled entry is not here, and a condition’s entry ends on the condition’s own row', () => {
    const condition = { id: 'fc', direction: 'long', state: 'order_canceled', status: 'ordered', instrument, failureCode: null, execution: null,
      endedAt: '2026-12-30T01:00:00.000Z', updatedAt: '2026-12-30T01:00:00.000Z',
      limitOrder: { orderId: 'child', status: 'canceled', reservedAmount: '0', terminalReason: 'effective_leverage_exceeded' } } as unknown as FuturesConditionalEntry;
    const items = buildPendingHistory({ futuresConditionals: [condition], canceledFuturesLimits: [
      limit('child', 'effective_leverage_exceeded'), limit('live', null, { status: 'submitted' }), limit('filled', null, { status: 'filled' })] });
    assert.deepEqual(items.map((item) => item.key), ['futures_conditional:fc']);
    assert.equal(items[0].reason, '선물 포지션이 총자산의 5배를 넘게 되어 체결되지 않았어요.');
  });
});
