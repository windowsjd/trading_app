import { Injectable } from '@nestjs/common';
import { Prisma, type SnapshotReason } from '../generated/prisma/client';
import { GeneralAccountPerformanceService } from '../portfolio/general-account-performance.service';
import {
  advanceGeneralPerformance,
  assertGeneralPerformanceStateConsistent,
  pickLatestSnapshot,
  type GeneralPerformanceState,
} from '../portfolio/general-performance.policy';
import {
  PortfolioValuationService,
  type PortfolioValuationSourceReads,
} from '../portfolio/portfolio-valuation.service';
import { PrismaService } from '../prisma/prisma.service';
import type { GeneralAccountIntegrityTarget } from '../trading-accounts/general-account-integrity';

/** An account's time-weighted factor at one instant, inside one epoch. */
export type AccountIndex = {
  index: Prisma.Decimal;
  /** 0 = never reset; n = after the n-th reset. */
  epochSequence: number;
  valuedAt: Date;
};

type StoredState = {
  epochSequence: number;
  /** Principal of the epoch as the ledger has it now. */
  principalKrw: Prisma.Decimal;
  state: GeneralPerformanceState;
};

/** The same price rules as the member's own portfolio, so a league return
 * moves exactly like the rate they see there. */
const WORKFLOW = 'home_live_valuation';
const CONCURRENCY = 4;
const CHUNK = 100;
/** More rows than this at one instant is damage, not a latest state. */
const LATEST_CANDIDATES = 32;

/**
 * Time-weighted indexes of league accounts. The formula is the existing one
 * (`advanceGeneralPerformance`); this only reads its inputs for many accounts
 * at once. Reads only: no snapshot, wallet or account row is written or
 * locked.
 */
@Injectable()
export class LeagueIndexService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly valuation: PortfolioValuationService,
    private readonly performance: GeneralAccountPerformanceService,
  ) {}

  /**
   * The index a member starts from: the full checks of the member's own
   * portfolio, inside the caller's transaction and account lock. Throws when
   * the account cannot be valued now.
   */
  async valueForStart(
    account: GeneralAccountIntegrityTarget,
    client: Prisma.TransactionClient,
    valuationAt = new Date(),
  ): Promise<AccountIndex> {
    const live = await this.performance.resolveLivePerformance({
      account,
      valuationAt,
      client,
      workflow: WORKFLOW,
    });
    return {
      index: live.advance.timeWeightedReturnFactor,
      epochSequence: live.funding.epoch.sequence,
      valuedAt: valuationAt,
    };
  }

  /**
   * Values each account once, four at a time, sharing every price read. An
   * account is left out when it cannot be valued now or when money entered it
   * or it was reset while it was being valued; its last value then stays.
   * `shouldStop` ends the pass early (time budget).
   */
  async valueMany(
    accountIds: readonly string[],
    valuationAt: Date,
    shouldStop: () => boolean = () => false,
  ): Promise<Map<string, AccountIndex>> {
    const values = new Map<string, AccountIndex>();
    const sourceReads: PortfolioValuationSourceReads = {
      client: this.prisma,
      valuationAtMs: valuationAt.getTime(),
      workflow: WORKFLOW,
      assetPrices: new Map(),
    };
    const ids = [...new Set(accountIds)];
    for (let start = 0; start < ids.length; start += CHUNK) {
      if (shouldStop()) break;
      const chunk = ids.slice(start, start + CHUNK);
      const before = await this.readStates(chunk);
      const totals = new Map<string, Prisma.Decimal>();
      let next = 0;
      const worker = async () => {
        while (next < chunk.length && !shouldStop()) {
          const id = chunk[next++];
          if (!before.has(id)) continue;
          try {
            const { totalAssetKrw } =
              await this.valuation.calculateTradingAccountValuation(
                id,
                valuationAt,
                WORKFLOW,
                this.prisma,
                sourceReads,
              );
            totals.set(id, new Prisma.Decimal(totalAssetKrw));
          } catch {
            // Not valuable now: counted by the caller as missing.
          }
        }
      };
      await Promise.all(Array.from({ length: CONCURRENCY }, worker));
      if (totals.size === 0) continue;
      const after = await this.readStates([...totals.keys()]);
      for (const [id, total] of totals) {
        const stored = before.get(id)!;
        const now = after.get(id);
        if (
          !now ||
          now.epochSequence !== stored.epochSequence ||
          !now.principalKrw.equals(stored.principalKrw)
        )
          continue;
        try {
          values.set(id, {
            index: advanceGeneralPerformance({
              previous: stored.state,
              currentTotalAssetKrw: total,
              cumulativeExternalFundingKrw: stored.principalKrw,
            }).timeWeightedReturnFactor,
            epochSequence: stored.epochSequence,
            valuedAt: valuationAt,
          });
        } catch {
          // A total that grew from zero without funding is never a return.
        }
      }
    }
    return values;
  }

  /**
   * The newest stored performance state of each account whose external funding
   * still matches the ledger (the continuity rule of
   * GeneralAccountPerformanceService, for many accounts in one statement).
   */
  private async readStates(
    accountIds: string[],
  ): Promise<Map<string, StoredState>> {
    const rows = await this.prisma.$queryRaw<
      Array<{
        accountId: string;
        epochSequence: number;
        principalKrw: Prisma.Decimal;
        id: string;
        snapshotReason: SnapshotReason;
        capturedAt: Date;
        createdAt: Date;
        totalAssetKrw: Prisma.Decimal;
        cumulativeExternalFundingKrw: Prisma.Decimal | null;
        investmentPnlKrw: Prisma.Decimal | null;
        timeWeightedReturnFactor: Prisma.Decimal | null;
        returnRate: Prisma.Decimal;
      }>
    >`
      SELECT a."id" AS "accountId",
        COALESCE(r."sequence", 0) AS "epochSequence",
        CASE WHEN r."sequence" IS NULL
          THEN a."initial_capital_krw" + f."rewards"
          ELSE r."target_krw_balance" + a."initial_capital_krw" + f."rewards"
            - r."lifetime_external_funding_krw"
        END AS "principalKrw",
        s."id", s."snapshot_reason" AS "snapshotReason",
        s."captured_at" AS "capturedAt", s."created_at" AS "createdAt",
        s."total_asset_krw" AS "totalAssetKrw",
        s."cumulative_external_funding_krw" AS "cumulativeExternalFundingKrw",
        s."investment_pnl_krw" AS "investmentPnlKrw",
        s."time_weighted_return_factor" AS "timeWeightedReturnFactor",
        s."return_rate" AS "returnRate"
      FROM "trading_accounts" a
      LEFT JOIN LATERAL (
        SELECT "sequence", "target_krw_balance", "lifetime_external_funding_krw"
        FROM "general_account_resets"
        WHERE "trading_account_id" = a."id"
        ORDER BY "sequence" DESC LIMIT 1
      ) r ON true
      CROSS JOIN LATERAL (
        SELECT COALESCE(sum("reward_amount_krw"), 0) AS "rewards"
        FROM "ad_reward_claims"
        WHERE "trading_account_id" = a."id" AND "status" = 'granted'
      ) f
      CROSS JOIN LATERAL (
        SELECT * FROM "equity_snapshots"
        WHERE "trading_account_id" = a."id"
          AND "captured_at" = (
            SELECT max("captured_at") FROM "equity_snapshots"
            WHERE "trading_account_id" = a."id")
        LIMIT ${LATEST_CANDIDATES + 1}
      ) s
      WHERE a."id" = ANY(${accountIds}::text[])
        AND a."mode" IN ('general', 'beginner')
    `;
    const byAccount = new Map<string, typeof rows>();
    for (const row of rows)
      byAccount.set(row.accountId, [
        ...(byAccount.get(row.accountId) ?? []),
        row,
      ]);
    const states = new Map<string, StoredState>();
    for (const [accountId, candidates] of byAccount) {
      if (candidates.length > LATEST_CANDIDATES) continue;
      const latest = pickLatestSnapshot(candidates);
      if (!latest || latest.snapshotReason === 'external_funding_before')
        continue;
      try {
        const state = assertGeneralPerformanceStateConsistent(
          latest,
          latest.id,
        );
        if (
          !state.cumulativeExternalFundingKrw
            .toDecimalPlaces(8)
            .equals(latest.principalKrw.toDecimalPlaces(8))
        )
          continue;
        states.set(accountId, {
          epochSequence: latest.epochSequence,
          principalKrw: latest.principalKrw,
          state,
        });
      } catch {
        // An inconsistent stored state is never advanced.
      }
    }
    return states;
  }
}
