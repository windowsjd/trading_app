import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { orderStepAvailability, orderStepLabel, orderStepSize, stepOrderValue } from './orderStepper.ts';

describe('order size steps', () => {
  it('shares step by one share and keep a fractional market quantity', () => {
    assert.equal(stepOrderValue('', 'share', 1), '1');
    assert.equal(stepOrderValue('', 'share', -1), null);
    assert.equal(stepOrderValue('3', 'share', 1), '4');
    assert.equal(stepOrderValue('3', 'share', -1), '2');
    assert.equal(stepOrderValue('2.5', 'share', 1), '3.5');
    assert.equal(stepOrderValue('1', 'share', -1), null, 'never down to 0');
    assert.equal(stepOrderValue('0.4', 'share', -1), null);
  });

  it('USD amounts step by 10 and keep the typed cents', () => {
    assert.equal(stepOrderValue('', 'usd', 1), '10');
    assert.equal(stepOrderValue('12.34', 'usd', 1), '22.34');
    assert.equal(stepOrderValue('12.30', 'usd', -1), '2.30');
    assert.equal(stepOrderValue('10', 'usd', -1), null);
    assert.equal(stepOrderValue('100', 'usd', -1), '90');
  });

  it('a crypto quantity steps by its last typed decimal place', () => {
    assert.equal(orderStepSize('0.123', 'quantity'), '0.001');
    assert.equal(orderStepSize('2', 'quantity'), '1');
    assert.equal(orderStepSize('', 'quantity'), null);
    assert.equal(stepOrderValue('0.123', 'quantity', 1), '0.124');
    assert.equal(stepOrderValue('0.123', 'quantity', -1), '0.122');
    assert.equal(stepOrderValue('0.001', 'quantity', -1), null);
    assert.equal(stepOrderValue('', 'quantity', 1), null, 'nothing typed: no place to step');
    assert.deepEqual(orderStepAvailability('', 'quantity'), { decrease: false, increase: false });
  });

  it('an unreadable value is never stepped', () => {
    for (const value of ['abc', '1.2.3', '-1', '1e3']) {
      assert.equal(stepOrderValue(value, 'share', 1), null, value);
      assert.equal(stepOrderValue(value, 'usd', -1), null, value);
    }
  });

  it('labels the step in the field unit', () => {
    assert.equal(orderStepLabel('', 'share'), '1주');
    assert.equal(orderStepLabel('5', 'usd'), '10 USD');
    assert.equal(orderStepLabel('0.12', 'quantity', 'BTC'), '0.01 BTC');
    assert.equal(orderStepLabel('', 'quantity', 'BTC'), null);
  });
});
