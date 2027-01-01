import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  intentGuardName,
  parsePushData,
  PENDING_INTENT_TTL_MS,
  resolvePushIntent,
  type IntentContext,
  type PushIntent,
} from './pushIntent.ts';
import { refreshForPush } from './pushRefresh.ts';
import { QUERY_KEYS } from '../../constants/queryKeys.ts';

const fill = { v: 1, type: 'trade_fill', uid: 'user-a', accountId: 'acct-1', market: 'spot' };
const failure = {
  v: 1, type: 'order_failure', uid: 'user-a', accountId: 'acct-1', market: 'futures',
  failureKind: 'futures_tp_sl', failureId: 'tpsl-1',
};

function context(overrides: Partial<IntentContext> = {}): IntentContext {
  return {
    userId: 'user-a',
    mainReady: true,
    ownedAccountIds: ['acct-1', 'acct-2'],
    receivedAt: 1_000,
    now: 1_000,
    ...overrides,
  };
}

describe('push payloads', () => {
  it('maps each type to its destination', () => {
    assert.deepEqual(parsePushData(fill), {
      kind: 'trade_history',
      type: 'trade_fill',
      uid: 'user-a',
      accountId: 'acct-1',
      market: 'spot',
    });
    assert.deepEqual(
      parsePushData({ ...fill, type: 'futures_liquidation', market: 'futures' }),
      {
        kind: 'trade_history',
        type: 'futures_liquidation',
        uid: 'user-a',
        accountId: 'acct-1',
        market: 'futures',
        futuresView: 'liquidations',
      },
    );
    assert.equal(
      (parsePushData({ ...fill, market: 'futures' }) as { futuresView?: string }).futuresView,
      'executions',
    );
    // A reduce/close fill opens 포지션 종료 (2026-11-06); an unknown view stays the fill list.
    for (const [view, expected] of [['exits', 'exits'], ['executions', 'executions'], ['bogus', 'executions'], ['liquidations', 'liquidations']])
      assert.equal(
        (parsePushData({ ...fill, market: 'futures', futuresView: view }) as { futuresView?: string }).futuresView,
        expected,
        view,
      );
    assert.equal('futuresView' in (parsePushData({ ...fill, futuresView: 'exits' }) as object), false, 'a Spot fill has no futures view');
    // A failure opens its own row, never the fill history.
    assert.deepEqual(parsePushData(failure), {
      kind: 'order_failure',
      type: 'order_failure',
      uid: 'user-a',
      accountId: 'acct-1',
      market: 'futures',
      failureKind: 'futures_tp_sl',
      failureId: 'tpsl-1',
    });
    assert.equal((parsePushData({ ...failure, failureKind: 'futures_limit_entry' }) as { failureKind?: string }).failureKind, 'futures_limit_entry');
    assert.equal(
      (parsePushData({ ...fill, type: 'futures_liquidation', market: 'futures', liquidationId: 'liq-1' }) as { liquidationId?: string })
        .liquidationId,
      'liq-1',
    );
    assert.equal(
      'liquidationId' in (parsePushData({ ...fill, liquidationId: 'liq-1' }) as object),
      false,
      'only a liquidation carries its event id',
    );
    assert.equal(parsePushData({ v: 1, type: 'friend_request', uid: 'u' })?.kind, 'friend_requests');
    assert.equal(
      parsePushData({ v: 1, type: 'important_notice', uid: 'u', noticeId: 'n-1' })?.kind,
      'notice',
    );
    for (const type of ['season_final_result', 'season_ending_soon'])
      assert.equal(parsePushData({ v: 1, type, uid: 'u', seasonId: 's-1' })?.kind, 'season_record');
  });

  it('친구 리그: the league always, the round or the invitation when the push is about one', () => {
    const league = (type: string, ids: object) => parsePushData({ v: 1, type, uid: 'user-a', ...ids });
    for (const type of ['friend_league_message', 'friend_league_rank', 'friend_league_removed'])
      assert.deepEqual(league(type, { leagueId: 'league-1', roundId: 'ignored' }), { kind: 'friend_league', type, uid: 'user-a', leagueId: 'league-1' });
    assert.deepEqual(league('friend_league_result', { leagueId: 'league-1', roundId: 'round-1' }),
      { kind: 'friend_league', type: 'friend_league_result', uid: 'user-a', leagueId: 'league-1', roundId: 'round-1' });
    assert.deepEqual(league('friend_league_invite', { leagueId: 'league-1', inviteId: 'invite-1' }),
      { kind: 'friend_league', type: 'friend_league_invite', uid: 'user-a', leagueId: 'league-1', inviteId: 'invite-1' });
    assert.equal(league('friend_league_result', { leagueId: 'league-1' }), null);
    assert.equal(league('friend_league_invite', { leagueId: 'league-1' }), null);
    assert.equal(league('friend_league_message', { leagueId: 'a/b' }), null);
    assert.equal(league('friend_league_poke', { leagueId: 'league-1' }), null, 'a type this version does not know opens nothing');
  });

  it('rejects anything malformed or unknown', () => {
    for (const data of [
      null,
      'x',
      { ...fill, v: 2 },
      { ...fill, uid: undefined },
      { ...fill, accountId: '../../etc' },
      { ...fill, market: 'margin' },
      { v: 1, type: 'marketing', uid: 'u' },
      { v: 1, type: 'important_notice', uid: 'u' },
      { v: 1, type: 'season_final_result', uid: 'u', seasonId: 'a b' },
      // A failure without the row it names has nothing true to open.
      { ...fill, type: 'order_failure' },
      { ...failure, failureKind: 'refund' },
      { ...failure, failureId: '../x' },
      { ...failure, failureId: undefined },
      { ...failure, market: undefined },
    ])
      assert.equal(parsePushData(data), null);
  });
});

describe('applying a tapped push', () => {
  const intent = parsePushData(fill) as PushIntent;

  it('waits for sign-in and the main tabs (mode choice is never skipped)', () => {
    assert.deepEqual(resolvePushIntent(intent, context({ userId: null })), { action: 'wait' });
    assert.deepEqual(resolvePushIntent(intent, context({ mainReady: false })), { action: 'wait' });
    assert.deepEqual(resolvePushIntent(intent, context({ ownedAccountIds: null })), { action: 'wait' });
  });

  it('opens only for its own user and an owned account', () => {
    assert.deepEqual(resolvePushIntent(intent, context()), { action: 'navigate', intent });
    assert.deepEqual(resolvePushIntent(intent, context({ userId: 'user-b' })), {
      action: 'discard',
      reason: 'other_user',
    });
    assert.deepEqual(resolvePushIntent(intent, context({ ownedAccountIds: ['acct-9'] })), {
      action: 'discard',
      reason: 'account_not_owned',
    });
  });

  it('opens a failure only in an owned account, guarded as its own screen', () => {
    const tap = parsePushData(failure)!;
    assert.deepEqual(resolvePushIntent(tap, context()), { action: 'navigate', intent: tap });
    assert.deepEqual(resolvePushIntent(tap, context({ ownedAccountIds: null })), { action: 'wait' });
    assert.deepEqual(resolvePushIntent(tap, context({ ownedAccountIds: ['acct-2'] })), {
      action: 'discard',
      reason: 'account_not_owned',
    });
    assert.deepEqual(resolvePushIntent(tap, context({ userId: 'user-b' })), {
      action: 'discard',
      reason: 'other_user',
    });
    assert.equal(intentGuardName(tap), 'OrderFailure');
  });

  it('drops a tap that waited too long for a sign-in', () => {
    assert.deepEqual(
      resolvePushIntent(intent, context({ now: 1_000 + PENDING_INTENT_TTL_MS + 1 })),
      { action: 'discard', reason: 'expired' },
    );
  });

  it('needs no account list for user-scoped destinations', () => {
    const notice = parsePushData({ v: 1, type: 'important_notice', uid: 'user-a', noticeId: 'n1' })!;
    assert.equal(resolvePushIntent(notice, context({ ownedAccountIds: null })).action, 'navigate');
    assert.equal(intentGuardName(notice), 'MyTab');
    const message = parsePushData({ v: 1, type: 'friend_league_message', uid: 'user-a', leagueId: 'league-1' })!;
    assert.equal(resolvePushIntent(message, context({ ownedAccountIds: null })).action, 'navigate');
    assert.deepEqual(resolvePushIntent(message, context({ userId: 'user-b' })), { action: 'discard', reason: 'other_user' });
    assert.equal(intentGuardName(message), 'FriendLeague');
    assert.equal(intentGuardName(intent), 'TradeHistory');
  });
});

describe('foreground refresh', () => {
  function client() {
    const keys: string[] = [];
    return {
      keys,
      invalidateQueries: ({ queryKey }: { queryKey: readonly unknown[] }) => {
        keys.push(JSON.stringify(queryKey));
      },
    };
  }

  it('refreshes only the event account and never another account', () => {
    const c = client();
    refreshForPush(c, parsePushData(fill)!, { seasonUi: false });
    assert.equal(c.keys.length > 0, true);
    assert.equal(c.keys.some((key) => key.includes('acct-2')), false);
    assert.equal(c.keys.includes(JSON.stringify(QUERY_KEYS.tradingAccount.ordersAll('acct-1'))), true);
  });

  it('refreshes futures, friends, notices and season reads for their events', () => {
    const futures = client();
    refreshForPush(futures, parsePushData({ ...fill, market: 'futures' })!, { seasonUi: false });
    assert.equal(futures.keys.includes(JSON.stringify(QUERY_KEYS.tradingAccount.futures.all('acct-1'))), true);
    const friends = client();
    refreshForPush(friends, parsePushData({ v: 1, type: 'friend_request', uid: 'u' })!, { seasonUi: false });
    assert.deepEqual(friends.keys, [JSON.stringify(QUERY_KEYS.friends.all)]);
    const notice = client();
    refreshForPush(notice, parsePushData({ v: 1, type: 'important_notice', uid: 'u', noticeId: 'n' })!, { seasonUi: false });
    assert.deepEqual(notice.keys, [JSON.stringify(QUERY_KEYS.notices.important)]);
    const spotFailure = client();
    refreshForPush(spotFailure, parsePushData({ ...failure, market: 'spot', failureKind: 'conditional_buy' })!, { seasonUi: false });
    assert.equal(spotFailure.keys.includes(JSON.stringify(QUERY_KEYS.tradingAccount.conditionalBuy.all('acct-1'))), true);
    assert.equal(spotFailure.keys.includes(JSON.stringify(QUERY_KEYS.tradingAccount.entryTpSl.all('acct-1'))), true);
    const futuresFailure = client();
    refreshForPush(futuresFailure, parsePushData(failure)!, { seasonUi: false });
    assert.equal(futuresFailure.keys.includes(JSON.stringify(QUERY_KEYS.tradingAccount.futures.all('acct-1'))), true);
    assert.equal(futuresFailure.keys.some((key) => key.includes('acct-2')), false);
    const chat = client();
    refreshForPush(chat, parsePushData({ v: 1, type: 'friend_league_message', uid: 'u', leagueId: 'l' })!, { seasonUi: false });
    assert.deepEqual(chat.keys, [JSON.stringify(QUERY_KEYS.friendLeague.league('u', 'l'))], 'only that league');
    const rank = client();
    refreshForPush(rank, parsePushData({ v: 1, type: 'friend_league_rank', uid: 'u', leagueId: 'l' })!, { seasonUi: false });
    assert.equal(rank.keys.includes(JSON.stringify(QUERY_KEYS.friendLeague.list('u'))) && rank.keys.includes(JSON.stringify(QUERY_KEYS.friendLeague.home('u'))), true);
    const season = client();
    refreshForPush(season, parsePushData({ v: 1, type: 'season_ending_soon', uid: 'u', seasonId: 's' })!, { seasonUi: false });
    assert.equal(season.keys.includes(JSON.stringify(QUERY_KEYS.record.all)), true);
  });
});
