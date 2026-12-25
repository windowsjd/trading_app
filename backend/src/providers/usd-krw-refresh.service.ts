import { Injectable, Optional } from '@nestjs/common';
import { CurrencyCode } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ExchangeRateIngestionService } from './exchange-rate/exchange-rate.ingestion.service';
import { findUsdKrwProviderSnapshotCandidates } from './fx-rate-snapshot-query';
import {
  KoreaEximExchangeIngestionService,
  recordKoreaEximFailure,
} from './korea-exim/korea-exim-exchange.ingestion.service';
import { TiingoFxService } from './tiingo/tiingo-fx.service';
import { ProviderConfigError, ProviderHttpError } from './provider.types';
import {
  PROVIDER_SOURCE_NAMES,
  isPositiveDecimal,
  resolveFxProviderEligibility,
} from './source-eligibility.policy';
import { tiingoFxEnabled } from './usd-krw-provider.config';
import {
  selectUsdKrwProviderSnapshot,
  tiingoFxInactiveReason,
} from './usd-krw-rate.policy';

/** Requests between two ExchangeRate-API reads during an outage. */
const EXCHANGE_RATE_API_MIN_GAP_MS = 60_000;

type RefreshWorkflow =
  | 'orders_quote'
  | 'orders_execute'
  | 'fx_execute'
  | 'fx_quote';
export type UsdKrwRefreshResult = {
  attempted: boolean;
  result: 'already_fresh' | 'refreshed' | 'unavailable';
  source: string | null;
};

/** Provider preparation only: never accepts a transaction or returns a rate.
 * Executions must independently select committed evidence at their DB clock.
 */
@Injectable()
export class UsdKrwRefreshService {
  private readonly inFlight = new Map<string, Promise<UsdKrwRefreshResult>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly koreaExim: KoreaEximExchangeIngestionService,
    private readonly exchangeRate: ExchangeRateIngestionService,
    @Optional() private readonly tiingo?: TiingoFxService,
  ) {}

  private exchangeRateNotBeforeMs = 0;

  async prepare(
    workflow: RefreshWorkflow,
    now = new Date(),
  ): Promise<UsdKrwRefreshResult> {
    const eligibility = resolveFxProviderEligibility({
      workflow,
      baseCurrency: CurrencyCode.USD,
      quoteCurrency: CurrencyCode.KRW,
    });
    if (!eligibility.eligible) {
      return { attempted: false, result: 'unavailable', source: null };
    }
    const { sourceNames, freshnessThresholdSeconds } = eligibility;
    // Include the initial DB check in the shared work so concurrent callers
    // cannot start a second refresh from a stale pre-refresh read.
    const tiingoFx = tiingoFxEnabled() ? this.tiingo : undefined;
    // With Tiingo the backup rules differ per workflow, not only by age.
    const key = tiingoFx ? workflow : String(freshnessThresholdSeconds);
    const pending = this.inFlight.get(key);
    if (pending) return pending;
    const preparation = tiingoFx
      ? this.runWithTiingo(
          tiingoFx,
          workflow,
          now,
          sourceNames,
          freshnessThresholdSeconds,
        )
      : this.run(workflow, now, sourceNames, freshnessThresholdSeconds);
    this.inFlight.set(key, preparation);
    try {
      return await preparation;
    } finally {
      if (this.inFlight.get(key) === preparation) this.inFlight.delete(key);
    }
  }

  /**
   * Limited recovery only: the collector normally keeps the rate usable. One
   * Tiingo read (single-flight, spaced, honoring its cooldown); the backups
   * are asked only while Tiingo is not the active source, and Korea EXIM only
   * for a notice that is not stored yet.
   */
  private async runWithTiingo(
    tiingo: TiingoFxService,
    workflow: RefreshWorkflow,
    now: Date,
    sourceNames: readonly string[],
    maxAgeSeconds: number,
  ): Promise<UsdKrwRefreshResult> {
    const select = async (at: Date) => {
      const candidates = await findUsdKrwProviderSnapshotCandidates(
        this.prisma,
        { sourceNames, at },
      );
      const newestTiingo = candidates.find(
        ({ sourceName }) => sourceName === PROVIDER_SOURCE_NAMES.fxUsdKrwTiingo,
      );
      return {
        selection: selectUsdKrwProviderSnapshot({
          workflow,
          candidates,
          expectedSourceNames: sourceNames,
          now: at,
          freshnessThresholdSeconds: maxAgeSeconds,
          isPositiveValue: (candidate) => isPositiveDecimal(candidate.rate),
        }),
        needsBackup:
          tiingoFxInactiveReason(newestTiingo?.effectiveAt ?? null, at) !==
          null,
      };
    };
    const existing = await select(now);
    if (existing.selection.state === 'selected')
      return {
        attempted: false,
        result: 'already_fresh',
        source: existing.selection.snapshot.sourceName,
      };

    await tiingo.refresh();
    let current = await select(new Date());
    if (current.selection.state !== 'selected' && current.needsBackup) {
      await this.koreaExim.ensureDailyNotice();
      current = await select(new Date());
      if (
        current.selection.state !== 'selected' &&
        Date.now() >= this.exchangeRateNotBeforeMs
      ) {
        this.exchangeRateNotBeforeMs =
          Date.now() + EXCHANGE_RATE_API_MIN_GAP_MS;
        // Makes no request while EXCHANGE_RATE_API_ENABLED is off.
        await this.exchangeRate.ingestUsdKrw({
          dryRun: false,
          requestedBy: 'fx_on_demand_refresh',
        });
        current = await select(new Date());
      }
    }
    return current.selection.state === 'selected'
      ? {
          attempted: true,
          result: 'refreshed',
          source: current.selection.snapshot.sourceName,
        }
      : { attempted: true, result: 'unavailable', source: null };
  }

  /** TIINGO_FX_ENABLED off: the previous Korea EXIM → ExchangeRate-API path. */
  private async run(
    workflow: RefreshWorkflow,
    now: Date,
    sourceNames: readonly string[],
    maxAgeSeconds: number,
  ): Promise<UsdKrwRefreshResult> {
    const select = async (at: Date) =>
      selectUsdKrwProviderSnapshot({
        workflow,
        candidates: await findUsdKrwProviderSnapshotCandidates(this.prisma, {
          sourceNames,
          take: 10,
        }),
        expectedSourceNames: sourceNames,
        now: at,
        freshnessThresholdSeconds: maxAgeSeconds,
        isPositiveValue: (candidate) => isPositiveDecimal(candidate.rate),
      });
    const existing = await select(now);
    if (existing.state === 'selected') {
      return {
        attempted: false,
        result: 'already_fresh',
        source: existing.snapshot.sourceName,
      };
    }

    try {
      await this.koreaExim.ensureFreshUsdKrwSnapshot({ now, maxAgeSeconds });
    } catch (error) {
      if (
        !(
          error instanceof ProviderConfigError ||
          error instanceof ProviderHttpError
        )
      ) {
        throw error;
      }
      recordKoreaEximFailure(error);
    }
    // Ingestion success alone is insufficient. Confirm eligible committed
    // evidence, including observations received after preparation started.
    let selected = await select(new Date());
    if (selected.state !== 'selected') {
      await this.exchangeRate.ingestUsdKrw({
        dryRun: false,
        requestedBy: 'fx_on_demand_refresh',
      });
      selected = await select(new Date());
    }
    return selected.state === 'selected'
      ? {
          attempted: true,
          result: 'refreshed',
          source: selected.snapshot.sourceName,
        }
      : { attempted: true, result: 'unavailable', source: null };
  }
}
