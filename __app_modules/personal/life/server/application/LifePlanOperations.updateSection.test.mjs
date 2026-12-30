import { describe, it, expect } from 'vitest';
import { LifePlanOperations } from './LifePlanOperations.mjs';
import { LifePlan } from '../domain/entities/LifePlan.mjs';
import { PlanAuthoringService } from './services/PlanAuthoringService.mjs';

function setup() {
  const plan = new LifePlan({ goals: [{ id: 'one' }, { id: 'two' }], values: [{ id: 'v1', name: 'Example' }], cadence: { unit: 'day' } });
  const saves = [];
  const plans = { load: () => plan, save: (username, saved) => saves.push({ username, saved }) };
  const operations = new LifePlanOperations({ plans, goalStates: {}, beliefEvaluator: {}, cadence: {} });
  return { plan, saves, operations };
}

describe('LifePlanOperations.updateSection', () => {
  it('updates a section the plan owns', () => {
    const { plan, saves, operations } = setup();
    const result = operations.updateSection('example-user', 'cadence', { unit: 'week' });
    expect(result).toEqual({ kind: 'updated' });
    expect(plan.cadence.unit).toBe('week');
    expect(saves).toHaveLength(1);
  });

  it.each(['__proto__', 'constructor', 'toJSON', 'hasOwnProperty'])(
    'rejects the inherited name %s and leaves the plan class untouched',
    (section) => {
      const { saves, operations } = setup();
      const before = Object.getOwnPropertyNames(LifePlan.prototype).sort();
      const toJSON = LifePlan.prototype.toJSON;

      const result = operations.updateSection('example-user', section, { toJSON: 'overwritten', injected: true });

      expect(result).toEqual({ kind: 'unknown-section' });
      expect(saves).toHaveLength(0);
      expect(Object.getOwnPropertyNames(LifePlan.prototype).sort()).toEqual(before);
      expect(LifePlan.prototype.toJSON).toBe(toJSON);
      expect(Object.prototype.injected).toBeUndefined();
    },
  );

  it('rejects a name the plan does not have', () => {
    const { saves, operations } = setup();
    expect(operations.updateSection('example-user', 'nope', {})).toEqual({ kind: 'unknown-section' });
    expect(saves).toHaveLength(0);
  });
});

describe('LifePlanOperations goal tracking', () => {
  const manual = { source: 'manual', focus: 'pending', days: [0, 1, 6] };
  function tracker() {
    const { plan, saves, operations } = setup();
    const patch = (input) => operations.updateSection('member', 'goalTracking', { goalId: 'one', ...input }).kind;
    return { plan, saves, operations, patch };
  }

  it('changes only the requested goal, retains check-ins across sources and supports undo', () => {
    const { plan, saves, patch } = tracker();
    const [goal, other] = plan.goals;
    const date = '2028-02-29';
    expect(patch({ tracking: manual })).toBe('updated');
    expect(patch({ date, done: true })).toBe('updated');
    expect(patch({ date, done: true })).toBe('updated');
    expect(goal.tracking.checkIns).toEqual([date]);
    expect(saves).toHaveLength(2);
    for (const config of [
      { source: 'exercise', target: 1440 }, { source: 'entropy', sourceId: 'weight' },
      { source: 'school', sourceId: 'math' }, { source: 'plan' },
    ]) {
      const tracking = { ...manual, ...config, focus: 'always' };
      expect(patch({ tracking })).toBe('updated');
      expect(goal.tracking).toEqual({ ...tracking, checkIns: [date] });
      expect(patch({ date, done: false })).toBe('invalid-request');
    }
    expect(patch({ tracking: manual })).toBe('updated');
    expect(patch({ date, done: false })).toBe('updated');
    expect(goal.tracking.checkIns).toEqual([]);
    expect(other).not.toHaveProperty('tracking');
  });

  it.each([
    null, [], {}, { ...manual, source: 'unknown' }, { ...manual, source: 'constructor' },
    { ...manual, focus: 'unrecognized' }, { ...manual, days: [] }, { ...manual, days: [1, 1] },
    { ...manual, days: [7] }, { ...manual, days: ['1'] }, { ...manual, checkIns: [] },
    { ...manual, source: 'exercise' }, { ...manual, source: 'exercise', target: 0 },
    { ...manual, source: 'exercise', target: '10' }, { ...manual, source: 'exercise', target: 1441 },
    { ...manual, source: 'exercise', target: 30, minutes: 29 },
    { ...manual, source: 'entropy' }, { ...manual, source: 'entropy', sourceId: '   ' },
    { ...manual, source: 'school' }, { ...manual, source: 'school', sourceId: 'math', grade: 'A' },
  ])('rejects invalid settings before creating or changing a plan (%j)', (tracking) => {
    const { patch, saves } = tracker();
    expect(patch({ tracking })).toBe('invalid-request');
    expect(saves).toHaveLength(0);
    const author = new PlanAuthoringService({ lifePlanStore: { load: () => null, save: () => saves.push(true) } });
    expect(() => author.addGoal('member', { name: 'Example', tracking })).toThrow(/tracking/);
    expect(saves).toHaveLength(0);
  });

  it('refuses invalid or mixed commands without changes', () => {
    const { patch, saves, plan } = tracker();
    const date = '2026-12-30';
    expect(patch({ goalId: 'absent', tracking: manual })).toBe('missing-goal');
    expect(patch({ date, done: true })).toBe('invalid-request');
    patch({ tracking: manual });
    for (const input of [
      { date: '2026-02-29', done: true }, { date: '2026-1-01', done: true }, { date, done: 'true' },
      { date, done: 1 }, { date, done: true, tracking: manual }, { tracking: manual, goals: [] },
      { goalId: null, tracking: manual }, { done: false }, {},
    ]) expect(patch(input)).toBe('invalid-request');
    expect(saves).toHaveLength(1);
    expect(plan.goals[0].tracking.checkIns).toEqual([]);
  });

  it('keeps server-managed tracking by goal id on legacy section edits', () => {
    const { operations, patch, plan } = tracker();
    patch({ tracking: manual });
    const date = '2026-12-30';
    patch({ date, done: true });
    operations.updateSection('member', 'goals', [
      { id: 'two', tracking: { ...manual, checkIns: [date] } }, { id: 'one', name: 'Updated' },
    ]);
    expect(plan.goals[0]).not.toHaveProperty('tracking');
    expect(plan.goals[1].tracking).toEqual({ ...manual, checkIns: [date] });
  });
});
