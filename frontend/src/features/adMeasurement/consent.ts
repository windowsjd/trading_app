/**
 * 광고 성과 측정 동의 (2026-11-21) — the pure policy; node --test loads it.
 *
 * Meta App Events measures whether people install and open the app after a
 * Meta (Facebook·Instagram) ad (frontend/docs/meta-ad-measurement.md). The
 * measurement is optional and separate from signup's documents and from
 * Google's AdMob/UMP consent: nothing reaches Meta before the person agrees
 * here, a refusal changes nothing else in the app, and the choice can be
 * withdrawn at any time.
 *
 * The choice belongs to this device, not to an account: what Meta measures is
 * the device's install, which happens before any sign-in, so logging out or
 * switching members keeps it.
 */

/** The revision of AD_MEASUREMENT_NOTICE; a stored choice for another revision counts as undecided. */
export const AD_MEASUREMENT_CONSENT_VERSION = '2026-12-15.2';

export type ConsentChoice = 'granted' | 'declined';

export type ConsentRecord = {
  choice: ConsentChoice;
  version: string;
  decidedAt: string;
  /**
   * Whether the Meta SDK may have run since its last confirmed stop. Set before
   * the SDK is started and cleared only once the SDK confirms a stop that holds
   * for the next launches, so a stop that never completed (the app closed in
   * between, or the SDK failed) is repeated on the next launch. It never lets
   * the SDK run: only the choice does.
   */
  sdkOn: boolean;
};

export function parseConsentRecord(raw: string | null | undefined): ConsentRecord | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  if (record.choice !== 'granted' && record.choice !== 'declined') return null;
  if (typeof record.version !== 'string' || typeof record.decidedAt !== 'string' || typeof record.sdkOn !== 'boolean') return null;
  const time = new Date(record.decidedAt);
  if (!Number.isFinite(time.getTime()) || time.toISOString() !== record.decidedAt) return null;
  return { choice: record.choice, version: record.version, decidedAt: record.decidedAt, sdkOn: record.sdkOn };
}

export function serializeConsentRecord(record: ConsentRecord): string {
  return JSON.stringify(record);
}

/** The choice that applies now: only one made for the current notice revision. */
export function currentChoice(record: ConsentRecord | null): ConsentChoice | null {
  return record && record.version === AD_MEASUREMENT_CONSENT_VERSION ? record.choice : null;
}

export type MeasurementPlatform = 'android' | 'ios' | 'unsupported';

export function measurementPlatform(os: string): MeasurementPlatform {
  return os === 'android' || os === 'ios' ? os : 'unsupported';
}

/**
 * iOS App Tracking Transparency, as expo-tracking-transparency reports it
 * (`restricted` arrives as `denied`, with `canAskAgain` false). Null where
 * there is no such permission (Android, web) or it could not be read.
 */
export type TrackingStatus = 'granted' | 'denied' | 'undetermined';
export type Tracking = { status: TrackingStatus; canAskAgain: boolean } | null;

/**
 * Whether the Meta SDK may run. Android: the in-app consent. iOS: the in-app
 * consent and the system's "앱 추적 허용" both; without the latter nothing is
 * sent (Meta's limited, identifier-less measurement is not enabled — see the
 * docs). Any unknown state counts as no.
 */
export function measurementAllowed(platform: MeasurementPlatform, choice: ConsentChoice | null, tracking: Tracking): boolean {
  if (choice !== 'granted') return false;
  if (platform === 'android') return true;
  return platform === 'ios' && tracking?.status === 'granted';
}

/**
 * The system prompt is asked for only after the in-app consent, only while iOS
 * has not decided yet: never on launch, never after a refusal (iOS would not
 * show it again either).
 */
export function shouldRequestTracking(platform: MeasurementPlatform, tracking: Tracking): boolean {
  return platform === 'ios' && tracking?.status === 'undetermined' && tracking.canAskAgain !== false;
}

/**
 * What the consent sheet says before anyone agrees: who receives what, why,
 * where and for how long, what is never sent, and that a refusal costs
 * nothing. Changing any of it means raising AD_MEASUREMENT_CONSENT_VERSION
 * (consent.test.ts pins the text) — every device is then asked again.
 */
export const AD_MEASUREMENT_TRANSFER = {
  recipient: 'Meta Platforms, Inc.',
  purpose: 'Facebook·Instagram 광고의 앱 설치·실행·회원가입 완료 성과 측정 및 최적화',
  items: '앱 설치·실행·종료·회원가입 완료 기록과 사용 시간, 광고 식별자(Android 광고 ID, iOS는 앱 추적 허용 시 IDFA), '
    + 'Meta SDK 임의 식별자(Android에서 Facebook 앱이 설치된 경우 그 앱의 광고 기여도 식별자 포함), '
    + '기기 모델·OS 버전·언어·시간대·통신사·화면 크기, 앱 버전, Google Play 설치 리퍼러, IP 주소, Meta SDK 초기화·설정·오류 기록',
  transfer: '미국 등 Meta가 정보를 처리하는 국가로 앱 사용 중 인터넷을 통해 전송',
  retention: 'Meta의 데이터 정책에 따른 보유 및 이용 기간',
  privacyUrl: 'https://www.facebook.com/privacy/policy/',
  privacyContactUrl: 'https://help.meta.com/support/privacy/',
} as const;

export const AD_MEASUREMENT_NOTICE = {
  title: '광고 성과 측정 (선택)',
  lead: '트레이딩 클래스는 Facebook·Instagram 광고의 성과 측정 및 최적화를 위해 동의한 경우에만 앱 설치·실행·종료·회원가입 완료 기록과 기기 정보를 Meta Platforms, Inc.에 제공합니다.',
  refusal: '동의하지 않아도 모든 기능을 이용할 수 있습니다. 설정에서 언제든 동의를 철회할 수 있습니다.',
  settingsHint: '허용하지 않으려면 설정 변경에서 스위치를 끈 상태로 저장하세요.',
  itemsSummary: '사용 시간, 광고·SDK 식별자, 기기·앱 정보, 설치 경로, IP 주소, SDK 초기화·설정·오류 기록이 함께 제공됩니다.',
  excluded: '이메일, 전화번호, 닉네임, 회원·계정 ID, 토큰, 사용자 입력, 가상자금·지갑 잔액, 수익률, 포트폴리오·보유종목, 주문·체결·거래·원장·투자모드·시즌 정보는 Meta에 보내지 않습니다.',
  withdrawal: 'MY › 설정(둘러보기 중에는 투자모드 탭)에서 Meta 광고 성과 측정을 끄고 저장하면 철회됩니다.',
  iosSummary: 'iOS에서는 앱 내부 동의와 시스템 앱 추적 허용이 모두 필요합니다.',
  ios: '앱 내 동의를 저장한 뒤 iOS 앱 추적 권한이 미결정이면 시스템에서 별도로 요청합니다. 시스템에서 허용하면 앱 안 광고(Google AdMob)도 광고 식별자를 사용할 수 있습니다.',
  android: 'Android에서 광고 ID를 삭제하거나 맞춤 광고를 제한하면 시스템 설정이 적용됩니다.',
  privacyPolicy: 'Meta 개인정보처리방침',
  contact: 'Meta 개인정보 문의센터',
} as const;

/** Every word of the notice in reading order (consent.test.ts fingerprints it). */
export function adMeasurementNoticeText(): string[] {
  const notice = AD_MEASUREMENT_NOTICE;
  return [...Object.values(notice), ...Object.values(AD_MEASUREMENT_TRANSFER)];
}
