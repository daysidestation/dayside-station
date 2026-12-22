import { describe, it, expect } from 'vitest';
import { LifePlanOperations } from './LifePlanOperations.mjs';
import { LifePlan } from '../domain/entities/LifePlan.mjs';

function setup() {
  const plan = new LifePlan({ values: [{ id: 'v1', name: 'Example' }], cadence: { unit: 'day' } });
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
