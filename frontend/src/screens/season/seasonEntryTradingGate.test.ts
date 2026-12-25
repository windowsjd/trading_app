import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import { TEST_IDS } from '../../constants/testIds.ts';

const require = createRequire(import.meta.url);
const { inlineTradingHarness } = require('../../../test/inlineTradingHarness.cjs');
const { futuresHarness } = require('../../../test/futuresHarness.cjs');
const { createHomeHarness, elements } = require('../../../test/homeTestHarness.cjs');
const { futuresFixture } = require('../../../test/futuresFixtures.cjs');
const { entryRequired, active } = require('../../../test/generalSeasonHarness.cjs');

/**
 * Before a member confirms how to start the running general season, no new
 * trade or money move is offered, with the reason and the way to the choice.
 * Getting out (closing a position, canceling an order) stays. The server
 * refuses on its own; these are the screens in front of it.
 */
const REASON = '새 시즌 참여 방법을 선택하면 거래할 수 있어요.';
const NOTICE = 'season-entry-notice';
const words = (node: any): string => node === undefined || node === null ? ''
  : node.findAll((n: any) => n.type === 'Text').map((n: any) => [n.props.children].flat(Infinity).filter((part: unknown) => typeof part === 'string').join('')).join(' ');

describe('현물 주문 before the season entry', () => {
  const order = (accountId = 'general') => {
    const h = inlineTradingHarness();
    h.accountId = accountId;
    return h;
  };

  for (const method of ['market', 'limit']) {
    it(`${method}: the form is blocked with the reason and the way to the choice; nothing is sent`, async (t) => {
      const h = order();
      h.seasonEntryRequired = 'general';
      h.method = method;
      await h.mount(); t.after(h.close);
      assert.match(words(h.node(NOTICE)), new RegExp(REASON, 'u'));
      if (method === 'limit') await h.input(TEST_IDS.order.limitPriceInput, '700');
      await h.input(TEST_IDS.order.quantityInput, '0.01');
      assert.equal(h.node(TEST_IDS.order.executeSubmit).props.state, 'disabled');
      await h.submit(TEST_IDS.order.executeSubmit); await h.flush();
      assert.equal(h.requests.length, 0);
      await h.press(`${NOTICE}-open`);
      assert.deepEqual(h.navigation.at(-1), ['GeneralSeasonEntry']);
    });
  }

  it('조건주문 is blocked the same way', async (t) => {
    const states: string[] = [];
    for (const waiting of ['general', null]) {
      const h = order();
      h.seasonEntryRequired = waiting;
      h.assetId = 'samsung';
      h.assets.samsung.marketStatus = 'open';
      h.assets.samsung.tradable = true;
      h.conditionalList = { tradingAccountId: 'general', conditionalOrders: [], pagination: { limit: 100, offset: 0, total: 0, returned: 0, nextOffset: null },
        capabilities: { enabled: true, canCreate: true, canCancel: true, canUseLimit: true, markets: ['KRX'], maxLivePerAccount: 20 } };
      h.method = 'conditional';
      await h.mount(); t.after(h.close);
      await h.input('conditional-trigger-price', '69000');
      await h.input('conditional-size', '2');
      states.push(h.node('conditional-submit').props.state);
      if (!waiting) continue;
      await h.submit('conditional-submit'); await h.flush();
      assert.equal(h.requests.length, 0);
    }
    assert.deepEqual(states, ['disabled', 'enabled'], 'before and after the entry, with the same input');
  });

  it('the same form works once the entry is confirmed, and another account never waits', async (t) => {
    for (const accountId of ['general', 'season']) {
      const h = order(accountId);
      h.seasonEntryRequired = accountId === 'season' ? 'general' : null;
      h.method = 'market';
      await h.mount(); t.after(h.close);
      assert.equal(h.node(NOTICE) === undefined, true, accountId);
      await h.input(TEST_IDS.order.quantityInput, '0.01');
      assert.equal(h.node(TEST_IDS.order.executeSubmit).props.state, 'enabled', accountId);
    }
  });
});

describe('선물 before the season entry', () => {
  /** The 시장가, 지정가 and 조건주문 buttons with a complete input. */
  const entryButtons = async (h: any) => {
    const states = [];
    await h.amount('102');
    states.push(h.node('futures-submit').props.state);
    await h.selectMethod('limit');
    await h.change('futures-limit-price', '100');
    states.push(h.node('futures-limit-submit').props.state);
    await h.selectMethod('conditional');
    await h.change('futures-conditional-trigger-price', '110'); await h.flush();
    states.push(h.node('futures-conditional-submit').props.state);
    return states;
  };

  it('a new market, limit or conditional entry is blocked with the reason', async (t) => {
    const h = futuresHarness({ generalSeason: entryRequired() });
    await h.start(); t.after(h.close);
    assert.match(words(h.node(NOTICE)), new RegExp(REASON, 'u'));
    assert.deepEqual(await entryButtons(h), ['disabled', 'disabled', 'disabled']);
    assert.equal(h.requests.length, 0);
    await h.press(`${NOTICE}-open`);
    assert.deepEqual(h.navigation.at(-1), ['GeneralSeasonEntry']);
  });

  it('closing a held position stays possible', async (t) => {
    const h = futuresHarness({ generalSeason: entryRequired(), position: true });
    await h.start(); t.after(h.close);
    await h.view('positions');
    await h.press('futures-position-A:position-close');
    assert.equal(h.node('futures-close-submit').props.state, 'enabled');
    await h.press('futures-close-submit');
    assert.deepEqual([h.requests.length, h.requests[0].body.operation], [1, 'close']);
  });

  it('after the entry the form is as usual', async (t) => {
    const h = futuresHarness({ generalSeason: active() });
    await h.start(); t.after(h.close);
    assert.equal(h.node(NOTICE) === undefined, true);
    assert.deepEqual(await entryButtons(h), ['enabled', 'enabled', 'enabled']);
  });
});

describe('지갑 before the season entry', () => {
  const buttons = (current: unknown) => {
    const { generalSeasonModule } = require('../../../test/generalSeasonMock.cjs');
    const h = createHomeHarness('general', { '../../features/generalSeason/useGeneralSeason': generalSeasonModule(current) });
    h.seed(h.account, { points: [] });
    const { tree } = h.renderWallet();
    const find = (id: string) => elements(tree).find((node: any) => node.props.testID === id);
    return { h, disabled: ['wallet-transfer', 'wallet-exchange'].map((id) => !!find(id).props.disabled), noticed: elements(tree).some((node: any) => node.type?.name === 'SeasonEntryNotice') };
  };

  it('이체 and 환전 wait with the reason; both work after the entry', (t) => {
    const before = buttons(entryRequired()); t.after(before.h.close);
    assert.deepEqual([before.disabled, before.noticed], [[true, true], true]);
    const after = buttons(active()); t.after(after.h.close);
    assert.deepEqual([after.disabled, after.noticed], [[false, false], false]);
  });
});

describe('the pending orders a reset would cancel', () => {
  it('read only: the same cards without change, cancel, plans or history', async (t) => {
    const entries = { general: [{ id: 'entry', instrument: futuresFixture('general').catalog.instruments[0], direction: 'short', marginMode: 'cross',
      leverage: 37, limitPrice: '100', quantity: '1', reservedAmount: '3' }] };
    const read = async (props: Record<string, unknown>) => {
      const h = inlineTradingHarness();
      h.pendingEntries = entries;
      h.Screen = h.pendingList('all', props);
      await h.mount(); t.after(h.close); await h.flush();
      const inside = h.node('pending-list').findAll((n: any) => typeof n.type === 'string');
      return { cards: inside.filter((n: any) => /^pending-item-[^-]+-entry$/u.test(n.props.testID ?? '')).length,
        actions: inside.filter((n: any) => typeof n.props.onPress === 'function').length, history: h.node('pending-history-toggle') !== undefined,
        price: words(h.node('pending-list')).includes('100') };
    };
    const usual = await read({}), shown = await read({ readOnly: true });
    assert.equal(usual.actions > 0 && usual.history, true);
    assert.deepEqual(shown, { cards: usual.cards, actions: 0, history: false, price: true });
  });
});
