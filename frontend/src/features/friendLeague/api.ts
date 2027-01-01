import { Platform } from 'react-native';
import { apiClient } from '../../services/api/client';
import { assertCurrentSession, getSessionGeneration } from '../../services/api/sessionOwnership';
import type { ApiSuccessResponse } from '../../models/dto/common';
import type { CommunityReasonCode } from '../community/api';
import { toChatMedia, toChatMessage, toChatPage, type OutgoingPhoto } from './chat';
import {
  toInviteState, toLeagueAccounts, toLeagueFriends, toLeagueHome, toLeagueInviteLink, toLeagueInvitePreview, toLeagueList, toLeagueMembers,
  toLeagueOverview, toLeagueResult, toLeagueRounds,
} from './dto';
import { count, flag, record, text } from '../../services/api/responseReaders';

/** The friend-league API (backend/docs/friend-league-contract.md). Every answer is read strictly (dto.ts). */
const ROOT = '/friend-leagues';
const leaguePath = (leagueId: string, rest = '') => `${ROOT}/${encodeURIComponent(leagueId)}${rest}`;

async function read<T>(path: string, parse: (data: unknown) => T, signal?: AbortSignal): Promise<T> {
  const response = await apiClient.get<ApiSuccessResponse<unknown>>(path, { signal });
  return parse(response.data?.data);
}

export const getLeagues = (signal?: AbortSignal) => read(ROOT, toLeagueList, signal);
export const getLeagueHome = (signal?: AbortSignal) => read(`${ROOT}/home`, toLeagueHome, signal);
export const getLeagueAccounts = (signal?: AbortSignal) => read(`${ROOT}/accounts`, toLeagueAccounts, signal);
export const getLeagueOverview = (leagueId: string, signal?: AbortSignal) => read(leaguePath(leagueId), toLeagueOverview, signal);
export const getLeagueRounds = (leagueId: string, signal?: AbortSignal) => read(leaguePath(leagueId, '/rounds'), toLeagueRounds, signal);
/** Every league I took part in, also the ones closed or left. */
export const getFormerRounds = (signal?: AbortSignal) => read(`${ROOT}/results`, toLeagueRounds, signal);
export const getLeagueResult = (leagueId: string, roundId: string, signal?: AbortSignal) =>
  read(leaguePath(leagueId, `/rounds/${encodeURIComponent(roundId)}`), toLeagueResult, signal);

export type LeagueDraft = { name: string; tradingAccountId: string; clientRequestId: string };

/** The same draft may be sent again: the server returns the league it already made for this request id. */
export async function createLeague(draft: LeagueDraft) {
  const response = await apiClient.post<ApiSuccessResponse<unknown>>(ROOT, draft);
  const data = record(response.data?.data);
  return { leagueId: text(data.leagueId), created: flag(data.created) };
}

/** My link and code: the pair that still runs, else a new one. */
export async function getInviteLink(leagueId: string) {
  const response = await apiClient.post<ApiSuccessResponse<unknown>>(leaguePath(leagueId, '/invite-link'), {});
  return toLeagueInviteLink(response.data?.data);
}
/** App friends who are not in the league, and what became of my invitation to each. */
export const getLeagueFriends = (leagueId: string, signal?: AbortSignal) => read(leaguePath(leagueId, '/friends'), toLeagueFriends, signal);
export async function inviteFriend(leagueId: string, userId: string) {
  const response = await apiClient.post<ApiSuccessResponse<unknown>>(leaguePath(leagueId, '/invites'), { userId });
  return toInviteState(record(response.data?.data).state);
}

/** An invitation: the six-character code, a link's token, or a direct invitation. */
export type LeagueInvitation = { code: string } | { token: string } | { inviteId: string };

export async function previewLeagueInvite(invitation: LeagueInvitation, signal?: AbortSignal) {
  const response = await apiClient.post<ApiSuccessResponse<unknown>>(`${ROOT}/join/preview`, invitation, { signal });
  return toLeagueInvitePreview(response.data?.data);
}

/** Joins with the chosen account; a member already in the league only gets its id back. */
export async function joinLeague({ invitation, tradingAccountId }: { invitation: LeagueInvitation; tradingAccountId: string }) {
  const response = await apiClient.post<ApiSuccessResponse<unknown>>(`${ROOT}/join`, { ...invitation, tradingAccountId });
  return { leagueId: text(record(response.data?.data).leagueId) };
}
export const declineLeagueInvite = (inviteId: string) => apiClient.post(`${ROOT}/invites/${encodeURIComponent(inviteId)}/decline`, {});

/** Remembers it as the league last looked at. */
export const markLeagueViewed = (leagueId: string) => apiClient.post(leaguePath(leagueId, '/viewed'), {});
export const restartLeague = (leagueId: string) => apiClient.post(leaguePath(leagueId, '/restart'), {});
export const markLeagueResultSeen = (leagueId: string, roundId: string) =>
  apiClient.post(leaguePath(leagueId, `/rounds/${encodeURIComponent(roundId)}/seen`), {});

// ---------------------------------------------------------------- members

export const getLeagueMembers = (leagueId: string, signal?: AbortSignal) => read(leaguePath(leagueId, '/members'), toLeagueMembers, signal);
const memberPath = (leagueId: string, memberId: string, action: string) => leaguePath(leagueId, `/members/${encodeURIComponent(memberId)}/${action}`);
/** Owner only: ends the membership, erases this round's result and says so in the chat. */
export const removeLeagueMember = (leagueId: string, memberId: string) => apiClient.post(memberPath(leagueId, memberId, 'remove'), {});
/** Owner only: a removed member may join again. */
export const allowLeagueMember = (leagueId: string, memberId: string) => apiClient.post(memberPath(leagueId, memberId, 'allow'), {});
export const makeLeagueOwner = (leagueId: string, memberId: string) => apiClient.post(memberPath(leagueId, memberId, 'owner'), {});
export const leaveLeague = (leagueId: string) => apiClient.delete(leaguePath(leagueId, '/membership'));
export const changeLeagueAccount = (leagueId: string, tradingAccountId: string) => apiClient.put(leaguePath(leagueId, '/account'), { tradingAccountId });

// ---------------------------------------------------------------- chat

export async function getChatMessages(leagueId: string, page: { before?: number; after?: number; limit: number }, signal?: AbortSignal) {
  const response = await apiClient.get<ApiSuccessResponse<unknown>>(leaguePath(leagueId, '/messages'), { params: page, signal });
  return toChatPage(response.data?.data);
}
export async function getChatMedia(leagueId: string, page: { before?: number; limit: number }, signal?: AbortSignal) {
  const response = await apiClient.get<ApiSuccessResponse<unknown>>(leaguePath(leagueId, '/media'), { params: page, signal });
  return toChatMedia(response.data?.data);
}

/** The same clientRequestId may be sent again: the room keeps one message and answers with it. */
export async function sendChatText(leagueId: string, message: { clientRequestId: string; body: string }) {
  const response = await apiClient.post<ApiSuccessResponse<unknown>>(leaguePath(leagueId, '/messages'), message);
  return toChatMessage(record(response.data?.data).message);
}
export async function sendChatPhotos(leagueId: string, { clientRequestId, photos }: { clientRequestId: string; photos: readonly OutgoingPhoto[] }) {
  const owner = getSessionGeneration();
  const form = new FormData();
  form.append('payload', JSON.stringify({ clientRequestId }));
  for (const photo of photos) {
    if (Platform.OS === 'web') {
      const file = await fetch(photo.uri);
      form.append('photos', await file.blob(), photo.name);
    } else {
      // React Native FormData accepts a URI descriptor instead of a DOM Blob.
      form.append('photos', { uri: photo.uri, name: photo.name, type: photo.type } as unknown as Blob);
    }
  }
  assertCurrentSession(owner);
  const response = await apiClient.post<ApiSuccessResponse<unknown>>(leaguePath(leagueId, '/messages/photos'), form, {
    // The browser supplies the boundary; RN's Axios adapter needs the hint.
    headers: { 'Content-Type': Platform.OS === 'web' ? undefined : 'multipart/form-data' },
    timeout: 60_000,
  });
  return toChatMessage(record(response.data?.data).message);
}
/** Only which trade it is: the server reads its name and its return itself, and takes one trade once per room. */
export async function sendChatTrade(leagueId: string, message: { clientRequestId: string; tradeKey: string; body?: string }) {
  const response = await apiClient.post<ApiSuccessResponse<unknown>>(leaguePath(leagueId, '/messages/trades'), message);
  return toChatMessage(record(response.data?.data).message);
}
export const deleteChatMessage = (leagueId: string, messageId: string) =>
  apiClient.delete(leaguePath(leagueId, `/messages/${encodeURIComponent(messageId)}`));

/** Everything up to this number has been on screen. */
export async function markChatRead(leagueId: string, seq: number) {
  const response = await apiClient.post<ApiSuccessResponse<unknown>>(leaguePath(leagueId, '/read'), { seq });
  return count(record(response.data?.data).lastReadSeq);
}
/** Files a report with what the target shows right now; `block` blocks that person as well. */
export async function reportLeague(leagueId: string, report: {
  reason: CommunityReasonCode; note?: string; block: boolean;
} & ({ messageId: string } | { memberId: string })) {
  const response = await apiClient.post<ApiSuccessResponse<unknown>>(leaguePath(leagueId, '/reports'), report);
  const data = record(response.data?.data);
  return { replayed: flag(data.replayed), blocked: flag(data.blocked) };
}

export const setLeagueNotifications = (leagueId: string, choice: { messages?: boolean; rank?: boolean }) =>
  apiClient.put(leaguePath(leagueId, '/notifications'), choice);
