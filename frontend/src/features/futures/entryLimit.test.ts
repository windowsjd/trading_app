import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { FuturesEntryLimit } from './api';
import {
  draftCancelNotice,
  ENTRY_LIMIT_REACHED,
  ENTRY_LIMIT_UNKNOWN,
  entryCancelNotice,
  entryLimitRefusal,
  futuresCapAmount,
  futuresCapProblem,
  futuresEntryCap,
} from './entryLimit.ts';
import { futuresCapacityWithin } from './orderSizing.ts';
import { futuresErrorMessage } from './orderFeedback.ts';

const draft = { instrumentId: 'btc', direction: 'long' as const, quantity: '1.25', limitPrice: '100' };
const answer = (patch: Partial<FuturesEntryLimit> = {}): FuturesEntryLimit => ({
  tradingAccountId: 'A', state: 'available', maxEffectiveLeverage: 5, remainingNotionalUsd: '1234.56780000',
  order: { ...draft, quantity: '1.25000000', limitPrice: '100.00000000' }, cancelNotice: 'possible', evaluatedAt: '2026-12-30T00:00:00.000Z', ...patch,
});
const settled = { pending: false, failed: false };

describe('선물 실배율 상한: the server’s answer in words', () => {
  it('no cap, a failed read and an answer it cannot read all leave the decision to the server', () => {
    assert.deepEqual(futuresEntryCap(undefined, { pending: true, failed: false }), { state: 'checking' });
    assert.deepEqual(futuresEntryCap(undefined, settled), { state: 'none' });
    assert.deepEqual(futuresEntryCap(answer(), { pending: false, failed: true }), { state: 'none' }, 'never an old figure after a failed refresh');
    assert.deepEqual(futuresEntryCap(answer({ state: 'not_applicable', remainingNotionalUsd: null }), settled), { state: 'none' });
    assert.deepEqual(futuresEntryCap(answer({ remainingNotionalUsd: '-1' }), settled), { state: 'none' });
    assert.deepEqual(futuresEntryCap(answer({ state: 'unavailable', remainingNotionalUsd: null }), settled), { state: 'unknown' });
    assert.deepEqual(futuresEntryCap(answer(), settled), { state: 'known', remainingUsd: '1234.56780000' });
  });

  it('a market entry counts at Mark, a limit entry at its price', () => {
    const cap = futuresEntryCap(answer({ remainingNotionalUsd: '1010.00000000' }), settled);
    assert.equal(futuresCapAmount(cap, { price: '102', mark: '101' }), '1020');
    assert.equal(futuresCapAmount(cap, { price: '102', mark: null }), '1010');
    assert.equal(futuresCapAmount(cap, null), '1010');
    assert.equal(futuresCapAmount({ state: 'unknown' }, null), null);
  });

  it('says what still fits, that nothing does, or that total assets are unknown', () => {
    const cap = futuresEntryCap(answer(), settled);
    const room = futuresCapAmount(cap, null);
    assert.equal(futuresCapProblem(cap, room, '1234.56'), null);
    assert.equal(futuresCapProblem(cap, room, ''), null);
    assert.equal(futuresCapProblem(cap, room, '1234.57'),
      '선물 포지션은 총자산의 5배까지 잡을 수 있습니다. 지금은 1,234.56 USD까지 진입할 수 있습니다.');
    const full = futuresEntryCap(answer({ remainingNotionalUsd: '0.00000000' }), settled);
    assert.equal(futuresCapProblem(full, futuresCapAmount(full, null), ''), ENTRY_LIMIT_REACHED);
    assert.equal(futuresCapProblem({ state: 'unknown' }, null, ''), ENTRY_LIMIT_UNKNOWN);
    for (const state of ['none', 'checking'] as const) assert.equal(futuresCapProblem({ state }, null, '999999'), null);
  });

  it('100% is the smaller of the collateral and the cap, less the same headroom', () => {
    const collateral = { state: 'ready' as const, limit: '2000', max: '1990' };
    assert.deepEqual(futuresCapacityWithin(collateral, '1000'), { state: 'ready', limit: '1000', max: '995' });
    assert.deepEqual(futuresCapacityWithin(collateral, '0'), { state: 'ready', limit: '0', max: '0' });
    assert.deepEqual(futuresCapacityWithin(collateral, '3000'), collateral);
    assert.deepEqual(futuresCapacityWithin(collateral, null), collateral);
    const unknown = { state: 'unavailable' as const, reason: 'mark' as const };
    assert.deepEqual(futuresCapacityWithin(unknown, '1000'), unknown);
  });

  it('a notice is shown only for exactly the terms it was given for', () => {
    assert.equal(draftCancelNotice(answer(), draft), 'possible');
    assert.equal(draftCancelNotice(answer({ cancelNotice: 'immediate' }), draft), 'immediate');
    for (const other of [null, { ...draft, quantity: '1.26' }, { ...draft, limitPrice: '100.01' }, { ...draft, direction: 'short' as const }, { ...draft, instrumentId: 'eth' }])
      assert.equal(draftCancelNotice(answer(), other), null);
    for (const patch of [{ cancelNotice: null }, { order: null }, { state: 'unavailable' as const }, { state: 'not_applicable' as const }])
      assert.equal(draftCancelNotice(answer(patch), draft), null);
    for (const value of [undefined, null, 'soon', 1]) assert.equal(entryCancelNotice(value), null);
  });

  it('a server refusal names the room it reported; other codes keep their words', () => {
    const failure = (remainingNotionalUsd?: string) => ({ response: { status: 409, data: { error: { code: 'x', details: { remainingNotionalUsd } } } } });
    assert.match(futuresErrorMessage('FUTURES_EFFECTIVE_LEVERAGE_EXCEEDED', false, failure('50.00000000')), /지금은 50 USD까지 진입할 수 있습니다\.$/u);
    assert.equal(futuresErrorMessage('FUTURES_EFFECTIVE_LEVERAGE_EXCEEDED', false, failure('0.00000000')), ENTRY_LIMIT_REACHED);
    assert.equal(futuresErrorMessage('FUTURES_EFFECTIVE_LEVERAGE_EXCEEDED', false), '선물 포지션은 총자산의 5배까지 잡을 수 있습니다. 주문 금액을 줄여주세요.');
    assert.equal(futuresErrorMessage('FUTURES_EFFECTIVE_LEVERAGE_UNAVAILABLE', false), ENTRY_LIMIT_UNKNOWN);
    assert.equal(entryLimitRefusal('FUTURES_LEVERAGE_MISMATCH', failure('1')), null);
    assert.match(futuresErrorMessage('FUTURES_EFFECTIVE_LEVERAGE_EXCEEDED', true), /체결을 확인하지 못했습니다/u, 'a lost answer is still unknown');
  });
});
