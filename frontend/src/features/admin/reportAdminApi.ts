import { apiClient } from '../../services/api/client';
import type { ApiSuccessResponse } from '../../models/dto/common';

/**
 * 관리자 전용 콘솔 › 신고내역 관리 (2026-12-24, backend
 * docs/community-api-contract.md §9.6): filed community reports, read only.
 * The server lets administrators alone read them and returns neither the
 * reporter nor the author, so there is nothing here to hide. A response
 * without the contract's shape is a read error, never filled in.
 */

export type AdminReportTargetState = 'active' | 'deleted' | 'hidden';
export type AdminReportTargetType = 'post' | 'comment';
type Filed = {
  id: string;
  /** The reason chosen in the report sheet, named by the server's own list. */
  reasonLabel: string;
  /** What the reporter wrote besides the reason. */
  note: string | null;
  createdAt: string;
};
type Target = { targetType: AdminReportTargetType; targetState: AdminReportTargetState; targetReportCount: number };
export type AdminReportRow = Filed & Target & {
  /** The reported text's beginning (posts have no title); null once it was erased for good. */
  excerpt: string | null;
};
export type AdminReportPage = { reports: AdminReportRow[]; total: number; nextOffset: number | null };
export type AdminReportDetail = {
  report: Filed & Target;
  post: {
    category: 'free' | 'theory'; body: string; createdAt: string; state: AdminReportTargetState;
    /** Photos the post had; a deleted post's files are gone, so `photos` may hold fewer. */
    photoCount: number; photos: { url: string; width: number; height: number }[];
  };
  comment: { body: string | null; createdAt: string; state: AdminReportTargetState } | null;
  otherReports: Filed[];
};
export const ADMIN_REPORT_PAGE_SIZE = 20;

export class AdminReportResponseError extends Error {
  constructor() {
    super('신고 내역을 확인할 수 없습니다.');
    this.name = 'AdminReportResponseError';
  }
}

type Json = Record<string, unknown>;
const fail = (): never => { throw new AdminReportResponseError(); };
const record = (value: unknown): Json => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : fail());
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : fail());
const text = (value: unknown): string => (typeof value === 'string' && value.length > 0 ? value : fail());
const nullableText = (value: unknown) => (value === null ? null : typeof value === 'string' ? value : fail());
const count = (value: unknown): number => (typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : fail());
const oneOf = <T extends string>(value: unknown, options: readonly T[]): T => options.find((option) => option === value) ?? fail();
const state = (value: unknown) => oneOf(value, ['active', 'deleted', 'hidden'] as const);

function toFiled(row: Json): Filed {
  return { id: text(row.id), reasonLabel: text(record(row.reason).label), note: nullableText(row.note), createdAt: text(row.createdAt) };
}
function toTarget(row: Json): Target {
  return { targetType: oneOf(row.targetType, ['post', 'comment'] as const), targetState: state(row.targetState), targetReportCount: count(row.targetReportCount) };
}

export async function getAdminReports(offset: number, signal?: AbortSignal): Promise<AdminReportPage> {
  const response = await apiClient.get<ApiSuccessResponse<unknown>>(`/operator/community/reports?limit=${ADMIN_REPORT_PAGE_SIZE}&offset=${offset}`, { signal });
  const data = record(response.data?.data);
  const pagination = record(data.pagination);
  return {
    reports: list(data.reports).map((value) => {
      const row = record(value);
      return { ...toFiled(row), ...toTarget(row), excerpt: nullableText(row.excerpt) };
    }),
    total: count(pagination.total),
    nextOffset: pagination.nextOffset === null ? null : count(pagination.nextOffset),
  };
}

export async function getAdminReport(reportId: string, signal?: AbortSignal): Promise<AdminReportDetail> {
  const response = await apiClient.get<ApiSuccessResponse<unknown>>(`/operator/community/reports/${encodeURIComponent(reportId)}`, { signal });
  const data = record(response.data?.data);
  const report = record(data.report), post = record(data.post);
  if (report.id !== reportId) fail();
  const comment = data.comment === null ? null : record(data.comment);
  return {
    report: { ...toFiled(report), ...toTarget(report) },
    post: {
      category: oneOf(post.category, ['free', 'theory'] as const), body: typeof post.body === 'string' ? post.body : fail(),
      createdAt: text(post.createdAt), state: state(post.state), photoCount: count(post.photoCount),
      photos: list(post.photos).map((value) => {
        const photo = record(value);
        return { url: text(photo.url), width: count(photo.width) || fail(), height: count(photo.height) || fail() };
      }),
    },
    comment: comment && { body: nullableText(comment.body), createdAt: text(comment.createdAt), state: state(comment.state) },
    otherReports: list(data.otherReports).map((value) => toFiled(record(value))),
  };
}

export const REPORT_TARGET_LABEL: Record<AdminReportTargetType, string> = { post: '게시글', comment: '댓글' };
export const REPORT_STATE_LABEL: Record<AdminReportTargetState, string> = { active: '정상', deleted: '삭제', hidden: '숨김' };
/** Text the server no longer holds: said so, never rebuilt. */
export const REPORT_TEXT_ERASED = '보관 기간이 지나 내용이 지워졌습니다.';
