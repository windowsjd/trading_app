import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { load } = require('../../../test/ledgerTestHarness.cjs');

/** Whether 새 시즌 참여 has anything to choose for this account: every condition of it, and every read behind it. */
const ID = 'general-account';
const TARGET = '10000000.00000000';
type Row = Record<string, unknown>;
const wallet = (walletScope: string, currencyCode: string, balanceAmount: string, reservedAmount: string | undefined = '0.00000000') =>
  ({ id: `${walletScope}-${currencyCode}`, walletScope, currencyCode, balanceAmount, reservedAmount });
const START = [wallet('securities', 'KRW', TARGET), wallet('securities', 'USD', '0.00000000'), wallet('crypto_spot', 'USD', '0.00000000'), wallet('crypto_futures', 'USD', '0.00000000')];

let wallets: Row[] | Error = START;
let sources: Record<string, Row[] | Error> = {};
let reads: string[] = [];
const rows = (name: string) => { reads.push(name); const found = sources[name] ?? []; if (found instanceof Error) throw found; return found; };
const list = (name: string, key: string) => async (id: string) => {
  const found = rows(name);
  return { tradingAccountId: id, capabilities: {}, [key]: found, pagination: { limit: 100, offset: 0, total: found.length, returned: found.length, nextOffset: null } };
};
const { isUntouchedAccount } = load(resolve('src/screens/season/untouchedAccount.ts'), {
  '@tanstack/react-query': { useQuery: () => ({}) },
  '../../constants/queryKeys': { QUERY_KEYS: {} },
  '../../features/tradingAccount/api': {
    getTradingAccountWallets: async () => { if (wallets instanceof Error) throw wallets; return { tradingAccountId: ID, wallets }; },
    getTradingAccountPositions: list('holdings', 'positions'),
    getTradingAccountOrders: list('orders', 'orders'),
  },
  '../../features/futures/api': { getFuturesPositions: list('futuresPositions', 'positions'), getFuturesLimitOrders: list('futuresLimits', 'orders'), getFuturesConditionalEntries: list('futuresConditionals', 'entries') },
  '../../features/futures/tpSlApi': { getFuturesTpSlSettings: list('futuresTpSl', 'settings') },
  '../../features/conditional/conditionalBuyApi': { getConditionalBuyOrders: list('conditionalBuys', 'conditionalOrders') },
  '../../features/conditional/conditionalSellApi': { getConditionalSellOrders: (id: string, { kind }: { kind: string }) => list(kind === 'condition' ? 'conditionalSells' : 'protections', 'conditionalOrders')(id) },
  '../../features/conditional/entryTpSlApi': { getAccountEntryTpSlPlans: list('entryPlans', 'plans') },
  '../../features/conditional/api': { getPendingProtections: list('oco', 'groups') },
}) as { isUntouchedAccount: (accountId: string, target: string) => Promise<boolean> };
const ask = (next: { wallets?: Row[] | Error; sources?: Record<string, Row[] | Error>; target?: string } = {}) => {
  wallets = next.wallets ?? START;
  sources = next.sources ?? {};
  reads = [];
  return isUntouchedAccount(ID, next.target ?? TARGET);
};

const HELD: Record<string, Row> = {
  holdings: { positionId: 'p1' }, futuresPositions: { id: 'f1' }, orders: { id: 'o1', status: 'submitted', orderType: 'limit' }, conditionalBuys: { id: 'b1', state: 'watching' },
  conditionalSells: { id: 's1', kind: 'condition', state: 'watching' }, protections: { id: 's2', kind: 'stop_loss', state: 'watching' }, futuresLimits: { id: 'l1' }, futuresConditionals: { id: 'c1' },
  futuresTpSl: { id: 't1' }, entryPlans: { id: 'e1' }, oco: { id: 'g1', status: 'active' },
};

test('an account as it was opened has nothing to choose, once every source has answered', async () => {
  assert.equal(await ask(), true);
  assert.deepEqual([...reads].sort(), Object.keys(HELD).sort());
  assert.equal(await ask({ wallets: [wallet('securities', 'KRW', '10000000', '0'), ...START.slice(1)] }), true, 'the same amount, written shorter');
  assert.equal(await ask({ target: '5000000.00000000' }), false, 'the server says what the start is');
});

test('any wallet that is not exactly the start leads to the choice, without reading the rest', async () => {
  const others: [string, Row[]][] = [
    ['another KRW balance', [wallet('securities', 'KRW', '10000000.00000001'), ...START.slice(1)]],
    ['reserved KRW', [wallet('securities', 'KRW', TARGET, '1'), ...START.slice(1)]],
    ['a balance in another wallet', [START[0], START[1], wallet('crypto_spot', 'USD', '0.00000001'), START[3]]],
    ['a reservation in another wallet', [...START.slice(0, 3), wallet('crypto_futures', 'USD', '0', '3')]],
    ['an unknown reservation', [{ ...START[0], reservedAmount: undefined }, ...START.slice(1)]],
    ['an unreadable balance', [{ ...START[0], balanceAmount: '' }, ...START.slice(1)]],
    ['no KRW securities wallet', START.slice(1)],
    ['no wallet', []],
  ];
  for (const [name, value] of others) {
    assert.equal(await ask({ wallets: value }), false, name);
    assert.equal(reads.length, 0, name);
  }
});

test('one holding, position, order, condition or plan of any kind leads to the choice', async () => {
  for (const [name, row] of Object.entries(HELD)) assert.equal(await ask({ sources: { [name]: [row] } }), false, name);
});

test('a source that cannot be read is never taken for an empty one', async () => {
  await assert.rejects(ask({ wallets: new Error('Network Error') }));
  for (const name of Object.keys(HELD)) await assert.rejects(ask({ sources: { [name]: new Error('Network Error') } }), undefined, name);
});
