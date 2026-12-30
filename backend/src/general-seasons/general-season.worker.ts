import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { OpsJobLockService } from '../ops/ops-job-lock.service';
import { OpsJobRunService } from '../ops/ops-job-run.service';
import {
  GeneralSeasonCycleService,
  type CycleResult,
} from './general-season-cycle.service';
import { SEASON_TICK_MS } from './general-season.policy';

const LOCK_KEY = 'general_season_cycle:current';
const LOCK_TTL_SECONDS = 180;
/** An unresolved wait is reported again this often, not on every tick. */
const WAITING_REPORT_MS = 10 * 60_000;

/**
 * Runs the general-season cycle on one instance (Ops lease). While no
 * approved season has started — production until an operator approves one —
 * a tick is one indexed read. A run is recorded when it changed something,
 * and at most every 10 minutes while accounts wait for a price.
 */
@Injectable()
export class GeneralSeasonWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(GeneralSeasonWorker.name);
  private phase?: NodeJS.Timeout;
  private timer?: NodeJS.Timeout;
  private running = false;
  private waitingReportedAt = 0;

  constructor(
    private readonly cycle: GeneralSeasonCycleService,
    private readonly locks: OpsJobLockService,
    private readonly runs: OpsJobRunService,
  ) {}

  onModuleInit() {
    const tick = () =>
      void this.tick().catch(() =>
        this.logger.error('GENERAL_SEASON_TICK_FAILED'),
      );
    // Off the second of the other workers' starts.
    this.phase = setTimeout(() => {
      tick();
      this.timer = setInterval(tick, SEASON_TICK_MS);
      this.timer.unref?.();
    }, 13_000);
    this.phase.unref?.();
  }

  onModuleDestroy() {
    if (this.phase) clearTimeout(this.phase);
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<CycleResult | null> {
    if (this.running) return null;
    this.running = true;
    let ownerId: string | undefined;
    try {
      if (!(await this.cycle.hasWork())) return null;
      const lock = await this.locks.acquireLock({
        jobName: 'general_season_cycle',
        lockKey: LOCK_KEY,
        ttlSeconds: LOCK_TTL_SECONDS,
      });
      if (!lock.acquired) return null;
      ownerId = lock.ownerId;
      const startedAt = new Date();
      let result: CycleResult;
      try {
        result = await this.cycle.run();
      } catch (caught) {
        await this.runs.recordFailed(await this.createRun(startedAt), {
          errorCode: 'GENERAL_SEASON_CYCLE_FAILED',
          errorMessage:
            'The general season pass stopped on a server failure; the next tick continues.',
        });
        throw caught;
      }
      await this.record(startedAt, result);
      return result;
    } finally {
      try {
        if (ownerId)
          await this.locks.releaseLock({ lockKey: LOCK_KEY, ownerId });
      } finally {
        this.running = false;
      }
    }
  }

  private createRun(startedAt: Date) {
    return this.runs.createRunning({
      jobName: 'general_season_cycle',
      trigger: 'scheduler',
      lockKey: LOCK_KEY,
      startedAt,
    });
  }

  private async record(startedAt: Date, result: CycleResult) {
    const waiting =
      result.missingPrices.length > 0 ||
      result.failedAccounts.length > 0 ||
      result.failedSeasons.length > 0;
    const changed =
      result.started.length +
        result.ended.length +
        result.settledSeasons.length +
        result.boundaryAccountsSettled >
        0 || result.ranking !== null;
    if (
      !changed &&
      !(waiting && Date.now() - this.waitingReportedAt >= WAITING_REPORT_MS)
    )
      return;
    const run = await this.createRun(startedAt);
    const resultJson = {
      ...result,
      // Bounded: an operator reads the full list from the CLI status.
      missingPrices: result.missingPrices.slice(0, 20),
      failedAccounts: result.failedAccounts.slice(0, 20),
    };
    if (!waiting) {
      this.waitingReportedAt = 0;
      await this.runs.recordSucceeded(run, { resultJson });
      return;
    }
    this.waitingReportedAt = Date.now();
    await this.runs.recordFailed(run, {
      errorCode: result.failedSeasons.length
        ? 'GENERAL_SEASON_SETTLEMENT_FAILED'
        : 'GENERAL_SEASON_ACCOUNTS_WAITING',
      errorMessage: result.failedSeasons.length
        ? 'An ended season could not be settled; nothing of it was written and the next pass tries again.'
        : 'Some accounts wait at a season boundary: a price is missing or their settlement failed.',
      resultJson,
    });
  }
}
