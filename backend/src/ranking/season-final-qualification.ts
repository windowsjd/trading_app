import { HttpStatus } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { createApiError } from '../common/api-error';
import { monetaryScale, roundDecimalHalfUp } from '../fx/fx-decimal-policy';
import {
  addInvestment,
  countRecognizedInstruments,
  investedKrw,
  minInvestmentKrw,
  type InstrumentInvestments,
} from './investment-qualification';
import {
  finalQualificationErrorCodes,
  readQualificationFills,
  type QualificationFill,
  type QualificationFillClient,
} from './qualification-fills';

export { finalQualificationErrorCodes } from './qualification-fills';

/**
 * Season final-ranking eligibility (docs/season-final-ranking-eligibility.md).
 *
 * A season MAY carry one of two rules, stored on its own row and frozen once
 * it starts. It only decides who enters the FINAL ranking. Provisional (daily)
 * ranking, returns, tie-breaks and every financial process are untouched.
 *
 *   investment (every season created since 2026-12-30): at least N instruments
 *     with at least `Season.initialCapitalKrw × minInvestmentRatio` put into
 *     each. Only buys and Futures opens/increases count, the latter at their
 *     position amount (see investment-qualification.ts).
 *
 *   turnover (seasons created before; never applied to a new one): at least N
 *     distinct traded instruments AND a recognized turnover of at least
 *     `Season.initialCapitalKrw × minTurnoverRatio`: every Spot fill's
 *     `grossAmount` (buy and sell) plus every user Futures execution's
 *     `notional ÷ leverage`.
 *
 * Both read the authoritative fills of the season account inside
 * [startAt, endAt). Fees, quotes, reservations, canceled/unfilled orders and
 * FX exchanges are not fills; risk liquidations and the Season final exit are
 * not `futures_executions` rows at all.
 *
 * Distinct instruments: one per Spot `assetId` and one per Futures
 * `instrumentId`, so BTC Spot and BTC Futures are two.
 */

type RuleBase = { minTradedInstrumentCount: number };
export type SeasonFinalQualificationCriteria =
  | (RuleBase & {
      rule: 'turnover';
      minTurnoverRatio: Prisma.Decimal;
      /** Season.initialCapitalKrw × ratio, exact (not rounded). */
      minRecognizedTurnoverKrw: Prisma.Decimal;
    })
  | (RuleBase & {
      rule: 'investment';
      minInvestmentRatio: Prisma.Decimal;
      /** Per instrument, on the 8-place money grid (rounded up). */
      minInvestmentKrw: Prisma.Decimal;
    });

export type SeasonFinalQualificationCriteriaSource = {
  initialCapitalKrw: Prisma.Decimal | string;
  /** All three are required: a reader that forgot one would misread the rule. */
  finalRankingMinTradedInstruments: number | null;
  finalRankingMinTurnoverRatio: Prisma.Decimal | string | null;
  finalRankingMinInvestmentRatio: Prisma.Decimal | string | null;
};

/** The season columns every reader of the rule selects. */
export const SEASON_RULE_SELECT = {
  finalRankingMinTradedInstruments: true,
  finalRankingMinTurnoverRatio: true,
  finalRankingMinInvestmentRatio: true,
} as const satisfies Prisma.SeasonSelect;

export type SeasonTradingActivity = {
  /** Investment rule: instruments that reached the minimum amount. Turnover
   * rule: distinct traded instruments. */
  tradedInstrumentCount: number;
  /** Turnover rule only (null otherwise): the raw Decimal sum rounded half-up
   * to 8 places, the stored and shown value. */
  recognizedTurnoverKrw: Prisma.Decimal | null;
};

export type FinalQualificationEvaluation = SeasonTradingActivity & {
  tradedInstrumentRequirementMet: boolean;
  /** Null under the investment rule, which has no turnover. */
  turnoverRequirementMet: boolean | null;
  qualified: boolean;
};

/** Accounts per read; bounds the rows held in memory during settlement. */
export const QUALIFICATION_ACCOUNT_BATCH_SIZE = 50;

/** All NULL is "no rule". A half-set, doubled or non-positive rule is damage. */
export function resolveSeasonFinalQualificationCriteria(
  season: SeasonFinalQualificationCriteriaSource,
): SeasonFinalQualificationCriteria | null {
  const minCount = season.finalRankingMinTradedInstruments ?? null;
  const turnoverRatio = optionalDecimal(season.finalRankingMinTurnoverRatio);
  const investmentRatio = optionalDecimal(
    season.finalRankingMinInvestmentRatio,
  );

  if (minCount === null && turnoverRatio === null && investmentRatio === null) {
    return null;
  }

  const ratio = turnoverRatio ?? investmentRatio;
  if (
    minCount === null ||
    ratio === null ||
    (turnoverRatio !== null && investmentRatio !== null) ||
    !Number.isSafeInteger(minCount) ||
    minCount < 1 ||
    !ratio.gt(0)
  ) {
    throw createApiError(
      finalQualificationErrorCodes.CRITERIA_INVALID,
      'Season final ranking eligibility criteria are invalid.',
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  }

  return turnoverRatio !== null
    ? {
        rule: 'turnover',
        minTradedInstrumentCount: minCount,
        minTurnoverRatio: ratio,
        minRecognizedTurnoverKrw: new Prisma.Decimal(
          season.initialCapitalKrw,
        ).mul(ratio),
      }
    : {
        rule: 'investment',
        minTradedInstrumentCount: minCount,
        minInvestmentRatio: ratio,
        minInvestmentKrw: minInvestmentKrw(season.initialCapitalKrw, ratio),
      };
}

function optionalDecimal(
  value: Prisma.Decimal | string | null | undefined,
): Prisma.Decimal | null {
  return value === null || value === undefined
    ? null
    : new Prisma.Decimal(value);
}

/**
 * Inclusive: exactly the threshold qualifies. The comparisons use the 8-place
 * values a user is shown, so the shown value and the decision never disagree.
 */
export function evaluateFinalQualification(
  criteria: SeasonFinalQualificationCriteria,
  activity: SeasonTradingActivity,
): FinalQualificationEvaluation {
  const tradedInstrumentRequirementMet =
    activity.tradedInstrumentCount >= criteria.minTradedInstrumentCount;
  const turnoverRequirementMet =
    criteria.rule === 'turnover'
      ? recognizedTurnover(activity).gte(criteria.minRecognizedTurnoverKrw)
      : null;

  return {
    ...activity,
    tradedInstrumentRequirementMet,
    turnoverRequirementMet,
    qualified:
      tradedInstrumentRequirementMet && turnoverRequirementMet !== false,
  };
}

/** A turnover-rule verdict without its turnover is damage, never zero. */
function recognizedTurnover(activity: SeasonTradingActivity): Prisma.Decimal {
  if (activity.recognizedTurnoverKrw === null) {
    throw createApiError(
      finalQualificationErrorCodes.EXECUTION_EVIDENCE_INVALID,
      'The recognized turnover of a season with a turnover rule is missing.',
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  }
  return activity.recognizedTurnoverKrw;
}

/**
 * The turnover threshold on the 8-place money grid, rounded UP: for an 8-place
 * turnover T, `T >= exact` and `T >= ceil8(exact)` are the same test. Null
 * under the investment rule.
 */
export function minRecognizedTurnoverKrwAtMoneyScale(
  criteria: SeasonFinalQualificationCriteria,
): Prisma.Decimal | null {
  return criteria.rule === 'turnover'
    ? criteria.minRecognizedTurnoverKrw.toDecimalPlaces(
        monetaryScale,
        Prisma.Decimal.ROUND_UP,
      )
    : null;
}

export function remainingRecognizedTurnoverKrw(
  criteria: SeasonFinalQualificationCriteria,
  activity: SeasonTradingActivity,
): Prisma.Decimal | null {
  const minimum = minRecognizedTurnoverKrwAtMoneyScale(criteria);
  if (minimum === null) return null;
  const remaining = minimum.sub(recognizedTurnover(activity));
  return remaining.gt(0) ? remaining : new Prisma.Decimal(0);
}

/**
 * Trading activity of each given season account inside the season window,
 * measured by the season's own rule.
 *
 * The caller passes accounts it has already verified as this season's
 * participant accounts; the reads also filter through the account's own
 * participant relation, so another season's or another account's fills can
 * never be counted. Every given account is present in the result.
 */
export async function readSeasonTradingActivity(
  client: QualificationFillClient,
  input: {
    season: { id: string; startAt: Date; endAt: Date };
    criteria: SeasonFinalQualificationCriteria;
    tradingAccountIds: readonly string[];
  },
): Promise<Map<string, SeasonTradingActivity>> {
  const { season, criteria } = input;
  const result = new Map<string, SeasonTradingActivity>();
  const accountIds = [...new Set(input.tradingAccountIds)];

  for (
    let offset = 0;
    offset < accountIds.length;
    offset += QUALIFICATION_ACCOUNT_BATCH_SIZE
  ) {
    const batch = accountIds.slice(
      offset,
      offset + QUALIFICATION_ACCOUNT_BATCH_SIZE,
    );
    const fills = new Map<string, QualificationFill[]>(
      batch.map((accountId) => [accountId, []]),
    );
    for (const fill of await readQualificationFills(client, {
      tradingAccountIds: batch,
      tradingAccount: { seasonParticipant: { seasonId: season.id } },
      window: season,
      investmentsOnly: criteria.rule === 'investment',
      scope: { seasonId: season.id },
    })) {
      fills.get(fill.tradingAccountId)!.push(fill);
    }
    for (const [accountId, accountFills] of fills) {
      result.set(
        accountId,
        criteria.rule === 'investment'
          ? {
              tradedInstrumentCount: countRecognizedInstruments(
                sumInvestments(accountFills),
                criteria.minInvestmentKrw,
              ),
              recognizedTurnoverKrw: null,
            }
          : turnoverActivity(accountFills),
      );
    }
  }

  return result;
}

function sumInvestments(fills: QualificationFill[]): InstrumentInvestments {
  const investments: InstrumentInvestments = new Map();
  for (const fill of fills)
    addInvestment(investments, fill.instrument, investedKrw(fill));
  return investments;
}

/** The rule of seasons created before 2026-12-30, unchanged. */
function turnoverActivity(fills: QualificationFill[]): SeasonTradingActivity {
  const instruments = new Set<string>();
  let turnover = new Prisma.Decimal(0);
  for (const fill of fills) {
    instruments.add(fill.instrument);
    const own =
      fill.leverage === 1 ? fill.amount : fill.amount.div(fill.leverage);
    turnover = turnover.add(fill.krwRate ? own.mul(fill.krwRate) : own);
  }
  return {
    tradedInstrumentCount: instruments.size,
    recognizedTurnoverKrw: roundDecimalHalfUp(turnover, monetaryScale),
  };
}
