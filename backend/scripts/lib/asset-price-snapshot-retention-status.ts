import { STALLED_AFTER_FAILURES } from '../../src/providers/asset-price-snapshot-retention.worker';

const HOUR_MS = 3_600_000;
/** Runs missing for this long: the job is off, or nobody runs it. */
const NOT_RUNNING_AFTER_MS = HOUR_MS;
const FAILING_AFTER_RUNS = 3;
const LISTED_ASSETS = 20;

export type RetentionRun = {
  status: string;
  startedAt: Date;
  durationMs: number | null;
  result: Record<string, unknown> | null;
};
export type RetentionAsset = {
  symbol: string;
  cursorEffectiveAt: Date | null;
  sweepCompleted: boolean;
  lastSweptAt: Date | null;
  consecutiveFailures: number;
  lastFailureKind: string | null;
  lastFailedAt: Date | null;
  cooldownUntil: Date | null;
  adaptiveBatchSize: number | null;
};

const number = (value: unknown) => (typeof value === 'number' ? value : null);
const round = (value: number) => +value.toFixed(1);

/** What the recorded runs and cursors say about the retention job. Pure: both
 * lists come from two small tables, never from the snapshots themselves. */
export function retentionStatus(
  runs: readonly RetentionRun[],
  assets: readonly RetentionAsset[],
  now: Date,
) {
  const newest = [...runs].sort((a, b) => +b.startedAt - +a.startedAt);
  const succeeded = newest.filter((run) => run.status === 'succeeded');
  const latest = succeeded[0];
  const setting = latest?.result ?? {};
  // Runs recorded before 2026-12-30 carry their cutoff only.
  const cutoffAt =
    typeof setting.cutoff === 'string' ? Date.parse(setting.cutoff) : null;
  const retentionHours =
    number(setting.retentionHours) ??
    (cutoffAt === null || !latest
      ? null
      : Math.round((+latest.startedAt - cutoffAt) / HOUR_MS));

  const within = (hours: number) =>
    newest.filter((run) => +now - +run.startedAt <= hours * HOUR_MS);
  const day = within(24);
  const sum = (list: readonly RetentionRun[], key: string) =>
    list.reduce((total, run) => total + (number(run.result?.[key]) ?? 0), 0);
  const seconds = day.flatMap((run) =>
    run.durationMs === null ? [] : [run.durationMs / 1000],
  );
  const lagOf = (run: RetentionRun | undefined) =>
    number(run?.result?.lagHours);
  /** The run closest to `hours` ago that knows its lag. */
  const lagAgo = (hours: number) =>
    lagOf(
      succeeded.find(
        (run) =>
          +now - +run.startedAt >= hours * HOUR_MS && lagOf(run) !== null,
      ),
    );
  const lagNow = lagOf(latest);
  const lagBefore = lagAgo(6) ?? lagAgo(1);
  const lagWindow = lagAgo(6) !== null ? 6 : 1;
  const perHour =
    lagNow === null || lagBefore === null
      ? null
      : (lagBefore - lagNow) / lagWindow;

  const stalled = assets.filter(
    (asset) => asset.consecutiveFailures >= STALLED_AFTER_FAILURES,
  );
  const failing = assets.filter((asset) => asset.consecutiveFailures > 0);
  // A run that is still going says nothing yet.
  const finished = newest.filter((run) =>
    ['succeeded', 'failed'].includes(run.status),
  );
  const firstSuccess = finished.findIndex((run) => run.status === 'succeeded');
  const failuresInARow = firstSuccess === -1 ? finished.length : firstSuccess;
  const state =
    newest.length === 0 || +now - +newest[0].startedAt > NOT_RUNNING_AFTER_MS
      ? 'not_running'
      : failuresInARow >= FAILING_AFTER_RUNS
        ? 'failing'
        : stalled.length > 0
          ? 'stalled_assets'
          : failuresInARow > 0
            ? 'unknown'
            : latest?.result?.batchLimitReached === false
              ? failing.length > 0
                ? 'waiting_for_retry'
                : 'caught_up'
              : perHour === null
                ? 'unknown'
                : perHour > 0
                  ? 'shrinking'
                  : 'not_shrinking';

  const cutoff =
    retentionHours === null ? null : +now - retentionHours * HOUR_MS;
  const describe = (asset: RetentionAsset) => ({
    symbol: asset.symbol,
    lagHours:
      cutoff === null || asset.cursorEffectiveAt === null
        ? null
        : round(Math.max(0, cutoff - +asset.cursorEffectiveAt) / HOUR_MS),
    lastSweptAt: asset.lastSweptAt?.toISOString() ?? null,
    batchSize: asset.adaptiveBatchSize,
    consecutiveFailures: asset.consecutiveFailures,
    lastFailureKind: asset.lastFailureKind,
    lastFailedAt: asset.lastFailedAt?.toISOString() ?? null,
    cooldownUntil: asset.cooldownUntil?.toISOString() ?? null,
  });
  const behind = assets.filter((asset) => !asset.sweepCompleted);

  return {
    state,
    settings: {
      retentionHours,
      intervalSeconds: number(setting.intervalSeconds),
      maxRowsPerRun: number(setting.maxRowsPerRun),
      boosted: setting.boosted ?? null,
    },
    last24Hours: {
      runs: day.length,
      failedRuns: day.filter((run) => run.status === 'failed').length,
      runsWithFailedAssets: day.filter(
        (run) => (number(run.result?.failedAssetCount) ?? 0) > 0,
      ).length,
      runsAtTheLimit: day.filter((run) => run.result?.batchLimitReached).length,
      deletedRows: sum(day, 'deletedCount'),
      scannedRows: sum(day, 'scannedCount'),
      readAheadRows: sum(day, 'lookaheadCount'),
      averageSeconds: seconds.length
        ? round(seconds.reduce((a, b) => a + b, 0) / seconds.length)
        : null,
      longestSeconds: seconds.length ? round(Math.max(...seconds)) : null,
    },
    backlog: {
      lagHoursNow: lagNow,
      lagHours1HourAgo: lagAgo(1),
      lagHours6HoursAgo: lagAgo(6),
      lagHours24HoursAgo: lagAgo(24),
      estimatedHoursToCatchUp:
        lagNow !== null && perHour !== null && perHour > 0
          ? round(lagNow / perHour)
          : null,
    },
    /** Oldest first; an hour without runs is missing. */
    hourly: Array.from({ length: 24 }, (_, index) => 23 - index).flatMap(
      (hoursAgo) => {
        const list = newest.filter(
          (run) => Math.floor((+now - +run.startedAt) / HOUR_MS) === hoursAgo,
        );
        return list.length === 0
          ? []
          : [
              {
                hoursAgo,
                runs: list.length,
                deletedRows: sum(list, 'deletedCount'),
                lagHours: lagOf(list[0]),
              },
            ];
      },
    ),
    assets: {
      total: assets.length,
      behind: behind.length,
      failing: failing.length,
      coolingDown: assets.filter(
        (asset) => asset.cooldownUntil !== null && asset.cooldownUntil > now,
      ).length,
      reducedBatch: assets.filter((asset) => asset.adaptiveBatchSize !== null)
        .length,
      stalled: stalled.length,
    },
    stalledAssets: [...stalled]
      .sort((a, b) => b.consecutiveFailures - a.consecutiveFailures)
      .slice(0, LISTED_ASSETS)
      .map(describe),
    furthestBehind: behind
      .filter((asset) => asset.cursorEffectiveAt !== null)
      .sort((a, b) => +a.cursorEffectiveAt! - +b.cursorEffectiveAt!)
      .slice(0, LISTED_ASSETS)
      .map(describe),
  };
}
