import { apiClient } from '../../services/api/client';
import { adMeasurement } from '../adMeasurement/adMeasurement';
import type { ApiSuccessResponse } from '../../models/dto/common';
import type { UserRole, UserStatus } from '../../models/dto/user';

export interface AuthUserDto {
  id: string;
  email: string;
  nickname: string;
  role: UserRole;
  status: UserStatus;
}

export interface AuthTokensDto {
  accessToken: string;
  refreshToken: string;
}

export interface LogoutResponseDto {
  revoked: boolean;
}

export interface LoginRequestDto {
  email: string;
  password: string;
}

export interface LoginResponseDto {
  user: AuthUserDto;
  tokens: AuthTokensDto;
}

export interface SignupRequestDto {
  verificationToken: string;
  email: string;
  nickname: string;
  password: string;
  /** The checked "[필수] 만 16세 이상입니다" box. */
  ageConfirmed: true;
  /** The checked "[필수] 이용약관에 동의합니다" box and the terms' TERMS_VERSION. */
  termsAgreed: true;
  termsVersion: string;
  /** The checked "[필수] 개인정보처리방침에 동의합니다" box and its PRIVACY_VERSION. */
  privacyAgreed: true;
  privacyVersion: string;
}

export type EmailPurpose = 'signup' | 'password_reset';
export interface EmailChallengeDto {
  challengeId: string;
  expiresAt: string;
  resendAt: string;
  serverTime: string;
  message: string;
}
export interface EmailProofDto {
  verificationToken: string;
  expiresAt: string;
  serverTime: string;
}

export async function requestEmailCode(email: string, purpose: EmailPurpose) {
  const response = await apiClient.post<ApiSuccessResponse<EmailChallengeDto>>('/auth/email/request', { email, purpose }, { skipSessionAuth: true });
  return response.data.data;
}

export async function verifyEmailCode(email: string, purpose: EmailPurpose, challengeId: string, code: string) {
  const response = await apiClient.post<ApiSuccessResponse<EmailProofDto>>('/auth/email/verify', { email, purpose, challengeId, code }, { skipSessionAuth: true });
  return response.data.data;
}

export async function resetPassword(payload: { email: string; password: string; verificationToken: string }) {
  const response = await apiClient.post<ApiSuccessResponse<{ changed: true }>>('/auth/password/reset', payload, { skipSessionAuth: true });
  return response.data.data;
}

export interface SignupResponseDto {
  user: AuthUserDto;
  tokens: AuthTokensDto;
}

export async function login(payload: LoginRequestDto) {
  const response = await apiClient.post<ApiSuccessResponse<LoginResponseDto>>(
    '/auth/login',
    payload,
    { skipSessionAuth: true },
  );

  return response.data.data;
}

// The server consumes the signup proof in the create-user transaction. Keep only
// successful response IDs in memory to ignore a replay within this process.
const completedSignupIds = new Set<string>();

export async function signup(payload: SignupRequestDto) {
  const response = await apiClient.post<ApiSuccessResponse<SignupResponseDto>>(
    '/auth/signup',
    payload,
    { skipSessionAuth: true },
  );

  const result = response.data.data;
  const user = result?.user;
  if (response.status === 201 && response.data.success === true && user?.status === 'active'
      && typeof user.id === 'string' && user.id && !completedSignupIds.has(user.id)) {
    completedSignupIds.add(user.id);
    adMeasurement.logCompletedRegistration();
  }
  return result;
}

export async function logout(refreshToken?: string | null) {
  const response = await apiClient.post<ApiSuccessResponse<LogoutResponseDto>>(
    '/auth/logout',
    refreshToken ? { refreshToken } : {},
    { skipSessionAuth: true },
  );

  return response.data.data;
}

export async function logoutAll() {
  const response = await apiClient.post<ApiSuccessResponse<LogoutResponseDto>>(
    '/auth/logout-all',
  );

  return response.data.data;
}
