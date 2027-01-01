import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { bodyOf, ok, userIdOf } from '../common/request-body';
import { LeagueInviteService } from './league-invite.service';

/** Invitations (docs/friend-league-contract.md §9, §13). Authenticated by the
 * global access-token guard; every league route checks membership itself. */
@Controller('api/v1/friend-leagues')
export class LeagueInviteController {
  constructor(private readonly invites: LeagueInviteService) {}

  /** `{ code }`, `{ token }` or `{ inviteId }`. */
  @Post('join/preview')
  @HttpCode(HttpStatus.OK)
  async preview(@Req() request: AuthenticatedRequest, @Body() body: unknown) {
    return ok(await this.invites.preview(userIdOf(request), bodyOf(body)));
  }

  /** The same, with the account to compete with. */
  @Post('join')
  @HttpCode(HttpStatus.OK)
  async join(@Req() request: AuthenticatedRequest, @Body() body: unknown) {
    return ok(await this.invites.join(userIdOf(request), bodyOf(body)));
  }

  @Post('invites/:inviteId/decline')
  @HttpCode(HttpStatus.OK)
  async decline(
    @Req() request: AuthenticatedRequest,
    @Param('inviteId') inviteId: string,
  ) {
    await this.invites.decline(userIdOf(request), inviteId);
    return ok({ inviteId });
  }

  @Post(':leagueId/invite-link')
  @HttpCode(HttpStatus.OK)
  async link(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId') leagueId: string,
  ) {
    return ok(await this.invites.link(userIdOf(request), leagueId));
  }

  @Get(':leagueId/friends')
  async friends(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId') leagueId: string,
  ) {
    return ok(await this.invites.friends(userIdOf(request), leagueId));
  }

  @Post(':leagueId/invites')
  @HttpCode(HttpStatus.OK)
  async invite(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId') leagueId: string,
    @Body() body: unknown,
  ) {
    return ok(
      await this.invites.invite(
        userIdOf(request),
        leagueId,
        bodyOf(body).userId,
      ),
    );
  }
}
