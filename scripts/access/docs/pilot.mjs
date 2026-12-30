// Disposable test input only. No approvals, exemptions or execution adapters.
import { registeredGuides } from './guides.mjs';

const docs = new Set([
  '__docs/reference/api/guides/inspect-tags.md',
  '__docs/reference/api/guides/assign-tag.md',
  '__capabilities/device-dispatch/api.docs/tag-revisions.md',
]);

function requireTest() {
  if (process.env.NODE_ENV !== 'test') throw new Error('NFC pilot requires a disposable test environment');
}

// Simulate the proposed wire documentation on a copy of the installed HTTP
// definition. Discard this fixture once the owner supplies these decisions.
export function pilotHttp(source) {
  requireTest();
  const http = structuredClone(source);
  const media = block => block.content['application/json'];
  const body = media(http.requestBody);
  const { properties } = body.schema;
  const branch = (op, required, fields, extra = {}) => ({
    type: 'object', required: ['op', ...required], additionalProperties: false, ...extra,
    properties: { op: { const: op }, ...Object.fromEntries(fields.map(name => [name, properties[name]])) },
  });
  const keys = ['uid', 'revision'];
  body.schema = {
    required: ['op'], properties: { op: { enum: properties.op.enum } },
    oneOf: [
      branch('read', [], ['uid']),
      branch('map', keys, [...keys, 'contentId', 'personId', 'trigger'], { minProperties: 4, maxProperties: 4 }),
      branch('remove', keys, keys),
    ],
  };
  const uid = '04cc', revision = '355fbbab8e60b13061312c707e54b113';
  body.examples.detail = { value: { op: 'read', uid } };
  body.examples.map.value = { op: 'map', uid, revision, contentId: 'plex:111' };
  for (const response of Object.values(http.responses)) response['x-variants'] = ['read', 'map', 'remove'];
  http.responses[409]['x-variants'] = ['map', 'remove'];
  http.responses[409]['x-excluded-variants'] = ['read'];
  const success = media(http.responses[200]);
  success.examples = {
    list: { value: { status: 'listed', tags: [{ uid, kind: 'unmapped', title: 'Unassigned', editable: true }],
      canMap: true, canRemove: true } },
    detail: { value: { status: 'admin', admin: { uid, state: 'unmapped', revision, mapping: null,
      canMap: true, canRemove: false } } },
  };
  const write = { description: 'The current assignment after the change',
    content: { 'application/json': { schema: success.schema.anyOf[1] } } };
  const assignment = structuredClone(write);
  const mapped = media(assignment);
  mapped.schema.properties.admin.properties.mapping.properties = { contentId: { type: 'string' } };
  mapped.examples = { mapped: { value: { status: 'admin', admin: {
    uid, state: 'mapped', revision: '6b4a2cc3a4481e4494c3c0306ae0c235',
    mapping: { contentId: 'plex:111' }, canMap: true, canRemove: true,
  } } } };
  http.responses[200]['x-variant-responses'] = { map: assignment, remove: write };
  return http;
}

export function previewPilot(paths, read, sourceRows) {
  requireTest();
  const rows = sourceRows.map(row => {
    if (row.owner !== '__capabilities/device-dispatch' ||
        !['nfc.household~map', 'nfc.household~read'].includes(row.id)) return row;
    if (row.publication) throw new Error('Unexpected NFC pilot classification');
    const write = row.variant === 'map';
    return { ...row, http: pilotHttp(row.http), publication: { visibility: 'published' },
      stability: 'experimental', sandbox: { support: 'example-only', reason: 'Interactive household NFC is unavailable.' },
      documentation: { group: 'Household', resource: 'nfc.tags',
        title: write ? 'Assign an NFC tag' : 'Inspect NFC tags',
        summary: write ? 'Replace one editable assignment using the revision from a fresh read.'
          : 'List household tags or read one assignment and its current revision.',
        guide: write ? 'guide.assign-tag' : 'guide.inspect-tags',
        related: write ? ['nfc.household~read'] : [] } };
  });
  const files = Object.fromEntries([...docs].map(path => [path,
    read(path).replace(/^publication: withheld$/m, 'publication: published')]));
  const guides = registeredGuides(paths, path => files[path] ?? read(path), rows);
  return { rows, guides, files };
}
