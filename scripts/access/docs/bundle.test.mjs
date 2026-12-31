// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { buildBundle } from './bundle.mjs';
import { buildRelease, checkout, compileSelection, writeBundle } from './build.mjs';
import { previewPilot } from './pilot.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const stamp = { format: 1, sourceSha: 'a'.repeat(40), docsSha: 'a'.repeat(40),
  buildUtc: '2026-12-30T00:00:00.000Z', softwareTag: null, workerVersion: null };
const changes = { blocked: false, privateChanges: ['PRIVATE_CANARY'], publicChanges: [{ id: 'a', kinds: ['addition'] }] };
const payload = { operations: [{ id: 'b' }, { id: 'a' }], guides: [], examples: [{ value: [2,1] }],
  iam: { byAction: { grant: { operations: ['b','a'] } } }, search: [], openapi: { z: 1, a: 2 },
  asyncapi: {}, jobs: [], cli: [], extensions: [], changes: ['PRIVATE_CANARY'], private: 'PRIVATE_CANARY' };
const reordered = { ...payload, operations: [...payload.operations].reverse(), openapi: { a: 2, z: 1 },
  iam: { byAction: { grant: { operations: ['a','b'] } } } };

test("reproduces bytes despite discovery order", async () => {
  expect(buildBundle(reordered, changes, stamp).digest).toBe(buildBundle(payload, changes, stamp).digest)
})

test('keeps ordered examples and binds all and only public bytes', () => {
  const { digest, manifest, files } = buildBundle(payload, changes, stamp);
  expect(Object.keys(files)).toHaveLength(11);
  expect(sha(JSON.stringify(manifest))).toBe(digest);
  for (const [name, bytes] of Object.entries(files)) {
    expect(sha(bytes)).toBe(manifest.files[name]);
    expect(String(bytes)).not.toContain('PRIVATE_CANARY');
  }
  expect(JSON.parse(files['changes.json'])).toEqual(changes.publicChanges);
  expect(JSON.parse(files['examples.json'])).toEqual(payload.examples);
  expect(buildBundle({ ...payload, examples: [{ value: [1,2] }] }, changes, stamp).digest).not.toBe(digest);
});

test('rejects missing and blocked reviews, hidden history and malformed stamps', () => {
  for (const bad of [{}, { ...changes, blocked: true }, { ...changes, publicChanges: [{ id: 'hidden', kinds: [] }] }]) {
    expect(() => buildBundle(payload, bad, stamp)).toThrow();
  }
  for (const bad of [{ format: 2 }, { sourceSha: 'abc' }, { docsSha: null }, { buildUtc: 'yesterday' }, { token: 'private' }]) {
    expect(() => buildBundle(payload, changes, { ...stamp, ...bad })).toThrow();
  }
});

test('rejects a mismatched capture before compiling', async () => {
  await expect(buildRelease({ revision: stamp.sourceSha, rows: [] }, { revision: 'b'.repeat(40) }))
    .rejects.toThrow(/mounted reconciliation/);
});

test('rehearses the unsigned synthetic pilot separately from the release path', async () => {
  const { paths, read, rows: source, revision } = checkout();
  const { rows, guides, files } = previewPilot(paths, read, source);
  const { payload } = await compileSelection(rows, guides);
  expect(payload.operations.map(row => row.id).sort()).toEqual(['nfc.household~map', 'nfc.household~read']);
  for (const operation of payload.operations) {
    const installed = source.find(row => row.id === operation.id);
    expect(operation.documentation).toEqual(installed.documentation);
    expect(operation.sandbox).toEqual(installed.sandbox);
  }
  const fixed = { ...stamp, docsSha: revision, sourceSha: revision };
  const preview = { ...changes, publicChanges: [] };
  const first = buildBundle(payload, preview, fixed);
  const second = buildBundle(structuredClone(payload), preview, fixed);
  expect(first.manifest).toEqual(second.manifest);
  expect(first.files).toEqual(second.files);
  const directory = process.env.DOCS_TEST_OUT || join(mkdtempSync(join(tmpdir(), 'pilot-')), 'unsigned');
  writeBundle(first, directory);
  const members = readdirSync(directory);
  expect(members).toHaveLength(12);
  for (const name of members) {
    const bytes = readFileSync(join(directory, name));
    expect(sha(bytes)).toBe(name === 'manifest.json' ? first.digest : first.manifest.files[name]);
    expect(String(bytes)).not.toMatch(/PRIVATE_CANARY|nfc\.household[.~]remove|"remove"|__capabilities|api\.docs\//);
  }

  // Exercise the gated path in memory only, using an editorial delta that needs no approval.
  const snapshot = rows.filter(row => row.operationId === 'nfc.household');
  const ids = payload.operations.map(row => row.id);
  const before = JSON.parse(JSON.stringify(snapshot.map(row => ({ ...row, iam: payload.iam.byOperation[row.id] }))));
  const id = 'nfc.household~read';
  const prior = before.find(row => row.id === id);
  prior.documentation.summary = 'PRIVATE_CANARY';
  const capture = { revision, complete: true, differences: [], rows: snapshot.map(({ id, owner, surfaceId, selector }) =>
    ({ id, owner, surfaceId, selector, assemblies: { configured: { installation: 'mounted' } } })) };
  const review = { sourceSha: revision, beforeSha: stamp.sourceSha, before, beforeIds: ids, afterIds: ids, approvals: [] };
  const { bundle, audit } = await buildRelease({ revision, paths, read: path => files[path] ?? read(path), rows: snapshot },
    capture, review, review.beforeSha, fixed.buildUtc);
  expect(audit.digest).toBe(bundle.digest);
  expect(Object.keys(audit.sources).sort()).toEqual(ids.toSorted());
  expect(audit.sources[id]).toEqual({ source: prior.owner + '/api.contract.yml', surfaceId: prior.surfaceId });
  expect(audit.changes.privateChanges[0].before.documentation.summary).toBe('PRIVATE_CANARY');
  expect(JSON.parse(bundle.files['changes.json'])).toEqual([{ id, kinds: ['editorial'] }]);
  expect(JSON.parse(bundle.files['operations.json']).some(row => 'iam' in row)).toBe(false);
  for (const bytes of Object.values(bundle.files)) expect(String(bytes)).not.toMatch(/PRIVATE_CANARY|__capabilities/);

  // A blocked comparison still has private evidence, never a public digest.
  const { assessBuild } = await import('./compliance.mjs');
  prior.iam.scope = 'foreign';
  const candidate = { revision, paths, read: path => files[path] ?? read(path), rows: snapshot };
  const result = await assessBuild(candidate, { rows: before }, capture, review, review.beforeSha, fixed.buildUtc, { byId: {}, issues: [] });
  expect(result.digest).toBeUndefined();
  expect(result.report.issues).toContain('Missing or blocked change review');
  expect(result.report.byId[id].dimensions).toMatchObject({ compatibility: 'failing', documentation: 'confirmed' });
  expect(result.report.byId['nfc.household~map'].dimensions).toMatchObject({
    compatibility: 'confirmed', documentation: 'confirmed', discoverability: 'confirmed',
  });
  const incomplete = await assessBuild(candidate, { rows: before }, capture, null, review.beforeSha, fixed.buildUtc, { byId: {}, issues: [] });
  expect(incomplete.report.byId[id].dimensions).toMatchObject({ compatibility: 'missing', documentation: 'missing' });
}, 240000);

test('promotes only an independently pinned Architecture preview without a checkout or rebuild', async () => {
  const { load } = await import('js-yaml');
  const workflow = load(readFileSync('.github/workflows/docs-artifact.yml', 'utf8'));
  expect(workflow.on.workflow_run).toEqual({ workflows: ['Architecture'], types: ['completed'], branches: ['main'] });
  const job = workflow.jobs.preview;
  expect(job.if).toContain("conclusion == 'success'");
  expect(job.if).toContain('github.sha == github.event.workflow_run.head_sha');
  expect(job.if).toContain("event == 'push'");
  expect(job.steps.filter(step => step.uses).map(step => step.uses.split('@')[0]))
    .toEqual(['actions/attest-build-provenance', 'actions/upload-artifact']);
  expect(JSON.stringify(job.steps)).toContain('DOCS_PREVIEW_SHA256');
});
