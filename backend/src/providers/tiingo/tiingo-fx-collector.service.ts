import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  RedisLockService,
  type RedisLock,
} from '../../redis/redis-lock.service';
import { resolveFxMarketState } from '../fx-market-calendar';
import { findUsdKrwProviderSnapshotCandidates } from '../fx-rate-snapshot-query';
import {
  FX_USD_KRW_TIINGO_SOURCE_PRIORITY,
  PROVIDER_SOURCE_NAMES,
  getProviderFreshnessThresholdsSeconds,
  isPositiveDecimal,
} from '../source-eligibility.policy';
import { usdKrwCollectionStatus } from '../usd-krw-collection-status';
import { tiingoFxEnabled } from '../usd-krw-provider.config';
import {
  selectUsdKrwProviderSnapshot,
  tiingoFxInactiveReason,
} from '../usd-krw-rate.policy';
import { TiingoFxService } from './tiingo-fx.service';

export const TIINGO_FX_LEASE_KEY = 'tiingo:fx:usdkrw:v1:owner';
const LEASE_TTL_MS = 45_000;

/** Half of the 60 s execution freshness. */
export const TIINGO_FX_POLL_MS = 30_000;
const CONFIRMING_POLL_MS = 10_000;
/** Closed market: pick up the last quotes, then stay quiet. */
const AFTER_CLOSE_WINDOW_MS = 90 * 60_000;
const AFTER_CLOSE_POLL_MS = 5 * 60_000;
/** Closed market with no usable closing rate stored (e.g. deployed late). */
const MISSING_CLOSE_POLL_MS = 30 * 60_000;

/**
 * The only regular reader of Tiingo USD/KRW. One server at a time collects
 * (Redis lease, as the equity collector): the request count does not depend on
 * users or instances. Without Redis each server collects for itself — a
 * duplicate read is harmless, while no rate at all would stop orders.
 *
 * Own timer instead of an Ops job: a 30 s job would need a faster shared tick
 * (changing every other job) and ~2,900 audit rows a day.
 */
@Injectable()
export class TiingoFxCollectorService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TiingoFxCollectorService.name);
  private lock: RedisLock | null = null;
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;
  private lastPollMs = 0;

  constructor(
    private readonly tiingo: TiingoFxService,
    private readonly locks: RedisLockService,
    private readonly prisma: PrismaService,
  ) {}

  onModuleInit(): void {
    if (!tiingoFxEnabled()) return;
    void this.loop();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const lock = this.lock;
    this.lock = null;
    if (!tiingoFxEnabled()) return;
    usdKrwCollectionStatus.update({ tiingo: { collector: 'stopped' } });
    if (lock) await this.locks.release(lock).catch(() => false);
  }

  private async loop(): Promise<void> {
    try {
      await this.cycle();
    } catch {
      // Database/Redis trouble: keep the timer; the next cycle tries again.
      this.logger.warn('Tiingo USD/KRW collection cycle failed.');
    }
    if (this.stopped) return;
    this.timer = setTimeout(
      () => void this.loop(),
      this.tiingo.isConfirming() ? CONFIRMING_POLL_MS : TIINGO_FX_POLL_MS,
    );
    this.timer.unref?.();
  }

  /** One lease step plus, for the owner, one read when it is due. */
  async cycle(): Promise<void> {
    if (!(await this.holdsLease()) || this.stopped) return;
    if (await this.isPollDue(new Date())) {
      this.lastPollMs = Date.now();
      await this.tiingo.poll();
    }
    await this.recordActiveSource(new Date());
  }

  private async holdsLease(): Promise<boolean> {
    if (this.lock && !(await this.locks.extend(this.lock, LEASE_TTL_MS)))
      this.lock = null;
    let owns = this.lock !== null;
    if (!this.lock) {
      const result = await this.locks.acquire(
        TIINGO_FX_LEASE_KEY,
        LEASE_TTL_MS,
      );
      if (result.status === 'acquired') this.lock = result.lock;
      owns = result.status !== 'busy';
    }
    usdKrwCollectionStatus.update({
      tiingo: { collector: owns ? 'owner' : 'standby' },
    });
    return owns;
  }

  private async isPollDue(now: Date): Promise<boolean> {
    const market = resolveFxMarketState(now);
    if (market.state === 'open') return true;
    const sincePoll = now.getTime() - this.lastPollMs;
    if (now.getTime() - market.closedAt.getTime() < AFTER_CLOSE_WINDOW_MS)
      return sincePoll >= AFTER_CLOSE_POLL_MS;
    if (sincePoll < MISSING_CLOSE_POLL_MS) return false;
    const [newest] = await findUsdKrwProviderSnapshotCandidates(this.prisma, {
      sourceNames: [PROVIDER_SOURCE_NAMES.fxUsdKrwTiingo],
      at: now,
    });
    return tiingoFxInactiveReason(newest?.effectiveAt ?? null, now) !== null;
  }

  /** Logs every change of the source the policy serves (outage and return). */
  private async recordActiveSource(now: Date): Promise<void> {
    const candidates = await findUsdKrwProviderSnapshotCandidates(this.prisma, {
      sourceNames: FX_USD_KRW_TIINGO_SOURCE_PRIORITY,
      at: now,
    });
    const newestTiingo = candidates.find(
      ({ sourceName }) => sourceName === PROVIDER_SOURCE_NAMES.fxUsdKrwTiingo,
    );
    const reason = tiingoFxInactiveReason(
      newestTiingo?.effectiveAt ?? null,
      now,
    );
    const selection = selectUsdKrwProviderSnapshot({
      workflow: 'live_portfolio_valuation',
      candidates,
      expectedSourceNames: FX_USD_KRW_TIINGO_SOURCE_PRIORITY,
      now,
      freshnessThresholdSeconds:
        getProviderFreshnessThresholdsSeconds().fxUsdKrwDisplay,
      isPositiveValue: ({ rate }) => isPositiveDecimal(rate),
    });
    const to =
      reason === null
        ? PROVIDER_SOURCE_NAMES.fxUsdKrwTiingo
        : selection.decision.selectedSourceName;
    const { activeSource: from, lastSwitch } = usdKrwCollectionStatus.read();
    if (from === to && (to !== null || lastSwitch !== null)) return;
    usdKrwCollectionStatus.update({
      activeSource: to,
      lastSwitch: { from, to, reason, at: now.toISOString() },
    });
    const line = `USD/KRW source: ${from ?? 'none'} -> ${to ?? 'none'}${reason ? ` (${reason})` : ''}.`;
    if (to === PROVIDER_SOURCE_NAMES.fxUsdKrwTiingo) this.logger.log(line);
    else this.logger.warn(line);
  }
}
