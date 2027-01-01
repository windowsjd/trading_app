import { AuthEmailService } from './auth-email.service';
import { EmailAuthCleanupService } from './email-auth-cleanup.service';
import { DataRetentionCleanupService } from './data-retention-cleanup.service';
import { EmailVerificationService } from './email-verification.service';
import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { FriendLeaguesModule } from '../friend-leagues/league.module';
import { OpsJobLockService } from '../ops/ops-job-lock.service';
import { OpsJobRunService } from '../ops/ops-job-run.service';
import { PrismaModule } from '../prisma/prisma.module';
import { AccessTokenGuard } from './access-token.guard';
import { AccountDeletionController } from './account-deletion.controller';
import { AccountDeletionService } from './account-deletion.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { ProfileImageCleanupService } from './profile-image-cleanup.service';
import { ProfileImageCleanupWorker } from './profile-image-cleanup.worker';
import { ProfileImageController } from './profile-image.controller';
import { ProfileImageService } from './profile-image.service';
import { ProfileImageStorageService } from './profile-image-storage.service';

@Module({
  // Friend leagues: rooms hear at once that a deleted member is gone.
  imports: [JwtModule.register({}), PrismaModule, FriendLeaguesModule],
  controllers: [
    AuthController,
    ProfileImageController,
    AccountDeletionController,
  ],
  providers: [
    AuthService,
    AuthEmailService,
    EmailAuthCleanupService,
    DataRetentionCleanupService,
    EmailVerificationService,
    ProfileImageService,
    ProfileImageStorageService,
    ProfileImageCleanupService,
    ProfileImageCleanupWorker,
    AccountDeletionService,
    // Lease and run records of the cleanup worker (same as NotificationsModule).
    OpsJobLockService,
    OpsJobRunService,
    AccessTokenGuard,
    {
      provide: APP_GUARD,
      useExisting: AccessTokenGuard,
    },
  ],
  exports: [AuthService],
})
export class AuthModule {}
