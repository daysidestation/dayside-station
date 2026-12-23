import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { relative, isAbsolute } from 'node:path';
import { routerHandoff } from '#system/http/routerHandoff.mjs';
import { fixedHttpPrefixPattern, isFixedHttpRefusal } from '#system/http/fixedHttpRefusal.mjs';
import { requestContextTarget } from '#system/http/middleware/requestContext.mjs';
import { inspectableRouterMountPath, httpSelectorRegistry } from '#system/http/inspectableRouterMount.mjs';
import { chosenRouter, isAddressHandoff, httpMiddlewareOperations, isTerminalHttpMount, requestHttpMethods } from '#system/http/terminalHttpMount.mjs';

import { registeredBindingDTO } from './registeredDispatch.mjs';
import { inheritHttp } from './inheritedHttp.mjs';
import { contractParentKey, dispatchContract, noteOperation, supportsExplorerAssumption } from './contractDispatch.mjs';
import { selectHttpContract } from './routerPolicies.mjs';
import { refusalForStatus } from '#apps/auth/AccessTelemetry.mjs';
import { accessErrorStatus } from '#api/utils/accessErrorStatus.mjs';
import { financeHandoffBinding, financeHandoffAdmitted } from '#api/middleware/sensitiveBrowserAccess.mjs';
import { httpRouteGuardBinding } from '#api/middleware/accessGuard.mjs';
import { isStationIngress } from '#api/middleware/screenIdentityResolver.mjs';
import { stationBootstrapPolicy } from '#apps/auth/ActionCatalog.mjs';

const capturing = new WeakSet();
const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));
function registrationSource() {
  for (const line of new Error().stack.split('\n').slice(1)) {
    const match = line.match(/(?:file:\/\/)?(\/[^()]+?):\d+:\d+\)?$/);
    if (!match) continue;
    const source = relative(repoRoot, match[1]);
    if (!source.startsWith('..') && !isAbsolute(source) && !source.includes('node_modules/')
        && !source.endsWith('/httpSurfaceCapture.mjs')) return source;
  }
  return null;
}

function sourceOwner(source) {
  const parts = source?.split('/') ?? [];
  if (parts[0] === '__capabilities') return parts.slice(0, 2).join('/');
  if (parts[0] === '__app_modules') return parts.slice(0, 3).join('/');
  if (['__backend', 'frontend', 'shared', 'tools'].includes(parts[0])) return parts[0];
  return null;
}

const absent = Symbol('mount path unavailable');
const concatenated = (parent, child) => `${parent.replace(/\/$/, '')}/${child.replace(/^\/+|\/+$/g, '')}`;
const pathsFor = value => Array.isArray(value) ? value.flat(Infinity) : [value];
const literalPath = path => typeof path === 'string' && path.startsWith('/');

export async function captureExpressAssembly({ Router, assemble, catalog, policyRuntime, edgeOperations = [] }) {
  // Root-level tests and installed owner server modules may resolve separate
  // Express installations. Capture both even when the caller passes only one.
  const appRouter = createRequire(new URL('../../../../package.json', import.meta.url))('express').Router;
  const backendRouter = createRequire(import.meta.url)('express').Router;
  const prototypes = new Set([Router.prototype, appRouter.prototype, backendRouter.prototype]);
  if ([...prototypes].some(proto => capturing.has(proto))) throw new Error('Express route capture is already active');
  const mounts = new WeakMap();
  const originals = new Map();
  const sources = new WeakMap();
  for (const prototype of prototypes) {
    const originalUse = prototype.use;
    const originalRoute = prototype.route;
    originals.set(prototype, { originalUse, originalRoute });
    prototype.route = function (path) {
      const route = originalRoute.call(this, path);
      sources.set(route, registrationSource());
      return route;
    };
    capturing.add(prototype);
    prototype.use = function (first, ...args) {
      const start = this.stack.length;
      const result = originalUse.call(this, first, ...args);
      const values = pathsFor(first);
      const paths = typeof values[0] === 'function' ? ['/'] : values;
      for (const layer of this.stack.slice(start)) {
        mounts.set(layer, paths);
        sources.set(layer, registrationSource());
      }
      return result;
    };
  }
  let result;
  try { result = await assemble(); }
  finally {
    for (const [prototype, { originalUse, originalRoute }] of originals) {
      prototype.use = originalUse;
      prototype.route = originalRoute;
      capturing.delete(prototype);
    }
  }

  const binding = policyRuntime?.();
  const liveCatalog = typeof catalog === 'function' ? catalog() : catalog;
  const root = result.router ?? result;
  const survey = options => surveyRoutes({ root, Router, mounts, sources, edgeOperations, ...options });
  // The full rules for the same routes, without installing any of them.
  const advise = advice => survey({ binding: advice, liveCatalog: advice.runtime.catalog, advisory: true });
  if (policyRuntime && !binding && !liveCatalog) {
    // Disabled installations cannot interpret an assumption header as an
    // authorization using the issuer's ordinary legacy grants.
    if (Array.isArray(root?.stack)) installAssumptionGuard(root, null);
    return { result, mounted: [], opaque: [], advise };
  }
  if (!Array.isArray(root?.stack)) throw new Error('No assembled Express router to inspect');
  const observed = survey({ binding, liveCatalog });
  if (policyRuntime) installAssumptionGuard(root, binding?.runtime);
  return { result, ...observed, advise };
}

function surveyRoutes({ root, Router, mounts, sources, binding, liveCatalog, edgeOperations, advisory = false }) {
  const registrations = liveCatalog.inventory();
  const byOperation = new Map();
  for (const row of registrations.surfaces.filter(entry => entry.channel === 'http')) {
    const entries = byOperation.get(row.operation) ?? [];
    entries.push(row);
    byOperation.set(row.operation, entries);
  }

  const mounted = [];
  const opaque = [];
  const inherited = binding && inheritHttp(binding, opaque);
  const uninspectable = (parentPath, reason) => opaque.push({ channel: 'http', parentPath, reason });
  // A terminal without its own verified dispatch binding is unbound. Never
  // infer authority or install an inherited rule for such a handler.
  function observeUnboundTerminal(method, path, layer) {
    const source = sources.get(layer) ?? null;
    mounted.push({ channel: 'http', surfaceId: 'unattributed-http', operation: `${method} ${path}`,
      source, sourceOwner: sourceOwner(source), unboundTerminal: true });
  }
  function registerTerminalPrefix(path, layer) {
    const prefix = path.replace(/\/$/, '') || '/';
    const pattern = prefix === '/' ? '/{*splat}' : prefix + '{/*splat}';
    // Node delivers CONNECT via its separate connect event, never to Express's
    // request listener. The other parser-supported methods may reach .use().
    for (const method of requestHttpMethods) observeUnboundTerminal(method, pattern, layer);
  }
  function matching(method, path) {
    const direct = byOperation.get(`${method} ${path}`);
    if (direct || !path.startsWith('/api/v1/')) return direct ?? [];
    return byOperation.get(`${method} ${path.slice('/api/v1'.length)}`) ?? [];
  }
  function unavailableMarker(row, path, fixedRefusal) {
    if (row?.kind !== 'unavailable') return {};
    if (fixedRefusal) return { unavailable: true };
    uninspectable(path, 'unavailable_handler_unverified');
    return {};
  }
  function register(method, path, fixedRefusal = false, layer = null, variants = null, stationIngress = false) {
    const matches = matching(method, path);
    // Bind explicit variant registrations against the dispatcher selector keys
    // before considering the older caller-kind based HTTP distinction.
    if (variants && matches.some(row => row.variant)) {
      const surfaces = new Set(matches.map(row => row.surfaceId));
      const parents = matches.filter(row => !row.variant);
      if (parents.length > 1) uninspectable(path, 'ambiguous_registration');
      if (parents.length === 1) mounted.push({ channel: 'http', surfaceId: parents[0].surfaceId, operation: parents[0].operation, variant: '',
        ...unavailableMarker(parents[0], path, fixedRefusal) });
      for (const variant of variants) {
        const candidates = matches.filter(row => row.variant === variant);
        if (candidates.length > 1) uninspectable(path, 'ambiguous_registration');
        const candidate = candidates.length === 1 ? candidates[0] : null;
        mounted.push({ channel: 'http', operation: candidate?.operation ?? `${method} ${path}`, variant,
          surfaceId: candidate?.surfaceId ?? (surfaces.size === 1 ? [...surfaces][0] : 'unattributed-http'),
          ...unavailableMarker(candidate, path, fixedRefusal) });
      }
      return;
    }
    if (matches.length > 1) {
      const callers = new Set(matches.map(row => row.httpCallerKind));
      if (!callers.has(undefined) && callers.size === matches.length) {
        for (const row of matches) mounted.push({ channel: 'http', surfaceId: row.surfaceId, operation: row.operation });
        return;
      }
      uninspectable(path, 'ambiguous_registration');
    }
    if (!matches.length && inherited) {
      mounted.push(inherited.classify(method, path, layer, fixedRefusal, stationIngress));
      return;
    }
    const row = matches.length === 1 ? matches[0] : null;
    mounted.push({ channel: 'http', surfaceId: row?.surfaceId ?? 'unattributed-http',
      operation: row?.operation ?? `${method} ${path}`, ...unavailableMarker(row, path, fixedRefusal) });
  }

  const headPaths = new Set();
  const contractLayers = new Map();
  const observedRouteLayers = new Map();
  const precedingFinanceHandoffs = new Map();
  const observedFinanceHandoffs = new Map();
  // Use Express's matcher with the original owning router's settings. Mount
  // prefixes use middleware matching (non-strict and non-ending), while the
  // leaf uses its router's route matching. Replay each captured prefix, since
  // different nested routers can have different case-sensitivity settings.
  const matchers = new Map();
  function pathMatcher(path, owner, prefix = false) {
    const caseSensitive = Boolean(owner.caseSensitive);
    const strict = !prefix && Boolean(owner.strict);
    const key = JSON.stringify([path, caseSensitive, strict, prefix]);
    if (!matchers.has(key)) {
      const router = Router({ caseSensitive, strict });
      if (prefix) router.use(path, (_req, _res, next) => next());
      else router.route(path);
      const layer = router.stack.at(-1);
      matchers.set(key, actual => typeof actual === 'string' && layer.match(actual) ? layer.path : null);
    }
    return matchers.get(key);
  }
  function matchesMount(prefixes, base, path) {
    if (typeof base !== 'string' || typeof path !== 'string') return false;
    let remaining = base + path;
    let matchedBase = '';
    for (const match of prefixes) {
      const consumed = match(remaining);
      if (consumed === null || (remaining[consumed.length] && remaining[consumed.length] !== '/')) return false;
      remaining = remaining.slice(consumed.length);
      if (!remaining.startsWith('/')) remaining = '/' + remaining;
      matchedBase += consumed.replace(/\/$/, '');
    }
    return matchedBase === base && remaining === path;
  }
  function observe(method, path, fixed, layer, owningRouter = null, prefixes = [], routePath = path, stationIngress = false) {
    const start = mounted.length;
    const registry = httpSelectorRegistry(layer?.route, method);
    const variants = registry instanceof Map ? [...registry.keys()] : registry ? Object.keys(registry) : null;
    register(method, path, fixed, layer, variants, stationIngress);
    const source = sources.get(layer?.route ?? layer) ?? null;
    const owner = sourceOwner(source);
    const rows = mounted.slice(start);
    if (binding && layer?.route) {
      const methods = contractLayers.get(layer) ?? { original: layer.handle, methods: new Map() };
      const parents = methods.methods.get(method) ?? new Map();
      for (const row of rows) {
        const parent = { surfaceId: row.surfaceId, channel: 'http', operation: `${method} ${path}` };
        const routeMatcher = pathMatcher(routePath, owningRouter);
        parents.set(contractParentKey(parent), { parent, prefixes, routeMatcher, legacyKey: row });
      }
      methods.methods.set(method, parents);
      contractLayers.set(layer, methods);
    }
    for (const row of rows) {
      if (layer?.route) observedRouteLayers.set(row, layer);
      const handoffs = precedingFinanceHandoffs.get(row.operation);
      if (handoffs?.length === 1) observedFinanceHandoffs.set(row, handoffs[0]);
      if (source) row.source = source;
      if (owner) row.sourceOwner = owner;
      const operation = `${method} ${path}`;
      if (stationIngress && stationBootstrapPolicy(operation)) row.stationIngress = true;
      if (row.operation !== operation) row.mountedOperation = operation;
      if (registry && row.variant === undefined) row.variants = variants;
    }
  }
  const handedOn = new Set();
  function visit(router, parent = '/', pathRouters = [], prefixes = [], stationIngress = false) {
    if (pathRouters.includes(router)) return uninspectable(parent, 'cyclic_router_mount');
    for (const [index, layer] of router.stack.entries()) {
      if (layer.route) {
        const { path, methods, stack } = layer.route;
        if (stack.at(-1)?.handle === routerHandoff) {
          // Handoffs are guards, not endpoint observations. Record only the
          // actual factory-created first handler with its exact live binding.
          const handler = stack[0]?.handle;
          const entry = financeHandoffBinding(handler);
          if (stack.length === 2 && entry && liveCatalog.surface(entry) === entry
              && literalPath(path) && Object.keys(methods).length === 1) {
            const method = Object.keys(methods)[0].toUpperCase();
            let full = concatenated(parent, path);
            if (!router.strict && full !== '/') full = full.replace(/\/$/, '');
            if (entry.operation === method + ' ' + full && stack.every(item => item.method === method.toLowerCase())) {
              const existing = precedingFinanceHandoffs.get(entry.operation) ?? [];
              existing.push(handler);
              precedingFinanceHandoffs.set(entry.operation, existing);
            }
          }
          continue;
        }
        const hasFixedRefusal = handlers => handlers.length === 1 && isFixedHttpRefusal(handlers[0].handle);
        const fixedRefusalFor = method => hasFixedRefusal(stack.filter(handler => !handler.method || handler.method === method));
        for (const route of pathsFor(path)) {
          if (!literalPath(route)) { uninspectable(parent, 'nonliteral_route'); continue; }
          let full = concatenated(parent, route);
          if (!router.strict && full !== '/') full = full.replace(/\/$/, '');
          if (methods._all) {
            if (hasFixedRefusal(stack)) observe('*', full, true, layer, router, prefixes, route, stationIngress);
            else opaque.push({ channel: 'http', parentPath: parent, operation: '* ' + full, reason: 'wildcard_method' });
            continue;
          }
          for (const method of Object.keys(methods)) observe(method.toUpperCase(), full, fixedRefusalFor(method), layer, router, prefixes, route, stationIngress);
          if (methods.get && !methods.head && !headPaths.has(full)) observe('HEAD', full, fixedRefusalFor('get'), layer, router, prefixes, route, stationIngress);
          if (methods.head) headPaths.add(full);
        }
        continue;
      }
      const handle = layer.handle?.[requestContextTarget] ?? layer.handle;
      const child = chosenRouter(handle) ?? handle;
      // Express only calls four-argument handlers while processing an error.
      if (child?.length === 4 && !Array.isArray(child.stack)) continue;
      const middleware = httpMiddlewareOperations(child);
      if (middleware !== undefined) {
        for (const mount of mounts.get(layer) ?? [inspectableRouterMountPath(layer) ?? absent]) {
          if (!literalPath(mount)) { uninspectable(parent, 'unknown_middleware_mount'); continue; }
          for (const { method, path, binding, refusal = false } of middleware) {
            const prefix = concatenated(parent, mount);
            const full = path === '' ? prefix : concatenated(prefix, path);
            const operation = method + ' ' + full;
            // An independently dispatched middleware operation can provide its
            // own exact registered binding. Never infer one from the pathname.
            const registered = binding && liveCatalog.surface?.(binding);
            if (!registered || registered.operation !== operation || registered.channel !== 'http'
                || registered !== binding || registered.kind !== (refusal ? 'unavailable' : 'command')) {
              observeUnboundTerminal(method, full, layer);
              continue;
            }
            const source = sources.get(layer) ?? null;
            mounted.push({ channel: 'http', surfaceId: registered.surfaceId, operation, source, sourceOwner: sourceOwner(source),
              ...(refusal ? { unavailable: true } : { mountedBinding: registeredBindingDTO(registered) }) });
          }
        }
        continue;
      }
      const fixed = isFixedHttpRefusal(child);
      const terminal = fixed || isTerminalHttpMount(child);
      if (!terminal && !Array.isArray(child?.stack)) {
        // A path-scoped opaque handler can itself terminate requests.
        for (const path of mounts.get(layer) ?? []) {
          if (typeof path === 'string' && path === '/') continue;
          opaque.push({ channel: 'http', parentPath: literalPath(path) ? concatenated(parent, path) : parent,
            reason: 'opaque_middleware', source: sources.get(layer) ?? null });
        }
        continue;
      }
      for (const path of mounts.get(layer) ?? [inspectableRouterMountPath(layer) ?? absent]) {
        if (!literalPath(path)) {
          const kind = terminal ? 'terminal' : 'router';
          uninspectable(parent, (path === absent ? 'unknown_' : 'nonliteral_') + kind + '_mount');
          continue;
        }
        const full = concatenated(parent, path);
        if (fixed) {
          const pattern = fixedHttpPrefixPattern(full);
          const matches = pattern ? matching('*', pattern) : [];
          if (matches.length === 1 && matches[0].kind === 'unavailable') observe('*', pattern, true, layer);
          else uninspectable(full, pattern ? 'unverified_fixed_prefix' : 'nonliteral_terminal_mount');
        } else if (terminal) registerTerminalPrefix(full, layer);
        else {
          // The genuine gate and station router must be adjacent layers of
          // the same router with the same exact, singly mounted literal path.
          const previous = router.stack[index - 1];
          const previousMounts = previous && mounts.get(previous);
          const checkedStationMount = full === '/api/v1/device/station' && mounts.get(layer)?.length === 1
            && previousMounts?.length === 1 && previousMounts[0] === path && isStationIngress(previous?.handle);
          const start = mounted.length;
          visit(child, full, [...pathRouters, router], binding ? [...prefixes, pathMatcher(path, router, true)] : [], checkedStationMount);
          if (isAddressHandoff(child)) mounted.slice(start).forEach(row => handedOn.add(row));
        }
      }
    }
  }
  visit(root);
  const owned = new Set(mounted.filter(row => !handedOn.has(row)).map(row => row.operation));
  for (let i = mounted.length - 1; i >= 0; i--) {
    if (handedOn.has(mounted[i]) && owned.has(mounted[i].operation)) mounted.splice(i, 1);
  }
  for (const { method, path } of edgeOperations) register(method, path);
  if (advisory) {
    const routes = new Map();
    for (const [row, layer] of observedRouteLayers) routes.set(layer, [...(routes.get(layer) ?? []), row]);
    return { mounted, opaque, routes, rules: inherited };
  }
  inherited?.install();
  function mountedGuard(row, layer) {
    if (row.mountedOperation || row.variant || row.variants) return null;
    const method = row.operation.split(' ', 1)[0].toLowerCase();
    // A preceding route handler could terminate the request before a later
    // guard runs. Only the first effective handler is independent evidence.
    const first = layer.route.stack.find(handler => !handler.method || handler.method === method
      || method === 'head' && handler.method === 'get' && !layer.route.methods.head);
    const guarded = httpRouteGuardBinding(first?.handle);
    const registered = liveCatalog.surface?.(row);
    if (!registered) return null;
    if (registered.surfaceId === 'finance-household') {
      return financeHandoffBinding(observedFinanceHandoffs.get(row)) === registered ? registered : null;
    }
    if (guarded === registered || inherited?.registeredBinding(layer, row) === registered) return registered;
    return null;
  }
  for (const [row, layer] of observedRouteLayers) {
    const guarded = mountedGuard(row, layer);
    if (guarded) row.mountedBinding = registeredBindingDTO(guarded);
  }
  if (binding) for (const [layer, { original, methods }] of contractLayers) {
    const legacy = layer.handle;
    const { runtime } = binding;
    // With every owner's contract installed, a route none of them declares is a mistake. It does not run.
    const refusesUndeclared = () => binding.enforce && runtime.contractsComplete?.() === true;
    const undeclared = res => {
      runtime.accessService.telemetry?.start().finish({ effect: 'deny', reason: 'unknown_operation' });
      return res.sendStatus(403);
    };
    layer.handle = async function contractHttp(req, res, next) {
      const candidates = [...(methods.get(req.method) ?? methods.get('*') ?? new Map()).values()];
      const selected = candidates.filter(candidate => runtime.catalog.contractVariants(candidate.parent).length);
      if (!selected.length) {
        const retired = candidates.some(({ legacyKey }) => runtime.catalog.legacySurface(legacyKey) && !runtime.catalog.surface(legacyKey));
        if (retired) return res.sendStatus(403);
        // Express also visits a POST layer for HEAD. That is no use of this route.
        return refusesUndeclared() && candidates.length ? undeclared(res) : legacy.call(this, req, res, next);
      }
      // A layer under multiple literal mounts has separate operation keys.
      // Ambiguous aliases cannot inherit another mount's contract.
      const matches = candidates.filter(candidate => matchesMount(candidate.prefixes, req.baseUrl, req.path) && candidate.routeMatcher(req.path) !== null);
      if (matches.length !== 1) {
        runtime.accessService.telemetry?.start().finish({ effect: 'deny', reason: 'drift' });
        return res.sendStatus(403);
      }
      const { parent, legacyKey } = matches[0];
      if (!runtime.catalog.contractVariants(parent).length) {
        const retained = runtime.catalog.surface(legacyKey);
        if (selected.some(candidate => runtime.catalog.registeredDispatchSurface(candidate.parent))
            && (!retained || runtime.catalog.registeredDispatchSurface(legacyKey))) return res.sendStatus(403);
        if (runtime.catalog.legacySurface(legacyKey) && !retained) return res.sendStatus(403);
        return refusesUndeclared() ? undeclared(res) : legacy.call(this, req, res, next);
      }
      const joined = runtime.catalog.registeredDispatchSurface(parent);
      if (joined) {
        noteOperation(runtime.catalog, parent);
        if (runtime.catalog.legacySurface(legacyKey) !== joined || mountedGuard(legacyKey, layer) !== joined
            || req.headers['x-explorer-assumption'] !== undefined) return res.sendStatus(403);
        if (joined.surfaceId === 'finance-household'
            && !financeHandoffAdmitted(req, observedFinanceHandoffs.get(legacyKey), joined)) return res.sendStatus(403);
        return legacy.call(this, req, res, next);
      }
      const selectKey = () => selectHttpContract(runtime.catalog, parent, req);
      let dispatched = false;
      const earlyTrace = runtime.accessService.telemetry?.start({
        operationId: runtime.catalog.contractVariants(parent)[0]?.operationId,
      });
      if (earlyTrace) res.once('finish', () => {
        if (dispatched) return;
        const refusal = refusalForStatus(res.statusCode);
        if (refusal) earlyTrace.finish(selectKey() ? refusal : { effect: 'deny', reason: 'unknown_operation' });
      });
      const adapter = runtime.contractHttpAdapters?.[contractParentKey(parent)];
      const handle = req.headers['x-explorer-assumption'];
      const assuming = handle !== undefined && parent.operation !== 'DELETE /api/v1/admin/api-explorer/assumption';
      if (assuming && (!runtime.explorerAssumption || !supportsExplorerAssumption(parent) || !adapter)) {
        runtime.explorerAssumption?.refuse(req.authIdentity, handle);
        return res.sendStatus(403);
      }
      const invoke = () => original.call(this, req, res, next);
      const dispatch = ({ ctx, input, resolve, operationId, revalidate, verifyPermission, preview = false, invoke: effect = invoke }) => {
        const key = selectKey();
        dispatched = true;
        return dispatchContract({ key, ctx, input, resolve, operationId, preview, verifyPermission, invoke: effect,
          revalidate: async () => selectKey()?.variant === key?.variant && (!revalidate || await revalidate()),
          catalog: runtime.catalog, accessService: runtime.accessService,
          assumption: assuming ? { resolve: input => runtime.explorerAssumption.resolve({ ...input, handle }) } : null });
      };
      try {
        if (typeof adapter === 'function') return await adapter({ req, res, next, parent, selectKey, dispatch, invoke, runtime, primary: binding.primary });
        // Public and fixed refusals need no delegated identity adapter.
        if (selectKey() && runtime.catalog.contractOperation(selectKey())?.access === 'public') return await dispatch({});
        return res.sendStatus(403);
      } catch (error) {
        if (res.headersSent) return next(error);
        return res.sendStatus(accessErrorStatus(error) ?? 503);
      }
    };
  }
  return { mounted, opaque, registrations: binding ? binding.runtime.catalog.inventory() : registrations };
}

// These reviewed account handlers consume the authorized context at their
// effect boundary. Existing device routes and legacy handlers have no such
// contract: reject the header before they can execute.
function installAssumptionGuard(root, runtime) {
  root.use((req, res, next) => {
    const handle = req.headers['x-explorer-assumption'];
    if (handle === undefined) return next();
    const operation = `${req.method} ${req.path}`;
    const parent = { surfaceId: 'http.access', channel: 'http', operation };
    const permitted = operation === 'DELETE /api/v1/admin/api-explorer/assumption' || supportsExplorerAssumption(parent);
    if (typeof handle === 'string' && runtime?.explorerAssumption && permitted
        && runtime.catalog.contractVariants(parent).length && runtime.contractHttpAdapters?.[contractParentKey(parent)]) {
      res.once('finish', () => {
        if (res.statusCode >= 400) runtime.explorerAssumption.refuse(req.authIdentity, handle);
      });
      return next();
    }
    // This ingress refusal precedes authentication. The handle cannot
    // establish the identity of the attempted caller.
    runtime?.explorerAssumption?.refuse(undefined, handle);
    return res.sendStatus(403);
  });
  const guard = root.stack.pop();
  // Keep the initial request context so refusals have the normal request ID.
  root.stack.splice(root.stack[0]?.handle?.[requestContextTarget] ? 1 : 0, 0, guard);
}
