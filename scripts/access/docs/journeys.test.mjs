// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';
import { readContractManifests } from '#composition/access/accessModelSources.mjs';
import { permissionMatrix } from '../permission-matrix.mjs';
import { decisionParity } from '../decision-parity.mjs';
import { registeredRows } from './model.mjs';
import { resolveGuides } from './guides.mjs';
import { project } from './project.mjs';
import { iamGraph } from './iam.mjs';
import { compileDocs } from './compile.mjs';
import { validateStandards } from './standards.mjs';
import { previewPilot } from './pilot.mjs';
import { auditPages, guideTargets } from '../../../tools/scripts/audit-doc-links.mjs';

const read = path => readFileSync(path, 'utf8');
const paths = execFileSync('git', ['ls-files', '-z', '*api.contract.yml', '*/api.docs/*.md',
  '__docs/reference/api/guides/*.md'], { encoding: 'utf8' }).split('\0');
const source = registeredRows(paths, read);
const { rows, guides, files: pilotFiles } = previewPilot(paths, read, source);

test.each(['read', 'map', 'remove'])('the owner explains and withholds household NFC %s', variant => {
  const row = source.find(item => item.id === 'nfc.household~' + variant);
  expect(row.publication).toMatchObject({ visibility: 'withheld', reason: expect.stringMatching(/\S/) });
  expect(row.documentation.summary).toMatch(/assignment/i);
  expect(row.documentation.title).toMatch(/tag/i);
  expect(row.stability).toBe('experimental');
  expect(row.sandbox).toMatchObject({ support: 'example-only', reason: expect.stringMatching(/\S/) });
  if (variant === 'remove') expect(rows.find(item => item.id === row.id)).toEqual(row);
  else expect(rows.find(item => item.id === row.id)).toEqual({ ...row, publication: { visibility: 'published' } });
});

test('a read-only projection omits write inputs, examples and conflicts', () => {
  const [read] = project(rows, ['nfc.household~read']);
  const body = read.http.requestBody.content['application/json'];
  expect(Object.keys(body.schema.properties).sort()).toEqual(['op', 'uid']);
  expect(body.schema.properties.op.const).toBe('read');
  expect(body.schema.additionalProperties).toBe(false);
  expect(Object.keys(body.examples).sort()).toEqual(['detail', 'read']);
  expect(read.http.responses[409]).toBeUndefined();
  expect(JSON.stringify(read)).not.toMatch(/plex:111|"mapped"|"map"|"remove"|STALE_REVISION/);
  expect(source.find(row => row.id === 'nfc.household~map').additionalActions).toEqual(['nfc.household.read']);
});

test('refuses to load synthetic decisions outside tests', () => {
  vi.stubEnv('NODE_ENV', 'production');
  try {
    expect(() => previewPilot(paths, read, source)).toThrow(/disposable test/);
  } finally {
    vi.unstubAllEnvs();
  }
});

test('audits guide IDs, owner paths, operation IDs and fragments against tracked targets', () => {
  const page = '__docs/reference/api/guides/assign-tag.md';
  const missing = ['guide.unknown', 'guide.inspect-tags#missing', 'api.docs/no-note.md#unknown', 'nfc.household~unknown'];
  const audit = auditPages({ pages: [page], exists: path => paths.includes(path),
    guideTargets: guideTargets(paths, read),
    read: path => read(path) + (path === page ? missing.map(name => '\n[broken](' + name + ')').join('') : '') });
  expect(audit.map(issue => issue.target)).toEqual(missing);
});

test("keeps every launch guide executable from its published dependencies", async () => {
  expect(resolveGuides(pilotFiles, rows).find(g => g.id === 'guide.assign-tag').operations.sort()).toEqual(['nfc.household~map','nfc.household~read'])
})

test('compiles the registered NFC preview with only applicable examples and permissions', async () => {
  expect(guides.map(g => g.id)).toEqual(['guide.assign-tag', 'guide.inspect-tags']);
  expect(guides[0].body).toContain('## Check a conflict');
  expect(guides[1].operations).toEqual(['nfc.household~read']);
  const ids = [...new Set(guides.flatMap(g => g.operations))];
  expect(() => project(source, ids)).toThrow(/publication/);
  const operations = project(rows, ids);
  const manifests = readContractManifests();
  const graph = iamGraph(operations, permissionMatrix(manifests), await decisionParity(manifests));
  const payload = JSON.parse(JSON.stringify(compileDocs(operations, graph, guides)));
  await validateStandards(payload);
  const [write, read] = payload.openapi.paths['/api/v1/admin/household/nfc'].post['x-variants'];
  expect(write.requirements.actions).toEqual(['nfc.household.map', 'nfc.household.read']);
  expect(write.responses[409]).toBeDefined();
  expect(write.responses[200].content['application/json'].schema.properties.status.const).toBe('admin');
  expect(write.responses[200].content['application/json'].examples.mapped.value.admin.mapping.contentId).toBe('plex:111');
  expect(read.responses[409]).toBeUndefined();
  expect(read.requirements.actions).toEqual(['nfc.household.read']);
  expect(payload.examples.filter(e => e.location === 'request').map(e => e.name).sort()).toEqual(['detail','map','read']);
  expect(JSON.stringify(payload)).not.toMatch(/nfc\.household[.~]remove|"remove"|x-excluded-variants|x-variant-responses|api\.docs\//);
}, 120000);

function checkRecovery(body) {
  const [assignment, conflict] = body.split('## Check a conflict');
  expect(assignment).toMatch(/403[\s\S]*unchanged[\s\S]*verify both read and\s+assignment permissions/);
  expect(conflict).toMatch(/409[\s\S]*STALE_REVISION[\s\S]*Read the same UID again[\s\S]*stop[\s\S]*confirming the change[\s\S]*revision from that fresh detail response/);
}

test('resolved assignment explains denial and conflict recovery', () => {
  expect(guides[0].operations).toEqual(['nfc.household~map', 'nfc.household~read']);
  checkRecovery(guides[0].body);
});

test('a conflict warning alone fails recovery verification', () => {
  const incomplete = guides[0].body.split('Read the same UID again')[0];
  expect(() => checkRecovery(incomplete)).toThrow();
});
