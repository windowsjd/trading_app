import type { Prisma } from '../generated/prisma/client';
import { hasEffectiveMarketCalendarForDate } from '../orders/market-holidays.config';
import { resolveMarketSession } from '../orders/market-calendar.policy';
import {
  CONFIRMED_TIINGO_FX_SPECIAL_CLOSURES,
  fxMarketOpenMsBetween,
  resolveFxMarketState,
  type FxSpecialClosure,
} from './fx-market-calendar';
import {
  FX_USD_KRW_LEGACY_SOURCE_PRIORITY,
  FX_USD_KRW_TIINGO_SOURCE_PRIORITY,
  PROVIDER_SOURCE_NAMES,
  getProviderFreshnessThresholdsSeconds,
  selectFreshProviderSnapshotBySourcePriority,
  selectProviderSnapshotAtOrBeforeBySourcePriority,
  type ProviderSnapshotCandidate,
  type ProviderSnapshotSelection,
  type ProviderWorkflow,
  type SourceDecision,
} from './source-eligibility.policy';
import type { UsdKrwTiingoModeLookup } from './usd-krw-mode-history.service';

/**
 * The one USD/KRW selection policy (docs/usd-krw-rate-system.md).
 *
 * Two-stage separation of source selection and workflow gating:
 *  Stage 1 (canonical source selection — workflow-independent):
 *   1. Tiingo while it is active: quoting within `TIINGO_FX_OUTAGE_MS` (3 min)
 *      during scheduled open hours, or holding a valid pre-close closing rate
 *      (within `TIINGO_FX_CLOSING_RATE_WINDOW_MS` = 15 min before `closedAt`,
 *      never after `closedAt`) while the market is closed and for
 *      `TIINGO_FX_REOPEN_GRACE_MS` (15 min) after it reopens;
 *   2. otherwise the first valid backup in fixed priority order
 *      (`korea_exim_exchange_rate`, then `exchange_rate_api`) that passes its
 *      validity check and the canonical 200 bps deviation guard against the
 *      last valid Tiingo quote (while within 72 open-market hours).
 *
 *  Stage 2 (workflow gate):
 *   Applies the workflow's stricter freshness (`fxUsdKrwExecute` 60 s,
 *   `fxUsdKrwQuote` 300 s, `fxUsdKrwDisplay` 7200 s) and stricter exchange
 *   deviation (`FX_BACKUP_EXCHANGE_MAX_DEVIATION_BPS` = 20 bps for `fx_quote`
 *   and `fx_execute`) to the ONE canonical source chosen in Stage 1. A stricter
 *   workflow failure blocks that workflow safely — it NEVER switches to a
 *   different provider so valuation, orders, exchanges and settlement cannot
 *   diverge at the same instant.
 */

const { fxUsdKrwTiingo, fxUsdKrwExchangeRateApi } = PROVIDER_SOURCE_NAMES;

/**
 * Open-market time without a new Tiingo quote before the primary source counts
 * as down and backup failover activates (3 min = 6 polls at 30 s). Managed
 * independently from closing-rate, reopen-grace and workflow freshness windows.
 */
export const TIINGO_FX_OUTAGE_MS = 3 * 60_000;

/**
 * Maximum age of the final Tiingo quote BEFORE an official market close for it
 * to qualify as a valid closing rate (15 min). Independent of
 * `TIINGO_FX_OUTAGE_MS`.
 */
export const TIINGO_FX_CLOSING_RATE_WINDOW_MS = 15 * 60_000;

/**
 * Grace period AFTER an official market reopen during which the prior closing
 * rate stays active while waiting for the first new post-reopen Tiingo quote
 * (15 min). Independent of `TIINGO_FX_OUTAGE_MS`.
 */
export const TIINGO_FX_REOPEN_GRACE_MS = 15 * 60_000;

/** KST hour by which today's notice (published around 11:00) must be stored. */
const KOREA_EXIM_NOTICE_DEADLINE_HOUR = 13;
/** Covers the longest Korean holiday runs (Seollal/Chuseok + weekends). */
export const KOREA_EXIM_MAX_LOOKBACK_DAYS = 14;

/**
 * Largest distance of a backup rate from the last Tiingo rate.
 * - Currency exchange (`fx_quote`, `fx_execute`): 20 bps, the cost of a round
 *   trip at the lowest exchange fee (2 × 0.1%), so converting before the switch
 *   and back after it cannot earn the difference between the two sources.
 * - Canonical sanity bound (orders, valuation, display, settlement): 200 bps,
 *   above ordinary daily moves while blocking broken feeds.
 */
export const FX_BACKUP_EXCHANGE_MAX_DEVIATION_BPS = 20;
export const FX_BACKUP_MAX_DEVIATION_BPS = 200;
/** After this much open-market time the last Tiingo rate is no reference. */
const FX_BACKUP_REFERENCE_MAX_AGE_MS = 72 * 60 * 60_000;

type UsdKrwWorkflow = ProviderWorkflow | 'fx_current';
type UsdKrwCandidate = ProviderSnapshotCandidate & { rate: Prisma.Decimal };
type Rejection = { reason: string; ageSeconds: number | null };

/**
 * Display / valuation / settlement workflows that may continue showing the
 * last valid Tiingo rate (within display freshness) when Tiingo is in outage
 * and NO valid backup exists. Quote and execution workflows are explicitly
 * excluded so an outaged primary rate (> 3 min) is never served to trades or
 * quotes even when the quote freshness threshold (5 min) exceeds the outage
 * threshold.
 */
const DISPLAY_FALLBACK_WORKFLOWS: ReadonlySet<UsdKrwWorkflow> = new Set([
  'fx_current',
  'assets_with_price',
  'home_live_valuation',
  'positions_live_valuation',
  'live_portfolio_valuation',
  'daily_portfolio_snapshot',
  'general_daily_snapshot',
  'season_settlement',
]);

/** Null while Tiingo is the active source at `at`, else why it is not. */
export function tiingoFxInactiveReason(
  quoteAt: Date | null,
  at: Date,
  specialClosures: readonly FxSpecialClosure[] = CONFIRMED_TIINGO_FX_SPECIAL_CLOSURES,
): string | null {
  if (!quoteAt) return 'provider_missing';
  if (quoteAt.getTime() > at.getTime()) return 'effective_at_in_future';
  const market = resolveFxMarketState(at, specialClosures);
  if (market.state === 'closed') {
    return closingRateRejectionReason(
      quoteAt,
      market.closedAt,
      specialClosures,
    );
  }
  if (quoteAt.getTime() < market.openedAt.getTime()) {
    const closeRejection = closingRateRejectionReason(
      quoteAt,
      market.previousCloseAt,
      specialClosures,
    );
    if (closeRejection === 'fx_closing_rate_invalid') {
      return 'fx_closing_rate_invalid';
    }
    if (isReopening(at, market.openedAt)) {
      return closeRejection;
    }
    return closeRejection === null
      ? 'fx_reopen_quote_missing'
      : 'fx_source_outage';
  }
  return fxMarketOpenMsBetween(quoteAt, at, specialClosures) <=
    TIINGO_FX_OUTAGE_MS
    ? null
    : 'fx_source_outage';
}

/** True when the closing rate, not a live quote, applies at `at`. */
export function appliesFxClosingRate(
  quoteAt: Date,
  at: Date,
  specialClosures: readonly FxSpecialClosure[] = CONFIRMED_TIINGO_FX_SPECIAL_CLOSURES,
): boolean {
  if (quoteAt.getTime() > at.getTime()) return false;
  const market = resolveFxMarketState(at, specialClosures);
  return market.state === 'closed'
    ? closingRateRejectionReason(quoteAt, market.closedAt, specialClosures) ===
        null
    : isReopening(at, market.openedAt) &&
        quoteAt.getTime() < market.openedAt.getTime() &&
        closingRateRejectionReason(
          quoteAt,
          market.previousCloseAt,
          specialClosures,
        ) === null;
}

/** When a closing rate selected at `at` stops being valid. */
export function fxClosingRateValidUntil(
  at: Date,
  specialClosures: readonly FxSpecialClosure[] = CONFIRMED_TIINGO_FX_SPECIAL_CLOSURES,
): Date {
  const market = resolveFxMarketState(at, specialClosures);
  const opensAt =
    market.state === 'closed' ? market.reopensAt : market.openedAt;
  return new Date(opensAt.getTime() + TIINGO_FX_REOPEN_GRACE_MS);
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
  workflow: UsdKrwWorkflow;
  candidates: readonly T[];
  expectedSourceNames: readonly string[];
  now: Date;
  freshnessThresholdSeconds: number;
  isPositiveValue: (candidate: T) => boolean;
  specialClosures?: readonly FxSpecialClosure[];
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
 * boundary valuation, history), from rows the server already held then
 * (`effectiveAt <= valuationAt` and `capturedAt <= valuationAt`).
 *
 * Uses the EXACT same unified policy as live valuation whenever Tiingo mode
 * was active at `valuationAt` (whether recorded in `fx_provider_mode_history`
 * as `tiingoModeAtInstant === true`, or inferred when no mode history exists
 * and a usable Tiingo row was already held). When Tiingo was explicitly
 * disabled (`tiingoModeAtInstant === false`) or before the first Tiingo row,
 * it preserves the legacy priority (`korea_exim_exchange_rate`, then
 * `exchange_rate_api`).
 */
export function selectUsdKrwAtOrBefore<T extends UsdKrwCandidate>(input: {
  candidates: readonly T[];
  valuationAt: Date;
  isPositiveValue: (candidate: T) => boolean;
  tiingoModeAtInstant?: UsdKrwTiingoModeLookup;
  displayFreshnessSeconds?: number;
  specialClosures?: readonly FxSpecialClosure[];
}): ProviderSnapshotSelection<T> {
  if (input.tiingoModeAtInstant === 'unverified') {
    return notSelected({
      reason: 'fx_mode_history_unverified',
      ageSeconds: null,
    });
  }
  const at = input.valuationAt;
  const held = input.candidates.filter(
    (row) =>
      row.effectiveAt.getTime() <= at.getTime() &&
      row.capturedAt.getTime() <= at.getTime() &&
      input.isPositiveValue(row),
  );
  const useTiingoPolicy =
    input.tiingoModeAtInstant === true
      ? true
      : input.tiingoModeAtInstant === false
        ? false
        : hasTiingoFxRow(held);

  if (!useTiingoPolicy) {
    return selectProviderSnapshotAtOrBeforeBySourcePriority({
      candidates: held,
      expectedSourceNames: FX_USD_KRW_LEGACY_SOURCE_PRIORITY,
      valuationAt: at,
      isPositiveValue: input.isPositiveValue,
    });
  }

  return evaluateUsdKrw({
    workflow: 'season_settlement',
    candidates: held,
    expectedSourceNames: FX_USD_KRW_TIINGO_SOURCE_PRIORITY,
    now: at,
    freshnessThresholdSeconds:
      input.displayFreshnessSeconds ??
      getProviderFreshnessThresholdsSeconds().fxUsdKrwDisplay,
    isPositiveValue: input.isPositiveValue,
    specialClosures: input.specialClosures,
  }).selection;
}

/** Explains a past-instant USD/KRW selection for admin diagnostics. */
export function explainUsdKrwAtOrBefore<T extends UsdKrwCandidate>(
  input: Parameters<typeof selectUsdKrwAtOrBefore<T>>[0],
): ReadonlyMap<string, string | null> {
  if (input.tiingoModeAtInstant === 'unverified') {
    return new Map(
      FX_USD_KRW_TIINGO_SOURCE_PRIORITY.map((source) => [
        source,
        'fx_mode_history_unverified',
      ]),
    );
  }
  const at = input.valuationAt;
  const held = input.candidates.filter(
    (row) =>
      row.effectiveAt.getTime() <= at.getTime() &&
      row.capturedAt.getTime() <= at.getTime() &&
      input.isPositiveValue(row),
  );
  const useTiingoPolicy =
    input.tiingoModeAtInstant === true
      ? true
      : input.tiingoModeAtInstant === false
        ? false
        : hasTiingoFxRow(held);
  if (!useTiingoPolicy) return new Map();
  return new Map(
    [
      ...evaluateUsdKrw({
        workflow: 'season_settlement',
        candidates: held,
        expectedSourceNames: FX_USD_KRW_TIINGO_SOURCE_PRIORITY,
        now: at,
        freshnessThresholdSeconds:
          input.displayFreshnessSeconds ??
          getProviderFreshnessThresholdsSeconds().fxUsdKrwDisplay,
        isPositiveValue: input.isPositiveValue,
        specialClosures: input.specialClosures,
      }).rejections,
    ].map(([source, rejection]) => [source, rejection?.reason ?? null]),
  );
}

function evaluateUsdKrw<T extends UsdKrwCandidate>(
  input: Parameters<typeof selectUsdKrwProviderSnapshot<T>>[0],
): {
  selection: ProviderSnapshotSelection<T>;
  rejections: Map<string, Rejection | null>;
} {
  const { now, freshnessThresholdSeconds } = input;
  const specialClosures =
    input.specialClosures ?? CONFIRMED_TIINGO_FX_SPECIAL_CLOSURES;
  const rejections = new Map<string, Rejection | null>();
  const newest = (sourceName: string) =>
    newestUsable(input.candidates, sourceName, now, input.isPositiveValue);
  const ageOf = (row: T, basis: 'effectiveAt' | 'capturedAt') =>
    Math.floor((now.getTime() - row[basis].getTime()) / 1000);

  const { candidate: tiingo, invalidPostCloseOnly } =
    selectTiingoCandidateForMarket(
      input.candidates,
      now,
      input.isPositiveValue,
      specialClosures,
    );
  const inactive = tiingoFxInactiveReason(
    tiingo?.effectiveAt ?? null,
    now,
    specialClosures,
  );
  const tiingoFreshness = (row: T): Rejection | null =>
    ageOf(row, 'capturedAt') > freshnessThresholdSeconds
      ? { reason: 'captured_at_stale', ageSeconds: ageOf(row, 'effectiveAt') }
      : ageOf(row, 'effectiveAt') > freshnessThresholdSeconds
        ? {
            reason: 'effective_at_stale',
            ageSeconds: ageOf(row, 'effectiveAt'),
          }
        : null;

  // Stage 1A: Tiingo is active -> Tiingo is the ONE canonical source.
  if (tiingo && inactive === null) {
    const rejection = appliesFxClosingRate(
      tiingo.effectiveAt,
      now,
      specialClosures,
    )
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

  // Stage 1B: Tiingo is inactive -> pick ONE canonical backup (workflow-neutral).
  const tiingoReference = invalidPostCloseOnly ? null : tiingo;
  const canonicalBackupMaxAgeSeconds = Math.max(
    freshnessThresholdSeconds,
    getProviderFreshnessThresholdsSeconds().fxUsdKrwDisplay,
  );
  let canonicalBackup: T | null = null;
  for (const name of FX_USD_KRW_LEGACY_SOURCE_PRIORITY) {
    const row = newest(name);
    if (canonicalBackup) {
      rejections.set(name, {
        reason: row ? 'higher_priority_backup_selected' : 'provider_missing',
        ageSeconds: row ? ageOf(row, 'capturedAt') : null,
      });
      continue;
    }
    const canonicalReason = !row
      ? 'provider_missing'
      : (backupStaleReason(row, now, canonicalBackupMaxAgeSeconds) ??
        (exceedsDeviation(
          row,
          tiingoReference,
          FX_BACKUP_MAX_DEVIATION_BPS,
          now,
          specialClosures,
        )
          ? 'backup_rate_deviation_exceeded'
          : null));
    rejections.set(
      name,
      canonicalReason
        ? {
            reason: canonicalReason,
            ageSeconds: row ? ageOf(row, 'capturedAt') : null,
          }
        : null,
    );
    if (!canonicalReason) canonicalBackup = row;
  }

  // Stage 2: Apply workflow-specific freshness and exchange deviation gates to
  // the ONE canonical backup. A stricter gate failure blocks safely rather
  // than switching to a different provider.
  if (canonicalBackup) {
    const workflowLimitBps =
      input.workflow === 'fx_quote' || input.workflow === 'fx_execute'
        ? FX_BACKUP_EXCHANGE_MAX_DEVIATION_BPS
        : FX_BACKUP_MAX_DEVIATION_BPS;
    const workflowRejection =
      backupStaleReason(canonicalBackup, now, freshnessThresholdSeconds) ??
      (exceedsDeviation(
        canonicalBackup,
        tiingoReference,
        workflowLimitBps,
        now,
        specialClosures,
      )
        ? 'backup_rate_deviation_exceeded'
        : null);
    if (!workflowRejection) {
      return {
        selection: selected(
          canonicalBackup,
          ageOf(canonicalBackup, 'capturedAt'),
          primary.reason,
        ),
        rejections,
      };
    }
    if (canonicalBackup.sourceName) {
      rejections.set(canonicalBackup.sourceName, {
        reason: workflowRejection,
        ageSeconds: ageOf(canonicalBackup, 'capturedAt'),
      });
    }
    return { selection: notSelected(primary), rejections };
  }

  // No valid canonical backup exists: display / valuation / settlement
  // workflows may continue using the last valid Tiingo quote while within
  // display freshness (never quote or execute workflows, and never post-close
  // invalid data).
  if (
    DISPLAY_FALLBACK_WORKFLOWS.has(input.workflow) &&
    tiingo &&
    !invalidPostCloseOnly &&
    tiingoFreshness(tiingo) === null
  ) {
    return {
      selection: selected(tiingo, ageOf(tiingo, 'effectiveAt'), null),
      rejections,
    };
  }

  return { selection: notSelected(primary), rejections };
}

function selectTiingoCandidateForMarket<T extends UsdKrwCandidate>(
  candidates: readonly T[],
  now: Date,
  isPositiveValue: (candidate: T) => boolean,
  specialClosures: readonly FxSpecialClosure[],
): { candidate: T | null; invalidPostCloseOnly: boolean } {
  const usable = candidates
    .filter(
      (row) =>
        row.sourceName === fxUsdKrwTiingo &&
        row.sourceType === 'provider_api' &&
        row.effectiveAt.getTime() <= now.getTime() &&
        row.capturedAt.getTime() <= now.getTime() &&
        isPositiveValue(row),
    )
    .sort(
      (a, b) =>
        b.effectiveAt.getTime() - a.effectiveAt.getTime() ||
        b.capturedAt.getTime() - a.capturedAt.getTime(),
    );
  if (usable.length === 0)
    return { candidate: null, invalidPostCloseOnly: false };

  const market = resolveFxMarketState(now, specialClosures);
  if (market.state === 'closed') {
    const preClose = usable.find(
      (row) => row.effectiveAt.getTime() <= market.closedAt.getTime(),
    );
    return preClose
      ? { candidate: preClose, invalidPostCloseOnly: false }
      : { candidate: usable[0], invalidPostCloseOnly: true };
  }

  // Open market: prefer a quote produced at or after reopen, else a pre-close
  // quote (never letting an anomalous mid-closure quote shadow a valid close).
  const postReopen = usable.find(
    (row) => row.effectiveAt.getTime() >= market.openedAt.getTime(),
  );
  if (postReopen) return { candidate: postReopen, invalidPostCloseOnly: false };

  const preClose = usable.find(
    (row) => row.effectiveAt.getTime() <= market.previousCloseAt.getTime(),
  );
  return preClose
    ? { candidate: preClose, invalidPostCloseOnly: false }
    : { candidate: usable[0], invalidPostCloseOnly: true };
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
  limitBps: number,
  now: Date,
  specialClosures: readonly FxSpecialClosure[],
): boolean {
  if (
    !reference ||
    fxMarketOpenMsBetween(reference.effectiveAt, now, specialClosures) >
      FX_BACKUP_REFERENCE_MAX_AGE_MS
  )
    return false;
  return backup.rate
    .sub(reference.rate)
    .abs()
    .div(reference.rate)
    .mul(10_000)
    .gt(limitBps);
}

/**
 * Validates a closing-rate candidate against two independent conditions:
 *  1. Closing candidate window (`TIINGO_FX_CLOSING_RATE_WINDOW_MS` = 15 min):
 *     the quote timestamp must lie in `[closedAt - 15 min, closedAt]`.
 *  2. Pre-close provider continuity (`TIINGO_FX_OUTAGE_MS` = 3 min): the
 *     primary feed must not have already crossed into open-market outage
 *     BEFORE `closedAt`. Market close alone never clears a pre-close outage.
 */
function closingRateRejectionReason(
  quoteAt: Date,
  closedAt: Date,
  specialClosures: readonly FxSpecialClosure[],
): string | null {
  const quoteMs = quoteAt.getTime();
  const closeMs = closedAt.getTime();
  if (quoteMs > closeMs) return 'fx_closing_rate_invalid';
  if (quoteMs < closeMs - TIINGO_FX_CLOSING_RATE_WINDOW_MS) {
    return 'fx_closing_rate_stale';
  }
  if (
    fxMarketOpenMsBetween(quoteAt, closedAt, specialClosures) >
    TIINGO_FX_OUTAGE_MS
  ) {
    return 'fx_pre_close_outage';
  }
  return null;
}

function isReopening(at: Date, openedAt: Date): boolean {
  const atMs = at.getTime();
  const openMs = openedAt.getTime();
  return atMs >= openMs && atMs <= openMs + TIINGO_FX_REOPEN_GRACE_MS;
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

/**
 * Selects the representative Tiingo candidate for market state checks,
 * preventing anomalous post-close rows from shadowing a genuine closing quote.
 */
export function findRepresentativeTiingoCandidate<
  T extends Pick<ProviderSnapshotCandidate, 'sourceName' | 'effectiveAt'>,
>(
  candidates: readonly T[],
  at: Date,
  specialClosures: readonly FxSpecialClosure[] = CONFIRMED_TIINGO_FX_SPECIAL_CLOSURES,
): T | undefined {
  const tiingoRows = candidates.filter(
    ({ sourceName }) => sourceName === fxUsdKrwTiingo,
  );
  if (tiingoRows.length === 0) return undefined;
  const market = resolveFxMarketState(at, specialClosures);
  if (market.state === 'closed') {
    return (
      tiingoRows.find(
        (row) => row.effectiveAt.getTime() <= market.closedAt.getTime(),
      ) ?? tiingoRows[0]
    );
  }
  return (
    tiingoRows.find(
      (row) => row.effectiveAt.getTime() >= market.openedAt.getTime(),
    ) ??
    tiingoRows.find(
      (row) => row.effectiveAt.getTime() <= market.previousCloseAt.getTime(),
    ) ??
    tiingoRows[0]
  );
}

/** Rejections that mean "too old", for the callers' *_STALE error codes. */
export function isStaleUsdKrwReason(reason: string | null): boolean {
  return reason === 'captured_at_stale' || reason === 'effective_at_stale';
}
