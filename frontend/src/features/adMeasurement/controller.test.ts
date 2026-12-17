import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AD_MEASUREMENT_CONSENT_VERSION, parseConsentRecord, type Tracking } from './consent.ts';
import { createAdMeasurement, type StartResult } from './controller.ts';

/**
 * The 광고 성과 측정 controller over a fake SDK and storage: what reaches the
 * Meta SDK (start/stop with the consent they act for, the iOS prompt) for each
 * stored choice, answer, failure and relaunch. A relaunch is a new controller
 * over the stored record: the SDK never starts by itself, so a launch begins
 * with it off. Assertions compare small values only (call lists, strings,
 * flags).
 */
const granted: Tracking = { status: 'granted', canAskAgain: false };
const denied: Tracking = { status: 'denied', canAskAgain: false };
const undetermined: Tracking = { status: 'undetermined', canAskAgain: true };

const DECIDED = '2026-11-20T00:00:00.000Z';
const NOW = '2026-11-21T03:00:00.000Z';
const stored = (choice: 'granted' | 'declined', sdkOn: boolean, version: string = AD_MEASUREMENT_CONSENT_VERSION) =>
  JSON.stringify({ choice, version, decidedAt: DECIDED, sdkOn });

type Options = {
  platform?: 'android' | 'ios' | 'unsupported';
  record?: string | null;
  tracking?: Tracking;
  prompted?: Tracking;
  available?: boolean;
  keepsWithdrawals?: boolean;
  readFails?: boolean;
  writeFails?: boolean;
  startFails?: boolean;
  startResult?: StartResult;
  stopFails?: boolean;
  stopKept?: boolean;
};

function setup(options: Options = {}) {
  const platform = options.platform ?? 'android';
  const h = {
    calls: [] as string[],
    record: options.record ?? null,
    tracking: options.tracking ?? null,
    writeFails: options.writeFails ?? false,
    startFails: options.startFails ?? false,
    startResult: options.startResult ?? ('started' as StartResult),
    stopFails: options.stopFails ?? false,
    stopKept: options.stopKept ?? true,
    /** A write or a stop that has not finished (the app may close meanwhile). */
    writeGate: null as Promise<void> | null,
    stopGate: null as Promise<void> | null,
    startGate: null as Promise<void> | null,
    trackingGate: null as Promise<void> | null,
    requestGate: null as Promise<void> | null,
    requestedWith: [] as Array<{ choice: string | undefined; prompt: string }>,
    event: (...args: unknown[]) => {
      assert.equal(args.length, 0);
      return Promise.resolve();
    },
  };
  const measurement = createAdMeasurement({
    platform,
    sdk: {
      available: () => options.available ?? true,
      keepsWithdrawals: options.keepsWithdrawals ?? true,
      getTracking: async () => {
        h.calls.push('getTracking');
        if (h.trackingGate) await h.trackingGate;
        return h.tracking;
      },
      requestTracking: async () => {
        h.calls.push('requestTracking');
        h.requestedWith.push({ choice: parseConsentRecord(h.record)?.choice, prompt: measurement.getState().prompt });
        if (h.requestGate) await h.requestGate;
        h.tracking = options.prompted === undefined ? granted : options.prompted;
        return h.tracking;
      },
      start: async (consent) => {
        h.calls.push(`start:${consent}`);
        if (h.startGate) await h.startGate;
        if (h.startFails) throw new Error('native failure');
        return h.startResult;
      },
      logCompletedRegistration: (...args) => { h.calls.push('registration'); return h.event(...args); },
      stop: async (consent) => {
        h.calls.push(`stop:${consent}`);
        if (h.stopGate) await h.stopGate;
        if (h.stopFails) throw new Error('native failure');
        return h.stopKept;
      },
    },
    readRecord: async () => { h.calls.push('read'); if (options.readFails) throw new Error('storage failure'); return h.record; },
    writeRecord: async (raw) => {
      h.calls.push('write');
      if (h.writeGate) await h.writeGate;
      if (h.writeFails) throw new Error('storage failure');
      h.record = raw;
    },
    now: () => new Date(NOW),
  });
  /** start/stop (with their consent) and the iOS prompt, in order. */
  const sdkCalls = () => h.calls.filter((call) => call.startsWith('start') || call.startsWith('stop') || call === 'requestTracking');
  const starts = () => h.calls.filter((call) => call.startsWith('start')).length;
  const saved = () => parseConsentRecord(h.record);
  return { h, measurement, sdkCalls, starts, saved,
    registrations: () => h.calls.filter((call) => call === 'registration').length,
    state: () => measurement.getState() };
}

/** The next app launch on the same device: only what was stored survives. */
const relaunch = (previous: { h: { record: string | null } }, options: Options = {}) => setup({ ...options, record: previous.h.record });

describe('광고 성과 측정 at launch: the stored choice decides', () => {
  it('first launch without a choice: asks once and touches no SDK', async () => {
    const s = setup();
    await s.measurement.init();
    await s.measurement.init();
    assert.deepEqual(s.h.calls, ['read']);
    assert.equal(s.state().ready, true);
    assert.equal(s.state().prompt, 'launch');
    assert.equal(s.state().active, false);
  });

  it('declining keeps the SDK untouched, and a relaunch neither measures nor asks again', async () => {
    const s = setup();
    await s.measurement.init();
    assert.equal(await s.measurement.answer('declined'), 'saved');
    assert.deepEqual(s.sdkCalls(), []);
    assert.equal(s.saved()?.choice, 'declined');
    assert.equal(s.saved()?.sdkOn, false);
    assert.equal(s.saved()?.decidedAt, NOW);
    assert.equal(s.state().prompt, 'none');

    const next = relaunch(s);
    await next.measurement.init();
    assert.deepEqual(next.h.calls, ['read']);
    assert.equal(next.state().prompt, 'none');
  });

  it('a valid consent starts at once on a relaunch, for that consent, without a question', async () => {
    const s = setup({ record: stored('granted', true) });
    await s.measurement.init();
    assert.deepEqual(s.h.calls, ['read', `start:${DECIDED}`]);
    assert.equal(s.state().prompt, 'none');
    assert.equal(s.state().active, true);
  });

  it('a consent to an older notice measures nothing until the new one is agreed to', async () => {
    const s = setup({ record: stored('granted', true, '2026-01-01') });
    await s.measurement.init();
    // It may have run under the old notice: stopped (kept for that consent), never started.
    assert.deepEqual(s.sdkCalls(), [`stop:${DECIDED}`]);
    assert.equal(s.starts(), 0);
    assert.equal(s.state().prompt, 'launch');
    assert.equal(s.state().choice === null, true);
    assert.equal(s.saved()?.sdkOn, false);

    assert.equal(await s.measurement.answer('granted'), 'saved');
    assert.deepEqual(s.sdkCalls(), [`stop:${DECIDED}`, `start:${NOW}`]);
    assert.equal(s.state().active, true);
  });

  it('an unreadable choice starts nothing and asks nothing this session', async () => {
    const s = setup({ readFails: true });
    await s.measurement.init();
    // The stop (for no consent) also drops what the SDK kept from before.
    assert.deepEqual(s.sdkCalls(), ['stop:']);
    assert.equal(s.starts(), 0);
    assert.equal(s.state().prompt, 'none');
    assert.equal(s.state().active, false);
    assert.equal(s.state().ready, true);
  });

  it('a missing or damaged record counts as no choice: asked again, nothing measured', async () => {
    const records = [
      null,
      '',
      '{"choice":"granted"',
      '"granted"',
      JSON.stringify({ choice: 'granted', decidedAt: DECIDED, sdkOn: true }),
      JSON.stringify({ choice: 'yes', version: AD_MEASUREMENT_CONSENT_VERSION, decidedAt: DECIDED, sdkOn: true }),
      JSON.stringify({ choice: 'granted', version: AD_MEASUREMENT_CONSENT_VERSION, decidedAt: 20261120, sdkOn: true }),
    ];
    for (const record of records) {
      const s = setup({ record });
      await s.measurement.init();
      assert.equal(s.starts(), 0, String(record));
      assert.equal(s.state().prompt, 'launch', String(record));
      assert.equal(s.state().active, false, String(record));
    }
  });
});

describe('광고 성과 측정 on Android', () => {
  it('agreeing saves the choice, marks the SDK on, then starts it once for that consent', async () => {
    const s = setup();
    await s.measurement.init();
    assert.equal(await s.measurement.answer('granted'), 'saved');
    assert.deepEqual(s.h.calls, ['read', 'write', 'write', `start:${NOW}`]);
    assert.equal(s.saved()?.choice, 'granted');
    assert.equal(s.saved()?.sdkOn, true);
    assert.equal(s.state().active, true);
    await s.measurement.answer('granted');
    assert.equal(s.starts(), 1);
  });

  it('withdrawing stops the SDK first, for the consent withdrawn, then saves the choice', async () => {
    const s = setup({ record: stored('granted', true) });
    await s.measurement.init();
    assert.equal(await s.measurement.answer('declined'), 'saved');
    assert.deepEqual(s.h.calls, ['read', `start:${DECIDED}`, `stop:${DECIDED}`, 'write']);
    assert.equal(s.saved()?.choice, 'declined');
    assert.equal(s.saved()?.sdkOn, false);
    assert.equal(s.state().active, false);
    assert.equal(s.state().choice, 'declined');
  });

  it('a relaunch right after a withdrawal measures nothing', async () => {
    const s = setup({ record: stored('granted', true) });
    await s.measurement.init();
    await s.measurement.answer('declined');
    const next = relaunch(s);
    await next.measurement.init();
    assert.deepEqual(next.h.calls, ['read']);
    assert.equal(next.state().choice, 'declined');
  });

  it('a stop that never completed (the app closed meanwhile) is repeated on the next launch', async () => {
    const s = setup({ record: stored('declined', true) });
    await s.measurement.init();
    assert.deepEqual(s.sdkCalls(), [`stop:${DECIDED}`]);
    assert.equal(s.starts(), 0);
    assert.equal(s.saved()?.sdkOn, false);
  });

  it('a stop the SDK could not keep for the next launches stays marked, so it is repeated', async () => {
    const s = setup({ record: stored('granted', true), stopKept: false });
    await s.measurement.init();
    assert.equal(await s.measurement.answer('declined'), 'saved');
    assert.equal(s.state().active, false);
    assert.equal(s.saved()?.choice, 'declined');
    assert.equal(s.saved()?.sdkOn, true);

    const next = relaunch(s);
    await next.measurement.init();
    assert.deepEqual(next.sdkCalls(), [`stop:${NOW}`]);
    assert.equal(next.starts(), 0);
    assert.equal(next.saved()?.sdkOn, false);
  });

  it('a repeated stop at launch that throws stays marked, so the next launch stops again', async () => {
    const s = setup({ record: stored('declined', true), stopFails: true });
    await s.measurement.init();
    assert.deepEqual(s.sdkCalls(), [`stop:${DECIDED}`]);
    assert.equal(s.starts(), 0);
    assert.equal(s.saved()?.sdkOn, true);
  });

  it('a repeated stop at launch that the SDK could not keep stays marked until one is kept', async () => {
    const s = setup({ record: stored('declined', true), stopKept: false });
    await s.measurement.init();
    assert.deepEqual(s.sdkCalls(), [`stop:${DECIDED}`]);
    assert.equal(s.saved()?.sdkOn, true);
    const next = relaunch(s);
    await next.measurement.init();
    assert.deepEqual(next.sdkCalls(), [`stop:${DECIDED}`]);
    assert.equal(next.starts(), 0);
    assert.equal(next.saved()?.sdkOn, false);
  });

  it('a stop that throws is not recorded as done: still on, still marked, said to the person', async () => {
    const s = setup({ record: stored('granted', true), stopFails: true });
    await s.measurement.init();
    assert.equal(await s.measurement.answer('declined'), 'stopFailed');
    assert.equal(s.state().active, true);
    assert.equal(s.state().choice, 'declined');
    assert.equal(s.saved()?.choice, 'declined');
    assert.equal(s.saved()?.sdkOn, true);

    // The next launch never starts it (the choice says no) and stops it again.
    const next = relaunch(s);
    await next.measurement.init();
    assert.deepEqual(next.sdkCalls(), [`stop:${NOW}`]);
    assert.equal(next.starts(), 0);
    assert.equal(next.saved()?.sdkOn, false);
  });

  it('closing the app before the stop or the save finishes still never measures on the next launch', async () => {
    // The app closes after the SDK kept the stop but before its answer arrived:
    // nothing was saved here, yet the SDK refuses that consent from then on.
    // (Closed before the SDK acted at all, the withdrawal reached no store.)
    const stopping = setup({ record: stored('granted', true) });
    await stopping.measurement.init();
    stopping.h.stopGate = new Promise(() => undefined);
    void stopping.measurement.answer('declined');
    await new Promise((done) => setImmediate(done));
    assert.equal(stopping.state().busy, true);
    assert.equal(stopping.state().active, true);
    const afterStop = relaunch(stopping, { startResult: 'withdrawn' });
    await afterStop.measurement.init();
    assert.equal(afterStop.state().active, false);
    assert.equal(afterStop.state().choice, 'declined');
    assert.equal(afterStop.saved()?.choice, 'declined');

    // Save still running when the app closes: the stop already held.
    const saving = setup({ record: stored('granted', true) });
    await saving.measurement.init();
    saving.h.writeGate = new Promise(() => undefined);
    void saving.measurement.answer('declined');
    await new Promise((done) => setImmediate(done));
    assert.deepEqual(saving.sdkCalls(), [`start:${DECIDED}`, `stop:${DECIDED}`]);
    assert.equal(saving.state().active, false);
    const afterSave = relaunch(saving, { startResult: 'withdrawn' });
    await afterSave.measurement.init();
    assert.deepEqual(afterSave.sdkCalls(), [`start:${DECIDED}`]);
    assert.equal(afterSave.state().active, false);
    assert.equal(afterSave.saved()?.choice, 'declined');
  });

  it('a withdrawal that cannot be saved still stops, and holds through the SDK on the next launch', async () => {
    const s = setup({ record: stored('granted', true) });
    await s.measurement.init();
    s.h.writeFails = true;
    // The SDK keeps the withdrawal of that consent: it counts as made.
    assert.equal(await s.measurement.answer('declined'), 'saved');
    assert.deepEqual(s.sdkCalls(), [`start:${DECIDED}`, `stop:${DECIDED}`]);
    assert.equal(s.state().active, false);
    assert.equal(s.state().choice, 'declined');
    assert.equal(s.saved()?.choice, 'granted');

    // Storage works again: the stale consent is refused and saved as 동의하지 않음.
    const next = relaunch(s, { startResult: 'withdrawn' });
    await next.measurement.init();
    assert.deepEqual(next.sdkCalls(), [`start:${DECIDED}`]);
    assert.equal(next.state().active, false);
    assert.equal(next.state().choice, 'declined');
    assert.equal(next.state().prompt, 'none');
    assert.equal(next.saved()?.choice, 'declined');
    assert.equal(next.saved()?.decidedAt, NOW);

    // Storage still failing: refused again, nothing measured.
    const failing = relaunch(s, { startResult: 'withdrawn', writeFails: true });
    await failing.measurement.init();
    assert.equal(failing.state().active, false);
    assert.equal(failing.state().choice, 'declined');
  });

  it('when neither the save nor the SDK keeps a withdrawal, the person is told it failed', async () => {
    const s = setup({ record: stored('granted', true), stopKept: false });
    await s.measurement.init();
    s.h.writeFails = true;
    assert.equal(await s.measurement.answer('declined'), 'failed');
    assert.equal(s.state().active, false);
    assert.equal(s.state().choice, 'granted');

    const stopFailed = setup({ record: stored('granted', true), stopFails: true });
    await stopFailed.measurement.init();
    stopFailed.h.writeFails = true;
    assert.equal(await stopFailed.measurement.answer('declined'), 'failed');
    assert.equal(stopFailed.state().active, true);
    assert.equal(stopFailed.state().choice, 'granted');
  });

  it('agreeing again after a withdrawal in the same session measures from the next launch', async () => {
    const s = setup({ record: stored('granted', true) });
    await s.measurement.init();
    await s.measurement.answer('declined');
    // The SDK ran in this process and was stopped: it starts again only in a new one.
    s.h.startResult = 'nextLaunch';
    assert.equal(await s.measurement.answer('granted'), 'saved');
    assert.equal(s.state().active, false);
    assert.equal(s.state().deferred, true);
    assert.equal(s.saved()?.choice, 'granted');
    assert.equal(s.saved()?.sdkOn, true);

    const next = relaunch(s);
    await next.measurement.init();
    assert.deepEqual(next.sdkCalls(), [`start:${NOW}`]);
    assert.equal(next.state().active, true);
    assert.equal(next.state().deferred, false);
  });

  it('agreeing again in a later session measures at once', async () => {
    const s = setup({ record: stored('declined', false) });
    await s.measurement.init();
    assert.equal(await s.measurement.answer('granted'), 'saved');
    assert.deepEqual(s.sdkCalls(), [`start:${NOW}`]);
    assert.equal(s.state().active, true);
  });
});

describe('광고 성과 측정 on iOS', () => {
  it('saves app consent before the separate ATT request and starts only when authorized', async () => {
    const s = setup({ platform: 'ios', tracking: undetermined, prompted: granted });
    await s.measurement.init();
    assert.deepEqual(s.h.calls, ['read', 'getTracking']);
    assert.equal(await s.measurement.answer('granted'), 'saved');
    assert.deepEqual(s.h.calls, ['read', 'getTracking', 'write', 'getTracking', 'requestTracking', 'write', `start:${NOW}`]);
    assert.equal(s.saved()?.choice, 'granted');
    assert.deepEqual(s.h.requestedWith, [{ choice: 'granted', prompt: 'none' }]);
    await s.measurement.requestSystemTracking();
    await s.measurement.requestSystemTracking();
    assert.deepEqual(s.sdkCalls(), ['requestTracking', `start:${NOW}`]);
    assert.equal(s.state().active, true);
  });

  it('a refused 앱 추적 허용 keeps the consent but measures nothing', async () => {
    const s = setup({ platform: 'ios', tracking: undetermined, prompted: denied });
    await s.measurement.init();
    assert.equal(await s.measurement.answer('granted'), 'saved');
    await s.measurement.requestSystemTracking();
    assert.deepEqual(s.sdkCalls(), ['requestTracking']);
    assert.equal(s.saved()?.choice, 'granted');
    assert.equal(s.saved()?.sdkOn, false);
    assert.equal(s.state().tracking?.status, 'denied');
    assert.equal(s.state().active, false);
  });

  it('never shows the system prompt on launch, on 동의하지 않음 or after a refusal', async () => {
    const declining = setup({ platform: 'ios', tracking: undetermined });
    await declining.measurement.init();
    await declining.measurement.answer('declined');
    await declining.measurement.requestSystemTracking();
    assert.deepEqual(declining.sdkCalls(), []);

    const refused = setup({ platform: 'ios', tracking: denied });
    await refused.measurement.init();
    await refused.measurement.answer('granted');
    await refused.measurement.requestSystemTracking();
    assert.deepEqual(refused.sdkCalls(), []);
  });

  it('keeps ATT and measurement off when saving app consent fails', async () => {
    for (const tracking of [undetermined, granted]) {
      const s = setup({ platform: 'ios', tracking, writeFails: true });
      await s.measurement.init();
      assert.equal(await s.measurement.answer('granted'), 'failed');
      assert.deepEqual(s.sdkCalls(), []);
      assert.equal(s.state().prompt, 'launch');
      assert.equal(s.state().active, false);
    }
  });

  it('starts when ATT is already authorized and never prompts in a disallowed or unknown state', async () => {
    for (const tracking of [granted, denied, { ...undetermined, canAskAgain: false }, null]) {
      const s = setup({ platform: 'ios', tracking });
      await s.measurement.init();
      assert.equal(await s.measurement.answer('granted'), 'saved');
      assert.deepEqual(s.sdkCalls(), tracking === granted ? [`start:${NOW}`] : []);
      assert.equal(s.state().active, tracking === granted);
    }
  });

  it('does not repeat an unanswered system prompt on startup or foreground refresh', async () => {
    const s = setup({ platform: 'ios', tracking: undetermined, prompted: undetermined });
    await s.measurement.init();
    await s.measurement.answer('granted');
    await s.measurement.refreshTracking();
    assert.deepEqual(s.sdkCalls(), ['requestTracking']);
    assert.equal(s.state().active, false);
    const next = relaunch(s, { platform: 'ios', tracking: undetermined });
    await next.measurement.init();
    assert.deepEqual(next.sdkCalls(), []);
  });

  it('allows only a new signup after ATT and SDK confirmation, without replaying an earlier signup', async () => {
    const s = setup({ platform: 'ios', tracking: undetermined, prompted: granted });
    await s.measurement.init();
    let answerATT!: () => void;
    s.h.requestGate = new Promise((resolve) => { answerATT = resolve; });
    const decision = s.measurement.answer('granted');
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(s.sdkCalls(), ['requestTracking']);
    s.measurement.logCompletedRegistration();
    assert.equal(s.registrations(), 0);
    answerATT();
    assert.equal(await decision, 'saved');
    assert.equal(s.registrations(), 0);
    s.measurement.logCompletedRegistration();
    assert.equal(s.registrations(), 1);
  });

  it('does not request ATT if a withdrawal is queued during the permission read', async () => {
    const s = setup({ platform: 'ios', tracking: undetermined });
    await s.measurement.init();
    let finishRead!: () => void;
    s.h.trackingGate = new Promise((resolve) => { finishRead = resolve; });
    const consent = s.measurement.answer('granted');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(s.h.calls.at(-1), 'getTracking');
    const withdrawal = s.measurement.answer('declined');
    finishRead();
    await consent;
    await withdrawal;
    assert.deepEqual(s.sdkCalls(), [`stop:${NOW}`]);
    assert.equal(s.saved()?.choice, 'declined');
  });

  it('keeps the registration event blocked when a start fails and native cleanup also rejects', async () => {
    const s = setup({ platform: 'ios', tracking: granted, startFails: true, stopFails: true });
    await s.measurement.init();
    assert.equal(await s.measurement.answer('granted'), 'saved');
    assert.deepEqual(s.sdkCalls(), [`start:${NOW}`, 'stop:']);
    assert.equal(s.state().busy, false);
    assert.equal(s.saved()?.sdkOn, true);
    s.measurement.logCompletedRegistration();
    assert.equal(s.registrations(), 0);
    assert.equal(await s.measurement.answer('declined'), 'stopFailed');
    const next = relaunch(s, { platform: 'ios', tracking: granted });
    await next.measurement.init();
    assert.equal(next.state().active, false);
    assert.equal(next.starts(), 0);
  });

  it('follows 앱 추적 허용 changed in the system settings', async () => {
    const s = setup({ platform: 'ios', record: stored('granted', true), tracking: granted });
    await s.measurement.init();
    assert.deepEqual(s.sdkCalls(), [`start:${DECIDED}`]);
    s.h.tracking = denied;
    await s.measurement.refreshTracking();
    assert.deepEqual(s.sdkCalls(), [`start:${DECIDED}`, 'stop:']);
    assert.equal(s.saved()?.sdkOn, false);
    assert.equal(s.saved()?.choice, 'granted');
    s.h.tracking = granted;
    s.h.startResult = 'nextLaunch';
    await s.measurement.refreshTracking();
    assert.deepEqual(s.sdkCalls(), [`start:${DECIDED}`, 'stop:', `start:${DECIDED}`]);
    assert.equal(s.state().deferred, true);
    assert.equal(s.state().active, false);
    const next = relaunch(s, { platform: 'ios', tracking: granted });
    await next.measurement.init();
    assert.equal(next.state().active, true);
  });

  it('a consent from before 앱 추적 허용 was refused starts nothing on launch', async () => {
    const s = setup({ platform: 'ios', record: stored('granted', false), tracking: denied });
    await s.measurement.init();
    assert.deepEqual(s.sdkCalls(), []);
    assert.equal(s.state().prompt, 'none');
  });

  it('withdrawing stops at once; a withdrawal that cannot be saved is said to have failed', async () => {
    const s = setup({ platform: 'ios', record: stored('granted', true), tracking: granted });
    await s.measurement.init();
    assert.equal(await s.measurement.answer('declined'), 'saved');
    assert.deepEqual(s.sdkCalls(), [`start:${DECIDED}`, `stop:${DECIDED}`]);
    assert.equal(s.state().active, false);
    assert.equal(s.saved()?.choice, 'declined');

    // A consent that never measured (앱 추적 not allowed) is withdrawn without a stop warning.
    const unmeasured = setup({ platform: 'ios', record: stored('granted', false), tracking: denied, stopFails: true });
    await unmeasured.measurement.init();
    assert.equal(await unmeasured.measurement.answer('declined'), 'saved');
    assert.equal(unmeasured.state().active, false);
    assert.equal(unmeasured.saved()?.choice, 'declined');

    // When neither store can keep the withdrawal, this process still stops.
    const failing = setup({ platform: 'ios', record: stored('granted', true), tracking: granted, stopKept: false });
    await failing.measurement.init();
    failing.h.writeFails = true;
    assert.equal(await failing.measurement.answer('declined'), 'failed');
    assert.equal(failing.state().active, false);
    assert.equal(failing.state().choice, 'granted');
  });
});

describe('광고 성과 측정 fails closed', () => {
  it('a consent that cannot be saved is not acted on', async () => {
    const s = setup({ writeFails: true });
    await s.measurement.init();
    assert.equal(await s.measurement.answer('granted'), 'failed');
    assert.deepEqual(s.sdkCalls(), []);
    assert.equal(s.state().prompt, 'launch');
    assert.equal(s.state().choice === null, true);
  });

  it('a start that throws leaves the measurement off and is tried again on the next launch', async () => {
    const s = setup({ startFails: true });
    await s.measurement.init();
    assert.equal(await s.measurement.answer('granted'), 'saved');
    assert.equal(s.starts(), 1);
    assert.equal(s.state().active, false);
    assert.equal(s.state().busy, false);
    assert.equal(s.saved()?.sdkOn, true);

    const next = relaunch(s);
    await next.measurement.init();
    assert.deepEqual(next.sdkCalls(), [`start:${NOW}`]);
    assert.equal(next.state().active, true);
  });

  it('a start that cannot be marked first is not made', async () => {
    const s = setup({ record: stored('granted', false), writeFails: true });
    await s.measurement.init();
    assert.equal(s.starts(), 0);
    assert.equal(s.state().active, false);
  });

  it('a build without the SDK never asks and never calls it', async () => {
    for (const options of [{ available: false }, { platform: 'unsupported' as const }]) {
      const s = setup(options);
      await s.measurement.init();
      assert.equal(await s.measurement.answer('granted'), 'failed');
      s.measurement.openSettingsPrompt();
      assert.deepEqual(s.h.calls, []);
      assert.equal(s.state().supported, false);
      assert.equal(s.state().prompt, 'none');
    }
  });
});

describe('광고 성과 측정 prompts', () => {
  it('설정 opens the sheet to agree; closing it changes nothing', async () => {
    const s = setup({ record: stored('declined', false) });
    await s.measurement.init();
    s.measurement.openSettingsPrompt();
    assert.equal(s.state().prompt, 'settings');
    s.measurement.closePrompt();
    assert.equal(s.state().prompt, 'none');
    assert.equal(s.saved()?.choice, 'declined');
  });

  it('the launch question cannot be closed without an answer', async () => {
    const s = setup();
    await s.measurement.init();
    s.measurement.closePrompt();
    assert.equal(s.state().prompt, 'launch');
  });

  it('decisions run one at a time, in order', async () => {
    const s = setup();
    await s.measurement.init();
    const [first, second] = await Promise.all([s.measurement.answer('granted'), s.measurement.answer('declined')]);
    assert.equal(first, 'saved');
    assert.equal(second, 'saved');
    assert.deepEqual(s.sdkCalls(), [`stop:${NOW}`]);
    assert.equal(s.saved()?.choice, 'declined');
  });
});

describe('Meta CompleteRegistration', () => {
  it('calls the fixed event with no parameters only after startup has confirmed', async () => {
    const s = setup({ record: stored('granted', true) });
    let started!: () => void;
    s.h.startGate = new Promise((resolve) => { started = resolve; });
    const init = s.measurement.init();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(s.starts(), 1);
    s.measurement.logCompletedRegistration();
    assert.equal(s.registrations(), 0);
    started();
    await init;
    assert.equal(s.registrations(), 0);
    s.measurement.logCompletedRegistration();
    assert.equal(s.registrations(), 1);
  });

  it('drops registration immediately under missing, declined, old or corrupt consent, missing SDK and failed start', async () => {
    for (const options of [
      {},
      { record: stored('declined', false) },
      { record: stored('granted', true, '2026-12-15') },
      { record: stored('granted', true, '2026-11-21') },
      { record: stored('granted', true).replace(DECIDED, 'broken') },
      { readFails: true },
      { available: false, record: stored('granted', true) },
      { startFails: true, record: stored('granted', true) },
    ]) {
      const s = setup(options);
      await s.measurement.init();
      s.measurement.logCompletedRegistration();
      assert.equal(s.registrations(), 0, JSON.stringify(options));
      await s.measurement.answer('granted');
      assert.equal(s.registrations(), 0, 'a later grant never replays the event');
    }
  });

  it('drops events before ATT authorization, during an ATT re-check and after revocation', async () => {
    for (const tracking of [null, denied, undetermined]) {
      const s = setup({ platform: 'ios', tracking, record: stored('granted', false) });
      await s.measurement.init();
      s.measurement.logCompletedRegistration();
      assert.equal(s.registrations(), 0);
    }
    const s = setup({ platform: 'ios', tracking: granted, record: stored('granted', true) });
    await s.measurement.init();
    s.measurement.logCompletedRegistration();
    assert.equal(s.registrations(), 1);
    s.h.tracking = denied;
    let rechecked!: () => void;
    s.h.trackingGate = new Promise((resolve) => { rechecked = resolve; });
    const refreshing = s.measurement.refreshTracking();
    s.measurement.logCompletedRegistration();
    rechecked();
    await refreshing;
    s.measurement.logCompletedRegistration();
    assert.equal(s.registrations(), 1);
  });

  it('drops events once withdrawal is requested, even if both the stop and write fail', async () => {
    const s = setup({ record: stored('granted', true), stopFails: true });
    await s.measurement.init();
    s.h.writeFails = true;
    const withdrawing = s.measurement.answer('declined');
    s.measurement.logCompletedRegistration();
    assert.equal(await withdrawing, 'failed');
    s.measurement.logCompletedRegistration();
    assert.equal(s.registrations(), 0);
    assert.equal(s.state().active, true);
  });

  it('does not start the SDK if a withdrawal arrives while marking a pending start', async () => {
    const s = setup({ platform: 'ios', tracking: denied, record: stored('granted', false) });
    await s.measurement.init();
    s.h.tracking = granted;
    let finishWrite!: () => void;
    s.h.writeGate = new Promise((resolve) => { finishWrite = resolve; });
    const refreshing = s.measurement.refreshTracking();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(s.h.calls.at(-1), 'write');
    const withdrawing = s.measurement.answer('declined');
    s.measurement.logCompletedRegistration();
    finishWrite();
    await refreshing;
    assert.equal(await withdrawing, 'saved');
    assert.equal(s.starts(), 0);
    assert.equal(s.registrations(), 0);
    assert.equal(s.saved()?.choice, 'declined');
  });

  it('does not wait for an event and swallows synchronous and asynchronous SDK errors', async () => {
    const s = setup({ record: stored('granted', true) });
    await s.measurement.init();
    s.h.event = () => { throw new Error('bridge failure'); };
    assert.doesNotThrow(() => s.measurement.logCompletedRegistration());
    s.h.event = () => Promise.reject(new Error('SDK failure'));
    s.measurement.logCompletedRegistration();
    s.h.event = () => new Promise(() => undefined);
    s.measurement.logCompletedRegistration();
    assert.equal(await s.measurement.answer('declined'), 'saved');
    assert.equal(s.registrations(), 3);
  });
});
