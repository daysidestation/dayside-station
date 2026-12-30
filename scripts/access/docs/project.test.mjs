// @vitest-environment node
import { readFileSync } from 'node:fs';
import yaml from 'js-yaml';
import { expect, test } from 'vitest';
import { normalize } from './model.mjs';
import { project } from './project.mjs';

const owner = '__capabilities/device-dispatch';
const read = 'nfc.household~read';
const map = 'nfc.household~map';
const media = container => container.content['application/json'];
const request = row => media(row.http.requestBody);
const response = row => media(row.http.responses[200]);

function fixture(ids = [read]) {
  const manifest = yaml.load(readFileSync(owner + '/api.contract.yml', 'utf8'));
  manifest.operations = manifest.operations.filter(op => op.operationId === 'nfc.household');
  for (const row of manifest.operations) {
    row.publication = ids.includes(row.operationId + '~' + row.variant)
      ? { visibility: 'published' } : { visibility: 'internal', reason: 'Pending review' };
    row.stability = 'experimental';
    row.sandbox = { support: 'simulated', adapter: 'nfc' };
    row.documentation = { group: 'Devices', resource: 'tags', title: 'Tags', summary: 'Manage tags' };
  }
  // Synthetic owner decision. The legacy flat schema cannot prove ownership
  // of optional fields. Keep the shared request alias, split only the responses.
  const body = request(manifest.operations[0]);
  const { properties } = body.schema;
  const branch = (op, fields) => ({
    type: 'object', required: ['op'], additionalProperties: false,
    properties: { op: { type: 'string', enum: [op] }, ...Object.fromEntries(fields.map(key => [key, properties[key]])) },
  });
  body.schema = { oneOf: [branch('read', ['uid']), branch('map', ['uid', 'revision', 'contentId', 'personId', 'trigger']),
    branch('remove', ['uid', 'revision'])] };
  const responses = manifest.operations[0].http.responses;
  for (const common of Object.values(responses)) common['x-variants'] = ['read', 'map', 'remove'];
  responses[409]['x-variants'] = ['map', 'remove'];
  for (const row of manifest.operations) {
    row.http = { ...row.http, responses: { ...responses, 200: structuredClone(responses[200]) } };
    row.http.responses[200]['x-variants'] = [row.variant];
    if (row.variant === 'read') delete row.http.responses[409];
    else {
      response(row).schema = response(row).schema.anyOf[1];
      delete response(row).examples;
    }
  }
  if (!ids.includes(map)) request(manifest.operations[0]).examples.map.value.contentId = 'PRIVATE_CANARY';
  return normalize([manifest]);
}

const mixedNfc = fixture();
test('keeps private response comparison definitions out of projection', () => {
  const input = fixture();
  for (const row of input) row.responseRefs = { private: 'HIDDEN_DEFINITION' };
  expect(JSON.stringify(project(input, [read]))).not.toContain('HIDDEN_DEFINITION');
});
test('requires explicit exclusions and rejects inconsistent ownership on shared responses', () => {
  const input = fixture();
  const conflict = input[1].http.responses[409];
  input[0].http.responses[409] = conflict;
  conflict['x-excluded-variants'] = ['read'];
  expect(project(input, [read])[0].http.responses).not.toHaveProperty('409');
  for (const invalid of [['unknown'], ['map', 'read'], ['read', 'read'], null]) {
    conflict['x-excluded-variants'] = invalid;
    expect(() => project(input, [read])).toThrow();
  }
  delete input[0].http.responses[409];
  input[0].http.responses[200]['x-variant-responses'] = { unknown: { description: 'bad' } };
  expect(() => project(input, [read])).toThrow();
});

test("drops hidden siblings from shared NFC schemas", async () => {
  expect(JSON.stringify(project(mixedNfc, ['nfc.household~read']))).not.toMatch(/PRIVATE_CANARY|nfc\.household~map|contentId/)
})

test('keeps the protected POST, its read example, success and authentication response', () => {
  const before = structuredClone(mixedNfc);
  const testOnly = { ...mixedNfc[1], id: 'test', operationId: 'test', variant: '', operation: 'GET /test' };
  const rows = project([...mixedNfc, testOnly], [read]);
  expect(rows).toHaveLength(1);
  const [row] = rows;
  expect(row).toMatchObject({ id: read, operation: 'POST /api/v1/admin/household/nfc',
    access: 'protected', action: 'nfc.household.read', selector: { value: 'read' },
    http: { security: [{ session: [] }], responses: { 401: { description: 'Session required' } } } });
  expect(JSON.stringify(row)).not.toContain('x-variants');
  expect(request(row).schema.properties).toEqual({ op: { type: 'string', enum: ['read'] }, uid: { type: 'string' } });
  expect(Object.keys(request(row).examples)).toEqual(['read']);
  expect(response(row).examples.list.value.status).toBe('listed');
  expect(JSON.stringify(row)).not.toMatch(/\b(map|remove)\b/i);
  request(row).examples.read.value.op = 'changed';
  expect(mixedNfc).toEqual(before);
});

test('preserves reviewed prerequisites and isolates schemas even with both selectors approved', () => {
  const rows = fixture([map, read]);
  rows[1].documentation.related = [read];
  const result = project(rows, [map, read]);
  const write = result.find(row => row.id === map);
  expect(write).toMatchObject({ action: 'nfc.household.map', additionalActions: ['nfc.household.read'],
    documentation: { related: [read] } });
  expect(request(write).schema.properties).toHaveProperty('personId');
  expect(request(write).examples.map.value.contentId).toBe('sample:1');
  expect(response(write).examples?.list).toBeUndefined();
  expect(request(result.find(row => row.id === read)).schema.properties).not.toHaveProperty('revision');
});

test('rejects unknown, duplicate, excluded, unresolved and dangling selections', () => {
  for (const ids of [['unknown'], [read, read], [map]]) expect(() => project(mixedNfc, ids)).toThrow();
  for (const change of [{ publication: undefined }, { publication: { visibility: 'pending' } },
    { action: null }, { access: 'unresolved' }, { id: map }, { documentation: { ...mixedNfc[0].documentation, related: [map] } }]) {
    expect(() => project([{ ...mixedNfc[0], ...change }, ...mixedNfc.slice(1)], [read])).toThrow();
  }
});

test('inlines only the selected schema from a local discriminated union', () => {
  const rows = fixture();
  const body = request(rows[0]);
  body.schema = { $defs: { read: { type: 'object', required: ['op'], properties: { op: { const: 'read' } } },
    map: { type: 'object', required: ['op'], properties: { op: { const: 'map' }, PRIVATE_CANARY: {} } } },
    oneOf: [{ $ref: '#/$defs/map' }, { $ref: '#/$defs/read' }] };
  const [row] = project(rows, [read]);
  expect(JSON.stringify(row)).not.toMatch(/PRIVATE_CANARY|\$ref|\$defs/);
  expect(JSON.stringify(request(row).schema)).toContain('"const":"read"');
});

test('blocks inseparable bodies, missing selectors, malformed data and unsafe references', () => {
  for (const schema of [{ type: 'object' }, { $ref: 'external' }, { $ref: '#/$defs/missing' },
    { $ref: '#/$defs/a', $defs: { a: { $ref: '#/$defs/a' } } },
    { oneOf: [{ properties: { op: { const: 'read' } } }, {}] }]) {
    const rows = fixture();
    request(rows[0]).schema = schema;
    expect(() => project(rows, [read])).toThrow();
  }
  for (const change of [row => delete row.selector, row => { row.http.responses = {}; },
    row => { row.documentation.title = { secret: 'PRIVATE_CANARY' }; },
    row => { request(row).schema.properties = { unknown: { type: 'string' } }; },
    row => { response(row).examples.list.value.tags[0].title = 'Bearer PRIVATE_CANARY'; }]) {
    const rows = fixture();
    change(rows[0]);
    expect(() => project(rows, [read])).toThrow();
  }
});

test('keeps private metadata and undeclared nested sample fields outside the projection', () => {
  const rows = fixture();
  const row = rows[0];
  row.notes = row.installation = row.documentation.notes = row.publication.reason = 'PRIVATE_CANARY';
  request(row).schema.oneOf[0].properties.uid.default = 'PRIVATE_CANARY';
  response(row).examples.list.value.tags[0].rawPolicy = 'PRIVATE_CANARY';
  row.http.responses[200].links = { hidden: { operationId: map } };
  const result = project(rows, [read]);
  expect(JSON.stringify(result)).not.toMatch(/PRIVATE_CANARY|nfc\.household~map/);
});

test('rejects the ambiguous legacy flat enum even if all examples look separable', () => {
  const rows = fixture();
  request(rows[0]).schema = { type: 'object', required: ['op'], properties: {
    op: { enum: ['read', 'map'] }, uid: { type: 'string' }, contentId: { type: 'string' },
  } };
  expect(() => project(rows, [read])).toThrow();
});

test('retains conditional availability and channel identity without installation or dispatch data', () => {
  const { http, selector, ...row } = fixture()[0];
  Object.assign(row, { id: 'tags', operationId: 'tags', variant: '', channel: 'cli', operation: 'tags',
    installed: 'when-configured', registeredDispatch: { source: 'PRIVATE_CANARY' } });
  const [result] = project([row], ['tags']);
  expect(result).toMatchObject({ channel: 'cli', operation: 'tags', installed: 'when-configured' });
  expect(result).not.toHaveProperty('registeredDispatch');
});

test('blocks excluded names embedded in public prose, response keys and nested enums', () => {
  for (const change of [
    row => { row.documentation.summary = 'See nfc.household~map'; },
    row => { response(row).examples.map = response(row).examples.list; },
    row => { response(row).schema.anyOf[0].properties.tags.items.properties.kind.enum = ['content', 'map']; },
    row => { row.http.responses[200].description = 'Map a tag'; },
    row => { row.http.responses[200].description = 'https://example.test?a=1&token=PRIVATE_CANARY'; },
    row => { row.selector.value = 'map'; },
    row => { row.http.requestBody.required = false; },
    row => { row.http.security = []; },
  ]) {
    const rows = fixture();
    change(rows[0]);
    expect(() => project(rows, [read])).toThrow();
  }
});

test('rejects shared response branches and samples without an explicit owner', () => {
  const rows = fixture();
  const shared = rows[0].http.responses[200];
  delete shared['x-variants'];
  const body = media(shared);
  body.schema.anyOf.push({ type: 'object', required: ['contentId'], properties: { contentId: { type: 'string' } } });
  body.examples.write = { value: { contentId: 'PRIVATE_CANARY' } };
  // Normalization detaches even identical aliases.
  rows[1].http.responses[200] = structuredClone(shared);
  expect(() => project(rows, [read])).toThrow(/response ownership/i);
  shared['x-variants'] = ['map'];
  expect(() => project(rows, [read])).toThrow(/response ownership/i);
});

test.each([
  'Inspect [details](/docs/http/internal.audit/)',
  'See\ninternal.audit',
  'See\tinternal%2Eaudit',
])('rejects an excluded operation reference in %j', summary => {
  const rows = fixture();
  rows.push({ ...rows[1], id: 'internal.audit', operationId: 'internal.audit', variant: '', operation: 'GET /audit' });
  rows[0].documentation.summary = summary;
  expect(() => project(rows, [read])).toThrow(/excluded operation/i);
});

test('rejects an excluded operation in a multiline response example key', () => {
  const rows = fixture();
  rows.push({ ...rows[1], id: 'internal.audit', operationId: 'internal.audit', variant: '', operation: 'GET /audit' });
  const examples = response(rows[0]).examples;
  examples['See\ninternal.audit'] = examples.list;
  expect(() => project(rows, [read])).toThrow(/excluded operation/i);
});

test.each(['access_token', 'api_key', 'token', 'Refresh-Token'])('rejects a nested sample credential in %s', name => {
  const rows = fixture();
  const body = response(rows[0]);
  body.schema.anyOf[0].properties.tags.items.properties[name] = { type: 'string' };
  body.examples.list.value.tags[0][name] = 'PRIVATE_CANARY';
  expect(() => project(rows, [read])).toThrow(/credential/i);
});
