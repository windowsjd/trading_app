jest.mock('../generated/prisma/client', () => ({
  ...jest.requireActual<object>('../generated/prisma/enums'),
  PrismaClient: class PrismaClient {},
  Prisma: jest.requireActual<object>('@prisma/client/runtime/client'),
}));

import { BOUNDARY_GRACE_MS } from './general-season.policy';
import { findPendingBoundary } from './general-season-state';
import { SeasonBoundaryService } from './season-boundary.service';

const minutes = (value: number) => new Date(value * 60_000);
const season = (id: string, start: number, end: number) => ({
  id,
  status: 'active' as const,
  startAt: minutes(start),
  endAt: minutes(end),
});
const service = new SeasonBoundaryService(
  {} as never,
  {} as never,
  {} as never,
);

describe('due season boundaries', () => {
  const first = season('s1', 100, 200);
  const second = season('s2', 200, 300);

  it('waits for the grace, so nothing stamped before the boundary is missed', () => {
    const before = new Date(first.startAt.getTime() + BOUNDARY_GRACE_MS - 1);
    expect(service.dueBoundaries([first], before)).toEqual([]);
    expect(
      service.dueBoundaries(
        [first],
        new Date(first.startAt.getTime() + BOUNDARY_GRACE_MS),
      ),
    ).toEqual([{ at: first.startAt, ending: null, starting: first }]);
  });

  it('makes consecutive seasons share one boundary, oldest first', () => {
    expect(service.dueBoundaries([second, first], minutes(400))).toEqual([
      { at: minutes(100), ending: null, starting: first },
      { at: minutes(200), ending: first, starting: second },
      { at: minutes(300), ending: second, starting: null },
    ]);
  });
});

describe('findPendingBoundary', () => {
  type Entry = { closingTotalKrw: unknown; excludedAt: Date | null };
  const find = (
    seasons: Array<{ start: number; end: number; entry?: Entry }>,
    openedAt: number,
    now: number,
  ) =>
    findPendingBoundary(
      {
        generalSeason: {
          findMany: () =>
            Promise.resolve(
              seasons.map(({ start, end, entry }) => ({
                startAt: minutes(start),
                endAt: minutes(end),
                entries: entry ? [entry] : [],
              })),
            ),
        },
      } as never,
      { id: 'account', openedAt: minutes(openedAt) },
      minutes(now),
    );
  const open: Entry = { closingTotalKrw: null, excludedAt: null };

  it('is the start until the baseline exists', async () => {
    expect(await find([{ start: 100, end: 200 }], 50, 100)).toEqual(
      minutes(100),
    );
    expect(
      await find([{ start: 100, end: 200, entry: open }], 50, 199),
    ).toBeNull();
  });

  it('is the end until the closing total exists or the entry is excluded', async () => {
    expect(
      await find([{ start: 100, end: 200, entry: open }], 50, 200),
    ).toEqual(minutes(200));
    for (const entry of [
      { closingTotalKrw: 1, excludedAt: null },
      { closingTotalKrw: null, excludedAt: minutes(201) },
    ])
      expect(await find([{ start: 100, end: 200, entry }], 50, 201)).toBeNull();
  });

  it('does not hold back an account opened during the season', async () => {
    expect(await find([{ start: 100, end: 200 }], 150, 160)).toBeNull();
    expect(await find([{ start: 100, end: 200 }], 150, 200)).toEqual(
      minutes(200),
    );
  });
});
