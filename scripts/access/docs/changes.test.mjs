// @vitest-environment node
import { readFileSync } from 'node:fs';
import yaml from 'js-yaml';
import { expect, test } from 'vitest';
import { normalize } from './model.mjs';
import { compareDocs } from './changes.mjs';

const rows = normalize([yaml.load(readFileSync('__capabilities/device-dispatch/api.contract.yml', 'utf8'))]);
const id = 'nfc.household~read';
const read = rows.find(row => row.id === id);
const before = [{ ...read, scope: 'household' }];
const changed = [{ ...read, scope: 'system' }];
const changedAgain = [{ ...read, scope: 'person' }];
const approval = ({ digest }) => ({ digest, reviewer: 'fixture', acknowledgedAt: '2026-12-28T00:00:00Z' });
const oldAck = approval(compareDocs(before, changed, 'beta', []).privateChanges[0]);

test("invalidates an acknowledgment after a second scope change", async () => {
  expect(compareDocs(before, changedAgain, 'beta', [oldAck]).blocked).toBe(true)
})

test('replays the exact reviewed change across reordered object keys only', () => {
  expect(compareDocs(before, changed, 'beta', []).blocked).toBe(true);
  const reordered = Object.fromEntries(Object.entries(changed[0]).reverse());
  expect(compareDocs(before, [reordered], 'beta', [oldAck]).blocked).toBe(false);
  for (const patch of [{ reviewer: ' ' }, { acknowledgedAt: 'yesterday' }, { acknowledgedAt: '2026-02-31T00:00:00Z' }]) {
    expect(compareDocs(before, changed, 'beta', [{ ...oldAck, ...patch }]).blocked).toBe(true);
  }
  expect(compareDocs(before, [{ ...reordered, effects: ['write'] }], 'beta', [oldAck]).blocked).toBe(true);
});

const body = row => row.http.requestBody.content['application/json'];
test.each([
  ['required-input', row => body(row).schema.required.push('uid')],
  ['narrowing', row => { body(row).schema.properties.uid.minLength = 5; }],
  ['auth', row => { row.http.security = []; }],
  ['effects', row => { row.effects = ['write']; }],
  ['defaults', row => { body(row).schema.properties.uid.default = 'x'; }],
  ['removal', row => { delete row.http.responses[401]; }],
  ['auth', row => { row.additionalActions = ['other']; }],
  ['required-input', row => { row.http.parameters = [{ in: 'query', name: 'limit', required: true }]; }],
])('blocks %s until acknowledged', (kind, mutate) => {
  const after = structuredClone(before);
  mutate(after[0]);
  expect(compareDocs(before, after, 'beta', [])).toMatchObject({
    blocked: true, privateChanges: [{ kinds: expect.arrayContaining([kind]) }],
  });
});

test('distinguishes compatible additions, prose and deprecation from breaks', () => {
  const after = structuredClone(before);
  after[0].http.summary = 'Look up a tag';
  body(after[0]).schema.properties.extra = { type: 'string' };
  after[0].stability = 'deprecated';
  expect(compareDocs(before, after, 'beta', [])).toMatchObject({
    blocked: false, privateChanges: [{ kinds: ['addition', 'deprecation', 'editorial'] }],
  });
  expect(compareDocs([], before, 'beta', []).blocked).toBe(false);
  expect(compareDocs(before, before, 'beta', []).privateChanges).toEqual([]);
  expect(() => compareDocs(before, [...before, ...before], 'beta', [])).toThrow();
  expect(() => compareDocs(before, [], 'preview', [])).toThrow();
});

function reviewed() {
  const row = structuredClone(read);
  row.publication = { visibility: 'published' };
  row.stability = 'deprecated';
  row.sandbox = { support: 'simulated', adapter: 'fixture' };
  row.documentation = { group: 'Devices', resource: 'tags', title: 'Tags', summary: 'Read tags' };
  const schema = body(row).schema;
  schema.properties = { op: { const: 'read' }, uid: schema.properties.uid };
  delete row.http.responses[409];
  for (const response of Object.values(row.http.responses)) response['x-variants'] = ['read'];
  return row;
}

test('recomputes changes from approved projections and withholds hidden samples and review text', () => {
  const hidden = rows.find(row => row.id === 'nfc.household~map');
  const base = [reviewed(), hidden];
  const candidate = structuredClone(base);
  candidate[0].documentation.summary = 'Read a tag';
  body(candidate[0]).examples.map.value.contentId = 'PRIVATE_CANARY';
  candidate[1].action = 'PRIVATE_CANARY';
  const selection = { beforeIds: [id], afterIds: [id] };
  const diff = compareDocs(base, candidate, 'beta', [], selection);
  const records = diff.privateChanges.map(item => ({ ...approval(item), explanation: 'PRIVATE_CANARY' }));
  expect(compareDocs(base, candidate, 'beta', records, selection).publicChanges)
    .toEqual([{ id, kinds: ['editorial'] }]);
  expect(compareDocs(base, candidate, 'beta', records).publicChanges).toEqual([]);
});

test('requires independent withdrawal even with a reviewed removal and omits withdrawn names', () => {
  const selection = { beforeIds: [id] };
  const base = [reviewed()];
  const diff = compareDocs(base, [], 'beta', [], selection);
  expect(diff.privateChanges.map(change => change.kinds)).toEqual([['removal'], ['withdrawal']]);
  const reviews = diff.privateChanges.map(approval);
  expect(compareDocs(base, [], 'beta', reviews.slice(0, 1), selection).blocked).toBe(true);
  expect(compareDocs(base, [], 'beta', reviews, selection)).toMatchObject({ blocked: false, publicChanges: [] });
  expect(compareDocs(base, base, 'beta', [], selection).blocked).toBe(true);
  expect(compareDocs(base, base, 'beta', [], { afterIds: [id] }).blocked).toBe(true);
  expect(compareDocs(base, [{ ...base[0], publication: { visibility: 'internal' } }], 'beta', []).blocked).toBe(true);
});

test('stable removal needs compatible release, elapsed deprecation, explanation and resolved migration', () => {
  const base = [reviewed()];
  const diff = compareDocs(base, [], 'stable', []);
  expect(diff.blocked).toBe(true);
  const record = { ...approval(diff.privateChanges[0]), explanation: 'Retired', migration: 'guide.replace' };
  const policy = { allowBreaking: true, releaseAt: '2026-12-30T00:00:00Z', windowDays: 30,
    deprecatedSince: { [id]: '2026-11-30T00:00:00Z' } };
  const options = { policy, migrationIds: ['guide.replace'] };
  expect(compareDocs(base, [], 'stable', [record], options).blocked).toBe(false);
  for (const patch of [{ allowBreaking: false }, { windowDays: undefined }, { windowDays: 31 }, { deprecatedSince: {} }]) {
    expect(compareDocs(base, [], 'stable', [record], { ...options, policy: { ...policy, ...patch } }).blocked).toBe(true);
  }
  for (const patch of [{ explanation: '' }, { migration: 'guide.missing' }, { migration: undefined }]) {
    expect(compareDocs(base, [], 'stable', [{ ...record, ...patch }], options).blocked).toBe(true);
  }
});

test('does not treat weaker response guarantees as compatible input relaxation', () => {
  const base = structuredClone(before);
  const schema = { type: 'object', required: ['tag'], properties: { tag: { type: 'string', enum: ['tag'] } } };
  base[0].http.responses[200].content['application/json'].schema = schema;
  for (const next of [{ ...schema, required: [] },
    { ...schema, properties: { tag: { type: 'string', enum: ['tag', 'other'] } } }]) {
    const candidate = structuredClone(base);
    candidate[0].http.responses[200].content['application/json'].schema = next;
    expect(compareDocs(base, candidate, 'beta', []).blocked).toBe(true);
  }
});

test('links only resolved migration IDs on approved public breaks', () => {
  const base = [reviewed()];
  const candidate = structuredClone(base);
  candidate[0].action = 'nfc.household.lookup';
  const selection = { beforeIds: [id], afterIds: [id], migrationIds: ['guide.replace'] };
  const change = compareDocs(base, candidate, 'beta', [], selection).privateChanges[0];
  const record = { ...approval(change), migration: 'guide.replace' };
  expect(compareDocs(base, candidate, 'beta', [record], selection).publicChanges)
    .toEqual([{ id, kinds: ['auth'], migration: 'guide.replace' }]);
  const invalid = compareDocs(base, candidate, 'beta', [{ ...record, migration: 'guide.hidden' }], selection);
  expect(invalid.blocked).toBe(true);
  expect(JSON.stringify(invalid.publicChanges)).not.toContain('guide.hidden');
});

test('binding includes phase and detects an added required CLI argument', () => {
  const base = [{ ...read, documentation: { cli: { arguments: [] } } }];
  const after = [{ ...read, documentation: { cli: { arguments: [{ name: 'target', required: true }] } } }];
  const diff = compareDocs(base, after, 'beta', []);
  expect(diff.privateChanges[0].kinds).toContain('required-input');
  expect(compareDocs(base, after, 'stable', []).privateChanges[0].digest).not.toBe(diff.privateChanges[0].digest);
});

test('keeps immutable private evidence and rejects missing review input', () => {
  const candidate = structuredClone(changed);
  const diff = compareDocs(before, candidate, 'beta');
  candidate[0].scope = 'person';
  expect(diff.privateChanges[0].after.scope).toBe('system');
  expect(diff.blocked).toBe(true);
});

test('schema keyword names used as fields cannot conceal stricter constraints', () => {
  const base = structuredClone(before);
  body(base[0]).schema.properties.properties = { type: 'string' };
  const candidate = structuredClone(base);
  body(candidate[0]).schema.properties.properties.minLength = 3;
  expect(compareDocs(base, candidate, 'beta', []).blocked).toBe(true);
});

test('stable deprecation needs an explanation and cannot borrow a beta approval', () => {
  const base = [{ ...read, stability: 'stable' }];
  const after = [{ ...read, stability: 'deprecated' }];
  const change = compareDocs(base, after, 'stable', []).privateChanges[0];
  expect(compareDocs(base, after, 'stable', [approval(change)]).blocked).toBe(true);
  expect(compareDocs(base, after, 'stable', [{ ...approval(change), explanation: 'Replaced' }]).blocked).toBe(false);
  const beta = compareDocs(base, after, 'beta', []).privateChanges[0];
  expect(compareDocs(base, after, 'stable', [{ ...approval(beta), explanation: 'Replaced' }]).blocked).toBe(true);
});

test.each(['definitions', '$defs'])('a referenced %s entry named title cannot hide a projected break', dictionary => {
  const base = [reviewed()];
  const schema = body(base[0]).schema;
  schema[dictionary] = { title: { type: 'string', minLength: 1 } };
  schema.properties.uid = { $ref: '#/' + dictionary + '/title' };
  const candidate = structuredClone(base);
  body(candidate[0]).schema[dictionary].title.minLength = 3;
  const selection = { beforeIds: [id], afterIds: [id] };
  expect(compareDocs(base, candidate, 'beta', []).blocked).toBe(true);
  const diff = compareDocs(base, candidate, 'beta', [], selection);
  expect(diff.publicChanges).toEqual([{ id, kinds: ['narrowing'] }]);
  expect(diff.blocked).toBe(true);
  expect(compareDocs(base, candidate, 'beta', [approval(diff.privateChanges[0])], selection).blocked).toBe(false);
});

test.each([
  [undefined, true], [true, true], [{ type: 'number' }, true], [false, false], [{ type: 'string' }, false],
])('compares a new optional input with prior additionalProperties %j', (additional, blocked) => {
  const base = structuredClone(before);
  const schema = body(base[0]).schema;
  if (additional === undefined) delete schema.additionalProperties;
  else schema.additionalProperties = additional;
  const candidate = structuredClone(base);
  body(candidate[0]).schema.properties.extra = { type: 'string' };
  const diff = compareDocs(base, candidate, 'beta', []);
  expect(diff.blocked).toBe(blocked);
  expect(diff.privateChanges[0].kinds).toEqual([blocked ? 'narrowing' : 'addition']);
});

test('a reference switch records the resolved required input in the private review', () => {
  const base = [reviewed()];
  const schema = body(base[0]).schema;
  body(base[0]).schema = { $ref: '#/definitions/original',
    definitions: { original: schema, requiredUid: { ...schema, required: ['op', 'uid'] } } };
  delete body(base[0]).examples;
  const candidate = structuredClone(base);
  body(candidate[0]).schema.$ref = '#/definitions/requiredUid';
  const diff = compareDocs(base, candidate, 'beta', [], { beforeIds: [id], afterIds: [id] });
  expect(diff.publicChanges).toEqual([{ id, kinds: ['required-input'] }]);
  expect(diff.privateChanges[0]).toMatchObject({ blocked: true, kinds: ['narrowing', 'required-input'] });
});

test('includes a reviewed IAM-only migration without exposing IAM facts or hidden siblings', () => {
  const hidden = rows.find(row => row.id === 'nfc.household~map');
  const base = [{ ...reviewed(), iam: { scope: 'household' } }, { ...hidden, iam: { scope: 'household' } }];
  const candidate = structuredClone(base);
  candidate[0].iam.scope = 'system';
  candidate[1].iam.scope = 'PRIVATE_CANARY';
  const selection = { beforeIds: [id], afterIds: [id], migrationIds: ['guide.replace'] };
  const pending = compareDocs(base, candidate, 'beta', [], selection);
  expect(pending.blocked).toBe(true);
  expect(pending.privateChanges).toHaveLength(2);
  const records = pending.privateChanges.map(change => ({ ...approval(change), migration: 'guide.replace' }));
  const approved = compareDocs(base, candidate, 'beta', records, selection);
  expect(approved.blocked).toBe(false);
  expect(approved.publicChanges).toEqual([{ id, kinds: ['auth'], migration: 'guide.replace' }]);
  candidate[0].iam.scope = 'person';
  expect(compareDocs(base, candidate, 'beta', records, selection).blocked).toBe(true);
});

test('compares referenced response bodies without granting request compatibility', () => {
  const source = yaml.load(readFileSync('__capabilities/iam/api.contract.yml', 'utf8'));
  const pick = () => normalize([source]).find(r => r.id === 'explorer.assumption.issue');
  const after = pick();
  const prior = structuredClone(after);
  delete prior.responseRefs;
  prior.http.responses[403] = { description: 'Refused' };
  expect(compareDocs([prior], [after], 'beta').blocked).toBe(false);
  source.components.responses.IamStatus403.content['application/json'].schema.properties.status.const = 401;
  expect(compareDocs([after], [pick()], 'beta').blocked).toBe(true);
  const unresolved = structuredClone(after);
  delete unresolved.responseRefs;
  expect(compareDocs([prior], [unresolved], 'beta').blocked).toBe(true);
});

test('accepts additional properties only on otherwise unchanged open response allOf', () => {
  const shape = { type: 'object', properties: { id: { type: 'string' } } };
  const list = (schema, request) => {
    const body = { content: { 'application/json': { schema } } };
    return [{ id, http: request ? { requestBody: body } : { responses: { 200: body } } }];
  };
  for (const [patch, request, blocked] of [[{}, false, false], [{ additionalProperties: false }, false, true], [{}, true, true]]) {
    const schema = { allOf: [{ ...shape, ...patch }] };
    const next = structuredClone(schema);
    next.allOf[0].properties.variant = { type: 'string' };
    expect(compareDocs(list(schema, request), list(next, request), 'beta').blocked).toBe(blocked);
  }
});

test('does not widen a closed response or constrain a name declared by another allOf branch', () => {
  const old = { type: 'object', properties: { id: { type: 'string' } } };
  const list = schema => [{ id, http: { responses: { 200: { content: { 'application/json': { schema } } } } } }];
  for (const schema of [
    { allOf: [old], unevaluatedProperties: false },
    { allOf: [old, { type: 'object', properties: { variant: { type: 'string' } } }] },
  ]) {
    const next = structuredClone(schema);
    next.allOf[0].properties.variant = { type: 'integer' };
    expect(compareDocs(list(schema), list(next), 'beta').blocked).toBe(true);
  }
});
