jest.mock('../generated/prisma/client', () => ({
  ...jest.requireActual<object>('../generated/prisma/enums'),
  PrismaClient: class PrismaClient {},
  Prisma: jest.requireActual<object>('@prisma/client/runtime/client'),
}));

import { BOUNDARY_GRACE_MS } from './general-season.policy';
import { findPendingClosing } from './general-season-state';
import { SeasonBoundaryService } from './season-boundary.service';

const minutes = (value: number) => new Date(value * 60_000);
const season = (id: string, start: number, end: number) => ({
  id,
  status: 'active' as const,
  startAt: minutes(start),
  endAt: minutes(end),
});
const service = new SeasonBoundaryService({} as never, {} as never);

describe('due season closings', () => {
  const first = season('s1', 100, 200);
  const second = season('s2', 200, 300);
  const due = (seasons: Array<typeof first>, now: Date) =>
    service.dueClosings(seasons, now).map(({ id }) => id);

  it('waits for the grace, so nothing stamped before the end is missed', () => {
    const grace = first.endAt.getTime() + BOUNDARY_GRACE_MS;
    expect(due([first, second], new Date(grace - 1))).toEqual([]);
    expect(due([first, second], new Date(grace))).toEqual(['s1']);
  });

  it('closes consecutive seasons oldest first, and nothing at a start', () => {
    expect(due([second, first], minutes(400))).toEqual(['s1', 's2']);
    expect(due([first], minutes(199))).toEqual([]);
  });
});

describe('findPendingClosing', () => {
  type Entry = { closingTotalKrw: unknown; excludedAt: Date | null };
  const find = (
    seasons: Array<{ start: number; end: number; entry?: Entry }>,
    openedAt: number,
    now: number,
  ) =>
    findPendingClosing(
      {
        generalSeason: {
          // The query's own bound: only seasons that ended by now.
          findMany: ({ where }: { where: { endAt: { lte: Date } } }) =>
            Promise.resolve(
              seasons
                .filter(({ end }) => minutes(end) <= where.endAt.lte)
                .map(({ start, end, entry }) => ({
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

  it('is the end of a season taken part in, until its closing exists', async () => {
    const seasons = [{ start: 100, end: 200, entry: open }];
    expect(await find(seasons, 50, 199)).toBeNull();
    expect(await find(seasons, 50, 200)).toEqual(minutes(200));
    for (const entry of [
      { closingTotalKrw: 1, excludedAt: null },
      { closingTotalKrw: null, excludedAt: minutes(201) },
    ])
      expect(await find([{ start: 100, end: 200, entry }], 50, 201)).toBeNull();
  });

  it('never waits for a season the account did not enter', async () => {
    expect(await find([{ start: 100, end: 200 }], 50, 100)).toBeNull();
    expect(await find([{ start: 100, end: 200 }], 50, 400)).toBeNull();
    // An older closing still waits behind a skipped season.
    expect(
      await find(
        [
          { start: 100, end: 200, entry: open },
          { start: 200, end: 300 },
        ],
        50,
        400,
      ),
    ).toEqual(minutes(200));
  });

  it('waits for the automatic entry of an account opened during the season', async () => {
    expect(await find([{ start: 100, end: 200 }], 150, 160)).toBeNull();
    expect(await find([{ start: 100, end: 200 }], 150, 200)).toEqual(
      minutes(200),
    );
  });
});
