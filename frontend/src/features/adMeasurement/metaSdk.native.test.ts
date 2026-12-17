import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { AD_MEASUREMENT_CONSENT_VERSION } from './consent.ts';
import { createAdMeasurement } from './controller.ts';

const require = createRequire(import.meta.url);
const { load } = require('../../../test/ledgerTestHarness.cjs');

function iosAdapter(start: () => Promise<unknown> = async () => 'started') {
  const calls = { request: 0, stop: 0, event: 0 };
  const appState = { currentState: 'active' };
  const { metaSdk } = load(resolve('src/features/adMeasurement/metaSdk.native.ts'), {
    'react-native': {
      Platform: { OS: 'ios' },
      AppState: appState,
      NativeModules: {
        FBSettings: {
          startMeasurement: start,
          stopMeasurement: async () => { calls.stop += 1; return true; },
          logCompletedRegistration: async () => { calls.event += 1; },
        },
      },
    },
    'expo-tracking-transparency': {
      getTrackingPermissionsAsync: async () => ({ status: 'undetermined', canAskAgain: true }),
      requestTrackingPermissionsAsync: async () => { calls.request += 1; return { status: 'granted', canAskAgain: false }; },
    },
  }) as typeof import('./metaSdk.native');
  return { metaSdk, calls, appState };
}

describe('Meta iOS native adapter', () => {
  it('requests ATT only in the foreground and returns the actual permission state', async () => {
    const { metaSdk, calls, appState } = iosAdapter();
    appState.currentState = 'background';
    assert.equal((await metaSdk.requestTracking())?.status, 'undetermined');
    assert.equal(calls.request, 0);
    appState.currentState = 'active';
    assert.equal((await metaSdk.requestTracking())?.status, 'granted');
    assert.equal(calls.request, 1);
  });

  it('stops after a silent start times out and ignores a later start acknowledgement', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let acknowledge!: () => void;
    const { metaSdk, calls } = iosAdapter(() => new Promise((resolve) => { acknowledge = () => resolve('started'); }));
    const controller = createAdMeasurement({
      platform: 'ios',
      sdk: { ...metaSdk, getTracking: async () => ({ status: 'granted', canAskAgain: false }) },
      readRecord: async () => JSON.stringify({
        choice: 'granted',
        version: AD_MEASUREMENT_CONSENT_VERSION,
        decidedAt: '2026-12-15T04:00:00.000Z',
        sdkOn: true,
      }),
      writeRecord: async () => undefined,
      now: () => new Date('2026-12-15T04:30:00.000Z'),
    });

    const startup = controller.init();
    await new Promise((resolve) => setImmediate(resolve));
    controller.logCompletedRegistration();
    t.mock.timers.tick(10_000);
    await startup;
    assert.equal(calls.stop, 1);
    assert.equal(controller.getState().ready, true);
    acknowledge();
    await new Promise((resolve) => setImmediate(resolve));
    controller.logCompletedRegistration();
    assert.equal(controller.getState().active, false);
    assert.equal(calls.event, 0);
  });
});
