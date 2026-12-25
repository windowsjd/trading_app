import type { Prisma } from '../generated/prisma/client';
import { hasEffectiveMarketCalendarForDate } from '../orders/market-holidays.config';
import { resolveMarketSession } from '../orders/market-calendar.policy';
import {
  fxMarketOpenMsBetween,
  resolveFxMarketState,
} from './fx-market-calendar';
import {
  FX_USD_KRW_LEGACY_SOURCE_PRIORITY,
  PROVIDER_SOURCE_NAMES,
  selectFreshProviderSnapshotBySourcePriority,
  selectProviderSnapshotAtOrBeforeBySourcePriority,
  type ProviderSnapshotCandidate,
  type ProviderSnapshotSelection,
  type ProviderWorkflow,
  type SourceDecision,
} from './source-eligibility.policy';

/**
 * The one USD/KRW selection policy (2026-12-26, docs/usd-krw-rate-system.md).
 *
 * Which SOURCE applies depends only on the stored rows and the clock, never on
 * the user, request or workflow, so concurrent requests cannot alternate:
 *  1. Tiingo while it is active: quoting (market open), or its closing rate
 *     while the market is closed and for a short time after it reopens;
 *  2. otherwise the Korea EXIM notice of the current business day, then
 *     ExchangeRate-API, unless too far from the last Tiingo rate.
 * The workflow's freshness threshold then decides whether the active Tiingo
 * rate is recent enough. A quote that is too old for an execution but not yet
 * an outage refuses the execution; it never switches the source.
 */

const { fxUsdKrwTiingo, fxUsdKrwKoreaExim, fxUsdKrwExchangeRateApi } =
  PROVIDER_SOURCE_NAMES;

/**
 * Open-market time without a new Tiingo quote before the source counts as down
 * (30 polls), and equally: how old a quote may be at the close to be a closing
 * rate, and how long the closing rate still applies after the market reopens.
 */
export const TIINGO_FX_OUTAGE_MS = 15 * 60_000;

/** KST hour by which today's notice (published around 11:00) must be stored. */
const KOREA_EXIM_NOTICE_DEADLINE_HOUR = 13;
/** Covers the longest Korean holiday runs (Seollal/Chuseok + weekends). */
export const KOREA_EXIM_MAX_LOOKBACK_DAYS = 14;

/**
 * Largest distance of a backup rate from the last Tiingo rate.
 * - Currency exchange: 20 bps, the cost of a round trip at the lowest exchange
 *   fee (2 × 0.1%), so converting before the switch and back after it cannot
 *   earn the difference between the two sources.
 * - Everything else (order evidence, valuation; the money itself stays in its
 *   own currency): 200 bps, a sanity bound above ordinary daily moves.
 */
export const FX_BACKUP_EXCHANGE_MAX_DEVIATION_BPS = 20;
export const FX_BACKUP_MAX_DEVIATION_BPS = 200;
/** After this much open-market time the last Tiingo rate is no reference. */
const FX_BACKUP_REFERENCE_MAX_AGE_MS = 72 * 60 * 60_000;

type UsdKrwCandidate = ProviderSnapshotCandidate & { rate: Prisma.Decimal };

type Rejection = { reason: string; ageSeconds: number | null };

/** Null while Tiingo is the active source at `at`, else why it is not. */
export function tiingoFxInactiveReason(
  quoteAt: Date | null,
  at: Date,
): string | null {
  if (!quoteAt) return 'provider_missing';
  const market = resolveFxMarketState(at);
  if (market.state === 'closed')
    return isClosingRate(quoteAt, market.closedAt)
      ? null
      : 'fx_closing_rate_stale';
  if (isReopening(at, market.openedAt) && quoteAt < market.openedAt)
    return isClosingRate(quoteAt, market.previousCloseAt)
      ? null
      : 'fx_closing_rate_stale';
  return fxMarketOpenMsBetween(quoteAt, at) <= TIINGO_FX_OUTAGE_MS
    ? null
    : 'fx_source_outage';
}

/** True when the closing rate, not a live quote, applies at `at`. */
export function appliesFxClosingRate(quoteAt: Date, at: Date): boolean {
  const market = resolveFxMarketState(at);
  return market.state === 'closed'
    ? isClosingRate(quoteAt, market.closedAt)
    : isReopening(at, market.openedAt) &&
        quoteAt < market.openedAt &&
        isClosingRate(quoteAt, market.previousCloseAt);
}

/** When a closing rate selected at `at` stops being valid. */
export function fxClosingRateValidUntil(at: Date): Date {
  const market = resolveFxMarketState(at);
  const opensAt =
    market.state === 'closed' ? market.reopensAt : market.openedAt;
  return new Date(opensAt.getTime() + TIINGO_FX_OUTAGE_MS);
}

/**
 * The notice of the latest Korean business day whose publication deadline has
 * passed, or a newer one.
 */
export function isKoreaEximNoticeCurrent(noticeAt: Date, at: Date): boolean {
  const kstNow = at.getTime() + 9 * 3_600_000;
  for (let back = 0; back <= KOREA_EXIM_MAX_LOOKBACK_DAYS; back += 1) {
    const dashed = new Date(kstNow - back * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const midnight = Date.parse(`${dashed}T00:00:00+09:00`);
    if (at.getTime() < midnight + KOREA_EXIM_NOTICE_DEADLINE_HOUR * 3_600_000)
      continue;
    if (isKoreanBusinessDay(dashed)) return noticeAt.getTime() >= midnight;
  }
  return false;
}

/**
 * YYYY-MM-DD (KST) on which a notice is expected. The KRX calendar stands in
 * for Korean business days; it never decides when the FX market is open.
 */
export function isKoreanBusinessDay(date: string): boolean {
  return hasEffectiveMarketCalendarForDate('KRX', date)
    ? resolveMarketSession('KRX', date.replace(/-/gu, '')) !== null
    : ![0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay());
}

/**
 * Live USD/KRW selection. Without Tiingo in `expectedSourceNames` this is the
 * previous capturedAt policy, unchanged.
 */
export function selectUsdKrwProviderSnapshot<T extends UsdKrwCandidate>(input: {
  workflow: ProviderWorkflow | 'fx_current';
  candidates: readonly T[];
  expectedSourceNames: readonly string[];
  now: Date;
  freshnessThresholdSeconds: number;
  isPositiveValue: (candidate: T) => boolean;
}): ProviderSnapshotSelection<T> {
  if (!input.expectedSourceNames.includes(fxUsdKrwTiingo))
    return selectFreshProviderSnapshotBySourcePriority(input);
  return evaluateUsdKrw(input).selection;
}

/** The same evaluation with each source's rejection, for admin diagnostics. */
export function explainUsdKrwSelection<T extends UsdKrwCandidate>(
  input: Parameters<typeof selectUsdKrwProviderSnapshot<T>>[0],
): ReadonlyMap<string, string | null> {
  return new Map(
    [...evaluateUsdKrw(input).rejections].map(([source, rejection]) => [
      source,
      rejection?.reason ?? null,
    ]),
  );
}

/**
 * USD/KRW in effect at a past instant (Season settlement, pinned evidence,
 * history), from rows the server already held then. Data-driven: an instant
 * with no Tiingo row yet resolves exactly by the original source priority, so
 * the past before Tiingo FX — or after a rollback — is never re-priced.
 */
export function selectUsdKrwAtOrBefore<T extends UsdKrwCandidate>(input: {
  candidates: readonly T[];
  valuationAt: Date;
  isPositiveValue: (candidate: T) => boolean;
}): ProviderSnapshotSelection<T> {
  const at = input.valuationAt;
  const held = input.candidates.filter(({ capturedAt }) => capturedAt <= at);
  const pick = (sourceNames: readonly string[]) =>
    selectProviderSnapshotAtOrBeforeBySourcePriority({
      candidates: held,
      expectedSourceNames: sourceNames,
      valuationAt: at,
      isPositiveValue: input.isPositiveValue,
    });
  const tiingo = pick([fxUsdKrwTiingo]);
  const legacy = pick(FX_USD_KRW_LEGACY_SOURCE_PRIORITY);
  if (tiingo.state !== 'selected') return legacy;
  if (legacy.state !== 'selected') return tiingo;
  return prefersTiingoAtOrBefore(
    tiingo.snapshot.effectiveAt,
    legacy.snapshot,
    at,
  )
    ? tiingo
    : legacy;
}

/**
 * Between the newest Tiingo row and the original policy's choice: Tiingo while
 * it was active, else the current Korea EXIM notice, else the newer rate.
 */
export function prefersTiingoAtOrBefore(
  tiingoQuoteAt: Date,
  legacy: { sourceName: string | null; effectiveAt: Date },
  at: Date,
): boolean {
  if (tiingoFxInactiveReason(tiingoQuoteAt, at) === null) return true;
  if (
    legacy.sourceName === fxUsdKrwKoreaExim &&
    isKoreaEximNoticeCurrent(legacy.effectiveAt, at)
  )
    return false;
  return tiingoQuoteAt > legacy.effectiveAt;
}

function evaluateUsdKrw<T extends UsdKrwCandidate>(
  input: Parameters<typeof selectUsdKrwProviderSnapshot<T>>[0],
): {
  selection: ProviderSnapshotSelection<T>;
  rejections: Map<string, Rejection | null>;
} {
  const { now, freshnessThresholdSeconds } = input;
  const rejections = new Map<string, Rejection | null>();
  const newest = (sourceName: string) =>
    newestUsable(input.candidates, sourceName, now, input.isPositiveValue);
  const ageOf = (row: T, basis: 'effectiveAt' | 'capturedAt') =>
    Math.floor((now.getTime() - row[basis].getTime()) / 1000);

  const tiingo = newest(fxUsdKrwTiingo);
  const inactive = tiingoFxInactiveReason(tiingo?.effectiveAt ?? null, now);
  const tiingoFreshness = (row: T): Rejection | null =>
    ageOf(row, 'capturedAt') > freshnessThresholdSeconds
      ? { reason: 'captured_at_stale', ageSeconds: ageOf(row, 'effectiveAt') }
      : ageOf(row, 'effectiveAt') > freshnessThresholdSeconds
        ? {
            reason: 'effective_at_stale',
            ageSeconds: ageOf(row, 'effectiveAt'),
          }
        : null;

  if (tiingo && inactive === null) {
    const rejection = appliesFxClosingRate(tiingo.effectiveAt, now)
      ? null
      : tiingoFreshness(tiingo);
    rejections.set(fxUsdKrwTiingo, rejection);
    for (const name of FX_USD_KRW_LEGACY_SOURCE_PRIORITY)
      rejections.set(name, { reason: 'backup_not_needed', ageSeconds: null });
    return {
      selection: rejection
        ? notSelected(rejection)
        : selected(tiingo, ageOf(tiingo, 'effectiveAt'), null),
      rejections,
    };
  }

  const primary: Rejection = {
    reason: inactive ?? 'provider_missing',
    ageSeconds: tiingo ? ageOf(tiingo, 'effectiveAt') : null,
  };
  rejections.set(fxUsdKrwTiingo, primary);

  let backup: T | null = null;
  for (const name of FX_USD_KRW_LEGACY_SOURCE_PRIORITY) {
    const row = newest(name);
    const reason = !row
      ? 'provider_missing'
      : (backupStaleReason(row, now, freshnessThresholdSeconds) ??
        (exceedsDeviation(row, tiingo, input.workflow, now)
          ? 'backup_rate_deviation_exceeded'
          : null));
    rejections.set(
      name,
      reason
        ? { reason, ageSeconds: row ? ageOf(row, 'capturedAt') : null }
        : null,
    );
    if (!reason) backup ??= row;
  }
  if (backup)
    return {
      selection: selected(backup, ageOf(backup, 'capturedAt'), primary.reason),
      rejections,
    };

  // No safe backup: a display threshold longer than the outage window may
  // still show the last Tiingo rate (never an execution or a quote).
  if (tiingo && tiingoFreshness(tiingo) === null)
    return {
      selection: selected(tiingo, ageOf(tiingo, 'effectiveAt'), null),
      rejections,
    };
  return { selection: notSelected(primary), rejections };
}

function newestUsable<T extends UsdKrwCandidate>(
  candidates: readonly T[],
  sourceName: string,
  now: Date,
  isPositiveValue: (candidate: T) => boolean,
): T | null {
  return candidates
    .filter(
      (row) =>
        row.sourceName === sourceName &&
        row.sourceType === 'provider_api' &&
        row.effectiveAt <= now &&
        row.capturedAt <= now &&
        isPositiveValue(row),
    )
    .reduce<T | null>(
      (best, row) =>
        !best ||
        row.effectiveAt > best.effectiveAt ||
        (row.effectiveAt.getTime() === best.effectiveAt.getTime() &&
          row.capturedAt > best.capturedAt)
          ? row
          : best,
      null,
    );
}

function backupStaleReason(
  row: UsdKrwCandidate,
  now: Date,
  freshnessThresholdSeconds: number,
): string | null {
  if (row.sourceName === fxUsdKrwExchangeRateApi)
    return now.getTime() - row.capturedAt.getTime() >
      freshnessThresholdSeconds * 1000
      ? 'captured_at_stale'
      : null;
  return isKoreaEximNoticeCurrent(row.effectiveAt, now)
    ? null
    : 'notice_outdated';
}

function exceedsDeviation(
  backup: UsdKrwCandidate,
  reference: UsdKrwCandidate | null,
  workflow: ProviderWorkflow | 'fx_current',
  now: Date,
): boolean {
  if (
    !reference ||
    fxMarketOpenMsBetween(reference.effectiveAt, now) >
      FX_BACKUP_REFERENCE_MAX_AGE_MS
  )
    return false;
  const limit =
    workflow === 'fx_quote' || workflow === 'fx_execute'
      ? FX_BACKUP_EXCHANGE_MAX_DEVIATION_BPS
      : FX_BACKUP_MAX_DEVIATION_BPS;
  return backup.rate
    .sub(reference.rate)
    .abs()
    .div(reference.rate)
    .mul(10_000)
    .gt(limit);
}

function isClosingRate(quoteAt: Date, closedAt: Date): boolean {
  return quoteAt.getTime() >= closedAt.getTime() - TIINGO_FX_OUTAGE_MS;
}

function isReopening(at: Date, openedAt: Date): boolean {
  return at.getTime() <= openedAt.getTime() + TIINGO_FX_OUTAGE_MS;
}

function selected<T extends UsdKrwCandidate>(
  snapshot: T,
  ageSeconds: number,
  /** Why the primary source is not used; null when it is. */
  fallbackReason: string | null,
): ProviderSnapshotSelection<T> {
  return {
    state: 'selected',
    snapshot,
    decision: {
      selectedSourceType: 'provider_api',
      selectedSourceName: snapshot.sourceName,
      selectedSnapshotId: snapshot.id,
      selectedEffectiveAt: snapshot.effectiveAt,
      selectedCapturedAt: snapshot.capturedAt,
      fallbackUsed: fallbackReason !== null,
      fallbackReason,
      rejectedProviderReason: null,
      freshnessAgeSeconds: ageSeconds,
    } satisfies SourceDecision,
  };
}

function notSelected<T extends UsdKrwCandidate>(
  rejection: Rejection,
): ProviderSnapshotSelection<T> {
  return {
    state: 'not_selected',
    decision: {
      selectedSourceType: null,
      selectedSourceName: null,
      selectedSnapshotId: null,
      selectedEffectiveAt: null,
      selectedCapturedAt: null,
      fallbackUsed: true,
      fallbackReason:
        rejection.reason === 'provider_missing'
          ? 'provider_missing'
          : 'provider_rejected',
      rejectedProviderReason: rejection.reason,
      freshnessAgeSeconds: rejection.ageSeconds,
    },
  };
}

export function hasTiingoFxRow(
  candidates: readonly { sourceName: string | null }[],
): boolean {
  return candidates.some(({ sourceName }) => sourceName === fxUsdKrwTiingo);
}

/** Rejections that mean "too old", for the callers' *_STALE error codes. */
export function isStaleUsdKrwReason(reason: string | null): boolean {
  return reason === 'captured_at_stale' || reason === 'effective_at_stale';
}
