import { TestRunner } from 'vitest';

// Keep only the status actually asserted. Never retain request or response bodies.
export function observeOutcome(id, scenario, result) {
  const value = result?.status ?? result;
  if (!(Number.isInteger(value) && value >= 100 && value < 600) && !['allow', 'deny', 'unauthenticated', 'forbidden', 'Job grant unavailable'].includes(value)) {
    throw Error('Expected an HTTP status or authorization decision');
  }
  const outcomes = TestRunner.getCurrentTest().meta.apiOutcomes ??= {};
  (outcomes[id + '/' + scenario] ??= []).push(value);
  return result;
}
