import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import {
  advanceGeneralPerformance,
  pickLatestSnapshot,
} from '../portfolio/general-performance.policy';
import { PrismaService } from '../prisma/prisma.service';
import { carryOverReset } from './league.policy';

type Tx = Prisma.TransactionClient;
const ONE = new Prisma.Decimal(1);

/**
 * Rebuilds the carry of entries whose account was reset without it
 * (league-reset-carry.ts gives up instead of holding a reset). The reset row
 * keeps the closing total and the snapshots keep the ended epoch's factor, so
 * the result is the one the reset would have written.
 */
@Injectable()
export class LeagueEpochRepairService {
  private readonly logger = new Logger(LeagueEpochRepairService.name);

  constructor(private readonly prisma: PrismaService) {}

  async repair(entryIds: readonly string[]): Promise<number> {
    let repaired = 0;
    for (const id of new Set(entryIds)) {
      try {
        if (await this.prisma.$transaction((tx) => this.repairOne(tx, id)))
          repaired++;
      } catch {
        this.logger.error(
          JSON.stringify({
            event: 'friend_league_epoch_repair_failed',
            entryId: id,
          }),
        );
      }
    }
    return repaired;
  }

  private async repairOne(tx: Tx, entryId: string): Promise<boolean> {
    await tx.$queryRaw`
      SELECT "id" FROM "friend_league_entries"
      WHERE "id" = ${entryId} FOR UPDATE`;
    const entry = await tx.friendLeagueEntry.findUnique({
      where: { id: entryId },
    });
    if (!entry?.tradingAccountId || entry.closingAt || entry.finalizedAt)
      return false;
    const resets = await tx.generalAccountReset.findMany({
      where: {
        tradingAccountId: entry.tradingAccountId,
        sequence: { gt: entry.epochSequence },
      },
      orderBy: { sequence: 'asc' },
      select: { sequence: true, resetAt: true, closingTotalAssetKrw: true },
    });
    if (resets.length === 0) return false;

    let { carryIndex, baseIndex, lastIndex, epochSequence } = entry;
    for (const reset of resets) {
      if (baseIndex) {
        const closing = await this.closingIndex(
          tx,
          entry.tradingAccountId,
          reset,
          reset.sequence === epochSequence + 1 ? lastIndex : null,
        );
        carryIndex = carryOverReset({
          carryIndex,
          baseIndex,
          closingIndex: closing ?? baseIndex,
        });
      }
      baseIndex = ONE;
      lastIndex = ONE;
      epochSequence = reset.sequence;
    }
    await tx.friendLeagueEntry.update({
      where: { id: entryId },
      data: { carryIndex, baseIndex, lastIndex, epochSequence },
      select: { id: true },
    });
    return true;
  }

  /** The ended epoch's factor at the reset; without a closing total, the last
   * index the league stored, then the last snapshot's own factor. */
  private async closingIndex(
    tx: Tx,
    tradingAccountId: string,
    reset: { resetAt: Date; closingTotalAssetKrw: Prisma.Decimal | null },
    lastIndex: Prisma.Decimal | null,
  ): Promise<Prisma.Decimal | null> {
    const newest = await tx.equitySnapshot.findFirst({
      where: { tradingAccountId, capturedAt: { lt: reset.resetAt } },
      orderBy: { capturedAt: 'desc' },
      select: { capturedAt: true },
    });
    const snapshot = newest
      ? pickLatestSnapshot(
          await tx.equitySnapshot.findMany({
            where: { tradingAccountId, capturedAt: newest.capturedAt },
            select: {
              id: true,
              snapshotReason: true,
              capturedAt: true,
              createdAt: true,
              totalAssetKrw: true,
              timeWeightedReturnFactor: true,
            },
          }),
        )
      : null;
    const factor = snapshot?.timeWeightedReturnFactor ?? null;
    if (!snapshot || factor === null) return lastIndex;
    if (reset.closingTotalAssetKrw === null) return lastIndex ?? factor;
    try {
      return advanceGeneralPerformance({
        previous: {
          totalAssetKrw: snapshot.totalAssetKrw,
          timeWeightedReturnFactor: factor,
        },
        currentTotalAssetKrw: reset.closingTotalAssetKrw,
        cumulativeExternalFundingKrw: '0',
      }).timeWeightedReturnFactor;
    } catch {
      return lastIndex ?? factor;
    }
  }
}
