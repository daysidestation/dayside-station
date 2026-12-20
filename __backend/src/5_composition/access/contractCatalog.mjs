import Ajv from 'ajv';
import { isDeepStrictEqual } from 'node:util';
import { isContractOwnerPath } from '#system/config/apiContractLoader.mjs';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import schema from './apiContract.schema.json' with { type: 'json' };

const validate = new Ajv({ allErrors: true, strict: false, ownProperties: true }).compile(schema);
const key = ({ surfaceId, channel, operation, variant = '' }) => JSON.stringify([surfaceId, channel, operation, variant]);
const parentKey = row => key({ ...row, variant: '' });
const constraints = ['scope', 'authority', 'relationship', 'policyDomain', 'checks', 'callerKinds', 'surfaces', 'proof'];
const harnessEffects = ['impersonate', 'inject', 'clock', 'provision'];
const sensitiveExampleKey = /(?:authorization|password|secret|token|credential|cookie|proof|biometric|api[-_]?key|private[-_]?key)/i;

function immutable(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const item of Object.values(value)) immutable(item);
    Object.freeze(value);
  }
  return value;
}

function redactExample(value, field) {
  if (sensitiveExampleKey.test(field ?? '')) return '[redacted]';
  if (Array.isArray(value)) return value.map(item => redactExample(item));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'externalValue')
      .map(([key, item]) => [key, redactExample(item, key)]));
  }
  if (typeof value === 'string' && (/^Bearer\s/i.test(value) || /^eyJ[A-Za-z0-9_-]+\./.test(value))) return '[redacted]';
  return value;
}

function sanitizeDocumentation(value, field) {
  if (Array.isArray(value)) return value.map(item => sanitizeDocumentation(item, field));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'externalValue').map(([name, item]) => [
    name, ['example', 'examples'].includes(name) ? redactExample(item, field) : sanitizeDocumentation(item, name),
  ]));
}

function resolveReference(ref, document) {
  if (typeof ref !== 'string' || !ref.startsWith('#/')) return undefined;
  const segments = ref.slice(2).split('/').map(segment => segment.replace(/~1/g, '/').replace(/~0/g, '~'));
  return segments.reduce((target, segment) => target && Object.hasOwn(target, segment) ? target[segment] : undefined, document);
}

function dereference(value, document) {
  const seen = new Set();
  while (value && typeof value === 'object' && Object.hasOwn(value, '$ref')) {
    if (seen.has(value.$ref)) return undefined;
    seen.add(value.$ref);
    value = resolveReference(value.$ref, document);
  }
  return value;
}

function references(value, document, report, row) {
  if (!value || typeof value !== 'object') return;
  if (Object.hasOwn(value, '$ref')) {
    const target = resolveReference(value.$ref, document);
    if (target === null || (typeof target !== 'object' && typeof target !== 'boolean')) report('invalid_reference', row, value.$ref);
  }
  for (const item of Object.values(value)) references(item, document, report, row);
}

function sameConstraint(left, right) {
  return Array.isArray(left) && Array.isArray(right)
    ? isDeepStrictEqual([...left].sort(), [...right].sort()) : isDeepStrictEqual(left, right);
}

function matchingAction(catalog, permission) {
  const existing = catalog.action(permission.id);
  const supplied = Object.fromEntries(constraints.filter(name => Object.hasOwn(permission, name)).map(name => [name, permission[name]]));
  const candidate = new ActionCatalog([{ ...existing, ...supplied, id: permission.id }]).action(permission.id);
  if (existing && constraints.some(name => !sameConstraint(existing[name], candidate[name]))) return null;
  return candidate;
}

function documentedSelector(row, document) {
  const { selector, http } = row;
  if (!selector) return !row.variant;
  if (selector.in === 'body') {
    const requestBody = dereference(http.requestBody, document);
    const bodies = Object.values(requestBody?.content ?? {});
    return requestBody?.required === true && bodies.some(media => {
      const schema = dereference(media.schema, document);
      return schema?.required?.includes(selector.name)
        && acceptsSelector(dereference(schema.properties?.[selector.name], document), selector.value);
    });
  }
  return http.parameters?.some(item => {
    const parameter = dereference(item, document);
    return parameter?.name === selector.name && parameter.in === selector.in
      && parameter.required === true && acceptsSelector(dereference(parameter.schema, document), selector.value);
  });
}

function acceptsSelector(schema, value) {
  return schema?.const === value || schema?.enum?.includes(value);
}

function httpPath(operation) {
  const match = /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS|TRACE|QUERY) (\/[^\s?*]+|\/)$/.exec(operation);
  if (!match) return null;
  const path = match[2].replace(/:([A-Za-z_][\w]*)/g, '{$1}');
  // Unsupported Express path syntax has to be resolved by the owner.
  if (/[:()[\]{}]/.test(path.replace(/\{[A-Za-z_][\w.-]*\}/g, ''))) return null;
  return { method: match[1].toLowerCase(), path };
}

function withPathParameters(http, path, document, report, row) {
  const parameters = [...http.parameters ?? []];
  const names = [...path.matchAll(/\{([^{}]+)\}/g)].map(match => match[1]);
  const seen = new Set();
  for (const item of parameters) {
    const parameter = dereference(item, document);
    if (!parameter) { report('invalid_reference', row, item.$ref); continue; }
    const identity = JSON.stringify([parameter.in, parameter.name]);
    if (seen.has(identity)) report('duplicate', row, 'HTTP parameter');
    seen.add(identity);
    if (parameter.in === 'path' && (!names.includes(parameter.name) || parameter.required !== true)) {
      report('invalid_path_parameter', row, parameter.name);
    }
  }
  for (const name of new Set(names)) {
    if (!seen.has(JSON.stringify(['path', name]))) {
      parameters.push({ name, in: 'path', required: true, schema: { type: 'string' } });
    }
  }
  return parameters.length ? { ...http, parameters } : http;
}

function baseDocument() {
  return {
    openapi: '3.2.0',
    info: { title: 'Dayside Station API', version: '1' },
    paths: {},
    components: { securitySchemes: {
      session: { type: 'http', scheme: 'bearer' },
      sessionCookie: { type: 'apiKey', in: 'cookie', name: 'dayside_session' },
      device: { type: 'http', scheme: 'bearer' },
      service: { type: 'http', scheme: 'bearer' },
    } },
  };
}

export function compileContracts({ catalog, manifests, rows, resolvers = {} }) {
  const issues = [];
  const report = (code, row, detail) => issues.push({
    code, owner: row?.owner ?? null, operation: row?.operation ?? null, variant: row?.variant ?? null,
    ...(detail === undefined ? {} : { detail }),
  });
  const openApi = baseDocument();
  const observed = new Map();
  const observedVariants = new Map();
  const owners = new Set();
  const actions = new Map();
  const declared = new Map();
  const permissions = new Map();
  const usedResolvers = new Map();
  const operationIds = new Map();
  const groups = new Map();

  for (const row of rows) {
    if (observed.has(key(row))) report('duplicate', row);
    observed.set(key(row), row);
    if (row.variant) {
      const variants = observedVariants.get(parentKey(row)) ?? new Set();
      variants.add(row.variant);
      observedVariants.set(parentKey(row), variants);
    }
  }
  for (const declaration of manifests) {
    if (!validate(declaration)) {
      report('invalid_manifest', declaration, validate.errors.map(error => error.instancePath + ' ' + error.message));
      continue;
    }
    const { owner } = declaration;
    if (!isContractOwnerPath(owner)) report('invalid_owner', declaration);
    if (owners.has(owner)) report('duplicate', declaration, 'owner');
    owners.add(owner);
    for (const [section, entries] of Object.entries(declaration.components ?? {})) {
      const component = openApi.components[section] ??= Object.create(null);
      for (const [name, entry] of Object.entries(entries)) {
        const sanitized = sanitizeDocumentation(entry);
        if (Object.hasOwn(component, name) && !isDeepStrictEqual(component[name], sanitized)) {
          report('duplicate', declaration, section + '/' + name);
        } else Object.defineProperty(component, name, { value: sanitized, enumerable: true, configurable: true, writable: true });
      }
    }

    for (const permission of declaration.permissions) {
      const entry = { ...permission, owner };
      if (permissions.has(permission.id)) report('duplicate', entry, permission.id);
      const resolver = Object.hasOwn(resolvers, permission.resolver) ? resolvers[permission.resolver] : null;
      if (typeof resolver !== 'function') report('missing_resolver', entry, permission.resolver);
      else usedResolvers.set(permission.resolver, resolver);
      if (permission.defaultRoles.length && (permission.scope !== 'household' || permission.sensitive
          || permission.effects.some(effect => harnessEffects.includes(effect)))) {
        report('invalid_default_roles', entry, permission.id);
      }
      try {
        const action = matchingAction(catalog, permission);
        if (!action || action.proof.includes('open') || (permission.defaultRoles.length && !action.callerKinds.includes('account'))) {
          report('invalid_action_constraints', entry, permission.id);
        } else actions.set(action.id, action);
      } catch {
        report('invalid_action_constraints', entry, permission.id);
      }
      permissions.set(permission.id, { ...entry, operations: [] });
    }

    for (const operation of declaration.operations) {
      const entry = { ...operation, owner };
      if (declared.has(key(entry))) report('duplicate', entry);
      declared.set(key(entry), entry);
      if (!observed.has(key(entry))) report('unobserved_operation', entry);
      if (entry.access === 'unresolved') report('unresolved', entry);
      const permission = permissions.get(entry.action);
      if (entry.access === 'protected') {
        if (!permission || permission.owner !== owner) report('unknown_action', entry, entry.action);
        else permission.operations.push({
          surfaceId: entry.surfaceId, channel: entry.channel, operation: entry.operation, variant: entry.variant, operationId: entry.operationId,
        });
      }

      const identity = entry.channel === 'http' ? JSON.stringify(['http', entry.operation]) : parentKey(entry);
      if (operationIds.has(entry.operationId) && operationIds.get(entry.operationId) !== identity) {
        report('duplicate', entry, 'operationId');
      }
      operationIds.set(entry.operationId, identity);
      const group = groups.get(parentKey(entry)) ?? [];
      group.push(entry);
      groups.set(parentKey(entry), group);
    }
  }

  for (const group of groups.values()) {
    const first = group[0];
    const variants = group.filter(row => row.variant);
    const captured = observedVariants.get(parentKey(first)) ?? new Set();
    if (variants.length || captured.size) {
      const requested = new Set(variants.map(row => row.variant));
      if (variants.length !== group.length || captured.size !== requested.size
          || [...captured].some(variant => !requested.has(variant))) report('variant_coverage', first);
      const selectors = new Set();
      const names = new Set();
      const variantActions = new Set();
      for (const row of variants) {
        const selector = row.selector;
        if (!selector || selector.value !== row.variant || selectors.has(selector.value)) {
          report('ambiguous_selector', row);
        } else {
          selectors.add(selector.value);
          names.add(JSON.stringify([selector.in, selector.name]));
        }
        if (row.access === 'protected' && variantActions.has(row.action)) report('ambiguous_selector', row, 'variant action');
        if (row.access === 'protected') variantActions.add(row.action);
        if (row.channel === 'http' && !documentedSelector(row, openApi)) report('undocumented_selector', row);
      }
      if (names.size !== 1) report('ambiguous_selector', first);
    }
    if (first.channel !== 'http') continue;
    const address = httpPath(first.operation);
    if (!address) { report('invalid_http_operation', first); continue; }
    const { method, path } = address;
    if (group.some(row => row.operationId !== first.operationId || !isDeepStrictEqual(row.http, first.http))) {
      report('conflicting_http_fields', first);
    }
    const http = withPathParameters(sanitizeDocumentation(first.http), path, openApi, report, first);
    for (const requirement of http.security ?? []) {
      for (const scheme of Object.keys(requirement)) {
        if (!Object.hasOwn(openApi.components.securitySchemes, scheme)) report('invalid_security', first, scheme);
      }
    }
    if (group.some(row => row.access === 'protected')
        && (!http.security?.length || http.security.some(requirement => !Object.keys(requirement).length))) {
      report('invalid_security', first);
    }
    if (group.every(row => row.access === 'public') && http.security?.some(requirement => Object.keys(requirement).length)) {
      report('invalid_security', first);
    }
    if (openApi.paths[path]?.[method]) report('duplicate', first, 'HTTP operation');
    const extension = Object.fromEntries(group.map(row => {
      const p = permissions.get(row.action);
      return [row.variant, {
        action: row.action, access: row.access, ...(row.reason ? { reason: row.reason } : {}),
        ...(row.selector ? { selector: row.selector } : {}),
        ...(p ? { serviceId: p.serviceId, effects: p.effects, resourceType: p.resourceType, scope: p.scope } : {}),
      }];
    }));
    (openApi.paths[path] ??= {})[method] = {
      ...http, operationId: first.operationId, 'x-dayside-iam': { variants: extension },
    };
  }

  for (const permission of permissions.values()) {
    if (!permission.operations.length) report('missing_operation', permission, permission.id);
  }
  references(openApi, openApi, report);
  if (issues.length) return { permissions: [], openApi: null, issues };

  const operations = [...declared.values()].map(({ http: _http, ...entry }) => {
    const permission = permissions.get(entry.action);
    return {
      ...entry,
      ...(permission ? { serviceId: permission.serviceId, effects: permission.effects, resourceType: permission.resourceType,
        scope: permission.scope, resolver: permission.resolver } : {}),
    };
  });
  const permissionDTOs = [...permissions.values()].map(({ id, resourceType, scope, defaultRoles, operations, sensitive, effects, serviceId }) =>
    ({ id, resourceType, scope, defaultRoles, operations, sensitive, effects, serviceId }));
  const legacy = rows.filter(row => {
    const registered = catalog.legacySurface(row);
    return registered && registered.action === row.action && !declared.has(key(row));
  });
  const result = { permissions: immutable(structuredClone(permissionDTOs)), openApi: immutable(structuredClone(openApi)), issues };
  catalog.installContracts({
    actions: [...actions.values()], operations: immutable(structuredClone(operations)), ...result, resolvers: usedResolvers, legacy,
  });
  return result;
}
