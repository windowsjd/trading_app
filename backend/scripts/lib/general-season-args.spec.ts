jest.mock('../../src/generated/prisma/client', () => ({
  ...jest.requireActual<object>('../../src/generated/prisma/enums'),
  PrismaClient: class PrismaClient {},
  Prisma: jest.requireActual<object>('@prisma/client/runtime/client'),
}));

import { parseGeneralSeasonArgs, parseInstant } from '../general-season';
import { assertDevelopmentTarget } from '../dev-general-season';

describe('general season CLI arguments', () => {
  it('reads values and never applies unless asked', () => {
    const plan = parseGeneralSeasonArgs(['--', 'approve', '--id', 's1']);
    expect([plan.action, plan.values.get('id'), plan.apply]).toEqual([
      'approve',
      's1',
      false,
    ]);
    expect(
      parseGeneralSeasonArgs(['approve', '--id', 's1', '--apply']).apply,
    ).toBe(true);
  });

  it.each([
    [['approve', '--season', 's1']],
    [['approve', '--id']],
    [['approve', '--id', '--apply']],
    [['approve', '--id', 's1', '--id', 's2']],
    [['approve', 's1']],
  ])('refuses %j', (argv) => {
    expect(() => parseGeneralSeasonArgs(argv)).toThrow();
  });

  it('takes only instants with a zone', () => {
    expect(
      parseInstant('2027-01-02T00:00:00+09:00', 'start-at').toISOString(),
    ).toBe('2027-01-01T15:00:00.000Z');
    for (const value of ['2027-01-02', '2027-01-02T00:00:00', 'tomorrow'])
      expect(() => parseInstant(value, 'start-at')).toThrow(/시간대/);
  });
});

describe('development season target', () => {
  const local = 'postgresql://u:p@127.0.0.1:5432/trading_app';
  it('is this machine only', () => {
    expect(() => assertDevelopmentTarget(local, {})).not.toThrow();
    for (const [url, env] of [
      ['postgresql://u:p@dpg-x.example.com/app', {}],
      [local, { NODE_ENV: 'production' }],
      [local, { RENDER: 'true' }],
      ['not a url', {}],
    ] as const)
      expect(() => assertDevelopmentTarget(url, env)).toThrow();
  });
});
