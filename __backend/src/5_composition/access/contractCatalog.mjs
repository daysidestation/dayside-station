import { createHash } from 'node:crypto';
import { registerCatalogTelemetry } from '#apps/auth/AccessTelemetry.mjs';
import { isDeepStrictEqual } from 'node:util';
import { isContractOwnerPath } from '#system/config/apiContractLoader.mjs';
import { ActionCatalog, stationBootstrapPolicy } from '#apps/auth/ActionCatalog.mjs';
import { resolveApiReference, walkApiDocument } from '#system/http/apiDocumentTraversal.mjs';
import { conditionalOpenPermission, learningAssetPolicy, matchesPermissionReference, registeredResolver, reviewedRegistration, unresolvedRegisteredResource } from './registeredDispatch.mjs';
import { validBrowserEntry, browserPermissionReference } from './browserEntryContract.mjs';
import { expandContractManifest } from './contractManifest.mjs';
const key = ({ surfaceId, channel, operation, variant = '' }) => JSON.stringify([surfaceId, channel, operation, variant]);
const parentKey = row => key({ ...row, variant: '' });
const constraints = ['scope', 'authority', 'relationship', 'policyDomain', 'checks', 'callerKinds', 'surfaces', 'proof'];
const harnessEffects = ['impersonate', 'inject', 'clock', 'provision'];
const sensitiveExampleKey = /(?:authorization|password|secret|token|credential|cookie|session|proof|biometric|(?:api|auth|device|access|refresh|service|client|private)[-_]?key|(?:^|[-_])auth(?:$|[-_]))/i;
// The same names without `session`, for an example whose sessions are records (a workout), not sign-ins.
const secretExampleKey = new RegExp(sensitiveExampleKey.source.replace('|session|', '|'), 'i');

function immutable(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const item of Object.values(value)) immutable(item);
    Object.freeze(value);
  }
  return value;
}

function redactExample(value, sensitive = false, names = sensitiveExampleKey) {
  if (sensitive) {
    if (Array.isArray(value)) return [];
    if (value && typeof value === 'object') return {};
    if (typeof value === 'number') return 0;
    if (typeof value === 'boolean') return false;
    return value === null ? null : '[redacted]';
  }
  if (Array.isArray(value)) return value.map(item => redactExample(item, false, names));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'externalValue')
      // The station challenge accepts an identifier, so "[redacted]" would
      // invalidate its example. Only the literal synthetic fixture can survive.
      .map(([key, item]) => [key, key === 'credentialId' && item === 'fixture-station'
        ? 'fixture-station' : redactExample(item, names.test(key), names)]));
  }
  if (typeof value === 'string' && (/^Bearer\s/i.test(value) || /^eyJ[A-Za-z0-9_-]+\./.test(value))) return '[redacted]';
  return value;
}

function trackReference(value, sensitive, references, isExample) {
  if (sensitive && typeof value.$ref === 'string') {
    // A named Example reference must retain its wrapper and redact its value.
    references.set(value.$ref, references.get(value.$ref) || isExample || value.$ref.startsWith('#/components/examples/'));
  }
}

function sanitizeNamedExample(value, sensitive, references) {
  if (!value || typeof value !== 'object') return redactExample(value, sensitive);
  trackReference(value, sensitive, references, true);
  const names = value['x-session-is-data'] === true ? secretExampleKey : sensitiveExampleKey;
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'externalValue').map(([name, item]) => [
    name, ['value', 'dataValue', 'serializedValue'].includes(name) ? redactExample(item, sensitive, names) : item,
  ]));
}

function sanitizeExamples(value, sensitive, references) {
  if (Array.isArray(value)) return value.map(item => redactExample(item, sensitive));
  if (!value || typeof value !== 'object') return redactExample(value, sensitive);
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [
    name, sanitizeNamedExample(item, sensitive || sensitiveExampleKey.test(name), references),
  ]));
}

function sanitizeDocumentation(value, references, sensitive = false, kind = null) {
  if (Array.isArray(value)) return value.map(item => sanitizeDocumentation(item, references, sensitive));
  if (!value || typeof value !== 'object') return value;
  const sensitiveContext = sensitive || value.in === 'cookie'
    || (typeof value.name === 'string' && sensitiveExampleKey.test(value.name));
  trackReference(value, sensitiveContext, references, false);
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'externalValue').map(([name, item]) => {
    if (name === 'properties' && item && typeof item === 'object') {
      return [name, Object.fromEntries(Object.entries(item).map(([property, definition]) => [
        property, sanitizeDocumentation(definition, references, sensitiveContext || sensitiveExampleKey.test(property)),
      ]))];
    }
    if (name === 'example') return [name, redactExample(item, sensitiveContext)];
    if (name === 'examples') return [name, sanitizeExamples(item, sensitiveContext, references)];
    // OpenAPI's top-level paths map contains routes, not example field names.
    // A route named /sessions or /token must still publish its ordinary fields.
    const childSensitive = sensitiveContext || (kind !== 'paths' && sensitiveExampleKey.test(name));
    const childKind = kind === 'document' && name === 'paths' ? 'paths' : null;
    return [name, sanitizeDocumentation(item, references, childSensitive, childKind)];
  }));
}

function sanitizedDocument(openApi) {
  const sensitiveReferences = new Map();
  const document = sanitizeDocumentation(openApi, sensitiveReferences, false, 'document');
  // Component examples and schemas referenced by a sensitive parameter must
  // also be sanitized when they have a generic name and are shared elsewhere.
  for (const [ref, isExample] of sensitiveReferences) {
    const target = resolveApiReference(ref, document);
    if (!target || typeof target !== 'object') continue;
    const sanitized = isExample ? sanitizeNamedExample(target, true, sensitiveReferences)
      : sanitizeDocumentation(target, sensitiveReferences, true);
    for (const name of Object.keys(target)) delete target[name];
    for (const [name, value] of Object.entries(sanitized)) {
      Object.defineProperty(target, name, { value, enumerable: true, writable: true, configurable: true });
    }
  }
  return document;
}

function dereference(value, document) {
  const seen = new Set();
  while (value && typeof value === 'object' && Object.hasOwn(value, '$ref')) {
    if (seen.has(value.$ref)) return undefined;
    seen.add(value.$ref);
    value = resolveApiReference(value.$ref, document);
  }
  return value;
}

function sameConstraint(left, right) {
  return Array.isArray(left) && Array.isArray(right)
    ? isDeepStrictEqual([...left].sort(), [...right].sort()) : isDeepStrictEqual(left, right);
}

/** The action a declared permission stands for, or null when its limits contradict the registered one. */
export function matchingAction(catalog, permission) {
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

const standardHttpMethods = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'TRACE', 'QUERY']);

// A route mounted for every method has no OpenAPI method to publish under. It
// can only answer everyone alike, so it must be public or refused.
const anyMethod = 'x-dayside-any-method';

export function httpPath(operation, { refused, unprotected }) {
  const match = /^(\*|[A-Z][A-Z0-9-]*) (\/[^\s?]+|\/)$/.exec(operation);
  if (!match || (match[1] === '*' ? !unprotected : !standardHttpMethods.has(match[1]) && !refused)) return null;
  const optional = /\{\/[:*]([A-Za-z_][\w]*)\}$/.exec(match[2]);
  const path = match[2].replace(/\{\/[:*]([A-Za-z_][\w]*)\}$/, '/{$1}').replace(/\/\*([A-Za-z_][\w]*)$/, '/{$1}').replace(/\/\{\*([A-Za-z_][\w]*)\}$/, '/{$1}').replace(/:([A-Za-z_][\w]*)/g, '{$1}');
  // Unsupported Express path syntax has to be resolved by the owner.
  if (/[:*()[\]{}]/.test(path.replace(/\{[A-Za-z_][\w.-]*\}/g, ''))) return null;
  return { method: match[1], path, ...(optional ? { optionalParameter: optional[1] } : {}) };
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

export function httpSecuritySchemes() {
  return baseDocument().components.securitySchemes;
}

function baseDocument() {
  return {
    openapi: '3.2.0',
    info: { title: 'Dayside Station API', version: '1',
      description: 'Every POST, PUT, PATCH and DELETE accepts the header X-Dayside-Person: the URI-encoded id of the person the page was opened for. '
        + 'When somebody else is signed in, nothing is done and the answer is 409 with code other_person. When nobody is signed in and the person is not the head of household, it is 401 with code signed_out, except under /api/v1/auth. The header grants nothing.' },
    paths: {},
    components: { securitySchemes: {
      session: { type: 'http', scheme: 'bearer' },
      sessionCookie: { type: 'apiKey', in: 'cookie', name: 'dayside_session' },
      device: { type: 'http', scheme: 'bearer' },
      stationCookie: { type: 'apiKey', in: 'cookie', name: '__Host-dayside_station' },
      service: { type: 'http', scheme: 'bearer' },
      providerChallenge: { type: 'apiKey', in: 'query', name: 'hub.verify_token' },
    } },
  };
}

/**
 * Leave out operations this installation does not mount, with the permissions
 * only they use. A household without a playback hub has no hub routes to guard.
 * `installed: when-configured` marks such an operation for CI; a running server
 * passes `absent: 'skip'` for all of them, because a route that is not mounted
 * cannot be called and must not stop the server.
 */
function mountedDeclaration(declarations, isObserved, absent) {
  const left = declarations.flatMap(({ owner, operations }) => operations
    .filter(row => (absent === 'skip' || row.installed) && !isObserved(row)).map(row => ({ ...row, owner })));
  const out = new Set(left.map(key));
  const actionsOf = row => [row.action, ...row.additionalActions ?? []].filter(Boolean);
  const used = new Set(declarations.flatMap(({ operations }) => operations.filter(row => !out.has(key(row))).flatMap(actionsOf)));
  const unused = new Set(left.flatMap(actionsOf).filter(id => !used.has(id)));
  return { left, unused, declarations: declarations.map(row => ({ ...row,
    operations: row.operations.filter(operation => !out.has(key(operation))),
    permissions: row.permissions.filter(permission => !unused.has(permission.id)) })) };
}

// A warning may inspect the target catalog without installing dispatchers.
// Prune with the same selector, shared permission and additional-action rules.
export function mountedPermissions(declarations, rows) {
  const observed = new Set(rows.filter(row => row.observed === true).map(key));
  return mountedDeclaration(declarations, row => observed.has(key(row)), 'skip')
    .declarations.flatMap(row => row.permissions);
}

// Installed compilation and the fast review of a Git tree must attach exactly
// the same operations, including imports that belong to another owner.
export function attachPermissionOperations(permissions, entry, conditionalPolicy, report) {
  if (entry.access !== 'protected') return;
  const { owner, surfaceId, channel, operation, variant, operationId } = entry;
  const permission = permissions.get(entry.action);
  if (!matchesPermissionReference(entry, permission) && !browserPermissionReference(entry, permission)) {
    report(entry.permissionRef || permission?.sharedWith ? 'invalid_permission_reference' : 'unknown_action', entry, entry.action);
  } else permission.operations.push({
    ...(permission.sharedWith || permission.browserEntryOwners && owner !== permission.owner ? { owner } : {}),
    ...(conditionalPolicy ? { conditionalPolicy } : {}),
    surfaceId, channel, operation, variant, operationId,
  });
  for (const id of entry.additionalActions ?? []) {
    const additional = permissions.get(id);
    if (!additional || additional.resolver === registeredResolver || additional.owner !== owner || id === entry.action) report('unknown_additional_action', entry, id);
    else additional.operations.push({ surfaceId, channel, operation, variant, operationId, conditional: true });
  }
}

export function permissionRecord(permission, authority) {
  const { id, label, resourceType, scope, defaultRoles, operations, sensitive, effects, serviceId, owner, sharedWith, browserEntryOwners } = permission;
  return { id, label, resourceType, scope, defaultRoles, operations, sensitive, effects, serviceId, authority,
    ...(browserEntryOwners ? { owner, browserEntryOwners } : {}),
    ...(sharedWith ? { owner, sharedWith: [...sharedWith].sort() } : {}) };
}

export function compileContracts({ catalog, manifests, rows, resolvers = {}, httpAdapters = {}, absent = 'report' }) {
  const issues = [];
  const report = (code, row, detail) => issues.push({
    code, owner: row?.owner ?? null, operation: row?.operation ?? null, variant: row?.variant ?? null,
    ...(detail === undefined ? {} : { detail }),
  });
  const openApi = baseDocument();
  const observed = new Map();
  const observedVariants = new Map();
  const browserPaths = new Set();
  const owners = new Set();
  const actions = new Map();
  const declared = new Map();
  const permissions = new Map();
  const usedResolvers = new Map();
  const operationIds = new Map();
  const groups = new Map();
  const joined = [];
  const conditional = new Map();
  const declarations = [];

  for (const row of rows) {
    if (row.observed !== true) continue;
    if (observed.has(key(row))) report('duplicate', row);
    observed.set(key(row), row);
    if (row.channel === 'spa') browserPaths.add(row.operation);
    if (row.variant) {
      const variants = observedVariants.get(parentKey(row)) ?? new Set();
      variants.add(row.variant);
      observedVariants.set(parentKey(row), variants);
    }
  }
  const expanded = manifests.flatMap(raw => {
    const { declaration, errors } = expandContractManifest(raw);
    if (errors.length) report('invalid_manifest', raw, errors);
    return errors.length ? [] : [declaration];
  });
  const installed = mountedDeclaration(expanded, row => observed.has(key(row)), absent);
  // A misclassified IAM page still has a mount. Only a genuinely absent
  // page may be skipped by a server that installs a subset of the contracts.
  for (const entry of installed.left) {
    if (entry.owner === '__capabilities/iam' && entry.channel === 'spa' && browserPaths.has(entry.operation)) {
      report('invalid_browser_entry', entry);
    }
  }
  for (const declaration of installed.declarations) {
    const { owner } = declaration;
    if (!isContractOwnerPath(owner)) report('invalid_owner', declaration);
    if (owners.has(owner)) report('duplicate', declaration, 'owner');
    owners.add(owner);
    declarations.push(declaration);
    for (const [section, entries] of Object.entries(declaration.components ?? {})) {
      const component = openApi.components[section] ??= Object.create(null);
      for (const [name, entry] of Object.entries(entries)) {
        if (Object.hasOwn(component, name) && !isDeepStrictEqual(component[name], entry)) {
          report('duplicate', declaration, section + '/' + name);
        } else Object.defineProperty(component, name, { value: entry, enumerable: true, configurable: true, writable: true });
      }
    }

    for (const permission of declaration.permissions) {
      const entry = { ...permission, owner };
      if (permissions.has(permission.id)) report('duplicate', entry, permission.id);
      if (permission.sharedWith && (permission.resolver !== registeredResolver
          || permission.sharedWith.some(importer => importer === owner || !isContractOwnerPath(importer)))) {
        report('invalid_permission_reference', entry, permission.id);
      }
      if (permission.browserEntryOwners && permission.browserEntryOwners.some(importer => importer === owner || !isContractOwnerPath(importer))) report('invalid_permission_reference', entry, permission.id);
      const resolver = Object.hasOwn(resolvers, permission.resolver) ? resolvers[permission.resolver] : null;
      if (permission.resolver !== registeredResolver) {
        if (typeof resolver !== 'function') report('missing_resolver', entry, permission.resolver);
        else usedResolvers.set(permission.resolver, resolver);
      } else usedResolvers.set(registeredResolver, unresolvedRegisteredResource);
      if (permission.defaultRoles.length && (permission.scope !== 'household' || permission.sensitive
          || permission.effects.some(effect => harnessEffects.includes(effect)))) {
        report('invalid_default_roles', entry, permission.id);
      }
      try {
        const action = matchingAction(catalog, permission);
        if (!action || (action.proof.includes('open') && !conditionalOpenPermission(entry, action)) || (permission.defaultRoles.length && !action.callerKinds.includes('account'))) {
          report('invalid_action_constraints', entry, permission.id);
        } else actions.set(action.id, action);
      } catch {
        report('invalid_action_constraints', entry, permission.id);
      }
      permissions.set(permission.id, { ...entry, operations: [] });
    }
  }

  // Collect canonical definitions before resolving any operation references.
  for (const declaration of declarations) {
    const { owner } = declaration;
    for (const operation of declaration.operations) {
      const entry = { ...operation, owner };
      if (declared.has(key(entry))) report('duplicate', entry);
      declared.set(key(entry), entry);
      if (!observed.has(key(entry))) report('unobserved_operation', entry);
      if (observed.get(key(entry))?.unboundTerminal) report('unbound_terminal_dispatch', entry);
      if (observed.get(key(entry))?.ambiguous) report('duplicate', entry, 'observed operation');
      if (entry.access === 'unresolved') report('unresolved', entry);
      if ((catalog.legacySurface(entry)?.kind === 'unavailable' || observed.get(key(entry))?.unavailable === true)
          && entry.access !== 'refused') report('invalid_refusal', entry);
      const permission = permissions.get(entry.action);
      if (entry.channel === 'spa' && ['frontend', '__capabilities/iam'].includes(owner) && !entry.browserEntry) report('invalid_browser_entry', entry);
      if (entry.browserEntry) {
        const binding = catalog.legacySurface(entry);
        if (!validBrowserEntry(entry, observed.get(key(entry)), permission, actions.get(entry.action) ?? catalog.action(entry.action), binding)) {
          report('invalid_browser_entry', entry);
        } else if (entry.browserEntry.retainRegistration) joined.push(binding);
      }
      if ((entry.channel === 'ws' || (entry.channel === 'http' && stationBootstrapPolicy(entry.operation)))
          && !entry.registeredDispatch) report('invalid_registered_dispatch', entry);
      if (entry.registeredDispatch) {
        const binding = catalog.legacySurface(entry);
        if (Object.hasOwn(httpAdapters, JSON.stringify([entry.surfaceId, entry.channel, entry.operation]))
            || !reviewedRegistration(entry, permission, observed.get(key(entry)), binding, catalog.action(entry.action))) {
          report('invalid_registered_dispatch', entry);
        } else {
          joined.push(binding);
          if (binding.conditionalPolicy) conditional.set(key(entry), binding.conditionalPolicy);
        }
      } else if (permission?.resolver === registeredResolver) report('invalid_registered_dispatch', entry);
      attachPermissionOperations(permissions, entry, conditional.get(key(entry)), report);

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
    const address = httpPath(first.operation, {
      refused: group.every(row => row.access === 'refused'), unprotected: group.every(row => row.access !== 'protected') });
    if (!address) { report('invalid_http_operation', first); continue; }
    const { method, path, optionalParameter } = address;
    if (group.some(row => row.operationId !== first.operationId || !isDeepStrictEqual(row.http, first.http))) {
      report('conflicting_http_fields', first);
    }
    const { optionalPath, ...fields } = first.http;
    // An exact route declared for the empty form owns it and its document entry.
    const exact = optionalParameter && declared.has(key({ ...first, operation: first.operation.replace(/\{\/[:*]\w+\}$/, '') }));
    if (Boolean(optionalPath) !== Boolean(optionalParameter && !exact) || optionalParameter && group.some(row => row.variant)) {
      report('invalid_optional_path', first);
    }
    const http = withPathParameters(fields, path, openApi, report, first);
    for (const requirement of http.security ?? []) {
      for (const scheme of Object.keys(requirement)) {
        if (!Object.hasOwn(openApi.components.securitySchemes, scheme)) report('invalid_security', first, scheme);
      }
    }
    const conditionalOpen = group.every(row => conditional.has(key(row)));
    const anonymous = http.security?.some(requirement => !Object.keys(requirement).length);
    if (conditionalOpen) {
      const learning = group.every(row => conditional.get(key(row)) === learningAssetPolicy);
      if (learning ? (!anonymous || !http.security.some(requirement => isDeepStrictEqual(requirement, { session: [] }))
          || !http.security.some(requirement => isDeepStrictEqual(requirement, { sessionCookie: [] }))
          || http.security.length !== 3) : !isDeepStrictEqual(http.security, [{}])) report('invalid_security', first);
    }
    if (group.some(row => row.access === 'protected')
        && (!http.security?.length || (anonymous && !conditionalOpen))) {
      report('invalid_security', first);
    }
    if (group.every(row => row.access === 'public') && http.security?.some(requirement => Object.keys(requirement).length)) {
      report('invalid_security', first);
    }
    const pathItem = openApi.paths[path] ??= {};
    const methodKey = method === '*' ? anyMethod : standardHttpMethods.has(method) ? method.toLowerCase() : method;
    const target = method === '*' || standardHttpMethods.has(method) ? pathItem : (pathItem.additionalOperations ??= {});
    if (target[methodKey]) report('duplicate', first, 'HTTP operation');
    const extension = Object.fromEntries(group.map(row => {
      const p = permissions.get(row.action);
      return [row.variant, {
        action: row.action, access: row.access, ...(row.reason ? { reason: row.reason } : {}),
        ...(row.selector ? { selector: row.selector } : {}),
        ...(row.additionalActions ? { additionalActions: row.additionalActions } : {}),
        ...(row.permissionRef ? { permissionRef: row.permissionRef } : {}),
        ...(conditional.has(key(row)) ? { conditionalPolicy: conditional.get(key(row)) } : {}),
        ...(p ? { serviceId: p.serviceId, effects: p.effects, resourceType: p.resourceType, scope: p.scope } : {}),
      }];
    }));
    target[methodKey] = {
      ...http, operationId: first.operationId, 'x-dayside-iam': { variants: extension },
    };
    if (optionalPath && optionalParameter) {
      // A trailing optional Express parameter represents two URL shapes but one
      // mounted selector. The empty URL needs its own OpenAPI operation ID
      // and response contract. It cannot create another permission binding.
      const basePath = path.slice(0, -optionalParameter.length - 3) || '/';
      const pathItem = openApi.paths[basePath] ??= {};
      const baseTarget = standardHttpMethods.has(method) ? pathItem : (pathItem.additionalOperations ??= {});
      if (baseTarget[methodKey] || operationIds.has(optionalPath.operationId)) {
        report('duplicate', first, 'optional path operationId or HTTP operation');
      }
      operationIds.set(optionalPath.operationId, JSON.stringify(['http-optional', first.operation]));
      const parameters = (http.parameters ?? []).filter(item => {
        const parameter = dereference(item, openApi);
        return parameter?.in !== 'path' || parameter.name !== optionalParameter;
      });
      baseTarget[methodKey] = {
        ...http, ...optionalPath, parameters,
        'x-dayside-iam': { variants: extension, registeredOperationId: first.operationId },
      };
    }
  }

  for (const permission of permissions.values()) {
    if (!permission.operations.length) report('missing_operation', permission, permission.id);
    if (permission.sharedWith) {
      const used = new Set(permission.operations.map(operation => operation.owner));
      for (const owner of [permission.owner, ...permission.sharedWith]) {
        if (!used.has(owner)) report('unused_permission_reference', { owner }, permission.id);
      }
      permission.operations.sort((left, right) => key(left).localeCompare(key(right)));
    }
  }
  const documentation = sanitizedDocument(openApi);
  walkApiDocument(documentation, { reference(ref) {
    const target = resolveApiReference(ref, documentation);
    if (target === null || (typeof target !== 'object' && typeof target !== 'boolean')) report('invalid_reference', null, ref);
  } });
  if (issues.length) return { permissions: [], openApi: null, issues, declarations: [...declared.values()] };

  const operations = [...declared.values()].map(({ http: _http, ...entry }) => {
    const permission = permissions.get(entry.action);
    return {
      ...entry,
      ...(entry.additionalActions ? { additionalPermissions: entry.additionalActions.map(id => {
        const p = permissions.get(id);
        return { action: id, resourceType: p.resourceType, scope: p.scope, resolver: p.resolver, effects: p.effects, serviceId: p.serviceId };
      }) } : {}),
      ...(permission ? { serviceId: permission.serviceId, effects: permission.effects, resourceType: permission.resourceType,
        scope: permission.scope, resolver: permission.resolver } : {}),
    };
  });
  const permissionDTOs = [...permissions.values()].map(permission => permissionRecord(permission, actions.get(permission.id).authority));
  const legacy = [...observed.values()].flatMap(row => {
    // Scoped socket effects require a reviewed join after compilation. A
    // removed declaration must not reactivate its original registration.
    if (declared.has(key(row)) || row.channel === 'ws') return [];
    const registered = catalog.legacySurface(row);
    if (registered && (registered.action ?? null) === (row.action ?? null)) return [row];
    if (!row.legacyOperation) return [];
    const alias = { ...row, operation: row.legacyOperation };
    const legacyBinding = catalog.legacySurface(alias);
    return legacyBinding && (legacyBinding.action ?? null) === (row.legacyAction ?? null) ? [alias] : [];
  });
  const result = { operations: immutable(structuredClone(operations)), permissions: immutable(structuredClone(permissionDTOs)), openApi: immutable(structuredClone(documentation)), issues };
  catalog.installContracts({
    actions: [...actions.values()], ...result, resolvers: usedResolvers, legacy, joined,
  });
  const canonical = value => Array.isArray(value) ? value.map(canonical)
    : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(name => [name, canonical(value[name])])) : value;
  const version = createHash('sha256').update(JSON.stringify(canonical({
    actions: [...actions.values()].sort((a, b) => a.id.localeCompare(b.id)),
    operations: [...operations].sort((a, b) => key(a).localeCompare(key(b))),
    permissions: [...permissionDTOs].sort((a, b) => a.id.localeCompare(b.id)),
    openApi: documentation,
  }))).digest('hex');
  registerCatalogTelemetry(catalog, version, operations);
  return { ...result, absent: installed.left.map(({ owner, channel, operation, variant }) => ({ owner, channel, operation, variant })) };
}
