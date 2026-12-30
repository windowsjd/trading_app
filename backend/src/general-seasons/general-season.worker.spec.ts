jest.mock('../generated/prisma/client', () => ({
  ...jest.requireActual<object>('../generated/prisma/enums'),
  PrismaClient: class PrismaClient {},
  Prisma: jest.requireActual<object>('@prisma/client/runtime/client'),
}));

import type { CycleResult } from './general-season-cycle.service';
import { GeneralSeasonWorker } from './general-season.worker';

const idle: CycleResult = {
  started: [],
  ended: [],
  settledSeasons: [],
  boundaryAccountsSettled: 0,
  boundaryAccountsWaiting: 0,
  missingPrices: [],
  failedAccounts: [],
  failedSeasons: [],
  ranking: null,
};

function harness(result: CycleResult | Error = idle, options = {}) {
  const { hasWork = true, acquired = true } = options as {
    hasWork?: boolean;
    acquired?: boolean;
  };
  const cycle = {
    hasWork: jest.fn().mockResolvedValue(hasWork),
    run: jest.fn(() =>
      result instanceof Error
        ? Promise.reject(result)
        : Promise.resolve(result),
    ),
  };
  const locks = {
    acquireLock: jest.fn().mockResolvedValue({ acquired, ownerId: 'owner' }),
    releaseLock: jest.fn().mockResolvedValue(true),
  };
  const runs = {
    createRunning: jest.fn().mockResolvedValue({ id: 'run' }),
    recordSucceeded: jest.fn().mockResolvedValue(undefined),
    recordFailed: jest.fn().mockResolvedValue(undefined),
  };
  return {
    cycle,
    locks,
    runs,
    worker: new GeneralSeasonWorker(
      cycle as never,
      locks as never,
      runs as never,
    ),
  };
}

describe('GeneralSeasonWorker', () => {
  it('only reads while no approved season has started', async () => {
    const h = harness(idle, { hasWork: false });
    expect(await h.worker.tick()).toBeNull();
    expect(h.locks.acquireLock).not.toHaveBeenCalled();
    expect(h.cycle.run).not.toHaveBeenCalled();
  });

  it('leaves the pass to the instance that holds the lease', async () => {
    const h = harness(idle, { acquired: false });
    expect(await h.worker.tick()).toBeNull();
    expect(h.cycle.run).not.toHaveBeenCalled();
    expect(h.locks.releaseLock).not.toHaveBeenCalled();
  });

  it('records a pass that changed something, not a quiet one', async () => {
    const quiet = harness();
    await quiet.worker.tick();
    expect(quiet.runs.createRunning).not.toHaveBeenCalled();
    expect(quiet.locks.releaseLock).toHaveBeenCalledTimes(1);
    const started = harness({ ...idle, started: ['s1'] });
    await started.worker.tick();
    expect(started.runs.recordSucceeded).toHaveBeenCalledTimes(1);
  });

  it('reports waiting accounts as a failure once, not on every tick', async () => {
    const h = harness({
      ...idle,
      boundaryAccountsWaiting: 1,
      missingPrices: [{ kind: 'asset', refId: 'a' }],
    });
    await h.worker.tick();
    await h.worker.tick();
    expect(h.cycle.run).toHaveBeenCalledTimes(2);
    expect(h.runs.recordFailed).toHaveBeenCalledTimes(1);
  });

  it('releases the lease and records the failure of a broken pass', async () => {
    const h = harness(new Error('down'));
    await expect(h.worker.tick()).rejects.toThrow('down');
    expect(h.runs.recordFailed).toHaveBeenCalledTimes(1);
    expect(h.locks.releaseLock).toHaveBeenCalledTimes(1);
  });
});
