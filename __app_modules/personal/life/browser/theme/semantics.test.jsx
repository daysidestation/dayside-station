import { describe, it, expect } from 'vitest';
import { goalStateColor, beliefConfidenceColor, driftStatusColor, priorityTypeMeta } from "./semantics.js";

describe('life semantic colors', () => {
  it('maps every goal state to one stable color', () => {
    expect(goalStateColor('committed')).toBe('var(--ds-success)');
    expect(goalStateColor('dream')).toBe('var(--ds-accent)');
    expect(goalStateColor('nonsense')).toBe('var(--ds-text-mid)');
  });
  it('bands belief confidence', () => {
    expect(beliefConfidenceColor(0.9)).toBe('var(--ds-success)');
    expect(beliefConfidenceColor(0.6)).toBe('var(--ds-warning)');
    expect(beliefConfidenceColor(0.2)).toBe('var(--ds-danger)');
  });
  it('colors drift status without leaking the enum', () => {
    expect(driftStatusColor('aligned')).toBe('var(--ds-success)');
    expect(driftStatusColor('reconsidering')).toBe('var(--ds-danger)');
    expect(driftStatusColor('insufficient_data')).toBe('var(--ds-text-mid)');
  });
  it('exposes priority metadata for the four alert types plus new ones', () => {
    expect(priorityTypeMeta.ceremony_due.label).toBe('Ritual');
    expect(priorityTypeMeta.drift_alert.color).toBe('var(--ds-warning)');
    expect(priorityTypeMeta.plan_gap).toBeTruthy();
  });
});
