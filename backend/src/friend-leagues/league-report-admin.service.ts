import { HttpException, Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/auth.types';
import { ProfileImageStorageService } from '../auth/profile-image-storage.service';
import { buildPagination } from '../common/pagination';
import { CommunityPhotoCleanupService } from '../community/community-photo-cleanup.service';
import {
  pageNumber,
  transactionNow,
} from '../community/community-read.service';
import { reportExcerpt } from '../community/community-report-read.service';
import { isEntityId } from '../community/community-text';
import {
  COMMUNITY_MAX_OFFSET,
  COMMUNITY_MODERATION_REASONS,
  COMMUNITY_REPORT_OTHERS_MAX,
  COMMUNITY_REPORT_PAGE,
} from '../community/community.policy';
import {
  type CommunityModerationReason,
  Prisma,
} from '../generated/prisma/client';
import type { OperatorRequestContext } from '../operator/operator-account-management.service';
import { OperatorAuditService } from '../operator/operator-audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { LeagueChatWriteService } from './chat-write.service';
import { LeagueEventsService } from './league-events.service';
import type { LeagueReportEvidence } from './league-report.service';
import { leagueError } from './league.errors';

type Tx = Prisma.TransactionClient;

export type LeagueReportsQuery = { limit?: string; offset?: string };

const REASON_LABELS = new Map(
  COMMUNITY_MODERATION_REASONS.map((reason) => [reason.code, reason.label]),
);
const reasonView = (code: CommunityModerationReason) => ({
  code,
  label: REASON_LABELS.get(code) ?? code,
});

const REPORT_SELECT = {
  id: true,
  leagueId: true,
  target: true,
  messageId: true,
  reportedUserId: true,
  reason: true,
  note: true,
  evidence: true,
  createdAt: true,
  resolvedAt: true,
  message: { select: { deletedAt: true, senderUserId: true } },
} satisfies Prisma.FriendLeagueReportSelect;
type ReportRow = Prisma.FriendLeagueReportGetPayload<{
  select: typeof REPORT_SELECT;
}>;

const evidenceOf = (row: ReportRow) =>
  row.evidence as unknown as LeagueReportEvidence;

/** null: the report is about a member. `gone`: past the 60 days, or its author
 * deleted their account and the room no longer has it. */
function messageState(row: ReportRow): 'active' | 'deleted' | 'gone' | null {
  if (row.target === 'member') return null;
  if (!row.message?.senderUserId) return 'gone';
  return row.message.deletedAt ? 'deleted' : 'active';
}

/** Every report of the same message, or of the same member in this league. */
const sameTarget = (row: ReportRow): Prisma.FriendLeagueReportWhereInput =>
  row.messageId
    ? { messageId: row.messageId }
    : row.target === 'member' && row.reportedUserId
      ? {
          leagueId: row.leagueId,
          target: 'member',
          reportedUserId: row.reportedUserId,
        }
      : { id: row.id };

function reportView(row: ReportRow) {
  return {
    id: row.id,
    target: row.target,
    reason: reasonView(row.reason),
    note: row.note,
    createdAt: row.createdAt.toISOString(),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    messageState: messageState(row),
    leagueName: evidenceOf(row).leagueName,
    nickname: evidenceOf(row).nickname,
  };
}

/**
 * The administrator's side of league reports
 * (docs/friend-league-contract.md §11): what was reported as it looked then,
 * deleting the message for everyone, and settling the report. Who reported is
 * never returned. Reads are audited best effort, writes in their own
 * transaction, never with the content.
 */
@Injectable()
export class LeagueReportAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: OperatorAuditService,
    private readonly storage: ProfileImageStorageService,
    private readonly cleanups: CommunityPhotoCleanupService,
    private readonly chat: LeagueChatWriteService,
    private readonly events: LeagueEventsService,
  ) {}

  /** Open reports first, each group newest first. */
  async list(
    user: AuthenticatedUser | undefined,
    query: LeagueReportsQuery = {},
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
    const data = await this.read(async (tx) => {
      const open = await tx.friendLeagueReport.count({
        where: { resolvedAt: null },
      });
      const total = await tx.friendLeagueReport.count();
      const ids = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "friend_league_reports"
        ORDER BY ("resolved_at" IS NOT NULL), "created_at" DESC, "id" DESC
        LIMIT ${limit}::int OFFSET ${offset}::int`;
      const found = await tx.friendLeagueReport.findMany({
        where: { id: { in: ids.map((row) => row.id) } },
        select: REPORT_SELECT,
      });
      const byId = new Map(found.map((row) => [row.id, row]));
      const rows = ids.flatMap(({ id }) => byId.get(id) ?? []);
      const counts = await this.targetCounts(tx, rows);
      return {
        reports: rows.map((row, index) => {
          // A report about a person shows their messages only in its detail.
          const message =
            row.target === 'member'
              ? undefined
              : evidenceOf(row).messages.at(0);
          return {
            ...reportView(row),
            targetReportCount: counts[index],
            excerpt: reportExcerpt(message?.body ?? null),
            photoCount: message?.photos.length ?? 0,
            trade: message?.trade ?? null,
          };
        }),
        openCount: open,
        pagination: buildPagination({
          limit,
          offset,
          total,
          returned: rows.length,
        }),
      };
    });
    await this.recordRead(
      actor,
      'operator.friend_league.reports.list',
      null,
      context,
      { limit, offset, resultCount: data.reports.length },
    );
    return { success: true as const, data };
  }

  async get(
    user: AuthenticatedUser | undefined,
    reportId: string,
    context: OperatorRequestContext = {},
  ) {
    const actor = this.actor(user);
    const data = await this.read(async (tx) => {
      const row = await this.report(tx, reportId);
      const evidence = evidenceOf(row);
      const keys = evidence.messages.flatMap((message) =>
        message.photos.map((photo) => photo.objectKey),
      );
      // Only a file that a message still holds can be shown.
      const held = new Set(
        keys.length
          ? (
              await tx.friendLeagueMessagePhoto.findMany({
                where: { objectKey: { in: keys } },
                select: { objectKey: true },
              })
            ).map((photo) => photo.objectKey)
          : [],
      );
      const others = await tx.friendLeagueReport.findMany({
        where: { AND: [sameTarget(row), { id: { not: row.id } }] },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: COMMUNITY_REPORT_OTHERS_MAX,
        select: {
          id: true,
          reason: true,
          note: true,
          createdAt: true,
          resolvedAt: true,
        },
      });
      const account = row.reportedUserId
        ? await tx.user.findUnique({
            where: { id: row.reportedUserId },
            select: { id: true, nickname: true, profileImageUrl: true },
          })
        : null;
      return {
        report: { ...reportView(row), targetReportCount: others.length + 1 },
        // The account as it is now, for the restriction an administrator may
        // set next; null once it is deleted.
        member: account && {
          userId: account.id,
          nickname: account.nickname,
          profileImageUrl: account.profileImageUrl,
        },
        messages: evidence.messages.map(({ photos, ...message }) => ({
          ...message,
          photoCount: photos.length,
          photos: photos.flatMap(({ objectKey, width, height }) =>
            held.has(objectKey) && this.storage.isConfigured()
              ? [{ url: this.storage.publicUrl(objectKey), width, height }]
              : [],
          ),
        })),
        otherReports: others.map((other) => ({
          id: other.id,
          reason: reasonView(other.reason),
          note: other.note,
          createdAt: other.createdAt.toISOString(),
          resolvedAt: other.resolvedAt?.toISOString() ?? null,
        })),
      };
    });
    await this.recordRead(
      actor,
      'operator.friend_league.report.get',
      reportId,
      context,
    );
    return { success: true as const, data };
  }

  /** The reported message is deleted for everyone in the room. The report
   * stays open: it is settled on its own. */
  async removeMessage(
    user: AuthenticatedUser | undefined,
    reportId: string,
    context: OperatorRequestContext = {},
  ) {
    const actor = this.actor(user);
    const action = 'operator.friend_league.message.remove';
    return this.audited(actor, action, reportId, context, async () => {
      const removed = await this.prisma.$transaction(async (tx) => {
        const report = await this.report(tx, reportId);
        if (report.target === 'member')
          throw leagueError('INVALID_FRIEND_LEAGUE_REPORT');
        const [message] = report.messageId
          ? await tx.$queryRaw<Array<{ deleted: boolean }>>`
              SELECT "deleted_at" IS NOT NULL OR "sender_user_id" IS NULL AS "deleted"
              FROM "friend_league_messages"
              WHERE "id" = ${report.messageId} FOR UPDATE`
          : [];
        if (!report.messageId || !message || message.deleted) return null;
        const keys = await this.chat.eraseMessage(
          tx,
          report.messageId,
          'operator',
        );
        await this.recordWrite(tx, actor, action, reportId, context, {
          messageId: report.messageId,
        });
        return {
          keys,
          leagueId: report.leagueId,
          messageId: report.messageId,
        };
      });
      if (!removed) return { reportId, replayed: true };
      this.events.publish({
        type: 'message_deleted',
        leagueId: removed.leagueId,
        messageId: removed.messageId,
      });
      await this.cleanups.processNow(removed.keys);
      return { reportId, replayed: false };
    });
  }

  /**
   * Settles this report, and with it every open report of the same message.
   * From then on nothing keeps the message past its 60 days, and the photos
   * of a message that was already deleted go now. What a deleted account left
   * was kept for this only: its message, its words in the evidence and its
   * note as a reporter go too.
   */
  async resolve(
    user: AuthenticatedUser | undefined,
    reportId: string,
    context: OperatorRequestContext = {},
  ) {
    const actor = this.actor(user);
    const action = 'operator.friend_league.report.resolve';
    return this.audited(actor, action, reportId, context, async () => {
      const { settled, keys } = await this.prisma.$transaction(async (tx) => {
        const report = await this.report(tx, reportId);
        // Its author deleting the message right now sees either the open
        // report or the settled one, never something in between.
        const [message] = report.messageId
          ? await tx.$queryRaw<Array<{ deleted: boolean; orphaned: boolean }>>`
              SELECT "deleted_at" IS NOT NULL AS "deleted",
                "sender_user_id" IS NULL AS "orphaned"
              FROM "friend_league_messages"
              WHERE "id" = ${report.messageId} FOR UPDATE`
          : [];
        const now = await transactionNow(tx);
        const { count } = await tx.friendLeagueReport.updateMany({
          where: {
            resolvedAt: null,
            ...(report.messageId
              ? { messageId: report.messageId }
              : { id: report.id }),
          },
          data: { resolvedAt: now, resolvedByUserId: actor.userId },
        });
        if (count > 0)
          await this.recordWrite(tx, actor, action, reportId, context, {
            settled: count,
          });
        await tx.$executeRaw`
          UPDATE "friend_league_reports" SET
            "note" = CASE WHEN "reporter_user_id" IS NULL THEN NULL
              ELSE "note" END,
            "evidence" = CASE WHEN "reported_user_id" IS NULL
              THEN jsonb_set("evidence", '{messages}', '[]') ELSE "evidence" END
          WHERE ("id" = ${report.id} OR "message_id" = ${report.messageId})
            AND ("reporter_user_id" IS NULL OR "reported_user_id" IS NULL)`;
        const keys =
          report.messageId && (message?.deleted || message?.orphaned)
            ? await this.chat.releasePhotos(tx, [report.messageId], now)
            : [];
        if (message?.orphaned)
          await tx.friendLeagueMessage.delete({
            where: { id: report.messageId! },
            select: { id: true },
          });
        return { settled: count, keys };
      });
      await this.cleanups.processNow(keys);
      return { reportId, settled, replayed: settled === 0 };
    });
  }

  private async report(
    tx: Pick<Tx, 'friendLeagueReport'>,
    reportId: string,
  ): Promise<ReportRow> {
    const row = isEntityId(reportId)
      ? await tx.friendLeagueReport.findUnique({
          where: { id: reportId },
          select: REPORT_SELECT,
        })
      : null;
    if (!row) throw leagueError('FRIEND_LEAGUE_REPORT_NOT_FOUND');
    return row;
  }

  /** Reports per target of one page, in its order: one query per kind. */
  private async targetCounts(
    tx: Tx,
    rows: readonly ReportRow[],
  ): Promise<number[]> {
    const messageIds = rows.flatMap((row) => row.messageId ?? []);
    const memberIds = rows.flatMap((row) =>
      row.target === 'member' ? (row.reportedUserId ?? []) : [],
    );
    const byMessage = messageIds.length
      ? await tx.friendLeagueReport.groupBy({
          by: ['messageId'],
          where: { messageId: { in: messageIds } },
          _count: { _all: true },
        })
      : [];
    const byMember = memberIds.length
      ? await tx.friendLeagueReport.groupBy({
          by: ['leagueId', 'reportedUserId'],
          where: { target: 'member', reportedUserId: { in: memberIds } },
          _count: { _all: true },
        })
      : [];
    const counts = new Map<string, number>([
      ...byMessage.map((row) => [row.messageId!, row._count._all] as const),
      ...byMember.map(
        (row) =>
          [`${row.leagueId}|${row.reportedUserId}`, row._count._all] as const,
      ),
    ]);
    return rows.map(
      (row) =>
        counts.get(row.messageId ?? `${row.leagueId}|${row.reportedUserId}`) ??
        1,
    );
  }

  private read<T>(fn: (tx: Tx) => Promise<T>) {
    return this.prisma.$transaction(fn, {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
  }

  private actor(user: AuthenticatedUser | undefined): AuthenticatedUser {
    if (!user?.userId) throw leagueError('UNAUTHORIZED');
    return user;
  }

  private recordWrite(
    tx: Tx,
    actor: AuthenticatedUser,
    action: string,
    targetId: string,
    context: OperatorRequestContext,
    metadataJson: Record<string, unknown>,
  ) {
    return this.audit.recordSuccess(
      {
        actorUserId: actor.userId,
        actorRole: actor.role,
        action,
        targetType: 'friend_league_report',
        targetId,
        ...context,
        metadataJson,
      },
      tx,
    );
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
        targetType: 'friend_league_report',
        targetId,
        ...context,
        metadataJson,
      })
      .catch(() => undefined);
  }

  /** A failed write leaves its code in the audit log, best effort. */
  private async audited<T extends object>(
    actor: AuthenticatedUser,
    action: string,
    reportId: string,
    context: OperatorRequestContext,
    work: () => Promise<T>,
  ) {
    try {
      return { success: true as const, data: await work() };
    } catch (error) {
      const body =
        error instanceof HttpException
          ? (error.getResponse() as { error?: { code?: unknown } })
          : null;
      await this.audit
        .recordFailure({
          actorUserId: actor.userId,
          actorRole: actor.role,
          action: `${action}.failed`,
          targetType: 'friend_league_report',
          targetId: isEntityId(reportId) ? reportId : null,
          ...context,
          errorCode:
            typeof body?.error?.code === 'string'
              ? body.error.code
              : 'FRIEND_LEAGUE_MODERATION_FAILED',
        })
        .catch(() => undefined);
      throw error;
    }
  }
}
