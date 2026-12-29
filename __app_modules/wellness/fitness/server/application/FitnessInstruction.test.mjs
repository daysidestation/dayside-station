import { expect, it, vi } from 'vitest';
import { fitnessInstruction } from './FitnessInstruction.mjs';
import { expandWorkout } from '../domain/workout/workout.mjs';

it('pins one complete video and records only explicit performance with the native participant and confirmation', async () => {
  let saved;
  const sessionStore = { readCoached: () => saved, saveCoached: vi.fn(session => { saved = session; }) };
  const authorize = vi.fn(async () => ({ effect: 'allow', policyRevision: 1 }));
  const provider = fitnessInstruction({ householdId: 'home', clock: () => 1780000000000, sessionStore,
    workoutRepository: { list: () => [] }, exerciseLibrary: {}, loadFitnessConfig: () => ({}),
    accessService: { authorize }, directory: { storageOwner: (householdId, storageKey) => ({ householdId, storageKey, active: storageKey === 'sam' }) },
    runner: { execute: ({ workout }) => ({ steps: expandWorkout(workout), exercises: {} }) } });
  const [material] = await provider.library();
  const config = { material };
  const resource = { id: 'files:video/clips/warm.webm', revision: 'first' };
  const whole = { operation: 'clip', args: { resource, start: 0, loop: false } };
  const demo = { operation: 'clip', args: { resource: { ...resource, id: 'files:video/clips/demo.webm' }, start: 0, loop: true } };
  expect(provider.validateCues(config, [demo])).toBe(false);
  expect(provider.validateCues(config, [whole, whole])).toBe(false);
  expect(provider.validateCues(config, [demo, whole])).toBe(true);
  const identity = { householdId: 'home' };
  expect(await provider.permitted(identity, true, config, 'guest')).toBe(false);
  expect(await provider.permitted(identity, true, config, 'former')).toBe(false);
  expect(await provider.permitted(identity, true, config, 'sam')).toBe(true);
  expect(authorize.mock.lastCall[1]).toBe('fitness.shared.save.write');
  const snapshot = { config, assignmentId: 'one:step:1', slotId: 'go', stepKey: 'test', activityRevision: 1,
    ...await provider.preflight(config) };
  const actors = { participantId: 'sam', actorId: 'adult' };
  const handle = await provider.open(snapshot, actors);
  const command = { action: 'start', current: () => true, authorized: async () => true, idempotencyKey: 'start' };
  const result = await provider.dispatch(handle, command);
  expect(result.status).toBe('accepted');
  expect(saved).toBeUndefined();
  const input = { type: 'log', reps: null, index: 0 };
  const confirm = { ...command, action: 'activity', input, expectedRevision: 1, idempotencyKey: 'one:confirm' };
  expect(await provider.dispatch(handle, confirm)).toEqual({ status: 'conflict' });
  const clip = provider.requiredClip(config, [demo, whole], input);
  const { receiptId } = await provider.dispatch(handle, { ...confirm, resource: clip.resource });
  expect(saved.strength).toBeNull();
  expect(saved.timeline.events).toMatchObject([{ type: 'media', data: { contentId: resource.id, revision: 'first',
    participantId: 'sam', confirmedBy: 'adult' } }]);
  expect(await provider.lookupOutcome({ receiptId }, { ...actors, identity })).toMatchObject({
    participantId: 'sam', status: 'completed', key: snapshot.assignmentId,
  });
  expect(await provider.lookupOutcome({ receiptId }, { ...actors, identity, participantId: 'other' })).toBeNull();
});

it('recovers a saved command after an earlier session ID collision disappears', async () => {
  const clock = () => 1780000000000;
  let first, saved, occupied = true;
  const sessionStore = {
    readCoached: id => {
      first ??= id;
      if (occupied && id === first) return { sessionId: first };
      if (saved && id === saved.sessionId.value) return saved;
      return null;
    },
    saveCoached: vi.fn(session => { saved = session; throw new Error('lost reply'); }),
  };
  const provider = fitnessInstruction({ householdId: 'home', clock, sessionStore,
    workoutRepository: { list: () => [] }, exerciseLibrary: {}, loadFitnessConfig: () => ({}),
    runner: { execute: ({ workout }) => ({ steps: expandWorkout(workout), exercises: {} }) } });
  const [material] = await provider.library();
  const config = { material };
  const snapshot = { config, assignmentId: 'week:one', slotId: 'workout', stepKey: 'first', activityRevision: 1,
    ...await provider.preflight(config) };
  const actors = { participantId: 'sam', actorId: 'adult' };
  const handle = provider.open(snapshot, actors);
  const command = { action: 'start', current: () => true, authorized: async () => true, idempotencyKey: 'start' };
  const start = await provider.dispatch(handle, command);
  const input = { type: 'log', reps: null, index: 0 };
  const resource = { id: 'files:video/clips/sample.webm', revision: 'first' };
  await expect(provider.dispatch(handle, { ...command, action: 'activity', input, expectedRevision: 1,
    idempotencyKey: 'one:confirm', resource })).rejects.toThrow('lost reply');
  expect(saved.sessionId.value).not.toBe(first);
  occupied = false;
  const result = await provider.reconcile('one:confirm', { ...snapshot, providerRevision: 1, resumeRef: start.resumeRef }, actors, () => true);
  expect(result.receiptId).toBe(saved.sessionId.value);
  expect(sessionStore.saveCoached).toHaveBeenCalledOnce();
});
