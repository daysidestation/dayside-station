import { it, expect, vi } from 'vitest';
import { authorize } from './access.mjs';
import { ReadCourses } from './usecases/ReadCourses.mjs';
import { ReadToday } from './usecases/ReadToday.mjs';
import { SchoolRead } from '../adapters/SchoolRead.mjs';

const identity = {
  householdId: 'home', actor: { kind: 'account', id: 'adult' },
  membership: { householdId: 'home', accountId: 'adult', active: true, ageClass: 'adult', roles: ['owner'] },
  session: { id: 'session' }, evidence: [{ kind: 'session', ref: 'session', expiresAt: 100 }],
};
const target = { householdId: 'home', now: 1 };
const action = 'instruct.today.read';

it('requires a verified current adult owner or admin in the target household', () => {
  expect(authorize(identity, action, target)).toBe('allow');
  expect(authorize(identity, 'instruct.write', target)).toBe('deny');
  expect(authorize(identity, action, { ...target, now: 100 })).toBe('deny');
  for (const change of [
    { actor: { kind: 'device', id: 'adult' } }, { householdId: 'other' }, { session: null }, { evidence: [] },
    ...[{ accountId: 'other' }, { householdId: 'other' }, { active: false }, { ageClass: 'teen' }, { roles: ['teacher'] }]
      .map(fields => ({ membership: { ...identity.membership, ...fields } })),
  ]) expect(authorize({ ...identity, ...change }, action, target)).toBe('deny');
});

it('rejects even a verified admin of another household before calling School', async () => {
  const today = vi.fn(async () => ({ roster: [] }));
  const read = new ReadToday({ householdId: 'other', clock: () => 1, school: { today } });
  await expect(read.execute({ identity, householdId: 'home' })).rejects.toMatchObject({ code: 'instruct_denied' });
  expect(today).not.toHaveBeenCalled();
});

it('never attaches another study day or another learner’s results', async () => {
  const directory = { listLearners: vi.fn(() => [{ id: 'a', name: 'Sam' }, { id: 'b', name: 'Pat' }]) };
  const completion = { execute: vi.fn()
    .mockResolvedValueOnce({ learnerId: 'a', studyDate: '2026-12-27', state: 'complete' })
    .mockResolvedValueOnce({ learnerId: 'a', studyDate: '2026-12-28', state: 'complete' }) };
  const school = new SchoolRead({ householdId: 'home', directory, completion, studyDay: () => '2026-12-28' });
  await expect(school.today({ ...target, householdId: 'other' })).rejects.toMatchObject({ name: 'InfrastructureError' });
  expect(directory.listLearners).not.toHaveBeenCalled();
  expect(await school.today(target)).toMatchObject({
    studyDay: '2026-12-28', roster: [{ name: 'Sam', state: null }, { name: 'Pat', state: null }],
  });
});

it('adapts live School holds, pending counts and obligations for the requested roster only', async () => {
  const day = '2026-12-28';
  const directory = { listLearners: () => [{ id: 'a', name: 'Alex' }] };
  const getTeacherToday = { execute: async () => ({ studyDay: day, learners: [{
    learnerId: 'a', pendingReview: 2, attention: [
      { learnerId: 'b', unitTitle: 'Other' }, { learnerId: 'a', unitTitle: 'Reading', sessionId: 's' },
    ],
  }] }) };
  const completion = { execute: async () => ({ learnerId: 'a', studyDate: day, state: 'incomplete',
    sections: [{ state: 'obligated', subject: 'Math' }, { state: 'served', subject: 'Writing' }] }) };
  const school = new SchoolRead({ householdId: 'home', directory, completion, getTeacherToday, studyDay: () => day });
  expect(await school.today(target)).toEqual({
    studyDay: day, appointments: null, roster: [{ id: 'a', name: 'Alex', state: 'incomplete',
      subjects: ['Math'], completed: 1, total: 2, reviewCount: 2, stuck: [{ title: 'Reading', sessionId: 's' }] }],
  });
});

it('refuses a policy revision change between application entry and the Today read', async () => {
  const today = vi.fn();
  const iam = {
    accessService: { authorize: vi.fn()
      .mockResolvedValueOnce({ effect: 'allow', policyRevision: 1 })
      .mockResolvedValueOnce({ effect: 'allow', policyRevision: 2 }) },
    current: () => true,
  };
  const read = new ReadToday({ householdId: 'home', clock: () => 1, school: { today }, iam });
  await expect(read.execute({ identity, householdId: 'home' })).rejects.toMatchObject({ code: 'instruct_denied' });
  expect(today).not.toHaveBeenCalled();
});

it('checks current authorization on course entry before reading School', async () => {
  const courses = vi.fn(async () => ({ courses: [] }));
  const iam = {
    accessService: { authorize: async () => ({ effect: 'allow', policyRevision: 5 }) },
    current: vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true),
  };
  const read = new ReadCourses({ householdId: 'home', iam, school: { courses }, clock: () => 1 });
  const request = { identity, householdId: 'home' };
  await expect(read.execute(request)).rejects.toMatchObject({ code: 'instruct_denied' });
  await read.execute({ ...request, checkOnly: true });
  expect(courses).not.toHaveBeenCalled();
  expect(await read.execute(request)).toEqual({ courses: [] });
  expect(courses).toHaveBeenCalledWith(target);
});

it('distinguishes an absent School directory from an empty roster on every read', async () => {
  const deps = { householdId: 'home', studyDay: () => '2026-12-28', courses: async () => [] };
  const missing = new SchoolRead({ ...deps, directory: null });
  for (const method of ['today', 'person', 'courses']) {
    await expect(missing[method](target)).rejects.toMatchObject({ name: 'InfrastructureError' });
  }
  const configured = new SchoolRead({ ...deps, directory: { listLearners: () => [] } });
  expect(await configured.today(target)).toMatchObject({ roster: [] });
  expect(await configured.courses(target)).toEqual({ courses: [] });
  expect(await configured.person(target)).toBeNull();
});
