import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { bodyOf, ok, userIdOf } from '../common/request-body';
import { LeagueMembershipService } from './league-membership.service';
import { LeagueReadService } from './league-read.service';

/** Friend leagues (docs/friend-league-contract.md §13). Authenticated by the
 * global access-token guard; every route checks membership itself. */
@Controller('api/v1/friend-leagues')
export class LeagueController {
  constructor(
    private readonly reads: LeagueReadService,
    private readonly membership: LeagueMembershipService,
  ) {}

  @Get()
  async list(@Req() request: AuthenticatedRequest) {
    return ok(await this.reads.list(userIdOf(request)));
  }

  @Post()
  async create(@Req() request: AuthenticatedRequest, @Body() body: unknown) {
    return ok(await this.membership.create(userIdOf(request), bodyOf(body)));
  }

  @Get('accounts')
  async accounts(@Req() request: AuthenticatedRequest) {
    return ok(await this.reads.accounts(userIdOf(request)));
  }

  @Get('home')
  async home(@Req() request: AuthenticatedRequest) {
    return ok(await this.reads.home(userIdOf(request)));
  }

  @Get('results')
  async results(@Req() request: AuthenticatedRequest) {
    return ok(await this.reads.results(userIdOf(request)));
  }

  @Get(':leagueId')
  async overview(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId') leagueId: string,
  ) {
    return ok(await this.reads.overview(userIdOf(request), leagueId));
  }

  @Post(':leagueId/viewed')
  @HttpCode(HttpStatus.OK)
  async viewed(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId') leagueId: string,
  ) {
    await this.membership.markViewed(userIdOf(request), leagueId);
    return ok({ leagueId });
  }

  @Delete(':leagueId/membership')
  async leave(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId') leagueId: string,
  ) {
    return ok(await this.membership.leave(userIdOf(request), leagueId));
  }

  @Put(':leagueId/account')
  async changeAccount(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId') leagueId: string,
    @Body() body: unknown,
  ) {
    await this.membership.changeAccount(
      userIdOf(request),
      leagueId,
      bodyOf(body).tradingAccountId,
    );
    return ok({ leagueId });
  }

  @Post(':leagueId/restart')
  @HttpCode(HttpStatus.OK)
  async restart(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId') leagueId: string,
  ) {
    await this.membership.restart(userIdOf(request), leagueId);
    return ok({ leagueId });
  }

  @Get(':leagueId/members')
  async members(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId') leagueId: string,
  ) {
    return ok(await this.reads.members(userIdOf(request), leagueId));
  }

  @Post(':leagueId/members/:memberId/remove')
  @HttpCode(HttpStatus.OK)
  async remove(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId') leagueId: string,
    @Param('memberId') memberId: string,
  ) {
    await this.membership.remove(userIdOf(request), leagueId, memberId);
    return ok({ memberId });
  }

  @Post(':leagueId/members/:memberId/allow')
  @HttpCode(HttpStatus.OK)
  async allow(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId') leagueId: string,
    @Param('memberId') memberId: string,
  ) {
    await this.membership.allow(userIdOf(request), leagueId, memberId);
    return ok({ memberId });
  }

  @Post(':leagueId/members/:memberId/owner')
  @HttpCode(HttpStatus.OK)
  async transferOwner(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId') leagueId: string,
    @Param('memberId') memberId: string,
  ) {
    await this.membership.transferOwner(userIdOf(request), leagueId, memberId);
    return ok({ memberId });
  }

  @Get(':leagueId/rounds')
  async rounds(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId') leagueId: string,
  ) {
    return ok(await this.reads.rounds(userIdOf(request), leagueId));
  }

  @Get(':leagueId/rounds/:roundId')
  async result(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId') leagueId: string,
    @Param('roundId') roundId: string,
  ) {
    return ok(await this.reads.result(userIdOf(request), leagueId, roundId));
  }

  @Post(':leagueId/rounds/:roundId/seen')
  @HttpCode(HttpStatus.OK)
  async seen(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId') leagueId: string,
    @Param('roundId') roundId: string,
  ) {
    await this.membership.markResultSeen(userIdOf(request), leagueId, roundId);
    return ok({ roundId });
  }
}
