import {
  minRecognizedTurnoverKrwAtMoneyScale,
  remainingRecognizedTurnoverKrw,
  type FinalQualificationEvaluation,
  type SeasonFinalQualificationCriteria,
} from './season-final-qualification';

/**
 * The caller's own final-ranking eligibility, one shape for both modes
 * (`GET /ranking/qualification`, `GET /general-seasons/qualification`;
 * docs/season-final-ranking-eligibility.md §8). Money is an 8-place string and
 * `remaining*` are already floored at 0, so a client never does arithmetic.
 *
 * `criteria.rule` names the season's rule. Every field an older app reads
 * still exists; the ones that belong to the other rule are null, which such an
 * app treats as an answer it does not know and shows nothing.
 */
export type QualificationData<Season> = {
  state: 'available' | 'not_applicable' | 'not_joined' | 'unavailable';
  season: Season | null;
  basis: 'provisional' | 'final' | null;
  asOf: string | null;
  criteria: {
    rule: 'investment' | 'turnover';
    minTradedInstrumentCount: number;
    /** Investment rule: the share of the starting assets, and it in KRW. */
    minInvestmentRatio: string | null;
    minInvestmentKrw: string | null;
    /** Turnover rule (older seasons). */
    minTurnoverRatio: string | null;
    minRecognizedTurnoverKrw: string | null;
  } | null;
  /** Investment rule: instruments that reached the minimum amount. */
  tradedInstrumentCount: number | null;
  recognizedTurnoverKrw: string | null;
  remainingTradedInstrumentCount: number | null;
  remainingRecognizedTurnoverKrw: string | null;
  tradedInstrumentRequirementMet: boolean | null;
  turnoverRequirementMet: boolean | null;
  qualified: boolean | null;
  reason?: string;
  message?: string;
};

export function qualificationAvailable<Season>(input: {
  season: Season;
  basis: 'provisional' | 'final';
  asOf: Date;
  criteria: SeasonFinalQualificationCriteria;
  evaluation: FinalQualificationEvaluation;
}): QualificationData<Season> {
  const { criteria, evaluation } = input;
  return {
    state: 'available',
    season: input.season,
    basis: input.basis,
    asOf: input.asOf.toISOString(),
    criteria: {
      rule: criteria.rule,
      minTradedInstrumentCount: criteria.minTradedInstrumentCount,
      minInvestmentRatio:
        criteria.rule === 'investment'
          ? criteria.minInvestmentRatio.toFixed(4)
          : null,
      minInvestmentKrw:
        criteria.rule === 'investment'
          ? criteria.minInvestmentKrw.toFixed(8)
          : null,
      minTurnoverRatio:
        criteria.rule === 'turnover'
          ? criteria.minTurnoverRatio.toFixed(4)
          : null,
      minRecognizedTurnoverKrw:
        minRecognizedTurnoverKrwAtMoneyScale(criteria)?.toFixed(8) ?? null,
    },
    tradedInstrumentCount: evaluation.tradedInstrumentCount,
    recognizedTurnoverKrw: evaluation.recognizedTurnoverKrw?.toFixed(8) ?? null,
    remainingTradedInstrumentCount: Math.max(
      criteria.minTradedInstrumentCount - evaluation.tradedInstrumentCount,
      0,
    ),
    remainingRecognizedTurnoverKrw:
      remainingRecognizedTurnoverKrw(criteria, evaluation)?.toFixed(8) ?? null,
    tradedInstrumentRequirementMet: evaluation.tradedInstrumentRequirementMet,
    turnoverRequirementMet: evaluation.turnoverRequirementMet,
    qualified: evaluation.qualified,
  };
}

export function qualificationFallback<Season>(
  state: 'not_applicable' | 'not_joined' | 'unavailable',
  season: Season | null,
  reason: string,
  message: string,
): QualificationData<Season> {
  return {
    state,
    season,
    basis: null,
    asOf: null,
    criteria: null,
    tradedInstrumentCount: null,
    recognizedTurnoverKrw: null,
    remainingTradedInstrumentCount: null,
    remainingRecognizedTurnoverKrw: null,
    tradedInstrumentRequirementMet: null,
    turnoverRequirementMet: null,
    qualified: null,
    reason,
    message,
  };
}
