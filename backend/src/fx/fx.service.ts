import { assertGeneralSeasonEntered } from '../general-seasons/season-entry-gate';
import {
  publicSeasonWhere,
  seasonDisplayFields,
} from '../seasons/season-availability.policy';
import { futuresSnapshotValues } from '../portfolio/futures-snapshot-values';
import {
  buildSelectionFailureEvidence,
  describeManualFallback,
} from '../providers/source-selection-diagnostics';
import {
  HttpException,
  HttpStatus,
  Injectable,
  Optional,
} from '@nestjs/common';
import {
  CurrencyCode,
  FxExecuteRequestStatus,
  FxRateSourceType,
  ParticipantStatus,
  Prisma,
  QuoteStatus,
  QuoteType,
  SeasonStatus,
  SnapshotReason,
  TradingAccountMode,
  TradingAccountStatus,
  WalletTransactionDirection,
  WalletTransactionReferenceType,
  WalletTransactionType,
  type WalletScope,
} from '../generated/prisma/client';
import { buildPagination, type Pagination } from '../common/pagination';
import { lockSeasonTradingContext } from '../seasons/season-trading-lock';
import { PrismaService } from '../prisma/prisma.service';
import { TradingAccountAccessService } from '../trading-accounts/trading-account-access.service';
import type { OwnedTradingAccount } from '../trading-accounts/trading-account-access.service';
import { assertAccountFinancialScopeIntegrity } from '../trading-accounts/trading-account-financial-integrity';
import { GeneralAccountPerformanceService } from '../portfolio/general-account-performance.service';
import { debitAvailableCash } from '../wallets/cash-wallet-atomic';
import { diagnoseCashWalletMutationFailure } from '../wallets/cash-wallet-failure-diagnosis';
import { assertCashWalletTradingAccountScope } from '../wallets/cash-wallet-scope';
import {
  buildFxExecuteErrorEnvelope,
  fxExecuteErrorCodes,
  fxExecuteErrorMetadata,
  type FxExecuteErrorCode,
  type FxExecuteErrorEnvelope,
} from './fx-execute-error-policy';
import type { FxExecuteCommandCandidate } from './fx-execute-idempotency-decision-policy';
import {
  orchestrateFxExecutePreMutation,
  type FxExecuteOrchestrationDecision,
  type FxExecuteOrchestrationInput,
} from './fx-execute-orchestration-policy';
import type {
  FxExecutePlan,
  FxExecuteSnapshotWithId,
  FxExecuteWalletCandidate,
} from './fx-execute-plan-policy';
import {
  preflightFxExecuteRequest,
  type NormalizedFxExecuteRequest,
  type FxExecuteRequestBodyLike,
} from './fx-execute-request-policy';
import {
  PROVIDER_SOURCE_NAMES,
  usdKrwSourcePriority,
  buildAdminManualFallbackDecision,
  getProviderFreshnessThresholdsSeconds,
  isPositiveDecimal,
  resolveFxProviderEligibility,
  type SourceDecision,
} from '../providers/source-eligibility.policy';
import {
  presentSourceDecision,
  type PublicSourceMetadata,
} from '../providers/source-metadata.presenter';
import {
  buildQuoteExpiresAt,
  computeFxQuoteRequestHash,
  computeGeneralFxQuoteRequestHash,
} from '../providers/durable-quote.policy';
import {
  calculateChangeBps,
  resolveDefaultMaxChangeBps,
} from '../providers/realtime-execution-policy';
import {
  assertSeasonExchangeable,
  SeasonLifecycleError,
} from '../seasons/season-lifecycle.policy';
import {
  calculateMaxDrawdown,
  RankingRefreshService,
} from '../ranking/ranking-refresh.service';
import { tiingoFxEnabled } from '../providers/usd-krw-provider.config';
import { resolveFxMarketState } from '../providers/fx-market-calendar';
import { UsdKrwRefreshService } from '../providers/usd-krw-refresh.service';
import { readGeneralFxFeeRate } from './general-fx.config';
import { findUsdKrwProviderSnapshotCandidates } from '../providers/fx-rate-snapshot-query';
import {
  selectUsdKrwProviderSnapshot,
  isStaleUsdKrwReason,
  appliesFxClosingRate,
  fxClosingRateValidUntil,
} from '../providers/usd-krw-rate.policy';
import { PortfolioValuationService } from '../portfolio/portfolio-valuation.service';
import {
  preserveAdminFailureCause,
  recordAdminDiagnosticEvent,
  setAdminDiagnosticContext,
} from '../common/admin-diagnostics';

export type FxQuoteRequestBody = {
  fromCurrency?: unknown;
  toCurrency?: unknown;
  sourceAmount?: unknown;
};

export type FxExecuteRequestBody = FxExecuteRequestBodyLike;

export type FxCurrentRateQuery = {
  baseCurrency?: unknown;
  quoteCurrency?: unknown;
  refresh?: unknown;
};

export type FxExchangesQuery = {
  limit?: string;
  offset?: string;
};

export type FxExecuteSkeletonResponse = unknown;

export type FxExecuteSuccessResponse = {
  success: true;
  data: {
    exchangeId: string;
    executedAt: string;
    fromCurrency: CurrencyCode;
    toCurrency: CurrencyCode;
    sourceAmount: string;
    grossTargetAmount: string;
    feeRate: string;
    feeAmount: string;
    feeCurrency: CurrencyCode;
    appliedRate: string;
    quoteId: string;
    quotedRate: string;
    executeRate: string;
    rateChangeBps: string;
    rateSource: PublicSourceMetadata | null;
    idempotencyKey: string;
    netTargetAmount: string;
    sourceWalletId: string;
    targetWalletId: string;
    sourceWalletBalanceAfter: string;
    targetWalletBalanceAfter: string;
    wallets: {
      KRW: string;
      USD: string;
    };
    fxRateSnapshotId: string;
    rateCapturedAt: string;
    rateEffectiveAt: string;
  };
};

type ErrorBody = {
  success: false;
  error: {
    code: string;
    message: string;
  };
};

type FxQuoteResponse = {
  success: true;
  data: {
    quoteId: string | null;
    fromCurrency: CurrencyCode;
    toCurrency: CurrencyCode;
    sourceAmount: string;
    appliedRate: string;
    grossTargetAmount: string;
    feeRate: string;
    feeAmount: string;
    feeCurrency: CurrencyCode;
    netTargetAmount: string;
    expiresAt: string | null;
    maxChangeBps: string | null;
    rateCapturedAt: string;
    rateEffectiveAt: string;
    rateSource: PublicSourceMetadata | null;
  };
};

type FxCurrentRateResponse = {
  success: true;
  data: {
    state: 'available';
    pair: 'USD/KRW';
    baseCurrency: CurrencyCode;
    quoteCurrency: CurrencyCode;
    rate: string;
    sourceType: FxRateSourceType;
    sourceName: string | null;
    effectiveAt: string;
    capturedAt: string;
    freshnessAgeSeconds: number;
    validUntil: string;
    providerPriority: number | null;
    fallbackUsed: boolean;
    /**
     * FX market schedule (2026-12-26), only with Tiingo FX on. `closed` with
     * `usingClosingRate` is normal service on the last rate, not a failure.
     */
    market?: {
      state: 'open' | 'closed';
      usingClosingRate: boolean;
      reopensAt: string | null;
    };
  };
};

type ParsedFxExchangesQuery = {
  limit: number;
  offset: number;
};

type FxExchangesResponse = {
  success: true;
  data: {
    state: 'available' | 'not_joined' | 'unavailable';
    season: ReturnType<FxService['formatSeason']> | null;
    participant: ReturnType<FxService['formatParticipant']> | null;
    exchanges: Array<{
      exchangeId: string;
      fromCurrency: CurrencyCode;
      toCurrency: CurrencyCode;
      sourceAmount: string;
      grossTargetAmount: string;
      feeRate: string;
      feeAmount: string;
      feeCurrency: CurrencyCode;
      appliedRate: string;
      netTargetAmount: string;
      executedAt: string;
      rateSource: PublicSourceMetadata | null;
    }>;
    pagination: Pagination;
    reason?: string;
    message?: string;
  };
};

type ActiveSeasonRecord = {
  id: string;
  name: string;
  launchKind?: string | null;
  displayBadge?: 'beta';
  status: SeasonStatus;
  startAt: Date;
  endAt: Date;
  fxFeeRate: Prisma.Decimal;
};

type SeasonFxTradingContext = {
  mode: typeof TradingAccountMode.season;
  account: OwnedTradingAccount;
  participant: {
    id: string;
    participantStatus: ParticipantStatus;
    tradingAccountId: string;
  };
  season: ActiveSeasonRecord;
  feeRate: Prisma.Decimal;
};

type GeneralFxTradingContext = {
  mode: typeof TradingAccountMode.general | typeof TradingAccountMode.beginner;
  account: OwnedTradingAccount;
  participant: null;
  season: null;
  feeRate: Prisma.Decimal;
};

type FxTradingContext = SeasonFxTradingContext | GeneralFxTradingContext;

type FxParticipantRecord = {
  id: string;
  participantStatus: ParticipantStatus;
  joinedAt: Date;
};

type FxQuoteRateSnapshot = {
  id: string;
  rate: Prisma.Decimal;
  sourceType: FxRateSourceType;
  sourceName: string | null;
  capturedAt: Date;
  effectiveAt: Date;
  sourceDecision: SourceDecision;
};

type FxExecuteRateSnapshot = {
  id: string;
  rate: Prisma.Decimal;
  sourceType: FxRateSourceType;
  sourceName: string | null;
  capturedAt: Date;
  effectiveAt: Date;
  sourceDecision: SourceDecision;
};

type FxProviderRateSnapshot = {
  id: string;
  rate: Prisma.Decimal;
  sourceType: FxRateSourceType;
  sourceName: string | null;
  capturedAt: Date;
  effectiveAt: Date;
};

const CURRENT_SEASON_STATUS_PRIORITY: readonly SeasonStatus[] = [
  SeasonStatus.active,
  SeasonStatus.upcoming,
  SeasonStatus.ended,
  SeasonStatus.settled,
];
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const FX_RATE_STALE_THRESHOLD_MS = 60_000;
const EXECUTE_SKELETON_PARTICIPANT_CONTEXT =
  'execute-skeleton-participant-context-not-loaded';
const EXECUTE_SKELETON_ACCOUNT_CONTEXT =
  'execute-skeleton-account-context-not-loaded';
const FX_EXECUTE_SNAPSHOT_CANDIDATE_LIMIT = 5;

type FxExecuteTransactionClient = Prisma.TransactionClient;

type FxExecutePostUpdateWallet = {
  id: string;
  currencyCode: CurrencyCode;
  balanceAmount: Prisma.Decimal;
};

type ProviderFxExecutePlan = FxExecutePlan & {
  quoteId: string;
  quotedRate: string;
  executeRate: string;
  rateChangeBps: string;
  rateSource: PublicSourceMetadata | null;
  quoteRequestHash: string;
};

type FxExecuteQuoteRecord = {
  id: string;
  tradingAccountId: string;
  status: QuoteStatus;
  fromCurrency: CurrencyCode | null;
  toCurrency: CurrencyCode | null;
  sourceAmount: Prisma.Decimal | null;
  quotedRate: Prisma.Decimal | null;
  quotedFeeRate: Prisma.Decimal | null;
  maxChangeBps: Prisma.Decimal;
  expiresAt: Date;
  requestHash: string;
};

export function mapFxExecuteOrchestrationDecisionToSkeletonResponse(
  decision: FxExecuteOrchestrationDecision,
): FxExecuteSkeletonResponse {
  switch (decision.action) {
    case 'return_error':
      return buildFxExecuteErrorEnvelope(decision.errorCode);
    case 'replay_succeeded':
      return decision.responsePayloadJson;
    case 'create_pending_and_execute':
      return buildFxExecuteErrorEnvelope(
        fxExecuteErrorCodes.EXECUTE_WRITE_PATH_NOT_IMPLEMENTED,
      );
  }
}

@Injectable()
export class FxService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    private readonly usdKrwRefreshService?: UsdKrwRefreshService,
    @Optional()
    private readonly rankingRefreshService?: RankingRefreshService,
    @Optional()
    private readonly tradingAccountAccessService?: TradingAccountAccessService,
    @Optional()
    private readonly generalAccountPerformanceService?: GeneralAccountPerformanceService,
    @Optional()
    private readonly portfolioValuationService?: PortfolioValuationService,
  ) {}

  async currentRate(
    query: FxCurrentRateQuery = {},
    // An anonymous (guest) read is validated the same way but only selects
    // the stored rate: it can never start a provider refresh.
    { allowRefresh = true }: { allowRefresh?: boolean } = {},
  ): Promise<FxCurrentRateResponse> {
    const request = this.validateCurrentRateQuery(query);
    let now = new Date();
    let refreshedProviderSnapshot: FxProviderRateSnapshot | null = null;

    if (request.refresh && allowRefresh) {
      const refreshEligibility = resolveFxProviderEligibility({
        workflow: 'fx_quote',
        baseCurrency: CurrencyCode.USD,
        quoteCurrency: CurrencyCode.KRW,
      });
      if (refreshEligibility.eligible) {
        const selection = await this.selectFreshProviderUsdKrwSnapshot({
          workflow: 'fx_quote',
          now,
          freshnessThresholdSeconds:
            refreshEligibility.freshnessThresholdSeconds,
          expectedSourceNames: refreshEligibility.sourceNames,
          take: 10,
        });
        if (selection.state === 'selected') {
          refreshedProviderSnapshot = selection.snapshot;
        }
      }
      // A successful fetch is observed after request start, not in its future.
      now = new Date();
    }

    const currentSelection = refreshedProviderSnapshot
      ? { snapshot: refreshedProviderSnapshot }
      : await this.findCurrentUsdKrwRateSnapshot(now);
    const snapshot = currentSelection.snapshot;
    if (!snapshot) {
      setAdminDiagnosticContext({
        failureStage: 'display_rate_selection',
        evidence: {
          ...currentSelection.failureEvidence,
          pair: 'USD/KRW',
          requestTime: now,
          providerPriority: usdKrwSourcePriority(),
          refreshRequested: request.refresh,
          refreshProducedSnapshot: Boolean(refreshedProviderSnapshot),
          selectionResult: 'REJECTED',
          normalCriteria:
            'A positive eligible provider rate within the display freshness threshold, or an approved manual fallback, is required.',
        },
      });
      this.throwApiError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'FX_RATE_UNAVAILABLE',
        'FX rate is unavailable',
      );
    }

    const providerPriority = this.resolveProviderPriority(snapshot.sourceName);

    return {
      success: true,
      data: {
        state: 'available',
        pair: 'USD/KRW',
        baseCurrency: request.baseCurrency,
        quoteCurrency: request.quoteCurrency,
        rate: this.formatDecimal(snapshot.rate, 8),
        sourceType: snapshot.sourceType,
        sourceName: snapshot.sourceName,
        effectiveAt: snapshot.effectiveAt.toISOString(),
        capturedAt: snapshot.capturedAt.toISOString(),
        validUntil: this.currentRateValidUntil(snapshot, now).toISOString(),
        freshnessAgeSeconds: Math.max(
          0,
          Math.floor((now.getTime() - snapshot.capturedAt.getTime()) / 1000),
        ),
        providerPriority,
        fallbackUsed:
          snapshot.sourceType !== FxRateSourceType.provider_api ||
          providerPriority !== 1,
        ...(tiingoFxEnabled()
          ? { market: this.presentFxMarket(snapshot, now) }
          : {}),
      },
    };
  }

  private presentFxMarket(
    snapshot: Pick<FxProviderRateSnapshot, 'sourceName' | 'effectiveAt'>,
    now: Date,
  ) {
    const market = resolveFxMarketState(now);
    return {
      state: market.state,
      usingClosingRate:
        snapshot.sourceName === PROVIDER_SOURCE_NAMES.fxUsdKrwTiingo &&
        appliesFxClosingRate(snapshot.effectiveAt, now),
      reopensAt:
        market.state === 'closed' ? market.reopensAt.toISOString() : null,
    };
  }

  /** How long a client may show the rate before reading it again. */
  private currentRateValidUntil(
    snapshot: FxProviderRateSnapshot,
    now: Date,
  ): Date {
    if (snapshot.sourceType !== FxRateSourceType.provider_api)
      return new Date(
        snapshot.effectiveAt.getTime() + FX_RATE_STALE_THRESHOLD_MS,
      );
    const thresholds = getProviderFreshnessThresholdsSeconds();
    if (tiingoFxEnabled()) {
      if (snapshot.sourceName !== PROVIDER_SOURCE_NAMES.fxUsdKrwTiingo)
        // A backup applies only until the primary recovers: re-read soon.
        return new Date(now.getTime() + thresholds.fxUsdKrwQuote * 1000);
      if (appliesFxClosingRate(snapshot.effectiveAt, now))
        return fxClosingRateValidUntil(now);
      return new Date(
        snapshot.effectiveAt.getTime() + thresholds.fxUsdKrwDisplay * 1000,
      );
    }
    return new Date(
      snapshot.capturedAt.getTime() + thresholds.fxUsdKrwDisplay * 1000,
    );
  }

  async getExchanges(
    userId: string | undefined,
    query: FxExchangesQuery = {},
  ): Promise<FxExchangesResponse> {
    if (!userId) {
      this.throwApiError(
        HttpStatus.UNAUTHORIZED,
        'UNAUTHORIZED',
        'Unauthorized',
      );
    }

    const parsedQuery = this.parseFxExchangesQuery(query);
    const season = await this.findCurrentSeasonOrNull();
    if (!season) {
      return this.emptyExchangesResponse({
        state: 'unavailable',
        season: null,
        participant: null,
        query: parsedQuery,
        reason: 'CURRENT_SEASON_NOT_FOUND',
        message: 'Current season is not configured.',
      });
    }

    const participant = await this.prisma.seasonParticipant.findUnique({
      where: {
        seasonId_userId: {
          seasonId: season.id,
          userId,
        },
      },
      select: {
        id: true,
        tradingAccountId: true,
        participantStatus: true,
        joinedAt: true,
      },
    });

    if (!participant) {
      return this.emptyExchangesResponse({
        state: 'not_joined',
        season,
        participant: null,
        query: parsedQuery,
        reason: 'SEASON_NOT_JOINED',
        message: 'Exchange history is available after joining the season.',
      });
    }

    const where = {
      tradingAccountId: participant.tradingAccountId,
    };
    const [total, exchanges] = await Promise.all([
      this.prisma.exchangeTransaction.count({ where }),
      this.prisma.exchangeTransaction.findMany({
        where,
        orderBy: [{ executedAt: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
        skip: parsedQuery.offset,
        take: parsedQuery.limit,
        select: {
          id: true,
          fromCurrency: true,
          toCurrency: true,
          sourceAmount: true,
          grossTargetAmount: true,
          feeRate: true,
          feeAmount: true,
          feeCurrency: true,
          appliedRate: true,
          netTargetAmount: true,
          executedAt: true,
          fxRateSnapshot: {
            select: {
              id: true,
              sourceType: true,
              sourceName: true,
              effectiveAt: true,
              capturedAt: true,
            },
          },
        },
      }),
    ]);

    return {
      success: true,
      data: {
        state: 'available',
        season: this.formatSeason(season),
        participant: this.formatParticipant(participant),
        exchanges: exchanges.map((exchange) =>
          this.formatExchangeItem(exchange),
        ),
        pagination: this.pagination(parsedQuery, total, exchanges.length),
      },
    };
  }

  /**
   * Account-scoped exchange history: identical row shape and ordering as the
   * legacy /fx/exchanges response, but scoped by tradingAccountId (never by
   * client-provided participant ids). Read-only — active, suspended, and
   * closed accounts are all readable by their owner.
   */
  async getExchangesForTradingAccount(
    userId: string | undefined,
    tradingAccountId: string,
    query: FxExchangesQuery = {},
  ) {
    if (!userId) {
      this.throwApiError(
        HttpStatus.UNAUTHORIZED,
        'UNAUTHORIZED',
        'Unauthorized',
      );
    }

    if (!this.tradingAccountAccessService) {
      this.throwApiError(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'INTERNAL_ERROR',
        'Trading account access service unavailable',
      );
    }

    const parsedQuery = this.parseFxExchangesQuery(query);
    const account =
      await this.tradingAccountAccessService.getOwnedAccountOrThrow(
        userId,
        typeof tradingAccountId === 'string'
          ? tradingAccountId.trim()
          : tradingAccountId,
      );

    if (
      account.mode === TradingAccountMode.general ||
      account.mode === TradingAccountMode.beginner
    ) {
      await this.requireGeneralPerformanceService().assertGeneralAccountReady(
        account,
      );
    } else {
      // Cross-account child relationships must not look like an empty account.
      await assertAccountFinancialScopeIntegrity(this.prisma, {
        tradingAccountId: account.id,
      });
    }

    const where = {
      tradingAccountId: account.id,
    };
    const [total, exchanges] = await Promise.all([
      this.prisma.exchangeTransaction.count({ where }),
      this.prisma.exchangeTransaction.findMany({
        where,
        orderBy: [{ executedAt: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
        skip: parsedQuery.offset,
        take: parsedQuery.limit,
        select: {
          id: true,
          fromCurrency: true,
          toCurrency: true,
          sourceAmount: true,
          grossTargetAmount: true,
          feeRate: true,
          feeAmount: true,
          feeCurrency: true,
          appliedRate: true,
          netTargetAmount: true,
          executedAt: true,
          fxRateSnapshot: {
            select: {
              id: true,
              sourceType: true,
              sourceName: true,
              effectiveAt: true,
              capturedAt: true,
            },
          },
        },
      }),
    ]);

    return {
      success: true as const,
      data: {
        state: 'available' as const,
        tradingAccountId: account.id,
        exchanges: exchanges.map((exchange) =>
          this.formatExchangeItem(exchange),
        ),
        pagination: this.pagination(parsedQuery, total, exchanges.length),
      },
    };
  }

  private formatExchangeItem(exchange: {
    id: string;
    fromCurrency: CurrencyCode;
    toCurrency: CurrencyCode;
    sourceAmount: Prisma.Decimal;
    grossTargetAmount: Prisma.Decimal;
    feeRate: Prisma.Decimal;
    feeAmount: Prisma.Decimal;
    feeCurrency: CurrencyCode;
    appliedRate: Prisma.Decimal;
    netTargetAmount: Prisma.Decimal;
    executedAt: Date;
    fxRateSnapshot: Parameters<FxService['formatSnapshotSource']>[0];
  }) {
    return {
      exchangeId: exchange.id,
      fromCurrency: exchange.fromCurrency,
      toCurrency: exchange.toCurrency,
      sourceAmount: this.formatDecimal(exchange.sourceAmount, 8),
      grossTargetAmount: this.formatDecimal(exchange.grossTargetAmount, 8),
      feeRate: this.formatDecimal(exchange.feeRate, 6),
      feeAmount: this.formatDecimal(exchange.feeAmount, 8),
      feeCurrency: exchange.feeCurrency,
      appliedRate: this.formatDecimal(exchange.appliedRate, 8),
      netTargetAmount: this.formatDecimal(exchange.netTargetAmount, 8),
      executedAt: exchange.executedAt.toISOString(),
      rateSource: this.formatSnapshotSource(exchange.fxRateSnapshot),
    };
  }

  async quote(
    userId: string | undefined,
    body: FxQuoteRequestBody,
  ): Promise<FxQuoteResponse> {
    try {
      if (!userId) {
        this.throwApiError(
          HttpStatus.UNAUTHORIZED,
          'UNAUTHORIZED',
          'Unauthorized',
        );
      }

      const request = this.validateQuoteRequest(body);
      const season = await this.findCurrentSeason();
      const now = new Date();
      this.assertSeasonExchangeableForQuote(season, now);

      const participant = await this.prisma.seasonParticipant.findUnique({
        where: {
          seasonId_userId: {
            seasonId: season.id,
            userId,
          },
        },
        select: {
          id: true,
          participantStatus: true,
          tradingAccountId: true,
        },
      });

      if (!participant) {
        this.throwApiError(
          HttpStatus.FORBIDDEN,
          'SEASON_NOT_JOINED',
          'Season is not joined',
        );
      }
      this.assertParticipantExchangeableForQuote(participant);

      return await this.createFxQuote({
        userId,
        request,
        mode: TradingAccountMode.season,
        seasonParticipantId: participant.id,
        tradingAccountId: participant.tradingAccountId,
        feeRate: season.fxFeeRate,
        now,
      });
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      this.throwApiError(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'INTERNAL_ERROR',
        'Internal server error',
      );
    }
  }

  /**
   * Account-scoped FX quote: identical policy/calculation as the legacy
   * season quote, but the participant is resolved from an owned trading
   * account named in the path instead of the implicit current season.
   */
  async quoteForTradingAccount(
    userId: string | undefined,
    tradingAccountId: string,
    body: FxQuoteRequestBody,
    transferRoute?: { sourceWalletId: string; destinationWalletId: string },
  ): Promise<FxQuoteResponse> {
    try {
      if (!userId) {
        this.throwApiError(
          HttpStatus.UNAUTHORIZED,
          'UNAUTHORIZED',
          'Unauthorized',
        );
      }

      const request = this.validateQuoteRequest(body);
      const context = await this.resolveTradingAccountFxContext(
        userId,
        tradingAccountId,
      );
      this.assertTradingAccountExchangeable(context.account);
      const now = new Date();
      if (context.mode === TradingAccountMode.season) {
        this.assertSeasonExchangeableForQuote(context.season, now);
        this.assertParticipantExchangeableForQuote(context.participant);
      } else {
        await this.requireGeneralPerformanceService().assertGeneralAccountReady(
          context.account,
        );
        await assertGeneralSeasonEntered(this.prisma, context.account);
      }

      return await this.createFxQuote({
        userId,
        request,
        mode: context.mode,
        seasonParticipantId: context.participant?.id ?? null,
        tradingAccountId: context.account.id,
        feeRate: context.feeRate,
        now,
        transferRoute,
      });
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      this.throwApiError(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'INTERNAL_ERROR',
        'Internal server error',
      );
    }
  }

  private async createFxQuote(input: {
    userId: string;
    request: ReturnType<FxService['validateQuoteRequest']>;
    mode: TradingAccountMode;
    seasonParticipantId: string | null;
    tradingAccountId: string;
    feeRate: Prisma.Decimal;
    now: Date;
    transferRoute?: { sourceWalletId: string; destinationWalletId: string };
  }): Promise<FxQuoteResponse> {
    const { userId, request, mode, feeRate, now } = input;

    {
      const tradingAccountId = input.tradingAccountId;

      await this.assertQuoteSourceWalletBalance({
        tradingAccountId,
        fromCurrency: request.fromCurrency,
        sourceAmount: request.sourceAmount,
        transferSourceWalletId: input.transferRoute?.sourceWalletId,
      });

      const rateSnapshot = await this.findFxQuoteRateSnapshot(now);

      if (!rateSnapshot) {
        setAdminDiagnosticContext({
          failureStage: 'quote_rate_selection',
          entities: { tradingAccountId },
          evidence: {
            pair: 'USD/KRW',
            quoteTime: now,
            providerPriority: usdKrwSourcePriority(),
            freshnessThresholdSeconds:
              getProviderFreshnessThresholdsSeconds().fxUsdKrwQuote,
            selectionResult: 'REJECTED',
          },
        });
        this.throwApiError(
          HttpStatus.SERVICE_UNAVAILABLE,
          'FX_RATE_UNAVAILABLE',
          'FX rate is unavailable',
        );
      }

      if (
        rateSnapshot.sourceType !== FxRateSourceType.provider_api &&
        now.getTime() - rateSnapshot.effectiveAt.getTime() >
          FX_RATE_STALE_THRESHOLD_MS
      ) {
        setAdminDiagnosticContext({
          failureStage: 'quote_rate_freshness_validation',
          entities: {
            tradingAccountId,
            snapshotId: rateSnapshot.id,
          },
          evidence: {
            pair: 'USD/KRW',
            sourceType: rateSnapshot.sourceType,
            sourceName: rateSnapshot.sourceName,
            effectiveAt: rateSnapshot.effectiveAt,
            capturedAt: rateSnapshot.capturedAt,
            quoteTime: now,
            freshnessAgeSeconds: Math.max(
              0,
              Math.floor(
                (now.getTime() - rateSnapshot.effectiveAt.getTime()) / 1000,
              ),
            ),
            allowedFreshnessSeconds: FX_RATE_STALE_THRESHOLD_MS / 1000,
            fallbackUsed: rateSnapshot.sourceDecision.fallbackUsed,
            selectionResult: 'REJECTED',
            rejectedReason: 'manual_fallback_effective_at_stale',
          },
        });
        this.throwApiError(
          HttpStatus.SERVICE_UNAVAILABLE,
          'FX_RATE_STALE',
          'FX rate is stale',
        );
      }

      const appliedRate = rateSnapshot.rate;
      const grossTargetAmount =
        request.fromCurrency === CurrencyCode.KRW
          ? request.sourceAmount.div(appliedRate)
          : request.sourceAmount.mul(appliedRate);
      const feeAmount = grossTargetAmount.mul(feeRate);
      const netTargetAmount = grossTargetAmount.sub(feeAmount);
      const feeCurrency =
        request.fromCurrency === CurrencyCode.KRW
          ? CurrencyCode.USD
          : CurrencyCode.KRW;
      const expiresAt = buildQuoteExpiresAt(now);
      const maxChangeBps = resolveDefaultMaxChangeBps({
        quoteType: 'fx',
        baseCurrency: CurrencyCode.USD,
        quoteCurrency: CurrencyCode.KRW,
      });
      const rateSource = presentSourceDecision(rateSnapshot.sourceDecision);
      const requestHash =
        mode === TradingAccountMode.general ||
        mode === TradingAccountMode.beginner
          ? computeGeneralFxQuoteRequestHash({
              userId,
              tradingAccountId,
              fromCurrency: request.fromCurrency,
              toCurrency: request.toCurrency,
              sourceAmount: request.sourceAmount,
            })
          : computeFxQuoteRequestHash({
              userId,
              seasonParticipantId: input.seasonParticipantId!,
              fromCurrency: request.fromCurrency,
              toCurrency: request.toCurrency,
              sourceAmount: request.sourceAmount,
            });
      const durableQuote = await this.prisma.quote.create({
        data: {
          userId,
          tradingAccountId,
          quoteType: QuoteType.fx,
          status: QuoteStatus.active,
          fromCurrency: request.fromCurrency,
          toCurrency: request.toCurrency,
          sourceAmount: this.formatDecimal(request.sourceAmount, 8),
          targetAmount: this.formatDecimal(netTargetAmount, 8),
          ...(input.transferRoute
            ? {
                quotedGrossAmount: this.formatDecimal(grossTargetAmount, 8),
                quotedFeeAmount: this.formatDecimal(feeAmount, 8),
                walletTransferQuote: { create: input.transferRoute },
              }
            : {}),
          quotedRate: this.formatDecimal(appliedRate, 8),
          quotedFeeRate: this.formatDecimal(feeRate, 6),
          fxRateSnapshotId: rateSnapshot.id,
          fxRateSourceJson: rateSource as unknown as Prisma.InputJsonValue,
          maxChangeBps: maxChangeBps.toFixed(4),
          expiresAt,
          requestHash,
        },
        select: {
          id: true,
        },
      });

      return {
        success: true,
        data: {
          quoteId: durableQuote.id,
          fromCurrency: request.fromCurrency,
          toCurrency: request.toCurrency,
          sourceAmount: this.formatDecimal(request.sourceAmount, 8),
          appliedRate: this.formatDecimal(appliedRate, 8),
          grossTargetAmount: this.formatDecimal(grossTargetAmount, 8),
          feeRate: this.formatDecimal(feeRate, 6),
          feeAmount: this.formatDecimal(feeAmount, 8),
          feeCurrency,
          netTargetAmount: this.formatDecimal(netTargetAmount, 8),
          expiresAt: expiresAt.toISOString(),
          maxChangeBps: maxChangeBps.toFixed(4),
          rateCapturedAt: rateSnapshot.capturedAt.toISOString(),
          rateEffectiveAt: rateSnapshot.effectiveAt.toISOString(),
          rateSource,
        },
      };
    }
  }

  /** Provider work only. Both standalone and composite call this before money locks. */
  async prepareExecuteProvider(): Promise<void> {
    const eligibility = resolveFxProviderEligibility({
      workflow: 'fx_execute',
      baseCurrency: CurrencyCode.USD,
      quoteCurrency: CurrencyCode.KRW,
    });
    if (eligibility.eligible) {
      await this.selectFreshProviderUsdKrwSnapshot({
        workflow: 'fx_execute',
        now: new Date(),
        freshnessThresholdSeconds: eligibility.freshnessThresholdSeconds,
        expectedSourceNames: eligibility.sourceNames,
        take: FX_EXECUTE_SNAPSHOT_CANDIDATE_LIMIT,
      });
    }
  }

  /** One caller-owned lifecycle context/time for the composite's two financial legs. */
  async assertWalletTransferFxEligibility(
    account: OwnedTradingAccount,
    now: Date,
    client: PrismaService | Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    this.assertTradingAccountExchangeable(account);
    if (
      account.mode === TradingAccountMode.general ||
      account.mode === TradingAccountMode.beginner
    ) {
      await this.requireGeneralPerformanceService().assertGeneralAccountReady(
        account,
        client,
      );
    } else {
      if (!account.seasonParticipant)
        throw new Error('Season FX context is missing.');
      this.assertParticipantExchangeableForExecute(account.seasonParticipant);
      this.assertSeasonExchangeableForExecute(
        account.seasonParticipant.season,
        now,
      );
    }
  }

  /** No transaction, lock acquisition, provider I/O or public-command replay here. */
  async executeWalletTransferFxInTransaction(
    tx: Prisma.TransactionClient,
    input: {
      account: OwnedTradingAccount;
      quoteId: string;
      idempotencyKey: string;
      executeNow: Date;
    },
  ): Promise<FxExecuteSuccessResponse> {
    const { account, quoteId, executeNow } = input;
    const durable = await tx.quote.findFirst({
      where: {
        id: quoteId,
        userId: account.userId,
        tradingAccountId: account.id,
      },
    });
    if (!durable) this.throwFxExecuteError(fxExecuteErrorCodes.QUOTE_NOT_FOUND);
    const preflight = preflightFxExecuteRequest(
      {
        quoteId,
        idempotencyKey: input.idempotencyKey,
        fromCurrency: durable.fromCurrency,
        toCurrency: durable.toCurrency,
        sourceAmount: durable.sourceAmount?.toFixed(8),
      },
      account.mode === TradingAccountMode.general ||
        account.mode === TradingAccountMode.beginner
        ? {
            mode: account.mode,
            userId: account.userId,
            tradingAccountId: account.id,
            seasonParticipantId: null,
          }
        : {
            userId: account.userId,
            tradingAccountId: account.id,
            seasonParticipantId: account.seasonParticipant!.id,
          },
    );
    if (!preflight.ok) this.throwFxExecuteError(preflight.errorCode);
    const normalizedRequest = preflight.value;
    const quote = await this.findActiveFxQuoteOrThrow(
      {
        mode: account.mode,
        quoteId,
        userId: account.userId,
        tradingAccountId: account.id,
        normalizedRequest,
        executeNow,
        transferQuote: true,
      },
      tx,
    );
    const sourceWallet = await this.findFxExecuteWalletCandidate(
      account.id,
      normalizedRequest.fromCurrency,
      tx,
    );
    const targetWallet = await this.findFxExecuteWalletCandidate(
      account.id,
      normalizedRequest.toCurrency,
      tx,
    );
    for (const wallet of [sourceWallet, targetWallet]) {
      if (wallet)
        assertCashWalletTradingAccountScope(wallet, {
          tradingAccountId: account.id,
          walletScope: 'securities',
        });
    }
    const providerSnapshot = await this.findProviderFxExecuteSnapshot(
      executeNow,
      tx,
      false,
    );
    const plan = this.buildProviderFxExecutePlan({
      normalizedRequest,
      quote,
      sourceWallet,
      targetWallet,
      providerSnapshot,
      executeNow,
      fxFeeRate: this.resolveQuotedFeeRate(quote, {
        mode: account.mode,
        feeRate:
          account.seasonParticipant?.season.fxFeeRate ?? readGeneralFxFeeRate(),
      }),
    });
    return this.executeFxWritePathInTransaction(tx, {
      normalizedRequest,
      plan,
      executeNow,
      tradingAccountId: account.id,
      mode: account.mode,
      generalAccount:
        account.mode === TradingAccountMode.general ||
        account.mode === TradingAccountMode.beginner
          ? account
          : undefined,
    });
  }

  afterWalletTransferFxCommit(account: OwnedTradingAccount): void {
    if (
      account.mode === TradingAccountMode.season &&
      account.seasonParticipant
    ) {
      this.refreshRankingAfterParticipantChange(
        account.seasonParticipant.season.id,
        account.seasonParticipant.id,
      );
    }
  }

  async execute(
    userId: string | undefined,
    body: FxExecuteRequestBody,
  ): Promise<FxExecuteSkeletonResponse> {
    try {
      if (!userId) {
        this.throwFxExecuteError(fxExecuteErrorCodes.UNAUTHORIZED);
      }

      const basicPreflightResult = preflightFxExecuteRequest(body, {
        userId,
        seasonParticipantId: EXECUTE_SKELETON_PARTICIPANT_CONTEXT,
        tradingAccountId: EXECUTE_SKELETON_ACCOUNT_CONTEXT,
      });

      if (!basicPreflightResult.ok) {
        this.throwFxExecuteError(basicPreflightResult.errorCode);
      }

      const season = await this.findCurrentSeason();

      const participant = await this.prisma.seasonParticipant.findUnique({
        where: {
          seasonId_userId: {
            seasonId: season.id,
            userId,
          },
        },
        select: {
          id: true,
          participantStatus: true,
          tradingAccountId: true,
        },
      });

      if (!participant) {
        this.assertSeasonExchangeableForExecute(season, new Date());
        this.throwFxExecuteError(fxExecuteErrorCodes.SEASON_NOT_JOINED);
      }
      return await this.executeFxForContext({
        userId,
        body,
        season,
        participant,
        // Dual-write guard: a missing account link must never spread onto
        // new financial rows (fail-closed inside executeFxForContext).
        tradingAccountId: participant.tradingAccountId,
      });
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      this.throwFxExecuteError(fxExecuteErrorCodes.INTERNAL_ERROR);
    }
  }

  /**
   * Both modes share post-lock time, quote/repricing, wallet and ledger work.
   * Only authorization differs: season lifecycle locks or the general TWR
   * account fence. Provider refresh always precedes the transaction.
   */
  private async executeFxTradingContext(input: {
    userId: string;
    body: FxExecuteRequestBody;
    context:
      | GeneralFxTradingContext
      | (Omit<SeasonFxTradingContext, 'account'> & { account: { id: string } });
  }): Promise<FxExecuteSkeletonResponse> {
    const { userId, body, context } = input;
    const preflightResult = preflightFxExecuteRequest(
      body,
      context.mode !== TradingAccountMode.season
        ? {
            mode: context.mode,
            userId,
            tradingAccountId: context.account.id,
            seasonParticipantId: null,
          }
        : {
            userId,
            tradingAccountId: context.account.id,
            seasonParticipantId: context.participant.id,
          },
    );
    if (!preflightResult.ok) {
      this.throwFxExecuteError(preflightResult.errorCode);
    }
    const normalizedRequest = preflightResult.value;

    // Committed replay is resolved before mutable account-status checks.
    const committed = await this.findFxExecuteCommandForIdempotency({
      tradingAccountId: context.account.id,
      idempotencyKey: normalizedRequest.idempotencyKey,
    });
    if (committed) {
      return this.returnExistingFxCommandOrThrow({
        body,
        normalizedRequest,
        command: committed,
        feeRate: context.feeRate,
        executeNow: new Date(),
      });
    }

    if (context.mode !== TradingAccountMode.season) {
      this.assertTradingAccountExchangeable(context.account);
      await this.requireGeneralPerformanceService().assertGeneralAccountReady(
        context.account,
      );
      // Before the quote lock, which an entry's reset takes after the account.
      await assertGeneralSeasonEntered(this.prisma, context.account);
    }
    if (context.mode === TradingAccountMode.season) {
      this.assertSeasonExchangeableForExecute(context.season, new Date());
      this.assertParticipantExchangeableForExecute(context.participant);
    }

    // Provider ingestion/network work stays outside the financial transaction.
    // The selected row is re-read for freshness after the account lock.
    await this.prepareExecuteProvider();

    let failedStep = 'fx_execute_transaction_start';
    try {
      let didExecute = false;
      const response = await this.prisma.$transaction(async (tx) => {
        failedStep = 'fx_execute_quote_lock';
        const quoteId = this.parseQuoteId(body.quoteId);
        await tx.$queryRaw`SELECT "id" FROM "quotes" WHERE "id" = ${quoteId} FOR UPDATE`;
        failedStep = 'fx_execute_idempotency_read';
        const racedCommand = await this.findFxExecuteCommandForIdempotency(
          {
            tradingAccountId: context.account.id,
            idempotencyKey: normalizedRequest.idempotencyKey,
          },
          tx,
        );
        if (racedCommand) {
          return this.returnExistingFxCommandOrThrow({
            body,
            normalizedRequest,
            command: racedCommand,
            feeRate: context.feeRate,
            executeNow: new Date(),
          }) as FxExecuteSuccessResponse;
        }

        failedStep = 'fx_execute_account_lock';
        const lockedSeason =
          context.mode === TradingAccountMode.season
            ? await lockSeasonTradingContext(tx, {
                userId,
                seasonParticipantId: context.participant.id,
              })
            : null;
        const lockedAccount =
          context.mode !== TradingAccountMode.season
            ? await this.lockGeneralFxAccountInTransaction(
                tx,
                userId,
                context.account.id,
              )
            : undefined;
        if (lockedAccount) await assertGeneralSeasonEntered(tx, lockedAccount);
        const transactionNow = await this.readTransactionWallClock(tx);
        if (lockedSeason) {
          if (lockedSeason.account.id !== context.account.id) {
            this.throwApiError(
              HttpStatus.INTERNAL_SERVER_ERROR,
              'TRADING_ACCOUNT_SCOPE_MISMATCH',
              'Participant account changed during FX execution.',
            );
          }
          this.assertParticipantExchangeableForExecute(
            lockedSeason.participant,
          );
          this.assertTradingAccountExchangeable(lockedSeason.account);
          this.assertSeasonExchangeableForExecute(
            lockedSeason.season,
            transactionNow,
          );
        }
        failedStep = 'fx_execute_quote_validation';
        const quote = await this.findActiveFxQuoteOrThrow(
          {
            mode: context.mode,
            quoteId,
            userId,
            tradingAccountId: context.account.id,
            normalizedRequest,
            executeNow: transactionNow,
          },
          tx,
        );
        failedStep = 'fx_execute_wallet_and_rate_read';
        const [sourceWallet, targetWallet, providerSnapshot] =
          await Promise.all([
            this.findFxExecuteWalletCandidate(
              context.account.id,
              normalizedRequest.fromCurrency,
              tx,
            ),
            this.findFxExecuteWalletCandidate(
              context.account.id,
              normalizedRequest.toCurrency,
              tx,
            ),
            this.findProviderFxExecuteSnapshot(transactionNow, tx, false),
          ]);

        for (const wallet of [sourceWallet, targetWallet]) {
          if (wallet) {
            assertCashWalletTradingAccountScope(wallet, {
              walletScope: 'securities',
              tradingAccountId: context.account.id,
            });
          }
        }

        failedStep = 'fx_execute_plan_validation';
        const plan = this.buildProviderFxExecutePlan({
          normalizedRequest,
          quote,
          sourceWallet,
          targetWallet,
          fxFeeRate: this.resolveQuotedFeeRate(quote, context),
          providerSnapshot,
          executeNow: transactionNow,
        });

        failedStep = 'fx_execute_financial_write';
        const result = await this.executeFxWritePathInTransaction(tx, {
          normalizedRequest,
          plan,
          executeNow: transactionNow,
          tradingAccountId: context.account.id,
          mode: context.mode,
          generalAccount: lockedAccount,
        });
        failedStep = 'fx_execute_transaction_commit';
        didExecute = true;
        return result;
      });
      if (didExecute && context.season && context.participant) {
        this.refreshRankingAfterParticipantChange(
          context.season.id,
          context.participant.id,
        );
      }
      return response;
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (this.isUniqueConstraintError(error)) {
        const command = await this.findFxExecuteCommandForIdempotency({
          tradingAccountId: context.account.id,
          idempotencyKey: normalizedRequest.idempotencyKey,
        });
        if (command)
          return this.returnExistingFxCommandOrThrow({
            body,
            normalizedRequest,
            command,
            feeRate: context.feeRate,
            executeNow: new Date(),
          });
      }
      this.throwFxExecuteError(fxExecuteErrorCodes.EXECUTE_TRANSACTION_FAILED, {
        cause: error,
        failedStep,
      });
    }
  }

  /**
   * Account-scoped FX execute: same quote/repricing/wallet/ledger core and
   * transaction atomicity for both modes. The path account resolves either
   * the existing season context or a participant-free general context, and
   * idempotency is always scoped per trading account.
   */
  async executeForTradingAccount(
    userId: string | undefined,
    tradingAccountId: string,
    body: FxExecuteRequestBody,
  ): Promise<FxExecuteSkeletonResponse> {
    try {
      if (!userId) {
        this.throwFxExecuteError(fxExecuteErrorCodes.UNAUTHORIZED);
      }

      const basicPreflightResult = preflightFxExecuteRequest(body, {
        userId,
        seasonParticipantId: EXECUTE_SKELETON_PARTICIPANT_CONTEXT,
        tradingAccountId: EXECUTE_SKELETON_ACCOUNT_CONTEXT,
      });

      if (!basicPreflightResult.ok) {
        this.throwFxExecuteError(basicPreflightResult.errorCode);
      }

      const context = await this.resolveTradingAccountFxContext(
        userId,
        tradingAccountId,
      );
      return await this.executeFxTradingContext({ userId, body, context });
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      this.throwFxExecuteError(fxExecuteErrorCodes.INTERNAL_ERROR);
    }
  }

  private async executeFxForContext(input: {
    userId: string;
    body: FxExecuteRequestBody;
    season: ActiveSeasonRecord;
    participant: Pick<FxParticipantRecord, 'id' | 'participantStatus'>;
    tradingAccountId: string | null;
  }): Promise<FxExecuteSkeletonResponse> {
    if (!input.tradingAccountId) {
      this.throwApiError(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'TRADING_ACCOUNT_LINK_INTEGRITY',
        'Participant has no trading account link; run trading-accounts:repair-links.',
      );
    }
    return this.executeFxTradingContext({
      userId: input.userId,
      body: input.body,
      context: {
        mode: TradingAccountMode.season,
        account: { id: input.tradingAccountId },
        season: input.season,
        participant: {
          id: input.participant.id,
          tradingAccountId: input.tradingAccountId,
          participantStatus: input.participant.participantStatus,
        },
        feeRate: input.season.fxFeeRate,
      },
    });
  }

  executePreMutationSkeleton(
    input: FxExecuteOrchestrationInput,
  ): FxExecuteSkeletonResponse {
    return mapFxExecuteOrchestrationDecisionToSkeletonResponse(
      orchestrateFxExecutePreMutation(input),
    );
  }

  private async findCurrentSeason(): Promise<ActiveSeasonRecord> {
    const season = await this.findCurrentSeasonOrNull();
    if (season) {
      return season;
    }

    this.throwApiError(
      HttpStatus.NOT_FOUND,
      'SEASON_NOT_FOUND',
      'Season not found',
    );
  }

  private async findCurrentSeasonOrNull(): Promise<ActiveSeasonRecord | null> {
    for (const status of CURRENT_SEASON_STATUS_PRIORITY) {
      const season = await this.prisma.season.findFirst({
        where: {
          ...publicSeasonWhere(),
          status,
        },
        select: {
          id: true,
          name: true,
          status: true,
          launchKind: true,
          suspendedAt: true,
          tradingCutoffAt: true,
          startAt: true,
          endAt: true,
          fxFeeRate: true,
        },
        orderBy: this.getOrderBy(status),
      });

      if (season) {
        return season;
      }
    }

    return null;
  }

  private async findFxQuoteRateSnapshot(
    quoteAt: Date,
  ): Promise<FxQuoteRateSnapshot> {
    const providerEligibility = resolveFxProviderEligibility({
      workflow: 'fx_quote',
      baseCurrency: CurrencyCode.USD,
      quoteCurrency: CurrencyCode.KRW,
    });
    const providerSelection = providerEligibility.eligible
      ? await this.selectFreshProviderUsdKrwSnapshot({
          workflow: 'fx_quote',
          now: quoteAt,
          freshnessThresholdSeconds:
            providerEligibility.freshnessThresholdSeconds,
          expectedSourceNames: providerEligibility.sourceNames,
          take: 10,
        })
      : {
          state: 'not_selected' as const,
          decision: {
            selectedSourceType: null,
            selectedSourceName: null,
            selectedSnapshotId: null,
            selectedEffectiveAt: null,
            selectedCapturedAt: null,
            fallbackUsed: true,
            fallbackReason: providerEligibility.reason,
            rejectedProviderReason: null,
            freshnessAgeSeconds: null,
          },
        };

    if (providerSelection.state === 'selected') {
      return {
        ...providerSelection.snapshot,
        sourceDecision: providerSelection.decision,
      };
    }

    const fallbackSnapshot = await this.prisma.fxRateSnapshot.findFirst({
      where: {
        baseCurrency: CurrencyCode.USD,
        quoteCurrency: CurrencyCode.KRW,
        sourceType: FxRateSourceType.admin_manual,
        approvedByUserId: {
          not: null,
        },
        effectiveAt: {
          lte: quoteAt,
        },
      },
      orderBy: [
        { effectiveAt: 'desc' },
        { capturedAt: 'desc' },
        { createdAt: 'desc' },
      ],
      select: {
        id: true,
        rate: true,
        sourceType: true,
        sourceName: true,
        capturedAt: true,
        effectiveAt: true,
      },
    });

    const failureEvidence = (reason?: string) => ({
      ...('failureEvidence' in providerSelection
        ? providerSelection.failureEvidence
        : {
            workflow: 'fx_quote',
            evaluationAt: quoteAt,
            eligibilityReason: providerSelection.decision.fallbackReason,
          }),
      manualFallback: describeManualFallback({
        snapshot: fallbackSnapshot,
        evaluationAt: quoteAt,
        reason,
        queryChecks: [
          'source_type_admin_manual',
          'approved',
          'effective_at_lte_evaluation',
        ],
        freshnessThresholdSeconds: FX_RATE_STALE_THRESHOLD_MS / 1000,
        positiveValue: fallbackSnapshot
          ? isPositiveDecimal(fallbackSnapshot.rate)
          : undefined,
      }),
    });

    if (!fallbackSnapshot) {
      setAdminDiagnosticContext({
        failureStage: 'quote_rate_selection',
        evidence: failureEvidence(),
        nextInvestigation: [
          'backend/src/fx/fx.service.ts',
          'backend/src/providers/source-eligibility.policy.ts',
        ],
      });
      this.throwApiError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'FX_RATE_UNAVAILABLE',
        'FX rate is unavailable',
      );
    }

    if (
      fallbackSnapshot.sourceType !== FxRateSourceType.provider_api &&
      quoteAt.getTime() - fallbackSnapshot.effectiveAt.getTime() >
        FX_RATE_STALE_THRESHOLD_MS
    ) {
      setAdminDiagnosticContext({
        evidence: failureEvidence('effective_at_stale'),
      });
    }

    return {
      ...fallbackSnapshot,
      sourceDecision: buildAdminManualFallbackDecision({
        selectedSnapshotId: fallbackSnapshot.id,
        selectedSourceName: fallbackSnapshot.sourceName,
        selectedEffectiveAt: fallbackSnapshot.effectiveAt,
        selectedCapturedAt: fallbackSnapshot.capturedAt,
        providerDecision: providerSelection.decision,
      }),
    };
  }

  private async findActiveFxQuoteOrThrow(
    input: {
      mode: TradingAccountMode;
      quoteId: string;
      userId: string;
      tradingAccountId: string;
      normalizedRequest: NormalizedFxExecuteRequest;
      executeNow: Date;
      transferQuote?: boolean;
    },
    client: PrismaService | Prisma.TransactionClient = this.prisma,
  ): Promise<FxExecuteQuoteRecord> {
    const quote = await client.quote.findFirst({
      where: {
        id: input.quoteId,
        userId: input.userId,
        quoteType: QuoteType.fx,
      },
      select: {
        id: true,
        tradingAccountId: true,
        status: true,
        fromCurrency: true,
        toCurrency: true,
        sourceAmount: true,
        quotedRate: true,
        quotedFeeRate: true,
        maxChangeBps: true,
        expiresAt: true,
        requestHash: true,
        walletTransferQuote: { select: { quoteId: true } },
      },
    });

    if (!quote) {
      this.throwFxExecuteError(fxExecuteErrorCodes.QUOTE_NOT_FOUND);
    }

    // A routed quote is one composite intent; standalone FX cannot consume one leg.
    if (!!quote.walletTransferQuote !== !!input.transferQuote) {
      this.throwFxExecuteError(fxExecuteErrorCodes.QUOTE_MISMATCH);
    }

    // Account isolation: a quote minted for a different trading account is
    // never executable here, even for the same user.
    if (quote.tradingAccountId !== input.tradingAccountId) {
      this.throwFxExecuteError(fxExecuteErrorCodes.QUOTE_MISMATCH);
    }

    if (quote.status !== QuoteStatus.active) {
      this.throwFxExecuteError(fxExecuteErrorCodes.QUOTE_NOT_ACTIVE);
    }

    if (input.executeNow.getTime() > quote.expiresAt.getTime()) {
      await client.quote.updateMany({
        where: {
          id: quote.id,
          status: QuoteStatus.active,
        },
        data: {
          status: QuoteStatus.expired,
        },
      });
      setAdminDiagnosticContext({
        failureStage: 'quote_expiry_validation',
        entities: {
          tradingAccountId: input.tradingAccountId,
          quoteId: quote.id,
        },
        evidence: {
          quoteStatus: quote.status,
          quoteExpiresAt: quote.expiresAt,
          executionTime: input.executeNow,
          quotedRate: quote.quotedRate?.toFixed(8),
          maxChangeBps: quote.maxChangeBps.toFixed(4),
          selectionResult: 'REJECTED',
          rejectedReason: 'execution_after_quote_expiry',
          normalCriteria: 'executionTime must be on or before quoteExpiresAt.',
        },
      });
      recordAdminDiagnosticEvent(
        'warn',
        'FX_QUOTE_EXPIRED',
        `FX quote ${quote.id} expired before execution.`,
        { quoteExpiresAt: quote.expiresAt, executionTime: input.executeNow },
      );
      this.throwFxExecuteError(fxExecuteErrorCodes.QUOTE_EXPIRED);
    }

    const requestHash =
      input.mode === TradingAccountMode.general ||
      input.mode === TradingAccountMode.beginner
        ? computeGeneralFxQuoteRequestHash({
            userId: input.userId,
            tradingAccountId: input.tradingAccountId,
            fromCurrency: input.normalizedRequest.fromCurrency,
            toCurrency: input.normalizedRequest.toCurrency,
            sourceAmount: input.normalizedRequest.sourceAmount,
          })
        : computeFxQuoteRequestHash({
            userId: input.userId,
            seasonParticipantId: input.normalizedRequest.seasonParticipantId!,
            fromCurrency: input.normalizedRequest.fromCurrency,
            toCurrency: input.normalizedRequest.toCurrency,
            sourceAmount: input.normalizedRequest.sourceAmount,
          });

    if (
      quote.fromCurrency !== input.normalizedRequest.fromCurrency ||
      quote.toCurrency !== input.normalizedRequest.toCurrency ||
      !quote.sourceAmount ||
      this.formatDecimal(quote.sourceAmount, 8) !==
        input.normalizedRequest.sourceAmount ||
      quote.requestHash !== requestHash ||
      !quote.quotedRate
    ) {
      this.throwFxExecuteError(fxExecuteErrorCodes.QUOTE_MISMATCH);
    }

    return quote;
  }

  private async assertQuoteSourceWalletBalance(input: {
    tradingAccountId: string;
    fromCurrency: CurrencyCode;
    sourceAmount: Prisma.Decimal;
    transferSourceWalletId?: string;
  }): Promise<void> {
    const wallet = await this.prisma.cashWallet.findUnique({
      where: input.transferSourceWalletId
        ? {
            id: input.transferSourceWalletId,
            tradingAccountId: input.tradingAccountId,
            currencyCode: input.fromCurrency,
          }
        : {
            tradingAccountId_walletScope_currencyCode: {
              walletScope: 'securities',
              tradingAccountId: input.tradingAccountId,
              currencyCode: input.fromCurrency,
            },
          },
      select: {
        walletScope: true,
        id: true,
        tradingAccountId: true,
        balanceAmount: true,
        reservedAmount: true,
      },
    });

    // Scope before balance: an unscoped/mis-scoped wallet must never be the
    // balance basis of a quote (500 repair-required/mismatch, not 409).
    if (wallet) {
      assertCashWalletTradingAccountScope(wallet, {
        walletScope: input.transferSourceWalletId
          ? wallet.walletScope
          : 'securities',
        tradingAccountId: input.tradingAccountId,
      });
    }

    if (
      !wallet ||
      this.toDecimal(wallet.balanceAmount)
        .sub(this.toDecimal(wallet.reservedAmount ?? '0'))
        .lt(input.sourceAmount)
    ) {
      this.throwApiError(
        HttpStatus.CONFLICT,
        'INSUFFICIENT_BALANCE',
        'Cash wallet balance is insufficient.',
      );
    }
  }

  private async findProviderFxExecuteSnapshot(
    executeNow: Date,
    client: PrismaService | Prisma.TransactionClient = this.prisma,
    allowRefresh = true,
  ): Promise<FxExecuteRateSnapshot> {
    const providerEligibility = resolveFxProviderEligibility({
      workflow: 'fx_execute',
      baseCurrency: CurrencyCode.USD,
      quoteCurrency: CurrencyCode.KRW,
    });
    if (!providerEligibility.eligible) {
      setAdminDiagnosticContext({
        failureStage: 'execution_rate_selection',
        evidence: buildSelectionFailureEvidence({
          workflow: 'fx_execute',
          evaluationAt: executeNow,
          eligibility: providerEligibility,
          candidates: [],
          selection: null,
          isPositiveValue: () => false,
          manualFallback: {
            lookupPerformed: false,
            result: 'not_allowed',
            reason: 'provider_only_workflow',
          },
        }),
      });
      this.throwFxExecuteError(fxExecuteErrorCodes.PROVIDER_RATE_UNAVAILABLE);
    }
    const selection = await this.selectFreshProviderUsdKrwSnapshot({
      workflow: 'fx_execute',
      now: executeNow,
      freshnessThresholdSeconds: providerEligibility.freshnessThresholdSeconds,
      expectedSourceNames: providerEligibility.sourceNames,
      take: FX_EXECUTE_SNAPSHOT_CANDIDATE_LIMIT,
      client,
      allowRefresh,
    });

    if (selection.state === 'selected') {
      return {
        ...selection.snapshot,
        sourceDecision: selection.decision,
      };
    }

    setAdminDiagnosticContext({
      failureStage: 'execution_rate_selection',
      evidence: {
        ...selection.failureEvidence,
        manualFallback: {
          lookupPerformed: false,
          result: 'not_allowed',
          reason: 'provider_only_workflow',
        },
        selectionMode: allowRefresh ? 'refresh_allowed' : 'transaction_db_only',
      },
      nextInvestigation: [
        'backend/src/fx/fx.service.ts',
        'backend/src/providers/source-eligibility.policy.ts',
      ],
    });
    recordAdminDiagnosticEvent(
      'warn',
      'FX_EXECUTION_RATE_REJECTED',
      'No eligible provider rate was selected for FX execution.',
      { rejectedReason: selection.decision.rejectedProviderReason },
    );

    if (isStaleUsdKrwReason(selection.decision.rejectedProviderReason)) {
      this.throwFxExecuteError(fxExecuteErrorCodes.PROVIDER_RATE_STALE);
    }

    this.throwFxExecuteError(fxExecuteErrorCodes.PROVIDER_RATE_UNAVAILABLE);
  }

  private async selectFreshProviderUsdKrwSnapshot(input: {
    workflow: 'fx_quote' | 'fx_execute';
    now: Date;
    freshnessThresholdSeconds: number;
    expectedSourceNames: readonly string[];
    take: number;
    client?: PrismaService | Prisma.TransactionClient;
    allowRefresh?: boolean;
  }) {
    const client = input.client ?? this.prisma;
    let candidates = await this.findProviderUsdKrwSnapshotCandidates(
      input.take,
      input.now,
      client,
      input.expectedSourceNames,
    );
    let selectionNow = input.now;
    let selection = selectUsdKrwProviderSnapshot({
      workflow: input.workflow,
      candidates,
      expectedSourceNames: input.expectedSourceNames,
      now: selectionNow,
      freshnessThresholdSeconds: input.freshnessThresholdSeconds,
      isPositiveValue: (candidate) => isPositiveDecimal(candidate.rate),
    });

    if (selection.state !== 'selected' && input.allowRefresh !== false) {
      const preparation = await this.usdKrwRefreshService?.prepare(
        input.workflow,
        input.now,
      );

      if (preparation) {
        selectionNow = new Date();
        candidates = await this.findProviderUsdKrwSnapshotCandidates(
          input.take,
          selectionNow,
          client,
          input.expectedSourceNames,
        );
        selection = selectUsdKrwProviderSnapshot({
          workflow: input.workflow,
          candidates,
          expectedSourceNames: input.expectedSourceNames,
          now: selectionNow,
          freshnessThresholdSeconds: input.freshnessThresholdSeconds,
          isPositiveValue: (candidate) => isPositiveDecimal(candidate.rate),
        });
      }
    }

    if (selection.state === 'selected') return selection;
    return {
      ...selection,
      failureEvidence: buildSelectionFailureEvidence({
        workflow: input.workflow,
        evaluationAt: selectionNow,
        eligibility: {
          eligible: true,
          sourceNames: input.expectedSourceNames,
          freshnessThresholdSeconds: input.freshnessThresholdSeconds,
        },
        candidates,
        selection,
        isPositiveValue: (candidate) => isPositiveDecimal(candidate.rate),
        manualFallback: { lookupPerformed: false, result: 'not_evaluated' },
      }),
    };
  }

  private findProviderUsdKrwSnapshotCandidates(
    take: number,
    at: Date,
    client: PrismaService | Prisma.TransactionClient = this.prisma,
    sourceNames: readonly string[] = usdKrwSourcePriority(),
  ) {
    return findUsdKrwProviderSnapshotCandidates(client, {
      sourceNames,
      take,
      at,
    });
  }

  private async findCurrentUsdKrwRateSnapshot(now: Date): Promise<{
    snapshot: FxProviderRateSnapshot | null;
    failureEvidence?: Record<string, unknown>;
  }> {
    const providerCandidates = await this.findProviderUsdKrwSnapshotCandidates(
      20,
      now,
    );
    const freshnessThresholdSeconds =
      getProviderFreshnessThresholdsSeconds().fxUsdKrwDisplay;
    const providerSelection = selectUsdKrwProviderSnapshot({
      workflow: 'fx_current',
      candidates: providerCandidates,
      expectedSourceNames: usdKrwSourcePriority(),
      now,
      freshnessThresholdSeconds,
      isPositiveValue: (candidate) => isPositiveDecimal(candidate.rate),
    });

    if (providerSelection.state === 'selected') {
      return { snapshot: providerSelection.snapshot };
    }

    const snapshot = await this.prisma.fxRateSnapshot.findFirst({
      where: {
        baseCurrency: CurrencyCode.USD,
        quoteCurrency: CurrencyCode.KRW,
        sourceType: FxRateSourceType.admin_manual,
        rate: {
          gt: 0,
        },
        approvedByUserId: {
          not: null,
        },
        effectiveAt: {
          lte: now,
        },
        capturedAt: {
          lte: now,
        },
      },
      orderBy: [
        { effectiveAt: 'desc' },
        { capturedAt: 'desc' },
        { createdAt: 'desc' },
      ],
      select: {
        id: true,
        rate: true,
        sourceType: true,
        sourceName: true,
        effectiveAt: true,
        capturedAt: true,
      },
    });
    return {
      snapshot,
      ...(!snapshot
        ? {
            failureEvidence: buildSelectionFailureEvidence({
              workflow: 'fx_current',
              evaluationAt: now,
              eligibility: {
                eligible: true,
                sourceNames: usdKrwSourcePriority(),
                freshnessThresholdSeconds,
              },
              candidates: providerCandidates,
              selection: providerSelection,
              isPositiveValue: (candidate) => isPositiveDecimal(candidate.rate),
              manualFallback: describeManualFallback({
                snapshot: null,
                evaluationAt: now,
                queryChecks: [
                  'source_type_admin_manual',
                  'approved',
                  'positive_value',
                  'effective_at_lte_evaluation',
                  'captured_at_lte_evaluation',
                ],
              }),
            }),
          }
        : {}),
    };
  }

  private resolveProviderPriority(sourceName: string | null): number | null {
    const priorityIndex = usdKrwSourcePriority().findIndex(
      (item) => item === sourceName,
    );

    return priorityIndex === -1 ? null : priorityIndex + 1;
  }

  private buildProviderFxExecutePlan(input: {
    normalizedRequest: NormalizedFxExecuteRequest;
    quote: FxExecuteQuoteRecord;
    sourceWallet: FxExecuteWalletCandidate | null;
    targetWallet: FxExecuteWalletCandidate | null;
    fxFeeRate: string;
    providerSnapshot: FxExecuteRateSnapshot;
    executeNow: Date;
  }): ProviderFxExecutePlan {
    const {
      normalizedRequest,
      quote,
      sourceWallet,
      targetWallet,
      fxFeeRate,
      providerSnapshot,
    } = input;

    if (
      !sourceWallet ||
      sourceWallet.currencyCode !== normalizedRequest.fromCurrency
    ) {
      this.throwFxExecuteError(fxExecuteErrorCodes.SOURCE_WALLET_NOT_FOUND);
    }

    if (
      !targetWallet ||
      targetWallet.currencyCode !== normalizedRequest.toCurrency
    ) {
      this.throwFxExecuteError(fxExecuteErrorCodes.TARGET_WALLET_NOT_FOUND);
    }

    if (providerSnapshot.sourceType !== FxRateSourceType.provider_api) {
      this.throwFxExecuteError(fxExecuteErrorCodes.EXECUTION_PROVIDER_REQUIRED);
    }

    const quotedRate = quote.quotedRate;
    if (!quotedRate) {
      this.throwFxExecuteError(fxExecuteErrorCodes.QUOTE_MISMATCH);
    }

    const executeRate = providerSnapshot.rate;
    const rateChangeBps = calculateChangeBps(quotedRate, executeRate);
    if (rateChangeBps.gt(quote.maxChangeBps)) {
      setAdminDiagnosticContext({
        failureStage: 'execute_rate_change_validation',
        entities: {
          quoteId: quote.id,
          snapshotId: providerSnapshot.id,
        },
        evidence: {
          quotedRate: quotedRate.toFixed(8),
          executeRate: executeRate.toFixed(8),
          actualChangeBps: rateChangeBps.toFixed(4),
          allowedMaxChangeBps: quote.maxChangeBps.toFixed(4),
          executionTime: input.executeNow,
          source: providerSnapshot.sourceDecision,
          selectionResult: 'REJECTED',
          rejectedReason: 'max_change_exceeded',
        },
      });
      this.throwFxExecuteError(
        fxExecuteErrorCodes.RATE_CHANGED_REQUOTE_REQUIRED,
      );
    }

    const sourceAmount = new Prisma.Decimal(normalizedRequest.sourceAmount);
    // Spendable cash is the AVAILABLE balance: reserved cash belongs to
    // submitted limit-buy orders and must never fund an FX conversion.
    const sourceWalletAvailable = this.toDecimal(
      sourceWallet.balanceAmount,
    ).sub(this.toDecimal(sourceWallet.reservedAmount ?? '0'));
    if (sourceWalletAvailable.lt(sourceAmount)) {
      this.throwFxExecuteError(fxExecuteErrorCodes.INSUFFICIENT_BALANCE);
    }

    const grossTargetAmount =
      normalizedRequest.fromCurrency === CurrencyCode.KRW
        ? sourceAmount.div(executeRate)
        : sourceAmount.mul(executeRate);
    const feeRate = new Prisma.Decimal(fxFeeRate);
    const feeAmount = grossTargetAmount.mul(feeRate);
    const netTargetAmount = grossTargetAmount.sub(feeAmount);
    const feeCurrency = normalizedRequest.toCurrency;
    const rateSource = presentSourceDecision(providerSnapshot.sourceDecision);

    return {
      userId: normalizedRequest.userId,
      seasonParticipantId: normalizedRequest.seasonParticipantId,
      fromCurrency: normalizedRequest.fromCurrency,
      toCurrency: normalizedRequest.toCurrency,
      sourceWalletId: sourceWallet.id,
      targetWalletId: targetWallet.id,
      sourceAmount: this.formatDecimal(sourceAmount, 8),
      grossTargetAmount: this.formatDecimal(grossTargetAmount, 8),
      feeRate: this.formatDecimal(feeRate, 6),
      feeAmount: this.formatDecimal(feeAmount, 8),
      feeCurrency,
      appliedRate: this.formatDecimal(executeRate, 8),
      netTargetAmount: this.formatDecimal(netTargetAmount, 8),
      targetCreditAmount: this.formatDecimal(netTargetAmount, 8),
      sourceDebitAmount: this.formatDecimal(sourceAmount, 8),
      fxRateSnapshotId: providerSnapshot.id,
      rateCapturedAt: providerSnapshot.capturedAt,
      rateEffectiveAt: providerSnapshot.effectiveAt,
      requestHash: normalizedRequest.requestHash,
      idempotencyKey: normalizedRequest.idempotencyKey,
      quoteId: quote.id,
      quotedRate: this.formatDecimal(quotedRate, 8),
      executeRate: this.formatDecimal(executeRate, 8),
      rateChangeBps: this.formatDecimal(rateChangeBps, 4),
      rateSource,
      quoteRequestHash: quote.requestHash,
    };
  }

  private getOrderBy(
    status: SeasonStatus,
  ): Prisma.SeasonFindFirstArgs['orderBy'] {
    switch (status) {
      case SeasonStatus.upcoming:
        return [{ startAt: 'asc' }, { createdAt: 'asc' }];
      case SeasonStatus.ended:
      case SeasonStatus.settled:
        return [{ endAt: 'desc' }, { createdAt: 'desc' }];
      case SeasonStatus.active:
      default:
        return [{ startAt: 'desc' }, { createdAt: 'desc' }];
    }
  }

  private validateCurrentRateQuery(query: FxCurrentRateQuery) {
    const baseCurrency = this.parseCurrentRateCurrency(
      query.baseCurrency,
      CurrencyCode.USD,
    );
    const quoteCurrency = this.parseCurrentRateCurrency(
      query.quoteCurrency,
      CurrencyCode.KRW,
    );

    if (
      baseCurrency !== CurrencyCode.USD ||
      quoteCurrency !== CurrencyCode.KRW
    ) {
      this.throwApiError(
        HttpStatus.BAD_REQUEST,
        'UNSUPPORTED_FX_PAIR',
        'Only USD/KRW is supported.',
      );
    }

    return {
      baseCurrency,
      quoteCurrency,
      refresh: this.parseRefreshQuery(query.refresh),
    };
  }

  private parseCurrentRateCurrency(
    value: unknown,
    defaultValue: CurrencyCode,
  ): CurrencyCode | null {
    if (value === undefined || value === null || value === '') {
      return defaultValue;
    }

    if (typeof value !== 'string') {
      return null;
    }

    const normalized = value.trim().toUpperCase();
    if (normalized === CurrencyCode.USD) {
      return CurrencyCode.USD;
    }

    if (normalized === CurrencyCode.KRW) {
      return CurrencyCode.KRW;
    }

    return null;
  }

  private parseRefreshQuery(value: unknown): boolean {
    if (value === undefined || value === null || value === '') {
      return false;
    }

    if (value === true || value === 'true' || value === '1') {
      return true;
    }

    if (value === false || value === 'false' || value === '0') {
      return false;
    }

    this.throwApiError(
      HttpStatus.BAD_REQUEST,
      'INVALID_REFRESH',
      'refresh must be true or false',
    );
  }

  private validateQuoteRequest(body: FxQuoteRequestBody) {
    const fromCurrency = this.parseCurrency(body.fromCurrency);
    const toCurrency = this.parseCurrency(body.toCurrency);

    if (!fromCurrency || !toCurrency || fromCurrency === toCurrency) {
      this.throwApiError(
        HttpStatus.BAD_REQUEST,
        'INVALID_CURRENCY_PAIR',
        'Invalid currency pair',
      );
    }

    const sourceAmount = this.parsePositiveDecimal(body.sourceAmount);

    return {
      fromCurrency,
      toCurrency,
      sourceAmount,
    };
  }

  private parseCurrency(value: unknown): CurrencyCode | null {
    if (value === CurrencyCode.KRW || value === CurrencyCode.USD) {
      return value;
    }

    return null;
  }

  private parseQuoteId(value: unknown): string {
    if (typeof value !== 'string' || value.trim() === '') {
      this.throwFxExecuteError(fxExecuteErrorCodes.QUOTE_REQUIRED);
    }

    return value.trim();
  }

  private parsePositiveDecimal(value: unknown): Prisma.Decimal {
    if (typeof value !== 'string' || value.trim() === '') {
      this.throwApiError(
        HttpStatus.BAD_REQUEST,
        'INVALID_AMOUNT',
        'Invalid amount',
      );
    }

    try {
      const decimal = new Prisma.Decimal(value);

      if (!decimal.isFinite() || decimal.lte(0)) {
        this.throwApiError(
          HttpStatus.BAD_REQUEST,
          'INVALID_AMOUNT',
          'Invalid amount',
        );
      }

      return decimal;
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      this.throwApiError(
        HttpStatus.BAD_REQUEST,
        'INVALID_AMOUNT',
        'Invalid amount',
      );
    }
  }

  private formatDecimal(value: Prisma.Decimal, scale: number) {
    return value.toFixed(scale);
  }

  private parseFxExchangesQuery(
    query: FxExchangesQuery,
  ): ParsedFxExchangesQuery {
    return {
      limit: this.parseLimit(query.limit),
      offset: this.parseOffset(query.offset),
    };
  }

  private parseLimit(value: string | undefined): number {
    if (value === undefined) {
      return DEFAULT_LIMIT;
    }

    const limit = this.parseNonNegativeInteger(value, 'INVALID_LIMIT', 'limit');
    if (limit < 1) {
      this.throwApiError(
        HttpStatus.BAD_REQUEST,
        'INVALID_LIMIT',
        'limit must be greater than 0.',
      );
    }

    return Math.min(limit, MAX_LIMIT);
  }

  private parseOffset(value: string | undefined): number {
    if (value === undefined) {
      return 0;
    }

    return this.parseNonNegativeInteger(value, 'INVALID_OFFSET', 'offset');
  }

  private parseNonNegativeInteger(
    value: string,
    code: string,
    fieldName: string,
  ): number {
    if (!/^\d+$/.test(value.trim())) {
      this.throwApiError(
        HttpStatus.BAD_REQUEST,
        code,
        `${fieldName} must be a non-negative integer.`,
      );
    }

    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed)) {
      this.throwApiError(
        HttpStatus.BAD_REQUEST,
        code,
        `${fieldName} must be a safe integer.`,
      );
    }

    return parsed;
  }

  private emptyExchangesResponse(input: {
    state: FxExchangesResponse['data']['state'];
    season: ActiveSeasonRecord | null;
    participant: FxParticipantRecord | null;
    query: ParsedFxExchangesQuery;
    reason: string;
    message: string;
  }): FxExchangesResponse {
    return {
      success: true,
      data: {
        state: input.state,
        season: input.season ? this.formatSeason(input.season) : null,
        participant: input.participant
          ? this.formatParticipant(input.participant)
          : null,
        exchanges: [],
        pagination: this.pagination(input.query, 0, 0),
        reason: input.reason,
        message: input.message,
      },
    };
  }

  private formatSeason(season: ActiveSeasonRecord) {
    return {
      id: season.id,
      name: season.name,
      ...seasonDisplayFields(season),
      status: season.status,
      startAt: season.startAt.toISOString(),
      endAt: season.endAt.toISOString(),
    };
  }

  private formatParticipant(participant: FxParticipantRecord) {
    return {
      id: participant.id,
      status: participant.participantStatus,
      joinedAt: participant.joinedAt.toISOString(),
    };
  }

  private pagination(
    query: ParsedFxExchangesQuery,
    total: number,
    returned: number,
  ) {
    return buildPagination({
      limit: query.limit,
      offset: query.offset,
      total,
      returned,
    });
  }

  private formatSnapshotSource(
    snapshot: {
      id: string;
      sourceType: FxRateSourceType;
      sourceName: string | null;
      effectiveAt: Date;
      capturedAt: Date;
    } | null,
  ): PublicSourceMetadata | null {
    if (!snapshot) {
      return null;
    }

    return {
      sourceType:
        snapshot.sourceType === FxRateSourceType.provider_api ||
        snapshot.sourceType === FxRateSourceType.admin_manual
          ? snapshot.sourceType
          : null,
      sourceName: snapshot.sourceName,
      snapshotId: snapshot.id,
      effectiveAt: snapshot.effectiveAt.toISOString(),
      capturedAt: snapshot.capturedAt.toISOString(),
      fallbackUsed: false,
      fallbackReason: null,
      rejectedProviderReason: null,
      freshnessAgeSeconds: null,
    };
  }

  private assertSeasonExchangeableForQuote(
    season: ActiveSeasonRecord,
    now: Date,
  ) {
    try {
      assertSeasonExchangeable(season, now);
    } catch (error) {
      if (error instanceof SeasonLifecycleError) {
        this.throwApiError(HttpStatus.CONFLICT, error.code, error.message);
      }

      throw error;
    }
  }

  private assertSeasonExchangeableForExecute(
    season: Pick<ActiveSeasonRecord, 'status' | 'startAt' | 'endAt'>,
    now: Date,
  ) {
    try {
      assertSeasonExchangeable(season, now);
    } catch (error) {
      if (error instanceof SeasonLifecycleError) {
        this.throwFxExecuteError(error.code as FxExecuteErrorCode);
      }

      throw error;
    }
  }

  private assertParticipantExchangeableForQuote(
    participant: Pick<FxParticipantRecord, 'participantStatus'>,
  ) {
    if (participant.participantStatus === ParticipantStatus.excluded) {
      this.throwApiError(
        HttpStatus.FORBIDDEN,
        'PARTICIPANT_EXCLUDED',
        'Season participant is excluded from FX.',
      );
    }

    if (participant.participantStatus !== ParticipantStatus.active) {
      this.throwApiError(
        HttpStatus.CONFLICT,
        'PARTICIPANT_NOT_ACTIVE',
        'Season participant is not active.',
      );
    }
  }

  private assertParticipantExchangeableForExecute(
    participant: Pick<FxParticipantRecord, 'participantStatus'>,
  ) {
    if (participant.participantStatus === ParticipantStatus.excluded) {
      this.throwFxExecuteError(fxExecuteErrorCodes.PARTICIPANT_EXCLUDED);
    }

    if (participant.participantStatus !== ParticipantStatus.active) {
      this.throwFxExecuteError(fxExecuteErrorCodes.PARTICIPANT_NOT_ACTIVE);
    }
  }

  /** Account-scoped idempotency lookup for both backfilled history and new requests. */
  private async findFxExecuteCommandForIdempotency(
    input: {
      tradingAccountId: string;
      idempotencyKey: string;
    },
    client: PrismaService | Prisma.TransactionClient = this.prisma,
  ): Promise<FxExecuteCommandCandidate | null> {
    return this.findFxExecuteCommandCandidateByAccount(
      input.tradingAccountId,
      input.idempotencyKey,
      client,
    );
  }

  private toFxExecuteCommandStatus(
    status: string,
  ): FxExecuteCommandCandidate['status'] {
    switch (status) {
      case FxExecuteRequestStatus.pending:
        return 'pending';
      case FxExecuteRequestStatus.succeeded:
        return 'succeeded';
      case FxExecuteRequestStatus.failed:
        return 'failed';
      default:
        return status as FxExecuteCommandCandidate['status'];
    }
  }

  private async findFxExecuteCommandCandidateByAccount(
    tradingAccountId: string,
    idempotencyKey: string,
    client: PrismaService | Prisma.TransactionClient = this.prisma,
  ): Promise<FxExecuteCommandCandidate | null> {
    const command = await client.fxExecuteRequest.findUnique({
      where: {
        tradingAccountId_idempotencyKey: {
          tradingAccountId,
          idempotencyKey,
        },
      },
      select: {
        id: true,
        idempotencyKey: true,
        requestHash: true,
        status: true,
        requestedAt: true,
        completedAt: true,
        responsePayloadJson: true,
        errorCode: true,
        errorMessage: true,
        exchangeTransactionId: true,
      },
    });

    if (!command) {
      return null;
    }

    return {
      ...command,
      status: this.toFxExecuteCommandStatus(command.status),
    };
  }

  private returnExistingFxCommandOrThrow(input: {
    body: FxExecuteRequestBody;
    normalizedRequest: NormalizedFxExecuteRequest;
    command: FxExecuteCommandCandidate;
    feeRate: Prisma.Decimal | string;
    executeNow: Date;
  }): FxExecuteSkeletonResponse {
    const context = input.normalizedRequest.seasonParticipantId
      ? {
          userId: input.normalizedRequest.userId,
          seasonParticipantId: input.normalizedRequest.seasonParticipantId,
          tradingAccountId: input.normalizedRequest.tradingAccountId,
        }
      : {
          mode: 'general' as const,
          userId: input.normalizedRequest.userId,
          tradingAccountId: input.normalizedRequest.tradingAccountId!,
          seasonParticipantId: null,
        };
    const response = mapFxExecuteOrchestrationDecisionToSkeletonResponse(
      orchestrateFxExecutePreMutation({
        body: input.body,
        context,
        existingCommand: input.command,
        sourceWallet: null,
        targetWallet: null,
        snapshots: [],
        fxFeeRate: this.formatDecimal(this.toDecimal(input.feeRate), 6),
        executeNow: input.executeNow,
      }),
    );
    return this.returnFxExecuteSkeletonResponseOrThrow(response);
  }

  private resolveQuotedFeeRate(
    quote: FxExecuteQuoteRecord,
    context: { mode: TradingAccountMode; feeRate: Prisma.Decimal },
  ): string {
    // Only old season quotes lack a pinned fee. Preserve their historical
    // source without allowing new quotes or invalid pinned rates to fall back.
    if (
      quote.quotedFeeRate == null &&
      context.mode === TradingAccountMode.season
    ) {
      return this.formatDecimal(context.feeRate, 6);
    }
    const feeRate = quote.quotedFeeRate;
    if (
      !feeRate ||
      !feeRate.isFinite() ||
      feeRate.lt(0) ||
      feeRate.gt(1) ||
      feeRate.decimalPlaces() > 6
    ) {
      // General null quotes keep their existing fail-closed requote contract.
      this.throwFxExecuteError(fxExecuteErrorCodes.QUOTE_MISMATCH);
    }
    return this.formatDecimal(feeRate, 6);
  }

  private async lockGeneralFxAccountInTransaction(
    tx: Prisma.TransactionClient,
    userId: string,
    tradingAccountId: string,
  ): Promise<OwnedTradingAccount> {
    const rows = await tx.$queryRaw<
      Array<{
        id: string;
        mode: TradingAccountMode;
        status: TradingAccountStatus;
      }>
    >`
      SELECT "id", "mode", "status"
      FROM "trading_accounts"
      WHERE "id" = ${tradingAccountId} AND "user_id" = ${userId}
      FOR UPDATE
    `;
    const locked = rows[0];
    if (
      !locked ||
      (locked.mode !== TradingAccountMode.general &&
        locked.mode !== TradingAccountMode.beginner) ||
      locked.status !== TradingAccountStatus.active
    ) {
      this.throwApiError(
        HttpStatus.CONFLICT,
        'TRADING_ACCOUNT_NOT_ACTIVE',
        'Trading account is not active',
      );
    }

    const account =
      await this.requireTradingAccountAccessService().getOwnedAccountOrThrow(
        userId,
        tradingAccountId,
        tx,
      );
    await this.requireGeneralPerformanceService().assertGeneralAccountReady(
      account,
      tx,
    );
    return account;
  }

  private async readTransactionWallClock(
    tx: Prisma.TransactionClient,
  ): Promise<Date> {
    const rows = await tx.$queryRaw<Array<{ now: Date }>>`
      SELECT clock_timestamp() AS "now"
    `;
    const now = rows[0]?.now;
    if (!now) {
      this.throwFxExecuteError(fxExecuteErrorCodes.EXECUTE_TRANSACTION_FAILED);
    }
    return now;
  }

  /**
   * Resolve an owned account into its season/general FX context. Ownership
   * uses the shared access layer, so a nonexistent id and another user's id
   * are the same 404.
   */
  private async resolveTradingAccountFxContext(
    userId: string,
    tradingAccountId: string,
  ): Promise<FxTradingContext> {
    if (!this.tradingAccountAccessService) {
      this.throwApiError(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'INTERNAL_ERROR',
        'Trading account access service unavailable',
      );
    }

    const account =
      await this.tradingAccountAccessService.getOwnedAccountOrThrow(
        userId,
        typeof tradingAccountId === 'string'
          ? tradingAccountId.trim()
          : tradingAccountId,
      );

    if (
      account.mode === TradingAccountMode.general ||
      account.mode === TradingAccountMode.beginner
    ) {
      return {
        mode: account.mode,
        account,
        participant: null,
        season: null,
        feeRate: readGeneralFxFeeRate(),
      };
    }

    if (!account.seasonParticipant) {
      this.throwApiError(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'TRADING_ACCOUNT_LINK_INTEGRITY',
        'Season trading account has no participant link.',
      );
    }

    const season = await this.prisma.season.findUnique({
      where: {
        ...publicSeasonWhere(),
        id: account.seasonParticipant.season.id,
      },
      select: {
        id: true,
        name: true,
        status: true,
        launchKind: true,
        suspendedAt: true,
        tradingCutoffAt: true,
        startAt: true,
        endAt: true,
        fxFeeRate: true,
      },
    });

    if (!season) {
      this.throwApiError(
        HttpStatus.NOT_FOUND,
        'SEASON_NOT_FOUND',
        'Season not found',
      );
    }

    return {
      mode: TradingAccountMode.season,
      account,
      participant: {
        id: account.seasonParticipant.id,
        participantStatus: account.seasonParticipant.participantStatus,
        tradingAccountId: account.id,
      },
      season,
      feeRate: season.fxFeeRate,
    };
  }

  /**
   * Asset-mutation gate for account-scoped quote/execute: suspended and
   * closed accounts stay readable but must never move cash. This is IN
   * ADDITION to (never instead of) the season/participant exchangeability
   * checks — TradingAccount.status alone never authorizes season trading.
   */
  private assertTradingAccountExchangeable(account: {
    status: TradingAccountStatus;
    mode?: TradingAccountMode;
  }) {
    if (account.status !== TradingAccountStatus.active) {
      this.throwApiError(
        HttpStatus.CONFLICT,
        'TRADING_ACCOUNT_NOT_ACTIVE',
        'Trading account is not active',
      );
    }
  }

  private async findFxExecuteWalletCandidate(
    tradingAccountId: string,
    currencyCode: FxExecuteWalletCandidate['currencyCode'],
    client: PrismaService | Prisma.TransactionClient = this.prisma,
  ): Promise<
    | (FxExecuteWalletCandidate & {
        tradingAccountId: string;
        walletScope: WalletScope;
      })
    | null
  > {
    return client.cashWallet.findUnique({
      where: {
        tradingAccountId_walletScope_currencyCode: {
          walletScope: 'securities',
          tradingAccountId,
          currencyCode,
        },
      },
      select: {
        walletScope: true,
        id: true,
        tradingAccountId: true,
        currencyCode: true,
        balanceAmount: true,
        reservedAmount: true,
      },
    });
  }

  private async findFxExecuteSnapshotCandidates(
    executeNow: Date,
  ): Promise<FxExecuteSnapshotWithId[]> {
    return this.prisma.fxRateSnapshot.findMany({
      where: {
        baseCurrency: CurrencyCode.USD,
        quoteCurrency: CurrencyCode.KRW,
        sourceType: FxRateSourceType.admin_manual,
        effectiveAt: {
          lte: executeNow,
        },
      },
      orderBy: [
        { effectiveAt: 'desc' },
        { capturedAt: 'desc' },
        { createdAt: 'desc' },
      ],
      take: FX_EXECUTE_SNAPSHOT_CANDIDATE_LIMIT,
      select: {
        id: true,
        baseCurrency: true,
        quoteCurrency: true,
        sourceType: true,
        rate: true,
        effectiveAt: true,
        capturedAt: true,
        createdAt: true,
      },
    });
  }

  private async executeFxWritePathInTransaction(
    tx: FxExecuteTransactionClient,
    input: {
      normalizedRequest: NormalizedFxExecuteRequest;
      plan: ProviderFxExecutePlan;
      executeNow: Date;
      tradingAccountId: string;
      mode: TradingAccountMode;
      generalAccount?: OwnedTradingAccount;
    },
  ): Promise<FxExecuteSuccessResponse> {
    const { normalizedRequest, plan, executeNow, tradingAccountId } = input;

    const command = await tx.fxExecuteRequest.create({
      data: {
        userId: normalizedRequest.userId,
        tradingAccountId,
        idempotencyKey: normalizedRequest.idempotencyKey,
        requestHash: normalizedRequest.requestHash,
        fromCurrency: normalizedRequest.fromCurrency,
        toCurrency: normalizedRequest.toCurrency,
        sourceAmount: normalizedRequest.sourceAmount,
        status: FxExecuteRequestStatus.pending,
        requestedAt: executeNow,
      },
      select: {
        id: true,
      },
    });

    // Account-conditioned consume: a quote of another account cannot move.
    const quoteConsumeCount = (
      await tx.quote.updateMany({
        where: {
          id: plan.quoteId,
          status: QuoteStatus.active,
          tradingAccountId,
        },
        data: {
          status: QuoteStatus.consumed,
          consumedAt: executeNow,
        },
      })
    ).count;

    if (quoteConsumeCount !== 1) {
      this.throwFxExecuteError(fxExecuteErrorCodes.QUOTE_NOT_ACTIVE);
    }

    const sourceWallet = await this.debitSourceWalletOrThrow(
      tx,
      plan,
      tradingAccountId,
    );
    const targetWallet = await this.creditTargetWalletOrThrow(
      tx,
      plan,
      tradingAccountId,
    );

    const exchangeTransaction = await tx.exchangeTransaction.create({
      data: {
        tradingAccountId,
        fxRateSnapshotId: plan.fxRateSnapshotId,
        fromCurrency: plan.fromCurrency,
        toCurrency: plan.toCurrency,
        sourceAmount: plan.sourceAmount,
        grossTargetAmount: plan.grossTargetAmount,
        feeRate: plan.feeRate,
        feeAmount: plan.feeAmount,
        feeCurrency: plan.feeCurrency,
        appliedRate: plan.appliedRate,
        netTargetAmount: plan.netTargetAmount,
        executedAt: executeNow,
      },
      select: {
        id: true,
      },
    });

    await tx.walletTransaction.create({
      data: {
        tradingAccountId,
        walletId: plan.sourceWalletId,
        currencyCode: plan.fromCurrency,
        direction: WalletTransactionDirection.debit,
        txType: WalletTransactionType.exchange_source,
        referenceType: WalletTransactionReferenceType.exchange_transaction,
        referenceId: exchangeTransaction.id,
        amount: plan.sourceDebitAmount,
        balanceAfter: this.formatDecimal(sourceWallet.balanceAmount, 8),
        occurredAt: executeNow,
      },
      select: {
        id: true,
      },
    });

    await tx.walletTransaction.create({
      data: {
        tradingAccountId,
        walletId: plan.targetWalletId,
        currencyCode: plan.toCurrency,
        direction: WalletTransactionDirection.credit,
        txType: WalletTransactionType.exchange_target,
        referenceType: WalletTransactionReferenceType.exchange_transaction,
        referenceId: exchangeTransaction.id,
        amount: plan.targetCreditAmount,
        balanceAfter: this.formatDecimal(targetWallet.balanceAmount, 8),
        occurredAt: executeNow,
      },
      select: {
        id: true,
      },
    });

    const responsePayloadJson = this.buildFxExecuteSuccessResponse({
      exchangeId: exchangeTransaction.id,
      executedAt: executeNow,
      plan,
      sourceWallet,
      targetWallet,
    });

    if (input.mode === TradingAccountMode.season) {
      await this.recordExchangeExecutedPortfolioSnapshot(
        tx,
        plan,
        executeNow,
        tradingAccountId,
      );
    }

    await tx.fxExecuteRequest.update({
      where: {
        id: command.id,
      },
      data: {
        status: FxExecuteRequestStatus.succeeded,
        exchangeTransactionId: exchangeTransaction.id,
        responsePayloadJson,
        completedAt: executeNow,
      },
      select: {
        id: true,
      },
    });

    if (
      input.mode === TradingAccountMode.general ||
      input.mode === TradingAccountMode.beginner
    ) {
      if (!input.generalAccount) {
        throw new Error('General FX account context is missing.');
      }
      await this.requireGeneralPerformanceService().createOrdinarySnapshotInTransaction(
        {
          account: input.generalAccount,
          reason: SnapshotReason.exchange_executed,
          capturedAt: executeNow,
          client: tx,
        },
      );
    }

    return responsePayloadJson;
  }

  private async recordExchangeExecutedPortfolioSnapshot(
    tx: FxExecuteTransactionClient,
    plan: ProviderFxExecutePlan,
    capturedAt: Date,
    /** The execution's already-verified canonical account scope. */
    tradingAccountId: string,
  ): Promise<void> {
    if (!plan.seasonParticipantId) {
      throw new Error('Season FX participant context is missing.');
    }
    const valuation =
      await this.requirePortfolioValuationService().calculateTradingAccountValuation(
        tradingAccountId,
        capturedAt,
        'live_portfolio_valuation',
        tx,
      );

    await tx.equitySnapshot.create({
      data: {
        tradingAccountId,
        totalAssetKrw: valuation.totalAssetKrw,
        returnRate: valuation.returnRate,
        krwCash: valuation.krwCash,
        usdCashKrw: valuation.usdCashKrw,
        domesticStockValueKrw: valuation.domesticStockValueKrw,
        usStockValueKrw: valuation.usStockValueKrw,
        cryptoValueKrw: valuation.cryptoValueKrw,
        ...futuresSnapshotValues(valuation),
        snapshotReason: SnapshotReason.exchange_executed,
        capturedAt,
      },
      select: {
        id: true,
      },
    });

    const maxDrawdown =
      await this.calculateParticipantMaxDrawdownFromEquitySnapshots(
        tx,
        tradingAccountId,
      );

    await tx.seasonParticipant.update({
      where: {
        id: plan.seasonParticipantId,
      },
      data: {
        totalAssetKrw: valuation.totalAssetKrw,
        totalReturnRate: valuation.returnRate,
        maxDrawdown,
      },
      select: {
        id: true,
      },
    });
  }

  private async calculateParticipantMaxDrawdownFromEquitySnapshots(
    tx: FxExecuteTransactionClient,
    tradingAccountId: string,
  ) {
    const snapshots = await tx.equitySnapshot.findMany({
      where: {
        tradingAccountId,
      },
      orderBy: [{ capturedAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      select: {
        totalAssetKrw: true,
        capturedAt: true,
      },
    });

    return this.formatDecimal(calculateMaxDrawdown(snapshots), 8);
  }

  private async debitSourceWalletOrThrow(
    tx: FxExecuteTransactionClient,
    plan: FxExecutePlan,
    tradingAccountId: string,
  ): Promise<FxExecutePostUpdateWallet> {
    // Atomic available-balance debit: reserved cash (submitted limit-buy
    // orders) can never be spent by FX, even under concurrent reservations.
    // The account id is part of the UPDATE's WHERE, so a wallet whose scope
    // changed (or was never set) after the pre-check matches 0 rows.
    const debitCount = await debitAvailableCash(tx, {
      walletScope: 'securities',
      walletId: plan.sourceWalletId,
      tradingAccountId,
      currencyCode: plan.fromCurrency,
      amount: plan.sourceDebitAmount,
    });

    if (debitCount !== 1) {
      await this.throwSourceDebitFailure(
        tx,
        plan,
        tradingAccountId,
        debitCount,
      );
    }

    return this.findPostUpdateWalletOrThrow(tx, {
      walletId: plan.sourceWalletId,
      tradingAccountId,
      currencyCode: plan.fromCurrency,
      missingErrorCode: fxExecuteErrorCodes.SOURCE_WALLET_NOT_FOUND,
    });
  }

  private async creditTargetWalletOrThrow(
    tx: FxExecuteTransactionClient,
    plan: FxExecutePlan,
    tradingAccountId: string,
  ): Promise<FxExecutePostUpdateWallet> {
    const creditResult = await tx.cashWallet.updateMany({
      where: {
        walletScope: 'securities',
        id: plan.targetWalletId,
        tradingAccountId,
        currencyCode: plan.toCurrency,
      },
      data: {
        balanceAmount: {
          increment: plan.targetCreditAmount,
        },
      },
    });

    if (creditResult.count !== 1) {
      // 작업 5 보완 3: a 0-row credit was always reported as "target wallet
      // not found", which silently absorbed scope corruption. Diagnose by
      // wallet id first — a null/mismatched scope raises its own structured
      // 500 and rolls the FX execution back.
      const reason = await diagnoseCashWalletMutationFailure(tx, {
        walletId: plan.targetWalletId,
        expected: {
          walletScope: 'securities',
          tradingAccountId,
          currencyCode: plan.toCurrency,
        },
        // A credit carries no amount guard; only scope can fail it.
        diagnostic: {
          financialOperation: 'fx_execute',
          failureStage: 'fx_target_credit',
          mutationAffected: creditResult.count,
        },
      });

      this.throwFxExecuteError(
        reason === 'conflict'
          ? fxExecuteErrorCodes.CONCURRENT_WALLET_UPDATE
          : fxExecuteErrorCodes.TARGET_WALLET_NOT_FOUND,
      );
    }

    return this.findPostUpdateWalletOrThrow(tx, {
      walletId: plan.targetWalletId,
      tradingAccountId,
      currencyCode: plan.toCurrency,
      missingErrorCode: fxExecuteErrorCodes.TARGET_WALLET_NOT_FOUND,
    });
  }

  /**
   * 작업 5 보완 3: the shared diagnosis re-reads the wallet by id ALONE, so a
   * wallet whose trading-account scope became null/mismatched no longer looks
   * like a missing wallet — it raises FINANCIAL_SCOPE_REPAIR_REQUIRED /
   * FINANCIAL_TRADING_ACCOUNT_SCOPE_MISMATCH and rolls the FX back.
   */
  private async throwSourceDebitFailure(
    tx: FxExecuteTransactionClient,
    plan: FxExecutePlan,
    tradingAccountId: string,
    mutationAffected: number,
  ): Promise<never> {
    const reason = await diagnoseCashWalletMutationFailure(tx, {
      walletId: plan.sourceWalletId,
      expected: {
        walletScope: 'securities',
        tradingAccountId,
        currencyCode: plan.fromCurrency,
      },
      requires: { available: plan.sourceDebitAmount },
      diagnostic: {
        financialOperation: 'fx_execute',
        failureStage: 'fx_source_debit',
        mutationAffected,
      },
    });

    if (reason === 'wallet_not_found') {
      this.throwFxExecuteError(fxExecuteErrorCodes.SOURCE_WALLET_NOT_FOUND);
    }

    if (reason !== 'conflict') {
      this.throwFxExecuteError(fxExecuteErrorCodes.INSUFFICIENT_BALANCE);
    }

    this.throwFxExecuteError(fxExecuteErrorCodes.CONCURRENT_WALLET_UPDATE);
  }

  private async findPostUpdateWalletOrThrow(
    tx: FxExecuteTransactionClient,
    input: {
      walletId: string;
      tradingAccountId: string;
      currencyCode: CurrencyCode;
      missingErrorCode: FxExecuteErrorCode;
    },
  ): Promise<FxExecutePostUpdateWallet> {
    const wallet = await tx.cashWallet.findFirst({
      where: {
        walletScope: 'securities',
        id: input.walletId,
        tradingAccountId: input.tradingAccountId,
        currencyCode: input.currencyCode,
      },
      select: {
        walletScope: true,
        id: true,
        currencyCode: true,
        balanceAmount: true,
      },
    });

    if (!wallet) {
      this.throwFxExecuteError(input.missingErrorCode);
    }

    return wallet;
  }

  private buildFxExecuteSuccessResponse(input: {
    exchangeId: string;
    executedAt: Date;
    plan: ProviderFxExecutePlan;
    sourceWallet: FxExecutePostUpdateWallet;
    targetWallet: FxExecutePostUpdateWallet;
  }): FxExecuteSuccessResponse {
    const sourceWalletBalanceAfter = this.formatDecimal(
      input.sourceWallet.balanceAmount,
      8,
    );
    const targetWalletBalanceAfter = this.formatDecimal(
      input.targetWallet.balanceAmount,
      8,
    );
    const walletBalances = {
      [input.sourceWallet.currencyCode]: sourceWalletBalanceAfter,
      [input.targetWallet.currencyCode]: targetWalletBalanceAfter,
    } as Record<CurrencyCode, string>;

    return {
      success: true,
      data: {
        exchangeId: input.exchangeId,
        executedAt: input.executedAt.toISOString(),
        fromCurrency: input.plan.fromCurrency,
        toCurrency: input.plan.toCurrency,
        sourceAmount: input.plan.sourceAmount,
        grossTargetAmount: input.plan.grossTargetAmount,
        feeRate: input.plan.feeRate,
        feeAmount: input.plan.feeAmount,
        feeCurrency: input.plan.feeCurrency,
        appliedRate: input.plan.appliedRate,
        quoteId: input.plan.quoteId,
        quotedRate: input.plan.quotedRate,
        executeRate: input.plan.executeRate,
        rateChangeBps: input.plan.rateChangeBps,
        rateSource: input.plan.rateSource,
        idempotencyKey: input.plan.idempotencyKey,
        netTargetAmount: input.plan.netTargetAmount,
        sourceWalletId: input.plan.sourceWalletId,
        targetWalletId: input.plan.targetWalletId,
        sourceWalletBalanceAfter,
        targetWalletBalanceAfter,
        wallets: {
          KRW: walletBalances.KRW,
          USD: walletBalances.USD,
        },
        fxRateSnapshotId: input.plan.fxRateSnapshotId,
        rateCapturedAt: input.plan.rateCapturedAt.toISOString(),
        rateEffectiveAt: input.plan.rateEffectiveAt.toISOString(),
      },
    };
  }

  private toDecimal(value: Prisma.Decimal | string): Prisma.Decimal {
    return typeof value === 'string' ? new Prisma.Decimal(value) : value;
  }

  private isUniqueConstraintError(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) {
      return false;
    }

    return (error as { code?: unknown }).code === 'P2002';
  }

  private returnFxExecuteSkeletonResponseOrThrow(
    response: FxExecuteSkeletonResponse,
  ): FxExecuteSkeletonResponse {
    if (this.isFxExecuteErrorEnvelope(response)) {
      this.throwFxExecuteError(response.error.code);
    }

    if (response == null) {
      this.throwFxExecuteError(fxExecuteErrorCodes.INTERNAL_ERROR);
    }

    return response;
  }

  private isFxExecuteErrorEnvelope(
    value: FxExecuteSkeletonResponse,
  ): value is FxExecuteErrorEnvelope {
    if (typeof value !== 'object' || value === null) {
      return false;
    }

    const maybeEnvelope = value as Partial<FxExecuteErrorEnvelope>;

    return (
      maybeEnvelope.success === false &&
      typeof maybeEnvelope.error === 'object' &&
      maybeEnvelope.error !== null &&
      this.isFxExecuteErrorCode(maybeEnvelope.error.code)
    );
  }

  private isFxExecuteErrorCode(value: unknown): value is FxExecuteErrorCode {
    return (
      typeof value === 'string' &&
      fxExecuteErrorCodes[value as keyof typeof fxExecuteErrorCodes] === value
    );
  }

  private createErrorBody(code: string, message: string): ErrorBody {
    return {
      success: false,
      error: {
        code,
        message,
      },
    };
  }

  private throwApiError(
    status: HttpStatus,
    code: string,
    message: string,
  ): never {
    recordAdminDiagnosticEvent(
      status >= HttpStatus.INTERNAL_SERVER_ERROR ? 'error' : 'warn',
      'FX_ERROR_THROWN',
      `${code}: ${message}`,
      { httpStatus: status },
    );
    throw new HttpException(this.createErrorBody(code, message), status);
  }

  private throwFxExecuteError(
    code: FxExecuteErrorCode,
    failure?: { cause: unknown; failedStep: string },
  ): never {
    const metadata = fxExecuteErrorMetadata[code];

    recordAdminDiagnosticEvent(
      Number(metadata.httpStatus) >= 500 ? 'error' : 'warn',
      'FX_EXECUTE_ERROR_THROWN',
      `${code}: ${metadata.defaultMessage}`,
      { httpStatus: metadata.httpStatus },
    );

    const exception = new HttpException(
      buildFxExecuteErrorEnvelope(code),
      metadata.httpStatus,
    );
    throw failure
      ? preserveAdminFailureCause(exception, failure.cause, failure.failedStep)
      : exception;
  }

  private requireTradingAccountAccessService(): TradingAccountAccessService {
    if (!this.tradingAccountAccessService) {
      this.throwApiError(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'INTERNAL_ERROR',
        'Trading account access service unavailable',
      );
    }
    return this.tradingAccountAccessService;
  }

  private requireGeneralPerformanceService(): GeneralAccountPerformanceService {
    if (!this.generalAccountPerformanceService) {
      this.throwApiError(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'INTERNAL_ERROR',
        'General account performance service unavailable',
      );
    }
    return this.generalAccountPerformanceService;
  }

  private requirePortfolioValuationService(): PortfolioValuationService {
    if (!this.portfolioValuationService) {
      this.throwApiError(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'INTERNAL_ERROR',
        'Portfolio valuation service unavailable',
      );
    }
    return this.portfolioValuationService;
  }

  private refreshRankingAfterParticipantChange(
    seasonId: string,
    seasonParticipantId: string,
  ) {
    if (!this.rankingRefreshService) {
      return;
    }

    void this.rankingRefreshService
      .refreshCurrentRankingAfterParticipantChange(
        seasonId,
        seasonParticipantId,
      )
      .catch((error) => {
        console.error(
          'Current ranking refresh after FX execution failed.',
          error,
        );
      });
  }
}
