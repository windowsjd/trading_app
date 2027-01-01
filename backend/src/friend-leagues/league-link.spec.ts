import type { Response } from 'express';
import type { HttpException } from '@nestjs/common';
import {
  androidAssetLinks,
  appleAppSiteAssociation,
  inviteUrl,
  linkOrigin,
} from './league-link.config';
import { LeagueLinkController } from './league-link.controller';
import { APP_LOGO_JPEG } from './league-link.logo';
import {
  deviceOf,
  escapeHtml,
  type LinkDevice,
  type LinkState,
  renderLinkPage,
} from './league-link.page';
import type { LeagueInviteService } from './league-invite.service';

jest.mock('./league-invite.service', () => ({ LeagueInviteService: class {} }));

const TOKEN = 'Ab3_-'.repeat(8) + 'xyz';
const PRINT = Array.from({ length: 32 }, () => 'A1').join(':');

/** The status and code a refused request answers with. */
function refusal(read: () => unknown): string {
  try {
    read();
  } catch (caught) {
    const refused = caught as HttpException;
    const { error } = refused.getResponse() as { error: { code: string } };
    return `${refused.getStatus()} ${error.code}`;
  }
  return 'answered';
}
const UA = {
  android:
    'Mozilla/5.0 (Linux; Android 14; SM-S918N) AppleWebKit/537.36 KAKAOTALK/10.6',
  ios: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) KAKAOTALK 10.6',
  other: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130',
};
const page = (
  device: LinkDevice,
  link: LinkState = { leagueName: '주식 처음방' },
  token = TOKEN,
) =>
  renderLinkPage({
    token,
    link,
    device,
    origin: 'https://links.test',
    nonce: 'bm9uY2U=',
  });
const hrefs = (html: string) =>
  [...html.matchAll(/<a class="(\w+)" href="([^"]+)">([^<]+)<\/a>/gu)].map(
    ([, kind, href, label]) => [kind, href, label],
  );

describe('invite link settings', () => {
  it('starts links at the default server, or at the address the operator set', () => {
    expect(inviteUrl(TOKEN, {})).toBe(
      `https://trading-app-qtsw.onrender.com/l/${TOKEN}`,
    );
    for (const [value, origin] of [
      ['https://play.example/', 'https://play.example'],
      ['  http://localhost:3000/some/path?x=1 ', 'http://localhost:3000'],
      ['', 'https://trading-app-qtsw.onrender.com'],
      ['play.example', 'https://trading-app-qtsw.onrender.com'],
      ['javascript:alert(1)', 'https://trading-app-qtsw.onrender.com'],
    ])
      expect(linkOrigin({ APP_LINK_BASE_URL: value })).toBe(origin);
  });

  it('names an Android signing key only when every value is a fingerprint', () => {
    const upload = PRINT.replace('A1', '0F');
    expect(
      androidAssetLinks({
        APP_LINK_ANDROID_SHA256: ` ${PRINT.toLowerCase()}, ${upload} `,
      }),
    ).toEqual([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'com.nanghwa.tradingclass',
          sha256_cert_fingerprints: [PRINT, upload],
        },
      },
    ]);
    for (const value of [
      undefined,
      '',
      ' , ',
      'A1:B2',
      `${PRINT},nonsense`,
      PRINT.replaceAll(':', ''),
    ])
      expect(androidAssetLinks({ APP_LINK_ANDROID_SHA256: value })).toBeNull();
  });

  it('names the iOS app only with a real team id', () => {
    expect(
      appleAppSiteAssociation({ APP_LINK_APPLE_TEAM_ID: ' A1B2C3D4E5 ' }),
    ).toEqual({
      applinks: {
        details: [
          {
            appIDs: ['A1B2C3D4E5.com.leagueoftrading'],
            components: [{ '/': '/l/*', comment: '친구 리그 초대 링크' }],
          },
        ],
      },
    });
    for (const value of [
      undefined,
      '',
      'a1b2c3d4e5',
      'A1B2C3D4E',
      'TEAM ID!!!',
    ])
      expect(
        appleAppSiteAssociation({ APP_LINK_APPLE_TEAM_ID: value }),
      ).toBeNull();
  });
});

describe('the page of an invite link', () => {
  it('tells phones by their browser', () => {
    expect(deviceOf(UA.android)).toBe('android');
    expect(deviceOf(UA.ios)).toBe('ios');
    expect(deviceOf(UA.other)).toBe('other');
    expect(deviceOf(undefined)).toBe('other');
  });

  it('opens the app at once on Android, whose browser goes to the store itself', () => {
    const html = page('android');
    const app = `intent://league-invite/${TOKEN}#Intent;scheme=leagueoftrading;package=com.nanghwa.tradingclass;S.browser_fallback_url=https%3A%2F%2Fplay.google.com%2Fstore%2Fapps%2Fdetails%3Fid%3Dcom.nanghwa.tradingclass;end`;
    expect(html).toContain(
      `<script nonce="bm9uY2U=">location.href="${app}";</script>`,
    );
    expect(hrefs(html)).toEqual([
      ['app', app, '앱에서 열기'],
      [
        'store',
        'https://play.google.com/store/apps/details?id=com.nanghwa.tradingclass',
        '설치하기',
      ],
    ]);
  });

  it('tries the app on iOS and goes to the App Store unless it came up', () => {
    const html = page('ios');
    const app = `leagueoftrading://league-invite/${TOKEN}`;
    const store = 'https://apps.apple.com/app/id6824899937';
    expect(hrefs(html)).toEqual([
      ['app', app, '앱에서 열기'],
      ['store', store, '설치하기'],
    ]);
    const script = /<script nonce="bm9uY2U=">(.*)<\/script>/u.exec(html)![1];
    const visit = (leave: 'stays' | 'hidden' | 'pagehide') => {
      const listeners: Record<string, () => void> = {};
      const timers = new Map<number, () => void>();
      const place = { href: '' };
      const listen = (name: string, heard: () => void) =>
        (listeners[name] = heard);
      const document = { hidden: false, addEventListener: listen };
      // eslint-disable-next-line @typescript-eslint/no-implied-eval
      const run = new Function(
        'location',
        'document',
        'window',
        'setTimeout',
        'clearTimeout',
        script,
      ) as (...page: unknown[]) => void;
      run(
        place,
        document,
        { addEventListener: listen },
        (later: () => void) => {
          timers.set(1, later);
          return 1;
        },
        (id: number) => timers.delete(id),
      );
      const first = place.href;
      if (leave === 'hidden') {
        document.hidden = true;
        listeners.visibilitychange();
      }
      if (leave === 'pagehide') listeners.pagehide();
      timers.forEach((due) => due());
      return [first, place.href];
    };
    expect(visit('stays')).toEqual([app, store]);
    expect(visit('hidden')).toEqual([app, app]);
    expect(visit('pagehide')).toEqual([app, app]);
  });

  it('shows a computer one sentence and sends it nowhere', () => {
    const html = page('other');
    expect(html).toContain('<p>휴대폰에서 이 링크를 열어주세요.</p>');
    expect(html).not.toContain('<script');
    expect(hrefs(html)).toEqual([]);
  });

  it('describes the league to link previews, escaped', () => {
    const html = page('android', { leagueName: `<b>"A&B"</b>'방` });
    const name = '&lt;b&gt;&quot;A&amp;B&quot;&lt;/b&gt;&#39;방';
    expect(html).toContain(
      `<meta property="og:title" content="트레이딩 클래스 · ${name}에 초대합니다">`,
    );
    expect(html).toContain(
      `<title>트레이딩 클래스 · ${name}에 초대합니다</title>`,
    );
    expect(html).toContain(
      '<meta property="og:description" content="친구 리그에서 2주 동안 수익률로 겨뤄봐요!">',
    );
    expect(html).toContain(
      '<meta property="og:image" content="https://links.test/l/logo.jpg">',
    );
    expect(html).not.toContain('<b>');
    expect(escapeHtml('평범한 이름')).toBe('평범한 이름');
  });

  it('says that a link has ended without a league, a script or its address', () => {
    for (const device of ['android', 'ios', 'other'] as const) {
      const html = page(device, 'ended', 'x#Intent;package=evil.app;end');
      expect(html).toContain('<title>트레이딩 클래스 · 끝난 초대예요</title>');
      expect(html).toContain(
        '<p>끝난 초대예요. 친구에게 새 초대 링크를 받아주세요.</p>',
      );
      expect(html).not.toContain('evil');
      expect(html).not.toContain('<script');
      expect(hrefs(html)).toHaveLength(device === 'other' ? 0 : 2);
    }
  });
});

describe('the invite link routes', () => {
  function visit(leagueNameOf: (token: string) => Promise<string | null>) {
    const sent = { status: 0, body: '', headers: {} as Record<string, string> };
    const response = {
      status: (code: number) => ((sent.status = code), response),
      set: (headers: Record<string, string>) => (
        Object.assign(sent.headers, headers),
        response
      ),
      type: () => response,
      send: (body: string) => ((sent.body = body), response),
    };
    const controller = new LeagueLinkController({
      leagueNameOf,
    } as unknown as LeagueInviteService);
    return async (token: string, userAgent = UA.android) => {
      await controller.page(token, userAgent, response as unknown as Response);
      return sent;
    };
  }

  it('answers a running link with its page, which is kept nowhere', async () => {
    const asked: string[] = [];
    const sent = await visit((token) => {
      asked.push(token);
      return Promise.resolve('주식 처음방');
    })(TOKEN);
    expect(asked).toEqual([TOKEN]);
    expect(sent.status).toBe(200);
    expect(sent.body).toContain('주식 처음방에 초대합니다');
    expect(sent.headers['Cache-Control']).toBe('no-store');
    expect(sent.headers['Referrer-Policy']).toBe('no-referrer');
    // The page's own script runs, and no other could.
    const nonce = /script-src 'nonce-([^']+)'/u.exec(
      sent.headers['Content-Security-Policy'],
    )![1];
    expect(sent.body).toContain(`<script nonce="${nonce}">`);
    expect(sent.headers['Content-Security-Policy']).toContain(
      "default-src 'none'",
    );
  });

  it('answers an ended link, and an address that is none without a lookup', async () => {
    const ended = await visit(() => Promise.resolve(null))(TOKEN);
    expect(ended.status).toBe(410);
    expect(ended.body).toContain('끝난 초대예요');
    const lookup = jest.fn().mockResolvedValue('주식 처음방');
    const bad = await visit(lookup)('x#Intent;package=evil.app;end');
    expect(bad.status).toBe(410);
    expect(lookup).not.toHaveBeenCalled();
  });

  it('still opens the app when the link cannot be looked up', async () => {
    const sent = await visit(() => Promise.reject(new Error('database')))(
      TOKEN,
    );
    expect(sent.status).toBe(200);
    expect(sent.body).toContain('친구 리그에 초대합니다');
    expect(sent.body).toContain(`intent://league-invite/${TOKEN}#Intent`);
  });

  it('serves the logo, and the two files only with the operator’s values', () => {
    // A JPEG, small enough for every link preview.
    expect(APP_LOGO_JPEG.subarray(0, 3).toString('hex')).toBe('ffd8ff');
    expect(APP_LOGO_JPEG.length).toBeLessThan(60_000);
    const controller = new LeagueLinkController({} as LeagueInviteService);
    const response = { type: jest.fn() } as unknown as Response;
    const env = { ...process.env };
    try {
      delete process.env.APP_LINK_ANDROID_SHA256;
      delete process.env.APP_LINK_APPLE_TEAM_ID;
      expect(refusal(() => controller.assetLinks())).toBe(
        '404 APP_LINK_NOT_SET',
      );
      expect(refusal(() => controller.appSiteAssociation(response))).toBe(
        '404 APP_LINK_NOT_SET',
      );
      process.env.APP_LINK_ANDROID_SHA256 = PRINT;
      process.env.APP_LINK_APPLE_TEAM_ID = 'A1B2C3D4E5';
      expect(controller.assetLinks()).toHaveLength(1);
      expect(
        controller.appSiteAssociation(response).applinks.details,
      ).toHaveLength(1);
    } finally {
      process.env = env;
    }
  });
});
