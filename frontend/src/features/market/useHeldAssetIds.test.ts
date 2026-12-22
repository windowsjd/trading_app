import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import { QUERY_KEYS } from '../../constants/queryKeys.ts';

const require = createRequire(import.meta.url);
const { interactionHarness, React, act } = require('../../../test/interactionTestHarness.cjs');
const { QueryClient, QueryClientProvider, environmentManager, onlineManager } = require('@tanstack/react-query');
const guestState = require('../auth/guestBrowsing.ts');

const flush = async () => {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
};

describe('useHeldFuturesInstrumentIds freshness, error clearing, account isolation and guest safety', () => {
  it('polls without push while held, keeps the opposite side and stops when flat or hidden', async t => {
    const ui = interactionHarness();
    const { useHeldFuturesInstrumentIds } = ui.load('src/features/market/useHeldAssetIds.tsx', {
      '@tanstack/react-query': require('@tanstack/react-query'),
    });
    // QueryObserver only schedules intervals on a client.
    t.mock.timers.enable({ apis: ['setInterval'] });
    const wasServer = environmentManager.isServer();
    environmentManager.setIsServer(() => false);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    let sides = ['long', 'short'];
    let failed = false;
    let reads = 0;
    let ids: ReadonlySet<string> = new Set();
    const fetchPositions = async () => {
      reads++;
      if (failed) throw new Error('offline');
      return { tradingAccountId: 'A', positions: sides.map(direction => ({ direction, instrumentId: 'btc', quantity: '1' })) };
    };
    function Probe({ enabled }: { enabled: boolean }) {
      ids = useHeldFuturesInstrumentIds('A', enabled, fetchPositions).ids;
      return null;
    }
    const tree = (enabled: boolean) => React.createElement(QueryClientProvider, { client }, React.createElement(Probe, { enabled }));
    const renderer = ui.render(tree(true));
    t.after(() => {
      act(() => renderer.unmount());
      client.clear();
      onlineManager.setOnline(true);
      environmentManager.setIsServer(() => wasServer);
    });
    const tick = async (ms = 30_000) => {
      await act(async () => { t.mock.timers.tick(ms); });
      await flush();
    };
    await flush();
    assert.equal(reads, 1);
    sides = ['short'];
    await tick(29_999);
    assert.equal(reads, 1);
    await tick(1);
    assert.equal(reads, 2);
    assert.deepEqual([...ids], ['btc']);
    failed = true;
    await tick();
    assert.equal(ids.size, 0);
    failed = false;
    await tick();
    assert.equal(ids.has('btc'), true);
    sides = [];
    await tick();
    assert.equal(ids.size, 0);
    const flatReads = reads;
    await tick(60_000);
    assert.equal(reads, flatReads);
    sides = ['long'];
    await act(async () => { onlineManager.setOnline(false); onlineManager.setOnline(true); });
    await flush();
    assert.equal(ids.has('btc'), true);
    act(() => renderer.update(tree(false)));
    const hiddenReads = reads;
    await tick(60_000);
    assert.equal(reads, hiddenReads);
  });

  it('updates on open/close invalidation, screen re-entry, foreground resume, account switch, failure, and stays inert for guests', async (t) => {
    const ui = interactionHarness();
    let appStateHandler: ((state: string) => void) | null = null;
    ui.native.AppState = {
      currentState: 'active',
      addEventListener: (_event: string, listener: (state: string) => void) => {
        appStateHandler = listener;
        return { remove: () => { appStateHandler = null; } };
      },
    };
    const { useHeldFuturesInstrumentIds } = ui.load('src/features/market/useHeldAssetIds.tsx', {
      '@tanstack/react-query': require('@tanstack/react-query'),
    });

    const positionsByAccount: Record<string, Array<{ instrumentId: string; quantity: string }>> = {
      'acc-a': [{ instrumentId: 'btc', quantity: '0.5' }],
      'acc-b': [{ instrumentId: 'eth', quantity: '1.0' }],
    };
    const failAccounts = new Set<string>();
    const reads: string[] = [];
    const fetchPositions = async (accountId: string | null) => {
      reads.push(String(accountId));
      if (!accountId || failAccounts.has(accountId)) throw new Error('network error');
      return {
        tradingAccountId: accountId,
        positions: positionsByAccount[accountId] ?? [],
      };
    };

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let latest: { ids: ReadonlySet<string>; enabled: boolean; refetch: () => Promise<unknown> } | null = null;
    function Probe({ accountId, enabled }: { accountId: string | null; enabled: boolean }) {
      latest = useHeldFuturesInstrumentIds(accountId, enabled, fetchPositions);
      return null;
    }

    const renderer = ui.render(
      React.createElement(QueryClientProvider, { client }, React.createElement(Probe, { accountId: 'acc-a', enabled: true })),
    );
    t.after(() => {
      guestState.setGuestBrowsing(false);
      act(() => renderer.unmount());
      client.clear();
    });

    await flush();
    assert.deepEqual([...(latest?.ids ?? [])], ['btc']);
    assert.equal(reads.length, 1);

    // Full close + cache invalidation clears held badge.
    positionsByAccount['acc-a'] = [];
    await act(async () => {
      await client.invalidateQueries({ queryKey: QUERY_KEYS.tradingAccount.futures.all('acc-a') });
    });
    await flush();
    assert.deepEqual([...(latest?.ids ?? [])], []);

    // Screen re-entry (enabled false -> true) refetches immediately because staleTime is 0.
    positionsByAccount['acc-a'] = [{ instrumentId: 'sol', quantity: '2' }];
    act(() => renderer.update(
      React.createElement(QueryClientProvider, { client }, React.createElement(Probe, { accountId: 'acc-a', enabled: false })),
    ));
    act(() => renderer.update(
      React.createElement(QueryClientProvider, { client }, React.createElement(Probe, { accountId: 'acc-a', enabled: true })),
    ));
    await flush();
    assert.deepEqual([...(latest?.ids ?? [])], ['sol']);

    // Returning from background triggers a foreground refresh.
    positionsByAccount['acc-a'] = [{ instrumentId: 'btc', quantity: '1' }];
    await act(async () => {
      appStateHandler?.('background');
      appStateHandler?.('active');
    });
    await flush();
    assert.deepEqual([...(latest?.ids ?? [])], ['btc']);

    // Account switch immediately isolates acc-b without leaking acc-a's held IDs.
    act(() => renderer.update(
      React.createElement(QueryClientProvider, { client }, React.createElement(Probe, { accountId: 'acc-b', enabled: true })),
    ));
    assert.equal(latest?.ids.has('btc'), false, 'never leaks previous account during switch');
    await flush();
    assert.deepEqual([...(latest?.ids ?? [])], ['eth']);

    // Query failure clears stale held IDs instead of displaying stale badges as confirmed.
    failAccounts.add('acc-b');
    await act(async () => { await latest?.refetch(); });
    await flush();
    assert.deepEqual([...(latest?.ids ?? [])], []);

    // Guest mode disables reads completely and returns empty.
    failAccounts.delete('acc-b');
    const readsBeforeGuest = reads.length;
    guestState.setGuestBrowsing(true);
    act(() => renderer.update(
      React.createElement(QueryClientProvider, { client }, React.createElement(Probe, { accountId: 'acc-b', enabled: true })),
    ));
    await flush();
    assert.equal(latest?.enabled, false);
    assert.deepEqual([...(latest?.ids ?? [])], []);
    assert.equal(reads.length, readsBeforeGuest);
  });
});

describe('useHeldSpotAssetIds error clearing, account-switch isolation and guest safety', () => {
  it('hides stale spot badges on query error, during account transition, and for guests', async (t) => {
    const ui = interactionHarness();
    let accountCtx: { selectedAccountId: string | null; selectedAccount: { id: string } | null } | null = {
      selectedAccountId: 'acc-a',
      selectedAccount: { id: 'acc-a' },
    };
    const { useHeldSpotAssetIds } = ui.load('src/features/market/useHeldAssetIds.tsx', {
      '@tanstack/react-query': require('@tanstack/react-query'),
      '../tradingAccount/tradingAccountContextRef': {
        useOptionalTradingAccount: () => accountCtx,
      },
    });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    // Seed cached holdings for acc-a and acc-b directly (without running dynamic import).
    client.setQueryData(QUERY_KEYS.tradingAccount.holdings('acc-a'), {
      tradingAccountId: 'acc-a',
      positions: [{ assetId: 'samsung', quantity: '5' }],
      valuationErrors: [],
    });
    client.setQueryData(QUERY_KEYS.tradingAccount.holdings('acc-b'), {
      tradingAccountId: 'acc-b',
      positions: [{ assetId: 'aapl', quantity: '2' }],
      valuationErrors: [],
    });

    let latest: { ids: ReadonlySet<string>; enabled: boolean; refetch: () => Promise<unknown> } | null = null;
    function Probe({ enabled }: { enabled: boolean }) {
      latest = useHeldSpotAssetIds(enabled);
      return null;
    }

    // Start disabled so seeded cache is read without firing real HTTP in this unit test.
    const renderer = ui.render(
      React.createElement(QueryClientProvider, { client }, React.createElement(Probe, { enabled: false })),
    );
    t.after(() => {
      guestState.setGuestBrowsing(false);
      act(() => renderer.unmount());
      client.clear();
    });

    assert.deepEqual([...(latest?.ids ?? [])], ['samsung']);

    // Transitional state while selectedAccount has not yet caught up with selectedAccountId -> empty.
    accountCtx = { selectedAccountId: 'acc-b', selectedAccount: { id: 'acc-a' } };
    act(() => renderer.update(
      React.createElement(QueryClientProvider, { client }, React.createElement(Probe, { enabled: false })),
    ));
    assert.deepEqual([...(latest?.ids ?? [])], []);

    // Once switched to acc-b -> shows acc-b only.
    accountCtx = { selectedAccountId: 'acc-b', selectedAccount: { id: 'acc-b' } };
    act(() => renderer.update(
      React.createElement(QueryClientProvider, { client }, React.createElement(Probe, { enabled: false })),
    ));
    assert.deepEqual([...(latest?.ids ?? [])], ['aapl']);

    // If a refresh fails while previous cached data remains, isError clears stale held IDs.
    await act(async () => {
      await client.fetchQuery({
        queryKey: QUERY_KEYS.tradingAccount.holdings('acc-b'),
        queryFn: async () => { throw new Error('offline'); },
      }).catch(() => {});
    });
    await flush();
    assert.deepEqual([...(latest?.ids ?? [])], []);

    // Guest mode always returns empty and disables the query.
    guestState.setGuestBrowsing(true);
    accountCtx = { selectedAccountId: 'acc-a', selectedAccount: { id: 'acc-a' } };
    act(() => renderer.update(
      React.createElement(QueryClientProvider, { client }, React.createElement(Probe, { enabled: true })),
    ));
    assert.equal(latest?.enabled, false);
    assert.deepEqual([...(latest?.ids ?? [])], []);
  });
});
