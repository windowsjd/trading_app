import { Injectable } from '@nestjs/common';
import { communityError } from '../community/community-errors';
import { isEntityId } from '../community/community-text';
import { leagueError } from '../friend-leagues/league.errors';
import { dateText, kstDateColumn } from '../friend-leagues/league.policy';
import { requireMember } from '../friend-leagues/league-store';
import { friendshipPair } from '../friends/friendship.policy';
import type { Prisma, UserBlockKind } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { userBlockError } from './user-block.errors';
import { holdUsers, lockUserPair } from './user-pair';

type Tx = Prisma.TransactionClient;

const BLOCK_SELECT = {
  id: true,
  kind: true,
  createdAt: true,
  blocked: { select: { nickname: true, profileImageUrl: true } },
} satisfies Prisma.UserBlockSelect;
type BlockRow = Prisma.UserBlockGetPayload<{ select: typeof BLOCK_SELECT }>;

/** The list shows this many; nobody has more by hand. */
const LIST_MAX = 1_000;

/** What is not deleted or hidden, as in the community's own reads. */
const VISIBLE = { deletedAt: null, hiddenBySanctionId: null } as const;

/**
 * An anonymous author is a date and nothing else: neither the name, nor the
 * time of day, nor a hint that this row and a nickname's are one person.
 */
export function blockView(row: BlockRow) {
  const blockedOn = dateText(kstDateColumn(row.createdAt));
  return row.kind === 'anonymous' || !row.blocked
    ? {
        blockId: row.id,
        kind: 'anonymous' as const,
        nickname: null,
        profileImageUrl: null,
        blockedOn,
      }
    : {
        blockId: row.id,
        kind: 'member' as const,
        nickname: row.blocked.nickname,
        profileImageUrl: row.blocked.profileImageUrl,
        blockedOn,
      };
}

/**
 * Blocks one member for another inside the caller's transaction. By nickname
 * it also ends their friendship, takes back friend requests and direct invites
 * between them, both ways. From anonymous writing it does nothing else: any
 * other change would tell who the author is. Repeating it changes nothing.
 */
export async function blockUser(
  tx: Tx,
  blockerUserId: string,
  blockedUserId: string,
  kind: UserBlockKind,
): Promise<BlockRow> {
  if (blockerUserId === blockedUserId) throw userBlockError('USER_BLOCK_SELF');
  if (!(await holdUsers(tx, [blockerUserId, blockedUserId])))
    throw userBlockError('USER_BLOCK_TARGET_NOT_FOUND');
  if (kind === 'member') await lockUserPair(tx, blockerUserId, blockedUserId);
  await tx.userBlock.createMany({
    data: [{ blockerUserId, blockedUserId, kind }],
    skipDuplicates: true,
  });
  if (kind === 'member') {
    await tx.friendship.deleteMany({
      where: friendshipPair(blockerUserId, blockedUserId),
    });
    // Declined, which an inviter is never told about.
    await tx.friendLeagueInvite.updateMany({
      where: {
        status: 'pending',
        OR: [
          { inviterUserId: blockerUserId, inviteeUserId: blockedUserId },
          { inviterUserId: blockedUserId, inviteeUserId: blockerUserId },
        ],
      },
      data: { status: 'declined', respondedAt: new Date() },
    });
  }
  return tx.userBlock.findUniqueOrThrow({
    where: {
      blockerUserId_blockedUserId_kind: { blockerUserId, blockedUserId, kind },
    },
    select: BLOCK_SELECT,
  });
}

/**
 * One member's own blocks (docs/friend-league-contract.md §11), shared by the
 * community and the league chats. The target is always named by what the
 * member sees — a post, a comment, a league member — and the server decides
 * the kind: signed writing and league members are blocked by nickname,
 * anonymous writing only as anonymous. The other side is never told.
 */
@Injectable()
export class UserBlockService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string) {
    const rows = await this.prisma.userBlock.findMany({
      where: { blockerUserId: userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: LIST_MAX,
      select: BLOCK_SELECT,
    });
    return { blocks: rows.map(blockView) };
  }

  async block(userId: string, input: Record<string, unknown>) {
    const row = await this.prisma.$transaction(async (tx) => {
      const target = await this.target(tx, userId, input);
      return blockUser(tx, userId, target.userId, target.kind);
    });
    return { block: blockView(row) };
  }

  async unblock(userId: string, blockId: string) {
    const { count } = isEntityId(blockId)
      ? await this.prisma.userBlock.deleteMany({
          where: { id: blockId, blockerUserId: userId },
        })
      : { count: 0 };
    if (count === 0) throw userBlockError('USER_BLOCK_NOT_FOUND');
    return { blockId };
  }

  private async target(
    tx: Tx,
    userId: string,
    input: Record<string, unknown>,
  ): Promise<{ userId: string; kind: UserBlockKind }> {
    const { postId, commentId, leagueId, memberId } = input;
    const named = [postId, commentId, memberId].filter(
      (value) => value !== undefined,
    );
    if (named.length !== 1 || !isEntityId(named[0]))
      throw userBlockError('INVALID_USER_BLOCK');
    if (postId !== undefined) {
      const post = await tx.communityPost.findFirst({
        where: { id: named[0], ...VISIBLE },
        select: { userId: true, anonymous: true },
      });
      if (!post) throw communityError('COMMUNITY_POST_NOT_FOUND');
      return {
        userId: post.userId,
        kind: post.anonymous ? 'anonymous' : 'member',
      };
    }
    if (commentId !== undefined) {
      const comment = await tx.communityComment.findFirst({
        where: { id: named[0], ...VISIBLE, post: VISIBLE },
        select: { userId: true, anonymous: true },
      });
      if (!comment?.userId) throw communityError('COMMUNITY_COMMENT_NOT_FOUND');
      return {
        userId: comment.userId,
        kind: comment.anonymous ? 'anonymous' : 'member',
      };
    }
    if (!isEntityId(leagueId)) throw userBlockError('INVALID_USER_BLOCK');
    await requireMember(tx, userId, leagueId);
    // Also someone who left: their messages are still in the room.
    const member = await tx.friendLeagueMember.findFirst({
      where: { id: named[0], leagueId },
      select: { userId: true },
    });
    if (!member) throw leagueError('FRIEND_LEAGUE_MEMBER_NOT_FOUND');
    return { userId: member.userId, kind: 'member' };
  }
}
