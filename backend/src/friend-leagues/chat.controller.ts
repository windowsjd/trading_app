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
  Query,
  Req,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { bodyOf, ok, userIdOf } from '../common/request-body';
import { ScalarQueryPipe } from '../common/scalar-query.pipe';
import { CommunityPhotoUploadInterceptor } from '../community/community-photo-upload.interceptor';
import type { CommunityUploadedFile } from '../community/community-photo.validation';
import { LeagueChatReadService } from './chat-read.service';
import { LeagueChatWriteService } from './chat-write.service';
import { LeagueReportService } from './league-report.service';

const pagePipe = new ScalarQueryPipe({
  before: 'INVALID_FRIEND_LEAGUE_REQUEST',
  after: 'INVALID_FRIEND_LEAGUE_REQUEST',
  limit: 'INVALID_FRIEND_LEAGUE_REQUEST',
});
type PageQuery = { before?: string; after?: string; limit?: string };

/** The chat of one league (docs/friend-league-contract.md §8, §13). Members
 * only: every route checks the membership itself. */
@Controller('api/v1/friend-leagues/:leagueId')
export class LeagueChatController {
  constructor(
    private readonly reads: LeagueChatReadService,
    private readonly writes: LeagueChatWriteService,
    private readonly reports: LeagueReportService,
  ) {}

  @Get('messages')
  async messages(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId') leagueId: string,
    @Query(pagePipe) query: PageQuery,
  ) {
    return ok(await this.reads.page(userIdOf(request), leagueId, query));
  }

  @Get('media')
  async media(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId') leagueId: string,
    @Query(pagePipe) query: PageQuery,
  ) {
    return ok(await this.reads.media(userIdOf(request), leagueId, query));
  }

  @Post('messages')
  @HttpCode(HttpStatus.OK)
  async send(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId') leagueId: string,
    @Body() body: unknown,
  ) {
    return ok(
      await this.writes.sendText(userIdOf(request), leagueId, bodyOf(body)),
    );
  }

  @Post('messages/trades')
  @HttpCode(HttpStatus.OK)
  async sendTrade(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId') leagueId: string,
    @Body() body: unknown,
  ) {
    return ok(
      await this.writes.sendTrade(userIdOf(request), leagueId, bodyOf(body)),
    );
  }

  @Post('messages/photos')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(CommunityPhotoUploadInterceptor)
  async sendPhotos(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId') leagueId: string,
    @Body() body: unknown,
    @UploadedFiles() files?: CommunityUploadedFile[],
  ) {
    return ok(
      await this.writes.sendPhotos(
        userIdOf(request),
        leagueId,
        bodyOf(body).payload,
        files,
      ),
    );
  }

  @Delete('messages/:messageId')
  async remove(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId') leagueId: string,
    @Param('messageId') messageId: string,
  ) {
    await this.writes.removeOwn(userIdOf(request), leagueId, messageId);
    return ok({ messageId });
  }

  @Post('read')
  @HttpCode(HttpStatus.OK)
  async read(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId') leagueId: string,
    @Body() body: unknown,
  ) {
    return ok(
      await this.writes.markRead(userIdOf(request), leagueId, bodyOf(body).seq),
    );
  }

  /** A message (with its photos or trade) or a member of this league. */
  @Post('reports')
  @HttpCode(HttpStatus.OK)
  async report(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId') leagueId: string,
    @Body() body: unknown,
  ) {
    return ok(
      await this.reports.report(userIdOf(request), leagueId, bodyOf(body)),
    );
  }

  @Put('notifications')
  async notifications(
    @Req() request: AuthenticatedRequest,
    @Param('leagueId') leagueId: string,
    @Body() body: unknown,
  ) {
    await this.writes.setNotifications(
      userIdOf(request),
      leagueId,
      bodyOf(body),
    );
    return ok({ leagueId });
  }
}
