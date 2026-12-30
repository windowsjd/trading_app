import { Injectable, Logger } from '@nestjs/common';
import { Prisma, type GeneralSeasonEntry } from '../generated/prisma/client';
import { PortfolioValuationService } from '../portfolio/portfolio-valuation.service';
import { PrismaService } from '../prisma/prisma.service';
import { GENERAL_ACCOUNT_INITIAL_CAPITAL_KRW } from '../trading-accounts/general-account.policy';
import {
  TradingAccountAccessService,
  type OwnedTradingAccount,
} from '../trading-accounts/trading-account-access.service';
import { generalSeasonErrors, requiredText } from './general-season-errors';
import {
  GeneralSeasonResetWriter,
  isUnvaluableNow,
} from './general-season-reset.writer';
import { findPendingClosing, SEASON_SELECT } from './general-season-state';
import { generalSeasonPhase } from './general-season.policy';
import { SeasonBoundaryService } from './season-boundary.service';
import { carriedInvestments } from './season-qualification';
import {
  baselineColumns,
  SEASON_ACCOUNT_TRANSACTION,
  type EntryBaseline,
} from './season-entry';

export type SeasonEntryChoice = 'carry_over' | 'reset';
export type SeasonEntryBody = { seasonId?: unknown; choice?: unknown };

type StoredEntry = Pick<
  GeneralSeasonEntry,
  'baselineKrw' | 'baselineAt' | 'createdAt'
>;

/**
 * A member's first entry into the running general season
 * (docs/general-season-contract.md §6), and the only way in, also for an
 * account opened during the season: 이어가기 keeps the account and takes
 * its total now as the season's baseline, 초기화 clears it first. The entry
 * row IS the confirmation — once per account and season, by the account lock
 * and the unique index — so a retry of the same choice finds its own result
 * and the other choice is refused. A failure leaves everything as it was.
 */
@Injectable()
export class GeneralSeasonEntryService {
  private readonly logger = new Logger(GeneralSeasonEntryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: TradingAccountAccessService,
    private readonly valuation: PortfolioValuationService,
    private readonly boundaries: SeasonBoundaryService,
    private readonly resetWriter: GeneralSeasonResetWriter,
  ) {}

  async enter(
    userId: string | undefined,
    accountId: string,
    body: SeasonEntryBody | undefined,
  ) {
    if (!userId) throw generalSeasonErrors.unauthorized();
    const seasonId = requiredText(body?.seasonId, 'seasonId is required.');
    const choice = body?.choice;
    if (choice !== 'carry_over' && choice !== 'reset')
      throw generalSeasonErrors.invalidRequest(
        'choice must be carry_over or reset.',
      );
    const account = await this.access.getOwnedAccountOrThrow(userId, accountId);
    if (account.mode !== 'general')
      throw generalSeasonErrors.entryUnavailable('GENERAL_ACCOUNT_ONLY');

    // A reset clears what an ended season's closing total is rebuilt from, so
    // this member's own totals are secured first, without the worker's queue.
    if (choice === 'reset')
      await this.boundaries.closeAccountSeasons(account.id, new Date());
    const { entry, duplicate } = await this.prisma.$transaction(
      (tx) => this.enterLocked(tx, account, seasonId, choice),
      SEASON_ACCOUNT_TRANSACTION,
    );
    if (!duplicate)
      this.logger.log(
        JSON.stringify({
          event: 'general_season_entered',
          seasonId,
          tradingAccountId: account.id,
          choice,
        }),
      );
    return {
      success: true as const,
      data: {
        tradingAccountId: account.id,
        seasonId,
        choice,
        duplicate,
        enteredAt: entry.createdAt.toISOString(),
        baselineKrw: entry.baselineKrw?.toFixed(8) ?? null,
        baselineAt: entry.baselineAt.toISOString(),
      },
    };
  }

  private async enterLocked(
    tx: Prisma.TransactionClient,
    account: OwnedTradingAccount,
    seasonId: string,
    choice: SeasonEntryChoice,
  ): Promise<{ entry: StoredEntry; duplicate: boolean }> {
    // The fence every money path of this account takes.
    const [locked] = await tx.$queryRaw<Array<{ status: string }>>`
      SELECT "status"::text AS "status" FROM "trading_accounts"
      WHERE "id" = ${account.id} AND "user_id" = ${account.userId}
      FOR UPDATE
    `;
    const season = await tx.generalSeason.findUnique({
      where: { id: seasonId },
      select: SEASON_SELECT,
    });
    // Whatever the season is by now: a finished entry answers its own retry.
    const existing = await tx.generalSeasonEntry.findUnique({
      where: {
        generalSeasonId_tradingAccountId: {
          generalSeasonId: seasonId,
          tradingAccountId: account.id,
        },
      },
    });
    if (existing) {
      const transitionReset = await tx.generalAccountReset.findFirst({
        where: {
          tradingAccountId: account.id,
          generalSeasonId: seasonId,
          source: 'season_transition',
        },
        select: { id: true },
      });
      if ((transitionReset ? 'reset' : 'carry_over') !== choice)
        throw generalSeasonErrors.alreadyEntered();
      return { entry: existing, duplicate: true };
    }

    const now = new Date();
    if (locked?.status !== 'active')
      throw generalSeasonErrors.entryUnavailable('TRADING_ACCOUNT_NOT_ACTIVE');
    if (!season || generalSeasonPhase(season, now) !== 'active')
      throw generalSeasonErrors.entryUnavailable('SEASON_NOT_ACTIVE');

    const baseline =
      choice === 'reset'
        ? await this.resetForEntry(tx, account, seasonId, now)
        : await this.carryOver(tx, account.id, now);
    const { id } = await tx.generalSeasonEntry.create({
      data: {
        generalSeasonId: seasonId,
        tradingAccountId: account.id,
        userId: account.userId,
        ...baselineColumns(baseline),
      },
      select: { id: true },
    });
    // The confirmation instant, by the database's clock and as late as this
    // transaction can say it: assertGeneralSeasonEntered refuses every
    // command that began before it.
    await tx.$executeRaw`
      UPDATE "general_season_entries"
      SET "created_at" = clock_timestamp() AT TIME ZONE 'UTC'
      WHERE "id" = ${id}
    `;
    const entry = await tx.generalSeasonEntry.findUniqueOrThrow({
      where: { id },
      select: { baselineKrw: true, baselineAt: true, createdAt: true },
    });
    // Valuing or clearing took time: an entry never starts after the end.
    if (new Date() >= season.endAt)
      throw generalSeasonErrors.entryUnavailable('SEASON_NOT_ACTIVE');
    return { entry, duplicate: false };
  }

  /** Total assets now, by the policy every later ranking refresh uses, so the
   * season return starts at exactly 0%. The same valuation says what each held
   * instrument was worth: that much counts as invested in it (§5). Nothing
   * else about the account moves. */
  private async carryOver(
    tx: Prisma.TransactionClient,
    tradingAccountId: string,
    now: Date,
  ): Promise<EntryBaseline> {
    try {
      const valuation = await this.valuation.calculateTradingAccountValuation(
        tradingAccountId,
        now,
        'live_portfolio_valuation',
        tx,
      );
      return {
        reason: 'carry_over',
        krw: new Prisma.Decimal(valuation.totalAssetKrw),
        at: now,
        investments: carriedInvestments(valuation),
      };
    } catch (caught) {
      // Unknown is not zero: no baseline is made up.
      if (isUnvaluableNow(caught))
        throw generalSeasonErrors.entryUnavailable('VALUATION_UNAVAILABLE');
      throw caught;
    }
  }

  private async resetForEntry(
    tx: Prisma.TransactionClient,
    account: OwnedTradingAccount,
    seasonId: string,
    now: Date,
  ): Promise<EntryBaseline> {
    if (await findPendingClosing(tx, account, now))
      throw generalSeasonErrors.entryUnavailable('PREVIOUS_SEASON_PENDING');
    const reset = await this.resetWriter.write(tx, {
      account,
      seasonId,
      source: 'season_transition',
      idempotencyKey: null,
    });
    return {
      reason: 'transition_reset',
      krw: new Prisma.Decimal(GENERAL_ACCOUNT_INITIAL_CAPITAL_KRW),
      at: reset.resetAt,
      resetId: reset.resetId,
    };
  }
}
