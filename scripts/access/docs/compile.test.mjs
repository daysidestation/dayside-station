// @vitest-environment node
import { beforeAll, expect, test } from 'vitest';
import Ajv from 'ajv/dist/2020.js';
import yaml from 'js-yaml';
import { readContractManifests } from '#composition/access/accessModelSources.mjs';
import { permissionMatrix } from '../permission-matrix.mjs';
import { decisionParity } from '../decision-parity.mjs';
import { project } from './project.mjs';
import { iamGraph } from './iam.mjs';
import { resolveGuides } from './guides.mjs';
import { compileDocs } from './compile.mjs';
import { validateStandards } from './standards.mjs';

const manifests = readContractManifests();
const rows = manifests.flatMap(({ owner, operations }) => operations.map(row => ({
  ...row, owner, id: row.operationId + (row.variant ? '~' + row.variant : ''),
})));
const json = value => JSON.parse(JSON.stringify(value));
const read = 'nfc.household~read';
const map = 'nfc.household~map';
function reviewed(id, documentation = {}) {
  return { ...structuredClone(rows.find(row => row.id === id)), publication: { visibility: 'published' },
    stability: 'experimental', sandbox: { support: 'simulated', adapter: 'fixture' },
    documentation: { group: 'Devices', resource: 'tags', title: id, summary: 'Check a sample', ...documentation } };
}
const nfc = [read, map].map(id => {
  const row = reviewed(id, { guide: 'guide.tags' });
  const media = row.http.requestBody.content['application/json'];
  const fields = id === read ? ['op'] : ['op', 'uid', 'revision', 'contentId'];
  media.schema.required = fields;
  media.schema.properties = Object.fromEntries(fields.map(field =>
    [field, field === 'op' ? { const: row.variant } : media.schema.properties[field]]));
  if (id === read) delete row.http.responses[409];
  else {
    const success = row.http.responses[200].content['application/json'];
    success.schema = success.schema.anyOf.at(-1);
    delete success.examples;
  }
  for (const response of Object.values(row.http.responses)) response['x-variants'] = [row.variant];
  return row;
});
const bothNfc = project(nfc, [read, map]);
function guideFor(operations) {
  return resolveGuides({ 'guides/tag.md': '---\n' + yaml.dump({
    id: 'guide.tags', audience: 'self-hoster', publication: 'published', operations: operations.map(r => r.id), related: [],
  }) + '---\n# Inspect tags' }, operations);
}
const guides = guideFor(bothNfc);
let graph, graphFor;
beforeAll(async () => {
  const matrix = json(permissionMatrix(manifests));
  const parity = json(await decisionParity(manifests));
  graphFor = selected => iamGraph(selected, matrix, parity);
  graph = graphFor(bothNfc);
}, 120000);

test("emits one POST with distinct variant requirements", async () => {
  expect(compileDocs(bothNfc, graph, guides).openapi.paths['/api/v1/admin/household/nfc'].post['x-variants'].map(v => v.id)).toEqual(['nfc.household~map','nfc.household~read'])
})

test('validates the shared route, errors and every synthetic example after JSON round trip', async () => {
  const payload = json(compileDocs(bothNfc, graph, guides));
  expect(Object.keys(payload).sort()).toEqual(['asyncapi','changes','cli','examples','extensions','guides','iam','jobs','openapi','operations','search']);
  await validateStandards(payload);
  const post = payload.openapi.paths['/api/v1/admin/household/nfc'].post;
  expect(post.security).toEqual([{ session: [] }]);
  expect(payload.openapi.components.securitySchemes.session.scheme).toBe('bearer');
  const [write, list] = post['x-variants'];
  expect(write.requirements.actions).toEqual(['nfc.household.map', 'nfc.household.read']);
  expect(list.requirements.actions).toEqual(['nfc.household.read']);
  expect(list.responses).not.toHaveProperty('409');
  expect(Object.keys(post.responses)).toMatchInlineSnapshot(`
    [
      "200",
      "400",
      "401",
      "403",
      "409",
      "503",
    ]
  `);
  expect(payload.operations.map(r => r.id)).toEqual([map, read]);
  expect(payload.iam).toEqual(json(graph));
  expect(payload.guides).toEqual(guides);
  expect(payload.search.map(item => item.id)).toEqual(expect.arrayContaining([map, read, 'guide.tags']));
  const validator = new Ajv({ strict: false });
  expect(payload.examples.length).toBeGreaterThan(6);
  for (const { id, location, mediaType, value } of payload.examples) {
    const variant = post['x-variants'].find(v => v.id === id);
    for (const op of [variant, post]) {
      const container = location === 'request' ? op.requestBody : op.responses[location];
      expect(validator.validate(container.content[mediaType].schema, value)).toBe(true);
    }
  }
  expect(validator.validate(post.requestBody.content['application/json'].schema, { op: 'map' })).toBe(false);
  post.responses = {};
  await expect(validateStandards(payload)).rejects.toThrow(/OpenAPI/);
  post.responses = { 200: { description: 42 } };
  await expect(validateStandards(payload)).rejects.toThrow(/OpenAPI/);
});

test('compiles reviewed dispatch references, omitting sources, unreviewed fields and SPA inventory', async () => {
  const selected = [
    reviewed('socket.subscribe.gaming', { message: {
      schema: { type: 'object', required: ['type', 'action', 'topic'], properties: {
        type: { const: 'bus_command' }, action: { const: 'subscribe' }, topic: { const: 'gaming' },
      } },
      examples: { sample: { value: { type: 'bus_command', action: 'subscribe', topic: 'gaming' } } },
    } }),
    reviewed('socket.deliver.gaming', { message: {
      schema: { type: 'object', required: ['topic', 'timestamp'], properties: {
        topic: { const: 'gaming' }, timestamp: { type: 'integer' },
      } },
      examples: { sample: { value: { topic: 'gaming', timestamp: 1700000000000 } } },
    } }),
    reviewed('cli.concierge.transcript', { cli: { arguments: [{ name: 'ID', required: true, type: 'string' }],
      exits: [{ code: 0, meaning: 'Success' }, { code: 1, meaning: 'Failure' }] } }),
    reviewed('job.ambient-tv', { extension: { id: 'fixture.tick', description: 'Handle a sample tick' } }),
  ];
  selected[2].registeredDispatch.source = 'tools/PRIVATE_CANARY.mjs';
  selected[2].documentation.cli.arguments[0].privateNotes = 'PRIVATE_CANARY';
  selected[3].documentation.extension.privateNotes = 'PRIVATE_CANARY';
  selected[3].installed = 'when-configured';
  const projected = project(selected, selected.map(r => r.id));
  expect(JSON.stringify(projected)).not.toContain('PRIVATE_CANARY');
  const payload = json(compileDocs([...projected, { channel: 'spa', id: 'PRIVATE_CANARY' }], graphFor(projected), []));
  expect(JSON.stringify(payload)).not.toMatch(/PRIVATE_CANARY|__backend|__capabilities/);
  await validateStandards(payload);
  const { asyncapi, cli, jobs, extensions } = payload;
  expect([cli[0].arguments, cli[0].exits, jobs[0].trigger, jobs[0].context, extensions]).toMatchInlineSnapshot(`
    [
      [
        {
          "name": "ID",
          "required": true,
          "type": "string",
        },
      ],
      [
        {
          "code": 0,
          "meaning": "Success",
        },
        {
          "code": 1,
          "meaning": "Failure",
        },
      ],
      "Ambient TV tick and schedule callback for ambient-tv. Bind the actual job ID to one principalId, ownerId, personId, revision and credential",
      {
        "authority": "ambient",
      },
      [
        {
          "description": "Handle a sample tick",
          "id": "fixture.tick",
          "operationId": "job.ambient-tv",
        },
      ],
    ]
  `);
  expect([cli[0].id, jobs[0].id]).toEqual(['cli.concierge.transcript', 'job.ambient-tv']);
  expect(jobs[0].installed).toBe('when-configured');
  expect(Object.values(asyncapi.operations).map(op => [op.action, op['x-id'], op['x-failures']])).toMatchInlineSnapshot(`
    [
      [
        "send",
        "socket.deliver.gaming",
        "No delivery for replay, stale policy revision or wrong household",
      ],
      [
        "receive",
        "socket.subscribe.gaming",
        "Unavailable topic omitted from acknowledgement. Stale identity closes with 1008",
      ],
    ]
  `);
  expect(Object.values(asyncapi.channels)[0].address).toBe('gaming');
  expect(payload.examples).toHaveLength(2);
  for (const message of Object.values(Object.values(asyncapi.channels)[0].messages)) {
    expect(new Ajv().validate(message.payload, message.examples[0].payload)).toBe(true);
  }
  Object.values(asyncapi.operations)[0].action = 'invalid';
  await expect(validateStandards(payload)).rejects.toThrow(/AsyncAPI/);
  selected[0].documentation.message.examples.sample.value.topic = 'wrong';
  expect(() => project(selected, [selected[0].id])).toThrow(/example/);
});

test('preserves aliases and bodyless HEAD, rejects unknown channels and incomplete joins', async () => {
  const row = { ...reviewed(read), id: 'ping', operationId: 'ping', variant: '', operation: 'HEAD /ping{/:id}',
    action: null, reason: 'Fixture', access: 'public', http: { responses: { 200: { description: 'OK',
      content: { 'text/plain': { schema: { type: 'string' }, examples: { ok: { value: 'OK' } } } } } },
      optionalPath: { operationId: 'ping.default', description: 'Default', responses: { 404: { description: 'Missing' } } } } };
  delete row.selector;
  const projected = project([row], ['ping']);
  const payload = compileDocs(projected, graphFor([]), []);
  await validateStandards(payload);
  expect(payload.openapi.paths['/ping/{id}'].head.responses[200]).toEqual({ description: 'OK' });
  expect(payload.openapi.paths['/ping'].head.operationId).toBe('ping.default');
  expect(JSON.stringify(payload)).not.toContain('text/plain');
  expect(() => compileDocs([{ ...row, channel: 'unknown' }], graphFor([]), [])).toThrow(/channel/);
  expect(() => compileDocs(bothNfc, graphFor([]), guides)).toThrow(/IAM/);
  expect(() => compileDocs([bothNfc[0]], graph, guides)).toThrow();
});

test('keeps excluded variants out of every surface', () => {
  const mixed = structuredClone(nfc);
  mixed[1].publication = { visibility: 'internal', reason: 'PRIVATE_CANARY' };
  mixed[0].http.requestBody.content['application/json'].examples.map.value.contentId = 'PRIVATE_CANARY';
  const projected = project(mixed, [read]);
  expect(JSON.stringify(compileDocs(projected, graphFor(projected), guideFor(projected))))
    .not.toMatch(/PRIVATE_CANARY|contentId|nfc\.household~map/);
});

test('distinguishes same-named parameter examples per variant after serialization', () => {
  const fixture = structuredClone(nfc);
  for (const { http } of fixture) {
    http.parameters = [['query', 'limit', 5], ['header', 'X-Count', 8]].map(([location, name, value]) => ({
      in: location, name, content: { 'application/json': {
        schema: { type: 'integer' }, examples: { sample: { value } },
      } },
    }));
  }
  const payload = json(compileDocs(project(fixture, [read, map]), graph, guides));
  const samples = payload.examples.filter(item => item.location.startsWith('parameter:'));
  expect(samples).toEqual([map, read].flatMap(id => [
    { id, location: 'parameter:query:limit', mediaType: 'application/json', name: 'sample', value: 5 },
    { id, location: 'parameter:header:X-Count', mediaType: 'application/json', name: 'sample', value: 8 },
  ]));
});

test('deprecates the shared route only when every variant is deprecated', () => {
  const fixture = structuredClone(nfc);
  const route = () => json(compileDocs(project(fixture, [read, map]), graph, guides))
    .openapi.paths['/api/v1/admin/household/nfc'].post;
  fixture.find(row => row.id === map).http.deprecated = true;
  const mixed = route();
  expect(mixed.deprecated).toBe(false);
  expect(mixed['x-variants'].map(v => [v.id, v.deprecated])).toEqual([[map, true], [read, false]]);
  fixture.find(row => row.id === read).http.deprecated = true;
  expect(route().deprecated).toBe(true);
});
