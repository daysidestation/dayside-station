import { learningAssetBinding, authorizeLearningAsset, permitsLearningAsset } from './learningDispatch.mjs';
import { intakeBinding, authorizeIntake, permitsIntake } from './intakeDispatch.mjs';
import { agentBinding, satelliteBinding, permitsSatellite, authorizeSatellite } from './agentDispatch.mjs';
import { householdTargetAllowed, agendaOwner } from './householdDispatch.mjs';
import { activityBinding, activityTargetAllowed } from './activityDispatch.mjs';
import { deviceBinding, authorizeDevice, permitsDevice, nfcContracts } from './deviceDispatch.mjs';
import { personalBinding, authorizePersonal, permitsPersonal } from './personalDispatch.mjs';
import { Router } from 'express';
import { accessErrorStatus } from '#api/utils/accessErrorStatus.mjs';
import { admittedStationRequest, currentSharedScreen, currentStationRequest, isSharedScreenRequest } from '#api/middleware/screenIdentityResolver.mjs';
import { currentService, isServiceRequest } from '#api/middleware/serviceAccess.mjs';
import { contractBinding, contractParentKey, noteOperation } from './contractDispatch.mjs';
import { learningAssetPolicy, routerServesHousehold } from './registeredDispatch.mjs';
import { stationBootstrapPolicy } from '#apps/auth/ActionCatalog.mjs';
import { policyForHttp } from './routerPolicies.mjs';

const personal = /^\/api\/v1\/(?:health|health-dashboard|life|lifelog|journalist|feed|triage)(?:\/|$)/;
const machineIntake = /^\/api\/v1\/journalist\/(?:webhook|voice|memo|text)(?:\/|$)/;
const schoolTeacher = action => action === 'school.teacher.read' || action === 'school.teacher.write';
const shared = /^\/api\/v1\/(?:home|home-dashboard|home-automation|screens|camera|piano)(?:\/|$)/;

export const publicPlatform = policy => policy?.owner === 'platform' && policy.proof.includes('open');

// Each layer can be mounted at several paths. Never let the first mount
// determine the authority of a second mount with a different policy.
export function inheritHttp({ runtime, primary, enforce }, opaque) {
  const layers = new Map();
  const mandatoryLayers = new Set();
  const paths = [];
  const unresolved = [];
  const admission = Router();
  const { catalog } = runtime;

  function classify(method, path, layer, fixed, stationIngress = false) {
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
    const surfaceId = 'http.' + owner;
    const selector = { surfaceId, channel: 'http', operation };
    const householdNfc = operation === 'POST /api/v1/admin/household/nfc';
    const contractAdapter = runtime.contractHttpAdapters?.[contractParentKey(selector)];
    const phoneNfcAdmin = operation === 'POST /api/v1/device/:deviceId/nfc/admin'
      && deviceBinding(path, policy, layer) === 'phone'
      && contractAdapter === nfcContracts.httpAdapters[contractParentKey(selector)];
    const meeting = path === '/api/v1/device/:deviceId/meetings/zoom';
    // A selected NFC rollout and the meeting contract dispatch through their own
    // adapters. Reserve the mount without a broad legacy parent operation: a
    // meeting read under device.read would claim that action's projection first.
    if ((householdNfc || phoneNfcAdmin || meeting) && layer?.route && contractAdapter) {
      // Previously persisted grants must still decode. Keep the old action
      // descriptor available without any executable surface or default grant.
      if (!catalog.action(action)) catalog.registerAction(policy);
      mandatoryLayers.add(layer);
      addRule(layer, method, path, selector, policy, { nativeContract: true });
      return selector;
    }
    // Without its contract the meeting route has no caller it could admit, so
    // record it as refused instead of leaving it under a device-wide policy.
    if (meeting && !contractAdapter && enforce && layer?.route) {
      const refused = 'device.meetings.refused';
      if (!catalog.action(refused)) catalog.registerAction({ ...policy, id: refused });
      if (!catalog.surface(selector)) catalog.registerSurface({ ...selector, owner, action: refused, kind: 'command', effectTarget: refused });
      addRule(layer, method, path, selector, policy, { nativeContract: true });
      return { ...row, surfaceId };
    }
    row.inheritedPolicy = {
      action, kind, owner, scope: policy.scope, authority: policy.authority,
      callerKinds: policy.callerKinds, proof: policy.proof,
    };
    const isPersonal = personal.test(path) && !machineIntake.test(path) && policy.scope === 'person'
      && catalog.action(action)?.relationship === 'subject';
    const boundIntake = intakeBinding(method, path, policy, layer);
    const satellite = satelliteBinding(path, policy);
    const boundDevice = deviceBinding(path, policy, layer);
    const assetBinding = policy.id === 'learning.read' && learningAssetBinding(path, layer);
    const conditionalPolicy = assetBinding ? learningAssetPolicy
      : stationIngress && boundDevice === 'embedded' && action === 'device.enrollment.write' ? stationBootstrapPolicy(operation) : null;
    const boundPerson = personalBinding(path, policy) || activityBinding(path, policy) || agentBinding(path, policy)
      || (policy.id === 'home.personal.read' && agendaOwner);
    const stationEffect = method === 'POST' && path === '/api/v1/emulator/effects/:effectId';
    const stationActivity = method === 'POST' && ['school', 'piano', 'fitness'].includes(owner)
      && path === '/api/v1/' + owner + '/activity';
    const isRoom = shared.test(path) && !policy.delegated;
    const mixed = policy.scope === 'household' && policy.callerKinds.includes('account')
      && policy.callerKinds.includes('device') && !policy.authority
      // A device route without a reviewed binding stays refused.
      && owner !== 'device';
    const staff = policy.authority === 'admin' && policy.scope === 'household'
      && ['school', 'fitness', 'home-assistant', 'piano'].includes(owner);
    // The nested policy and credential handlers independently check
    // grants.change, proof freshness and policy revisions before mutations.
    // Catalog discovery already has an embedded administrator guard in both modes.
    const catalogDiscovery = owner === 'access' && (
      (action === 'admin.enter' && ['/api/v1/admin/access/catalog', '/api/v1/admin/access/targets', '/api/v1/admin/access/effective'].includes(path))
      || (['explorer.view', 'explorer.simulate', 'explorer.assume'].includes(action) && runtime.contractHttpAdapters?.[contractParentKey({ surfaceId: 'http.access', channel: 'http', operation })]));
    const nfcContract = householdNfc || boundDevice === 'phone' && method === 'POST'
      && /^\/api\/v1\/device\/:deviceId\/(?:nfc\/(?:admin|taps)|otp\/enroll|tablet-escape)$/.test(path)
      && runtime.contractHttpAdapters?.[contractParentKey({ surfaceId: 'http.device', channel: 'http', operation })];
    const administration = owner === 'access' && (catalogDiscovery
      || /^\/api\/v1\/admin\/access(?:\/(?:history|preview|activate|mode))?$/.test(path)
      // Before scoped sign-in, membership has its own administrator and owner checks.
      || /^\/api\/v1\/admin\/access\/membership(?:\/(?:preview|activate))?$/.test(path)
      // The read-only access model asks again, in every mode, whether the caller is an administrator.
      || /^\/api\/v1\/admin\/access\/(?:model|system|search|refusals|permission-tree|operation-tree|operations(?:\/:id)?|permissions\/:id|roles\/:id|(?:principals|coverage)\/:kind\/:id)$/.test(path)
      || /^\/api\/v1\/admin\/access\/workloads\/(?:issue|rotate|revoke|metadata|bindOwner|screens|pair|areas)$/.test(path));
    const isPublic = publicPlatform(policy);
    // Special-purpose callers must keep their own identity and resource checks.
    // A family declaration alone is insufficient evidence for release.
    const hasDelegate = isPersonal || boundPerson || boundDevice || boundIntake || satellite
      || assetBinding || householdNfc || administration || stationActivity || stationEffect || mixed || staff;
    // The two historical Teacher routes now open the authenticated Instruct
    // workspace. Its native reads and writes must keep the same account checks
    // even when inherited HTTP enforcement is only observing other surfaces.
    if (layer && schoolTeacher(action)) mandatoryLayers.add(layer);
    if (!isPublic && ((!enforce && !catalogDiscovery && !nfcContract && !schoolTeacher(action)) || !layer || (policy.delegated && !hasDelegate))) return hold();
    if (!catalog.action(action)) catalog.registerAction(boundPerson ? { ...policy, relationship: 'subject' } : policy);
    const current = catalog.action(action);
    if (boundPerson && current.relationship !== 'subject') return hold();
    if (current.scope !== policy.scope || current.authority !== policy.authority) return hold();
    if (!catalog.surface(selector)) {
      const binding = { ...selector, owner, action, kind, ...(conditionalPolicy ? { conditionalPolicy } : {}) };
      if (kind === 'data') {
        const projectionId = action + '.response';
        const permits = boundIntake ? permitsIntake
          : satellite ? permitsSatellite
          : boundDevice ? permitsDevice
          : boundPerson ? permitsPersonal : assetBinding ? permitsLearningAsset : null;
        const existing = catalog.projection(action, projectionId);
        if (existing && permits && existing.permits !== permits) return hold();
        if (!existing) catalog.registerProjection({
          action, id: projectionId, audience: 'actor',
          permits: permits ?? (({ ctx, resource }) => ctx.actor?.kind === 'account' && routerServesHousehold(owner, ctx.householdId, primary)
            && resource.type === 'router' && resource.id === owner),
        });
        catalog.registerSurface({ ...binding, projectionId });
      } else catalog.registerSurface({ ...binding, effectTarget: action });
    }
    if (!isPublic) {
      addRule(layer, method, path, selector, policy, { action, isPersonal, isRoom, boundIntake, satellite, stationEffect, stationActivity,
        personalBinding: boundPerson, deviceBinding: boundDevice, assetBinding, conditionalPolicy });
    }
    return { ...row, surfaceId };
  }

  function addRule(layer, method, path, selector, policy, binding) {
    if (!layers.has(layer)) layers.set(layer, new Map());
    const rules = layers.get(layer);
    const prior = rules.get(method);
    if (rules.has(method) && (!prior || prior.policy.kind !== policy.kind || prior.policy.owner !== policy.owner
        || Object.keys(binding).some(key => prior[key] !== binding[key]))) {
      opaque.push({ channel: 'http', operation: selector.operation, reason: 'conflicting_router_mount' });
      rules.set(method, null);
    } else {
      const rule = prior ?? { ...binding, policy, keys: [] };
      rule.keys.push(selector);
      rules.set(method, rule);
      paths.push({ rules, method, path, rule, selector });
    }
  }

  async function authorize(rule, req, res, next, invoke, preview = false) {
    // Native routes can execute only through contractHttp's original-handler
    // invocation after successful compilation. Any legacy fallback is refused.
    if (rule?.nativeContract) return res.sendStatus(403);
    if (rule && !rule.keys.some(key => contractBinding(catalog, key))) return res.sendStatus(403);
    if (rule?.satellite) return authorizeSatellite({ req, res, invoke, primary });
    if (!rule || !runtime.routes.enabledFor(req)) return res.sendStatus(403);
    // Before the bindings below: each of those asks for a person or a device token.
    if (rule.policy.owner === 'earnings' || rule.action === 'economy.history') {
      // Resolve storage identities from current membership, never a display-supplied list.
      req.rewardSubjects = () => (runtime.directory?.snapshot?.(primary)?.members ?? [])
        .filter(m => m.active && m.householdId === primary && m.storageKey && m.storageKey !== 'guest'
          && runtime.directory.storageOwner(primary, m.storageKey)?.personId === m.personId)
        .map(m => m.storageKey);
    }
    if (isSharedScreenRequest(req)) {
      if (!await currentSharedScreen(req, rule.keys.map(key => key.operation))) return res.sendStatus(403);
      res.set('Cache-Control', 'private, no-store');
      // A lesson picture may still be a private draft. That check decides.
      if (!rule.assetBinding) return invoke();
    }
    if (isServiceRequest(req)) {
      if (!await currentService(req, rule.keys.map(key => key.operation))) return res.sendStatus(403);
      res.set('Cache-Control', 'private, no-store');
      return invoke();
    }
    if (rule.assetBinding) return authorizeLearningAsset({ runtime, primary, req, res, next, invoke, preview, rule });
    if (rule.boundIntake) return authorizeIntake({ runtime, primary, req, res, next, invoke, preview, rule });
    if (rule.stationEffect) {
      if (preview || !admittedStationRequest(req) || req.screen?.appId !== 'emulator'
          || !await req.currentEmulatorStation?.()) return res.sendStatus(403);
      return invoke();
    }
    if (rule.stationActivity) {
      if (preview || !admittedStationRequest(req) || !req.screen?.activity
          || req.screen.appId !== rule.policy.owner || typeof req.recordRoomActivity !== 'function') return res.sendStatus(403);
      return invoke();
    }
    if (rule.deviceBinding) return authorizeDevice({ runtime, primary, req, res, next, invoke, preview, rule });
    if (rule.personalBinding) return authorizePersonal({ runtime, primary, req, res, next, invoke, preview, rule });
    if (admittedStationRequest(req)) return await currentStationRequest(req, rule.action) ? invoke() : res.sendStatus(403);
    const identity = req.authIdentity;
    if (!identity?.session || identity.actor?.kind !== 'account') return res.sendStatus(401);
    if (identity.householdId !== req.householdId) return res.sendStatus(403);
    // These checks run after the existing middleware has resolved the exact
    // person (including guardians) or station. Never infer either from a URL.
    if (rule.isPersonal) return req.personal && req.personalAdmission === rule.action ? invoke() : res.sendStatus(403);
    if (!routerServesHousehold(rule.policy.owner, req.householdId, primary)) return res.sendStatus(403);
    for (const input of [req.params, req.query, req.body]) {
      if (!input) continue;
      if ([input.householdId, input.homeId, input.hid, input.household].some(id =>
        id != null && id !== req.householdId)) return res.sendStatus(403);
    }
    const eligibleTarget = () => activityTargetAllowed(req, rule.policy, runtime.directory, primary)
      && householdTargetAllowed(req, rule.policy, runtime.directory, primary);
    if (!eligibleTarget()) return res.sendStatus(403);
    if (rule.isRoom && req.roomAdmission === rule.action) return invoke();
    const { action, policy } = rule;
    const system = policy.scope === 'system';
    const revalidate = () => eligibleTarget() && runtime.routes.isCurrent(identity)
      && !!runtime.sessionStore.resolve({ householdId: req.householdId, accountId: identity.actor.id, sid: identity.session.id })
      && (!system || runtime.accessService.installationAuthority?.rolesFor(identity.actor.id)?.includes('installation-owner'));
    const ctx = { ...identity, surface: 'browser' };
    const resource = { type: 'router', id: policy.owner, householdId: system ? null : req.householdId };
    try {
      if (!revalidate()) return res.sendStatus(403);
      res.set('Cache-Control', 'private, no-store');
      // The same read has a narrower self projection for a signed-in learner.
      // Require the mounted person-bound earnings permission, then recheck its
      // grant, current storage owner and session at the terminal dispatch.
      if (action === 'earnings.roster.rewards.read' && req.query?.learnerId
          && req.query.learnerId === identity.membership?.storageKey
          && catalog.projection('earnings.history', 'earnings.history.response')?.permits === permitsPersonal) {
        const person = identity.membership.personId;
        const self = { type: 'person', id: person, ownerId: person, householdId: primary };
        const decision = await runtime.accessService.authorize(ctx, 'earnings.history', self);
        if (decision.effect === 'allow') {
          return authorizePersonal({ runtime, primary, req, res, next, invoke, preview,
            rule: { action: 'earnings.history', policy, personalBinding: request => request.query.learnerId } });
        }
      }
      if (preview) {
        // Do not consume a one-use authorization until the handler dispatches.
        const decision = await runtime.accessService.authorize(ctx, action, resource);
        if (decision.effect !== 'allow') return res.sendStatus(decision.effect === 'unavailable' ? 503 : 403);
        return invoke();
      }
      if (policy.kind === 'data') {
        req.accessData = await runtime.accessService.resolveDataContext(ctx, action, resource, action + '.response', revalidate);
        if (action === 'economy.reviews.read') {
          // A read grant alone does not permit a decision. The POST still reauthorizes.
          req.canDecideResult = (await runtime.accessService.authorize(ctx, 'economy.reviews.write', resource)).effect === 'allow';
        }
        return invoke();
      }
      return await runtime.accessService.runAuthorized({ action, ctx, revalidate, resource }, invoke);
    } catch (error) {
      if (res.headersSent) return next(error);
      return res.sendStatus(accessErrorStatus(error) ?? 503);
    }
  }

  function install() {
    for (const [layer, rules] of layers) {
      if (!enforce && !mandatoryLayers.has(layer)) continue;
      const dispatch = layer.handle;
      layer.handle = function scopedDispatch(req, res, next) {
        const rule = rules.get(req.method);
        const invoke = () => dispatch.call(this, req, res, next);
        // Express visits a matching POST/PATCH layer for HEAD, even when its
        // route dispatcher has no handler for HEAD. Preserve that fallthrough
        // while still denying a supported method with no classified rule.
        if (!rules.has(req.method) && layer.route?._handlesMethod(req.method) === false) return invoke();
        return !enforce && rule && !rule.nativeContract && !schoolTeacher(rule.action) ? invoke() : authorize(rule, req, res, next, invoke);
      };
    }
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
    for (const { rules, method, path, rule, selector } of paths) {
      if (!path.startsWith('/api/v1/') || rule.isPersonal || rule.isRoom || rule.stationActivity || rule.stationEffect) continue;
      admission[method.toLowerCase()](path.slice('/api/v1'.length), (req, res, next) => {
        if (req.method !== method) return next('route');
        // Contract adapters own the terminal proof/target checks. Admission
        // only reaches the captured handler, where dispatch resolves the
        // exact variant against the compiled action before it can execute.
        if (catalog.contractVariants(selector).length && !catalog.registeredDispatchSurface(selector) && runtime.contractHttpAdapters?.[contractParentKey(selector)]) {
          if (!rules.get(method)) return res.sendStatus(403);
          admitted.add(req);
          return next('router');
        }
        noteOperation(catalog, selector);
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
  }
  // Only an installed, non-conflicting rule for this exact mounted selector
  // can attest that the inherited dispatcher wraps the layer.
  function registeredBinding(layer, selector) {
    const method = selector.operation.split(' ', 1)[0];
    const rule = layers.get(layer)?.get(method);
    if ((!enforce && !schoolTeacher(rule?.action)) || rule?.nativeContract || !rule?.keys.some(key => key.surfaceId === selector.surfaceId && key.operation === selector.operation)) return null;
    const entry = catalog.surface(selector);
    return entry?.action === rule.action && entry.kind === rule.policy.kind && entry.owner === rule.policy.owner
      && (entry.conditionalPolicy ?? null) === rule.conditionalPolicy ? entry : null;
  }
  const ruleFor = (layer, method) => layers.get(layer)?.get(method) ?? null;
  return { classify, install, registeredBinding, ruleFor, authorize };
}
