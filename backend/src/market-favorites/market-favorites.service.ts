import { HttpStatus, Injectable } from '@nestjs/common';
import { createApiError } from '../common/api-error';
import { PrismaService } from '../prisma/prisma.service';
import { SPOT_ASSET_WHERE } from '../providers/binance/binance-product-catalog';

type FavoriteTarget = { assetId: string } | { futuresInstrumentId: string };

/**
 * A member's starred market products (docs/market-favorites-contract.md).
 * Owned by the member, so every trading account sees the same stars. PUT and
 * DELETE are idempotent: a repeated or retried tap ends in the state it asked
 * for. The market list itself reads the stars through
 * `GET /assets?favoritesOnly=true`.
 */
@Injectable()
export class MarketFavoritesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string | undefined) {
    const member = this.member(userId);
    const rows = await this.prisma.marketFavorite.findMany({
      where: { userId: member },
      orderBy: { id: 'asc' },
      select: { assetId: true, futuresInstrumentId: true },
    });
    return {
      success: true as const,
      data: {
        assetIds: rows.flatMap((row) => row.assetId ?? []),
        futuresInstrumentIds: rows.flatMap(
          (row) => row.futuresInstrumentId ?? [],
        ),
      },
    };
  }

  /** Only a product the market lists: active, and not a Futures-only underlying. */
  async addAsset(userId: string | undefined, assetId: string) {
    const member = this.member(userId);
    const asset = await this.prisma.asset.findFirst({
      where: { ...SPOT_ASSET_WHERE, id: assetId, isActive: true },
      select: { id: true },
    });
    if (!asset)
      throw createApiError(
        'ASSET_NOT_FOUND',
        'Asset not found.',
        HttpStatus.NOT_FOUND,
      );
    return this.add(member, { assetId });
  }

  async addFutures(userId: string | undefined, futuresInstrumentId: string) {
    const member = this.member(userId);
    const instrument = await this.prisma.futuresInstrument.findFirst({
      where: { id: futuresInstrumentId, isActive: true },
      select: { id: true },
    });
    if (!instrument)
      throw createApiError(
        'FUTURES_INSTRUMENT_NOT_FOUND',
        'Futures instrument was not found.',
        HttpStatus.NOT_FOUND,
      );
    return this.add(member, { futuresInstrumentId });
  }

  async remove(userId: string | undefined, target: FavoriteTarget) {
    await this.prisma.marketFavorite.deleteMany({
      where: { userId: this.member(userId), ...target },
    });
    return { success: true as const, data: { favorited: false } };
  }

  private async add(userId: string, target: FavoriteTarget) {
    // ON CONFLICT DO NOTHING: concurrent taps leave one row.
    await this.prisma.marketFavorite.createMany({
      data: [{ userId, ...target }],
      skipDuplicates: true,
    });
    return { success: true as const, data: { favorited: true } };
  }

  private member(userId: string | undefined): string {
    if (!userId)
      throw createApiError(
        'UNAUTHORIZED',
        'Unauthorized',
        HttpStatus.UNAUTHORIZED,
      );
    return userId;
  }
}
