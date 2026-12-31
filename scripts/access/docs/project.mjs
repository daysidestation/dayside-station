import { dispatchReference } from '../../../__capabilities/iam/server/application/dispatchReference.mjs';
import Ajv from 'ajv/dist/2020.js';
import { isDeepStrictEqual } from 'node:util';
import { expandContractManifest } from '#composition/access/contractManifest.mjs';

function check(condition, message = 'Unsafe or ambiguous public contract') {
  if (!condition) throw new Error(message);
}

function entries(value) {
  check(value && Object.getPrototypeOf(value) === Object.prototype);
  return Object.entries(value);
}

function pick(source, names) {
  return Object.fromEntries(entries(source).filter(([key]) => names.includes(key)));
}

function scalar(value) {
  check(value === null || typeof value === 'boolean' || typeof value === 'string' || Number.isFinite(value));
  return value;
}

// Resolve only schema-local definitions. Do not follow arbitrary pointers
// into another operation, an example, or a file outside the reviewed source.
function resolve(schema, root) {
  const seen = new Set();
  while (schema?.$ref !== undefined) {
    check(!seen.has(schema) && typeof schema.$ref === 'string');
    seen.add(schema);
    check(entries(schema).every(([key]) => ['$ref', '$defs', 'definitions'].includes(key)));
    const match = /^#\/(\$defs|definitions)\/([^/]+)$/.exec(schema.$ref);
    check(match, 'Unsupported schema reference');
    const name = match[2].replaceAll('~1', '/').replaceAll('~0', '~');
    const definitions = root[match[1]];
    check(definitions && Object.hasOwn(definitions, name), 'Missing local schema');
    schema = definitions[name];
  }
  return schema;
}

const annotations = ['$defs', 'definitions', 'title', 'description', 'default', 'examples', 'example', '$comment'];
const constraints = ['type', 'required', 'const', 'enum', 'minimum', 'maximum', 'exclusiveMinimum',
  'exclusiveMaximum', 'multipleOf', 'maxLength', 'minLength', 'pattern', 'format', 'uniqueItems',
  'minItems', 'maxItems', 'minProperties', 'maxProperties', 'readOnly', 'writeOnly', 'deprecated'];

// A sample is not proof of field ownership. Require an explicit, disjoint
// selector in each branch and discard the entire shared envelope.
function selectBranch(schema, root, { name, value }) {
  const union = schema.oneOf ? 'oneOf' : 'anyOf';
  const branches = schema[union] ?? [schema];
  const byValue = new Map();
  for (const item of branches) {
    const branch = resolve(item, root);
    check(branch?.type === 'object' && Array.isArray(branch.required) && branch.required.includes(name));
    const field = resolve(branch.properties?.[name], root);
    const key = field?.const ?? (field?.enum?.length === 1 ? field.enum[0] : undefined);
    check(typeof key === 'string' && !byValue.has(key), 'Ambiguous selector');
    byValue.set(key, branch);
  }
  check(byValue.has(value), 'Missing selector branch');
  if (schema[union]) {
    // The runtime catalog also checks a redundant selector at the root.
    // Discard it only when the branches imply exactly the same constraint.
    const outer = Object.fromEntries(entries(schema).filter(([key]) => key !== union && !annotations.includes(key)));
    if (Object.keys(outer).length) check(isDeepStrictEqual(outer, {
      required: [name], properties: { [name]: { enum: [...byValue.keys()] } },
    }), 'Ambiguous selector envelope');
  }
  return byValue.get(value);
}

function schemaFor(root, selector) {
  let remaining = 10000;
  function visit(input, depth = 0) {
    check(--remaining >= 0 && depth < 64, 'Recursive or oversized schema');
    const node = resolve(input, root);
    if (typeof node === 'boolean') return node;
    const child = value => visit(value, depth + 1);
    const result = pick(node, constraints);
    for (const [key, value] of entries(node)) {
      // Field descriptions are owner-written reference prose. project() scans
      // them with the other public strings. Other annotations stay private.
      if (key === 'description') {
        check(typeof value === 'string');
        result.description = value;
        continue;
      }
      if (annotations.includes(key) || key.startsWith('x-')) continue;
      if (key === 'properties') {
        result.properties = Object.fromEntries(entries(value).map(([name, field]) => [name, child(field)]));
      } else if (key === 'items' || key === 'additionalProperties') result[key] = child(value);
      else if (['oneOf', 'anyOf', 'allOf'].includes(key)) result[key] = value.map(child);
      else if (key === 'enum') result.enum = value.map(scalar);
      else if (key === 'type' || key === 'required') check([value].flat().every(item => typeof item === 'string'));
      else {
        check(constraints.includes(key), 'Unsupported schema constraint');
        scalar(value);
      }
    }
    return result;
  }
  return visit(selector ? selectBranch(resolve(root, root), root, selector) : root);
}

// Fields declared beside a union apply to every branch, so a sample may carry
// them as well as the branch's own. Undeclared fields are still dropped.
function declared(branch, shared) {
  if (!branch || !shared) return branch ?? shared;
  const result = { ...shared, ...branch };
  if (shared.items) result.items = declared(branch.items, shared.items);
  if (shared.properties) {
    const own = branch.properties ?? {};
    result.properties = Object.fromEntries(Object.keys({ ...own, ...shared.properties }).map(name => [name,
      declared(Object.hasOwn(own, name) ? own[name] : undefined,
        Object.hasOwn(shared.properties, name) ? shared.properties[name] : undefined)]));
  }
  return result;
}

function exampleFor(value, schema, validator) {
  if (!value || typeof value !== 'object') return scalar(value);
  const branches = schema.anyOf ?? schema.oneOf;
  if (branches) {
    const matches = branches.filter(option => validator.validate(option, value));
    check(matches.length === 1, 'Ambiguous example');
    return exampleFor(value, declared(matches[0], { properties: schema.properties, items: schema.items }), validator);
  }
  if (Array.isArray(value)) {
    check(schema.items);
    return value.map(item => exampleFor(item, schema.items, validator));
  }
  check(schema.properties);
  for (const name of Object.keys(value)) {
    const key = name.replace(/[^a-z0-9]/gi, '').toLowerCase();
    check(!/(?:token|apikey|password|authorization|credential|credentials|secret|privatekey)$/.test(key),
      'Credential in public example');
  }
  return Object.fromEntries(entries(value)
    .filter(([name]) => Object.hasOwn(schema.properties, name))
    .map(([name, item]) => [name, exampleFor(item, schema.properties[name], validator)]));
}

function contentFor(content, validator, selector) {
  check(entries(content).length);
  return Object.fromEntries(entries(content).map(([type, media]) => {
    check(/^[\w.+*-]+\/[\w.+*-]+$/.test(type));
    const schema = schemaFor(media.schema, selector);
    const validate = validator.compile(schema);
    const result = { schema };
    if (media.examples !== undefined) {
      const examples = [];
      for (const [name, sample] of entries(media.examples)) {
        if (selector) {
          check(typeof sample.value?.[selector.name] === 'string', 'Missing example selector');
          if (sample.value[selector.name] !== selector.value) continue;
        }
        const value = exampleFor(sample.value, schema, validator);
        check(validate(value), 'Invalid public example');
        examples.push([name, { value }]);
      }
      if (examples.length) result.examples = Object.fromEntries(examples);
    }
    return [type, result];
  }));
}

function httpFor({ http, selector, variant, documentation, access }, validator, variants) {
  if (access === 'protected') {
    check(http.security?.length && http.security.every(scheme => entries(scheme).length), 'Missing HTTP proof');
  }
  function responsesFor(responses) {
    return Object.fromEntries(entries(responses).flatMap(([status, response]) => {
      if (selector) {
        const owners = response['x-variants'];
        const { 'x-excluded-variants': excluded = [], 'x-variant-responses': overrides = {} } = response;
        check(Array.isArray(owners) && owners.length && Array.isArray(excluded)
          && [...owners, ...excluded].every(name => variants.has(name) && /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(name))
          && new Set([...owners, ...excluded]).size === owners.length + excluded.length
          && (owners.includes(variant) || excluded.includes(variant))
          && entries(overrides).every(([name, item]) => owners.includes(name)
            && typeof item?.description === 'string' && entries(item).every(([key]) => ['description', 'content'].includes(key))),
          'Missing or ambiguous response ownership');
        if (excluded.includes(variant)) return [];
        if (Object.hasOwn(overrides, variant)) response = overrides[variant];
      }
      const result = pick(response, ['description']);
      if (response.content !== undefined) result.content = contentFor(response.content, validator);
      return [[status, result]];
    }));
  }
  const result = pick(http, ['security', 'deprecated']);
  result.summary = documentation.title;
  result.description = documentation.summary;
  result.responses = responsesFor(http.responses);
  if (http.optionalPath) {
    check(!selector);
    result.optionalPath = { ...pick(http.optionalPath, ['operationId', 'description']),
      responses: responsesFor(http.optionalPath.responses) };
  }
  if (http.parameters) result.parameters = http.parameters.map(parameter => {
    const field = pick(parameter, ['name', 'in', 'required']);
    if (parameter.schema !== undefined) {
      field.schema = schemaFor(parameter.schema);
      validator.compile(field.schema);
    } else field.content = contentFor(parameter.content, validator);
    return field;
  });
  if (selector) check(selector.in === 'body' && http.requestBody?.required, 'Unsupported HTTP selector');
  if (http.requestBody) {
    result.requestBody = { ...pick(http.requestBody, ['required']),
      content: contentFor(http.requestBody.content, validator, selector) };
  }
  return result;
}

function publicRow(row, selected, validator, variants) {
  check(row.publication?.visibility === 'published', 'Unreviewed publication');
  check(['public', 'protected', 'refused'].includes(row.access), 'Unresolved access');
  check(row.stability && row.sandbox && row.documentation, 'Missing publication decisions');
  const result = pick(row, ['surfaceId', 'operationId', 'channel', 'operation', 'variant', 'action',
    'additionalActions', 'additionalActionConditions', 'access', 'installed', 'stability']);
  result.publication = { visibility: 'published' };
  result.documentation = pick(row.documentation, ['group', 'resource', 'title', 'summary', 'guide', 'related']);
  const { extension, cli, message } = row.documentation;
  if (extension) result.documentation.extension = pick(extension, ['id', 'description']);
  if (row.channel === 'cli' && cli) {
    result.documentation.cli = {
      arguments: cli.arguments.map(arg => pick(arg, ['name', 'type', 'required'])),
      exits: cli.exits.map(exit => pick(exit, ['code', 'meaning'])),
    };
  }
  if (row.channel === 'ws' && message) {
    if (row.selector) check(row.selector.in === 'payload');
    result.documentation.message = contentFor({ 'application/json': message }, validator, row.selector)['application/json'];
  }
  for (const id of result.documentation.related ?? []) check(selected.has(id), 'Excluded related operation');
  result.sandbox = pick(row.sandbox, ['support', 'adapter', 'reason']);
  if (row.selector !== undefined) result.selector = pick(row.selector, ['in', 'name', 'value']);
  if (row.http !== undefined) result.http = httpFor(row, validator, variants);

  // Reuse the owner contract for nested shape checks. The private wire
  // classification rationale is validated at normalization and stays private.
  const operation = result.access === 'protected' ? result : { ...result, reason: row.reason };
  const { errors } = expandContractManifest({ version: 1, owner: row.owner, permissions: [], operations: [operation] });
  check(!errors.length, 'Malformed public operation');
  check(row.id === row.operationId + (row.variant ? '~' + row.variant : ''), 'Invalid operation identity');
  if (['ws', 'cli', 'job'].includes(row.channel) && row.registeredDispatch) {
    const dispatch = row.registeredDispatch;
    const reference = dispatchReference(row);
    if (reference) {
      result.dispatch = pick(reference, ['input', 'output', 'errors']);
      if (row.channel === 'job') result.dispatch.authority = dispatch.workloadAuthority;
    }
  }
  return structuredClone({ ...result, id: row.id, owner: row.owner });
}

// Inspect keys and values before JSON escaping can join a newline or tab
// escape to the beginning of an otherwise complete operation ID.
function* publicStrings(value) {
  if (typeof value === 'string') yield value;
  else if (Array.isArray(value)) {
    for (const item of value) yield* publicStrings(item);
  } else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      yield key;
      yield* publicStrings(item);
    }
  }
}

export function project(rows, ids) {
  check(Array.isArray(rows) && Array.isArray(ids));
  const selected = new Set(ids);
  const index = new Map(rows.map(row => [row.id, row]));
  check(index.size === rows.length && selected.size === ids.length, 'Duplicate operation');
  const validator = new Ajv({ strict: false, ownProperties: true, validateFormats: false });
  return ids.map(id => {
    check(index.has(id), 'Unknown operation');
    const row = index.get(id);
    const variants = new Set(rows.filter(item => item.operationId === row.operationId).map(item => item.variant));
    const result = publicRow(row, selected, validator, variants);
    const json = JSON.stringify(result);
    check(!/[?&](?:token|api[_-]?key|password|access_token)=/i.test(json), 'Credential in public URL');
    check(!/\b(?:Bearer|Basic)\s+\S+|-----BEGIN [\w ]*PRIVATE KEY|"(?:password|authorization|secret|accessToken|apiKey|rawPolicy|privateNotes|credentials|__proto__|constructor|prototype)"\s*:/i.test(json),
      'Sensitive public content');
    // Match complete operation IDs in prose and links, including URL
    // escapes. Do not treat a common prefix as an operation reference.
    const strings = Array.from(publicStrings(result), text =>
      text.replace(/%([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))));
    for (const text of strings) {
      for (const [token] of text.matchAll(/[A-Za-z0-9][A-Za-z0-9_.~-]*/g)) {
        const reference = token.replace(/\.+$/, '');
        check(!index.has(reference) || selected.has(reference), 'Excluded operation reference');
      }
    }
    for (const sibling of rows) {
      if (sibling.operationId !== row.operationId || sibling.id === id) continue;
      check(row.selector && sibling.selector && row.selector.value !== sibling.selector.value, 'Ambiguous variants');
      if (selected.has(sibling.id)) continue;
      // Response examples, descriptions and enum literals can reference a
      // hidden selector even after the request schema has been separated.
      for (const name of [sibling.variant, sibling.selector.value]) {
        check(typeof name === 'string' && name.length);
        const literal = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const pattern = new RegExp('(?<![a-z0-9])' + literal + '(?![a-z0-9])', 'i');
        check(!strings.some(text => pattern.test(text)), 'Excluded variant reference');
      }
    }
    return result;
  });
}
