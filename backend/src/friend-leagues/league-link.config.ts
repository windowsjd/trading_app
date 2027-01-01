import { APP_STORE_BUNDLE_ID } from '../app-release/app-store-lookup.service';

/**
 * Where invite links live and which apps may open them directly
 * (docs/friend-league-contract.md §9). A frontend test pins these ids and the
 * default host to the app's own configuration.
 */
export const APP_SCHEME = 'leagueoftrading';
export const ANDROID_PACKAGE = 'com.nanghwa.tradingclass';
/** Apple's own id of the app, read from its public lookup on 2026-11-12. */
export const APP_STORE_ID = '6824899937';

export const DEFAULT_LINK_ORIGIN = 'https://trading-app-qtsw.onrender.com';

/** 32 random bytes in base64url. */
export const LINK_TOKEN = /^[A-Za-z0-9_-]{43}$/;

type Env = Record<string, string | undefined>;

/** `APP_LINK_BASE_URL`, an origin; anything else means the default server. */
export function linkOrigin(env: Env = process.env): string {
  try {
    const url = new URL(env.APP_LINK_BASE_URL?.trim() ?? '');
    if (['https:', 'http:'].includes(url.protocol)) return url.origin;
  } catch {
    // Not set, or not an address.
  }
  return DEFAULT_LINK_ORIGIN;
}

export const inviteUrl = (token: string, env?: Env): string =>
  `${linkOrigin(env)}/l/${token}`;

/**
 * Android App Links: the app signed with one of `APP_LINK_ANDROID_SHA256`
 * (comma separated) opens the links itself. Null when the value is missing or
 * one of them is not a fingerprint: it is never guessed.
 */
export function androidAssetLinks(env: Env = process.env) {
  const prints = (env.APP_LINK_ANDROID_SHA256 ?? '')
    .split(',')
    .map((print) => print.trim().toUpperCase())
    .filter(Boolean);
  if (
    prints.length === 0 ||
    !prints.every((print) => /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(print))
  )
    return null;
  return [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: ANDROID_PACKAGE,
        sha256_cert_fingerprints: prints,
      },
    },
  ];
}

/** iOS Universal Links for the app of `APP_LINK_APPLE_TEAM_ID`; null when it
 * is missing or not a team id. */
export function appleAppSiteAssociation(env: Env = process.env) {
  const team = env.APP_LINK_APPLE_TEAM_ID?.trim() ?? '';
  if (!/^[A-Z0-9]{10}$/.test(team)) return null;
  return {
    applinks: {
      details: [
        {
          appIDs: [`${team}.${APP_STORE_BUNDLE_ID}`],
          components: [{ '/': '/l/*', comment: '친구 리그 초대 링크' }],
        },
      ],
    },
  };
}
