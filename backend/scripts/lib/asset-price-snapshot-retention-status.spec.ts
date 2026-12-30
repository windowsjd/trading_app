jest.mock('../../src/providers/asset-price-snapshot-retention.worker', () => ({
  STALLED_AFTER_FAILURES: 5,
}));
import {
  retentionStatus,
  type RetentionAsset,
  type RetentionRun,
} from './asset-price-snapshot-retention-status';

const NOW = new Date('2026-12-31T00:00:00.000Z');
const ago = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);
const run = (
  hours: number,
  result: Record<string, unknown> = {},
  status = 'succeeded',
): RetentionRun => ({
  status,
  startedAt: ago(hours),
  durationMs: 20_000,
  result: {
    cutoff: ago(hours + 48).toISOString(),
    retentionHours: 48,
    intervalSeconds: 300,
    maxRowsPerRun: 20_000,
    boosted: false,
    deletedCount: 100,
    scannedCount: 110,
    lookaheadCount: 5,
    failedAssetCount: 0,
    batchLimitReached: true,
    ...result,
  },
});
const asset = (over: Partial<RetentionAsset> = {}): RetentionAsset => ({
  symbol: 'AAA',
  cursorEffectiveAt: ago(58),
  sweepCompleted: false,
  lastSweptAt: null,
  consecutiveFailures: 0,
  lastFailureKind: null,
  lastFailedAt: null,
  cooldownUntil: null,
  adaptiveBatchSize: null,
  ...over,
});

describe('retentionStatus', () => {
  it('sums up the last 24 hours and estimates when a shrinking backlog is gone', () => {
    const status = retentionStatus(
      [
        run(0.1, { lagHours: 100 }),
        run(3, { lagHours: 130, failedAssetCount: 2 }),
        run(6.1, { lagHours: 160 }),
        run(24.5, { deletedCount: 9_999, lagHours: 288 }),
      ],
      [asset(), asset({ sweepCompleted: true })],
      NOW,
    );
    expect(status.state).toBe('shrinking');
    expect(status.settings).toEqual({
      retentionHours: 48,
      intervalSeconds: 300,
      maxRowsPerRun: 20_000,
      boosted: false,
    });
    expect(status.last24Hours).toEqual({
      runs: 3,
      failedRuns: 0,
      runsWithFailedAssets: 1,
      runsAtTheLimit: 3,
      deletedRows: 300,
      scannedRows: 330,
      readAheadRows: 15,
      averageSeconds: 20,
      longestSeconds: 20,
    });
    // 60 hours in 6 hours: 100 more take 10.
    expect(status.backlog).toEqual({
      lagHoursNow: 100,
      lagHours1HourAgo: 130,
      lagHours6HoursAgo: 160,
      lagHours24HoursAgo: 288,
      estimatedHoursToCatchUp: 10,
    });
    expect(status.hourly.map((hour) => hour.hoursAgo)).toEqual([6, 3, 0]);
    expect(status.assets).toMatchObject({ total: 2, behind: 1, stalled: 0 });
    expect(status.furthestBehind).toMatchObject([
      { symbol: 'AAA', lagHours: 10 },
    ]);
  });

  it('tells a job at its limit from one that stands still', () => {
    const at = (now: number, before: number) =>
      retentionStatus(
        [run(0.1, { lagHours: now }), run(6.1, { lagHours: before })],
        [asset()],
        NOW,
      ).state;
    expect(at(10, 11)).toBe('shrinking');
    expect(at(11, 11)).toBe('not_shrinking');
    expect(
      retentionStatus([run(0.1, { batchLimitReached: false })], [], NOW).state,
    ).toBe('caught_up');
    // Runs recorded before the lag was: no guess.
    const old = retentionStatus(
      [run(0.1, { retentionHours: undefined }), run(6.1)],
      [asset()],
      NOW,
    );
    expect(old.state).toBe('unknown');
    expect(old.settings.retentionHours).toBe(48);
  });

  it('is not caught up while an asset failed or the last run did', () => {
    const done = run(0.1, { batchLimitReached: false });
    const state = (runs: RetentionRun[], ...assets: RetentionAsset[]) =>
      retentionStatus(runs, assets, NOW).state;
    const swept = asset({ sweepCompleted: true });
    expect(state([done], swept)).toBe('caught_up');
    // Still so after its cooldown, until it succeeds.
    for (const cooldownUntil of [ago(-1), ago(0.01)])
      expect(
        state([done], swept, asset({ consecutiveFailures: 1, cooldownUntil })),
      ).toBe('waiting_for_retry');
    expect(state([run(0.05, {}, 'failed'), done], swept)).toBe('unknown');
    // A run that is still going does not change what the last one found.
    expect(state([run(0.01, {}, 'running'), done], swept)).toBe('caught_up');
  });

  it('lists stalled assets with their cause, the worst first', () => {
    const status = retentionStatus(
      [run(0.1, { lagHours: 0, batchLimitReached: false })],
      [
        asset({ symbol: 'OK' }),
        asset({ symbol: 'ONCE', consecutiveFailures: 1 }),
        asset({
          symbol: 'C',
          consecutiveFailures: 112,
          lastFailureKind: 'statement_timeout',
          cooldownUntil: ago(-1),
          adaptiveBatchSize: 50,
        }),
        asset({ symbol: 'APH', consecutiveFailures: 158 }),
      ],
      NOW,
    );
    expect(status.state).toBe('stalled_assets');
    expect(status.assets).toMatchObject({
      failing: 3,
      coolingDown: 1,
      reducedBatch: 1,
      stalled: 2,
    });
    expect(status.stalledAssets).toMatchObject([
      { symbol: 'APH' },
      { symbol: 'C', lastFailureKind: 'statement_timeout', batchSize: 50 },
    ]);
  });

  it('reports a job that fails or does not run', () => {
    expect(retentionStatus([], [], NOW).state).toBe('not_running');
    expect(retentionStatus([run(1.1)], [], NOW).state).toBe('not_running');
    const failed = [0.1, 0.2, 0.3].map((hours) => run(hours, {}, 'failed'));
    expect(retentionStatus([...failed, run(0.4)], [], NOW).state).toBe(
      'failing',
    );
    expect(
      retentionStatus([...failed.slice(1), run(0.4)], [], NOW).state,
    ).not.toBe('failing');
  });
});
