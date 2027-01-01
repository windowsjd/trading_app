jest.mock('../generated/prisma/client', () => ({
  ...jest.requireActual<object>('../generated/prisma/enums'),
  PrismaClient: class PrismaClient {},
  Prisma: jest.requireActual<object>('@prisma/client/runtime/client'),
}));

import { Logger } from '@nestjs/common';
import { safePublicErrorMessage } from '../common/public-error-message';
import { Prisma } from '../generated/prisma/client';
import { parseLeagueEvent } from './league-events.service';
import {
  carryLeagueReturnsOverReset,
  closingEpochIndex,
} from './league-reset-carry';
import { advanceEntry, findOvertakes } from './league-standings.service';
import { LEAGUE_ERROR_MESSAGES } from './league.errors';

const D = (value: string | number) => new Prisma.Decimal(value);

describe('league errors', () => {
  it('only uses reviewed public messages', () => {
    expect(
      LEAGUE_ERROR_MESSAGES.filter(
        (message) => safePublicErrorMessage(message) !== message,
      ),
    ).toEqual([]);
  });
});

describe('reset carry', () => {
  const ended = {
    state: { totalAssetKrw: D(10_000_000), timeWeightedReturnFactor: D(1.2) },
    closingTotalKrw: D(5_000_000),
  };

  it('closes the epoch with the account factor, or leaves it unknown', () => {
    expect(closingEpochIndex(ended)!.toString()).toBe('0.6');
    expect(closingEpochIndex({ ...ended, closingTotalKrw: null })).toBeNull();
  });

  it('never fails the reset', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const tx = {
      $transaction: jest.fn().mockRejectedValue(new Error('lock timeout')),
    } as unknown as Prisma.TransactionClient;
    await expect(
      carryLeagueReturnsOverReset(tx, {
        tradingAccountId: 'account',
        newEpochSequence: 1,
        ended,
      }),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe('advancing an entry', () => {
  const value = (index: string) => ({
    index: D(index),
    epochSequence: 2,
    valuedAt: new Date(5),
  });
  const entry = {
    baseIndex: D('0.8'),
    carryIndex: D('0.5'),
    returnRate: null,
    epochSequence: 2,
  };

  it('keeps its base and moves only the index', () => {
    const next = advanceEntry(entry, value('1.2'));
    expect(next.baseIndex!.toString()).toBe('0.8');
    expect(next.lastIndex.toString()).toBe('1.2');
    expect(next.returnRate!.toFixed(2)).toBe('-25.00');
  });

  it('starts at the first value, but never at an empty account', () => {
    const first = advanceEntry({ ...entry, baseIndex: null }, value('1.2'));
    expect(first.baseIndex!.toString()).toBe('1.2');
    expect(first.returnRate!.toFixed(2)).toBe('-50.00');
    const empty = advanceEntry({ ...entry, baseIndex: null }, value('0'));
    expect(empty.baseIndex).toBeNull();
    expect(empty.returnRate).toBeNull();
  });
});

describe('overtaking', () => {
  const row = (id: string, rank: number, rate: string, leftAt?: Date) => ({
    entry: {
      id,
      userId: `user-${id}`,
      leftAt: leftAt ?? null,
      returnRate: D(rate),
    },
    rank,
  });
  const before = (rows: Record<string, [number, string] | null>) =>
    new Map(
      Object.entries(rows).map(([id, value]) => [
        id,
        value
          ? { rank: value[0], returnRate: D(value[1]) }
          : { rank: null, returnRate: null },
      ]),
    );
  const league = { id: 'league', name: '리그' };

  it('names who went past, not who was already ahead', () => {
    expect(
      findOvertakes(
        league,
        [row('b', 1, '6'), row('a', 2, '5'), row('c', 3, '4')],
        before({ a: [1, '5'], b: [2, '4.5'], c: [3, '4'] }),
      ),
    ).toEqual([
      {
        leagueId: 'league',
        leagueName: '리그',
        userId: 'user-a',
        rank: 2,
        overtakenByUserIds: ['user-b'],
      },
    ]);
  });

  it('is silent for a newcomer, a tie and a member who left', () => {
    expect(
      findOvertakes(
        league,
        [row('new', 1, '9'), row('a', 2, '5')],
        before({ new: null, a: [1, '5'] }),
      ),
    ).toEqual([]);
    expect(
      findOvertakes(
        league,
        [row('a', 1, '5'), row('b', 1, '5')],
        before({ a: [1, '5'], b: [2, '4'] }),
      ),
    ).toEqual([]);
    expect(
      findOvertakes(
        league,
        [row('b', 1, '6'), row('a', 2, '5', new Date())],
        before({ a: [1, '5'], b: [2, '4'] }),
      ),
    ).toEqual([]);
  });
});

describe('league events', () => {
  it('reads only complete events', () => {
    expect(
      parseLeagueEvent('{"type":"message","leagueId":"a","seq":3,"x":1}'),
    ).toEqual({ type: 'message', leagueId: 'a', seq: 3 });
    expect(parseLeagueEvent('{"type":"resync","leagueId":"a"}')).toEqual({
      type: 'resync',
      leagueId: 'a',
    });
    for (const bad of [
      'no json',
      'null',
      '{"type":"message","leagueId":"a"}',
      '{"type":"message","seq":1}',
      '{"type":"other","leagueId":"a"}',
      '{"type":"member_removed","leagueId":"a"}',
    ])
      expect(parseLeagueEvent(bad)).toBeNull();
  });
});
