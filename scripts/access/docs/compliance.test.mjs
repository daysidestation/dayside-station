// @vitest-environment node
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { expect, test, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { accessModelAuthority, createAccessModelSources, readContractManifests, readContractCoverage } from '#composition/access/accessModelSources.mjs';
import { unscopedHousehold } from '../../../tests/isolated/api/access/_unscopedHousehold.mjs';
import { createAccessModelRouter } from '../../../__capabilities/iam/server/public.mjs';
import { assess, assessBuild, verifyEvidence, editorialQueue } from './compliance.mjs';

const id = 'nfc.household~map';
const owner = '__capabilities/device-dispatch';
const revision = 'a'.repeat(40);
const now = '2026-12-30T00:00:00Z';
const waiver = { owner, id, dimension: 'sandbox', approver: 'independent', rationale: 'No adapter',
  followUp: 'Test on a disposable worker', expires: '2027-01-01T00:00:00Z' };
const manifest = readContractManifests().find(m => m.owner === owner);
const map = manifest.operations.find(o => o.operationId === 'nfc.household' && o.variant === 'map');
const rows = [{ ...map, owner, id, publication: { visibility: 'published' }, stability: 'experimental',
  documentation: { guide: 'guide.assign-tag' }, sandbox: { support: 'example-only' } }];
const checks = { registration: 'confirmed', implementation: 'confirmed', identity: 'confirmed', IAM: 'confirmed',
  documentation: 'confirmed', publication: 'confirmed', validation: 'confirmed', sandbox: 'missing',
  discoverability: 'confirmed', compatibility: 'confirmed', editorial: 'confirmed' };
const evidence = { revision, byId: { [id]: checks } };
const mounted = (code, key = id) => ({ source: 'coverage', testId: key + '/mounted/positive', status: 'passing',
  expected: [code], actual: [code], assembly: 'router', file: 'fixture.test.mjs', assertion: 'checks the mounted outcome' });

test("reopens a variant at the expiry instant", async () => {
  expect(assess(rows, evidence, [waiver], waiver.expires).blockedIds).toContain('nfc.household~map')
})

test('requires an exact reviewed exemption and never exempts safety or examples', () => {
  expect(assess(rows, evidence, [waiver], now).blockedIds).toEqual([]);
  for (const patch of [{ id: 'nfc.household~read' }, { owner: 'tools' }, { approver: '' }, { expires: '2027-02-30T00:00:00Z' }]) {
    expect(assess(rows, evidence, [{ ...waiver, ...patch }], now).blockedIds).toContain(id);
  }
  for (const dimension of Object.keys(checks).filter(d => d !== 'sandbox')) {
    const broken = { byId: { [id]: { ...checks, [dimension]: 'missing' } } };
    expect(assess(rows, broken, [waiver, { ...waiver, dimension }], now).blockedIds).toContain(id);
  }
  expect(editorialQueue(rows)[0]).toMatchObject({ id, owner, topics: ['jargon', 'placeholders', 'examples', 'recovery'] });
});

test('rejects missing selectors, stale proof and contradictory IAM decisions', () => {
  const sources = Object.fromEntries(['links', 'matrix', 'coverage', 'reconciliation', 'parity', 'http']
    .map(key => [key, { revision, status: 'passing' }]));
  const proof = { revision, exitCode: 0, issues: [], sources, owners: { [owner]: { operations: [] } } };
  expect(() => verifyEvidence(rows, proof, revision)).toThrow(/missing/i);
  expect(() => verifyEvidence(rows, proof, 'b'.repeat(40))).toThrow(/revision/i);
  proof.owners[owner].operations.push({ ...rows[0], evidence: [{ testId: id + '/decision', source: 'parity',
    expected: 'deny', actual: 'allow', status: 'passing' }] });
  expect(() => verifyEvidence(rows, proof, revision)).toThrow(/contradictory/i);
});

test('shows only same-revision operation coverage behind the Admin authority', async ({ onTestFinished }) => {
  const report = assess(rows, evidence, [waiver], now);
  const house = unscopedHousehold();
  onTestFinished(() => { vi.unstubAllEnvs(); house.remove(); });
  vi.stubEnv('DAYSIDE_SOURCE_SHA', revision);
  house.dataService.system.writeAtomic('auth/contract-coverage', report);
  expect(readContractCoverage(house.dataService, 'b'.repeat(40))).toBeNull();
  const sources = createAccessModelSources(house);
  const app = express();
  app.use((req, res, next) => {
    req.user = req.get('account');
    req.householdId = 'fixture';
    next();
  });
  app.use(createAccessModelRouter({ model: sources.model, authorize: accessModelAuthority({ householdId: 'fixture',
    checkAuthority: req => ({ allowed: req.user === 'admin', status: 403 }) }) }));
  const url = '/operations/' + id;
  await request(app).get(url).expect(401);
  await request(app).get(url).set('account', 'member').expect(403);
  const result = await request(app).get(url).set('account', 'admin').expect(200);
  expect(result.body.contractCoverage.byId[id]).toMatchObject({ owner, dimensions: { sandbox: 'exempt' } });
  expect(result.text).not.toContain('independent');
  expect((await sources.model()).operations().items.some(item => item.contractCoverage)).toBe(false);
});

test('keeps the monthly review queue separate and the public upload success-only', async () => {
  const { load } = await import('js-yaml');
  const workflow = load(readFileSync('.github/workflows/architecture.yml', 'utf8'));
  expect(workflow.on.schedule).toHaveLength(1);
  const { steps } = workflow.jobs['api-contracts'];
  const gate = steps.findIndex(step => step.run?.includes('--docs-evidence'));
  const pack = steps.findIndex(step => step.run?.includes('npm run docs:bundle -- --out "$RUNNER_TEMP/docs"'));
  expect(gate).toBeGreaterThan(steps.findIndex(step => step.run?.includes('operation-evidence.mjs /tmp')));
  expect(pack).toBeGreaterThan(gate);
  expect(steps[pack].if).toContain("github.ref == 'refs/heads/main'");
  expect(steps[pack].if).toContain("github.event_name == 'push'");
  const upload = steps.find(step => step.with?.name === 'docs-${{ github.sha }}-${{ github.run_attempt }}');
  expect(upload.with.path).toBe('${{ runner.temp }}/docs/public/');
  expect(upload.if).toContain('success()');
  const privateUpload = steps.find(step => step.with?.name === 'api-contract-coverage');
  expect(privateUpload.if).toBe('always()');
  expect(privateUpload.with.path).toContain('/tmp/api-editorial-queue.json');
  expect(privateUpload.with.path).not.toContain('/public/');
});

test('rejects a published request without a verified request example and an expired review', async () => {
  const { statuses, independentReview } = await import('./compliance.mjs');
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { sha256 } = await import('./bundle.mjs');
  const payload = { operations: rows, search: [{ id }], examples: [{ id, location: '200', mediaType: 'application/json' }] };
  const review = { beforeSha: 'b'.repeat(40), sourceSha: revision, approvals: [],
    editorial: [{ owner, id, reviewer: 'reviewer', acknowledgedAt: now, expires: waiver.expires }] };
  const path = mkdtempSync(tmpdir() + '/docs-review-') + '/review.json';
  writeFileSync(path, JSON.stringify(review));
  const env = { DOCS_REVIEW: path, DOCS_REVIEW_SHA256: sha256(JSON.stringify(review)) };
  expect(() => independentReview(env, revision, review.beforeSha, waiver.expires)).toThrow(/expired/);
  expect(() => independentReview(env, revision, review.beforeSha, waiver.expires))
    .toThrow(expect.objectContaining({ editorial: { owner, id } }));
  expect(() => independentReview({ ...env, DOCS_REVIEW_SHA256: '' }, revision, review.beforeSha, now)).toThrow(/untrusted/i);
  const result = () => assess(rows, { revision, byId: { [id]: statuses(rows[0], {
    payload, review, residuals: new Set(), mounted: [mounted(200)], blocked: new Set() }) } }, [waiver], now);
  expect(result().blockedIds).toEqual([id]);
  expect(result().byId[id].dimensions.validation).toBe('missing');
  payload.examples.push({ id, location: 'request' });
  expect(result().blockedIds).toEqual([]);
});

test('missing evidence cannot inherit an allowance without a measured omission', () => {
  const unclassified = { ...rows[0], publication: undefined };
  const baseline = [{ id, owner, dimension: 'publication' }];
  const proof = { ...evidence, baseline, byId: { [id]: { ...checks, sandbox: 'inapplicable', publication: 'missing' } } };
  expect(assess([unclassified], proof, [], now).blockedIds).toEqual([]);
  const hidden = { ...unclassified, publication: { visibility: 'internal', reason: 'Only on the station' } };
  expect(assess([hidden], proof, [], now).blockedIds).toEqual([id]);
});

test('publication cannot substitute catalog membership for a checked example', async () => {
  const { statuses } = await import('./compliance.mjs');
  const options = { payload: { operations: [{ id }], search: [{ id }], examples: [] }, residuals: new Set(), blocked: new Set() };
  for (const channel of ['cli', 'job', 'ws', 'http']) {
    expect(statuses({ ...rows[0], channel }, options).validation).toBe('missing');
  }
});

test('keeps request and parameter evidence separate from NFC outcomes and their mounted variant', async () => {
  const { statuses } = await import('./compliance.mjs');
  const { pilotHttp } = await import('./pilot.mjs');
  const read = manifest.operations.find(o => o.operationId === 'nfc.household' && o.variant === 'read');
  const key = 'nfc.household~read';
  const row = { ...rows[0], ...read, id: key, http: pilotHttp(read.http) };
  const examples = [{ id: key, location: 'request' }, { id: key, location: 'parameter:query:uid' },
    { id: key, location: '403' }, { id: key, location: '200', mediaType: 'application/json',
      value: row.http.responses[200].content['application/json'].examples.detail.value }];
  const options = { residuals: new Set(), payload: { operations: [row], search: [{ id: key }], examples }, blocked: new Set() };
  const check = proof => statuses(row, { ...options, mounted: [proof] }).validation;
  expect(check(mounted(200, key))).toBe('confirmed');
  expect(check(mounted(200))).toBe('missing');
  expect(check(mounted(201, key))).toBe('missing');
  expect(check({ ...mounted(200, key), assertion: '' })).toBe('missing');
  examples.pop();
  expect(check(mounted(200, key))).toBe('missing');
  delete row.http.requestBody;
  row.operation = 'GET /tags';
  expect(check(mounted(200, key))).toBe('missing');
  row.operation = 'HEAD /tags';
  examples.length = 0;
  expect(check(mounted(200, key))).toBe('confirmed');
  row.operation = 'DELETE /tags';
  row.http.responses = { 204: { description: 'Deleted' } };
  expect(check(mounted(204, key))).toBe('confirmed');
  expect(check(mounted(200, key))).toBe('missing');
});

function draftFixture() {
  const paths = execFileSync('git', ['ls-files', '-z', '*/api.docs/*.md', '__docs/reference/api/guides/*.md'],
    { encoding: 'utf8' }).split('\0');
  const rows = manifest.operations.filter(row => row.operationId === 'nfc.household').map(row => ({
    ...row, owner, id: row.operationId + '~' + row.variant,
    publication: { visibility: 'withheld', reason: 'Not yet reviewed' }, stability: 'experimental',
    documentation: row.variant === 'map' ? { guide: 'guide.misspelled' } : {},
    sandbox: { support: 'unavailable', reason: 'No adapter' },
  }));
  const candidate = { rows, paths, read: path => readFileSync(path, 'utf8'), revision };
  const capture = { revision, complete: true, differences: [], rows: rows.map(row => ({
    ...row, assemblies: { configured: { installation: 'mounted' } },
  })) };
  return { candidate, capture, rows };
}

test('a dangling private guide blocks its operation while an unrelated row still passes', async () => {
  const { candidate, capture, rows } = draftFixture();
  const { report } = await assessBuild(candidate, { rows }, capture, null, 'b'.repeat(40), now, { byId: {}, issues: [] });
  expect(report.issues).toContain('Unknown guide guide.misspelled');
  expect(report.blockedIds).toEqual([id]);
  expect(report.byId[id].dimensions).toMatchObject({ documentation: 'failing', discoverability: 'failing', compatibility: 'confirmed' });
  expect(report.byId['nfc.household~remove'].dimensions).toMatchObject({
    documentation: 'confirmed', discoverability: 'confirmed', compatibility: 'confirmed',
  });
  const missing = await assessBuild(candidate, { rows }, null, null, 'b'.repeat(40), now, { byId: {}, issues: [] });
  expect(missing.report.byId[id].dimensions.identity).toBe('missing');
});

test('collects both broken private references and checks a valid reference after them', async () => {
  const { candidate, capture, rows } = draftFixture();
  const remove = 'nfc.household~remove';
  const read = 'nfc.household~read';
  rows.find(row => row.id === remove).documentation.guide = 'guide.another-typo';
  rows.find(row => row.id === read).documentation.guide = 'guide.inspect-tags';
  rows.sort((a, b) => Number(a.id === read) - Number(b.id === read));
  const { report } = await assessBuild(candidate, { rows }, capture, null, 'b'.repeat(40), now, { byId: {}, issues: [] });
  expect(report.blockedIds).toEqual([id, remove]);
  expect(report.issues).toEqual(expect.arrayContaining(['Unknown guide guide.misspelled', 'Unknown guide guide.another-typo']));
  for (const key of [id, remove]) {
    expect(report.byId[key].dimensions).toMatchObject({ documentation: 'failing', discoverability: 'failing' });
  }
  expect(report.byId[read].dimensions).toMatchObject({ documentation: 'confirmed', discoverability: 'confirmed' });
});

test('an unreadable draft registry leaves unchecked references missing', async () => {
  const { candidate, capture, rows } = draftFixture();
  candidate.read = () => { throw new Error('Unreadable registry'); };
  const { report } = await assessBuild(candidate, { rows }, capture, null, 'b'.repeat(40), now, { byId: {}, issues: [] });
  expect(report.issues).toContain('Unreadable registry');
  expect(report.byId[id].dimensions).toMatchObject({ documentation: 'missing', discoverability: 'missing' });
  expect(report.byId['nfc.household~remove'].dimensions).toMatchObject({ documentation: 'confirmed', discoverability: 'confirmed' });
});
