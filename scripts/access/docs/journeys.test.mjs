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
import { NfcTagManager } from '../../../__capabilities/device-dispatch/server/application/NfcTagManager.mjs';
import { build, sampleNfcHousehold } from '../../../tests/isolated/composition/phoneNfcFixtures.mjs';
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

test('the read-only rendered payload carries no assigned content sample', async () => {
  const operations = project(rows, ['nfc.household~read']);
  const manifests = readContractManifests();
  const graph = iamGraph(operations, permissionMatrix(manifests), await decisionParity(manifests));
  const payload = compileDocs(operations, graph, guides.filter(guide => guide.id === 'guide.inspect-tags'));
  expect(JSON.stringify(payload)).not.toContain('plex:111');
}, 120000);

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

// Every field the service returns, checked against the documented schema and examples.
const admin = { householdId: 'home', canRead: true, canMap: true, canRemove: true };
function service(tags = {}) {
  const { repo } = build({ files: { 'triggers/bindings/nfc/books': {}, 'triggers/bindings/nfc/stickers': {}, ...tags } });
  return new NfcTagManager({ tags: repo, householdId: 'home', ...sampleNfcHousehold() });
}
const reply = async (manager, command, context = admin) =>
  JSON.parse(JSON.stringify(await manager.handle(context, command)));
function undeclared(value, schema, path = '$') {
  if (Array.isArray(value)) return value.flatMap(item => undeclared(item, schema.items, path + '[]'));
  if (!value || typeof value !== 'object') return [];
  if (!schema?.properties) return [path];
  return Object.entries(value).flatMap(([key, item]) => Object.hasOwn(schema.properties, key)
    ? undeclared(item, schema.properties[key], path + '.' + key) : [path + '.' + key]);
}
// Assignment relates to inspection, so the two are selected together.
const operation = variant => project(rows, ['nfc.household~read', 'nfc.household~map'])
  .find(row => row.variant === variant).http;
const okOf = variant => operation(variant).responses[200].content['application/json'];
const inputOf = (variant, name) => operation(variant).requestBody.content['application/json'].examples[name].value;

test('documented examples are the complete service replies', async () => {
  const manager = service();
  const examples = okOf('read').examples;
  expect(await reply(manager, inputOf('read', 'read'))).toStrictEqual(examples.list.value);
  expect(await reply(manager, inputOf('read', 'detail'))).toStrictEqual(examples.detail.value);
  expect(await reply(manager, inputOf('map', 'map'))).toStrictEqual(okOf('map').examples.mapped.value);
});

test.each([
  ['content', { plex: 111 }, admin],
  ['person', { school_learner: 'sample-person' }, admin],
  ['trigger', { phone_action: true, action: 'clear', target: 'screen-1' }, admin],
  ['protected trigger', { action: 'scene', scene: 'sample' }, admin],
  ['ambience without write access', { phone_action: true, action: 'ambience', target: 'sample-room', level: 'ambient' },
    { ...admin, canMap: false }],
])('the schema declares every field of a %s reply', async (_, tag, context) => {
  const manager = service({ 'triggers/bindings/nfc/unsorted': { '04cc': tag } });
  // Fields declared beside the union extend both branches.
  const { anyOf, properties } = okOf('read').schema;
  const [list, detail] = anyOf.map(branch => ({ properties: { ...branch.properties, ...properties } }));
  const listed = await reply(manager, { op: 'read' }, context);
  const shown = await reply(manager, { op: 'read', uid: '04cc' }, context);
  expect(undeclared(listed, list)).toEqual([]);
  expect(undeclared(shown, detail)).toEqual([]);
  for (const [value, schema] of [[listed.tags[0], list.properties.tags.items], [shown.admin, detail.properties.admin]]) {
    expect(Object.keys(value)).toEqual(expect.arrayContaining(schema.required));
  }
});
