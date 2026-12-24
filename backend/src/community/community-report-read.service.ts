import { Injectable } from '@nestjs/common';
import {
  type CommunityModerationReason,
  Prisma,
} from '../generated/prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import { ProfileImageStorageService } from '../auth/profile-image-storage.service';
import { buildPagination } from '../common/pagination';
import { OperatorAuditService } from '../operator/operator-audit.service';
import type { OperatorRequestContext } from '../operator/operator-account-management.service';
import { PrismaService } from '../prisma/prisma.service';
import { communityError } from './community-errors';
import { pageNumber } from './community-read.service';
import { isEntityId } from './community-text';
import {
  COMMUNITY_MAX_OFFSET,
  COMMUNITY_MODERATION_REASONS,
  COMMUNITY_REPORT_PAGE,
  COMMUNITY_REPORT_EXCERPT_MAX,
  COMMUNITY_REPORT_OTHERS_MAX,
} from './community.policy';

export type CommunityReportsQuery = { limit?: string; offset?: string };

/** 정상 · 삭제 · 숨김. A deleted target that was also hidden is `deleted`. */
export type CommunityReportTargetState = 'active' | 'deleted' | 'hidden';

const REASON_LABELS = new Map(
  COMMUNITY_MODERATION_REASONS.map((reason) => [reason.code, reason.label]),
);

const TARGET_STATE_SELECT = {
  deletedAt: true,
  hiddenBySanctionId: true,
} as const;

const REPORT_SELECT = {
  id: true,
  reason: true,
  note: true,
  createdAt: true,
} satisfies Prisma.CommunityReportSelect;

type TargetFields = {
  deletedAt: Date | null;
  hiddenBySanctionId: string | null;
};

function targetState(row: TargetFields): CommunityReportTargetState {
  if (row.deletedAt) return 'deleted';
  return row.hiddenBySanctionId ? 'hidden' : 'active';
}

/** One line of the stored text; null when retention already erased it. */
export function reportExcerpt(body: string | null): string | null {
  if (body === null) return null;
  const line = [...body.replace(/\s+/gu, ' ').trim()];
  return line.length > COMMUNITY_REPORT_EXCERPT_MAX
    ? `${line.slice(0, COMMUNITY_REPORT_EXCERPT_MAX).join('')}…`
    : line.join('');
}

function reasonView(code: CommunityModerationReason) {
  return { code, label: REASON_LABELS.get(code) ?? code };
}

function reportView(row: {
  id: string;
  reason: CommunityModerationReason;
  note: string | null;
  createdAt: Date;
}) {
  return {
    id: row.id,
    reason: reasonView(row.reason),
    note: row.note,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * The administrator's read of filed reports (docs/community-api-contract.md
 * §9.6). Read-only: it never changes a report, a target or a sanction. The
 * reporter and the target's author are not returned (not even their ids), so
 * the console adds no way around anonymity. A soft-deleted or hidden target
 * keeps its stored text here; whatever retention or a photo removal already
 * erased is reported as gone, never rebuilt. Reads are audited like the
 * account lookup (best effort, no content).
 */
@Injectable()
export class CommunityReportReadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: OperatorAuditService,
    private readonly storage: ProfileImageStorageService,
  ) {}

  async list(
    user: AuthenticatedUser | undefined,
    query: CommunityReportsQuery = {},
    context: OperatorRequestContext = {},
  ) {
    const actor = this.actor(user);
    const limit = pageNumber(
      query.limit,
      COMMUNITY_REPORT_PAGE.defaultLimit,
      1,
      COMMUNITY_REPORT_PAGE.maxLimit,
    );
    const offset = pageNumber(query.offset, 0, 0, COMMUNITY_MAX_OFFSET);
    const { rows, total, counts } = await this.read(async (tx) => {
      const rows = await tx.communityReport.findMany({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit,
        skip: offset,
        select: {
          ...REPORT_SELECT,
          postId: true,
          commentId: true,
          post: { select: { body: true, ...TARGET_STATE_SELECT } },
          comment: { select: { body: true, ...TARGET_STATE_SELECT } },
        },
      });
      const total = await tx.communityReport.count();
      const postIds = rows.flatMap((row) => row.postId ?? []);
      const commentIds = rows.flatMap((row) => row.commentId ?? []);
      // Reports per target on this page: one query per target kind.
      const byPost = postIds.length
        ? await tx.communityReport.groupBy({
            by: ['postId'],
            where: { postId: { in: postIds } },
            _count: { _all: true },
          })
        : [];
      const byComment = commentIds.length
        ? await tx.communityReport.groupBy({
            by: ['commentId'],
            where: { commentId: { in: commentIds } },
            _count: { _all: true },
          })
        : [];
      const counts = new Map<string, number>([
        ...byPost.map((row) => [row.postId!, row._count._all] as const),
        ...byComment.map((row) => [row.commentId!, row._count._all] as const),
      ]);
      return { rows, total, counts };
    });
    const reports = rows.map((row) => {
      const target = row.post ?? row.comment;
      const targetId = row.postId ?? row.commentId;
      if (!target || !targetId) throw communityError('COMMUNITY_INTEGRITY');
      return {
        ...reportView(row),
        targetType: row.post ? ('post' as const) : ('comment' as const),
        targetId,
        targetState: targetState(target),
        targetReportCount: counts.get(targetId) ?? 0,
        excerpt: reportExcerpt(target.body),
      };
    });
    await this.recordRead(
      actor,
      'operator.community.reports.list',
      null,
      context,
      { limit, offset, resultCount: reports.length },
    );
    return {
      success: true as const,
      data: {
        reports,
        pagination: buildPagination({
          limit,
          offset,
          total,
          returned: reports.length,
        }),
      },
    };
  }

  async get(
    user: AuthenticatedUser | undefined,
    reportId: string,
    context: OperatorRequestContext = {},
  ) {
    const actor = this.actor(user);
    if (!isEntityId(reportId))
      throw communityError('COMMUNITY_REPORT_NOT_FOUND');
    const data = await this.read(async (tx) => {
      const report = await tx.communityReport.findUnique({
        where: { id: reportId },
        select: { ...REPORT_SELECT, postId: true, commentId: true },
      });
      if (!report) throw communityError('COMMUNITY_REPORT_NOT_FOUND');
      const comment = report.commentId
        ? await tx.communityComment.findUnique({
            where: { id: report.commentId },
            select: {
              id: true,
              postId: true,
              body: true,
              createdAt: true,
              ...TARGET_STATE_SELECT,
            },
          })
        : null;
      const postId = report.postId ?? comment?.postId;
      const post = postId
        ? await tx.communityPost.findUnique({
            where: { id: postId },
            select: {
              id: true,
              category: true,
              body: true,
              createdAt: true,
              ...TARGET_STATE_SELECT,
              photos: {
                orderBy: { position: 'asc' },
                select: { objectKey: true, width: true, height: true },
              },
            },
          })
        : null;
      if (!post || (report.commentId && !comment))
        throw communityError('COMMUNITY_INTEGRITY');
      const sameTarget = report.commentId
        ? { commentId: report.commentId }
        : { postId: report.postId };
      const targetReportCount = await tx.communityReport.count({
        where: sameTarget,
      });
      const otherReports = await tx.communityReport.findMany({
        where: { ...sameTarget, id: { not: report.id } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: COMMUNITY_REPORT_OTHERS_MAX,
        select: REPORT_SELECT,
      });
      const target = comment ?? post;
      return {
        report: {
          ...reportView(report),
          targetType: comment ? ('comment' as const) : ('post' as const),
          targetId: target.id,
          targetState: targetState(target),
          targetReportCount,
        },
        post: {
          id: post.id,
          category: post.category,
          body: post.body,
          createdAt: post.createdAt.toISOString(),
          state: targetState(post),
          photoCount: post.photos.length,
          // A deleted post's photo files were removed from storage.
          photos: post.deletedAt
            ? []
            : post.photos.flatMap((photo) => {
                const url = this.photoUrl(photo.objectKey);
                return url
                  ? [{ url, width: photo.width, height: photo.height }]
                  : [];
              }),
        },
        comment: comment
          ? {
              id: comment.id,
              body: comment.body,
              createdAt: comment.createdAt.toISOString(),
              state: targetState(comment),
            }
          : null,
        otherReports: otherReports.map(reportView),
      };
    });
    await this.recordRead(
      actor,
      'operator.community.report.get',
      reportId,
      context,
    );
    return { success: true as const, data };
  }

  private photoUrl(objectKey: string): string | null {
    return this.storage.isConfigured()
      ? this.storage.publicUrl(objectKey)
      : null;
  }

  private read<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.prisma.$transaction(fn, {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
  }

  private actor(user: AuthenticatedUser | undefined): AuthenticatedUser {
    if (!user?.userId) throw communityError('UNAUTHORIZED');
    return user;
  }

  private async recordRead(
    actor: AuthenticatedUser,
    action: string,
    targetId: string | null,
    context: OperatorRequestContext,
    metadataJson?: Record<string, unknown>,
  ) {
    await this.audit
      .recordSuccess({
        actorUserId: actor.userId,
        actorRole: actor.role,
        action,
        targetType: 'community_report',
        targetId,
        ...context,
        metadataJson,
      })
      .catch(() => undefined);
  }
}
