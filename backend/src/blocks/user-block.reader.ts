import type { Prisma } from '../generated/prisma/client';

type Client = Pick<Prisma.TransactionClient, 'userBlock'>;

/**
 * Whom `userId` blocked by nickname (docs/friend-league-contract.md §11).
 * Blocks made on an anonymous post are a different kind and are never part of
 * this answer: outside the community's anonymous writing they do nothing.
 */
export async function blockedMemberIds(
  client: Client,
  userId: string,
): Promise<Set<string>> {
  return new Set((await hiddenAuthors(client, userId)).members);
}

/** The same for several readers at once: `reader -> senders they blocked`. */
export async function blockedMembersByReader(
  client: Client,
  readers: readonly string[],
  senders: readonly string[],
): Promise<Map<string, Set<string>>> {
  const blocked = new Map<string, Set<string>>();
  if (readers.length === 0 || senders.length === 0) return blocked;
  const rows = await client.userBlock.findMany({
    where: {
      blockerUserId: { in: [...readers] },
      blockedUserId: { in: [...senders] },
      kind: 'member',
    },
    select: { blockerUserId: true, blockedUserId: true },
  });
  for (const row of rows)
    if (row.blockedUserId)
      blocked.set(
        row.blockerUserId,
        (blocked.get(row.blockerUserId) ?? new Set()).add(row.blockedUserId),
      );
  return blocked;
}

/**
 * Whose community writing a member does not read: signed writing of `members`,
 * anonymous writing of `anonymous`. The two lists are never joined, and no
 * answer may let a member compare them (docs/community-api-contract.md §3.7).
 */
export type HiddenAuthors = { members: string[]; anonymous: string[] };

export const NOBODY_HIDDEN: HiddenAuthors = { members: [], anonymous: [] };

export async function hiddenAuthors(
  client: Client,
  userId: string,
): Promise<HiddenAuthors> {
  const rows = await client.userBlock.findMany({
    where: { blockerUserId: userId, blockedUserId: { not: null } },
    select: { blockedUserId: true, kind: true },
  });
  const of = (kind: 'member' | 'anonymous') =>
    rows.flatMap((row) =>
      row.kind === kind && row.blockedUserId ? [row.blockedUserId] : [],
    );
  return { members: of('member'), anonymous: of('anonymous') };
}

/** Signed writing answers to the nickname list, anonymous writing to the
 * anonymous one. */
export function isHiddenWriting(
  row: { userId: string | null; anonymous: boolean },
  hidden: HiddenAuthors,
): boolean {
  return (
    row.userId !== null &&
    (row.anonymous ? hidden.anonymous : hidden.members).includes(row.userId)
  );
}
