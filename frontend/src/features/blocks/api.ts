import { apiClient } from '../../services/api/client';
import { list, oneOf, orNull, record, text, toDay } from '../../services/api/responseReaders';
import type { ApiSuccessResponse } from '../../models/dto/common';

/**
 * A member's own blocks, one list for the community and the league chats
 * (backend/docs/friend-league-contract.md §11).
 */
export type BlockedUser = {
  blockId: string;
  /** `anonymous`: blocked from anonymous writing. Only the day is known: never a name. */
  kind: 'member' | 'anonymous';
  nickname: string | null;
  profileImageUrl: string | null;
  /** YYYY-MM-DD in Korea. */
  blockedOn: string;
};
/** Where 차단하기 was pressed. The server knows who wrote it and which kind of block that is. */
export type BlockTarget = { postId: string } | { commentId: string } | { leagueId: string; memberId: string };

export function toBlockedUser(value: unknown): BlockedUser {
  const row = record(value);
  return {
    blockId: text(row.blockId), kind: oneOf(row.kind, ['member', 'anonymous']), nickname: orNull(row.nickname, text),
    profileImageUrl: orNull(row.profileImageUrl, text), blockedOn: toDay(row.blockedOn),
  };
}

export async function getBlockedUsers(signal?: AbortSignal): Promise<BlockedUser[]> {
  const response = await apiClient.get<ApiSuccessResponse<unknown>>('/blocks', { signal });
  return list(record(response.data?.data).blocks, toBlockedUser);
}

/** Blocking someone again answers with the block already there. */
export async function blockUser(target: BlockTarget): Promise<BlockedUser> {
  const response = await apiClient.post<ApiSuccessResponse<unknown>>('/blocks', target);
  return toBlockedUser(record(response.data?.data).block);
}

export const unblockUser = (blockId: string) => apiClient.delete(`/blocks/${encodeURIComponent(blockId)}`);
