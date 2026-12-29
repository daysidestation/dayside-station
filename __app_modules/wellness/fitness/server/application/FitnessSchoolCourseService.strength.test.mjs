// J15-A1: what the real strength writer stores, scored for a School course.
import { describe, expect, it, vi } from 'vitest';
import { expandWorkout } from '../domain/workout/workout.mjs';
import { makeStrengthRun } from '../domain/workout/strengthLog.mjs';
import { evaluateSchoolFitnessAttempt } from '../domain/schoolCourseAssessment.mjs';
import { FitnessSchoolCourseService, deriveObservations } from './FitnessSchoolCourseService.mjs';

const workout = {
  id: 'legs-one', title: 'Legs One',
  groups: [
    { rounds: 2, exercises: [{ slug: 'goblet-squat', sets: 2, reps: 8 }, { slug: 'lunge', sets: 1, reps: 10 }] },
    { rounds: 1, exercises: [{ slug: 'calf-raise', sets: 3, reps: 12 }] },
  ],
};
const workSteps = expandWorkout(workout).filter((step) => step.kind === 'work');
const run = (participants, steps = workSteps, plan = workout) => makeStrengthRun({
  workout: plan, completedSteps: steps, participants, completedAt: '2026-10-10T10:00:00.000Z',
});
const session = (...runs) => ({
  participants: { 'learner-a': {}, 'learner-b': {} }, timeline: { tick_count: 0, series: {} }, summary: {}, strength: { runs },
});
const policy = { all: [
  { metric: 'segments.completed', op: 'gte', value: 1 },
  { metric: 'strength.completed_steps', op: 'gte', value: 1 },
] };
const record = { segments: [{ kind: 'saved-workout', workoutId: 'legs-one' }], successPolicy: policy };
const score = (learnerId, sessions, plan = record) => {
  const observations = deriveObservations({ record: plan, learnerId, sessions });
  return { observations, ...evaluateSchoolFitnessAttempt({ policy: plan.successPolicy, observations }) };
};

describe('strength credit goes to whoever did the workout (J15-A1)', () => {
  it('credits the learner who took part, with one step for each set', () => {
    const scored = score('learner-b', [session(run(['learner-b']))]);
    expect(workSteps).toHaveLength(9);
    expect(scored.observations.strength).toEqual({ completed_steps: 9, planned_steps: 9 });
    expect(scored.observations.segments.completed).toBe(1);
    expect(scored.result).toBe('passed');
  });

  it('gives nothing to another learner of the same session', () => {
    const scored = score('learner-a', [session(run(['learner-b']))]);
    expect(scored.observations.strength).toEqual({ completed_steps: 0, planned_steps: 0 });
    expect(scored.observations.segments.completed).toBe(0);
    expect(scored.result).toBe('needs_remediation');
  });

  it('gives nobody a run that names no participants', () => {
    expect(score('learner-b', [session(run([]))]).result).toBe('needs_remediation');
  });

  it('counts a workout two learners did together for both', () => {
    const both = [session(run(['learner-a', 'learner-b']))];
    expect([score('learner-a', both).result, score('learner-b', both).result]).toEqual(['passed', 'passed']);
  });

  it('planned steps are the sets of the exercises that were reached', () => {
    const firstOnly = workSteps.filter((step) => step.slug === 'goblet-squat').slice(0, 1);
    expect(score('learner-b', [session(run(['learner-b'], firstOnly))]).observations.strength)
      .toEqual({ completed_steps: 1, planned_steps: 4 });
  });

  it('another workout never counts toward the assigned one', () => {
    const other = { ...workout, id: 'arms-two' };
    const scored = score('learner-b', [session(run(['learner-b'], workSteps, other))]);
    expect(scored.observations.segments.completed).toBe(0);
    expect(scored.observations.strength).toEqual({ completed_steps: 0, planned_steps: 0 });
  });

  it('an unrelated run shape is not evidence', () => {
    const shaped = { id: 'other', completedCount: 5, plannedCount: 5, participants: ['learner-b'] };
    expect(score('learner-b', [session(shaped)]).observations.segments.completed).toBe(0);
    expect(score('learner-b', [session({ workoutId: 'legs-one', completedCount: 5, participants: ['learner-b'] })])
      .observations.segments.completed).toBe(0);
  });

  it('a plan with no saved workout counts every run of the learner', () => {
    const plan = { segments: [{ kind: 'plex-video' }], successPolicy: { all: [{ metric: 'strength.completed_steps', op: 'gte', value: 18 }] } };
    const runs = [run(['learner-b']), run(['learner-b'], workSteps, { ...workout, id: 'arms-two' }), run(['learner-a'])];
    expect(score('learner-b', [session(...runs)], plan).observations.strength.completed_steps).toBe(18);
  });

  it('a sensor block needs ticks from a session the learner was in', () => {
    const plan = { segments: [{ kind: 'sensor-block' }], successPolicy: { metric: 'segments.completed', op: 'gte', value: 1 } };
    const ticks = { tick_count: 10, interval_seconds: 5, series: {} };
    const absent = { participants: { 'learner-a': {} }, timeline: ticks };
    const present = { participants: { 'learner-b': {} }, timeline: { series: {} } };
    expect(score('learner-b', [absent, present], plan).observations.segments.completed).toBe(0);
    expect(score('learner-b', [{ ...present, timeline: ticks }], plan).observations.segments.completed).toBe(1);
  });
});

describe('one session under several names is one session (J15-A1)', () => {
  it('reads it once and counts its sets once', async () => {
    const records = new Map();
    const getSession = vi.fn(async () => structuredClone(session(run(['learner-b']))));
    const service = new FitnessSchoolCourseService({
      attemptStore: { get: async (id) => structuredClone(records.get(id) ?? null), put: async (r) => { records.set(r.workSessionId, structuredClone(r)); }, list: async () => [] },
      sessionService: { getSession }, clock: () => new Date('2026-10-10T11:00:00.000Z'), logger: { info() {}, warn() {} },
    });
    await service.prepare({ workSessionId: 'ses_1', learnerId: 'learner-b', unitId: 'u', activity: { courseRevision: 'c', policyRevision: 'p', segments: record.segments, successPolicy: policy } });
    await service.accept({ workSessionId: 'ses_1', learnerId: 'learner-b' });
    const { assessment, fitnessSessionIds } = await service.assess({
      workSessionId: 'ses_1', learnerId: 'learner-b',
      fitnessSessionIds: ['fs_20261010100000', '20261010100000', '2026-10-10 10:00:00', 'not-a-session', ''],
    });
    expect(getSession).toHaveBeenCalledTimes(1);
    expect(fitnessSessionIds).toEqual(['20261010100000']);
    expect(assessment.sourceRefs).toEqual([{ kind: 'fitness-session', sessionId: '20261010100000' }]);
    expect(assessment.observations.strength.completed_steps).toBe(9);
  });
});
