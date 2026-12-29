import { expect, it, vi } from 'vitest';

const now = Date.parse('2026-11-01T11:00:00Z');
const identity = {
  householdId: 'home', actor: { kind: 'account', id: 'adult' },
  membership: { householdId: 'home', accountId: 'adult', active: true, ageClass: 'adult', roles: ['admin'] },
  session: { id: 'session' }, evidence: [{ kind: 'session', ref: 'session', expiresAt: now + 86400000 }],
};
const ref = { id: 'drawing', revision: 1 };
const term = { calendar: { kind: 'weekly', timezone: 'America/Los_Angeles', rollover: '03:00', meeting_day: 'sunday' },
  range: { from: '2026-11-01', count: 12 } };
const program = () => ({ ...ref, title: 'Drawing', activities: [
  { slotId: 'shape', provider: 'instruct.prompt', selection: 'next', progression: 'mastery',
    config: { instructions: 'Circle' }, alternatives: [{ instructions: 'Sphere' }] },
  { slotId: 'color', provider: 'instruct.prompt', selection: 'pick', config: { instructions: 'Red' } },
] });

async function fixture(value = program(), activities) {
  const { Enrollment } = await import('./enrollment.mjs');
  const data = new Map();
  const store = {
    read: async id => structuredClone(data.get(id)),
    list: async () => structuredClone([...data.values()]),
    compareAndSwap: vi.fn(async (id, revision, next) => {
      expect(data.get(id)?.revision ?? 0).toBe(revision);
      data.set(id, structuredClone(next));
    }),
  };
  const iam = { accessService: { authorize: async () => ({ effect: 'allow', policyRevision: 1 }) }, current: () => true };
  const school = { learners: async () => [{ id: 'sam' }, { id: 'alex' }] };
  const service = new Enrollment({ store, school, iam, activities, householdId: 'home', clock: () => now,
    programs: { read: async () => ({ adoptedRevision: 1, versions: [value] }) }, providers: new Map([['instruct.prompt', () => true]]),
    newId: () => 'run' + data.size }).bind({ identity, householdId: 'home' });
  const enroll = (participantId = 'sam', calendar = term) => service.enroll({ participantId, ref, term: calendar });
  const run = await enroll();
  return { service, store, data, enroll, ...run, key: run.runId + ':2026-11-01:1' };
}

it('prevents speculative release', async () => {
  const { service, runId, key } = await fixture();
  expect((await service.release(runId, key, now - 60000)).state).toBe('waiting');
  const { assignmentId } = await service.release(runId, key, now);
  const snapshot = await service.launch(assignmentId, identity.actor);
  expect(snapshot.revision).toBe(1);
  expect(await service.launch(assignmentId, identity.actor)).toEqual(snapshot);
});

it('opens a partial lesson and records a separate adjustment without changing the snapshot', async () => {
  const { service, data, runId, key } = await fixture();
  const first = await service.launch(key, identity.actor);
  expect(first.rows[1]).toMatchObject({ selection: null, reason: 'request' });
  await service.adjust({ runId, key, slotId: 'color', input: 0, expectedRevision: 2 });
  expect(data.get(runId).adjustments).toMatchObject([{ key, slotId: 'color', input: 0, actorId: 'adult' }]);
  expect(await service.launch(key, identity.actor)).toEqual(first);
  expect((await service.assignments('sam')).assignments[0].rows[1].selection).toBe(0);
  await expect(service.adjust({ runId, key, slotId: 'color', input: 0, expectedRevision: 3 })).rejects.toThrow();
});

it('keeps keys and confirmed cursors per learner with one launched revision and no speculative advances', async () => {
  const original = program();
  const { service, key, runId, enroll, data } = await fixture(original);
  const alex = await enroll('alex', { ...term, exceptions: [{ key: 'preview:2026-11-01:1', move: '2026-10-31' }] });
  expect(alex.runId).not.toBe(runId);
  const other = (await service.assignments('alex')).assignments[0];
  expect(other.assignmentId).toBe(alex.runId + ':2026-11-01:1');
  expect(other.effectiveDate).toBe('2026-10-31');
  const first = await service.launch(key, identity.actor);
  const secondKey = runId + ':2026-11-08:1';
  await service.early({ runId, key: secondKey, expectedRevision: 2 });
  const second = await service.release(runId, secondKey, now);
  expect(second.rows[0].stepKey).toBe(first.rows[0].stepKey);
  expect(second.rows[0].selection).toBe(0);
  original.activities[0].config.instructions = 'New revision';
  data.get(runId).cursors['drawing:shape'] = { revision: 1, last: 0 };
  expect((await service.launch(secondKey, identity.actor)).rows[0].selection).toBe(1);
  expect((await service.launch(key, identity.actor)).plan.activities[0].config.instructions).toBe('Circle');
  expect((await service.assignments('alex')).assignments[0].rows[0].selection).toBe(0);
  await expect(service.edit({ runId, key, expectedRevision: 4, scope: 'one', edit: { key, skipped: true } })).rejects.toThrow(/fixed/);
  await expect(service.launch(key, { id: 'sam' })).rejects.toThrow(/denied/);
});

it('keeps a make-up linked to the missed step after later progress and prevents stale schedule edits', async () => {
  const { service, key, runId, data } = await fixture();
  const edit = { key, absent: true };
  await service.edit({ runId, key, expectedRevision: 1, scope: 'one', edit });
  expect((await service.assignments('sam')).assignments).toHaveLength(0);
  const makeup = { runId, key, expectedRevision: 2, scope: 'makeup', edit: { key, move: '2026-11-10' } };
  await service.edit(makeup);
  await expect(service.edit(makeup)).rejects.toThrow(/changed/);
  data.get(runId).cursors['drawing:shape'] = { revision: 1, last: 0 };
  const entry = await service.release(runId, key, Date.parse('2026-11-11T20:00Z'));
  expect(entry).toMatchObject({ assignmentId: key, effectiveDate: '2026-11-10' });
  expect(entry.rows[0]).toMatchObject({ selection: 0, stepKey: 'drawing:shape:0' });
});

it('holds prerequisites even on early release and offers only the next on-demand step', async () => {
  const lesson = program();
  const { service, data, runId, enroll } = await fixture({ ...ref, title: 'Course', plans: [
    lesson, { ...lesson, id: 'later', prerequisites: ['drawing'] },
  ] });
  const key = runId + ':2026-11-08:1';
  await expect(service.early({ runId, key, expectedRevision: 1 })).rejects.toThrow();
  expect((await service.release(runId, key, now)).reason).toBe('prerequisite');
  data.get(runId).completedPlans.push('drawing');
  await service.early({ runId, key, expectedRevision: 1 });
  expect((await service.release(runId, key, now)).state).toBe('ready');
  const { runId: id } = await enroll('alex', { calendar: { kind: 'on-demand', timezone: 'UTC', rollover: '03:00' }, range: { count: 3 } });
  data.get(id).completedPlans.push('drawing');
  expect((await service.assignments('alex')).assignments.map(row => row.key)).toEqual([id + ':step:1']);
  data.get(id).completedKeys.push(id + ':step:1');
  expect((await service.release(id, id + ':step:2', now)).state).toBe('ready');
  expect((await service.release(id, id + ':step:3', now)).reason).toBe('end');
});

it('moves later dates together, rejects collisions at launch and preserves the original keys', async () => {
  const { service, key, runId } = await fixture();
  await service.edit({ runId, key, expectedRevision: 1, scope: 'future', edit: { key, move: '2026-10-31' } });
  const { runs } = await service.list();
  expect(runs[0].entries[1]).toMatchObject({ key: runId + ':2026-11-08:1', effectiveDate: '2026-11-07' });
  await service.edit({ runId, key, expectedRevision: 2, scope: 'one', edit: { key, move: '2026-11-07' } });
  expect((await service.release(runId, key, now)).reason).toBe('collision');
  await expect(service.launch(key, identity.actor)).rejects.toThrow(/not ready/);
});

it('retains a missed choice from preview and clears an early window when the lesson moves', async () => {
  const { service, data, enroll } = await fixture();
  const { runId } = await enroll('alex', { ...term, exceptions: [{ key: 'preview:2026-11-01:1', absent: true }] });
  const key = runId + ':2026-11-01:1';
  data.get(runId).cursors['drawing:shape'] = { revision: 1, last: 0 };
  await service.edit({ runId, key, scope: 'makeup', expectedRevision: 1, edit: { key, move: '2026-11-03' } });
  await service.early({ runId, key, expectedRevision: 2 });
  expect((await service.release(runId, key, now)).rows[0].selection).toBe(0);
  const next = runId + ':2026-11-08:1';
  await service.early({ runId, key: next, expectedRevision: 3 });
  await service.edit({ runId, key: next, scope: 'one', expectedRevision: 4, edit: { key: next, move: '2026-11-09' } });
  expect((await service.release(runId, next, now)).reason).toBe('window');
});

it('locks the original make-up selections and accepts only unresolved choices', async () => {
  const { service, runId, key, store } = await fixture();
  await service.edit({ runId, key, scope: 'one', expectedRevision: 1, edit: { key, absent: true } });
  const move = '2026-11-01';
  await service.edit({ runId, key, scope: 'makeup', expectedRevision: 2, edit: { key, move } });
  const change = (slotId, input, expectedRevision = 3) => service.edit({ runId, key, scope: 'one', expectedRevision,
    edit: { key, move, cells: [{ planId: 'drawing', slotId, input, kind: 'once' }] } });
  const before = await service.release(runId, key, now);
  await expect(change('shape', 1)).rejects.toThrow(/unresolved/);
  expect(store.compareAndSwap).toHaveBeenCalledTimes(3);
  await change('color', 0);
  const restored = await service.release(runId, key, now);
  expect(restored.makeup).toBe(true);
  expect(restored.rows[0]).toEqual(before.rows[0]);
  expect(restored.rows[0].config.instructions).toBe('Circle');
  expect(restored.rows[1].config.instructions).toBe('Red');
  await expect(change('shape', 1, 4)).rejects.toThrow(/unresolved/);
});

it.each(['short', 'skipped'])('shows unallocated requirements for a %s term without releasing them', async kind => {
  const { service, enroll } = await fixture({ ...ref, title: 'Art', plans: [
    program(), { ...program(), id: 'paint', title: 'Painting' },
  ] });
  const { runId } = await enroll('alex', { ...term, range: { ...term.range, count: kind === 'short' ? 1 : 2 } });
  const key = runId + ':2026-11-08:1';
  if (kind === 'skipped') {
    await service.edit({ runId, key, expectedRevision: 1, scope: 'one', edit: { key, skipped: true } });
  }
  const run = async () => (await service.list()).runs.find(row => row.runId === runId);
  expect((await run()).unallocated).toEqual([{ planId: 'paint', title: 'Painting' }]);
  expect((await service.assignments('alex')).assignments.map(item => item.planId)).toEqual(['drawing']);
  if (kind === 'skipped') {
    await service.edit({ runId, key, expectedRevision: 2, scope: 'one', edit: { key, skipped: false } });
    expect((await run()).unallocated).toEqual([]);
  }
});

it('rejects calendar progression before creating an unfinishable two-step on-demand enrollment', async () => {
  const lesson = program();
  lesson.activities[0].progression = 'calendar';
  const { enroll, store } = await fixture(lesson);
  await expect(enroll('alex', { calendar: { kind: 'on-demand', timezone: 'UTC', rollover: '03:00' }, range: { count: 2 } }))
    .rejects.toThrow(/dated schedule/);
  expect(store.compareAndSwap).toHaveBeenCalledTimes(1);
});

it('pins a delayed native choice separately and rejects changed content without editing the launch', async () => {
  const versions = { Circle: 'first', Red: 'red' };
  const activities = new Map([['instruct.prompt', {
    preflight: ({ instructions }) => ({ nativeRevision: versions[instructions] }),
  }]]);
  const { service, key, runId, data } = await fixture(program(), activities);
  const first = await service.launch(key, identity.actor, 1);
  await service.adjust({ runId, key, slotId: 'color', input: 0, expectedRevision: 2 });
  expect(await service.launch(key, identity.actor, 3)).toEqual(first);
  versions.Red = 'replacement';
  await expect(service.launch(key, identity.actor, 3)).rejects.toMatchObject({ code: 'enrollment_conflict' });
  expect(data.get(runId).frozen[key]).toEqual(first);
  expect(data.get(runId).revision).toBe(3);
});
