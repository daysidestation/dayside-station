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
  const { rows, guides } = previewPilot(paths, read, source);
  const { payload } = await compileSelection(rows, guides);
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
}, 120000);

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
