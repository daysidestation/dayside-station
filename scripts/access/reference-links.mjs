// Exercise the same Admin read model, link selection and example loader as the UI.
// This union check never grants access or asserts visibility for a specific viewer.
import { inventoryRevision } from './preflight/provenance.mjs';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { createAccessModel } from '../../__capabilities/iam/server/public.mjs';
import { adminPrerequisites, readContractManifests } from '#composition/access/accessModelSources.mjs';
import { operationKey } from '#composition/access/operationInventory.mjs';
import { publishedHttp } from '#composition/access/catalogEvidence.mjs';
import { httpPath } from '#composition/access/contractCatalog.mjs';
import { compileInventory, lacksBodyExample } from './check-api-contracts.mjs';
import { explorerDestination, operationsOf } from '../../frontend/src/modules/Admin/Explorer/operations.mjs';
import { requestExample, resolveReference, schemaValidator } from '../../frontend/src/modules/Admin/Explorer/schema.mjs';
import { mapTo, readMapLocation } from '../../frontend/src/modules/Admin/Access/actionMapLinks.js';
import { API_TYPES } from '../../frontend/src/modules/Admin/Access/accessLinks.js';

const idOf = row => row.operationId + (row.variant ? '~' + row.variant : '');

export function referenceLinks(inventory, compiled, manifests) {
  const issues = [];
  const report = (id, code) => issues.push({ id, code });
  const model = createAccessModel({ manifests, alsoNeeds: adminPrerequisites() });
  const permissions = new Map(model.permissionTree().permissions.map(p => [p.id, p]));
  const admin = new Map();
  for (const channel of ['http', 'ws', 'cli', 'job', 'spa']) {
    let offset = 0;
    do {
      const { items, total } = model.operationTree({ channel, rows: true, offset });
      for (const row of items) {
        if (admin.has(row.id)) report(row.id, 'duplicate-admin');
        admin.set(row.id, row);
      }
      offset += items.length;
      if (offset >= total) break;
      if (!items.length) throw Error('Incomplete operation tree');
    } while (true);
  }
  const mounted = new Map();
  for (const row of inventory.rows) {
    const key = operationKey(row);
    if (mounted.has(key)) report(key, 'duplicate-mount');
    mounted.set(key, row);
  }
  const document = compiled.openApi;
  const validate = schemaValidator(document);
  const { byId } = operationsOf(document);
  const published = new Map();
  for (const row of publishedHttp(document)) {
    const id = idOf(row);
    if (published.has(id)) report(id, 'duplicate-publication');
    published.set(id, row);
  }
  const aliases = new Map(manifests.flatMap(m => m.operations.filter(o => o.http?.optionalPath)
    .map(o => [idOf(o), o.http.optionalPath.operationId])));
  const rows = compiled.operations.map(op => {
    const id = idOf(op);
    const fail = code => report(id, code);
    const entry = admin.get(id);
    const mount = mounted.get(operationKey(op));
    mounted.delete(operationKey(op));
    admin.delete(id);
    if (!mount || mount.owner !== op.owner) fail('mount');
    if (!entry || ['surfaceId', 'channel', 'operation', 'access', 'action', 'owner', 'variant']
      .some(field => op[field] !== entry[field]) || entry.installed !== (op.installed ?? 'required')
      || !isDeepStrictEqual(entry.selector, op.selector)) {
      fail('admin-reference');
      return { id };
    }
    const { channel, access, action, operation, owner, surfaceId, variant, installed, dispatch, reason } = entry;
    const permission = access === 'protected' ? permissions.get(action) : null;
    if (access === 'protected') {
      if (!permission || permission.scope !== op.scope || !permission.conditions?.callerKinds?.length
          || !permission.conditions?.proof?.length) fail('permission');
      if (op.additionalActions?.some(required => !entry.alsoNeeds?.includes(required) || !permissions.has(required))
        || entry.alsoNeeds?.some(required => !permissions.has(required))
        || !isDeepStrictEqual(entry.additionalActionConditions, op.additionalActionConditions)) fail('prerequisite');
    } else if (!['refused', 'public'].includes(access) || !reason?.trim() || reason !== op.reason) fail('rationale');
    if (['ws', 'job', 'cli'].includes(channel) && (!dispatch?.authority
        || dispatch.authority !== (op.registeredDispatch.socketPolicy ?? op.registeredDispatch.workloadAuthority)
        || !(dispatch.projectionId || dispatch.effectTarget)
        || dispatch.projectionId !== op.registeredDispatch.projectionId
        || dispatch.effectTarget !== op.registeredDispatch.effectTarget)) fail('dispatch');
    if (['ws', 'job', 'cli'].includes(channel)) {
      const reference = dispatch?.reference;
      if (['input', 'output', 'errors', 'source'].some(field => !reference?.[field]?.trim())
          || !existsSync(reference.source)) fail('dispatch-reference');
    }
    const type = API_TYPES.find(row => row.channel === channel)?.type;
    const adminUrl = mapTo({ mode: channel === 'spa' ? 'pages' : 'apis', type, operation: id });
    const route = readMapLocation(new URL(adminUrl, 'https://fixture.invalid'));
    if (route.operation !== id || (channel === 'spa' ? route.mode !== 'pages' : route.type !== type)) fail('admin-link');
    const result = { id, owner, surfaceId, channel, operation, variant, installed, assemblies: mount?.assemblies,
      access, action, selector: entry.selector, alsoNeeds: entry.alsoNeeds, additionalActionConditions: entry.additionalActionConditions,
      scope: permission?.scope, conditions: permission?.conditions, reason, dispatch, adminUrl };
    if (channel !== 'http') return result;
    const expected = httpPath(operation, { refused: access === 'refused', unprotected: access !== 'protected' });
    const check = (key, path, registeredOperationId) => {
      const actual = published.get(key);
      published.delete(key);
      if (!actual || actual.method !== expected.method || actual.path !== path || actual.registeredOperationId !== registeredOperationId
          || actual.access !== access || actual.action !== action || actual.variant !== variant
          || !isDeepStrictEqual(actual.selector, op.selector)) report(key, 'http-publication');
    };
    const pathItem = document.paths[expected.path];
    const publishedOperation = expected.method === '*' ? pathItem?.['x-dayside-any-method']
      : pathItem?.[expected.method.toLowerCase()] ?? pathItem?.additionalOperations?.[expected.method];
    result.responses = Object.keys(publishedOperation?.responses ?? {}).sort();
    if (op.http && !isDeepStrictEqual(result.responses, Object.keys(op.http.responses).sort())) fail('response-variants');
    check(id, expected.path);
    if (aliases.has(id)) {
      result.optionalId = aliases.get(id);
      check(result.optionalId, expected.path.slice(0, -expected.optionalParameter.length - 3) || '/', id);
    }
    const match = byId.get(id);
    const url = explorerDestination(entry, match);
    if (access === 'refused') {
      if (url) fail('refusal-link');
      result.explorer = 'refused';
    } else if (!url || new URL(url, 'https://fixture.invalid').searchParams.get('operation') !== id) {
      fail('explorer-link');
    } else {
      result.explorer = match.documentationOnly ? 'documentation-only' : 'viewer-dependent';
      result.explorerUrl = url;
      const resolve = item => resolveReference(document, item);
      const body = resolve(match.operation.requestBody);
      if (lacksBodyExample(body, op.selector, resolve)) fail('example');
      const media = resolve(body?.content?.['application/json']);
      if (media) {
        const { value } = requestExample(document, media, op.selector);
        if (value === undefined || !media.schema || validate(media.schema, value, 'JSON')
            || (op.selector?.in === 'body' && value?.[op.selector.name] !== op.selector.value)) fail('rendered-example');
        result.jsonExample = value !== undefined;
      }
    }
    return result;
  });
  for (const id of admin.keys()) report(id, 'orphan-admin');
  for (const id of published.keys()) report(id, 'orphan-http');
  for (const key of mounted.keys()) report(key, 'missing-reference');
  return { rows, issues, complete: rows.length > 0 && !issues.length };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const inventory = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  inventoryRevision(inventory);
  if (!inventory.rows?.length || inventory.issues?.length) throw Error('Expected complete installed inventory');
  const compiled = compileInventory(inventory);
  if (!compiled.openApi || compiled.issues.length) throw Error(JSON.stringify(compiled.issues.slice(0, 5)));
  const report = referenceLinks(inventory, compiled, readContractManifests());
  console.log(JSON.stringify({ revision: inventoryRevision(inventory),
    dirty: Boolean(execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()),
    generatedAt: new Date().toISOString(), assembly: 'inventory union, unfiltered', ...report }, null, 2));
  if (!report.complete) process.exitCode = 1;
}
