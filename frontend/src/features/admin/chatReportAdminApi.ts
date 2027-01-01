import { apiClient } from '../../services/api/client';
import { count, list, oneOf, orNull, record, text, time, type Json } from '../../services/api/responseReaders';
import type { ApiSuccessResponse } from '../../models/dto/common';
import { toChatTrade, type ChatTrade } from '../friendLeague/chat';

/**
 * 관리자 전용 콘솔 › 신고내역 관리 › 채팅 (backend
 * docs/friend-league-contract.md §11): reports from the league chats. The
 * server lets administrators alone read and settle them and never says who
 * reported. The content is the copy kept at the moment of the report.
 */
export type ChatReportTarget = 'message' | 'photo' | 'trade' | 'member';
/** `gone`: past its 60 days, or deleted with its author's account. null: the report is about a member. */
export type ChatReportMessageState = 'active' | 'deleted' | 'gone' | null;
type Filed = { id: string; reasonLabel: string; note: string | null; createdAt: string; resolvedAt: string | null };
export type ChatReport = Filed & {
  target: ChatReportTarget;
  messageState: ChatReportMessageState;
  /** The league and the reported person's nickname as they were then. */
  leagueName: string;
  nickname: string;
  targetReportCount: number;
};
export type ChatReportRow = ChatReport & { excerpt: string | null; photoCount: number; trade: ChatTrade | null };
export type ChatReportPage = { reports: ChatReportRow[]; openCount: number; nextOffset: number | null };
export type ChatReportDetail = {
  report: ChatReport;
  /** The account as it is now; null once it is deleted. */
  member: { userId: string; nickname: string } | null;
  messages: Array<{ sentAt: string; body: string | null; trade: ChatTrade | null; photoCount: number; photos: Array<{ url: string; width: number; height: number }> }>;
  otherReports: Filed[];
};
export const CHAT_REPORT_PAGE_SIZE = 20;
const ROOT = '/operator/friend-leagues/reports';
const path = (reportId: string, action = '') => `${ROOT}/${encodeURIComponent(reportId)}${action}`;

const toFiled = (row: Json): Filed => ({
  id: text(row.id), reasonLabel: text(record(row.reason).label), note: orNull(row.note, text), createdAt: time(row.createdAt), resolvedAt: orNull(row.resolvedAt, time),
});
const toReport = (row: Json): ChatReport => ({
  ...toFiled(row), target: oneOf(row.target, ['message', 'photo', 'trade', 'member']),
  messageState: orNull(row.messageState, (value) => oneOf(value, ['active', 'deleted', 'gone'])),
  leagueName: text(row.leagueName), nickname: text(row.nickname), targetReportCount: count(row.targetReportCount),
});

export async function getChatReports(offset: number, signal?: AbortSignal): Promise<ChatReportPage> {
  const response = await apiClient.get<ApiSuccessResponse<unknown>>(`${ROOT}?limit=${CHAT_REPORT_PAGE_SIZE}&offset=${offset}`, { signal });
  const data = record(response.data?.data);
  return {
    reports: list(data.reports, (value) => {
      const row = record(value);
      return { ...toReport(row), excerpt: orNull(row.excerpt, text), photoCount: count(row.photoCount), trade: orNull(row.trade, toChatTrade) };
    }),
    openCount: count(data.openCount), nextOffset: orNull(record(data.pagination).nextOffset, count),
  };
}

export async function getChatReport(reportId: string, signal?: AbortSignal): Promise<ChatReportDetail> {
  const response = await apiClient.get<ApiSuccessResponse<unknown>>(path(reportId), { signal });
  const data = record(response.data?.data);
  return {
    report: toReport(record(data.report)),
    member: orNull(data.member, (value) => { const row = record(value); return { userId: text(row.userId), nickname: text(row.nickname) }; }),
    messages: list(data.messages, (value) => {
      const row = record(value);
      return {
        sentAt: time(row.sentAt), body: orNull(row.body, text), trade: orNull(row.trade, toChatTrade), photoCount: count(row.photoCount),
        photos: list(row.photos, (item) => { const photo = record(item); return { url: text(photo.url), width: count(photo.width), height: count(photo.height) }; }),
      };
    }),
    otherReports: list(data.otherReports, (value) => toFiled(record(value))),
  };
}

/** Deletes the reported message for everyone in the room; the report stays open. */
export const removeReportedMessage = (reportId: string) => apiClient.post(path(reportId, '/remove-message'), {});
/** 처리 완료, for every open report of the same message. */
export const settleChatReport = (reportId: string) => apiClient.post(path(reportId, '/resolve'), {});

export const CHAT_REPORT_TARGET: Record<ChatReportTarget, string> = { message: '메시지', photo: '사진', trade: '매매 공유', member: '멤버' };
export const CHAT_MESSAGE_STATE = { active: '채팅방에 있음', deleted: '삭제됨', gone: '남아 있지 않음' } as const;
