import { apiClient } from '../../services/api/client';
import type {
  ApiSuccessResponse,
  IsoDateTimeString,
  MoneyString,
  PercentString,
} from '../../models/dto/common';
import { assertAccountScope } from '../tradingAccount/accountScope';
import {
  rankingSearchParams,
  type GetRankingsParams,
  type RankingQualificationDto,
  type RankingsResponseDto,
  type UserSeasonSummaryDto,
} from '../ranking/api';

/**
 * 일반모드 시즌 (backend docs/general-season-contract.md §10): the general
 * account's own season. Nothing here reads or writes season mode's
 * `/seasons` or `/ranking`.
 */
export type GeneralSeasonState = 'inactive' | 'upcoming' | 'active' | 'settling';
export type GeneralSeasonChoice = 'carry_over' | 'reset';

export interface GeneralSeasonDto {
  id: string;
  name: string;
  status: 'upcoming' | 'active' | 'ended' | 'settled';
  startAt: IsoDateTimeString;
  /** Exclusive: the last season day is the one just before it (getSeasonPeriod). */
  endAt: IsoDateTimeString;
}

/** The approved next season: its name and dates, nothing to choose before it starts. */
export interface GeneralSeasonNextDto {
  season: GeneralSeasonDto;
}

/** My standing in the running season; every figure is the server's confirmed one. */
export interface GeneralSeasonStandingDto {
  /** `entry_required`: this member has not chosen 이어가기 or 초기화 yet and takes no part. */
  state: 'entry_required' | 'ranked' | 'unranked' | 'preparing';
  reason: string | null;
  entryId: string | null;
  baselineKrw: MoneyString | null;
  baselineAt: IsoDateTimeString | null;
  baselineReason: 'carry_over' | 'transition_reset' | 'account_opened' | 'season_reset' | 'season_start' | null;
  totalAssetKrw: MoneyString | null;
  pnlKrw: MoneyString | null;
  returnRate: PercentString | null;
  rank: number | null;
  participantCount: number | null;
  tier: string | null;
  valuedAt: IsoDateTimeString | null;
  /** The active season's published ranking snapshot timestamp (matches `/general-seasons/ranking` `capturedAt`). */
  rankingCapturedAt?: IsoDateTimeString | null;
}

export interface GeneralSeasonResetDto {
  limit: number;
  used: number;
  remaining: number;
  available: boolean;
  reason: string | null;
  targetKrwBalance: MoneyString;
}

/** What the first entry offers; null once entered, or when no choice is needed. */
export interface GeneralSeasonEntryOfferDto {
  /** False while the previous season's closing assets are not secured yet. */
  resetAvailable: boolean;
  resetReason: 'PREVIOUS_SEASON_PENDING' | null;
  targetKrwBalance: MoneyString;
}

/** The season before the running one, for this member. Final figures only. */
export interface GeneralSeasonPreviousDto {
  season: GeneralSeasonDto;
  state: 'settled' | 'settling' | 'not_entered';
  result: GeneralSeasonResultDto | null;
}

export interface GeneralSeasonCurrentDto {
  state: GeneralSeasonState;
  season: GeneralSeasonDto | null;
  next: GeneralSeasonNextDto | null;
  me: GeneralSeasonStandingDto | null;
  entry: GeneralSeasonEntryOfferDto | null;
  /** The free reset; null unless a season is active. */
  reset: GeneralSeasonResetDto | null;
  /** Null when no season ran before the running one. */
  previous: GeneralSeasonPreviousDto | null;
  /** The settlement that finished last, whichever season it was: results read before it are old. */
  latestSettled: { seasonId: string; settledAt: IsoDateTimeString } | null;
  /** The first season ended the ad top-up and the ad reset, for good. */
  adFundingClosed: boolean;
}

export interface GeneralSeasonResultDto {
  entryId: string;
  season: GeneralSeasonDto;
  rank: number | null;
  participantCount: number | null;
  /** `false`: settled without meeting the season's final-ranking criteria. Null or absent: no such verdict. */
  finalQualified?: boolean | null;
  tier: string | null;
  returnRate: PercentString | null;
  baselineKrw: MoneyString | null;
  totalAssetKrw: MoneyString | null;
  pnlKrw: MoneyString | null;
  settledAt: IsoDateTimeString;
}

/** My finished seasons, and the ones I took part in that ended but are still being settled. */
export interface GeneralSeasonResultsDto {
  results: GeneralSeasonResultDto[];
  settling: GeneralSeasonDto[];
}

export interface GeneralSeasonEntryResultDto {
  tradingAccountId: string;
  seasonId: string;
  choice: GeneralSeasonChoice;
  /** True when this very choice had already been confirmed: nothing was done twice. */
  duplicate: boolean;
  enteredAt: IsoDateTimeString;
  baselineKrw: MoneyString;
  baselineAt: IsoDateTimeString;
}

export interface GeneralSeasonResetResultDto {
  tradingAccountId: string;
  duplicate: boolean;
  resetId: string;
  seasonId: string;
  sequence: number;
  resetAt: IsoDateTimeString;
  totalAssetKrw: MoneyString;
  remaining: number;
}

export async function getGeneralSeasonCurrent(signal?: AbortSignal) {
  const response = await apiClient.get<ApiSuccessResponse<GeneralSeasonCurrentDto>>(
    '/general-seasons/current', { signal },
  );
  return response.data.data;
}

/** The general season's leaderboard: `/ranking`'s query and answer shape. */
export async function getGeneralSeasonRankings(params: GetRankingsParams) {
  const response = await apiClient.get<ApiSuccessResponse<RankingsResponseDto>>(
    `/general-seasons/ranking?${rankingSearchParams(params).toString()}`,
  );
  return response.data.data;
}

/** My eligibility for this season's final ranking: `/ranking/qualification`'s answer shape. */
export async function getGeneralSeasonQualification(seasonId: string, signal?: AbortSignal) {
  const response = await apiClient.get<ApiSuccessResponse<RankingQualificationDto>>(
    `/general-seasons/qualification?seasonId=${encodeURIComponent(seasonId)}`, { signal },
  );
  return response.data.data;
}

/** What a ranking row opens. The server never sends a general account's holdings. */
export async function getGeneralSeasonUserSummary(userId: string, signal?: AbortSignal) {
  const response = await apiClient.get<ApiSuccessResponse<UserSeasonSummaryDto>>(
    `/general-seasons/users/${encodeURIComponent(userId)}/summary`, { signal },
  );
  const data = response.data.data;
  if (data.user.id !== userId) throw new Error('사용자 시즌 응답을 확인할 수 없습니다.');
  return { ...data, portfolio: null };
}

export async function getGeneralSeasonResults(signal?: AbortSignal): Promise<GeneralSeasonResultsDto> {
  const response = await apiClient.get<ApiSuccessResponse<GeneralSeasonResultsDto>>(
    '/general-seasons/results', { signal },
  );
  return response.data.data;
}

/**
 * Takes part in the running season: 이어가기 or 초기화, once per account and
 * season. The server measures the assets itself; the same choice sent again
 * returns the entry it already made.
 */
export async function enterGeneralSeason(
  accountId: string,
  payload: { seasonId: string; choice: GeneralSeasonChoice },
) {
  const response = await apiClient.post<ApiSuccessResponse<GeneralSeasonEntryResultDto>>(
    `/trading-accounts/${encodeURIComponent(accountId)}/season-entry`, payload,
  );
  return assertAccountScope(
    'POST /trading-accounts/:accountId/season-entry', accountId, response.data.data,
  );
}

/** The season's one free reset. `seasonId` names the season whose reset it spends. */
export async function resetGeneralSeasonAccount(
  accountId: string,
  payload: { seasonId: string; idempotencyKey: string },
) {
  const response = await apiClient.post<ApiSuccessResponse<GeneralSeasonResetResultDto>>(
    `/trading-accounts/${encodeURIComponent(accountId)}/season-reset`, payload,
  );
  return assertAccountScope(
    'POST /trading-accounts/:accountId/season-reset', accountId, response.data.data,
  );
}
