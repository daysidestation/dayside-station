// @vitest-environment dayside-dom
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createPairedPractice, PairedPracticeContext, restore, useConfirmedDrill } from '../pairedPracticeClient.js';

import OfficeSheetMusic from './OfficeSheetMusic.jsx';

vi.mock('../SheetMusic.jsx', () => ({ NotationScore: ({ contentId }) => <p>Opening {contentId}</p> }));
vi.mock('../../../../../../../../frontend/src/lib/api.mjs', async original => ({
  ...await original(), DaysideAPI: vi.fn(async () => ({ pieces: [] })),
}));

const task = { scoreId: 'score', fingerprint: 'v1', skill: 'gold', passageId: 'A', parts: ['rh'], mode: 'cued', tempoPercent: 80 };
const saved = { learnerId: 'one', studyDay: '2026-12-27', selection: { piece: 'score' }, sequence: 4, sessionId: 'pair',
  drill: { scoreId: 'score', revision: 'v1', task, retry: { count: 1 } } };
const context = { learnerId: 'one', studyDay: saved.studyDay, continuous: true, revision: 'v1' };
const tomorrow = { ...context, studyDay: '2026-12-28' };
const afterGap = { ...context, continuous: false };
const changed = { ...context, revision: 'v2' };
const grant = { instanceId: 'tab', generation: 'first', sessionId: 'pair' };
const snapshot = { ...context, checkpoint: saved, sequence: 4 };
afterEach(() => { cleanup(); vi.useRealTimers(); });
it('newDay', async () => { expect(restore(saved,tomorrow)).toBe("confirm"); });
it('contactGap', async () => { expect(restore(saved,afterGap)).toBe("confirm"); });
it('changedRevision', async () => { expect(restore(saved,changed)).toBe("picker"); });
it('never applies a different learner’s drill', () => {
  expect(restore(saved, context)).toBe('drill');
  expect(restore(saved, { ...context, learnerId: 'two' })).toBe('picker');
});
function fixture() {
  vi.useFakeTimers();
  let released = false, current = true;
  const api = vi.fn(async (_, body, method) => method === 'GET' ? { ...snapshot, inputReleased: released } : null);
  const practice = createPairedPractice({ grant, isCurrent: () => current, api, snapshot });
  const hook = renderHook(() => useConfirmedDrill(practice, task, 100, 1, 0));
  return { ...hook, practice, api, release: () => { released = true; }, revoke: () => { current = false; } };
}
const tick = () => act(async () => vi.advanceTimersByTimeAsync(500));
it('heldThroughTransfer', async () => {
  const { result, release } = fixture();
  const starts = [];
  for (const event of ['held', 'release', 'press']) {
    if (event === 'release') release();
    await tick();
    starts.push(Number(event !== 'release' && result.current));
  }
  expect(starts).toEqual([0,0,1]);
});
it('interrupted', async () => {
  const { api, unmount, revoke } = fixture();
  await tick();
  revoke();
  unmount();
  await tick();
  expect(api.mock.calls.map(call => call[2])).toEqual(['PUT', ...api.mock.calls.slice(1).map(() => 'GET')]);
  expect(api.mock.calls[0][1].drill.retry.count).toBe(1);
});

it('requires local release with no recorder history, including a pedal during the GET', async () => {
  const api = vi.fn(async () => ({ ...snapshot, inputReleased: null }));
  const practice = createPairedPractice({ grant, isCurrent: () => true, api, snapshot });
  const pedal = value => practice.observeInput({ data: { event: 'control_change', control: 64, value } });
  expect(await practice.released()).toBe(false);
  pedal(127);
  expect(await practice.released()).toBe(false);
  pedal(0);
  expect(await practice.released()).toBe(true);
  api.mockImplementation(async () => { pedal(127); return { inputReleased: true }; });
  expect(await practice.released()).toBe(false);
});

it('uses the tombstone sequence when switching after confirmation and stops on revoked callbacks', async () => {
  const api = vi.fn(async () => null);
  let current = true;
  const practice = createPairedPractice({ grant, isCurrent: () => current, api, snapshot: { ...snapshot, ...afterGap } });
  expect(practice.confirm).toBe(true);
  await practice.save('two', { shelf: 'mine' });
  expect(api.mock.calls.map(([, body, method]) => [method, body.sequence])).toEqual([['DELETE', 5], ['PUT', 6]]);
  expect(practice.confirm).toBe(false);
  const leave = practice.exit();
  current = false;
  await expect(leave).rejects.toThrow('Expired');
  expect(api).toHaveBeenCalledTimes(2);
});

it('finishes once with the runtime id and refreshes the projection without touching either legacy write', async () => {
  const { createLearnCoachClient } = await import('../learnCoachClient.js');
  const { pianoCoachFixture } = await import('../../../../../../../../tests/_lib/pianoCoachFixture.mjs');
  const { plan, outcome } = pianoCoachFixture();
  const scope = { profileId: 'learner4', scoreId: plan.scoreId, scoreKey: 'files-test-musicxml', fingerprint: plan.fingerprint };
  const api = vi.fn(async (path, body, method) => {
    if (method === 'GET') return { state: null, revision: 1 };
    if (path.endsWith('/result')) return { ...saved, sequence: body.sequence + 1 };
    throw new Error('Unexpected write');
  });
  const practice = createPairedPractice({ grant, isCurrent: () => true, snapshot, api });
  const storage = { getItem: vi.fn(), setItem: vi.fn() };
  const client = createLearnCoachClient({ request: practice.request, practice, storage });
  await client.load(scope, plan);
  await client.enqueue(scope, outcome('take-1').event, plan);
  expect(api.mock.calls.map(call => call[2])).toEqual(['GET', 'POST', 'GET']);
  expect(api.mock.calls[1]).toMatchObject(['api/v1/piano/paired-practice/result',
    { sequence: 4, attemptId: 'take-1', attempt: { attempt_id: 'take-1' }, coachEvent: { event: { id: 'take-1' } } },
    'POST', { headers: { 'X-Piano-Generation': 'first' } }]);
  expect(practice.checkpoint.sequence).toBe(5);
  expect(storage.getItem).not.toHaveBeenCalled();
  expect(storage.setItem).not.toHaveBeenCalled();
});

it('does not arm a changed step on a late save and never revives a revoked page', async () => {
  let acknowledge;
  const api = vi.fn((url, body, method) => method === 'PUT' ? new Promise(resolve => { acknowledge = resolve; })
    : Promise.resolve({ inputReleased: true }));
  let current = true;
  const practice = createPairedPractice({ grant, isCurrent: () => current, api, snapshot });
  const hook = renderHook(({ step }) => useConfirmedDrill(practice, step, 100, 0, 0), { initialProps: { step: task } });
  await act(async () => {});
  expect(hook.result.current).toBe(false);
  hook.rerender({ step: { ...task, tempoPercent: 70 } });
  await act(async () => acknowledge(null));
  expect(hook.result.current).toBe(false);
  expect(api.mock.calls[1][1].drill.bpm).toBe(70);
  current = false;
  await act(async () => acknowledge(null));
  expect(hook.result.current).toBe(false);
  expect(api).toHaveBeenCalledTimes(2);
});

it('waits for a learner key after a contact gap before opening the saved score', async () => {
  const api = vi.fn(async () => null);
  const practice = createPairedPractice({ grant, isCurrent: () => true, api, snapshot: { ...snapshot, continuous: false } });
  const picked = vi.fn();
  const office = notes => <PairedPracticeContext.Provider value={practice}>
    <OfficeSheetMusic users={[{ id: 'one', name: 'One' }]} currentUser="one" identityStale={practice.confirm}
      activeNotes={new Map(notes.map(note => [note, { velocity: 80 }]))} onPickUser={picked} />
  </PairedPracticeContext.Provider>;
  const { rerender } = render(office([60]));
  expect(screen.queryByText('Opening score')).toBeNull();
  rerender(office([]));
  expect(api).not.toHaveBeenCalled();
  await act(async () => rerender(office([60])));
  expect(picked).toHaveBeenCalledWith('one');
  expect(screen.getByText('Opening score')).toBeTruthy();
  expect(api).not.toHaveBeenCalled();
});
