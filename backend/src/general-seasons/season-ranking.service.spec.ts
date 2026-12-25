jest.mock('../generated/prisma/client', () => ({
  ...jest.requireActual<object>('../generated/prisma/enums'),
  PrismaClient: class PrismaClient {},
  Prisma: jest.requireActual<object>('@prisma/client/runtime/client'),
}));

import { Prisma } from '../generated/prisma/client';
import { assignRankingTier } from '../ranking/ranking-tier.policy';
import { rankEntries } from './season-ranking.service';

const D = (value: string | number) => new Prisma.Decimal(value);
const entry = (id: string, change: Record<string, unknown> = {}) => ({
  id,
  userId: `user-${id}`,
  baselineKrw: D(10_000_000) as Prisma.Decimal | null,
  returnRate: D(0) as Prisma.Decimal | null,
  maxDrawdown: D(0),
  totalFillCount: 0,
  reachedReturnAt: new Date(0),
  excludedAt: null as Date | null,
  user: { status: 'active' },
  tradingAccount: { status: 'active', mode: 'general' },
  ...change,
});
const ids = (entries: ReturnType<typeof entry>[]) =>
  rankEntries(entries).map((row) => row.id);

describe('general season ranking', () => {
  it('orders by the season return only', () => {
    expect(
      ids([
        entry('small-account', { returnRate: D(30), baselineKrw: D(1_000) }),
        entry('loss', { returnRate: D(-5) }),
        entry('large-account', {
          returnRate: D(20),
          baselineKrw: D(90_000_000),
        }),
        entry('flat'),
      ]),
    ).toEqual(['small-account', 'large-account', 'flat', 'loss']);
  });

  it('breaks ties as season mode does, and always the same way', () => {
    const rows = [
      entry('d', { reachedReturnAt: new Date(2) }),
      entry('a', { maxDrawdown: D(5) }),
      entry('c', { reachedReturnAt: new Date(1) }),
    ];
    const first = ids(rows);
    expect(first.at(-1)).toBe('a');
    expect(ids([...rows].reverse())).toEqual(first);
  });

  it('needs no trade, but a positive baseline and an active account', () => {
    expect(
      ids([
        entry('never-traded'),
        entry('no-baseline', { baselineKrw: null }),
        entry('zero-baseline', { baselineKrw: D(0), returnRate: null }),
        entry('excluded', { excludedAt: new Date(0) }),
        entry('suspended', {
          tradingAccount: { status: 'suspended', mode: 'general' },
        }),
        entry('left', { user: { status: 'suspended' } }),
        entry('season-mode', {
          tradingAccount: { status: 'active', mode: 'season' },
        }),
      ]),
    ).toEqual(['never-traded']);
  });

  it('gives a lone participant a valid tier', () => {
    expect(assignRankingTier(1, 1)).toBe('master');
  });
});
