import {
  ANDROID_PACKAGE,
  APP_SCHEME,
  APP_STORE_ID,
} from './league-link.config';

/**
 * The page behind an invite link (docs/friend-league-contract.md §9). It is
 * not something to read: it opens the app, else the store, and its two buttons
 * are for browsers that run no script. What it says is for link previews.
 */
export type LinkDevice = 'android' | 'ios' | 'other';

export function deviceOf(userAgent: string | undefined): LinkDevice {
  if (/android/iu.test(userAgent ?? '')) return 'android';
  return /iphone|ipad|ipod/iu.test(userAgent ?? '') ? 'ios' : 'other';
}

const PLAY_STORE = `https://play.google.com/store/apps/details?id=${ANDROID_PACKAGE}`;
const APP_STORE = `https://apps.apple.com/app/id${APP_STORE_ID}`;
/** The app answers well before this; after it, iOS goes to the App Store. */
const IOS_STORE_AFTER_MS = 2_000;

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
export const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/gu, (character) => ENTITIES[character]);

/**
 * What the page knows of the link: the league it leads to, that it has ended,
 * or — when the server cannot look it up — nothing, and the app asks again.
 */
export type LinkState = { leagueName: string } | 'ended' | 'unknown';

/** Where the two buttons lead on a phone. Without a token: only the app. */
export function linkTargets(device: 'android' | 'ios', token: string | null) {
  const path = token === null ? 'open' : `league-invite/${token}`;
  return device === 'android'
    ? {
        // Chrome opens the app, or the store by itself when there is none.
        app: `intent://${path}#Intent;scheme=${APP_SCHEME};package=${ANDROID_PACKAGE};S.browser_fallback_url=${encodeURIComponent(PLAY_STORE)};end`,
        store: PLAY_STORE,
      }
    : { app: `${APP_SCHEME}://${path}`, store: APP_STORE };
}

/** Opens the app at once; on iOS the store follows unless the app came up. */
function openScript(device: 'android' | 'ios', token: string): string {
  const { app, store } = linkTargets(device, token);
  if (device === 'android') return `location.href=${JSON.stringify(app)};`;
  return [
    `var store=setTimeout(function(){location.href=${JSON.stringify(store)};},${IOS_STORE_AFTER_MS});`,
    'function opened(){clearTimeout(store);}',
    "document.addEventListener('visibilitychange',function(){if(document.hidden)opened();});",
    "window.addEventListener('pagehide',opened);",
    `location.href=${JSON.stringify(app)};`,
  ].join('');
}

const STYLE = `
:root{color-scheme:light dark}
body{margin:0;min-height:100vh;min-height:100dvh;display:flex;flex-direction:column;justify-content:center;gap:12px;box-sizing:border-box;padding:24px;font:16px/1.5 -apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif;word-break:keep-all}
p{margin:0 0 12px;text-align:center}
a{display:flex;align-items:center;justify-content:center;width:100%;max-width:360px;min-height:54px;margin:0 auto;box-sizing:border-box;border:1px solid #326FE5;border-radius:12px;font-weight:700;text-decoration:none}
.app{background:#326FE5;color:#fff}
.store{color:#326FE5}
@media (prefers-color-scheme:dark){.store{color:#8FB2F5}}`;

export function renderLinkPage(input: {
  /** Well-formed unless the link has ended. */
  token: string;
  link: LinkState;
  device: LinkDevice;
  origin: string;
  /** Allows this page's own style and script, nothing else. */
  nonce: string;
}): string {
  const { link, device, origin, nonce } = input;
  const ended = link === 'ended';
  // An ended link names no league, and what its address held goes nowhere.
  const token = ended ? null : input.token;
  const title = escapeHtml(
    `트레이딩 클래스 · ${
      ended
        ? '끝난 초대예요'
        : `${link === 'unknown' ? '친구 리그' : link.leagueName}에 초대합니다`
    }`,
  );
  const description = ended
    ? '친구에게 새 초대 링크를 받아주세요.'
    : '친구 리그에서 2주 동안 수익률로 겨뤄봐요!';
  const line = ended
    ? `끝난 초대예요. ${description}`
    : device === 'other'
      ? '휴대폰에서 이 링크를 열어주세요.'
      : null;
  const targets = device === 'other' ? null : linkTargets(device, token);
  return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${title}</title>
<meta name="description" content="${description}">
<meta property="og:type" content="website">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:image" content="${escapeHtml(origin)}/l/logo.jpg">
<meta property="og:image:width" content="400">
<meta property="og:image:height" content="400">
<style nonce="${nonce}">${STYLE}</style>
</head>
<body>
${line ? `<p>${line}</p>` : ''}
${targets ? `<a class="app" href="${escapeHtml(targets.app)}">앱에서 열기</a>\n<a class="store" href="${escapeHtml(targets.store)}">설치하기</a>` : ''}
${device !== 'other' && token !== null ? `<script nonce="${nonce}">${openScript(device, token)}</script>` : ''}
</body>
</html>
`;
}
