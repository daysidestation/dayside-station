import { expect, it } from 'vitest';
import { resolve } from 'node:path';
import { assessRelease, coverageIssues, proofResults, requiredChecks, requiredDocs } from './api-iam-acceptance.mjs';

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

function advisoryEvidence() {
  return {
    inventory: { issues: [], coverage: { ok: true } },
    contracts: {
      issues: [{ code: 'missing-example', severity: 'warning', detail: 'CANARY' }],
      exitCode: 0, reviewRequired: false, roleDeltas: [], permissionDeltas: [],
      services: { fixture: { tests: { passed: 1, failed: 0, pending: 0 } } },
    },
  };
}

it('counts a single missing-example warning separately and keeps the evidence private', () => {
  const { inventory, contracts } = advisoryEvidence();
  contracts.roleDeltas.push({ reviewRequired: false });
  contracts.permissionDeltas.push({ reviewRequired: false });
  const counts = coverageIssues(inventory, contracts);
  expect(counts).toEqual({ issues: 0, missingExamples: 1 });
  const row = evidence();
  row.coverage.issues = counts.issues;
  expect(assessRelease(row).ready).toBe(true);
  delete row.observations.checks.actions;
  expect(assessRelease(row).ready).toBe(false);
});

it.each([
  ['an unfamiliar warning', ({ contracts }) => contracts.issues.push({ code: 'other', severity: 'warning' })],
  ['a missing severity', ({ contracts }) => contracts.issues.push({ code: 'missing-example' })],
  ['an error with the same code', ({ contracts }) => contracts.issues.push({ code: 'missing-example', severity: 'error' })],
  ['a nonzero exit', ({ contracts }) => { contracts.exitCode = 1; }],
  ['a review flag', ({ contracts }) => { contracts.reviewRequired = true; }],
  ['a role change', ({ contracts }) => contracts.roleDeltas.push({ reviewRequired: true })],
  ['a permission change', ({ contracts }) => contracts.permissionDeltas.push({ reviewRequired: true })],
  ['an unverified delta', ({ contracts }) => contracts.roleDeltas.push({})],
  ['an inventory issue', ({ inventory }) => inventory.issues.push({ code: 'missing-example', severity: 'warning' })],
  ['incomplete coverage', ({ inventory }) => { inventory.coverage.ok = false; }],
  ['a failed owner test', ({ contracts }) => { contracts.services.fixture.tests.failed = 1; }],
  ['a pending owner test', ({ contracts }) => { contracts.services.fixture.tests.pending = 1; }],
  ['missing owner evidence', ({ contracts }) => { delete contracts.services.fixture.tests; }],
  ['no owner tests', ({ contracts }) => { contracts.services = {}; }],
])('blocks release with a missing-example warning and %s', (_, change) => {
  const input = advisoryEvidence();
  change(input);
  const counts = coverageIssues(input.inventory, input.contracts);
  expect(counts).toEqual({ issues: 1, missingExamples: 1 });
  const row = evidence();
  row.coverage.issues = counts.issues;
  expect(assessRelease(row)).toEqual({ ready: false, failures: ['coverage'], summary: null });
});

it.each(['roleDeltas', 'permissionDeltas', 'issues', 'services'])('rejects missing contract evidence for %s', key => {
  const { inventory, contracts } = advisoryEvidence();
  delete contracts[key];
  expect(() => coverageIssues(inventory, contracts)).toThrow();
});

it('requires a distinct Actions pass in the exact browser file and title', () => {
  const file = 'tests/isolated/e2e/iamActions.runtime.test.mjs';
  const title = 'checks Actions against one member session through review, publication, revocation and Explorer';
  expect(requiredChecks.actions).toEqual([file, title]);
  const spec = { file, title, tests: [{ projectName: 'default', expectedStatus: 'passed', status: 'expected',
    results: [{ status: 'passed' }] }] };
  const report = { config: { rootDir: resolve('.') }, errors: [], suites: [{ specs: [spec] }] };
  const row = evidence();
  row.observations.checks.actions = proofResults([], report).actions;
  expect(assessRelease(row).summary.checks).toContain('actions');
  for (const change of [
    specs => specs.pop(),
    specs => specs.push(specs[0]),
    ([entry]) => { entry.file = requiredChecks.memberSession[0]; },
    ([entry]) => { entry.title = requiredChecks.memberSession[1]; },
    ([entry]) => { entry.tests[0].results[0].status = 'skipped'; },
    ([entry]) => { entry.tests[0].results[0].status = 'failed'; },
    ([entry]) => { entry.tests[0].results.unshift({ status: 'failed' }); },
  ]) {
    const result = structuredClone(report);
    change(result.suites[0].specs);
    row.observations.checks.actions = proofResults([], result).actions;
    expect(assessRelease(row)).toEqual({ ready: false, failures: ['actions'], summary: null });
  }
  delete row.observations.checks.actions;
  expect(assessRelease(row).ready).toBe(false);
});

it('requires exactly one passing Explorer coverage trace by file and title', () => {
  const file = 'tests/isolated/api/access/decisionTrace.test.mjs';
  const title = 'lists for the owner every running HTTP operation their household role covers, and nothing else';
  expect(requiredChecks.explorerCoverage).toEqual([file, title]);
  const pass = { title, status: 'passed' };
  const suite = (name, ...assertionResults) => ({ name: resolve(name), assertionResults });
  const row = evidence();
  row.observations.checks.explorerCoverage = proofResults([suite(file, pass)]).explorerCoverage;
  expect(assessRelease(row).summary.checks).toContain('explorerCoverage');
  for (const suites of [
    [], [suite(file)], [suite(file, { ...pass, status: 'failed' })], [suite(file, { ...pass, status: 'skipped' })],
    [suite(file, pass, pass)], [suite(file, pass), suite(file, pass)],
    [suite(requiredChecks.unknownVariant[0], pass)], [suite(file, { ...pass, title: title + ' again' })],
  ]) {
    row.observations.checks.explorerCoverage = proofResults(suites).explorerCoverage;
    expect(assessRelease(row)).toEqual({ ready: false, failures: ['explorerCoverage'], summary: null });
  }
  delete row.observations.checks.explorerCoverage;
  expect(assessRelease(row)).toEqual({ ready: false, failures: ['observations'], summary: null });
});

it('requires a separate passing owner catalog comparison after device review', () => {
  const file = 'tests/isolated/api/access/decisionTrace.test.mjs';
  const title = 'lists exactly the eligible owner documents and variants after empty-fleet device review';
  const starter = { title: requiredChecks.explorerCoverage[1], status: 'passed' };
  const reviewed = { title, status: 'passed' };
  const row = evidence();
  const assess = (...assertionResults) => {
    const checks = proofResults([{ name: resolve(file), assertionResults }]);
    Object.assign(row.observations.checks, { explorerCoverage: checks.explorerCoverage,
      reviewedExplorerCoverage: checks.reviewedExplorerCoverage });
    return assessRelease(row);
  };
  expect(assess(starter)).toEqual({ ready: false, failures: ['reviewedExplorerCoverage'], summary: null });
  expect(requiredChecks.reviewedExplorerCoverage).toEqual([file, title]);
  expect(assess(starter, reviewed).ready).toBe(true);
  expect(assess(starter, reviewed, reviewed).ready).toBe(false);
  expect(assess(reviewed).ready).toBe(false);
  delete row.observations.checks.reviewedExplorerCoverage;
  expect(assessRelease(row).ready).toBe(false);
});

it('requires refusal at dispatch as well as detection by the inventory', () => {
  for (const check of ['unclassifiedMethod', 'unknownOperation', 'unknownVariant']) {
    const row = evidence();
    delete row.observations.checks[check];
    expect(assessRelease(row), check).toEqual({ ready: false, failures: ['observations'], summary: null });
  }
});

it('requires both the Admin controls and decisions that enforce their scope', () => {
  for (const check of ['targetSelection', 'enrolledPhones', 'missingTarget', 'groupChange',
    'workloadReview', 'agentRevocation', 'serviceRevocation', 'deviceRevocation', 'workloadKinds', 'contentLimits']) {
    const row = evidence();
    delete row.observations.checks[check];
    expect(assessRelease(row), check).toEqual({ ready: false, failures: ['observations'], summary: null });
  }
});

// Each of these can be deleted, fail or be skipped while the rest stays green.
it.each(['serviceRevocation', 'deviceRevocation', 'workloadKinds', 'staleEdit', 'failedSave', 'policyRestore', 'roleRetirement', 'selfElevation', 'ownerAuthority',
  'lastOwner', 'futureGrants', 'assumption', 'metrics', 'tokenForwarding',
  'effectsNotMethod', 'onePolicyWriter', 'throwingLogRefuses', 'rejectingLogRefuses',
  'undeclaredJob', 'undeclaredTopic', 'undeclaredCommand', 'undeclaredSocket', 'undeclaredPage', 'nfcUpgrade', 'limitedNfcAgent', 'exampleRedaction', 'credentialExamples', 'generatedFiles', 'deniedEverywhere', 'limitedAgent', 'undecidedStub'])('is not ready without a pass for %s', id => {
  const [file, title] = requiredChecks[id];
  const results = (...rows) => proofResults([{ name: resolve(file), assertionResults: rows.map(status => ({ title, status })) }])[id];
  const run = status => (status ? results(status) : results());
  expect(run('passed')).toBe(true);
  for (const status of ['failed', 'skipped', 'pending', 'todo', null]) {
    expect(run(status), String(status)).toBe(false);
    const row = evidence();
    row.observations.checks[id] = run(status);
    expect(assessRelease(row), String(status)).toEqual({ ready: false, failures: [id], summary: null });
  }
  // Two results under one name do not say which of them was meant.
  expect(results('passed', 'passed')).toBe(false);
  const row = evidence();
  delete row.observations.checks[id];
  expect(assessRelease(row).ready).toBe(false);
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
    row => { delete row.observations.checks.browser; },
    row => { delete row.observations.checks.memberSession; },
    row => { row.observations.checks.memberSession = false; },
    row => { row.observations.checks.browser = false; },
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

it('requires one real browser pass for the named Admin and Explorer journey', () => {
  function report() {
    return { config: { rootDir: resolve('tests') }, errors: [], suites: [{ specs: [{
      file: 'isolated/e2e/apiIamAcceptance.runtime.test.mjs', title: 'same context same decision',
      tests: [{ projectName: 'default', expectedStatus: 'passed', status: 'expected',
        results: [{ status: 'passed', stdout: ['CANARY'] }] }],
    }] }] };
  }
  expect(proofResults([]).browser).toBe(false);
  expect(proofResults([], report()).browser).toBe(true);
  const paired = report();
  const member = structuredClone(paired.suites[0].specs[0]);
  member.file = 'isolated/e2e/iamAdmin.runtime.test.mjs';
  member.title = 'applies a role and its revocation to the next request in one member session';
  paired.suites.push({ specs: [member] });
  expect(proofResults([], paired)).toMatchObject({ browser: true, memberSession: true });
  member.tests[0].results[0].status = 'skipped';
  expect(proofResults([], paired)).toMatchObject({ browser: true, memberSession: false });
  expect(JSON.stringify(proofResults([], report()))).not.toContain('CANARY');
  for (const change of [
    row => { row.errors.push({ message: 'CANARY' }); },
    row => { row.suites[0].specs[0].file = 'other.test.mjs'; },
    row => { row.suites[0].specs[0].title = 'some other test'; },
    row => { row.suites[0].specs[0].tests[0].results[0].status = 'skipped'; },
    row => { row.suites[0].specs[0].tests[0].expectedStatus = 'failed'; },
    row => { row.suites[0].specs[0].tests[0].status = 'flaky'; },
    row => { row.suites.push(row.suites[0]); },
  ]) {
    const result = report();
    change(result);
    expect(proofResults([], result).browser).toBe(false);
  }
});
