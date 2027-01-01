import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { announceLeagueOvertakes } from '../notifications/push-league-sources';
import { pushNotificationsConfig } from '../notifications/push-notifications.config';
import { OpsJobLockService } from '../ops/ops-job-lock.service';
import { OpsJobRunService } from '../ops/ops-job-run.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  type LeagueRetentionResult,
  LeagueRetentionService,
} from './league-retention.service';
import {
  LeagueRoundService,
  type RoundPassResult,
} from './league-round.service';
import {
  LeagueStandingsService,
  type RefreshResult,
} from './league-standings.service';

const LOCK_KEY = 'friend_league_cycle:current';
const LOCK_TTL_SECONDS = 180;
const TICK_MS = 30_000;
/** Off the second of the other workers' starts. */
const PHASE_MS = 21_000;
/** One pass works at most this long; the next tick continues where it ended.
 * Keeps the midnight, when every league ends, from being one long burst. */
const PASS_BUDGET_MS = 100_000;
/** Refreshes that only did their job are recorded this often. */
const QUIET_REPORT_MS = 60 * 60_000;
const FAILURE_REPORT_MS = 10 * 60_000;
/** Old messages are looked for once an hour. */
const RETENTION_MS = 60 * 60_000;

export type LeaguePass = {
  rounds: RoundPassResult | null;
  refresh: Omit<RefreshResult, 'overtakes'> | null;
  retention: LeagueRetentionResult | null;
};

/**
 * The automatic life of friend leagues on one instance (Ops lease): ends
 * rounds at midnight, then refreshes the standings every five minutes
 * (docs/friend-league-contract.md §5-§6) and once an hour deletes what is
 * past its retention. Without leagues a tick is two indexed reads. Nothing
 * else waits for it: it locks no account and gives way to whoever does
 * (`startNextRound`). A failure is recorded and tried again on the next tick.
 */
@Injectable()
export class LeagueWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LeagueWorker.name);
  private phase?: NodeJS.Timeout;
  private timer?: NodeJS.Timeout;
  private running = false;
  private stopped = false;
  private reportedAt = 0;
  private failureReportedAt = 0;
  private retainedAt = 0;

  constructor(
    private readonly rounds: LeagueRoundService,
    private readonly standings: LeagueStandingsService,
    private readonly retention: LeagueRetentionService,
    private readonly locks: OpsJobLockService,
    private readonly runs: OpsJobRunService,
    private readonly prisma: PrismaService,
  ) {}

  onModuleInit() {
    const tick = () =>
      void this.tick().catch(() =>
        this.logger.error('FRIEND_LEAGUE_TICK_FAILED'),
      );
    this.phase = setTimeout(() => {
      tick();
      this.timer = setInterval(tick, TICK_MS);
      this.timer.unref?.();
    }, PHASE_MS);
    this.phase.unref?.();
  }

  onModuleDestroy() {
    this.stopped = true;
    if (this.phase) clearTimeout(this.phase);
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<LeaguePass | null> {
    if (this.running || this.stopped) return null;
    this.running = true;
    let ownerId: string | undefined;
    try {
      const now = new Date();
      const ending = await this.rounds.hasWork(now);
      const retaining = now.getTime() - this.retainedAt >= RETENTION_MS;
      if (!ending && !retaining && !(await this.standings.isDue(now)))
        return null;
      const lock = await this.locks.acquireLock({
        jobName: 'friend_league_cycle',
        lockKey: LOCK_KEY,
        ttlSeconds: LOCK_TTL_SECONDS,
      });
      if (!lock.acquired) return null;
      ownerId = lock.ownerId;
      const startedAt = new Date();
      const deadline = performance.now() + PASS_BUDGET_MS;
      const shouldStop = () => this.stopped || performance.now() >= deadline;
      try {
        const pass: LeaguePass = {
          rounds: null,
          refresh: null,
          retention: null,
        };
        if (ending) pass.rounds = await this.rounds.run(shouldStop);
        if (!shouldStop() && (await this.standings.isDue(new Date()))) {
          const { overtakes, ...refresh } = await this.standings.refresh({
            shouldStop,
          });
          pass.refresh = refresh;
          await this.announce(overtakes);
        }
        if (retaining && !shouldStop()) {
          // Set before the work: a deletion that fails waits an hour, and the
          // next standings do not wait for it.
          this.retainedAt = now.getTime();
          pass.retention = await this.retention.run(shouldStop);
        }
        await this.record(startedAt, pass);
        return pass;
      } catch (caught) {
        await this.runs.recordFailed(await this.createRun(startedAt), {
          errorCode: 'FRIEND_LEAGUE_CYCLE_FAILED',
          errorMessage:
            'The friend league pass stopped on a server failure; the next tick continues.',
        });
        throw caught;
      }
    } finally {
      try {
        if (ownerId)
          await this.locks.releaseLock({ lockKey: LOCK_KEY, ownerId });
      } finally {
        this.running = false;
      }
    }
  }

  /** The standings are published: a push that fails is only a lost push. */
  private async announce(overtakes: RefreshResult['overtakes']) {
    if (!pushNotificationsConfig().enabled) return;
    try {
      await announceLeagueOvertakes(this.prisma, overtakes, new Date());
    } catch {
      this.logger.warn(
        JSON.stringify({ event: 'friend_league_rank_push_failed' }),
      );
    }
  }

  private createRun(startedAt: Date) {
    return this.runs.createRunning({
      jobName: 'friend_league_cycle',
      trigger: 'scheduler',
      lockKey: LOCK_KEY,
      startedAt,
    });
  }

  /** Every pass that ended a round or failed at something is recorded; a
   * plain refresh once an hour. */
  private async record(startedAt: Date, pass: LeaguePass) {
    const failed =
      (pass.rounds?.failed ?? 0) + (pass.refresh?.skipped ?? 0) > 0;
    const ended =
      (pass.rounds?.rolled ?? 0) + (pass.rounds?.finalized ?? 0) > 0;
    const now = Date.now();
    if (
      failed
        ? now - this.failureReportedAt < FAILURE_REPORT_MS
        : !ended && now - this.reportedAt < QUIET_REPORT_MS
    )
      return;
    const run = await this.createRun(startedAt);
    if (failed) {
      this.failureReportedAt = now;
      await this.runs.recordFailed(run, {
        errorCode: 'FRIEND_LEAGUE_ROUNDS_FAILED',
        errorMessage:
          'Some friend leagues could not be published or ended; the next pass tries them again.',
        resultJson: pass,
      });
      return;
    }
    this.reportedAt = now;
    await this.runs.recordSucceeded(run, { resultJson: pass });
  }
}
