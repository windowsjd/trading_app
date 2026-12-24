import { Module } from '@nestjs/common';
import { MarketFavoritesController } from './market-favorites.controller';
import { MarketFavoritesService } from './market-favorites.service';

@Module({
  controllers: [MarketFavoritesController],
  providers: [MarketFavoritesService],
})
export class MarketFavoritesModule {}
