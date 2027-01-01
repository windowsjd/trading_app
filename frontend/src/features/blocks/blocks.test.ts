import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { it } from 'node:test';
import { QueryClient } from '@tanstack/react-query';
import * as readers from '../../services/api/responseReaders.ts';
import { refreshAfterBlock } from './refreshAfterBlock.ts';

const require = createRequire(import.meta.url);
const { load } = require('../../../test/ledgerTestHarness.cjs');
const { toBlockedUser } = load(resolve('src/features/blocks/api.ts'), { '../../services/api/client': { apiClient: {} }, '../../services/api/responseReaders': readers });

const row = { blockId: 'b1', kind: 'member', nickname: '도현', profileImageUrl: null, blockedOn: '2027-01-05' };

it('a block is read as the contract has it; anything else is refused, not guessed', () => {
  assert.deepEqual(toBlockedUser(row), row);
  assert.deepEqual(toBlockedUser({ ...row, kind: 'anonymous', nickname: null }), { ...row, kind: 'anonymous', nickname: null });
  // Only what the list shows is kept, whatever else a row carries.
  assert.deepEqual(Object.keys(toBlockedUser({ ...row, userId: 'u9' })), Object.keys(row));
  for (const wrong of [null, {}, { ...row, kind: 'other' }, { ...row, blockedOn: 'yesterday' }, { ...row, blockId: 7 }]) {
    assert.throws(() => toBlockedUser(wrong));
  }
});

it('a block makes everything that shows people read again, and leaves accounts and prices alone', () => {
  const client = new QueryClient();
  const shown = [['blocks', 'list', 'me'], ['community', 'feed', 'me', 'all'], ['friendLeague', 'me', 'chat', 'l1'], ['friends', 'list'], ['ranking', 'user-season-summary', 'u2']];
  const other = [['tradingAccounts', 'a1'], ['ranking', 'list', 's1', 'all'], ['market', 'tickers']];
  for (const key of [...shown, ...other]) client.setQueryData(key, 1);
  refreshAfterBlock(client);
  const stale = (key: string[]) => client.getQueryState(key)?.isInvalidated;
  assert.deepEqual([shown.map(stale), other.map(stale)], [shown.map(() => true), other.map(() => false)]);
});
