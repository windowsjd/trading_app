import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { Request } from 'express';
import { ScalarQueryPipe } from '../common/scalar-query.pipe';
import type { RankingQuery } from '../ranking/ranking.service';
import {
  GeneralSeasonEntryService,
  type SeasonEntryBody,
} from './general-season-entry.service';
import {
  GeneralSeasonResetService,
  type SeasonResetBody,
} from './general-season-reset.service';
import { GeneralSeasonsService } from './general-seasons.service';

type AuthenticatedRequest = Request & { user?: { userId?: string } };

/** General-mode seasons (docs/general-season-contract.md §10). Separate from
 * season mode's `/seasons` and `/ranking` in every read and write. */
@Controller('api/v1/general-seasons')
export class GeneralSeasonsController {
  constructor(private readonly seasons: GeneralSeasonsService) {}

  @Get('current')
  getCurrent(@Req() request: AuthenticatedRequest) {
    return this.seasons.getCurrent(request.user?.userId);
  }

  @Get('ranking')
  getRanking(
    @Req() request: AuthenticatedRequest,
    @Query(
      new ScalarQueryPipe({
        seasonId: 'VALIDATION_ERROR',
        rankingDate: 'INVALID_RANKING_DATE',
        rankType: 'INVALID_RANK_TYPE',
        capturedAt: 'INVALID_RANKING_CAPTURED_AT',
        scope: 'INVALID_RANKING_SCOPE',
        limit: 'INVALID_LIMIT',
        offset: 'INVALID_OFFSET',
        anchor: 'INVALID_RANKING_ANCHOR',
      } satisfies Record<keyof RankingQuery, string>),
    )
    query: RankingQuery,
  ) {
    return this.seasons.getRanking(request.user?.userId, query);
  }

  /** Season mode's `GET /ranking/qualification`, for the general season. */
  @Get('qualification')
  getQualification(
    @Req() request: AuthenticatedRequest,
    @Query(new ScalarQueryPipe({ seasonId: 'VALIDATION_ERROR' }))
    query: { seasonId?: string },
  ) {
    return this.seasons.getQualification(request.user?.userId, query);
  }

  @Get('results')
  getResults(@Req() request: AuthenticatedRequest) {
    return this.seasons.getResults(request.user?.userId);
  }

  @Get('users/:userId/summary')
  getUserSummary(
    @Req() request: AuthenticatedRequest,
    @Param('userId') userId: string,
  ) {
    return this.seasons.getUserSummary(request.user?.userId, userId);
  }

  /** Retired: nothing is chosen before a season starts. Old apps get a refusal. */
  @Put(':seasonId/choice')
  putChoice(@Req() request: AuthenticatedRequest): never {
    return this.seasons.refuseChoice(request.user?.userId);
  }
}

/** 자산 이어가기 / 자산 초기화 at the first entry into a running season. */
@Controller('api/v1/trading-accounts/:accountId/season-entry')
export class GeneralSeasonEntryController {
  constructor(private readonly entries: GeneralSeasonEntryService) {}

  @Post()
  @HttpCode(200)
  enter(
    @Req() request: AuthenticatedRequest,
    @Param('accountId') accountId: string,
    @Body() body: SeasonEntryBody,
  ) {
    return this.entries.enter(request.user?.userId, accountId, body);
  }
}

/** The free reset: account-scoped like every finance route. */
@Controller('api/v1/trading-accounts/:accountId/season-reset')
export class GeneralSeasonResetController {
  constructor(private readonly resets: GeneralSeasonResetService) {}

  @Post()
  @HttpCode(200)
  reset(
    @Req() request: AuthenticatedRequest,
    @Param('accountId') accountId: string,
    @Body() body: SeasonResetBody,
  ) {
    return this.resets.reset(request.user?.userId, accountId, body);
  }
}
