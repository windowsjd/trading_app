import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import type { AdMeasurementState } from './controller.ts';

const require = createRequire(import.meta.url);
const React = require('react');
const { act, create } = require('react-test-renderer');
const { load } = require('../../../test/ledgerTestHarness.cjs');
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const base: AdMeasurementState = { ready: true, supported: true, choice: null, tracking: null, active: false, deferred: false, prompt: 'none', busy: false };

function section(state: Partial<AdMeasurementState> = {}, platform = 'android') {
  const h = { calls: [] as string[], openedSettings: 0 };
  const module = load(resolve('src/features/adMeasurement/AdMeasurementSettingsSection.tsx'), {
    'react-native': {
      View: 'View', Text: 'Text', Switch: 'Switch', Platform: { OS: platform },
      Linking: { openSettings: async () => { h.openedSettings += 1; } },
    },
    '../../theme/tokens': { semantic: { border: 'border', surface: 'surface', secondary: 'secondary' } },
    './adMeasurement': {
      adMeasurement: {
        openSettingsPrompt: () => { h.calls.push('open'); },
        requestSystemTracking: async () => { h.calls.push('requestTracking'); },
      },
      useAdMeasurement: () => ({ ...base, ...state }),
    },
  });
  let renderer: any;
  act(() => { renderer = create(React.createElement(module.default)); });
  const host = (testID: string) => renderer.root.findAll((node: any) => typeof node.type === 'string' && node.props.testID === testID)[0];
  return {
    h,
    status: module.adMeasurementStatus as (value: AdMeasurementState, os: 'ios' | 'android') => string,
    statusLine: () => String(host('settings-ad-measurement-status')?.props.children),
    tracking: () => host('settings-ad-measurement-tracking'),
    notice: () => host('settings-ad-measurement-notice'),
    trackingLabel: () => String(renderer.root.findAll((node: any) => node.type === 'Text')
      .map((node: any) => node.props.children).find((text: unknown) => typeof text === 'string' && text.startsWith('iOS '))),
    empty: () => renderer.toJSON() === null,
    unmount: () => act(() => renderer.unmount()),
  };
}

describe('설정 › 광고 성과 측정', () => {
  it('shows nothing where the build cannot measure', () => {
    const s = section({ supported: false });
    assert.equal(s.empty(), true);
    s.unmount();
  });

  it('opens privacy settings without applying a new choice', async () => {
    for (const choice of [null, 'declined', 'granted'] as const) {
      const s = section({ choice, active: choice === 'granted' });
      assert.match(s.statusLine(), choice === 'granted' ? /회원가입 완료/ : /측정 꺼짐/);
      await act(async () => { s.notice().props.onPress(); });
      assert.deepEqual(s.h.calls, ['open']);
      s.unmount();
    }
  });

  it('cannot be changed while the choice is read or a decision runs', () => {
    for (const state of [{ ready: false }, { busy: true }]) {
      const s = section(state);
      assert.equal(s.notice().props.disabled, true, JSON.stringify(state));
      s.unmount();
    }
  });

  it('opens the editor after a refusal', async () => {
    const s = section({ choice: 'declined' });
    await act(async () => { s.notice().props.onPress(); });
    assert.deepEqual(s.h.calls, ['open']);
    s.unmount();
  });

  it('iOS: a consent without 앱 추적 허용 measures nothing and says how to change it', async () => {
    const refused = section({ choice: 'granted', tracking: { status: 'denied', canAskAgain: false } }, 'ios');
    assert.equal(refused.statusLine().includes('측정이 꺼져 있습니다'), true);
    assert.equal(refused.trackingLabel(), 'iOS 설정 열기');
    await act(async () => { refused.tracking().props.onPress(); });
    assert.equal(refused.h.openedSettings, 1);
    assert.deepEqual(refused.h.calls, []);
    refused.unmount();

    const undecided = section({ choice: 'granted', tracking: { status: 'undetermined', canAskAgain: true } }, 'ios');
    assert.equal(undecided.trackingLabel(), 'iOS 앱 추적 허용 요청하기');
    await act(async () => { undecided.tracking().props.onPress(); });
    assert.deepEqual(undecided.h.calls, ['requestTracking']);
    undecided.unmount();
  });

  it('iOS with both allowed, and Android, offer no system step', () => {
    for (const [state, os] of [[{ choice: 'granted', tracking: { status: 'granted', canAskAgain: false }, active: true }, 'ios'],
      [{ choice: 'granted', active: true }, 'android']] as const) {
      const s = section(state, os);
      assert.equal(s.tracking() === undefined, true, os);
      assert.equal(s.statusLine(), '동의함 · 앱 설치·실행·회원가입 완료 성과를 측정합니다.');
      s.unmount();
    }
  });

  it('says when an allowed measurement could not start', () => {
    const s = section();
    assert.equal(s.status({ ...base, choice: 'granted', active: false }, 'android'), '동의함 · 측정을 시작하지 못했습니다. 앱을 다시 실행하면 다시 시도합니다.');
    assert.equal(s.status({ ...base, ready: false }, 'android'), '확인 중입니다.');
    s.unmount();
  });

  it('says when a consent given again in this session measures from the next launch', () => {
    const s = section({ choice: 'granted', deferred: true });
    assert.equal(s.statusLine(), '동의함 · 앱을 다시 실행하면 측정을 시작합니다.');
    s.unmount();
  });

  it('never says nothing is sent while a withdrawn measurement has not confirmed its stop', async () => {
    const s = section({ choice: 'declined', active: true });
    assert.equal(s.statusLine(), '측정을 바로 중단하지 못했습니다. 앱을 다시 실행하면 측정하지 않습니다.');
    s.unmount();

  });
});
