import { HttpStatus } from '@nestjs/common';
import {
  Prisma,
  type GeneralSeason,
  type GeneralSeasonEntry,
} from '../generated/prisma/client';
import { createApiError } from '../common/api-error';
import type { PortfolioValuationResult } from '../portfolio/portfolio-valuation.policy';
import { valuedFuturesPositions } from '../portfolio/valued-futures';
import {
  addInvestment,
  countRecognizedInstruments,
  investedKrw,
  minInvestmentKrw,
  type InstrumentInvestments,
} from '../ranking/investment-qualification';
import {
  failQualificationEvidence,
  finalQualificationErrorCodes,
  futuresInstrumentKey,
  readQualificationFills,
  spotInstrumentKey,
  type QualificationFillClient,
} from '../ranking/qualification-fills';
import {
  QUALIFICATION_ACCOUNT_BATCH_SIZE,
  type SeasonFinalQualificationCriteria,
} from '../ranking/season-final-qualification';

/**
 * Final-ranking eligibility of a general season (docs/general-season-contract
 * §5): the investment rule both modes share (investment-qualification.ts),
 * measured from the member's own baseline. What the member carried in counts
 * at the value the baseline itself was taken at, plus every buy and Futures
 * entry in [baselineAt, endAt). A reset moves the baseline, so whatever was
 * carried in or bought before it no longer counts.
 *
 * It decides only who gets a FINAL rank and tier. The live ranking keeps
 * showing everyone.
 */

export type GeneralSeasonRule = {
  minInstrumentCount: number;
  minInvestmentRatio: Prisma.Decimal;
};

/** NULL/NULL: a season from before the rule existed ranks everyone. */
export function resolveGeneralSeasonRule(
  season: Pick<
    GeneralSeason,
    'finalRankingMinInstruments' | 'finalRankingMinInvestmentRatio'
  >,
): GeneralSeasonRule | null {
  const count = season.finalRankingMinInstruments;
  const ratio = season.finalRankingMinInvestmentRatio;
  if (count === null && ratio === null) return null;
  if (count === null || ratio === null || count < 1 || !ratio.gt(0))
    throw createApiError(
      finalQualificationErrorCodes.CRITERIA_INVALID,
      'Season final ranking eligibility criteria are invalid.',
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  return { minInstrumentCount: count, minInvestmentRatio: ratio };
}

/** The season's rule in one member's own money. */
export function entryCriteria(
  rule: GeneralSeasonRule,
  baselineKrw: Prisma.Decimal,
): Extract<SeasonFinalQualificationCriteria, { rule: 'investment' }> {
  return {
    rule: 'investment',
    minTradedInstrumentCount: rule.minInstrumentCount,
    minInvestmentRatio: rule.minInvestmentRatio,
    minInvestmentKrw: minInvestmentKrw(baselineKrw, rule.minInvestmentRatio),
  };
}

/**
 * What a carry-over brings in, per instrument, from the very valuation its
 * baseline is: Spot at its valued KRW, Futures at the Mark position amount
 * (long and short added, not divided by leverage) and that valuation's rate.
 * Stored with the entry and never computed again.
 */
export function carriedInvestments(
  valuation: Pick<
    PortfolioValuationResult,
    'positionValues' | 'futuresValuationJson' | 'usdKrwRate'
  >,
): Record<string, string> {
  const investments: InstrumentInvestments = new Map();
  for (const position of valuation.positionValues)
    addInvestment(
      investments,
      spotInstrumentKey(position.assetId),
      new Prisma.Decimal(position.valueKrw),
    );
  for (const position of valuedFuturesPositions(valuation)) {
    if (!valuation.usdKrwRate)
      // @diagnosticSurface internal: a valuation with Futures positions always
      // converts USD; the entry transaction rolls back unchanged.
      throw new Error('A Futures valuation has no USD/KRW rate.');
    addInvestment(
      investments,
      futuresInstrumentKey(position.instrumentId),
      position.quantity.mul(position.markPrice).mul(valuation.usdKrwRate),
    );
  }
  return Object.fromEntries(
    [...investments].map(([instrument, krw]) => [instrument, krw.toFixed(8)]),
  );
}

export type QualifiableEntry = Pick<
  GeneralSeasonEntry,
  | 'id'
  | 'tradingAccountId'
  | 'baselineKrw'
  | 'baselineAt'
  | 'baselineReason'
  | 'carriedInvestmentsJson'
>;

const RESET_REASONS: ReadonlySet<string> = new Set([
  'transition_reset',
  'season_reset',
]);

/** The stored amounts; damage is an error, never "nothing was carried". */
function storedInvestments(entry: QualifiableEntry): InstrumentInvestments {
  // A reset leaves nothing to carry, whatever the column still says.
  if (RESET_REASONS.has(entry.baselineReason)) return new Map();
  const stored = entry.carriedInvestmentsJson;
  const amounts =
    stored && typeof stored === 'object' && !Array.isArray(stored)
      ? Object.entries(stored)
      : null;
  if (
    !amounts?.every(
      ([, krw]) => typeof krw === 'string' && /^\d+(\.\d{1,8})?$/u.test(krw),
    )
  )
    return failQualificationEvidence(
      finalQualificationErrorCodes.EXECUTION_EVIDENCE_INVALID,
      'A season entry has no usable record of what it carried in.',
      { generalSeasonEntryId: entry.id },
    );
  return new Map(
    amounts.map(([key, krw]) => [key, new Prisma.Decimal(krw as string)]),
  );
}

/**
 * How many instruments each entry has put enough into, up to the season's end.
 * Every given entry is in the result. Missing or contradictory fill or FX
 * evidence throws: settlement then writes nothing at all.
 */
export async function readEntryInstrumentCounts(
  client: QualificationFillClient,
  input: {
    season: { id: string; endAt: Date };
    rule: GeneralSeasonRule;
    entries: readonly QualifiableEntry[];
  },
): Promise<Map<string, number>> {
  const { season, rule, entries } = input;
  const counts = new Map<string, number>();
  for (
    let offset = 0;
    offset < entries.length;
    offset += QUALIFICATION_ACCOUNT_BATCH_SIZE
  ) {
    const batch = entries.slice(
      offset,
      offset + QUALIFICATION_ACCOUNT_BATCH_SIZE,
    );
    const byAccount = new Map(
      batch.map((entry) => [
        entry.tradingAccountId,
        { entry, investments: storedInvestments(entry) },
      ]),
    );
    const startAt = new Date(
      Math.min(...batch.map((entry) => entry.baselineAt.getTime())),
    );
    const fills = await readQualificationFills(client, {
      tradingAccountIds: [...byAccount.keys()],
      tradingAccount: {
        mode: 'general',
        generalSeasonEntries: { some: { generalSeasonId: season.id } },
      },
      window: { startAt, endAt: season.endAt },
      investmentsOnly: true,
      undatedSince: startAt,
      scope: { generalSeasonId: season.id },
    });
    for (const fill of fills) {
      const { entry, investments } = byAccount.get(fill.tradingAccountId)!;
      // The batch shares one window; each entry counts from its own baseline.
      if (fill.executedAt >= entry.baselineAt)
        addInvestment(investments, fill.instrument, investedKrw(fill));
    }
    for (const { entry, investments } of byAccount.values())
      counts.set(
        entry.id,
        entry.baselineKrw
          ? countRecognizedInstruments(
              investments,
              minInvestmentKrw(entry.baselineKrw, rule.minInvestmentRatio),
            )
          : 0,
      );
  }
  return counts;
}
