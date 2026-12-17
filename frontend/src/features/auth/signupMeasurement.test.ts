import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import type { SignupRequestDto } from './api';

const require = createRequire(import.meta.url);
const { load } = require('../../../test/ledgerTestHarness.cjs');

const payload: SignupRequestDto = {
  verificationToken: 'email-proof', email: 'learner@example.com', nickname: 'learner', password: 'password',
  ageConfirmed: true, termsAgreed: true, termsVersion: '2026-10-20', privacyAgreed: true, privacyVersion: '2026-12-15',
};
const data = { user: { id: 'new-member', status: 'active' }, tokens: { accessToken: 'access', refreshToken: 'refresh' } };

function harness() {
  const calls: string[] = [];
  const events: unknown[][] = [];
  const response = { status: 201, data: { success: true, data: structuredClone(data) } };
  const api = load(resolve('src/features/auth/api.ts'), {
    '../../services/api/client': { apiClient: {
      post: async (path: string) => {
        calls.push(path);
        if (response.status >= 400) throw new Error('signup rejected');
        return response;
      },
    } },
    '../adMeasurement/adMeasurement': { adMeasurement: {
      logCompletedRegistration: (...args: unknown[]) => {
        events.push(args);
        return new Promise(() => undefined);
      },
    } },
  }) as typeof import('./api');
  return { api, calls, events, response };
}

describe('signup completion measurement at the API boundary', () => {
  it('emits once after 201 even when the event never answers, including a retry or a response replay', async () => {
    const { api, calls, events, response } = harness();
    assert.deepEqual(await api.signup(payload), data);
    response.data.data = structuredClone(data);
    const [retry, replay] = await Promise.all([api.signup({ ...payload }), api.signup({ ...payload, verificationToken: 'another-proof' })]);
    assert.deepEqual(retry, data);
    assert.deepEqual(replay, data);
    assert.deepEqual(calls, ['/auth/signup', '/auth/signup', '/auth/signup']);
    assert.deepEqual(events, [[]]);
    response.data.data.user.id = 'different-new-member';
    await api.signup(payload);
    assert.deepEqual(events, [[], []]);
  });

  it('ignores proof, login, non-creation responses, failures and missing confirmation', async () => {
    const { api, events, response, calls } = harness();
    await api.requestEmailCode(payload.email, 'signup');
    await api.verifyEmailCode(payload.email, 'signup', 'challenge', '123456');
    await api.login({ email: payload.email, password: payload.password });
    response.status = 200;
    await api.signup(payload);
    response.status = 409;
    await assert.rejects(api.signup(payload), /signup rejected/);
    response.status = 201;
    response.data.success = false;
    await api.signup(payload);
    response.data.success = true;
    response.data.data.user.status = 'suspended';
    await api.signup(payload);
    assert.equal(calls.length, 7);
    assert.deepEqual(events, []);
  });
});
