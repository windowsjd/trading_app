import { friendshipPair } from '../friends/friendship.policy';
import type { Prisma } from '../generated/prisma/client';

type Tx = Prisma.TransactionClient;

/**
 * Holds these accounts for the rest of the transaction, like every community
 * write holds its writer: an account deletion or a restriction of one of them
 * comes before or after, never in between. Taken before anything else.
 * False when one of them is gone.
 */
export async function holdUsers(
  tx: Pick<Tx, '$queryRaw'>,
  userIds: readonly string[],
): Promise<boolean> {
  const ids = [...new Set(userIds)];
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "users"
    WHERE "id" = ANY(${ids}::text[]) ORDER BY "id" FOR SHARE`;
  return rows.length === ids.length;
}

/**
 * One at a time for two members: a friend request or a direct invite can never
 * slip in beside the block that forbids it. It is an advisory lock on the two
 * ids: no order, season or league ever waits for it.
 */
export async function lockUserPair(
  tx: Pick<Tx, '$queryRaw'>,
  a: string,
  b: string,
): Promise<void> {
  const { lowUserId, highUserId } = friendshipPair(a, b);
  await tx.$queryRaw`
    SELECT pg_advisory_xact_lock(hashtextextended(${`user-pair:${lowUserId}:${highUserId}`}, 0))::text AS locked`;
}

/** Whether one of the two blocked the other by nickname. A block made on an
 * anonymous post is not one of these and changes nothing between them. */
export async function blockBetween(
  tx: Pick<Tx, 'userBlock'>,
  viewer: string,
  other: string,
): Promise<'mine' | 'theirs' | null> {
  const rows = await tx.userBlock.findMany({
    where: {
      kind: 'member',
      OR: [
        { blockerUserId: viewer, blockedUserId: other },
        { blockerUserId: other, blockedUserId: viewer },
      ],
    },
    select: { blockerUserId: true },
  });
  if (rows.some((row) => row.blockerUserId === viewer)) return 'mine';
  return rows.length > 0 ? 'theirs' : null;
}
