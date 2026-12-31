// @vitest-environment node
import { expect, test } from 'vitest';
import yaml from 'js-yaml';
import Ajv from 'ajv/dist/2020.js';
import { checkout } from './build.mjs';
import { normalize, regressions } from './model.mjs';

const defaults = {
  surfaceId: 'tools', channel: 'http', variant: '', action: null, access: 'public',
  reason: 'Public tools', http: { responses: { 200: { description: 'Count' } } },
};
const manifest = owner => ({
  version: 1, owner, permissions: [], operations: [],
  operationGroups: [{ defaults, methods: ['GET', 'HEAD'], paths: [{ id: 'a', path: '/a' }] }],
});

test('includes both boundaries and all variants for one owner', () => {
  const tools = manifest('tools');
  tools.operations.push(
    { ...defaults, operation: 'POST /b', operationId: 'b', variant: 'read', selector: { in: 'body', name: 'op', value: 'read' } },
    { ...defaults, operation: 'GET /c', operationId: 'c' },
  );
  const other = manifest('frontend');
  other.operationGroups[0].paths = [{ id: 'ab', path: '/ab' }];
  const rows = normalize([tools, other]);
  expect(select(rows, 'tools', 'a', 'b').map(r => r.id).sort()).toEqual(['a.get', 'a.head', 'b~read']);
  expect(() => select(rows, 'tools', 'x', 'z')).toThrow(/empty/i);
  expect(() => check(rows)).toThrow(/a.get.*publication/);
});

test('rejects partial bounds', () => {
  expect(() => bounds({ DOC_OWNER: 'tools' })).toThrow(/DOC_LAST/);
});

function completeRow() {
  return {
    ...normalize([manifest('tools')])[0],
    publication: { visibility: 'internal', reason: 'Used only by the toolbar.' },
    stability: 'experimental', sandbox: { support: 'example-only', reason: 'The toolbar needs a browser.' },
    documentation: { resource: 'tools', group: 'Tools', title: 'Count tools', summary: 'Count available tools.' },
    http: { responses: { 200: { content: { 'application/json': {
      schema: { type: 'integer' }, examples: { count: { value: 2 } },
    } } } } },
  };
}

test('rejects a singular path example outside the parameter schema', () => {
  const row = completeRow();
  row.http.parameters = [{ in: 'path', name: 'id', schema: { pattern: '^[a-f0-9]{32}$' }, example: 'bad' }];
  expect(() => check([row])).toThrow(/example/);
  row.http.parameters[0].example = 'a'.repeat(32);
  expect(() => check([row])).not.toThrow();
});

test('validates component references in the declaring owner only', () => {
  const row = completeRow();
  const media = row.http.responses[200].content['application/json'];
  media.schema = { $ref: '#/components/schemas/Count' };
  const schemas = new Map([
    ['tools', { Count: { type: 'integer' } }],
    ['frontend', { Count: { type: 'string' } }],
  ]);
  expect(() => check([row], schemas)).not.toThrow();
  expect(() => check([{ ...row, owner: 'frontend' }], schemas)).toThrow(/count/);
  media.examples.count.value = 'two';
  expect(() => check([row], schemas)).toThrow(/count/);
});

test('rejects placeholder copy and incompatible examples', () => {
  const row = completeRow();
  row.documentation.summary = 'TODO';
  expect(() => check([row])).toThrow(/summary/);
  row.http.responses[200].content['application/json'].examples.count.value = 'two';
  row.documentation.summary = 'Count available tools.';
  expect(() => check([row])).toThrow(/count/);
  row.http.responses[200].content['application/json'].examples.count.value = 2;
  expect(() => check([row])).not.toThrow();
  delete row.publication.reason;
  expect(() => check([row])).toThrow(/publication.reason/);
});

function bounds(env) {
  const values = [env.DOC_OWNER, env.DOC_FIRST, env.DOC_LAST];
  if (values.every(value => value === undefined)) return null;
  if (values.some(value => !value?.trim())) throw new Error('Set DOC_OWNER, DOC_FIRST and DOC_LAST together');
  return values;
}

function select(rows, owner, first, last) {
  const selected = rows.filter(row => row.owner === owner && first <= row.operationId && row.operationId <= last);
  if (!selected.length) throw new Error('Empty range for ' + owner);
  return selected;
}

const validator = new Ajv({ strict: false, ownProperties: true, validateFormats: false });
// Thousands of rows repeat the same few schemas; compile each owner's once.
const compiled = new WeakMap();
const byText = new Map();

function validates(item, schemas, owner, value) {
  if (typeof item.schema !== 'object') return validator.validate(item.schema, value);
  let cache = compiled.get(item.schema);
  if (!cache) compiled.set(item.schema, cache = new Map());
  let validate = cache.get(owner);
  if (!validate) {
    const text = JSON.stringify(item.schema);
    const key = (schemas && text.includes('"$ref"') ? owner : '') + text;
    validate = byText.get(key);
    if (!validate) {
      const schema = schemas ? { ...item.schema, components: { schemas } } : item.schema;
      validate = validator.compile(schema);
      validator.removeSchema(schema);
      byText.set(key, validate);
    }
    cache.set(owner, validate);
  }
  return validate(value);
}

function check(rows, ownerSchemas = new Map()) {
  const errors = regressions(rows, []).map(({ id, dimension }) => id + ': missing ' + dimension);
  for (const row of rows) {
    const { id, publication, sandbox, documentation, http } = row;
    const copy = {};
    if (documentation) {
      for (const field of ['resource', 'group', 'title', 'summary']) copy[field] = documentation[field];
    }
    if (publication && publication.visibility !== 'published') copy['publication.reason'] = publication?.reason;
    if (['unavailable', 'example-only'].includes(sandbox?.support)) copy['sandbox.reason'] = sandbox.reason;
    for (const [field, value] of Object.entries(copy)) {
      if (!value?.trim() || /\b(?:todo|tbd|fixme|placeholder|unresolved)\b/i.test(value) || value.trim() === row.operationId) {
        errors.push(id + ': invalid ' + field);
      }
    }

    const responses = [...Object.values(http?.responses ?? {}), ...Object.values(http?.optionalPath?.responses ?? {})]
      .map(response => row.responseRefs?.[response.$ref] ?? response);
    const parts = [http?.requestBody, ...(http?.parameters ?? []), ...responses];
    const media = [documentation?.message, ...parts.flatMap(part => [part, ...Object.values(part?.content ?? {})])];
    for (const item of media) {
      const examples = Object.entries(item?.examples ?? {});
      if (item && Object.hasOwn(item, 'example')) examples.push([item.name ?? 'example', { value: item.example }]);
      for (const [name, sample] of examples) {
        try {
          if (!Object.hasOwn(sample, 'value') || !validates(item, ownerSchemas.get(row.owner), row.owner, sample.value)) {
            errors.push(id + ': invalid example ' + name);
          }
        } catch (error) {
          errors.push(id + ': example ' + name + ': ' + error.message);
        }
      }
    }
  }
  if (errors.length) throw new Error(errors.join('\n'));
}

test('checks completed declarations or the entire requested range', () => {
  const range = bounds(process.env);
  const { rows, read } = checkout();
  const selected = range ? select(rows, ...range) : rows.filter(row => !regressions([row], []).length);
  if (range) console.log(selected.length + ' expanded IDs: ' + selected.map(row => row.id).join(', '));
  // An owner may reference a schema another owner declares (life uses lifelog's),
  // as the contract compiler allows. The owner's own names win.
  const declared = new Map([...new Set(rows.map(row => row.owner))]
    .map(owner => [owner, yaml.load(read(owner + '/api.contract.yml')).components?.schemas]));
  const shared = Object.assign({}, ...declared.values());
  const ownerSchemas = new Map([...declared].map(([owner, schemas]) => [owner, { ...shared, ...schemas }]));
  check(selected, ownerSchemas);
}, 180000);
