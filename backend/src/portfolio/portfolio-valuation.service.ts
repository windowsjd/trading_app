import { isStandaloneAccountMode } from '../trading-accounts/account-mode-policy';
import {
  buildSelectionFailureEvidence,
  describeManualFallback,
} from '../providers/source-selection-diagnostics';
import { fxExecuteSnapshotFreshnessThresholdMs } from '../fx/fx-execute-snapshot-policy';
import {
  closedMarketPriceScope,
  findMarketAwareAssetPriceCandidates,
} from '../providers/asset-price-snapshot-query';
import { Injectable } from '@nestjs/common';
import {
  AssetPriceSourceType,
  AssetType,
  CurrencyCode,
  FxRateSourceType,
  Prisma,
  TradingAccountMode,
  type WalletScope,
} from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  calculatePortfolioValuation,
  isFxSnapshotStaleForPortfolioValuation,
  type PortfolioAssetPriceSnapshotInput,
  type PortfolioFxRateSnapshotInput,
  type PortfolioValuationDiagnosticContext,
  PortfolioValuationError,
  PortfolioValuationResult,
} from './portfolio-valuation.policy';
import {
  adminManualAssetPriceScope,
  buildAdminManualFallbackDecision,
  isPositiveDecimal,
  isProviderWorkflowAllowed,
  resolveAssetProviderEligibility,
  FX_USD_KRW_LEGACY_SOURCE_PRIORITY,
  FX_USD_KRW_TIINGO_SOURCE_PRIORITY,
  resolveFxProviderEligibility,
  selectMarketAwareAssetPriceSnapshotBySourcePriority,
  selectProviderSnapshotAtOrBeforeBySourcePriority,
  type ProviderWorkflow,
} from '../providers/source-eligibility.policy';
import { findUsdKrwProviderSnapshotCandidates } from '../providers/fx-rate-snapshot-query';
import { findUsdKrwTiingoModeAt } from '../providers/usd-krw-mode-history.service';
import {
  hasTiingoFxRow,
  selectUsdKrwAtOrBefore,
  selectUsdKrwProviderSnapshot,
} from '../providers/usd-krw-rate.policy';
import { readFuturesMark } from '../futures/futures-mark';
import type { PortfolioFuturesPositionInput } from './portfolio-valuation.policy';

type PortfolioSourceWorkflow = ProviderWorkflow;

type PortfolioSnapshotSelection<T> = {
  snapshot: T | null;
  diagnosticContext?: PortfolioValuationDiagnosticContext;
};

/** One calculation's read reuse only; never retain across ranking refreshes. */
export type PortfolioValuationSourceReads = {
  readonly client: Prisma.TransactionClient | PrismaService;
  readonly valuationAtMs: number;
  readonly workflow: PortfolioSourceWorkflow;
  readonly assetPrices: Map<
    string,
    Promise<PortfolioSnapshotSelection<PortfolioAssetPriceSnapshotInput>>
  >;
  usdKrw?: Promise<PortfolioSnapshotSelection<PortfolioFxRateSnapshotInput>>;
  futuresMarks?: Map<string, ReturnType<typeof readFuturesMark>>;
  // Batch jobs share only immutable Mark reads across their account transactions.
  // Each account still checks freshness at its actual locked capture time.
  futuresMarkBoundary?: Date;
};

type ValuationClient = Prisma.TransactionClient | PrismaService;

/** One observation of a past instant and the rule that selected it. */
export type PastObservation<T> = {
  snapshot: T;
  policy: 'live' | 'at_or_before';
};

/** Interactive transaction clients omit `$connect` (Prisma ITX deny list). */
function isRootClient(client: ValuationClient): client is PrismaService {
  return typeof (client as PrismaService).$connect === 'function';
}

type PositionAssetForSourceSelection = {
  id: string;
  assetType: AssetType;
  market: string;
  currencyCode: CurrencyCode;
  priceCurrency: CurrencyCode;
  settlementCurrency: CurrencyCode;
};

@Injectable()
export class PortfolioValuationService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * One account's financial state from ONE committed instant (TC-D05).
   *
   * The relational read below is several SELECTs (account, participant,
   * wallets, positions, Futures positions). On the root client each runs in
   * its own implicit transaction, so a trade committing between them could be
   * valued as pre-trade cash plus post-trade holdings. A short RepeatableRead
   * transaction gives all of them one snapshot; it covers this read only and
   * writes nothing.
   *
   * A caller's transaction is used as-is: the valuation must see its own
   * uncommitted writes, and the financial commands that value in-transaction
   * already hold the account / participant lock every writer takes. Price,
   * FX and Mark observations stay on the caller's client so `sourceReads`
   * sharing across accounts is unchanged.
   */
  private readAccountState<T>(
    client: ValuationClient,
    read: (reader: ValuationClient) => Promise<T>,
  ): Promise<T> {
    if (!isRootClient(client)) return read(client);
    return client.$transaction((tx) => read(tx), {
      isolationLevel: 'RepeatableRead',
    });
  }

  async calculateSeasonParticipantValuation(
    seasonParticipantId: string,
    valuationAt = new Date(),
    sourceEligibilityWorkflow: PortfolioSourceWorkflow = 'daily_portfolio_snapshot',
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<PortfolioValuationResult> {
    const useSettlementPricePolicy =
      sourceEligibilityWorkflow === 'season_settlement';
    const participant = await this.readAccountState(client, (reader) =>
      reader.seasonParticipant.findUnique({
        where: {
          id: seasonParticipantId,
        },
        select: {
          id: true,
          userId: true,
          initialCapitalKrw: true,
          tradingAccountId: true,
          tradingAccount: {
            select: {
              id: true,
              userId: true,
              mode: true,
              initialCapitalKrw: true,
              cashWallets: {
                select: {
                  walletScope: true,
                  currencyCode: true,
                  balanceAmount: true,
                },
              },
              positions: {
                select: {
                  assetId: true,
                  quantity: true,
                  averageCost: true,
                  currencyCode: true,
                  realizedPnl: true,
                  realizedPnlKrw: true,
                  asset: {
                    select: {
                      id: true,
                      assetType: true,
                      market: true,
                      currencyCode: true,
                      priceCurrency: true,
                      settlementCurrency: true,
                    },
                  },
                },
              },
              futuresPositions: {
                where: { status: 'open' },
                include: { instrument: { include: { underlyingAsset: true } } },
              },
            },
          },
        },
      }),
    );

    if (!participant) {
      throw new PortfolioValuationError(
        'SEASON_PARTICIPANT_NOT_FOUND',
        'Season participant not found.',
      );
    }

    const account = participant.tradingAccount;
    if (
      account.id !== participant.tradingAccountId ||
      account.mode !== TradingAccountMode.season ||
      account.userId !== participant.userId ||
      !account.initialCapitalKrw.eq(participant.initialCapitalKrw)
    ) {
      throw new PortfolioValuationError(
        'TRADING_ACCOUNT_SCOPE_MISMATCH',
        'Season participant is not linked to its canonical season trading account.',
      );
    }

    return this.calculateValuationForHoldings({
      subject: {
        seasonParticipantId: participant.id,
        tradingAccountId: account.id,
      },
      initialCapitalKrw: account.initialCapitalKrw,
      cashWallets: account.cashWallets,
      positions: account.positions,
      futuresPositions: account.futuresPositions ?? [],
      valuationAt,
      sourceEligibilityWorkflow,
      useSettlementPricePolicy,
      client,
    });
  }

  /**
   * Account-scoped valuation (작업 7). Same holdings → same numbers as the
   * season path: both funnel into calculateValuationForHoldings and the
   * shared pure `calculatePortfolioValuation`. Only the LOOKUP differs —
   * wallets and positions are selected by their own `tradingAccountId`
   * instead of through a participant.
   *
   * The returned `returnRate` is the simple initial-capital ratio and is NOT
   * the headline number for general accounts; GeneralAccountPerformanceService
   * replaces it with the time-weighted return.
   */
  async calculateTradingAccountValuation(
    tradingAccountId: string,
    valuationAt = new Date(),
    sourceEligibilityWorkflow: PortfolioSourceWorkflow = 'home_live_valuation',
    client: Prisma.TransactionClient | PrismaService = this.prisma,
    sourceReads?: PortfolioValuationSourceReads,
    finalFuturesWalletBalance?: Prisma.Decimal,
  ): Promise<PortfolioValuationResult> {
    const useSettlementPricePolicy =
      sourceEligibilityWorkflow === 'season_settlement';
    if (finalFuturesWalletBalance !== undefined && !useSettlementPricePolicy) {
      // @diagnosticSurface internal: Programming guard for the read-only Season dry-run projection; never supplied by user input.
      throw new Error(
        'Final Futures projection is only valid for Season settlement previews.',
      );
    }
    const account = await this.readAccountState(client, (reader) =>
      reader.tradingAccount.findUnique({
        where: { id: tradingAccountId },
        select: {
          id: true,
          userId: true,
          mode: true,
          initialCapitalKrw: true,
          seasonParticipant: {
            select: {
              id: true,
              userId: true,
              initialCapitalKrw: true,
            },
          },
          cashWallets: {
            select: {
              walletScope: true,
              currencyCode: true,
              balanceAmount: true,
            },
          },
          positions: {
            select: {
              assetId: true,
              quantity: true,
              averageCost: true,
              currencyCode: true,
              realizedPnl: true,
              realizedPnlKrw: true,
              asset: {
                select: {
                  id: true,
                  assetType: true,
                  market: true,
                  currencyCode: true,
                  priceCurrency: true,
                  settlementCurrency: true,
                },
              },
            },
          },
          futuresPositions: {
            where: { status: 'open' },
            include: { instrument: { include: { underlyingAsset: true } } },
          },
        },
      }),
    );

    if (!account) {
      throw new PortfolioValuationError(
        'TRADING_ACCOUNT_NOT_FOUND',
        'Trading account not found.',
      );
    }

    const participant = account.seasonParticipant;
    if (
      (account.mode === TradingAccountMode.season &&
        (!participant ||
          participant.userId !== account.userId ||
          !participant.initialCapitalKrw.eq(account.initialCapitalKrw))) ||
      (isStandaloneAccountMode(account.mode) && participant)
    ) {
      throw new PortfolioValuationError(
        'TRADING_ACCOUNT_SCOPE_MISMATCH',
        'Trading account does not have a valid owner scope for its mode.',
      );
    }

    return this.calculateValuationForHoldings({
      subject: {
        seasonParticipantId: participant?.id ?? null,
        tradingAccountId: account.id,
      },
      initialCapitalKrw: account.initialCapitalKrw,
      cashWallets:
        finalFuturesWalletBalance === undefined
          ? account.cashWallets
          : account.cashWallets.map((w) =>
              w.walletScope === 'crypto_futures' && w.currencyCode === 'USD'
                ? { ...w, balanceAmount: finalFuturesWalletBalance }
                : w,
            ),
      positions: account.positions,
      futuresPositions:
        finalFuturesWalletBalance === undefined
          ? (account.futuresPositions ?? [])
          : [],
      valuationAt,
      sourceEligibilityWorkflow,
      useSettlementPricePolicy,
      client,
      sourceReads:
        sourceReads?.client === client &&
        sourceReads.valuationAtMs === valuationAt.getTime() &&
        sourceReads.workflow === sourceEligibilityWorkflow
          ? sourceReads
          : undefined,
    });
  }

  /**
   * The shared core: price/FX source selection + the pure valuation policy.
   * Extracted so the season and account paths cannot drift apart — a change
   * to freshness, market-awareness, admin_manual fallback, or USD conversion
   * applies to both by construction.
   */
  private async calculateValuationForHoldings(input: {
    subject: {
      seasonParticipantId: string | null;
      tradingAccountId: string | null;
    };
    initialCapitalKrw: Prisma.Decimal;
    cashWallets: readonly {
      walletScope: WalletScope;
      currencyCode: CurrencyCode;
      balanceAmount: Prisma.Decimal;
    }[];
    positions: readonly {
      assetId: string;
      quantity: Prisma.Decimal;
      averageCost: Prisma.Decimal;
      currencyCode: CurrencyCode;
      realizedPnl: Prisma.Decimal;
      realizedPnlKrw: Prisma.Decimal;
      asset: PositionAssetForSourceSelection;
    }[];
    futuresPositions: readonly Omit<PortfolioFuturesPositionInput, 'mark'>[];
    valuationAt: Date;
    sourceEligibilityWorkflow: PortfolioSourceWorkflow;
    useSettlementPricePolicy: boolean;
    client: Prisma.TransactionClient | PrismaService;
    sourceReads?: PortfolioValuationSourceReads;
  }): Promise<PortfolioValuationResult> {
    if (input.useSettlementPricePolicy && input.futuresPositions.length) {
      // @diagnosticSurface internal: Portfolio callers project valuation failures to existing partial HTTP or Ops results.
      throw new PortfolioValuationError(
        'FUTURES_FINAL_SETTLEMENT_REQUIRED',
        'All Futures lifetimes must close before final Season valuation.',
      );
    }
    const marks = input.sourceReads
      ? (input.sourceReads.futuresMarks ??= new Map())
      : new Map<string, ReturnType<typeof readFuturesMark>>();
    const futuresPositions = await Promise.all(
      input.futuresPositions.map(async (position) => {
        let read = marks.get(position.instrumentId);
        if (!read) {
          read = readFuturesMark(
            input.client,
            position.instrument,
            input.sourceReads?.futuresMarkBoundary ?? input.valuationAt,
            false,
          );
          marks.set(position.instrumentId, read);
        }
        return { ...position, mark: await read };
      }),
    );
    const positions = await Promise.all(
      input.positions.map(async (position) => {
        const priceKey = JSON.stringify([
          position.asset.id,
          position.asset.assetType,
          position.asset.market,
          position.asset.currencyCode,
          position.asset.priceCurrency,
        ]);
        let priceRead = input.sourceReads?.assetPrices.get(priceKey);
        if (!priceRead) {
          priceRead = this.findLatestEligibleAssetPriceSnapshot(
            position.asset,
            input.valuationAt,
            input.sourceEligibilityWorkflow,
            input.useSettlementPricePolicy,
            input.client,
          );
          // Store the in-flight read too: concurrent positions share it.
          input.sourceReads?.assetPrices.set(priceKey, priceRead);
        }
        const priceSelection = await priceRead;
        return {
          assetId: position.assetId,
          assetType: position.asset.assetType,
          quantity: position.quantity,
          averageCost: position.averageCost,
          currencyCode: position.currencyCode,
          priceCurrency: this.getAssetPriceCurrency(position.asset),
          settlementCurrency:
            position.asset.settlementCurrency ?? position.asset.currencyCode,
          realizedPnl: position.realizedPnl,
          realizedPnlKrw: position.realizedPnlKrw,
          latestPriceSnapshot: priceSelection.snapshot,
          priceSelectionDiagnosticContext: priceSelection.diagnosticContext,
        };
      }),
    );

    // No USD cash and no USD position → no FX snapshot is needed at all, so a
    // KRW-only general account never fails on a missing/stale USD rate.
    const needsUsdConversion =
      futuresPositions.length > 0 ||
      input.cashWallets.some(
        (wallet) =>
          wallet.currencyCode === CurrencyCode.USD &&
          !wallet.balanceAmount.eq(0),
      ) ||
      input.positions.some(
        (position) =>
          position.currencyCode === CurrencyCode.USD &&
          !position.quantity.eq(0),
      );

    let usdKrwSelection: PortfolioSnapshotSelection<PortfolioFxRateSnapshotInput> =
      { snapshot: null };
    if (needsUsdConversion) {
      let fxRead = input.sourceReads?.usdKrw;
      if (!fxRead) {
        fxRead = this.findLatestEligibleUsdKrwSnapshot(
          input.valuationAt,
          input.sourceEligibilityWorkflow,
          input.useSettlementPricePolicy,
          input.client,
        );
        if (input.sourceReads) input.sourceReads.usdKrw = fxRead;
      }
      usdKrwSelection = await fxRead;
    }

    return calculatePortfolioValuation({
      seasonParticipantId: input.subject.seasonParticipantId,
      tradingAccountId: input.subject.tradingAccountId,
      initialCapitalKrw: input.initialCapitalKrw,
      cashWallets: input.cashWallets,
      positions,
      futuresPositions,
      usdKrwSnapshot: usdKrwSelection.snapshot,
      usdKrwSelectionDiagnosticContext: usdKrwSelection.diagnosticContext,
      valuationAt: input.valuationAt,
      sourceEligibilityWorkflow: isProviderWorkflowAllowed(
        input.sourceEligibilityWorkflow,
      )
        ? input.sourceEligibilityWorkflow
        : undefined,
      enforceAdminManualFxFreshness: !input.useSettlementPricePolicy,
    });
  }

  /**
   * The price an account held at a PAST instant `at` is valued with
   * (general-season boundaries): the live-valuation rule applied as of `at`,
   * else the newest eligible price at or before it (the settlement rule).
   * Null when neither exists — never an estimate.
   */
  async selectAssetPriceAsOf(
    asset: PositionAssetForSourceSelection,
    at: Date,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<PastObservation<PortfolioAssetPriceSnapshotInput> | null> {
    const live = await this.findLatestEligibleAssetPriceSnapshot(
      asset,
      at,
      'live_portfolio_valuation',
      false,
      client,
      true,
    );
    if (live.snapshot) return { snapshot: live.snapshot, policy: 'live' };
    const settled = await this.findLatestEligibleAssetPriceSnapshot(
      asset,
      at,
      'season_settlement',
      true,
      client,
    );
    return settled.snapshot
      ? { snapshot: settled.snapshot, policy: 'at_or_before' }
      : null;
  }

  /** USD/KRW as of a past instant, by the same two rules. */
  async selectUsdKrwAsOf(
    at: Date,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<PastObservation<PortfolioFxRateSnapshotInput> | null> {
    const usable = (snapshot: PortfolioFxRateSnapshotInput | null) =>
      snapshot !== null && isPositiveDecimal(new Prisma.Decimal(snapshot.rate));
    const live = await this.findLatestEligibleUsdKrwSnapshot(
      at,
      'live_portfolio_valuation',
      false,
      client,
      true,
    );
    if (
      usable(live.snapshot) &&
      (live.snapshot!.sourceType !== FxRateSourceType.admin_manual ||
        !isFxSnapshotStaleForPortfolioValuation(live.snapshot!.effectiveAt, at))
    )
      return { snapshot: live.snapshot!, policy: 'live' };
    const settled = await this.findLatestEligibleUsdKrwSnapshot(
      at,
      'season_settlement',
      true,
      client,
    );
    return usable(settled.snapshot)
      ? { snapshot: settled.snapshot!, policy: 'at_or_before' }
      : null;
  }

  private async findLatestEligibleAssetPriceSnapshot(
    asset: PositionAssetForSourceSelection,
    valuationAt: Date,
    sourceEligibilityWorkflow: PortfolioSourceWorkflow,
    useSettlementPricePolicy: boolean,
    client: Prisma.TransactionClient | PrismaService,
    pastInstant = false,
  ): Promise<PortfolioSnapshotSelection<PortfolioAssetPriceSnapshotInput>> {
    const providerEligibility = resolveAssetProviderEligibility({
      workflow: sourceEligibilityWorkflow,
      asset: {
        id: asset.id,
        assetType: asset.assetType,
        market: asset.market,
        currencyCode: this.getAssetPriceCurrency(asset),
      },
    });
    const priceRead = {
      asset: { ...asset, currencyCode: this.getAssetPriceCurrency(asset) },
      workflow: sourceEligibilityWorkflow,
      now: valuationAt,
      ...(pastInstant ? { pastInstant } : {}),
    };
    const closedScope = useSettlementPricePolicy
      ? null
      : closedMarketPriceScope(priceRead);
    const providerCandidates = providerEligibility.eligible
      ? useSettlementPricePolicy
        ? ((await client.assetPriceSnapshot.findMany({
            where: {
              assetId: asset.id,
              currencyCode: this.getAssetPriceCurrency(asset),
              sourceType: AssetPriceSourceType.provider_api,
              ...(useSettlementPricePolicy
                ? {
                    sourceName: {
                      in: [...providerEligibility.sourceNames],
                    },
                    effectiveAt: {
                      lte: valuationAt,
                    },
                    price: {
                      gt: 0,
                    },
                  }
                : {}),
            },
            orderBy: [
              { effectiveAt: 'desc' },
              { capturedAt: 'desc' },
              { createdAt: 'desc' },
            ],
            take: useSettlementPricePolicy
              ? providerEligibility.sourceNames.length * 10
              : 10,
            select: {
              id: true,
              assetId: true,
              price: true,
              priceKrw: true,
              currencyCode: true,
              sourceType: true,
              sourceName: true,
              effectiveAt: true,
              capturedAt: true,
              createdAt: true,
            },
          })) ?? [])
        : await findMarketAwareAssetPriceCandidates(client, {
            ...priceRead,
            sourceNames: providerEligibility.sourceNames,
          })
      : [];
    const providerSelection = providerEligibility.eligible
      ? useSettlementPricePolicy
        ? selectProviderSnapshotAtOrBeforeBySourcePriority({
            candidates: providerCandidates,
            expectedSourceNames: providerEligibility.sourceNames,
            valuationAt,
            isPositiveValue: (candidate) => isPositiveDecimal(candidate.price),
          })
        : selectMarketAwareAssetPriceSnapshotBySourcePriority({
            asset,
            workflow: sourceEligibilityWorkflow,
            candidates: providerCandidates,
            expectedSourceNames: providerEligibility.sourceNames,
            now: valuationAt,
            freshnessThresholdSeconds:
              providerEligibility.freshnessThresholdSeconds,
            isPositiveValue: (candidate) => isPositiveDecimal(candidate.price),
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
        snapshot: {
          ...providerSelection.snapshot,
          sourceDecision: providerSelection.decision,
        },
      };
    }

    const providerFailureEvidence = buildSelectionFailureEvidence({
      workflow: sourceEligibilityWorkflow,
      evaluationAt: valuationAt,
      eligibility: providerEligibility,
      candidates: providerCandidates,
      selection: providerSelection,
      asset,
      atOrBefore: useSettlementPricePolicy,
      isPositiveValue: (candidate) => isPositiveDecimal(candidate.price),
    });

    const fallbackSnapshot = await client.assetPriceSnapshot.findFirst({
      where: {
        assetId: asset.id,
        currencyCode: this.getAssetPriceCurrency(asset),
        sourceType: AssetPriceSourceType.admin_manual,
        ...adminManualAssetPriceScope(asset),
        effectiveAt: {
          lte: valuationAt,
        },
        price: {
          gt: 0,
        },
        ...closedScope?.where,
      },
      orderBy: [
        { effectiveAt: 'desc' },
        { capturedAt: 'desc' },
        { createdAt: 'desc' },
      ],
      select: {
        assetId: true,
        id: true,
        price: true,
        priceKrw: true,
        currencyCode: true,
        sourceType: true,
        sourceName: true,
        effectiveAt: true,
        capturedAt: true,
        createdAt: true,
      },
    });

    if (!fallbackSnapshot) {
      const latestCandidate = providerCandidates[0];
      return {
        snapshot: null,
        diagnosticContext: {
          failureStage: 'asset_price_selection',
          entities: {
            assetId: asset.id,
            snapshotId: latestCandidate?.id,
          },
          evidence: {
            ...providerFailureEvidence,
            manualFallback: describeManualFallback({
              snapshot: null,
              evaluationAt: valuationAt,
              queryChecks: [
                'source_type_admin_manual',
                'positive_value',
                'effective_at_lte_evaluation',
                ...(closedScope ? ['last_completed_session'] : []),
              ],
            }),
          },
        },
      };
    }

    const sourceDecision = buildAdminManualFallbackDecision({
      selectedSnapshotId: fallbackSnapshot.id,
      selectedSourceName: fallbackSnapshot.sourceName,
      selectedEffectiveAt: fallbackSnapshot.effectiveAt,
      selectedCapturedAt: fallbackSnapshot.capturedAt,
      providerDecision: providerSelection.decision,
    });

    return {
      snapshot: {
        ...fallbackSnapshot,
        sourceDecision,
      },
    };
  }

  private async findLatestEligibleUsdKrwSnapshot(
    valuationAt: Date,
    sourceEligibilityWorkflow: PortfolioSourceWorkflow,
    useSettlementPricePolicy: boolean,
    client: Prisma.TransactionClient | PrismaService,
    pastInstant = false,
  ): Promise<PortfolioSnapshotSelection<PortfolioFxRateSnapshotInput>> {
    const providerEligibility = resolveFxProviderEligibility({
      workflow: sourceEligibilityWorkflow,
      baseCurrency: CurrencyCode.USD,
      quoteCurrency: CurrencyCode.KRW,
    });
    const isHistoricalRead = useSettlementPricePolicy || pastInstant;
    const tiingoModeAtInstant =
      providerEligibility.eligible && isHistoricalRead
        ? await findUsdKrwTiingoModeAt(client, valuationAt)
        : null;
    const modeHistoryUnverified = tiingoModeAtInstant === 'unverified';
    const querySourceNames = !providerEligibility.eligible
      ? []
      : isHistoricalRead
        ? tiingoModeAtInstant === false
          ? FX_USD_KRW_LEGACY_SOURCE_PRIORITY
          : FX_USD_KRW_TIINGO_SOURCE_PRIORITY
        : providerEligibility.sourceNames;
    const providerCandidates =
      providerEligibility.eligible && !modeHistoryUnverified
        ? await findUsdKrwProviderSnapshotCandidates(client, {
            // Past-instant reads (settlement and boundary valuation) use only
            // rows already effective AND captured at or before valuationAt, and
            // follow the recorded mode history rather than the current switch.
            sourceNames: querySourceNames,
            take: 10,
            at: valuationAt,
            effectiveAtLte: isHistoricalRead ? valuationAt : undefined,
            capturedAtLte: isHistoricalRead ? valuationAt : undefined,
            positiveRateOnly: useSettlementPricePolicy,
          })
        : [];
    const expectedPastLiveSources =
      tiingoModeAtInstant === true || modeHistoryUnverified
        ? FX_USD_KRW_TIINGO_SOURCE_PRIORITY
        : tiingoModeAtInstant === false
          ? FX_USD_KRW_LEGACY_SOURCE_PRIORITY
          : hasTiingoFxRow(providerCandidates)
            ? FX_USD_KRW_TIINGO_SOURCE_PRIORITY
            : FX_USD_KRW_LEGACY_SOURCE_PRIORITY;
    const providerSelection = !providerEligibility.eligible
      ? {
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
        }
      : modeHistoryUnverified
        ? {
            state: 'not_selected' as const,
            decision: {
              selectedSourceType: null,
              selectedSourceName: null,
              selectedSnapshotId: null,
              selectedEffectiveAt: null,
              selectedCapturedAt: null,
              fallbackUsed: true,
              fallbackReason: 'provider_rejected',
              rejectedProviderReason: 'fx_mode_history_unverified',
              freshnessAgeSeconds: null,
            },
          }
        : useSettlementPricePolicy
          ? selectUsdKrwAtOrBefore({
              candidates: providerCandidates,
              valuationAt,
              tiingoModeAtInstant,
              isPositiveValue: (candidate) => isPositiveDecimal(candidate.rate),
            })
          : selectUsdKrwProviderSnapshot({
              workflow: sourceEligibilityWorkflow,
              candidates: providerCandidates,
              expectedSourceNames: pastInstant
                ? expectedPastLiveSources
                : providerEligibility.sourceNames,
              now: valuationAt,
              freshnessThresholdSeconds:
                providerEligibility.freshnessThresholdSeconds,
              isPositiveValue: (candidate) => isPositiveDecimal(candidate.rate),
            });

    if (providerSelection.state === 'selected') {
      return {
        snapshot: {
          ...providerSelection.snapshot,
          sourceDecision: providerSelection.decision,
        },
      };
    }

    const providerFailureEvidence = buildSelectionFailureEvidence({
      workflow: sourceEligibilityWorkflow,
      evaluationAt: valuationAt,
      eligibility: providerEligibility.eligible
        ? {
            ...providerEligibility,
            sourceNames: useSettlementPricePolicy
              ? querySourceNames
              : pastInstant
                ? expectedPastLiveSources
                : providerEligibility.sourceNames,
          }
        : providerEligibility,
      candidates: providerCandidates,
      selection: providerSelection,
      atOrBefore: useSettlementPricePolicy,
      tiingoModeAtInstant,
      isPositiveValue: (candidate) => isPositiveDecimal(candidate.rate),
    });

    if (modeHistoryUnverified) {
      return {
        snapshot: null,
        diagnosticContext: {
          failureStage: 'fx_rate_selection',
          entities: {},
          evidence: {
            ...providerFailureEvidence,
            manualFallback: {
              lookupPerformed: false,
              result: 'not_allowed',
              reason: 'fx_mode_history_unverified',
            },
          },
        },
      };
    }

    const fallbackSnapshot = await client.fxRateSnapshot.findFirst({
      where: {
        baseCurrency: CurrencyCode.USD,
        quoteCurrency: CurrencyCode.KRW,
        sourceType: FxRateSourceType.admin_manual,
        approvedByUserId: {
          not: null,
        },
        effectiveAt: {
          lte: valuationAt,
        },
        capturedAt: {
          lte: valuationAt,
        },
        ...(useSettlementPricePolicy
          ? {
              rate: {
                gt: 0,
              },
            }
          : {}),
      },
      orderBy: [
        { effectiveAt: 'desc' },
        { capturedAt: 'desc' },
        { createdAt: 'desc' },
      ],
      select: {
        id: true,
        baseCurrency: true,
        quoteCurrency: true,
        rate: true,
        sourceType: true,
        sourceName: true,
        effectiveAt: true,
        capturedAt: true,
        createdAt: true,
        approvedByUserId: true,
      },
    });

    const diagnosticContext: PortfolioValuationDiagnosticContext = {
      failureStage: 'fx_rate_selection',
      entities: {
        snapshotId: fallbackSnapshot?.id ?? providerCandidates[0]?.id,
      },
      evidence: {
        ...providerFailureEvidence,
        manualFallback: describeManualFallback({
          snapshot: fallbackSnapshot,
          evaluationAt: valuationAt,
          queryChecks: [
            'source_type_admin_manual',
            'approved',
            'effective_at_lte_evaluation',
            'captured_at_lte_evaluation',
            ...(useSettlementPricePolicy ? ['positive_value'] : []),
          ],
          reason: fallbackSnapshot
            ? 'candidate_returned_for_validation'
            : undefined,
          freshnessThresholdSeconds: useSettlementPricePolicy
            ? undefined
            : fxExecuteSnapshotFreshnessThresholdMs / 1000,
          positiveValue: fallbackSnapshot
            ? isPositiveDecimal(fallbackSnapshot.rate)
            : undefined,
        }),
      },
    };

    if (fallbackSnapshot) {
      return {
        diagnosticContext,
        snapshot: {
          ...fallbackSnapshot,
          sourceDecision: buildAdminManualFallbackDecision({
            selectedSnapshotId: fallbackSnapshot.id,
            selectedSourceName: fallbackSnapshot.sourceName,
            selectedEffectiveAt: fallbackSnapshot.effectiveAt,
            selectedCapturedAt: fallbackSnapshot.capturedAt,
            providerDecision: providerSelection.decision,
          }),
        },
      };
    }

    return { snapshot: null, diagnosticContext };
  }

  private getAssetPriceCurrency(
    asset: Pick<PositionAssetForSourceSelection, 'currencyCode'> & {
      priceCurrency?: CurrencyCode | null;
    },
  ): CurrencyCode {
    return asset.priceCurrency ?? asset.currencyCode;
  }
}
