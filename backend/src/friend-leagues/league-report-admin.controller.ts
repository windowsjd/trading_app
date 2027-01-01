import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { ScalarQueryPipe } from '../common/scalar-query.pipe';
import type { OperatorRequestContext } from '../operator/operator-account-management.service';
import { AdminGuard } from '../operator/operator.guard';
import {
  LeagueReportAdminService,
  type LeagueReportsQuery,
} from './league-report-admin.service';

const pagePipe = new ScalarQueryPipe({
  limit: 'INVALID_PAGINATION',
  offset: 'INVALID_PAGINATION',
} satisfies Record<keyof LeagueReportsQuery, string>);

function operatorContext(
  request: AuthenticatedRequest,
): OperatorRequestContext {
  const header = (name: string) => {
    const value = request.headers[name];
    const first = Array.isArray(value) ? value[0] : value;
    return typeof first === 'string' && first.trim() ? first.trim() : null;
  };
  return {
    requestId: header('x-request-id'),
    ipAddress: request.ip ?? null,
    userAgent: header('user-agent'),
  };
}

/** Administrators only (current DB role via AdminGuard), like the community
 * reports beside them in the app's console
 * (docs/friend-league-contract.md §11). */
@Controller('api/v1/operator/friend-leagues/reports')
@UseGuards(AdminGuard)
export class AdminLeagueReportsController {
  constructor(private readonly reports: LeagueReportAdminService) {}

  @Get()
  list(
    @Req() request: AuthenticatedRequest,
    @Query(pagePipe) query: LeagueReportsQuery,
  ) {
    return this.reports.list(request.user, query, operatorContext(request));
  }

  @Get(':reportId')
  get(
    @Req() request: AuthenticatedRequest,
    @Param('reportId') reportId: string,
  ) {
    return this.reports.get(request.user, reportId, operatorContext(request));
  }

  @Post(':reportId/remove-message')
  @HttpCode(HttpStatus.OK)
  removeMessage(
    @Req() request: AuthenticatedRequest,
    @Param('reportId') reportId: string,
  ) {
    return this.reports.removeMessage(
      request.user,
      reportId,
      operatorContext(request),
    );
  }

  @Post(':reportId/resolve')
  @HttpCode(HttpStatus.OK)
  resolve(
    @Req() request: AuthenticatedRequest,
    @Param('reportId') reportId: string,
  ) {
    return this.reports.resolve(
      request.user,
      reportId,
      operatorContext(request),
    );
  }
}
