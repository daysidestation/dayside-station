import { expect, it } from 'vitest';
import { assessRelease, proofResults, requiredChecks, requiredDocs } from './api-iam-acceptance.mjs';

const build = 'a'.repeat(64);
function evidence() {
  return {
    build,
    coverage: { build, operations: 7, owners: 2, tests: 12, issues: 0, comparison: 18, unknown: 0, unchecked: 3, other: 1 },
    journeys: { build, scenarios: {
      'meal-capture': true, 'shared-tv': true, 'shared-screen': true, 'visiting-child': true, 'idle-piano': true,
      'sole-owner-repair': true, 'on-off-on': true, 'post-revocation-delivery': true, 'bridge-parity': true,
    }, passed: true, restart: true, anonymousChanges: 0 },
    observations: { build, checks: Object.fromEntries(Object.keys(requiredChecks).map(id => [id, true])) },
    docs: [...requiredDocs],
  };
}

it('reports only the evidence for a single reviewed candidate', () => {
  const clean = assessRelease(evidence());
  expect(clean).toMatchObject({ ready: true, failures: [], summary: { build, operations: 7, unchecked: 3, scenarios: 9 } });
  expect(clean.summary.docs).toEqual(requiredDocs);
});

it('rejects a partial or substituted rehearsal even when the aggregate says it passed', () => {
  for (const scenarios of [1, 9, { 'meal-capture': true }, { ...evidence().journeys.scenarios, 'shared-tv': false }]) {
    const row = evidence();
    row.journeys.scenarios = scenarios;
    expect(assessRelease(row)).toEqual({ ready: false, failures: ['rehearsal'], summary: null });
  }
  const row = evidence();
  delete row.journeys.scenarios['post-revocation-delivery'];
  row.journeys.scenarios.CANARY = true;
  expect(assessRelease(row)).toEqual({ ready: false, failures: ['rehearsal'], summary: null });
});

it('incomplete or unsafe evidence blocks closure', () => {
  for (const alter of [
    row => { delete row.observations.checks.revocation; },
    row => { row.observations.checks.auditFailure = false; },
    row => { row.observations.checks.concurrent = false; },
    row => { row.observations.checks.simulation = false; },
    row => { row.observations.checks.evaluatorRecovery = false; },
    row => { row.observations.checks.phoneEnforced = false; },
    row => { row.observations.checks.isolation = false; },
    row => { row.journeys.build = 'b'.repeat(64); },
    row => { row.coverage.build = 'b'.repeat(64); },
    row => { row.observations.build = 'b'.repeat(64); },
    row => { row.coverage.issues = 1; },
    row => { row.coverage.unknown = 1; },
    row => { row.coverage.unchecked = 20; },
    row => { row.coverage.operations = 0; },
    row => { row.journeys.scenarios = 0; },
    row => { row.journeys.passed = false; },
    row => { row.journeys.anonymousChanges = 1; },
    row => { row.journeys.restart = false; },
    row => { row.docs.pop(); },
    row => { row.docs.push('CANARY'); },
    row => { row.build = 'CANARY'; },
    row => { row.observations.token = 'CANARY'; },
    row => { row.raw = 'CANARY'; },
    row => { row.observations.checks.CANARY = true; },
    row => { row.coverage.operations = 'CANARY'; },
    row => { delete row.observations; },
  ]) {
    const row = evidence();
    alter(row);
    const result = assessRelease(row);
    expect(result.ready, String(alter)).toBe(false);
    expect(result.failures.length).toBeGreaterThan(0);
    expect(JSON.stringify(result)).not.toContain('CANARY');
  }
});

it('requires the named assertion in its own suite and ignores private test output', () => {
  const [file, title] = requiredChecks.revocation;
  const suite = (name, status) => ({ name, assertionResults: [{ title, status, failureMessages: ['CANARY'] }] });
  const checks = proofResults([suite(file, 'skipped'), suite('unrelated.test.mjs', 'passed')]);
  expect(checks.revocation).toBe(false);
  expect(JSON.stringify(checks)).not.toContain('CANARY');
  expect(proofResults([suite(file, 'passed')]).revocation).toBe(true);
});
