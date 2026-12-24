import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
const { futuresHarness } = createRequire(import.meta.url)('../../../test/futuresHarness.cjs');

type Node = { children?: unknown[]; props: Record<string, any> };
const textOf = (node: Node | undefined): string =>
  !node ? '' : (node.children ?? []).map((child) => typeof child === 'string' ? child : textOf(child as Node)).join('');
const stats = (change: string, volume: string) => ({
  state: 'available', priceChangePercent: change, quoteVolume: volume,
  windowOpenTime: '2026-10-13T03:00:00.000Z', windowCloseTime: '2026-10-14T03:00:00.000Z', receivedAt: new Date().toISOString(),
});
const unavailable = { state: 'unavailable', priceChangePercent: null, quoteVolume: null, windowOpenTime: null, windowCloseTime: null, receivedAt: null };
function contracts(base: any, values: Record<string, { change: string; volume: string } | null>) {
  return Object.entries(values).map(([id, value]) => ({
    ...base, id,
    underlying: { ...base.underlying, assetId: `asset-${id}`, symbol: `${id.toUpperCase()}USDT`, name: id.toUpperCase() },
    marketStats: value ? stats(value.change, value.volume) : unavailable,
  }));
}
const flat = (style: any): Record<string, any> =>
  Array.isArray(style) ? Object.assign({}, ...style.map(flat)) : typeof style === 'function' ? flat(style({ pressed: false })) : style || {};
const rowIds = (h: any) => h.renderer.root
  .findAll((node: Node) => typeof (node as any).type === 'string' && /^futures-market-(?!list$)/.test(node.props.testID ?? ''))
  .map((node: Node) => node.props.testID.replace('futures-market-', ''));

test('the futures list uses the Spot sort control and ranks by 24h statistics', async t => {
  const h = futuresHarness({ screen: 'market' });
  let values: Record<string, { change: string; volume: string } | null> = {
    btc: { change: '1.25', volume: '12000000000' }, eth: { change: '-3.5', volume: '900000000' },
    sol: null, xrp: { change: '4.1', volume: '50000000' },
  };
  h.catalogInstruments = (base: any) => contracts(base, values);
  await h.start(); t.after(h.close);
  assert.equal(h.node('market-sort-control') !== undefined, true);
  assert.deepEqual(rowIds(h), ['btc', 'eth', 'xrp', 'sol']);
  // The same open MarketAssetRow as Spot: no card of its own, a hairline under
  // every row but the last.
  const rowStyle = (id: string) => flat(h.node(`futures-market-${id}`).props.style);
  assert.deepEqual(['btc', 'eth', 'xrp', 'sol'].map((id) => rowStyle(id).borderBottomWidth === 0), [false, false, false, true]);
  assert.deepEqual(['btc', 'eth', 'xrp', 'sol'].filter((id) => ['backgroundColor', 'borderWidth', 'borderRadius', 'marginBottom']
    .some((key) => rowStyle(id)[key] !== undefined)), []);
  // The list no longer repeats the price/statistics basis under the toolbar;
  // the summary line and the rows are unchanged.
  const listText = textOf(h.node('futures-list-controls')) + textOf(h.node('futures-market-list'));
  assert.equal(listText.includes('현재가는 선물 Last 거래 기준'), false);
  assert.equal(listText.includes('24시간 통계'), false);
  assert.equal(textOf(h.node('futures-list-summary')), 'USDⓈ-M 무기한 · 24시간 기준');
  // The contract's own 24h change, signed with fixed 2 decimals; unavailable shows '-'.
  assert.equal(textOf(h.node('futures-change-btc')), '+1.25%');
  assert.equal(textOf(h.node('futures-change-eth')), '-3.50%');
  assert.equal(textOf(h.node('futures-change-sol')), '-');

  await h.press('market-sort-dropdown');
  await h.press('market-sort-changeRate');
  assert.equal(h.sort, 'change_desc');
  await h.update();
  assert.deepEqual(rowIds(h), ['xrp', 'btc', 'eth', 'sol']);

  // A poll with new values keeps the ranking (values update in place)…
  values = { ...values, eth: { change: '9.9', volume: '1' } };
  await h.client.refetchQueries();
  await h.flush();
  assert.deepEqual(rowIds(h), ['xrp', 'btc', 'eth', 'sol']);
  assert.equal(textOf(h.node('futures-change-eth')), '+9.90%');
  // …and an explicit refresh re-ranks it.
  h.refreshVersion = 1;
  await h.update();
  await h.flush();
  assert.deepEqual(rowIds(h), ['eth', 'xrp', 'btc', 'sol']);

  const input = h.renderer.root.findAll((node: any) => node.type === 'TextInput' && node.props.accessibilityLabel === '선물 상품 검색')[0];
  const field = flat(input.props.style);
  assert.equal(field.borderRadius, 12);
  assert.equal(field.minHeight >= 44, true);
  await h.input('선물 상품 검색', 'b');
  assert.deepEqual(rowIds(h), ['btc']);
  assert.equal(rowStyle('btc').borderBottomWidth, 0, 'the one row left is the last');
});

test('the trading restriction notice stays while the removed price-basis line is gone', async t => {
  const h = futuresHarness({ screen: 'market', mode: 'REDUCE_ONLY' });
  await h.start(); t.after(h.close);
  // The notice sits with the controls in the header card, above the rows.
  assert.equal(textOf(h.node('futures-list-controls')).includes('현재 신규 선물 거래가 제한되어 있습니다.'), true);
  const listText = textOf(h.node('futures-market-list'));
  assert.equal(listText.includes('현재 신규 선물 거래가 제한되어 있습니다.'), false);
  assert.equal(listText.includes('현재가는 선물 Last 거래 기준'), false);
  assert.deepEqual(rowIds(h), ['btc']);
});

test('pull-to-refresh updates futures held badges and read failure clears stale held state', async t => {
  const h = futuresHarness({ screen: 'market', position: true });
  await h.start(); t.after(h.close);
  assert.equal(h.node('market-held-btc') !== undefined, true);

  // Pull-to-refresh refetches positions alongside instruments so a full close drops the badge.
  h.options.position = false;
  h.refreshVersion = 1;
  await h.update();
  await h.flush();
  assert.equal(h.node('market-held-btc') === undefined, true);

  // Opening a position and refreshing restores it; a subsequent read error clears stale state.
  h.options.position = true;
  h.refreshVersion = 2;
  await h.update();
  await h.flush();
  assert.equal(h.node('market-held-btc') !== undefined, true);

  h.readFailures = { '/trading-accounts/A/futures/positions': Object.assign(new Error('offline'), { response: { status: 503 } }) };
  h.refreshVersion = 3;
  await h.update();
  await h.flush();
  assert.equal(h.node('market-held-btc') === undefined, true);
});
