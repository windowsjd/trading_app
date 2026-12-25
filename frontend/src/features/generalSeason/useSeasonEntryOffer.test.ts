import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { describe, it, type TestContext } from 'node:test';

const require = createRequire(import.meta.url);
const React = require('react');
const { create, act } = require('react-test-renderer');
const { load } = require('../../../test/ledgerTestHarness.cjs');
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

/** The real hook in the real one-at-a-time slot, beside another entry overlay (a notice). */
function harness(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const slot = load(resolve('src/features/entryOverlay/EntryOverlaySlot.tsx'), {});
  const { useSeasonEntryOffer } = load(resolve('src/features/generalSeason/useSeasonEntryOffer.ts'), { '../entryOverlay/EntryOverlaySlot': slot });
  const h: any = { opened: 0, notice: false, noticeShown: false, accountId: 'a', seasonId: 's1', focused: true, busy: false };
  const Offer = () => {
    useSeasonEntryOffer({ accountId: h.accountId, seasonId: h.seasonId, focused: h.focused, busy: h.busy, open: () => { h.opened += 1; } });
    return null;
  };
  const Notice = () => { h.noticeShown = slot.useEntryOverlaySlot('notice', h.notice); return null; };
  const tree = () => React.createElement(slot.EntryOverlayProvider, null, React.createElement(Offer), React.createElement(Notice));
  let renderer: any;
  h.set = (patch: Record<string, unknown> = {}) => act(() => { Object.assign(h, patch); if (renderer) renderer.update(tree()); else renderer = create(tree()); });
  h.wait = (ms: number) => act(() => { t.mock.timers.tick(ms); });
  t.after(() => act(() => renderer.unmount()));
  return h;
}

describe('새 시즌 참여 opened by Home', () => {
  it('opens once for a season and holds the slot until Home is back in front', (t) => {
    const h = harness(t);
    h.set(); h.wait(1_000);
    assert.equal(h.opened, 1);
    // Its screen covers Home; a notice that becomes ready waits behind it.
    h.set({ focused: false, notice: true }); h.wait(10_000);
    assert.deepEqual([h.opened, h.noticeShown], [1, false]);
    h.set({ focused: true }); h.wait(2_100);
    assert.deepEqual([h.opened, h.noticeShown], [1, true], 'not offered again on the way back; the notice has its turn');
  });

  it('waits for a notice that is already open, then opens', (t) => {
    const h = harness(t);
    h.set({ notice: true, focused: false });
    h.set({ focused: true }); h.wait(5_000);
    assert.deepEqual([h.opened, h.noticeShown], [0, true]);
    h.set({ notice: false }); h.wait(1_000);
    assert.equal(h.opened, 1);
  });

  it('a season already entered, another screen or an open sheet never opens it; the next season does', (t) => {
    const h = harness(t);
    h.set({ seasonId: null }); h.wait(1_000);
    h.set({ seasonId: 's1', busy: true }); h.wait(1_000);
    h.set({ busy: false, focused: false }); h.wait(1_000);
    assert.equal(h.opened, 0);
    h.set({ focused: true }); h.wait(1_000);
    assert.equal(h.opened, 1);
    h.set({ seasonId: 's2' }); h.wait(3_000);
    assert.equal(h.opened, 2);
  });

  it('leaving general mode and coming back offers it again', (t) => {
    const h = harness(t);
    h.set(); h.wait(3_000);
    h.set({ accountId: null }); h.wait(3_000);
    assert.equal(h.opened, 1);
    h.set({ accountId: 'a' }); h.wait(3_000);
    assert.equal(h.opened, 2);
  });
});
