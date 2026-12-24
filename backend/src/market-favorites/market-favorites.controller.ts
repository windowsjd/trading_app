import { Controller, Delete, Get, Param, Put, Req } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { MarketFavoritesService } from './market-favorites.service';

/** Authenticated by the global access-token guard (no guest access); every
 * route is the caller's own (docs/market-favorites-contract.md). */
@Controller('api/v1/market-favorites')
export class MarketFavoritesController {
  constructor(private readonly favorites: MarketFavoritesService) {}

  @Get()
  list(@Req() request: AuthenticatedRequest) {
    return this.favorites.list(request.user?.userId);
  }

  @Put('assets/:assetId')
  addAsset(
    @Req() request: AuthenticatedRequest,
    @Param('assetId') assetId: string,
  ) {
    return this.favorites.addAsset(request.user?.userId, assetId);
  }

  @Delete('assets/:assetId')
  removeAsset(
    @Req() request: AuthenticatedRequest,
    @Param('assetId') assetId: string,
  ) {
    return this.favorites.remove(request.user?.userId, { assetId });
  }

  @Put('futures/:instrumentId')
  addFutures(
    @Req() request: AuthenticatedRequest,
    @Param('instrumentId') futuresInstrumentId: string,
  ) {
    return this.favorites.addFutures(request.user?.userId, futuresInstrumentId);
  }

  @Delete('futures/:instrumentId')
  removeFutures(
    @Req() request: AuthenticatedRequest,
    @Param('instrumentId') futuresInstrumentId: string,
  ) {
    return this.favorites.remove(request.user?.userId, { futuresInstrumentId });
  }
}
