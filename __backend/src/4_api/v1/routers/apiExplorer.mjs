import { Router } from 'express';
import { resolveApiReference, walkApiDocument } from '#system/http/apiDocumentTraversal.mjs';
import { accessErrorStatus } from '#api/utils/accessErrorStatus.mjs';

const methods = new Set(['get', 'head', 'post', 'put', 'patch', 'delete', 'options', 'trace', 'query']);
const anyMethod = 'x-dayside-any-method';
const key = row => JSON.stringify([row.operationId, row.variant]);
const gateResource = ctx => ({ type: 'app', id: 'admin', householdId: ctx.householdId });
const only = (input, fields) => input && typeof input === 'object' && !Array.isArray(input)
  && Object.keys(input).every(field => fields.includes(field));
const ordinary = rule => rule.scope !== 'system'
  && !rule.effects?.some(effect => ['impersonate', 'inject', 'clock', 'provision'].includes(effect));

function validResource(rule, ctx, resource) {
  return resource?.householdId === ctx.householdId && resource.type === rule.resourceType
    && typeof resource.id === 'string' && resource.id.length > 0
    && (rule.scope !== 'person' || resource.ownerId) ? resource : null;
}

// Only registered service names and the fixed Admin app are public identifiers.
// A resolved record can still be private even when its ID has the same syntax.
function displayResource(binding, target, decision, revision) {
  if (!target || binding.scope !== 'household' || decision.policyRevision !== revision
      || decision.effect === 'unavailable' || ['foreign_resource', 'stale_revision'].includes(decision.reason)) return null;
  const { type, id } = target;
  if (type === 'app' && binding.resolver === 'iam.admin' && id === 'admin') return { type, id };
  if (type === 'router' && binding.resolver === 'registered.dispatch' && id === binding.registeredDispatch?.owner
      && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,121}$/.test(id)) return { type, id };
  return null;
}

// Copy only reachable component entries. The original compiled document is
// immutable and has already passed the compiler's example redaction.
function reachableComponents(document, paths) {
  const components = Object.create(null);
  function include(section, name) {
    const source = document.components?.[section];
    if (!source || !Object.hasOwn(source, name) || Object.hasOwn(components[section] ?? {}, name)) return;
    const value = source[name];
    (components[section] ??= Object.create(null))[name] = value;
    visit({ components: { [section]: { [name]: value } } });
  }
  function visit(fragment) {
    walkApiDocument(fragment, {
      reference(ref) {
        if (!ref.startsWith('#/components/')) return;
        const [, , section, encoded] = ref.split('/');
        if (encoded) include(section, encoded.replaceAll('~1', '/').replaceAll('~0', '~'));
      },
      security(requirements) {
        for (const requirement of requirements) {
          for (const scheme of Object.keys(requirement)) include('securitySchemes', scheme);
        }
      },
    });
  }
  visit({ paths });
  return components;
}

function resolveParameter(parameter, document) {
  const visited = new Set();
  while (parameter?.$ref && !visited.has(parameter.$ref)) {
    visited.add(parameter.$ref);
    parameter = resolveApiReference(parameter.$ref, document);
  }
  return parameter;
}

function filteredDocument(document, visible) {
  const paths = {};
  for (const [path, item] of Object.entries(document.paths)) {
    for (const [method, operation] of Object.entries(item)) {
      if (!methods.has(method) && method !== anyMethod) continue;
      const { variants = {}, registeredOperationId } = operation['x-dayside-iam'] ?? {};
      // An optional empty-path document shares its compiler-owned mounted
      // selector; only that registered operation participates in visibility.
      const operationId = registeredOperationId ?? operation.operationId;
      const selected = Object.entries(variants).filter(([variant, metadata]) => {
        const binding = visible.get(key({ operationId, variant }));
        if (!binding) return false;
        if (method !== anyMethod) return true;
        // The extension describes one public mount. It cannot stand in for
        // an explicit verb, even if the operation ID appears elsewhere.
        return binding.rule.access === 'public' && metadata.access === 'public'
          && binding.rule.operation === '* ' + path && !registeredOperationId;
      });
      if (!selected.length) continue;
      const filtered = Object.fromEntries(selected.map(([variant, metadata]) => {
        const { actions, rule } = visible.get(key({ operationId, variant }));
        const { additionalActions, additionalActionConditions: _conditions, ...rest } = metadata;
        if (!additionalActions) return [variant, rest];
        const allowed = additionalActions.filter(action => actions.includes(action));
        const conditions = Object.fromEntries(Object.entries(rule.additionalActionConditions ?? {})
          .filter(([action]) => allowed.includes(action)));
        return [variant, { ...rest, additionalActions: allowed,
          ...(Object.keys(conditions).length ? { additionalActionConditions: conditions } : {}) }];
      }));
      // Shared prose, examples and response schemas may describe hidden variants
      // or additional permissions. Retain only safe selector and transport
      // metadata until the viewer is authorized for the entire operation.
      const complete = selected.length === Object.keys(variants).length && selected.every(([variant, metadata]) =>
        (metadata.additionalActions ?? []).every(action => visible.get(key({ operationId, variant })).actions.includes(action)));
      const selector = selected[0][1].selector;
      const selectorSchema = selector && { type: 'string', enum: selected.map(([variant]) => variant) };
      const safe = complete ? operation : {
        operationId: operation.operationId,
        security: operation.security,
        responses: { default: { description: 'Response' } },
        parameters: [
          ...(operation.parameters ?? []).map(parameter => resolveParameter(parameter, document))
            .filter(parameter => parameter?.in === 'path').map(({ name, in: location, required }) =>
            ({ name, in: location, required, schema: { type: 'string' } })),
          ...(selector && selector.in !== 'body' ? [{ name: selector.name, in: selector.in, required: true, schema: selectorSchema }] : []),
        ],
        ...(selector?.in === 'body' ? { requestBody: { required: true, content: { 'application/json': {
          schema: { type: 'object', required: [selector.name], properties: { [selector.name]: selectorSchema } },
        } } } } : {}),
      };
      (paths[path] ??= {})[method] = { ...safe, 'x-dayside-iam': {
        variants: filtered, ...(registeredOperationId ? { registeredOperationId } : {}),
      } };
    }
  }
  return { openapi: document.openapi, info: document.info, paths, components: reachableComponents(document, paths) };
}

export function createApiExplorerRouter({ catalog, accessService, resolveTarget, policies, current, roleIds, takeDispatch = () => null, discoverTargets = async () => [], assumption = null }) {
  const router = Router();
  const rules = () => catalog.inventory().contracts?.filter(rule => rule.channel === 'http' && ordinary(rule)) ?? [];

  async function resolve(ctx, rule, params) {
    if (rule.selector && Object.hasOwn(params, rule.selector.name) && params[rule.selector.name] !== rule.selector.value) {
      return { resource: null, unresolved: false };
    }
    try {
      const input = rule.selector ? { ...params, [rule.selector.name]: rule.selector.value } : params;
      const raw = await resolveTarget(ctx, rule, input);
      return { resource: validResource(rule, ctx, raw), unresolved: raw == null };
    } catch (error) {
      if (error.code !== 'invalid_access_resource' && error.name !== 'EntityNotFoundError') throw error;
      return { resource: null, unresolved: Object.keys(params).length === 0 };
    }
  }

  async function visiblePermission(ctx, rule, policy, params = {}, resolved = null, explain = row => accessService.explain(row)) {
    const action = catalog.action(rule.action);
    if (!action?.callerKinds.includes('account') || !action.surfaces.includes('browser')) return false;
    const { resource, unresolved } = resolved ?? await resolve(ctx, rule, params);
    if (!resource && (!unresolved || Object.keys(params).length)) return false;
    if ((action.authority || action.id.startsWith('admin.')) && (ctx.membership?.ageClass !== 'adult'
        || !ctx.membership.roles.some(role => role === 'owner' || action.authority !== 'owner' && role === 'admin'))) return false;
    const candidates = resource ? [resource] : [
      ...(await discoverTargets(ctx, rule, policy)).map(value => validResource(rule, ctx, value)).filter(Boolean),
      { type: rule.resourceType, id: null, householdId: ctx.householdId, ownerId: ctx.membership?.personId },
    ];
    for (const target of candidates) {
      const decision = await explain({ ctx, action: rule.action, policy, resource: target });
      if (target.id
        ? decision.effect === 'allow' || (decision.matchedGrants?.effect === 'allow'
          && ['approval_required', 'strong_sign_in_required'].includes(decision.reason))
        : decision.conditional && decision.matchedGrants?.effect === 'allow') return true;
    }
    return false;
  }

  async function visibility(ctx, policy) {
    const visible = new Map();
    // Many operations share one permission and target. The caller and policy are
    // fixed for this listing, so each distinct question is evaluated once.
    const decisions = new Map();
    const explain = row => {
      const id = JSON.stringify([row.action, row.resource]);
      if (!decisions.has(id)) decisions.set(id, accessService.explain(row));
      return decisions.get(id);
    };
    const permitted = rule => visiblePermission(ctx, rule, policy, {}, null, explain);
    for (const rule of rules()) {
      if (rule.access === 'public') visible.set(key(rule), { rule, actions: [] });
      if (rule.access !== 'protected' || !await permitted(rule)) continue;
      const additional = [];
      for (const permission of rule.additionalPermissions ?? []) {
        if (ordinary(permission) && await permitted({ ...rule, ...permission })) additional.push(permission.action);
      }
      visible.set(key(rule), { rule, actions: [rule.action, ...additional] });
    }
    return visible;
  }

  async function gate(req, action, invoke) {
    try {
      const identity = req.authIdentity;
      if (!identity?.session || identity.actor?.kind !== 'account' || identity.householdId !== req.householdId
        || !identity.membership?.active || !current(identity)) return { status: 403 };
      const ctx = { ...identity, surface: 'browser' };
      const revalidate = () => current(identity);
      const dispatch = takeDispatch(req);
      const effect = async ({ ctx: effective = ctx } = {}) => {
        const policy = policies.readForDecision(ctx.householdId);
        if (action !== 'explorer.view') {
          const view = await accessService.explain({ ctx, action: 'explorer.view', resource: gateResource(ctx), policy });
          if (view.effect !== 'allow' || view.conditional) return { status: 403 };
        }
        const result = await invoke(effective, policy);
        if (!revalidate()) return { status: 403 };
        if (effective.assumption && !await assumption?.resolve({ identity: ctx, handle: req.headers['x-explorer-assumption'],
          resource: gateResource(ctx), action })) return { status: 403 };
        if (policies.readForDecision(ctx.householdId).revision !== policy.revision) return { status: effective.assumption ? 403 : 409 };
        return result;
      };
      if (dispatch) return await dispatch({ ctx, revalidate, invoke: effect });
      if (req.headers['x-explorer-assumption'] !== undefined) return { status: 403 };
      return await accessService.runAuthorized({ ctx, action, resource: gateResource(ctx), revalidate }, effect);
    } catch (error) {
      return { status: accessErrorStatus(error) ?? 503 };
    }
  }

  const handle = (action, invoke) => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const result = await gate(req, action, (ctx, policy) => invoke(ctx, policy, req));
    return res.status(result.status ?? 200).json(result);
  };

  router.post('/assumption', handle('explorer.assume', async (ctx, _policy, req) => {
    const input = req.body;
    if (!assumption || !only(input, ['roleId', 'subjectId', 'resource', 'reason', 'expiresAt'])
        || !only(input.resource, ['type', 'id', 'householdId', 'ownerId', 'binding'])) return { status: 403 };
    const opaqueHandle = await assumption.issue({ ...input, identity: ctx });
    return opaqueHandle ? { opaqueHandle } : { status: 403 };
  }));
  router.delete('/assumption', handle('explorer.assume', async (ctx, _policy, req) => {
    return assumption?.revoke(req.headers['x-explorer-assumption'], ctx) ? { status: 200 } : { status: 403 };
  }));

  router.get('/catalog', handle('explorer.view', async (ctx, policy) => {
    const document = catalog.openApi();
    if (!document) return { status: 503 };
    const visible = await visibility(ctx, policy);
    const permissions = catalog.permissions().flatMap(permission => {
      const operations = permission.operations.filter(row => visible.get(key(row))?.actions.includes(permission.id));
      return operations.length ? [{ ...permission, operations }] : [];
    });
    return { openApi: filteredDocument(document, visible), permissions };
  }));

  router.post('/explain', handle('explorer.simulate', async (ctx, policy, req) => {
    const refusal = (status, reason, operationId = null) => {
      accessService.telemetry.start({ mode: 'simulation', operationId }).finish({ effect: 'deny', reason, policyRevision: policy.revision });
      return { status };
    };
    const input = req.body;
    if (!only(input, ['operationId', 'variant', 'params', 'roleId'])
        || typeof input.operationId !== 'string' || typeof input.variant !== 'string'
        || !input.params || typeof input.params !== 'object' || Array.isArray(input.params)
        || Object.entries(input.params).some(([name, value]) => !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name)
          || /^(?:actor|identity|ctx|policy|session|evidence|proof|authorization|credential|deviceOwner|binding|token|password|secret|__proto__)$/i.test(name)
          || !['string', 'number', 'boolean'].includes(typeof value)
          || (['householdId', 'homeId', 'hid', 'household'].includes(name) && value !== ctx.householdId))) return refusal(403, 'forbidden');
    const visible = await visibility(ctx, policy);
    const rule = rules().find(row => key(row) === key(input));
    if (!rule || !visible.has(key(rule))) return refusal(404, 'unknown_operation');
    if (input.roleId !== undefined && input.roleId !== null
        && !roleIds(policy).includes(input.roleId)) return refusal(403, 'forbidden', rule.operationId);
    const trace = accessService.telemetry.start({ mode: 'simulation', operationId: rule.operationId });
    if (rule.access === 'public') {
      const result = { effect: 'allow', reason: 'public', sources: [], policyRevision: policy.revision,
        conditional: false, roleSources: [], exceptions: [], mandatoryLimits: [], unmetConditions: [], mode: 'simulation' };
      trace.finish(result);
      return result;
    }
    const resolved = await resolve(ctx, rule, input.params);
    const { resource } = resolved;
    if (!await visiblePermission(ctx, rule, policy, input.params, resolved)) return refusal(404, 'foreign_resource', rule.operationId);
    const operation = Object.values(catalog.openApi().paths).flatMap(path => Object.values(path))
      .find(row => row.operationId === rule.operationId);
    const transports = operation?.security ?? [];
    const browserTransport = transports.some(requirement => Object.keys(requirement).every(scheme => ['session', 'sessionCookie'].includes(scheme)));
    // The grant covers the whole service here, but the request can still name something the handler refuses.
    const namesTarget = binding => binding.registeredDispatch && rule.operation.includes(':') ? ['verified_resource'] : [];
    const missingTransport = browserTransport ? [] : [...new Set(transports.flatMap(requirement => Object.keys(requirement)))];
    async function explainPermission(binding, target, telemetryTrace) {
      const { matchedGrants, resource: _resource, ...decision } = await telemetryTrace.run(() => accessService.explain({
        ctx, action: binding.action, policy, roleId: input.roleId ?? null, telemetryTrace,
        resource: target ?? { type: binding.resourceType, id: null, householdId: ctx.householdId },
      }));
      const open = [...missingTransport, ...namesTarget(binding)];
      const resource = displayResource(binding, target, decision, policy.revision);
      return { ...decision, ...(resource && { resource }), conditional: decision.conditional || open.length > 0,
        unmetConditions: [...new Set([...decision.unmetConditions, ...open])] };
    }
    const primary = await explainPermission(rule, resource, trace);
    const result = { ...primary, mode: 'simulation' };
    if (rule.additionalPermissions?.length) {
      const decisions = [];
      let unresolved = false;
      for (const permission of rule.additionalPermissions) {
        // Additional access gates are independently resolved and evaluated.
        // Their outcome describes optional disclosure, not the primary action.
        if (!visible.get(key(rule)).actions.includes(permission.action)) {
          unresolved = true;
          continue;
        }
        const binding = { ...rule, ...permission };
        const target = await resolve(ctx, binding, input.params);
        if (!await visiblePermission(ctx, binding, policy, input.params, target)) {
          unresolved = true;
          continue;
        }
        const additionalTrace = accessService.telemetry.start({ mode: 'simulation', operationId: rule.operationId });
        decisions.push({ action: permission.action, ...await explainPermission(binding, target.resource, additionalTrace) });
      }
      result.additionalPermissions = { decisions, unresolved };
    }
    return result;
  }));
  return router;
}
