import { canonicalCashWalletSetIssue } from '../wallets/canonical-cash-wallets';
import { validMark } from '../futures/futures-mark';
import { futuresDecimal, futuresPnl } from '../futures/futures-math';
import type { InstrumentWithAsset } from '../futures/futures.presenter';
import type {
  FuturesPosition,
  FuturesMarkSnapshot,
} from '../generated/prisma/client';
import {
  AssetPriceSourceType,
  AssetType,
  CurrencyCode,
  FxRateSourceType,
  Prisma,
  type WalletScope,
} from '../generated/prisma/client';
import {
  formatDecimalScale,
  formatMoneyScale8,
  returnRateScale,
} from '../fx/fx-decimal-policy';
import { fxExecuteSnapshotFreshnessThresholdMs } from '../fx/fx-execute-snapshot-policy';
import {
  isProviderWorkflowAllowed,
  type ProviderEligibleWorkflow,
  type SourceDecision,
} from '../providers/source-eligibility.policy';

type DecimalInput = string | Prisma.Decimal;

export type PortfolioFuturesPositionInput = FuturesPosition & {
  instrument: InstrumentWithAsset;
  mark: FuturesMarkSnapshot | null;
};

export type FuturesValuationComponents = {
  futuresUnrealizedPnlUsd: string;
  futuresUnrealizedPnlKrw: string;
  futuresValuationJson: Prisma.InputJsonObject;
};

export type PortfolioValuationDiagnosticContext = {
  failureStage?: string;
  entities?: Record<string, unknown>;
  evidence?: Record<string, unknown>;
};

export type PortfolioCashWalletInput = {
  walletScope: WalletScope;
  currencyCode: CurrencyCode;
  balanceAmount: DecimalInput;
};

export type PortfolioPositionInput = {
  assetId: string;
  assetType: AssetType;
  quantity: DecimalInput;
  averageCost: DecimalInput;
  currencyCode: CurrencyCode;
  realizedPnl: DecimalInput;
  priceCurrency?: CurrencyCode;
  settlementCurrency?: CurrencyCode;
  realizedPnlKrw?: DecimalInput;
  latestPriceSnapshot?: PortfolioAssetPriceSnapshotInput | null;
  priceSelectionDiagnosticContext?: PortfolioValuationDiagnosticContext;
};

export type PortfolioAssetPriceSnapshotInput = {
  id?: string;
  assetId: string;
  price: DecimalInput;
  /** Display/ingestion compatibility only; never a financial valuation input. */
  priceKrw?: DecimalInput | null;
  currencyCode: CurrencyCode;
  sourceType: AssetPriceSourceType;
  sourceName?: string | null;
  effectiveAt: Date;
  capturedAt: Date;
  createdAt: Date;
  sourceDecision?: SourceDecision;
};

export type PortfolioFxRateSnapshotInput = {
  id?: string;
  baseCurrency: CurrencyCode;
  quoteCurrency: CurrencyCode;
  rate: DecimalInput;
  sourceType: FxRateSourceType;
  sourceName?: string | null;
  effectiveAt: Date;
  capturedAt: Date;
  createdAt: Date;
  approvedByUserId?: string | null;
  sourceDecision?: SourceDecision;
};

export type PortfolioSourceSummary = {
  providerApiUsed: boolean;
  adminManualUsed: boolean;
  fallbackUsed: boolean;
  fallbackReasons: string[];
  rejectedProviderReasons: string[];
};

export type PortfolioValuationInput = {
  /**
   * Null for a general-mode (account-scoped) valuation: general accounts have
   * no SeasonParticipant. Exactly one of seasonParticipantId /
   * tradingAccountId identifies the subject.
   */
  seasonParticipantId: string | null;
  /** Set on the account-scoped path (작업 7); null on the legacy season path. */
  tradingAccountId?: string | null;
  /**
   * Basis of the SIMPLE returnRate below. Meaningful for season accounts
   * only — the general path ignores the resulting returnRate entirely and
   * uses the time-weighted factor from GeneralAccountPerformanceService.
   */
  initialCapitalKrw: DecimalInput;
  cashWallets: readonly PortfolioCashWalletInput[];
  positions: readonly PortfolioPositionInput[];
  futuresPositions?: readonly PortfolioFuturesPositionInput[];
  usdKrwSnapshot?: PortfolioFxRateSnapshotInput | null;
  usdKrwSelectionDiagnosticContext?: PortfolioValuationDiagnosticContext;
  valuationAt: Date;
  sourceEligibilityWorkflow?: ProviderEligibleWorkflow;
  enforceAdminManualFxFreshness?: boolean;
};

export type PortfolioValuationResult = Partial<FuturesValuationComponents> & {
  positionValues: Array<{ assetId: string; valueKrw: string }>;
  seasonParticipantId: string | null;
  tradingAccountId: string | null;
  totalAssetKrw: string;
  returnRate: string;
  krwCash: string;
  usdCashKrw: string;
  assetValueKrw: string;
  domesticStockValueKrw: string;
  usStockValueKrw: string;
  cryptoValueKrw: string;
  realizedPnlKrw: string;
  unrealizedPnlKrw: string;
  valuationAt: Date;
  sourceSummary: PortfolioSourceSummary;
  assetPriceSourceDecisions: Array<{
    assetId: string;
    sourceDecision: SourceDecision;
  }>;
  fxRateSourceDecision: SourceDecision | null;
  /** The USD/KRW rate this valuation converted with; null when it held no USD
   * value and so needed none. */
  usdKrwRate?: string | null;
};

export class PortfolioValuationError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly diagnosticContext?: PortfolioValuationDiagnosticContext,
  ) {
    super(message);
    this.name = 'PortfolioValuationError';
  }
}

export function calculatePortfolioValuation(
  input: PortfolioValuationInput,
): PortfolioValuationResult {
  const initialCapitalKrw = toDecimal(
    input.initialCapitalKrw,
    'initialCapitalKrw',
  );

  if (initialCapitalKrw.lte(0)) {
    throw new PortfolioValuationError(
      'INVALID_INITIAL_CAPITAL',
      'initialCapitalKrw must be greater than 0.',
    );
  }

  assertRequiredWallets(input.cashWallets);
  const futures = input.futuresPositions ?? [];
  // The F2 validator is shared with risk. No Spot/manual/zero fallback is possible.
  const futuresEvidence = futures.map((position) => {
    if (
      position.status !== 'open' ||
      position.tradingAccountId !== input.tradingAccountId ||
      position.instrumentId !== position.instrument.id ||
      position.quantity.lte(0)
    ) {
      // @diagnosticSurface internal: Portfolio callers project valuation failures to existing partial HTTP or Ops results.
      throw new PortfolioValuationError(
        'FUTURES_POSITION_INVALID',
        'Futures position scope could not be verified.',
      );
    }
    const mark = position.mark;
    if (!mark || !validMark(mark, position.instrument, input.valuationAt)) {
      // @diagnosticSurface internal: Shared Mark eligibility failure is projected by Portfolio partial and Batch boundaries.
      throw new PortfolioValuationError(
        mark ? 'FUTURES_MARK_STALE' : 'FUTURES_MARK_UNAVAILABLE',
        'Fresh Futures Mark Price is required to value this account.',
        {
          failureStage: 'futures_mark_valuation',
          entities: { instrumentId: position.instrumentId },
          evidence: { valuationAt: input.valuationAt, markAvailable: !!mark },
        },
      );
    }
    const pnl = futuresPnl(
      position.direction,
      position.averageEntryPrice,
      mark.price,
      position.quantity,
    );
    return {
      positionId: position.id,
      instrumentId: position.instrumentId,
      direction: position.direction,
      marginMode: position.marginMode,
      quantity: position.quantity.toFixed(8),
      averageEntryPrice: position.averageEntryPrice.toFixed(8),
      markSnapshotId: mark.id,
      symbol: mark.symbol,
      providerProduct: mark.providerProduct,
      currencyCode: mark.currencyCode,
      source: mark.source,
      markPrice: mark.price.toFixed(8),
      effectiveAt: mark.effectiveAt.toISOString(),
      capturedAt: mark.capturedAt.toISOString(),
      unrealizedPnlUsd: pnl.toFixed(8),
    };
  });
  const futuresPnlUsd = futuresEvidence.reduce(
    (sum, p) => sum.add(p.unrealizedPnlUsd),
    futuresDecimal('0'),
  );
  for (const position of input.positions) {
    assertPortfolioPosition(position);
  }

  const krwCash = sumWallets(input.cashWallets, CurrencyCode.KRW);
  const usdCash = sumWallets(input.cashWallets, CurrencyCode.USD);
  const needsUsdConversion =
    futures.length > 0 ||
    !usdCash.eq(0) ||
    input.positions.some(positionNeedsUsdConversion);
  const usdKrwRate = needsUsdConversion
    ? selectUsableUsdKrwRate(
        input.usdKrwSnapshot,
        input.valuationAt,
        input.sourceEligibilityWorkflow,
        input.enforceAdminManualFxFreshness,
        input.usdKrwSelectionDiagnosticContext,
      )
    : null;

  let usdCashKrw = new Prisma.Decimal(0);
  if (!usdCash.eq(0) && usdKrwRate) {
    usdCashKrw = usdCash.mul(usdKrwRate);
  }

  const positionValues: PortfolioValuationResult['positionValues'] = [];
  let assetValueKrw = new Prisma.Decimal(0);
  let domesticStockValueKrw = new Prisma.Decimal(0);
  let usStockValueKrw = new Prisma.Decimal(0);
  let cryptoValueKrw = new Prisma.Decimal(0);
  let realizedPnlKrw = new Prisma.Decimal(0);
  let unrealizedPnlKrw = new Prisma.Decimal(0);
  const assetPriceSourceDecisions: Array<{
    assetId: string;
    sourceDecision: SourceDecision;
  }> = [];

  for (const position of input.positions) {
    const quantity = toDecimal(position.quantity, 'position.quantity');
    const averageCost = toDecimal(position.averageCost, 'position.averageCost');
    const realizedPnlKrwDelta = toDecimal(
      position.realizedPnlKrw ?? '0',
      'position.realizedPnlKrw',
    );
    const hasOpenQuantity = !quantity.eq(0);

    if (!hasOpenQuantity && realizedPnlKrwDelta.eq(0)) {
      continue;
    }

    realizedPnlKrw = realizedPnlKrw.add(realizedPnlKrwDelta);

    if (!hasOpenQuantity) {
      continue;
    }

    const priceSnapshot = position.latestPriceSnapshot;
    if (!priceSnapshot) {
      throw new PortfolioValuationError(
        'ASSET_PRICE_UNAVAILABLE',
        `Asset price snapshot is unavailable for asset ${position.assetId}.`,
        {
          failureStage:
            position.priceSelectionDiagnosticContext?.failureStage ??
            'asset_price_selection',
          entities: {
            ...position.priceSelectionDiagnosticContext?.entities,
            assetId: position.assetId,
          },
          evidence: {
            ...position.priceSelectionDiagnosticContext?.evidence,
            valuationAt: input.valuationAt,
            selectionResult: 'REJECTED',
            rejectedReason:
              position.priceSelectionDiagnosticContext?.evidence
                ?.rejectedReason ?? 'snapshot_unavailable',
            normalCriteria: 'An eligible positive price snapshot is required.',
          },
        },
      );
    }

    assertEligibleAssetPriceSnapshot(
      priceSnapshot,
      position,
      input.valuationAt,
      input.sourceEligibilityWorkflow,
    );
    if (priceSnapshot.sourceDecision) {
      assetPriceSourceDecisions.push({
        assetId: position.assetId,
        sourceDecision: priceSnapshot.sourceDecision,
      });
    }

    const values = calculatePositionValuation({
      quantity,
      averageCost,
      currentPrice: toDecimal(priceSnapshot.price, 'assetPrice.price'),
      currencyCode: priceSnapshot.currencyCode,
      usdKrwRate,
    });
    const positionValueKrw = values.marketValueKrw;

    positionValues.push({
      assetId: position.assetId,
      valueKrw: formatMoneyScale8(positionValueKrw),
    });
    assetValueKrw = assetValueKrw.add(positionValueKrw);
    switch (position.assetType) {
      case AssetType.domestic_stock:
        domesticStockValueKrw = domesticStockValueKrw.add(positionValueKrw);
        break;
      case AssetType.us_stock:
        usStockValueKrw = usStockValueKrw.add(positionValueKrw);
        break;
      case AssetType.crypto:
        cryptoValueKrw = cryptoValueKrw.add(positionValueKrw);
        break;
    }
    unrealizedPnlKrw = unrealizedPnlKrw.add(values.unrealizedPnlKrw);
  }

  const futuresPnlKrw = futuresPnlUsd.mul(usdKrwRate ?? 0);
  const totalAssetKrw = krwCash
    .add(usdCashKrw)
    .add(assetValueKrw)
    .add(futuresPnlKrw);
  const returnRate = totalAssetKrw
    .sub(initialCapitalKrw)
    .div(initialCapitalKrw)
    .mul(100);

  return {
    positionValues,
    seasonParticipantId: input.seasonParticipantId,
    tradingAccountId: input.tradingAccountId ?? null,
    totalAssetKrw: formatMoneyScale8(totalAssetKrw),
    returnRate: formatDecimalScale(returnRate, returnRateScale),
    krwCash: formatMoneyScale8(krwCash),
    usdCashKrw: formatMoneyScale8(usdCashKrw),
    assetValueKrw: formatMoneyScale8(assetValueKrw),
    domesticStockValueKrw: formatMoneyScale8(domesticStockValueKrw),
    usStockValueKrw: formatMoneyScale8(usStockValueKrw),
    cryptoValueKrw: formatMoneyScale8(cryptoValueKrw),
    realizedPnlKrw: formatMoneyScale8(realizedPnlKrw),
    unrealizedPnlKrw: formatMoneyScale8(unrealizedPnlKrw),
    futuresUnrealizedPnlUsd: formatMoneyScale8(futuresPnlUsd),
    futuresUnrealizedPnlKrw: formatMoneyScale8(futuresPnlKrw),
    futuresValuationJson: {
      valuationAt: input.valuationAt.toISOString(),
      positions: futuresEvidence,
      usdKrw:
        futures.length > 0 && input.usdKrwSnapshot
          ? {
              snapshotId: input.usdKrwSnapshot.id ?? null,
              rate: usdKrwRate!.toString(),
              effectiveAt: input.usdKrwSnapshot.effectiveAt.toISOString(),
            }
          : null,
    },
    valuationAt: input.valuationAt,
    sourceSummary: buildPortfolioSourceSummary([
      ...assetPriceSourceDecisions.map((source) => source.sourceDecision),
      ...(input.usdKrwSnapshot?.sourceDecision
        ? [input.usdKrwSnapshot.sourceDecision]
        : []),
    ]),
    assetPriceSourceDecisions,
    fxRateSourceDecision: input.usdKrwSnapshot?.sourceDecision ?? null,
    usdKrwRate: usdKrwRate?.toString() ?? null,
  };
}

function buildPortfolioSourceSummary(
  decisions: readonly SourceDecision[],
): PortfolioSourceSummary {
  return {
    providerApiUsed: decisions.some(
      (decision) => decision.selectedSourceType === 'provider_api',
    ),
    adminManualUsed: decisions.some(
      (decision) => decision.selectedSourceType === 'admin_manual',
    ),
    fallbackUsed: decisions.some((decision) => decision.fallbackUsed),
    fallbackReasons: uniqueNonNull(
      decisions.map((decision) => decision.fallbackReason),
    ),
    rejectedProviderReasons: uniqueNonNull(
      decisions.map((decision) => decision.rejectedProviderReason),
    ),
  };
}

function uniqueNonNull(values: readonly (string | null)[]): string[] {
  return [
    ...new Set(values.filter((value): value is string => Boolean(value))),
  ];
}

export function isFxSnapshotStaleForPortfolioValuation(
  effectiveAt: Date,
  valuationAt: Date,
): boolean {
  return (
    valuationAt.getTime() - effectiveAt.getTime() >
    fxExecuteSnapshotFreshnessThresholdMs
  );
}

function assertRequiredWallets(wallets: readonly PortfolioCashWalletInput[]) {
  const issue = canonicalCashWalletSetIssue(wallets);
  if (issue === 'missing') {
    throw new PortfolioValuationError(
      'CASH_WALLET_UNAVAILABLE',
      'All four canonical cash wallets are required for portfolio valuation.',
    );
  }
  if (
    issue === 'invalid' ||
    wallets.some((wallet) =>
      toDecimal(wallet.balanceAmount, 'balanceAmount').lt(0),
    )
  ) {
    throw new PortfolioValuationError(
      'CASH_WALLET_INVALID',
      'Exactly one non-negative cash wallet per canonical scope/currency is required.',
    );
  }
}

function assertPortfolioPosition(position: PortfolioPositionInput) {
  if (
    toDecimal(position.quantity, 'position.quantity').lt(0) ||
    toDecimal(position.averageCost, 'position.averageCost').lt(0)
  ) {
    throw new PortfolioValuationError(
      'POSITION_INVALID',
      `Position quantity and average cost must be non-negative for ${position.assetId}.`,
    );
  }
  const priceCurrency = position.priceCurrency ?? position.currencyCode;
  const settlementCurrency =
    position.settlementCurrency ?? position.currencyCode;
  if (priceCurrency !== settlementCurrency) {
    throw new PortfolioValuationError(
      'ORDER_PRICE_SETTLEMENT_CURRENCY_NOT_SUPPORTED',
      'Separate price and settlement currencies are not supported for portfolio valuation yet.',
    );
  }
  if (settlementCurrency !== position.currencyCode) {
    throw new PortfolioValuationError(
      'ASSET_PRICE_UNAVAILABLE',
      `Position currency mismatch for asset ${position.assetId}.`,
    );
  }
}

/** Raw financial arithmetic. Callers format only at response/cache boundaries. */
export function calculatePositionValuation(input: {
  quantity: Prisma.Decimal;
  averageCost: Prisma.Decimal;
  currentPrice: Prisma.Decimal;
  currencyCode: CurrencyCode;
  usdKrwRate: Prisma.Decimal | null;
}) {
  const { quantity, averageCost, currentPrice, currencyCode, usdKrwRate } =
    input;
  const marketValueLocal = quantity.mul(currentPrice);
  const unrealizedPnlLocal = currentPrice.sub(averageCost).mul(quantity);
  return {
    currentPriceKrw: convertToKrw(currentPrice, currencyCode, usdKrwRate),
    marketValueLocal,
    marketValueKrw: convertToKrw(marketValueLocal, currencyCode, usdKrwRate),
    unrealizedPnlLocal,
    unrealizedPnlKrw: convertToKrw(
      unrealizedPnlLocal,
      currencyCode,
      usdKrwRate,
    ),
    returnRate: averageCost.eq(0)
      ? new Prisma.Decimal(0)
      : currentPrice.sub(averageCost).div(averageCost).mul(100),
  };
}

function sumWallets(
  wallets: readonly PortfolioCashWalletInput[],
  currencyCode: CurrencyCode,
): Prisma.Decimal {
  return wallets
    .filter((wallet) => wallet.currencyCode === currencyCode)
    .reduce(
      (sum, wallet) =>
        sum.add(toDecimal(wallet.balanceAmount, 'balanceAmount')),
      new Prisma.Decimal(0),
    );
}

function positionNeedsUsdConversion(position: PortfolioPositionInput): boolean {
  const quantity = toDecimal(position.quantity, 'position.quantity');

  return position.currencyCode === CurrencyCode.USD && !quantity.eq(0);
}

function selectUsableUsdKrwRate(
  snapshot: PortfolioFxRateSnapshotInput | null | undefined,
  valuationAt: Date,
  sourceEligibilityWorkflow?: ProviderEligibleWorkflow,
  enforceAdminManualFxFreshness = true,
  selectionDiagnosticContext?: PortfolioValuationDiagnosticContext,
): Prisma.Decimal {
  const failureContext = (
    reason: string,
  ): PortfolioValuationDiagnosticContext => ({
    ...selectionDiagnosticContext,
    evidence: {
      ...selectionDiagnosticContext?.evidence,
      rejectedReason: reason,
      ...(snapshot?.sourceType === FxRateSourceType.admin_manual
        ? {
            manualFallback: {
              ...(selectionDiagnosticContext?.evidence?.manualFallback as
                | Record<string, unknown>
                | undefined),
              result: 'rejected',
              reason,
            },
          }
        : {}),
    },
  });
  if (!snapshot) {
    throw new PortfolioValuationError(
      'FX_RATE_UNAVAILABLE',
      'USD/KRW FX rate snapshot is unavailable.',
      {
        failureStage:
          selectionDiagnosticContext?.failureStage ?? 'fx_rate_selection',
        entities: selectionDiagnosticContext?.entities,
        evidence: {
          ...selectionDiagnosticContext?.evidence,
          pair: 'USD/KRW',
          valuationAt,
          selectionResult: 'REJECTED',
          rejectedReason:
            selectionDiagnosticContext?.evidence?.rejectedReason ??
            'snapshot_unavailable',
          normalCriteria: 'An eligible positive USD/KRW snapshot is required.',
        },
      },
    );
  }

  if (
    snapshot.baseCurrency !== CurrencyCode.USD ||
    snapshot.quoteCurrency !== CurrencyCode.KRW
  ) {
    throw new PortfolioValuationError(
      'FX_RATE_UNAVAILABLE',
      'No eligible USD/KRW FX rate snapshot is available.',
      failureContext('source_or_pair_ineligible'),
    );
  }

  if (snapshot.sourceType === FxRateSourceType.admin_manual) {
    if (!snapshot.approvedByUserId) {
      throw new PortfolioValuationError(
        'FX_RATE_UNAVAILABLE',
        'No approved admin_manual USD/KRW FX rate snapshot is available.',
        failureContext('manual_approval_ineligible'),
      );
    }

    if (
      enforceAdminManualFxFreshness &&
      isFxSnapshotStaleForPortfolioValuation(snapshot.effectiveAt, valuationAt)
    ) {
      throw new PortfolioValuationError(
        'FX_RATE_STALE',
        'USD/KRW FX rate snapshot is stale.',
        {
          failureStage: 'fx_rate_freshness_validation',
          entities: { snapshotId: snapshot.id },
          evidence: {
            ...failureContext('effective_at_stale').evidence,
            pair: 'USD/KRW',
            sourceType: snapshot.sourceType,
            sourceName: snapshot.sourceName,
            effectiveAt: snapshot.effectiveAt,
            capturedAt: snapshot.capturedAt,
            valuationAt,
            freshnessAgeSeconds: Math.max(
              0,
              Math.floor(
                (valuationAt.getTime() - snapshot.effectiveAt.getTime()) / 1000,
              ),
            ),
            allowedFreshnessSeconds:
              fxExecuteSnapshotFreshnessThresholdMs / 1000,
            selectionResult: 'REJECTED',
            rejectedReason: 'effective_at_stale',
          },
        },
      );
    }
  } else if (
    snapshot.sourceType !== FxRateSourceType.provider_api ||
    !sourceEligibilityWorkflow ||
    !isProviderWorkflowAllowed(sourceEligibilityWorkflow)
  ) {
    throw new PortfolioValuationError(
      'FX_RATE_UNAVAILABLE',
      'No eligible USD/KRW FX rate snapshot is available.',
      failureContext('source_or_pair_ineligible'),
    );
  }

  if (snapshot.effectiveAt.getTime() > valuationAt.getTime()) {
    throw new PortfolioValuationError(
      'FX_RATE_UNAVAILABLE',
      'USD/KRW FX rate snapshot is not yet effective.',
      failureContext('effective_at_in_future'),
    );
  }

  const rate = toDecimal(snapshot.rate, 'fxRate.rate');
  if (rate.lte(0)) {
    throw new PortfolioValuationError(
      'FX_RATE_UNAVAILABLE',
      'USD/KRW FX rate must be greater than 0.',
      failureContext('non_positive_value'),
    );
  }

  return rate;
}

function assertEligibleAssetPriceSnapshot(
  snapshot: PortfolioAssetPriceSnapshotInput,
  position: PortfolioPositionInput,
  valuationAt: Date,
  sourceEligibilityWorkflow?: ProviderEligibleWorkflow,
) {
  if (snapshot.assetId !== position.assetId) {
    throw new PortfolioValuationError(
      'ASSET_PRICE_UNAVAILABLE',
      `Asset price snapshot assetId mismatch for asset ${position.assetId}.`,
    );
  }

  if (
    snapshot.sourceType !== AssetPriceSourceType.admin_manual &&
    (snapshot.sourceType !== AssetPriceSourceType.provider_api ||
      !sourceEligibilityWorkflow ||
      !isProviderWorkflowAllowed(sourceEligibilityWorkflow))
  ) {
    throw new PortfolioValuationError(
      'ASSET_PRICE_UNAVAILABLE',
      `Only eligible asset price snapshots are allowed for asset ${position.assetId}.`,
    );
  }

  if (snapshot.effectiveAt.getTime() > valuationAt.getTime()) {
    throw new PortfolioValuationError(
      'ASSET_PRICE_UNAVAILABLE',
      `Asset price snapshot is not yet effective for asset ${position.assetId}.`,
    );
  }

  if (snapshot.currencyCode !== position.currencyCode) {
    throw new PortfolioValuationError(
      'ASSET_PRICE_UNAVAILABLE',
      `Asset price currency mismatch for asset ${position.assetId}.`,
    );
  }

  const price = toDecimal(snapshot.price, 'assetPrice.price');
  if (price.lte(0)) {
    throw new PortfolioValuationError(
      'ASSET_PRICE_UNAVAILABLE',
      `Asset price must be greater than 0 for asset ${position.assetId}.`,
    );
  }
}

function convertToKrw(
  amount: Prisma.Decimal,
  currencyCode: CurrencyCode,
  usdKrwRate: Prisma.Decimal | null,
): Prisma.Decimal {
  if (currencyCode === CurrencyCode.KRW) {
    return amount;
  }

  if (!usdKrwRate) {
    throw new PortfolioValuationError(
      'FX_RATE_UNAVAILABLE',
      'USD/KRW FX rate snapshot is required for USD conversion.',
    );
  }

  return amount.mul(usdKrwRate);
}

function toDecimal(value: DecimalInput, fieldName: string): Prisma.Decimal {
  try {
    const decimal =
      typeof value === 'string' ? new Prisma.Decimal(value.trim()) : value;

    if (!(decimal instanceof Prisma.Decimal) || !decimal.isFinite()) {
      throw new Error();
    }

    return decimal;
  } catch {
    throw new PortfolioValuationError(
      'INVALID_DECIMAL',
      `${fieldName} must be a finite decimal.`,
    );
  }
}
