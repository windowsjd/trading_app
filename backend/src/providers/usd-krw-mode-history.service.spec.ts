jest.mock('../generated/prisma/client', () => ({
  PrismaClient: class PrismaClient {},
}));

import {
  USD_KRW_MODE_PAIR,
  findUsdKrwTiingoModeAt,
  recordUsdKrwProviderMode,
} from './usd-krw-mode-history.service';

describe('UsdKrwModeHistoryService helpers', () => {
  type ModeRow = {
    id: string;
    pair: string;
    tiingoEnabled: boolean;
    effectiveAt: Date;
    recordedAt: Date;
    note: string | null;
  };

  function createFixture() {
    const rows: ModeRow[] = [];
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      fxProviderModeHistory: {
        findFirst: jest.fn(({ where }: { where: Record<string, unknown> }) => {
          const effLte = (where.effectiveAt as { lte?: Date } | undefined)?.lte;
          const recLte = (where.recordedAt as { lte?: Date } | undefined)?.lte;
          const match = rows
            .filter(
              (r) =>
                r.pair === where.pair &&
                (!effLte || r.effectiveAt.getTime() <= effLte.getTime()) &&
                (!recLte || r.recordedAt.getTime() <= recLte.getTime()),
            )
            .sort(
              (a, b) =>
                b.effectiveAt.getTime() - a.effectiveAt.getTime() ||
                b.recordedAt.getTime() - a.recordedAt.getTime(),
            )[0];
          return Promise.resolve(match ? { tiingoEnabled: match.tiingoEnabled } : null);
        }),
        create: jest.fn(({ data }: { data: Omit<ModeRow, 'id'> }) => {
          const created = { id: String(rows.length + 1), ...data };
          rows.push(created);
          return Promise.resolve({ id: created.id });
        }),
      },
    };
    const prisma = {
      $transaction: jest.fn((fn: (client: typeof tx) => Promise<unknown>) =>
        fn(tx),
      ),
      fxProviderModeHistory: tx.fxProviderModeHistory,
    };
    return { prisma, tx, rows };
  }

  it('returns null gracefully when client has no mode-history delegate', async () => {
    expect(await findUsdKrwTiingoModeAt({} as never, new Date())).toBeNull();
  });

  it('records only real mode transitions and ignores default false before first activation', async () => {
    const f = createFixture();
    const t0 = new Date('2026-12-20T00:00:00Z');
    const t1 = new Date('2026-12-22T00:00:00Z');
    const t2 = new Date('2026-12-22T01:00:00Z');
    const t3 = new Date('2026-12-23T00:00:00Z');
    const t4 = new Date('2026-12-24T00:00:00Z');

    expect(await recordUsdKrwProviderMode(f.prisma as never, false, t0)).toBe(false);
    expect(f.rows).toHaveLength(0);

    expect(await recordUsdKrwProviderMode(f.prisma as never, true, t1)).toBe(true);
    expect(await recordUsdKrwProviderMode(f.prisma as never, true, t2)).toBe(false);
    expect(await recordUsdKrwProviderMode(f.prisma as never, false, t3)).toBe(true);
    expect(await recordUsdKrwProviderMode(f.prisma as never, false, t3)).toBe(false);
    expect(await recordUsdKrwProviderMode(f.prisma as never, true, t4)).toBe(true);

    expect(f.rows.map((r) => [r.pair, r.tiingoEnabled, r.effectiveAt.toISOString()])).toEqual([
      [USD_KRW_MODE_PAIR, true, t1.toISOString()],
      [USD_KRW_MODE_PAIR, false, t3.toISOString()],
      [USD_KRW_MODE_PAIR, true, t4.toISOString()],
    ]);

    expect(await findUsdKrwTiingoModeAt(f.prisma as never, t0)).toBeNull();
    expect(await findUsdKrwTiingoModeAt(f.prisma as never, t2)).toBe(true);
    expect(await findUsdKrwTiingoModeAt(f.prisma as never, t3)).toBe(false);
    expect(await findUsdKrwTiingoModeAt(f.prisma as never, t4)).toBe(true);
  });

  it('excludes backdated mode rows recorded after the queried instant', async () => {
    const f = createFixture();
    f.rows.push({
      id: 'backdated',
      pair: USD_KRW_MODE_PAIR,
      tiingoEnabled: false,
      effectiveAt: new Date('2026-12-22T00:00:00Z'),
      recordedAt: new Date('2026-12-23T00:00:00Z'),
      note: 'late',
    });
    expect(
      await findUsdKrwTiingoModeAt(
        f.prisma as never,
        new Date('2026-12-22T12:00:00Z'),
      ),
    ).toBeNull();
  });
});
