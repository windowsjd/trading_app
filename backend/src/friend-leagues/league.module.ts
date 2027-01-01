import { Module } from '@nestjs/common';
import { OpsJobLockService } from '../ops/ops-job-lock.service';
import { OpsJobRunService } from '../ops/ops-job-run.service';
import { OperatorAuditService } from '../operator/operator-audit.service';
import { AdminGuard } from '../operator/operator.guard';
import { CompletedTradesModule } from '../completed-trades/completed-trades.module';
import { GeneralPerformanceModule } from '../portfolio/general-performance.module';
import { RedisModule } from '../redis/redis.module';
import { CommunityPhotoCleanupService } from '../community/community-photo-cleanup.service';
import { ProfileImageStorageService } from '../auth/profile-image-storage.service';
import { LeagueChatController } from './chat.controller';
import { LeagueChatReadService } from './chat-read.service';
import { LeagueChatWriteService } from './chat-write.service';
import { LeagueController } from './league.controller';
import { LeagueChannelService } from './league-channel.service';
import { LeagueEpochRepairService } from './league-epoch-repair.service';
import { LeagueEventsService } from './league-events.service';
import { LeagueIndexService } from './league-index.service';
import { LeagueInviteController } from './league-invite.controller';
import { LeagueInviteService } from './league-invite.service';
import { LeagueLinkController } from './league-link.controller';
import { LeagueMembershipService } from './league-membership.service';
import { LeagueReadService } from './league-read.service';
import { AdminLeagueReportsController } from './league-report-admin.controller';
import { LeagueReportAdminService } from './league-report-admin.service';
import { LeagueReportService } from './league-report.service';
import { LeagueRetentionService } from './league-retention.service';
import { LeagueRoundService } from './league-round.service';
import { LeagueStandingsService } from './league-standings.service';
import { LeagueWorker } from './league.worker';

/** Friend leagues (2026-12-31, docs/friend-league-contract.md). */
@Module({
  imports: [CompletedTradesModule, GeneralPerformanceModule, RedisModule],
  controllers: [
    LeagueInviteController,
    LeagueController,
    LeagueChatController,
    LeagueLinkController,
    AdminLeagueReportsController,
  ],
  providers: [
    AdminGuard,
    // Only Prisma and configuration: the community's durable photo removal.
    CommunityPhotoCleanupService,
    LeagueChannelService,
    LeagueChatReadService,
    LeagueChatWriteService,
    LeagueEpochRepairService,
    LeagueEventsService,
    LeagueIndexService,
    LeagueInviteService,
    LeagueMembershipService,
    LeagueReadService,
    LeagueReportAdminService,
    LeagueReportService,
    LeagueRetentionService,
    LeagueRoundService,
    LeagueStandingsService,
    LeagueWorker,
    OperatorAuditService,
    OpsJobLockService,
    OpsJobRunService,
    ProfileImageStorageService,
  ],
  exports: [LeagueChannelService, LeagueEventsService, LeagueReadService],
})
export class FriendLeaguesModule {}
