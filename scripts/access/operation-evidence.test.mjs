import { expect, it } from 'vitest';
import { evidenceIndex } from './operation-evidence.mjs';
import { readMountedEvidence } from './mounted-evidence.mjs';
import { verifyHistoricalFlags } from './http-contract-review.mjs';
import { validateApiDocument } from '#composition/access/openApiValidation.mjs';

function fixture() {
  const revision = 'a'.repeat(40);
  const owner = '__backend';
  const id = 'sample~read';
  const operation = { operationId: 'sample', variant: 'read', channel: 'http', operation: 'GET /sample',
    action: 'sample.read', access: 'protected', http: { responses: { 200: {}, 503: {} } } };
  const manifests = [{ owner, operations: [operation] }];
  const matrix = { revision, permissions: [{ id: operation.action, callerKinds: ['account'],
    scope: 'household', resourceType: 'sample', proof: ['session'], surfaces: ['browser'],
    selected: { member: false }, excluded: { member: 'no default' } }],
    operations: [{ id, owner, primary: operation.action, secondary: [] }] };
  const file = '__backend/api.contract.test.mjs';
  const fullName = 'verifies sample access';
  const registry = { decisionIds: [id + '/member'], tests: [{ id, file, fullName, assembly: 'router',
    cases: { positive: [200], denied: [403], 'invalid-context': [401], unavailable: [503] } }], exceptions: [] };
  const outcomes = { 'sample~read/positive': [200], 'sample~read/denied': [403],
    'sample~read/invalid-context': [401], 'sample~read/unavailable': [503] };
  const tests = { files: [file], passed: 1, assertions: [{ file, fullName, status: 'passed', outcomes }] };
  const assemblies = ['disabled', 'starter', 'reviewed', 'configured', 'single'];
  const map = value => Object.fromEntries(assemblies.map(key => [key, value]));
  const decisions = [{ name: 'member', expected: 'deny', id }];
  const reports = {
    matrix: structuredClone(matrix),
    coverage: { revision, exitCode: 0, services: { [owner]: { tests } } },
    parity: { revision, comparisons: [{ id, primary: operation.action, observations: [{
      context: { caller: 'account', role: 'member', surface: 'browser', proof: 'session', target: 'resource',
        resource: { type: 'sample', id: 'target-resource', householdId: 'fixture', ownerId: null } },
      enforcement: { effect: 'deny', reason: 'forbidden', policyRevision: 7 },
      explanation: { effect: 'deny', reason: 'forbidden', policyRevision: 7 },
      status: 'agreement', access: 'denied', conditional: false,
    }] }], results: [{ ...decisions[0], testId: id + '/member', actual: 'deny', explanation: 'deny',
      checks: [{ id: operation.action, source: 'primary', selectedRole: 'member', resource: { id: 'fixture' },
        enforcement: { effect: 'deny' } }] }] },
    http: { revision, complete: true, rows: [] },
    links: { revision, complete: true, rows: [{ id, ...operation, owner, assemblies, responses: ['200', '503'],
      adminUrl: '/actions?operation=' + id, explorerUrl: '/explorer?operation=' + id }] },
    reconciliation: { revision, complete: true, assemblies: map({ revision, status: 'surveyed' }),
      rows: [{ id, owner, assemblies: map({ installation: 'mounted' }) }] },
  };
  return { revision, reports, manifests, registry, matrix, decisions, historical: [], flags: [] };
}

it.each([
  ['omitted variant', r => r.links.rows.pop(), 'reference'],
  ['mismatched role decision', r => { r.parity.results[0].actual = 'allow'; }, 'decision/member'],
  ['broken link', r => { r.links.rows[0].explorerUrl = '/explorer?operation=sample'; }, 'explorer'],
  ['missing test', r => { r.coverage.services.__backend.tests.assertions[0].fullName = 'unrelated'; }, 'mounted/positive'],
  ['missing response variant', r => { r.links.rows[0].responses = []; }, 'response-variants'],
])('blocks %s then accepts restored evidence', (_, mutate, scenario) => {
  const input = fixture();
  mutate(input.reports);
  expect(evidenceIndex(input)).toMatchObject({ exitCode: 1, issues: expect.arrayContaining([
    expect.objectContaining({ id: 'sample~read/' + scenario }),
  ]) });
  expect(evidenceIndex(fixture())).toMatchObject({ exitCode: 0, complete: true });
});

it('blocks a schema-invalid example and accepts the correction', () => {
  const input = fixture();
  const media = { schema: { type: 'integer' }, example: 'invalid' };
  const doc = { openapi: '3.2.0', info: { title: 'Sample', version: '1' }, paths: {
    '/sample': { get: { responses: { 200: { description: 'Number', content: { 'application/json': media } } } } },
  } };
  input.reports.http.issues = validateApiDocument(doc);
  expect(input.reports.http.issues).toContainEqual(expect.objectContaining({ code: 'invalid-example' }));
  expect(evidenceIndex(input).exitCode).toBe(1);
  media.example = 3;
  input.reports.http.issues = validateApiDocument(doc);
  expect(evidenceIndex(input).exitCode).toBe(0);
});

it('keeps legacy gaps open, requires new scenarios and preserves prior mounted registrations', () => {
  const input = fixture();
  input.registry.tests = [];
  expect(evidenceIndex(input)).toMatchObject({ exitCode: 1, counts: { missing: 4 } });
  input.historical = input.manifests;
  expect(evidenceIndex(input)).toMatchObject({ exitCode: 0, complete: false, counts: { missing: 4 } });
  input.previous = fixture().registry;
  expect(evidenceIndex(input).exitCode).toBe(1);
});

it('reports skipped, failing and stale separately and rejects expired or incomplete exceptions', () => {
  const input = fixture();
  const assertion = input.reports.coverage.services.__backend.tests.assertions[0];
  assertion.status = 'pending';
  expect(evidenceIndex(input).counts.skipped).toBe(4);
  assertion.status = 'failed';
  expect(evidenceIndex(input).counts.failing).toBe(4);
  assertion.status = 'passed';
  input.reports.links.revision = 'old';
  expect(evidenceIndex(input).counts.stale).toBeGreaterThan(0);
  input.reports.links.revision = input.revision;
  delete input.registry.tests[0].cases.unavailable;
  const exception = { testId: 'sample~read/unavailable', reviewDate: '2030-01-02', approver: 'reviewer', followUp: 'add fixture' };
  input.registry.exceptions.push(exception);
  input.today = '2030-01-01';
  expect(evidenceIndex(input).exitCode).toBe(1);
  exception.rationale = 'service runs in process';
  expect(evidenceIndex(input)).toMatchObject({ exitCode: 0, counts: { exempt: 1 } });
  input.today = exception.reviewDate;
  expect(evidenceIndex(input).exitCode).toBe(1);
});

it('does not accept partial historical flags or repeated IDs even with unchanged totals', () => {
  const flagged = Array.from({ length: 492 }, (_, i) => ({ operationId: String(i), flags:
    [i < 477 && '401', i >= 470 && '403', i < 13 && 'description', i < 22 && 'example'].filter(Boolean) }));
  const rows = flagged.map(({ operationId: id, flags }) => ({ id, flags }));
  expect(verifyHistoricalFlags(rows, flagged)).toEqual([]);
  expect(verifyHistoricalFlags(rows.slice(1), flagged.slice(1))).toContainEqual({ code: 'historical-ids' });
  rows[0] = rows[1];
  expect(verifyHistoricalFlags(rows, flagged)).toContainEqual({ code: 'missing-disposition', id: '0' });
});

it('keeps exact fixture selector checks separate from mounted behavior', () => {
  const input = fixture();
  input.registry.tests = [];
  const assertion = input.reports.coverage.services.__backend.tests.assertions[0];
  assertion.verifiedSelectors = ['sample~read'];
  const report = evidenceIndex(input);
  expect(report.counts.missing).toBe(4);
  expect(report.owners.__backend.operations[0].evidence).toContainEqual(expect.objectContaining({
    testId: 'sample~read/fixture-selectors', status: 'passing',
  }));
  assertion.verifiedSelectors.push('unknown');
  expect(evidenceIndex(input).issues).toContainEqual(expect.objectContaining({ code: 'orphan-evidence', id: 'unknown' }));
});

it('lets two owners share one proof without either claiming the other\'s operations', () => {
  const input = fixture();
  input.registry.tests = [];
  const assertion = input.reports.coverage.services.__backend.tests.assertions[0];
  assertion.verifiedSelectors = ['sample~read'];
  input.reports.coverage.services.borrower = { tests: { assertions: [{ ...assertion }] } };
  const scenario = () => evidenceIndex(input).owners.__backend.operations[0].evidence
    .find(entry => entry.testId === 'sample~read/fixture-selectors');
  expect(scenario()).toMatchObject({ status: 'passing' });
  input.reports.coverage.services.borrower.tests.assertions[0].fullName = 'only the borrower claims it';
  expect(scenario()).toMatchObject({ status: 'failing' });
});

it('blocks a new unowned observation and missing exclusion rationale', () => {
  const input = fixture();
  delete input.reports.reconciliation.rows[0].owner;
  expect(evidenceIndex(input).exitCode).toBe(1);
  input.reports.reconciliation.rows[0].owner = '__backend';
  delete input.reports.matrix.permissions[0].excluded.member;
  expect(evidenceIndex(input).exitCode).toBe(1);
});

it('requires the School loop to have actually checked this fixture selector', () => {
  const input = fixture();
  const owner = '__app_modules/learning/school';
  input.manifests[0].owner = owner;
  input.manifests[0].operations[0].operation = 'GET /api/v1/school/lifecycle/sample';
  input.historical = input.manifests;
  input.registry.tests = [];
  input.reports.coverage.services[owner] = input.reports.coverage.services.__backend;
  const suite = input.reports.coverage.services[owner].tests;
  const file = owner + '/api.contract.installed.test.mjs';
  suite.files = [file];
  suite.assertions = [{ file, fullName: 'lets nobody in without a session or a grant, except the relay, which shows its own token',
    status: 'passed', verifiedSelectors: [] }];
  const denied = () => evidenceIndex(input).owners[owner].operations[0].evidence.find(e => e.testId.endsWith('/denied'));
  expect(denied().status).toBe('missing');
  suite.assertions[0].verifiedSelectors.push('sample~read');
  expect(denied().status).toBe('missing');
  suite.assertions[0].outcomes = { 'sample~read/denied': [403] };
  expect(denied().status).toBe('passing');
});

it('blocks the first unavailable response on a legacy operation until its test is registered', () => {
  const input = fixture();
  input.historical = structuredClone(input.manifests);
  delete input.historical[0].operations[0].http.responses[503];
  delete input.registry.tests[0].cases.unavailable;
  expect(evidenceIndex(input)).toMatchObject({ exitCode: 1, issues: [
    { id: 'sample~read/mounted/unavailable', status: 'missing' },
  ] });
  input.registry.tests[0].cases.unavailable = [503];
  expect(evidenceIndex(input).exitCode).toBe(0);
});

it('rejects a missing loop observation, wrong observed status and unrelated passing test', () => {
  const input = fixture();
  const assertion = input.reports.coverage.services.__backend.tests.assertions[0];
  delete assertion.outcomes['sample~read/positive'];
  expect(evidenceIndex(input)).toMatchObject({ exitCode: 1, counts: { missing: 1 } });
  assertion.outcomes['sample~read/positive'] = [403];
  expect(evidenceIndex(input)).toMatchObject({ exitCode: 1, counts: { failing: 1 } });
  assertion.fullName = input.registry.tests[0].fullName = 'another passing test';
  delete assertion.outcomes;
  expect(evidenceIndex(input)).toMatchObject({ exitCode: 1, counts: { missing: 4 } });
});

it('detects removal of a prior decision even if its generator and registration both disappear', () => {
  const input = fixture();
  input.historical = input.manifests;
  input.previous = structuredClone(input.registry);
  input.decisions = [];
  input.registry.decisionIds = [];
  input.reports.parity.results = [];
  expect(evidenceIndex(input)).toMatchObject({ exitCode: 1, issues: [
    { id: 'sample~read/decision/member', status: 'missing' },
  ] });
  input.reports.parity.comparisons = [];
  for (const dimension of ['role/member', 'caller/account', 'target/resource']) {
    input.registry.exceptions.push({ testId: 'sample~read/decision-' + dimension, rationale: '' });
  }
  expect(evidenceIndex(input).issues.filter(i => i.code === 'invalid-or-expired-exception')).toHaveLength(3);
});

it('does not treat a newly accepted caller kind as an old decision gap', () => {
  const input = fixture();
  input.historical = input.manifests;
  input.historicalMatrix = structuredClone(input.matrix);
  input.matrix.permissions[0].callerKinds.push('device');
  input.reports.matrix = structuredClone(input.matrix);
  expect(evidenceIndex(input)).toMatchObject({ exitCode: 1, issues: expect.arrayContaining([
    expect.objectContaining({ id: 'sample~read/decision-caller/device', status: 'missing' }),
  ]) });
});

it.each(['noTarget', 'noContext'])('keeps %s indeterminate without covering enforcement dimensions', missing => {
  const input = fixture();
  input.reports.parity.comparisons = [];
  const spec = input.decisions[0];
  Object.assign(spec, { [missing]: true, expected: 'indeterminate' });
  const result = input.reports.parity.results[0];
  Object.assign(result, spec, { actual: 'indeterminate', explanation: 'indeterminate' });
  delete result.checks[0].enforcement;
  const report = evidenceIndex(input);
  expect(report.owners.__backend.operations[0].evidence).toContainEqual(expect.objectContaining({
    testId: 'sample~read/decision/member', status: 'passing', enforcement: null,
  }));
  expect(report.issues.map(i => i.id)).toEqual(['sample~read/decision-role/member',
    'sample~read/decision-caller/account', 'sample~read/decision-target/resource']);
});

it('cannot use a secondary enforcement decision for the primary permission', () => {
  const input = fixture();
  input.reports.parity.comparisons = [];
  input.reports.parity.results[0].checks[0].source = 'admin-entry';
  expect(evidenceIndex(input)).toMatchObject({ exitCode: 1, counts: { missing: 3 } });
});

it.each([
  ['omitted variant', c => { c.id = 'sample'; }],
  ['missing context', c => c.observations.pop()],
  ['duplicate', c => c.observations.push(c.observations[0])],
  ['secondary action', c => { c.primary = 'admin.enter'; }],
  ['wrong target', c => { c.observations[0].context.resource.householdId = null; }],
  ['wrong surface', c => { c.observations[0].context.surface = 'job'; }],
  ['unverified context', c => { c.observations[0].conditional = true; }],
  ['projection disagreement', c => { c.observations[0].access = 'allowed'; }],
  ['different reason', c => { c.observations[0].explanation.reason = 'explicit_denial'; }],
  ['different revision', c => { c.observations[0].enforcement.policyRevision++; }],
  ['matching caller error', c => {
    c.observations[0].explanation.reason = c.observations[0].enforcement.reason = 'invalid_caller';
  }],
])('rejects generated comparisons with %s even on legacy operations', (_, mutate) => {
  const input = fixture();
  input.historical = input.manifests;
  mutate(input.reports.parity.comparisons[0]);
  expect(evidenceIndex(input)).toMatchObject({ complete: false, exitCode: 1 });
});

it('feeds the documentation gate with the real serialized operation evidence index', async () => {
  const { verifyEvidence } = await import('./docs/compliance.mjs');
  const input = fixture();
  const [{ owner, operations: [op] }] = input.manifests;
  const rows = [{ ...op, owner, id: 'sample~read' }];
  const proof = () => JSON.parse(JSON.stringify(evidenceIndex(input)));
  expect(verifyEvidence(rows, proof(), input.revision).links['sample~read']).toContain('sample~read/decision/member');
  input.reports.parity.results[0].actual = 'allow';
  expect(() => verifyEvidence(rows, proof(), input.revision)).toThrow(/failed/i);
});

it('retains failed, missing and exempt dimensions when the producer rejects another check', async () => {
  const { measureEvidence, assess, statuses } = await import('./docs/compliance.mjs');
  const input = fixture();
  const [{ owner, operations: [op] }] = input.manifests;
  const id = 'sample~read';
  const row = { ...op, owner, id, publication: { visibility: 'internal', reason: 'Station-only' },
    stability: 'experimental', documentation: {}, sandbox: { support: 'unavailable' } };
  const now = '2029-01-01T00:00:00Z';
  input.today = now.slice(0, 10);
  const report = () => {
    const evidence = measureEvidence([row], evidenceIndex(input), input.revision, now);
    const byId = { [id]: statuses(row, { blocked: new Set(), ...evidence.byId[id] }) };
    return assess([row], { ...evidence, byId }, [], now);
  };
  delete input.registry.tests[0].cases.unavailable;
  input.registry.exceptions.push({ testId: id + '/unavailable', rationale: 'in process', approver: 'independent',
    followUp: 'exercise outage', reviewDate: '2030-01-02' });
  expect(report().blockedIds).toEqual([]);
  expect(report().byId[id].dimensions.implementation).toBe('exempt');
  input.reports.parity.results[0].actual = 'allow';
  expect(report().blockedIds).toEqual([id]);
  expect(report().byId[id].dimensions).toMatchObject({ IAM: 'failing', implementation: 'exempt' });
  input.reports.parity.results[0].actual = 'deny';
  input.reports.coverage.services[owner].tests.assertions = [];
  expect(report().byId[id].dimensions.implementation).toBe('missing');
  input.reports.coverage = fixture().reports.coverage;
  input.reports.parity.comparisons[0].observations = [];
  const missing = evidenceIndex(input).owners[owner].operations[0].evidence.filter(item => item.source === 'parity' && item.status === 'missing');
  expect(missing.length).toBeGreaterThan(0);
  for (const item of missing) input.registry.exceptions.push({ ...input.registry.exceptions[0], testId: item.testId });
  expect(report().byId[id].dimensions.IAM).toBe('exempt');
});

it('attributes a wrong decision context even when the observed answer happened to agree', async () => {
  const { measureEvidence } = await import('./docs/compliance.mjs');
  const input = fixture();
  const [{ owner, operations: [op] }] = input.manifests;
  const row = { ...op, owner, id: 'sample~read' };
  input.reports.parity.results[0].name = 'wrong-context';
  const proof = evidenceIndex(input);
  expect(proof.issues).toContainEqual(expect.objectContaining({ code: 'decision-context' }));
  const report = measureEvidence([row], proof, input.revision, '2026-12-30T00:00:00Z');
  expect(report.byId[row.id].observations.IAM).toBe('failing');
});

it('loads all registered cases from the selected snapshot, including before test files were split', () => {
  const path = 'scripts/access/mounted-evidence.json';
  const root = { tests: [{ id: 'old' }], exceptions: [], decisionIds: ['a'] };
  const primary = { ...root, testFiles: ['first.json', 'second.json'] };
  const files = new Map([[path, JSON.stringify(primary)],
    ['scripts/access/mounted-evidence/first.json', '[{"id":"one"}]'],
    ['scripts/access/mounted-evidence/second.json', '[{"id":"two"}]']]);
  const read = key => files.get(key);
  expect(readMountedEvidence(read)).toEqual({ ...root, tests: [{ id: 'old' }, { id: 'one' }, { id: 'two' }] });
  files.set(path, JSON.stringify(root));
  expect(readMountedEvidence(read)).toEqual(root);
  expect(readMountedEvidence(() => undefined, { optional: true })).toBeUndefined();
  expect(() => readMountedEvidence(() => undefined)).toThrow();
});

it('refuses missing, repeated, malformed and out-of-directory evidence parts even for optional history', () => {
  for (const [testFiles, part] of [
    [['absent.json'], undefined], [['duplicate.json', 'duplicate.json'], '[]'],
    [['bad.json'], '{"exceptions":[]}'], [['../outside.json'], '[]'], [['/root.json'], '[]'],
    [['first.json'], '[]'], ['first.json', '[]'], [null, '[]'],
  ]) {
    const read = key => key === 'scripts/access/mounted-evidence.json'
      ? JSON.stringify({ tests: [], testFiles }) : part;
    expect(() => readMountedEvidence(read, { optional: true })).toThrow();
  }
});
