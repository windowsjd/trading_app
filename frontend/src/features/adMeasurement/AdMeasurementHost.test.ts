import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { AD_MEASUREMENT_NOTICE, AD_MEASUREMENT_TRANSFER } from './consent.ts';

const require = createRequire(import.meta.url);
const React = require('react');
const { act, create } = require('react-test-renderer');
const { load } = require('../../../test/ledgerTestHarness.cjs');
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * The root 광고 성과 측정 host and its consent sheet over a fake controller:
 * when the sheet shows (never over the splash), what each button does, that
 * the launch question has no close, and iOS's return-from-settings re-check.
 * Small values only in assertions.
 */
type State = { ready: boolean; supported: boolean; prompt: 'none' | 'launch' | 'settings'; busy: boolean };
const settle = async () => { await act(async () => { await new Promise((done) => setImmediate(done)); }); };

function host({ platform = 'android', state = {} as Partial<State>, route = 'AuthStack' as string | null } = {}) {
  const h = {
    alerts: [] as string[],
    result: 'saved',
    state: { ready: true, supported: true, prompt: 'launch', busy: false, ...state } as State,
    route,
    init: 0,
    refresh: 0,
    actions: [] as string[],
    listeners: [] as Array<(next: string) => void>,
    removed: 0,
  };
  const Host = load(resolve('src/features/adMeasurement/AdMeasurementHost.tsx'), {
    'react-native': {
      Platform: { OS: platform },
      AppState: { addEventListener: (_type: string, listener: (next: string) => void) => {
        h.listeners.push(listener);
        return { remove: () => { h.removed += 1; } };
      } },
    },
    '../notifications/PushNotificationsHost': { useRootRouteName: () => h.route },
    './AdMeasurementConsentSheet': { __esModule: true, default: (props: object) => React.createElement('ConsentSheet', props) },
    './adMeasurement': {
      adMeasurement: {
        init: async () => { h.init += 1; },
        refreshTracking: async () => { h.refresh += 1; },
        answer: async (choice: string) => { h.actions.push(choice); return h.result; },
        closePrompt: () => { h.actions.push('close'); },
      },
      useAdMeasurement: () => h.state,
      alertIfNotSaved: (result: string) => { h.alerts.push(result); },
    },
  }).default;
  let renderer: any;
  const mount = async () => { await act(async () => { renderer = create(React.createElement(Host)); }); await settle(); };
  const rerender = async () => { await act(async () => { renderer.update(React.createElement(Host)); }); await settle(); };
  const sheet = () => renderer.root.findAll((node: any) => node.type === 'ConsentSheet')[0];
  return { h, mount, rerender, sheet, shown: () => renderer.root.findAll((node: any) => node.type === 'ConsentSheet').length, unmount: () => act(() => renderer.unmount()) };
}

describe('광고 성과 측정 host', () => {
  it('reads the choice once at start, before any sign-in', async () => {
    const s = host({ state: { prompt: 'none' }, route: null });
    await s.mount();
    await s.rerender();
    assert.equal(s.h.init, 1);
    assert.equal(s.shown(), 0);
  });

  it('asks after the splash, never over it, and the question has no close', async () => {
    const s = host({ route: 'Splash' });
    await s.mount();
    assert.equal(s.shown(), 0);
    s.h.route = 'AuthStack';
    await s.rerender();
    assert.equal(s.shown(), 1);
    assert.equal(s.sheet().props.requiresAnswer, true);
    assert.equal(s.sheet().props.platform, 'android');
  });

  it('passes each answer through, and closes only the sheet opened from 설정', async () => {
    const s = host({ platform: 'ios', state: { prompt: 'settings' } });
    await s.mount();
    assert.equal(s.sheet().props.requiresAnswer, false);
    assert.equal(s.sheet().props.platform, 'ios');
    await act(async () => { s.sheet().props.onSave('granted'); });
    await act(async () => { s.sheet().props.onSave('declined'); });
    await act(async () => { s.sheet().props.onClose(); });
    assert.deepEqual(s.h.actions, ['granted', 'declined', 'close']);
    s.unmount();
  });

  it('reports a save failure or an unconfirmed stop without silently applying another choice', async () => {
    const s = host();
    await s.mount();
    for (const result of ['failed', 'stopFailed']) {
      s.h.result = result;
      await act(async () => { s.sheet().props.onSave('declined'); });
    }
    assert.deepEqual(s.h.actions, ['declined', 'declined']);
    assert.deepEqual(s.h.alerts, ['failed', 'stopFailed']);
    s.unmount();
  });

  it('draws nothing without a question or where the SDK is missing', async () => {
    for (const state of [{ prompt: 'none' as const }, { supported: false }]) {
      const s = host({ state });
      await s.mount();
      assert.equal(s.shown(), 0, JSON.stringify(state));
      await s.unmount();
    }
  });

  it('iOS re-checks 앱 추적 허용 only after a return from the background', async () => {
    const s = host({ platform: 'ios', state: { prompt: 'none' } });
    await s.mount();
    const send = async (next: string) => { await act(async () => { for (const listener of [...s.h.listeners]) listener(next); }); };
    // The system prompt only makes the app inactive.
    await send('inactive');
    await send('active');
    assert.equal(s.h.refresh, 0);
    await send('background');
    await send('active');
    assert.equal(s.h.refresh, 1);
    await s.unmount();
    assert.equal(s.h.removed, 1);
  });

  it('Android has no system permission to re-check', async () => {
    const s = host({ state: { prompt: 'none' } });
    await s.mount();
    assert.equal(s.h.listeners.length, 0);
  });
});

function sheet(props: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const Sheet = load(resolve('src/features/adMeasurement/AdMeasurementConsentSheet.tsx'), {
    'react-native': { ScrollView: 'ScrollView', Switch: 'Switch', Text: 'Text', View: 'View' },
    '../../theme/appearance': { useAppearance: () => ({ colors: {} }) },
    '../../theme/tokens': { semantic: { border: 'border' } },
    '../../components/common/InlineBottomSheet': { __esModule: true,
      default: ({ children, ...frameProps }: { children: unknown }) =>
        React.createElement('Sheet', frameProps, children) },
    '../../components/common/CTAButton': { __esModule: true, default: (button: object) => React.createElement('CTA', button) },
    '../../components/common/ActionPressable': { __esModule: true,
      default: ({ children, ...button }: { children: unknown }) => React.createElement('Action', button, children) },
  }).default;
  let renderer: any;
  act(() => {
    renderer = create(React.createElement(Sheet, {
      requiresAnswer: true, savedChoice: null, busy: false, platform: 'android',
      onSave: (choice: string) => calls.push(choice), onClose: () => calls.push('close'), ...props,
    }));
  });
  const node = (type: string, id?: string) => renderer.root.findAll((candidate: any) =>
    candidate.type === type && (!id || candidate.props.testID === `ad-measurement-consent-${id}`))[0];
  const text = () => renderer.root.findAll((candidate: any) => candidate.type === 'Text')
    .flatMap((candidate: any) => [candidate.props.children].flat().filter((child: unknown) => typeof child === 'string')).join(' ');
  const press = (id: string, type = 'CTA') => act(() => node(type, id).props.onPress());
  const toggle = (value: boolean) => act(() => node('Switch').props.onValueChange(value));
  return { calls, text, node, press, toggle, unmount: () => act(() => renderer.unmount()) };
}

describe('광고 성과 측정 consent sheet', () => {
  it('shows the essential disclosure before consent and expands the full disclosure in the scroll area', () => {
    const s = sheet();
    try {
      for (const line of [AD_MEASUREMENT_NOTICE.title, AD_MEASUREMENT_NOTICE.lead, AD_MEASUREMENT_NOTICE.itemsSummary,
        AD_MEASUREMENT_NOTICE.refusal, AD_MEASUREMENT_NOTICE.settingsHint, AD_MEASUREMENT_TRANSFER.transfer, AD_MEASUREMENT_TRANSFER.retention])
        assert.equal(s.text().includes(line), true, line);
      assert.equal(s.node('View', 'detail-content') === undefined, true);
      s.press('detail', 'Action');
      assert.equal(s.node('Action', 'detail').props['aria-expanded'], true);
      for (const line of [AD_MEASUREMENT_TRANSFER.recipient, AD_MEASUREMENT_TRANSFER.purpose, AD_MEASUREMENT_TRANSFER.items,
        AD_MEASUREMENT_NOTICE.privacyPolicy, AD_MEASUREMENT_NOTICE.contact, AD_MEASUREMENT_NOTICE.excluded, AD_MEASUREMENT_NOTICE.android, AD_MEASUREMENT_NOTICE.withdrawal])
        assert.equal(s.text().includes(line), true, line);
      assert.equal(Boolean(s.node('ScrollView').findAllByProps({ testID: 'ad-measurement-consent-detail-content' }).length), true);
      s.press('detail', 'Action');
      assert.equal(s.node('Action', 'detail').props['aria-expanded'], false);
      assert.equal(s.node('View', 'detail-content') === undefined, true);
      assert.deepEqual(s.calls, []);
    } finally { s.unmount(); }
  });

  it('notes the iOS condition before consent and the separate request in the detail', () => {
    const s = sheet({ platform: 'ios' });
    try {
      assert.equal(s.text().includes(AD_MEASUREMENT_NOTICE.iosSummary), true);
      s.press('detail', 'Action');
      assert.equal(s.text().includes(AD_MEASUREMENT_NOTICE.ios), true);
      assert.equal(s.text().includes(AD_MEASUREMENT_NOTICE.android), false);
    } finally { s.unmount(); }
  });

  it('gives 설정 변경 and 동의 the same weight and grants only when 동의 is pressed', () => {
    const s = sheet();
    try {
      const settings = s.node('CTA', 'settings');
      const agree = s.node('CTA', 'agree');
      assert.equal(settings.props.variant, agree.props.variant);
      assert.deepEqual(settings.props.style, agree.props.style);
      s.press('agree');
      assert.deepEqual(s.calls, ['granted']);
    } finally { s.unmount(); }
  });

  it('opens with a disabled switch, discards unsaved edits on back, and saves explicit refusal', () => {
    const s = sheet();
    try {
      assert.equal(s.node('Sheet').props.dismissible, false);
      s.press('settings');
      assert.equal(s.text().includes('개인정보 설정'), true);
      assert.equal(s.node('Switch').props.value, false);
      s.toggle(true);
      assert.deepEqual(s.calls, []);
      s.press('back');
      assert.equal(s.text().includes(AD_MEASUREMENT_NOTICE.title), true);
      s.press('settings');
      assert.equal(s.node('Switch').props.value, false);
      s.press('save');
      assert.deepEqual(s.calls, ['declined']);
    } finally { s.unmount(); }
  });

  it('shows the saved setting for an existing consent, and commits only through Save', () => {
    for (const savedChoice of ['granted', 'declined', null]) {
      const s = sheet({ requiresAnswer: false, savedChoice });
      try {
        assert.equal(s.node('Switch').props.value, savedChoice === 'granted');
        s.toggle(savedChoice !== 'granted');
        assert.deepEqual(s.calls, []);
        s.press('save');
        assert.deepEqual(s.calls, [savedChoice === 'granted' ? 'declined' : 'granted']);
        s.press('back');
        assert.equal(s.calls.at(-1), 'close');
      } finally { s.unmount(); }
    }
  });

  it('disables both paths while saving, including native dismissal', () => {
    const s = sheet({ requiresAnswer: false, busy: true });
    try {
      assert.equal(s.node('Sheet').props.dismissible, false);
      assert.equal(s.node('Switch').props.disabled, true);
      assert.equal(s.node('CTA', 'save').props.state, 'loading');
      assert.equal(s.node('CTA', 'back').props.state, 'disabled');
    } finally { s.unmount(); }
  });
});
