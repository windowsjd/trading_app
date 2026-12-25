import { Module } from '@nestjs/common';
import { OpsJobLockService } from '../ops/ops-job-lock.service';
import { OpsJobRunService } from '../ops/ops-job-run.service';
import { OrdersModule } from '../orders/orders.module';
import { GeneralPerformanceModule } from '../portfolio/general-performance.module';
import { RankingModule } from '../ranking/ranking.module';
import { TradingAccountsModule } from '../trading-accounts/trading-accounts.module';
import { BoundaryPriceService } from './boundary-price.service';
import { GeneralSeasonCycleService } from './general-season-cycle.service';
import { GeneralSeasonEntryService } from './general-season-entry.service';
import { GeneralSeasonResetService } from './general-season-reset.service';
import { GeneralSeasonResetWriter } from './general-season-reset.writer';
import { GeneralSeasonWorker } from './general-season.worker';
import {
  GeneralSeasonEntryController,
  GeneralSeasonResetController,
  GeneralSeasonsController,
} from './general-seasons.controller';
import { GeneralSeasonsService } from './general-seasons.service';
import { SeasonBoundaryService } from './season-boundary.service';
import { SeasonRankingService } from './season-ranking.service';

/**
 * General-mode seasons (2026-12-25, docs/general-season-contract.md). Does
 * nothing until an operator approves a season; season mode never enters here.
 */
@Module({
  imports: [
    GeneralPerformanceModule,
    OrdersModule,
    RankingModule,
    TradingAccountsModule,
  ],
  controllers: [
    GeneralSeasonsController,
    GeneralSeasonEntryController,
    GeneralSeasonResetController,
  ],
  providers: [
    BoundaryPriceService,
    GeneralSeasonCycleService,
    GeneralSeasonEntryService,
    GeneralSeasonResetService,
    GeneralSeasonResetWriter,
    GeneralSeasonsService,
    GeneralSeasonWorker,
    SeasonBoundaryService,
    SeasonRankingService,
    OpsJobLockService,
    OpsJobRunService,
  ],
})
export class GeneralSeasonsModule {}
