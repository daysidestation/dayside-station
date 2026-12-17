import { Router } from 'express';
import { accessErrorStatus } from '#api/utils/accessErrorStatus.mjs';
import { admittedStationRequest } from '#api/middleware/screenIdentityResolver.mjs';
import { policyForHttp } from './routerPolicies.mjs';

const personal = /^\/api\/v1\/(?:health|health-dashboard|life|lifelog|journalist|feed|triage)(?:\/|$)/;
const machineIntake = /^\/api\/v1\/journalist\/(?:webhook|voice|memo|text)(?:\/|$)/;
const shared = /^\/api\/v1\/(?:home|home-dashboard|home-automation|screens|camera|piano)(?:\/|$)/;

// Each layer can be mounted at several paths. Never let the first mount
// determine the authority of a second mount with a different policy.
export function inheritHttp({ runtime, primary, enforce }, opaque) {
  const layers = new Map();
  const paths = [];
  const unresolved = [];
  const admission = Router();
  const { catalog } = runtime;

  function classify(method, path, layer, fixed) {
    const operation = method + ' ' + path;
    if (fixed) {
      const selector = { surfaceId: 'fixed-refusal', operation, channel: 'http' };
      if (!catalog.surface(selector)) catalog.registerSurface({ ...selector, owner: 'platform', kind: 'unavailable' });
      return { ...selector, unavailable: true };
    }
    const policy = policyForHttp(method, path);
    const row = { channel: 'http', surfaceId: 'unattributed-http', operation };
    const hold = () => {
      if (layer && method !== '*') unresolved.push({ method, path });
      return row;
    };
    if (!policy) return hold();
    const { id: action, kind, owner } = policy;
    row.inheritedPolicy = {
      action, kind, owner, scope: policy.scope, authority: policy.authority,
      callerKinds: policy.callerKinds, proof: policy.proof,
    };
    const isPersonal = personal.test(path) && !machineIntake.test(path) && policy.scope === 'person'
      && catalog.action(action)?.relationship === 'subject';
    const isRoom = shared.test(path) && !policy.delegated;
    const mixed = policy.scope === 'household' && policy.callerKinds.includes('account')
      && policy.callerKinds.includes('device') && !policy.authority;
    const staff = policy.authority === 'admin' && policy.scope === 'household'
      && ['school', 'fitness', 'home-assistant', 'piano'].includes(owner);
    const isPublic = owner === 'platform' && policy.proof.includes('open');
    // Special-purpose callers must keep their own identity and resource checks.
    // A family declaration alone is insufficient evidence for release.
    if (!isPublic && (!enforce || !layer || (policy.delegated && !isPersonal && !mixed && !staff))) return hold();
    const surfaceId = 'http.' + owner;
    const selector = { surfaceId, channel: 'http', operation };
    if (!catalog.action(action)) catalog.registerAction(policy);
    const current = catalog.action(action);
    if (current.scope !== policy.scope || current.authority !== policy.authority) return hold();
    if (!catalog.surface(selector)) {
      const binding = { ...selector, owner, action, kind };
      if (kind === 'data') {
        const projectionId = action + '.response';
        if (!catalog.projection(action, projectionId)) catalog.registerProjection({
          action, id: projectionId, audience: 'actor',
          permits: ({ ctx, resource }) => ctx.actor?.kind === 'account' && ctx.householdId === primary
            && resource.type === 'router' && resource.id === owner,
        });
        catalog.registerSurface({ ...binding, projectionId });
      } else catalog.registerSurface({ ...binding, effectTarget: action });
    }
    if (!isPublic) {
      if (!layers.has(layer)) layers.set(layer, new Map());
      const rules = layers.get(layer);
      const prior = rules.get(method);
      if (rules.has(method) && (prior?.action !== action || prior?.policy.kind !== kind
          || prior?.policy.owner !== owner || prior?.isPersonal !== isPersonal || prior?.isRoom !== isRoom)) {
        opaque.push({ channel: 'http', operation, reason: 'conflicting_router_mount' });
        rules.set(method, null);
      } else {
        const rule = prior ?? { action, isPersonal, isRoom, mixed, policy };
        rules.set(method, rule);
        paths.push({ rules, method, path, rule });
      }
    }
    return { ...row, surfaceId };
  }

  async function authorize(rule, req, res, next, invoke, preview = false) {
    if (!rule || !runtime.routes.enabledFor(req)) return res.sendStatus(403);
    if ((rule.isRoom || rule.mixed) && admittedStationRequest(req)) return invoke();
    const identity = req.authIdentity;
    if (!identity?.session || identity.actor?.kind !== 'account') return res.sendStatus(401);
    if (identity.householdId !== req.householdId) return res.sendStatus(403);
    // These checks run after the existing middleware has resolved the exact
    // person (including guardians) or station. Never infer either from a URL.
    if (rule.isPersonal) return req.personal && req.personalAdmission === rule.action ? invoke() : res.sendStatus(403);
    if (req.householdId !== primary) return res.sendStatus(403);
    for (const input of [req.params, req.query, req.body]) {
      if (!input) continue;
      if ([input.householdId, input.homeId, input.hid, input.household].some(id =>
        id !== undefined && id !== req.householdId)) return res.sendStatus(403);
    }
    if (rule.isRoom && req.roomAdmission === rule.action) return invoke();
    const { action, policy } = rule;
    const system = policy.scope === 'system';
    const revalidate = () => runtime.routes.isCurrent(identity)
      && !!runtime.sessionStore.resolve({ householdId: req.householdId, accountId: identity.actor.id, sid: identity.session.id })
      && (!system || runtime.accessService.installationAuthority?.rolesFor(identity.actor.id)?.includes('installation-owner'));
    const ctx = { ...identity, surface: 'browser' };
    const resource = { type: 'router', id: policy.owner, householdId: system ? null : req.householdId };
    try {
      if (!revalidate()) return res.sendStatus(403);
      res.set('Cache-Control', 'private, no-store');
      if (preview) {
        // Do not consume a one-use authorization until the handler dispatches.
        const decision = await runtime.accessService.authorize(ctx, action, resource);
        if (decision.effect !== 'allow') return res.sendStatus(decision.effect === 'unavailable' ? 503 : 403);
        return invoke();
      }
      if (policy.kind === 'data') {
        req.accessData = await runtime.accessService.resolveDataContext(ctx, action, resource, action + '.response', revalidate);
        return invoke();
      }
      return await runtime.accessService.runAuthorized({ action, ctx, revalidate, resource }, invoke);
    } catch (error) {
      if (res.headersSent) return next(error);
      return res.sendStatus(accessErrorStatus(error) ?? 503);
    }
  }

  function install() {
    if (!enforce) return;
    // Mapped apps reach permissionGate before Express selects the handler.
    // Check the exact registered pattern there, then again at dispatch in
    // case middleware rewrote the URL, revoked access or selected an alias.
    const admitted = new WeakSet();
    // An unverified literal must not inherit a grant from an overlapping
    // parameterized pattern in the fallback admission router.
    for (const { method, path } of unresolved) {
      if (!path.startsWith('/api/v1/') || typeof admission[method.toLowerCase()] !== 'function') continue;
      admission[method.toLowerCase()](path.slice('/api/v1'.length), (req, res, next) =>
        req.method === method ? next('router') : next('route'));
    }
    for (const { rules, method, path, rule } of paths) {
      if (!path.startsWith('/api/v1/') || rule.isPersonal || rule.isRoom) continue;
      admission[method.toLowerCase()](path.slice('/api/v1'.length), (req, res, next) => {
        if (req.method !== method) return next('route');
        return authorize(rules.get(method), req, res, next, () => {
          admitted.add(req);
          next('router');
        }, true);
      });
    }
    runtime.inheritedAdmission = (req, res, next) => admission(req, res, error => {
      if (error) return next(error);
      if (admitted.delete(req)) return next();
      return res.status(503).json({ code: 'access_surface_unavailable' });
    });
    for (const [layer, rules] of layers) {
      const dispatch = layer.handle;
      layer.handle = function scopedDispatch(req, res, next) {
        return authorize(rules.get(req.method), req, res, next, () => dispatch.call(this, req, res, next));
      };
    }
  }
  return { classify, install };
}
