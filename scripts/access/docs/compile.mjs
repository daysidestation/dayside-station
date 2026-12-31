import { isDeepStrictEqual } from 'node:util';
import { httpPath, httpSecuritySchemes } from '#composition/access/contractCatalog.mjs';

function check(ok, message) {
  if (!ok) throw new Error(message);
}

const ordered = rows => rows.toSorted((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const distinct = values => values.filter((v, i) => values.findIndex(other => isDeepStrictEqual(v, other)) === i);

function collect(examples, id, location, content) {
  for (const [mediaType, media] of Object.entries(content ?? {})) {
    for (const [name, { value }] of Object.entries(media.examples ?? {})) {
      examples.push({ id, location, mediaType, name, value });
    }
  }
}

// Selectors are disjoint, but two variants can have overlapping response
// schemas. Keep the exact per-variant contracts alongside the shared union.
function mergeContent(items, union) {
  const types = new Set(items.flatMap(item => Object.keys(item.content ?? {})));
  if (!types.size) return {};
  const content = {};
  for (const type of types) {
    const media = items.map(item => item.content?.[type]).filter(Boolean);
    const schemas = distinct(media.map(item => item.schema));
    const examples = media.flatMap((item, i) => Object.entries(item.examples ?? {})
      .map(([key, value]) => [media.length > 1 ? i + '.' + key : key, value]));
    content[type] = { schema: schemas.length === 1 ? schemas[0] : { [union]: schemas } };
    if (examples.length) content[type].examples = Object.fromEntries(examples);
  }
  return { content };
}

function compileHttp({ openapi, examples, iam }, rows) {
  const schemes = httpSecuritySchemes();
  const ids = new Set();
  for (const group of Map.groupBy(rows, row => row.operation).values()) {
    const first = group[0];
    const address = httpPath(first.operation, { refused: first.access === 'refused', unprotected: first.access !== 'protected' });
    check(address && /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|TRACE)$/.test(address.method), 'Unsupported OpenAPI operation');
    const { path, optionalParameter } = address;
    const method = address.method.toLowerCase();
    const { security = [], optionalPath } = first.http;
    const deprecated = group.every(row => row.http.deprecated === true);
    const parameters = [...first.http.parameters ?? []];
    for (const [_, name] of path.matchAll(/\{([^}]+)\}/g)) {
      if (!parameters.some(p => p.in === 'path' && p.name === name)) {
        parameters.push({ in: 'path', name, required: true, schema: { type: 'string' } });
      }
    }
    for (const scheme of security.flatMap(item => Object.keys(item))) {
      check(Object.hasOwn(schemes, scheme), 'Unknown security scheme');
      openapi.components.securitySchemes[scheme] = schemes[scheme];
    }
    for (const row of group) {
      check(row.operationId === first.operationId && isDeepStrictEqual(row.http.security, first.http.security)
        && isDeepStrictEqual(row.http.parameters, first.http.parameters)
        && row.http.requestBody?.required === first.http.requestBody?.required
        && !!row.http.requestBody === !!first.http.requestBody, 'Conflicting shared HTTP operation');
    }
    function emit(route, operationId, fields, alias) {
      const target = openapi.paths[route] ??= {};
      check(!target[method] && !ids.has(operationId), 'Duplicate HTTP operation');
      ids.add(operationId);
      const variants = group.map(row => {
        const { id, selector, access, installed, http, documentation } = row;
        const responses = alias ? optionalPath.responses : http.responses;
        for (const [status, response] of Object.entries(responses)) {
          if (method === 'head') delete response.content;
          collect(examples, id, alias ? operationId + ':' + status : status, response.content);
        }
        const requestBody = method === 'head' ? undefined : http.requestBody;
        if (!alias) {
          collect(examples, id, 'request', requestBody?.content);
          for (const parameter of fields) {
            collect(examples, id, 'parameter:' + parameter.in + ':' + parameter.name, parameter.content);
          }
        }
        return { id, selector, access, installed, deprecated: http.deprecated ?? false,
          title: documentation.title, summary: documentation.summary,
          requirements: iam.byOperation[id], requestBody, responses };
      });
      const statuses = new Set(variants.flatMap(v => Object.keys(v.responses)));
      const responses = Object.fromEntries([...statuses].map(status => {
        const items = variants.map(v => v.responses[status]).filter(Boolean);
        return [status, { description: distinct(items.map(item => item.description)).join('\n\n'), ...mergeContent(items, 'anyOf') }];
      }));
      const op = target[method] = { operationId, summary: distinct(group.map(row => row.http.summary)).join(' / '),
        description: alias ? optionalPath.description : distinct(group.map(row => row.http.description)).join('\n\n'), deprecated,
        security, parameters: fields, responses, 'x-variants': variants };
      if (variants[0].requestBody) op.requestBody = { required: variants[0].requestBody.required,
        ...mergeContent(variants.map(v => v.requestBody), 'oneOf') };
    }
    emit(path, first.operationId, parameters, false);
    if (optionalPath) {
      check(optionalParameter && group.length === 1, 'Invalid optional path');
      emit(path.slice(0, -optionalParameter.length - 3) || '/', optionalPath.operationId,
        parameters.filter(p => p.in !== 'path' || p.name !== optionalParameter), true);
    }
  }
}

function socket({ asyncapi, examples }, row) {
  const { id, operation, dispatch, documentation: { message, title } } = row;
  const [verb, address] = operation.split(' ');
  check(address && message && dispatch, 'Missing socket contract ' + id);
  const key = row.operationId + (row.variant ? '.' + row.variant : '');
  check(!Object.hasOwn(asyncapi.operations, key), 'Duplicate socket key');
  const topic = Object.keys(asyncapi.channels).find(k => asyncapi.channels[k].address === address) ?? key;
  const channel = asyncapi.channels[topic] ??= { address, messages: {} };
  const sample = Object.entries(message.examples ?? {}).map(([name, item]) => ({ name, payload: item.value }));
  collect(examples, id, 'message', { 'application/json': message });
  channel.messages[key] = { name: key, payload: message.schema, examples: sample, contentType: 'application/json' };
  const ref = '#/channels/' + topic;
  asyncapi.operations[key] = { action: verb === 'deliver' ? 'send' : 'receive', summary: title,
    channel: { $ref: ref }, messages: [{ $ref: ref + '/messages/' + key }],
    'x-id': id, 'x-verb': verb, 'x-installed': row.installed, 'x-selector': row.selector,
    'x-input': dispatch.input, 'x-output': dispatch.output, 'x-failures': dispatch.errors };
}

// Inputs are the outputs of project, iamGraph and resolveGuides for the
// same selection. Never join a graph or guide from a broader inventory.
export function compileDocs(rows, graph, guides) {
  const info = { title: 'Dayside Station', version: 'v0', description: 'v0 · Beta · Subject to change. Partial coverage.' };
  const operations = ordered(structuredClone(rows.filter(row => row.channel !== 'spa')
    .map(({ owner, surfaceId, ...operation }) => operation)));
  const ids = new Set(operations.map(r => r.id));
  check(ids.size === operations.length, 'Duplicate operation');
  const payload = {
    openapi: { openapi: '3.1.0', info, paths: {}, components: { securitySchemes: {} } },
    asyncapi: { asyncapi: '3.0.0', info, channels: {}, operations: {} },
    operations, iam: graph, guides: ordered(guides), cli: [], jobs: [], extensions: [], examples: [], search: [], changes: [],
  };
  const protectedIds = new Set(operations.filter(row => row.access === 'protected').map(row => row.id));
  for (const id of Object.keys(graph.byOperation)) check(protectedIds.has(id), 'Excluded IAM operation');
  for (const index of [graph.byResource, graph.byRole, graph.byAction]) {
    for (const node of Object.values(index)) {
      check(node.operations.every(id => protectedIds.has(id)), 'Excluded IAM dependency');
    }
  }
  for (const guide of payload.guides) {
    check(guide.publication === 'published' && guide.operations.every(id => ids.has(id)), 'Excluded guide dependency');
    payload.search.push({ id: guide.id, body: guide.body });
  }
  for (const row of operations) {
    const { id, operation, channel, documentation, installed, dispatch } = row;
    check(['http', 'ws', 'cli', 'job'].includes(channel), 'Unsupported channel ' + channel);
    check(row.publication.visibility === 'published', 'Unpublished operation');
    check(row.access !== 'protected' || graph.byOperation[id]?.actions[0] === row.action, 'Missing IAM ' + id);
    const { title, summary, resource, guide, related, extension, cli } = documentation;
    check(!guide || guides.some(g => g.id === guide && g.operations.includes(id)), 'Missing guide ' + id);
    check(!related || related.every(key => ids.has(key)), 'Excluded related operation');
    payload.search.push({ id, title, summary, resource, operation });
    if (extension) payload.extensions.push({ operationId: id, ...extension });
    if (channel === 'http') {
      if (operation.startsWith('HEAD ')) delete row.http.requestBody;
      continue;
    }
    check(dispatch, 'Missing dispatch reference ' + id);
    if (channel === 'ws') socket(payload, row);
    if (channel === 'cli') {
      check(cli, 'Missing CLI contract ' + id);
      payload.cli.push({ id, operation, installed, ...cli, usage: dispatch.input, output: dispatch.output, errors: dispatch.errors });
    }
    if (channel === 'job') payload.jobs.push({ id, operation, installed, trigger: dispatch.input,
      context: { authority: dispatch.authority }, output: dispatch.output, errors: dispatch.errors });
  }
  compileHttp(payload, operations.filter(row => row.channel === 'http'));
  return JSON.parse(JSON.stringify(payload));
}
