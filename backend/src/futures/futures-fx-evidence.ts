import { setAdminDiagnosticContext } from '../common/admin-diagnostics';
import type { Prisma, TradingAccountMode } from '../generated/prisma/client';
import { findUsdKrwRatesAtOrBefore } from '../providers/fx-rate-snapshot-query';
import { SEASON_RULE_SELECT } from '../ranking/season-final-qualification';
import { futuresError } from './futures-error';

/**
 * The USD/KRW evidence a Futures execution pins
 * (docs/season-final-ranking-eligibility.md §3).
 *
 * Only a season WITH a final-ranking eligibility rule converts Futures
 * executions to KRW: a season account's own season, or the general season the
 * account has entered and that runs at the execution. The rate is selected
 * here, inside the execution transaction, by the settlement FX rule (provider
 * priority, then approved manual; effective and captured at or before the
 * execution) and stored on the execution row. Looking it up again at
 * settlement is not reproducible: a rate committed later — an ingestion row
 * stamped before the execution, a backdated insert — re-prices the execution,
 * and an execution committed while no rate existed blocks the whole season's
 * final settlement.
 *
 * So in a rule season an execution without evidence is refused before any
 * write; the caller's transaction rolls back with nothing changed. Everything
 * else returns null: no rate lookup and no new way to fail. The same condition
 * is a DB trigger on `futures_executions`.
 */
export async function pinFuturesExecutionFxEvidence(
  tx: Prisma.TransactionClient,
  input: {
    mode: TradingAccountMode;
    /** The season of a season account. */
    seasonId: string | null;
    tradingAccountId: string;
    executedAt: Date;
  },
): Promise<string | null> {
  const ruleSeasonId = await readRuleSeasonId(tx, input);
  if (!ruleSeasonId) return null;

  const instant = input.executedAt.toISOString();
  const evidence = (await findUsdKrwRatesAtOrBefore(tx, [instant])).get(
    instant,
  );
  if (evidence) {
    return evidence.snapshotId;
  }

  setAdminDiagnosticContext({
    failureStage: 'futures_fx_evidence_selection',
    entities: {
      [input.mode === 'general' ? 'generalSeasonId' : 'seasonId']: ruleSeasonId,
      tradingAccountId: input.tradingAccountId,
    },
    evidence: {
      evaluationAt: instant,
      rule: 'settlement_fx_rule_effective_and_captured_at_or_before_execution',
      checkState: 'no_usd_krw_evidence',
    },
    nextInvestigation: [
      'backend/docs/season-final-ranking-eligibility.md',
      'backend/src/providers/fx-rate-snapshot-query.ts',
    ],
  });
  futuresError(
    'FUTURES_FX_EVIDENCE_UNAVAILABLE',
    'USD/KRW evidence for this Season execution is unavailable. Please try again later.',
  );
}

/** The season with a rule this execution belongs to, or null. */
async function readRuleSeasonId(
  tx: Prisma.TransactionClient,
  input: Parameters<typeof pinFuturesExecutionFxEvidence>[1],
): Promise<string | null> {
  if (input.mode === 'general') {
    // The account row is held, so an entry cannot appear during this command;
    // a started season's rule is frozen (DB trigger).
    const entry = await tx.generalSeasonEntry.findFirst({
      where: {
        tradingAccountId: input.tradingAccountId,
        generalSeason: {
          finalRankingMinInstruments: { not: null },
          startAt: { lte: input.executedAt },
          endAt: { gt: input.executedAt },
        },
      },
      select: { generalSeasonId: true },
    });
    return entry?.generalSeasonId ?? null;
  }
  if (!input.seasonId) return null;
  // The season row is already held FOR SHARE by the trading lock, and the
  // rule is frozen once the season has left `upcoming` (DB trigger).
  const season = await tx.season.findUniqueOrThrow({
    where: { id: input.seasonId },
    select: SEASON_RULE_SELECT,
  });
  return Object.values(season).some((criterion) => criterion !== null)
    ? input.seasonId
    : null;
}
