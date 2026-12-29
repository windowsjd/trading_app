jest.mock('../generated/prisma/client', () => ({
  ...jest.requireActual<object>('../generated/prisma/enums'),
  PrismaClient: class PrismaClient {},
  Prisma: jest.requireActual<object>('@prisma/client/runtime/client'),
}));

import type { HttpException } from '@nestjs/common';
import { assertGeneralSeasonEntered } from './season-entry-gate';

const client = (rows: Array<{ seasonId: string }>) => ({
  $queryRaw: jest.fn().mockResolvedValue(rows),
});

/** The query itself runs against PostgreSQL (scripts/general-season-integration). */
describe('assertGeneralSeasonEntered', () => {
  it('asks nothing for season-mode and beginner accounts', async () => {
    const db = client([{ seasonId: 's1' }]);
    for (const mode of ['season', 'beginner'])
      await assertGeneralSeasonEntered(db as never, { id: 'a', mode });
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  it('passes when no running season waits for the account', async () => {
    const db = client([]);
    await assertGeneralSeasonEntered(db as never, { id: 'a', mode: 'general' });
    expect(db.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('looks for the entry of a running season, not for the opening time', async () => {
    const db = client([]);
    await assertGeneralSeasonEntered(db as never, { id: 'a', mode: 'general' });
    const [strings] = db.$queryRaw.mock.calls[0] as [TemplateStringsArray];
    const sql = strings.join('?');
    expect(sql).toContain('general_season_entries');
    expect(sql).not.toContain('opened_at');
  });

  it('refuses with the season to enter, in reviewed words', async () => {
    const refusal = (await assertGeneralSeasonEntered(
      client([{ seasonId: 's1' }]) as never,
      { id: 'a', mode: 'general' },
    ).catch((caught: unknown) => caught)) as HttpException;
    expect([refusal.getStatus(), refusal.getResponse()]).toEqual([
      409,
      {
        success: false,
        error: {
          code: 'GENERAL_SEASON_ENTRY_REQUIRED',
          message: 'Choose how to start this season before trading.',
          details: { seasonId: 's1' },
        },
      },
    ]);
  });
});
