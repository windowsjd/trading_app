import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { bodyOf, ok, userIdOf } from '../common/request-body';
import { UserBlockService } from './user-block.service';

/** A member's own blocks (docs/friend-league-contract.md §11, §13).
 * Authenticated by the global access-token guard. */
@Controller('api/v1/blocks')
export class BlocksController {
  constructor(private readonly blocks: UserBlockService) {}

  @Get()
  async list(@Req() request: AuthenticatedRequest) {
    return ok(await this.blocks.list(userIdOf(request)));
  }

  /** `{ postId }`, `{ commentId }` or `{ leagueId, memberId }`. */
  @Post()
  @HttpCode(HttpStatus.OK)
  async block(@Req() request: AuthenticatedRequest, @Body() body: unknown) {
    return ok(await this.blocks.block(userIdOf(request), bodyOf(body)));
  }

  @Delete(':blockId')
  async unblock(
    @Req() request: AuthenticatedRequest,
    @Param('blockId') blockId: string,
  ) {
    return ok(await this.blocks.unblock(userIdOf(request), blockId));
  }
}
