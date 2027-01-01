import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { inviteTokenOf, parsePendingInvite } from './inviteLink.ts';

const TOKEN = 'k7Vq2mZ9xL4sT0bN8cR5dW1eY6uI3oP_aGfHjKlQ-Xv';

describe('which link is an invitation', () => {
  it('the app’s own address and the https one, however a messenger decorated it', () => {
    for (const url of [`leagueoftrading://league-invite/${TOKEN}`, `https://trading-app-qtsw.onrender.com/l/${TOKEN}`,
      `HTTPS://Trading-App-qtsw.onrender.com/l/${TOKEN}/`, `https://trading-app-qtsw.onrender.com/l/${TOKEN}?utm_source=kakao#top`, `  leagueoftrading://league-invite/${TOKEN}/ `]) {
      assert.equal(inviteTokenOf(url), TOKEN, url);
    }
  });

  it('nothing else: other screens’ links, a cut or lengthened token, another path, no link', () => {
    for (const url of [null, undefined, '', 'leagueoftrading://', 'leagueoftrading://open', `leagueoftrading://league-invite/${TOKEN.slice(1)}`,
      `leagueoftrading://league-invite/${TOKEN}x`, `https://trading-app-qtsw.onrender.com/api/v1/l/${TOKEN}`, `http://trading-app-qtsw.onrender.com/l/${TOKEN}`,
      `https://trading-app-qtsw.onrender.com/l/${TOKEN}/more`, `fb1450675133819583://league-invite/${TOKEN}`, `https://trading-app-qtsw.onrender.com/l/${'%'.repeat(43)}`]) {
      assert.equal(inviteTokenOf(url), null, String(url));
    }
  });
});

describe('an invitation kept on the device', () => {
  const now = Date.parse('2027-01-05T03:00:00.000Z');
  const HOUR = 3_600_000;
  it('lasts as long as its link can, and what cannot be read is nothing', () => {
    const kept = (at: number) => JSON.stringify({ token: TOKEN, at });
    assert.deepEqual(parsePendingInvite(kept(now - 23 * HOUR), now), { token: TOKEN, at: now - 23 * HOUR });
    assert.equal(parsePendingInvite(kept(now - 24 * HOUR), now), null);
    // A phone whose clock was set back a little still shows it, one set back by days does not keep it forever.
    assert.equal(parsePendingInvite(kept(now + HOUR), now)?.token, TOKEN);
    assert.equal(parsePendingInvite(kept(now + 48 * HOUR), now), null);
    for (const value of [null, '', 'not json', 'null', '[]', '{}', JSON.stringify({ token: 'x', at: now }), JSON.stringify({ token: TOKEN })]) assert.equal(parsePendingInvite(value, now), null, String(value));
  });
});

/**
 * Three places have to agree before a link opens the app: what the server
 * writes into the links and its two /.well-known files, what iOS gets from
 * app.json at the build and what Android gets from the committed manifest.
 */
describe('the domain and ids of the links', () => {
  const read = (path: string) => readFileSync(resolve(path), 'utf8');
  const app = JSON.parse(read('app.json')) as {
    scheme: string;
    ios: { bundleIdentifier: string; associatedDomains: string[] };
    android: { package: string; intentFilters: Array<{ action: string; autoVerify: boolean; category: string[]; data: Array<Record<string, string>> }> };
  };
  const server = read('../backend/src/friend-leagues/league-link.config.ts');
  const constant = (source: string, name: string) => new RegExp(`${name} = '([^']+)'`).exec(source)?.[1];
  const host = new URL(constant(server, 'DEFAULT_LINK_ORIGIN') ?? '').host;

  it('the server names this app’s scheme, package and bundle id', () => {
    assert.equal(constant(server, 'APP_SCHEME'), app.scheme);
    assert.equal(constant(server, 'ANDROID_PACKAGE'), app.android.package);
    assert.equal(constant(read('../backend/src/app-release/app-store-lookup.service.ts'), 'APP_STORE_BUNDLE_ID'), app.ios.bundleIdentifier);
  });

  it('iOS and Android open that server’s /l/ links, and only those', () => {
    assert.deepEqual(app.ios.associatedDomains, [`applinks:${host}`]);
    assert.deepEqual(app.android.intentFilters, [{ action: 'VIEW', autoVerify: true, data: [{ scheme: 'https', host, pathPrefix: '/l/' }], category: ['BROWSABLE', 'DEFAULT'] }]);
    const manifest = read('android/app/src/main/AndroidManifest.xml');
    const filters = [...manifest.matchAll(/<intent-filter([^>]*)>([\s\S]*?)<\/intent-filter>/g)].map(([, attributes, body]) => ({ attributes: attributes.trim(), body }));
    const web = filters.filter(({ body }) => body.includes('android:scheme="https"'));
    assert.equal(web.length, 1);
    assert.equal(web[0].attributes, 'android:autoVerify="true"');
    assert.deepEqual([...web[0].body.matchAll(/<data ([^>]*)\/>/g)].map((match) => match[1]), [`android:scheme="https" android:host="${host}" android:pathPrefix="/l/"`]);
    for (const name of ['action.VIEW', 'category.DEFAULT', 'category.BROWSABLE']) assert.equal(web[0].body.includes(`android.intent.${name}`), true, name);
    // The app's own address, which the web page uses, has its filter too.
    assert.equal(filters.some(({ body }) => body.includes(`<data android:scheme="${app.scheme}"/>`)), true);
  });

  it('Android: an app reopened from the recent apps does not open the old link again', () => {
    const activity = read('android/app/src/main/java/com/nanghwa/tradingclass/MainActivity.kt');
    const create = activity.slice(activity.indexOf('override fun onCreate('));
    const cleared = create.indexOf('if ((intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) intent.data = null');
    assert.equal(cleared > 0 && cleared < create.indexOf('super.onCreate('), true, 'before React Native reads the first link');
  });
});
