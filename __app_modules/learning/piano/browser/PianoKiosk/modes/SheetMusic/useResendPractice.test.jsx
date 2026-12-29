import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createLearnCoachClient } from './learnCoachClient.js';
import { useResendPractice } from './useResendPractice.js';
import { pianoCoachFixture } from '../../../../../../../tests/_lib/pianoCoachFixture.mjs';

const show = (state) => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
  document.dispatchEvent(new Event('visibilitychange'));
};
afterEach(() => vi.restoreAllMocks());

async function held() {
  const data = new Map();
  const storage = { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
  const { plan, outcome } = pianoCoachFixture();
  const scope = { profileId: 'learner', scoreId: plan.scoreId, scoreKey: 'song', fingerprint: plan.fingerprint };
  const client = createLearnCoachClient({ storage, request: async () => { throw new Error('offline'); } });
  await client.enqueue(scope, { id: 'attempt-one', type: 'outcome', profileId: 'learner', task: plan.tasks[0], result: outcome('unused').event.result }, plan);
  client.dispose();
  return storage;
}

it('sends held results at the start and again when the screen comes back on, and stops once they are taken', async () => {
  const storage = await held();
  let up = false;
  const request = vi.fn(async () => { if (!up) throw new Error('offline'); return { revision: 1, state: null }; });
  renderHook(() => useResendPractice('den', { request, storage }));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  await new Promise((done) => { setTimeout(done, 0); });
  up = true;
  show('hidden');
  expect(request).toHaveBeenCalledTimes(1);
  show('visible');
  await waitFor(() => expect(request).toHaveBeenCalledTimes(3)); // the result, then its coaching step
  await new Promise((done) => { setTimeout(done, 0); });
  show('visible');
  await new Promise((done) => { setTimeout(done, 0); });
  expect(request).toHaveBeenCalledTimes(3);
});

it('the screen coming on during a send does not start a second one', async () => {
  const storage = await held();
  let answer;
  const request = vi.fn(() => new Promise((done) => { answer = () => done({ revision: 1, state: null }); }));
  renderHook(() => useResendPractice('den', { request, storage }));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  show('hidden');
  show('visible');
  show('visible');
  await new Promise((done) => { setTimeout(done, 0); });
  expect(request).toHaveBeenCalledTimes(1);
  answer();
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(request.mock.calls.map(([path]) => path.split('/').pop())).toEqual(['attempts', 'coach']);
  answer();
});

it('sends nothing from a browser that is not the tablet', async () => {
  const request = vi.fn();
  renderHook(() => useResendPractice(null, { request, storage: { getItem: () => null } }));
  expect(request).not.toHaveBeenCalled();
});
