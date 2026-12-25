import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { apiErrorCode } from '../common/api-error-code';
import { PrismaService } from '../prisma/prisma.service';
import { GENERAL_ACCOUNT_INITIAL_CAPITAL_KRW } from '../trading-accounts/general-account.policy';
import {
  TradingAccountAccessService,
  type OwnedTradingAccount,
} from '../trading-accounts/trading-account-access.service';
import { generalSeasonErrors } from './general-season-errors';
import { GeneralSeasonResetWriter } from './general-season-reset.writer';
import { findPendingBoundary, SEASON_SELECT } from './general-season-state';
import { FREE_RESET_LIMIT, generalSeasonPhase } from './general-season.policy';
import { RESET_TRANSACTION } from './season-boundary.service';
import { baselineColumns } from './season-entry';
import { SeasonRankingService } from './season-ranking.service';

export type SeasonResetBody = { seasonId?: unknown; idempotencyKey?: unknown };

type StoredReset = {
  id: string;
  generalSeasonId: string | null;
  sequence: number;
  resetAt: Date;
};

const STORED_RESET_SELECT = {
  id: true,
  generalSeasonId: true,
  sequence: true,
  resetAt: true,
} satisfies Prisma.GeneralAccountResetSelect;

const MAX_KEY_LENGTH = 255;

/**
 * The member's free reset during an active general season
 * (docs/general-season-contract.md §7). The season id is part of the command,
 * so a request that arrives late never spends the next season's reset; the
 * partial unique index on (account, season, source) is the limit itself.
 */
@Injectable()
export class GeneralSeasonResetService {
  private readonly logger = new Logger(GeneralSeasonResetService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: TradingAccountAccessService,
    private readonly writer: GeneralSeasonResetWriter,
    private readonly ranking: SeasonRankingService,
  ) {}

  async reset(
    userId: string | undefined,
    accountId: string,
    body: SeasonResetBody | undefined,
  ) {
    if (!userId) throw generalSeasonErrors.unauthorized();
    const seasonId = requiredText(body?.seasonId, 'seasonId is required.');
    const idempotencyKey = requiredText(
      body?.idempotencyKey,
      'idempotencyKey is required.',
    );
    const account = await this.access.getOwnedAccountOrThrow(userId, accountId);
    if (account.mode !== 'general')
      throw generalSeasonErrors.resetUnavailable('GENERAL_ACCOUNT_ONLY');

    let outcome: { stored: StoredReset; duplicate: boolean };
    try {
      outcome = await this.prisma.$transaction(
        (tx) => this.resetLocked(tx, account, seasonId, idempotencyKey),
        RESET_TRANSACTION,
      );
    } catch (caught) {
      if (!isUniqueViolation(caught)) throw caught;
      // Another command of this account committed first.
      const stored = await this.findByKey(
        this.prisma,
        account.id,
        idempotencyKey,
      );
      if (!stored) throw generalSeasonErrors.resetAlreadyUsed();
      outcome = { stored: sameSeason(stored, seasonId), duplicate: true };
    }

    const { stored, duplicate } = outcome;
    if (!duplicate) {
      this.logger.log(
        JSON.stringify({
          event: 'general_season_reset_committed',
          seasonId,
          tradingAccountId: account.id,
          resetId: stored.id,
        }),
      );
      // The reset stands without it: the next ranking pass includes it too.
      await this.ranking.republish(seasonId).catch((caught: unknown) =>
        this.logger.warn(
          JSON.stringify({
            event: 'general_season_republish_failed',
            seasonId,
            code: apiErrorCode(caught, 'REPUBLISH_FAILED'),
          }),
        ),
      );
    }
    return {
      success: true as const,
      data: {
        tradingAccountId: account.id,
        duplicate,
        resetId: stored.id,
        seasonId,
        sequence: stored.sequence,
        resetAt: stored.resetAt.toISOString(),
        totalAssetKrw: new Prisma.Decimal(
          GENERAL_ACCOUNT_INITIAL_CAPITAL_KRW,
        ).toFixed(8),
        remaining: FREE_RESET_LIMIT - 1,
      },
    };
  }

  private async resetLocked(
    tx: Prisma.TransactionClient,
    account: OwnedTradingAccount,
    seasonId: string,
    idempotencyKey: string,
  ): Promise<{ stored: StoredReset; duplicate: boolean }> {
    // The fence every money path of this account takes.
    const [locked] = await tx.$queryRaw<Array<{ status: string }>>`
      SELECT "status"::text AS "status" FROM "trading_accounts"
      WHERE "id" = ${account.id} AND "user_id" = ${account.userId}
      FOR UPDATE
    `;
    const replay = await this.findByKey(tx, account.id, idempotencyKey);
    if (replay)
      return { stored: sameSeason(replay, seasonId), duplicate: true };

    if (locked?.status !== 'active')
      throw generalSeasonErrors.resetUnavailable('TRADING_ACCOUNT_NOT_ACTIVE');
    const season = await tx.generalSeason.findUnique({
      where: { id: seasonId },
      select: SEASON_SELECT,
    });
    const now = new Date();
    if (!season || generalSeasonPhase(season, now) !== 'active')
      throw generalSeasonErrors.resetUnavailable('SEASON_NOT_ACTIVE');
    const used = await tx.generalAccountReset.findFirst({
      where: {
        tradingAccountId: account.id,
        generalSeasonId: seasonId,
        source: 'season_free',
      },
      select: { id: true },
    });
    if (used) throw generalSeasonErrors.resetAlreadyUsed();
    // The boundary total is rebuilt from rows this reset would clear.
    if (await findPendingBoundary(tx, account, now))
      throw generalSeasonErrors.resetUnavailable('TRANSITION_PENDING');

    const result = await this.writer.write(tx, {
      account,
      seasonId,
      source: 'season_free',
      idempotencyKey,
    });
    if (result.resetAt >= season.endAt)
      throw generalSeasonErrors.resetUnavailable('SEASON_NOT_ACTIVE');

    const baseline = baselineColumns({
      reason: 'season_reset',
      krw: new Prisma.Decimal(GENERAL_ACCOUNT_INITIAL_CAPITAL_KRW),
      at: result.resetAt,
      resetId: result.resetId,
    });
    // An account opened moments ago may not have its entry yet.
    await tx.generalSeasonEntry.upsert({
      where: {
        generalSeasonId_tradingAccountId: {
          generalSeasonId: seasonId,
          tradingAccountId: account.id,
        },
      },
      create: {
        generalSeasonId: seasonId,
        tradingAccountId: account.id,
        userId: account.userId,
        ...baseline,
      },
      update: { ...baseline, excludedAt: null, excludedReason: null },
      select: { id: true },
    });
    return {
      stored: {
        id: result.resetId,
        generalSeasonId: seasonId,
        sequence: result.sequence,
        resetAt: result.resetAt,
      },
      duplicate: false,
    };
  }

  private findByKey(
    client: Pick<Prisma.TransactionClient, 'generalAccountReset'>,
    tradingAccountId: string,
    idempotencyKey: string,
  ) {
    return client.generalAccountReset.findUnique({
      where: {
        tradingAccountId_idempotencyKey: { tradingAccountId, idempotencyKey },
      },
      select: STORED_RESET_SELECT,
    });
  }
}

/** The key's own first result, or a conflict when it meant another season. */
function sameSeason(stored: StoredReset, seasonId: string): StoredReset {
  if (stored.generalSeasonId !== seasonId)
    throw generalSeasonErrors.resetKeyConflict();
  return stored;
}

function requiredText(value: unknown, message: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (
    !text ||
    text.length > MAX_KEY_LENGTH ||
    // Control characters would make the value unloggable.
    // eslint-disable-next-line no-control-regex
    /[\u0000-\u001f\u007f]/u.test(text)
  )
    throw generalSeasonErrors.invalidRequest(message);
  return text;
}

function isUniqueViolation(caught: unknown): boolean {
  return (
    caught instanceof Prisma.PrismaClientKnownRequestError &&
    caught.code === 'P2002'
  );
}
