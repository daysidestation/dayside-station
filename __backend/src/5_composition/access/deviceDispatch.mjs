import { proofUntil } from './proofTime.mjs';
import { createHash } from 'node:crypto';
import { YamlServiceCredentialStore, NodeServiceCredentialSecrets } from '#adapters/auth/YamlServiceCredentialStore.mjs';
import { stationActivityVerifier } from '#api/middleware/screenIdentityResolver.mjs';
import { bindHouseholdNfc } from '#api/v1/routers/admin/nfc.mjs';
import { hasEmbeddedAuthority } from '#system/http/embeddedAuthority.mjs';
import { deviceClaim } from '#api/v1/routers/clientLog.mjs';
import { authorizePersonal, permitsPersonal } from './personalDispatch.mjs';
import { hasEmbeddedDeviceCheck, bindNfcDispatch, bindMeetingAccess } from '#api/v1/routers/device.mjs';
import { contractBinding, contractParentKey, refuseContract, workloadPermission } from './contractDispatch.mjs';
import { accessErrorStatus } from '#api/utils/accessErrorStatus.mjs';
import { verifyStationContentTrim } from '#api/middleware/screenIdentityResolver.mjs';

// Each allowed handler uses only the fleet id in the route as its target.
// Media, admin, phone storage and fleet discovery require distinct grants.
// A screen's audio mix (`mix`, `mix/surface`, `mix/import`) is its volume:
// bound as `volume`, and a phone's `session/mix` as its `session/volume`.
const controls = /^\/api\/v1\/device\/:deviceId\/(?:on|off|toggle|screen\/(?:toggle|override|:state|suppress-wake)|volume(?:\/(?:boost|:level))?|mix(?:\/(?:surface|import))?)$/;

const fleet = new Set([
  '', 'activities', 'presence', 'excursion', 'friction-ping', 'start-status', 'input', 'reading', 'activity-control', 'session',
  ...['transport', 'item-action/:operationId/:action', 'shuffle', 'repeat', 'shader', 'add-only',
    'picture', 'end-of-queue', 'stop-after-current', 'sleep-timer', 'sleep-timer/cancel', 'sleep-timer/resume',
    'put-back', 'countdown/cancel', 'countdown/start-now', 'tracks', 'brief/close', 'quality',
    'music-behind', 'claim', 'volume', 'mix', 'fit', 'fullscreen', 'rate'].map(name => 'session/' + name),
].map(name => '/api/v1/device/:deviceId' + (name ? '/' + name : '')));

export function deviceBinding(path, policy, layer) {
  const canonicalPath = typeof path === 'string' ? path.replace(/\/+$/, '') : path;
  if (hasEmbeddedAuthority(layer, canonicalPath)) {
    switch (policy.owner) {
      case 'device': return 'phone';
      case 'home-assistant': return 'pairing';
      case 'location': return 'location';
      case 'device-trust': return 'trust';
      case 'notifications': return 'notification';
      case 'prewarm': return 'redeem';
      case 'fitness': return 'provider';
    }
  }
  if (path === '/api/v1/homebot/health' && policy.id === 'homebot.read') return 'homebot';
  if (canonicalPath === '/api/v1/client-log' && policy.id === 'client-log.write') return hasEmbeddedAuthority(layer, canonicalPath) ? 'device-log' : 'client-log';
  if (policy.id === 'camera.event.write' && path === '/api/v1/camera/:id/event') return 'camera';
  if (policy.id === 'admin.shutdown.write' && path === '/api/v1/admin/household/shutdown/cooldowns/:deviceId/release') return 'admin';
  if (policy.owner !== 'device') return false;
  if (policy.id === 'device.content-trim.write' && path === '/api/v1/device/:deviceId/mix/content-trim') return 'content-trim';
  if (policy.id === 'device.read') {
    if (['/api/v1/device', '/api/v1/device/config', '/api/v1/device/playing', '/api/v1/device/activities'].includes(path)) return 'directory';
    if (path === '/api/v1/device/self/input') return 'input';
  }
  const handlers = layer?.route?.stack;
  if (handlers?.length === 1 && (handlers[0].method === 'post' || (handlers[0].method === 'get' && policy.id === 'device.hardware.read'))
      && hasEmbeddedDeviceCheck(path, handlers[0].handle)) return 'embedded';
  if (policy.id === 'device.manage.write' && policy.authority === 'admin' && policy.callerKinds.includes('account')
      && /^\/api\/v1\/device\/(?::deviceId\/(?:reboot|recover)|audio-bridge\/heal)$/.test(path)) return 'admin';
  if (policy.scope !== 'household' || policy.authority || !policy.callerKinds.includes('device')) return false;
  const action = policy.kind === 'data' ? 'read' : 'write';
  if (path === '/api/v1/device/:deviceId/ambience') return 'ambient';
  if (path === '/api/v1/device/:deviceId/session/handoff') return 'handoff';
  if (path === '/api/v1/device/:deviceId/session/queue/:op') return 'queue';
  if (path === '/api/v1/device/:deviceId/load' || path === '/api/v1/device/:deviceId/prepare') return 'media';
  if (/^\/api\/v1\/device\/:deviceId\/(?:unkeep|keeps?|keep\/cancel)$/.test(path)) return 'storage';
  if (path === '/api/v1/device/:deviceId/audio/:audioDevice') return 'audio';
  if (controls.test(path)) return policy.id === 'device.control.' + action;
  if (path === '/api/v1/device/:deviceId/piano/grant' && policy.id === 'device.write' && action === 'write') return 'self';
  if (path === '/api/v1/device/:deviceId/screens' && policy.id === 'device.read' && action === 'read') return 'fleet';
  if (!fleet.has(path) || policy.id !== 'device.' + action) return false;
  return /\/(?:activities|presence|excursion|friction-ping)$/.test(path) && action === 'write' ? 'self' : 'fleet';
}

// What a signed-in person may use. A screen's reports about itself, its
// enrollment and its stored files' own list come only from the device.
const remoteBindings = new Set(['directory', 'fleet', 'media', 'queue', 'handoff', 'audio', 'ambient', 'storage']);
const acceptsAccount = rule => rule.policy.callerKinds.includes('account')
  && (rule.deviceBinding === true || remoteBindings.has(rule.deviceBinding));

export function permitsDevice({ ctx, resource }) {
  if (resource.type === 'person') return permitsPersonal({ ctx, resource });
  if (resource.type === 'places') return ctx.actor?.kind === 'account' && ctx.householdId === resource.householdId
    && resource.id === ctx.householdId && ctx.membership?.active === true;
  if (resource.type === 'bot') return ctx.actor?.kind === 'service' && resource.id === 'homebot'
    && ctx.householdId === resource.householdId && ctx.credentialGrants?.some(grant =>
      grant.action === 'homebot.read' && grant.resource?.type === 'bot' && grant.resource.id === 'homebot' && grant.effect === 'allow');
  // The grant was already checked. Only this household's own devices are left to check.
  if (ctx.actor?.kind === 'account') return ctx.householdId === resource.householdId && ctx.membership?.active === true
    && ['device', 'fleet', 'device-storage', 'device-ambient'].includes(resource.type);
  return ctx.actor?.kind === 'device' && ['device', 'fleet', 'device-storage', 'device-ambient'].includes(resource.type) && resource.householdId === ctx.householdId
    && ctx.credentialGrants?.some(grant => ['device.control.read', 'device.read'].includes(grant.action)
      && grant.resource?.type === resource.type && grant.resource.id === resource.id && grant.effect === 'allow');
}

const deviceType = binding => binding === 'directory' ? 'fleet'
  : ['storage', 'ambient', 'media', 'queue', 'handoff', 'audio'].includes(binding) ? 'device-' + binding : 'device';

/**
 * Whether this reader could send that device a command now: the question the command routes ask. The activity list
 * names actions only to somebody they would work for.
 */
async function mayControl(accessService, ctx, target) {
  if (target.type !== 'device') return false;
  try { return (await accessService.authorize(ctx, 'device.write', target)).effect === 'allow'; } catch { return false; }
}

/** Null for a caller who may not. A policy that cannot be read is a fault, and stays one. */
function refusedOnly(error) {
  const status = accessErrorStatus(error);
  if (status && status < 500) return null;
  throw error;
}

/** A person using a screen or speaker from their own browser. */
async function authorizeRemote({ runtime, primary, req, res, next, invoke, preview, rule }) {
  const { deviceBinding: binding, action, policy } = rule;
  const identity = req.authIdentity;
  if (identity.actor?.kind !== 'account' || identity.householdId !== primary || req.householdId !== primary || req.screen) return res.sendStatus(403);
  // Older controls are GETs, which another site's page could load with the cookie.
  if (policy.kind === 'command' && ['cross-site', 'same-site'].includes(req.get('Sec-Fetch-Site'))) return res.sendStatus(403);
  for (const input of [req.query, req.body]) {
    if (['householdId', 'homeId', 'hid', 'household'].some(key => input?.[key] !== undefined && input[key] !== primary)) return res.sendStatus(403);
  }
  const target = () => binding === 'directory' ? primary : req.params.deviceId;
  const id = target();
  // `browser:<token>` is a page opened as a temporary screen.
  if (!/^(?:browser:)?[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(id ?? '')) return res.sendStatus(403);
  if (binding === 'storage') {
    // The phone reports its own list. What a phone keeps is its owner's business.
    if (/\/keeps\/?$/i.test(req.path) && policy.kind === 'command') return res.sendStatus(403);
    if (!identity.membership?.roles?.some(role => role === 'admin' || role === 'owner')) return res.sendStatus(403);
  }
  const { accessService } = runtime;
  const ctx = { ...identity, surface: 'browser' };
  const resource = { type: deviceType(binding), id, householdId: primary };
  const revalidate = () => target() === id && req.householdId === primary && runtime.routes.isCurrent(identity)
    && !!runtime.sessionStore.resolve({ householdId: primary, accountId: identity.actor.id, sid: identity.session.id });
  try {
    if (!revalidate()) return res.sendStatus(403);
    res.set('Cache-Control', 'private, no-store');
    if (preview) {
      const decision = await accessService.authorize(ctx, action, resource);
      if (decision.effect !== 'allow') return res.sendStatus(decision.effect === 'unavailable' ? 503 : 403);
      return invoke();
    }
    if (policy.kind === 'data' && req.path?.endsWith('/activities')) {
      req.activityAccess = async deviceId => {
        if (!revalidate() || (deviceId !== undefined && !req.activityRollout?.canPublish(primary, deviceId))) return null;
        try {
          const wanted = deviceId ? { type: 'device', id: deviceId, householdId: primary } : resource;
          const data = await accessService.resolveDataContext(ctx, action, wanted, action + '.response', revalidate);
          const control = await mayControl(accessService, ctx, wanted);
          return { policyRevision: data.policyRevision, fullQueue: true, canControl: () => control,
            canView: (_entry, definition) => definition.privacy === 'household', canViewItem: () => true };
        } catch (error) { return refusedOnly(error); }
      };
    }
    if (policy.kind === 'data') {
      req.accessData = await accessService.resolveDataContext(ctx, action, resource, action + '.response', revalidate);
      return invoke();
    }
    return await accessService.runAuthorized({ ctx, action, resource, revalidate }, invoke);
  } catch (error) {
    if (res.headersSent) return next(error);
    return res.sendStatus(accessErrorStatus(error) ?? 503);
  }
}

export async function authorizeDevice({ runtime, primary, req, res, next, invoke, preview, rule }) {
  if (rule.keys && !rule.keys.some(key => contractBinding(runtime.catalog, key)?.legacy)) return res.sendStatus(403);
  // These direct routes precede workloadResolver and permissionGate. Their
  // registry owns claim redemption, key verification and phone owner checks.
  if (rule.deviceBinding === 'embedded') return preview ? res.sendStatus(403) : invoke();
  const binding = rule.deviceBinding === 'device-log' ? 'client-log' : rule.deviceBinding;
  const stationTrim = binding === 'content-trim' && !!req.screen && !preview;
  if (binding === 'pairing') {
    // The bridge owns the one-time code, per-household token and stream lifetime.
    if (!req.householdId || req.authIdentity?.session || req.screen) return res.sendStatus(403);
    return invoke();
  }
  if (req.authIdentity?.session && acceptsAccount(rule)) {
    return authorizeRemote({ runtime, primary, req, res, next, invoke, preview, rule });
  }
  const station = req.screen && req.path?.endsWith('/activities') && ['directory','fleet','self'].includes(binding)
    && stationActivityVerifier(req,rule.action);
  if (!primary || req.householdId !== primary || (req.screen && !stationTrim && !station)) return res.sendStatus(403);
  if (binding === 'provider') {
    if (req.method === 'POST' && (typeof req.verifyWorkload !== 'function' || typeof req.dispatchVerified !== 'function')) {
      return res.sendStatus(503);
    }
    res.set('Cache-Control', 'private, no-store');
    return invoke();
  }
  if (binding === 'redeem') return invoke();
  if (rule.deviceBinding === 'device-log' && deviceClaim(req)) {
    // The log route checks the device's own token, as the phone's inbox does.
    if (req.authIdentity?.session || req.screen) return res.sendStatus(403);
    return invoke();
  }
  if (binding === 'phone' || binding === 'notification') {
    if (req.authIdentity?.session || !req.verifyWorkload) return res.sendStatus(403);
    return invoke();
  }
  if (binding === 'location' || binding === 'trust') {
    const bearer = /^Bearer\s+\S+$/i.test(req.headers.authorization ?? '');
    if (bearer) {
      if (req.authIdentity?.session) return res.sendStatus(403);
      if (binding === 'location') {
        const key = req.params.user ?? req.query.user;
        if (typeof key !== 'string' || !key || runtime.directory.storageOwner(primary, key)?.active !== true) return res.sendStatus(403);
      }
      // The terminal router checks the bound owner, phone token and device header.
      return invoke();
    }
    if (binding === 'location' && rule.personalBinding) {
      return authorizePersonal({ runtime, primary, req, res, next, invoke, preview, rule });
    }
    const identity = req.authIdentity;
    if (!identity?.session || identity.actor?.kind !== 'account' || identity.householdId !== primary) return res.sendStatus(401);
    const member = runtime.directory.forAccount(primary, identity.actor.id);
    const revalidate = () => runtime.routes.isCurrent(identity)
      && !!runtime.sessionStore.resolve({ householdId: primary, accountId: identity.actor.id, sid: identity.session.id });
    if (!member?.active || member.personId !== req.user?.sub || !revalidate()) return res.sendStatus(403);
    if (binding === 'trust') {
      if (member.ageClass !== 'adult' || !member.roles?.some(role => role === 'admin' || role === 'owner')) return res.sendStatus(403);
      return invoke();
    }
    if (rule.action !== 'location.places.read') return res.sendStatus(403);
    const ctx = { ...identity, surface: 'browser' };
    const resource = { householdId: primary, type: 'places', id: primary };
    try {
      req.accessData = await runtime.accessService.resolveDataContext(ctx, rule.action, resource, rule.action + '.response', revalidate);
      return invoke();
    } catch (error) {
      if (res.headersSent) return next(error);
      return res.sendStatus(accessErrorStatus(error) ?? 503);
    }
  }
  if (rule.deviceBinding === 'admin') {
    const identity = req.authIdentity;
    if (!identity?.session || identity.actor?.kind !== 'account') return res.sendStatus(401);
    const id = req.params.deviceId ?? req.body?.deviceId;
    if (!primary || req.householdId !== primary || identity.householdId !== primary || req.screen
        || typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(id)
        || (req.params.deviceId && req.body?.deviceId !== undefined)
        || ['householdId', 'homeId', 'hid', 'household'].some(key => req.query?.[key] !== undefined || req.body?.[key] !== undefined)) {
      return res.sendStatus(403);
    }
    const ctx = { ...identity, surface: 'browser' };
    const resource = { householdId: primary, type: 'device', id };
    const currentActor = () => {
      if (rule.action !== 'admin.shutdown.write') return true;
      const member = runtime.directory.forAccount(primary, identity.actor.id);
      return member?.active && member.personId === req.user?.sub && member.householdId === primary && req.user?.hid === primary;
    };
    const revalidate = () => currentActor() && (req.params.deviceId ?? req.body?.deviceId) === id && runtime.routes.isCurrent(identity)
      && !!runtime.sessionStore.resolve({ householdId: primary, accountId: identity.actor.id, sid: identity.session.id });
    try {
      if (!revalidate()) return res.sendStatus(403);
      res.set('Cache-Control', 'private, no-store');
      if (preview) {
        const decision = await runtime.accessService.authorize(ctx, rule.action, resource);
        if (decision.effect !== 'allow') return res.sendStatus(decision.effect === 'unavailable' ? 503 : 403);
        return invoke();
      }
      return await runtime.accessService.runAuthorized({ ctx, action: rule.action, resource, revalidate }, invoke);
    } catch (error) {
      if (res.headersSent) return next(error);
      return res.sendStatus(accessErrorStatus(error) ?? 503);
    }
  }
  const activityRoute = req.path?.endsWith('/activities');
  const deviceTarget = () => activityRoute && req.canonicalActivityDevice
    ? req.canonicalActivityDevice(req.params.deviceId) : req.params.deviceId;
  const targetId = () => binding === 'content-trim' ? primary : binding === 'homebot' ? 'homebot' : binding === 'client-log' ? primary
    : binding === 'camera' ? req.params.id
    : binding === 'directory' ? primary : binding === 'input' ? /^fleet:([\w.-]+)$/.exec(req.deviceId)?.[1] : deviceTarget();
  const id = targetId();
  if (activityRoute && binding === 'self' && id !== req.params.deviceId) return res.sendStatus(403);
  const type = binding === 'content-trim' ? 'content-trims' : binding === 'homebot' ? 'bot' : binding === 'client-log' ? 'log-sink'
    : binding === 'camera' ? 'camera' : deviceType(binding);
  const kind = ['camera', 'homebot', 'client-log'].includes(binding) ? 'service' : 'device';
  const verifyWorkload = stationTrim ? (action, resource) => verifyStationContentTrim(req, action, resource)
    : station || (req.verifyWorkload && ((action, resource) => req.verifyWorkload(action, resource)));
  if (!verifyWorkload) return res.sendStatus(401);
  if (!primary || req.householdId !== primary || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(id ?? '')
      || req.authIdentity?.session || (req.screen && !stationTrim && !station) || req.query?.display !== undefined) return res.sendStatus(403);
  for (const input of [req.query, req.body]) {
    if (!input) continue;
    if (['householdId', 'homeId', 'hid', 'household', 'deviceId'].some(key => input[key] !== undefined)) return res.sendStatus(403);
  }
  if (binding === 'media' && req.method !== 'POST') {
    // Legacy load accepts arbitrary query keys and repairs misplaced question
    // marks. Restrict the scoped form to the player contract and a known caller.
    const controls = new Set(['play', 'queue', 'list', 'shuffle', 'volume', 'quality', 'maxVideoResolution', 'screen']);
    if (req.deviceIdSource !== 'header' || Object.entries(req.query).some(([key, value]) =>
      !controls.has(key) || typeof value !== 'string')) return res.sendStatus(403);
  }
  const resource = { type, id, householdId: primary };
  const { action, policy } = rule;
  const verify = async () => {
    const current = await verifyWorkload(action, resource);
    if ((['input', 'self'].includes(binding) && current?.id !== id) || current?.kind !== kind || current.householdId !== primary || !current.credentialId
        || !current.grants?.some(grant => grant.action === action && grant.scope === 'resource'
          && grant.resource?.type === type && grant.resource.id === id && grant.effect === 'allow'
          && grant.grantee?.kind === kind && grant.grantee.id === current.id)) return null;
    if (binding === 'content-trim') {
      // Trims are shared by the household. Require the household trim grant
      // and the calling screen's exact device-control grant.
      if (req.params.deviceId !== current.id) return null;
      const screen = await verifyWorkload('device.control.write', { type: 'device', id: current.id, householdId: primary });
      if (!screen || ['id', 'kind', 'householdId', 'credentialId', 'version', 'bindingRevision'].some(key => screen[key] !== current[key])
          || !screen.grants?.some(grant => grant.action === 'device.control.write' && grant.scope === 'resource'
            && grant.effect === 'allow' && grant.grantee?.kind === 'device' && grant.grantee.id === current.id
            && grant.resource?.type === 'device' && grant.resource.id === current.id)) return null;
      const control = await runtime.accessService.authorize({ householdId: primary, actor: { kind, id: current.id }, surface: 'service',
        credentialGrants: screen.grants, evidence: [{ kind, expiresAt: proofUntil(runtime.accessService) }] }, 'device.control.write',
      { type: 'device', id: current.id, householdId: primary });
      if (control.effect !== 'allow') return null;
      // The station session can expire while the control policy is evaluated.
      // Recheck its pinned credential before returning to the effect boundary.
      if (stationTrim && !await verifyWorkload(action, resource)) return null;
    }
    if (binding === 'handoff' && req.body?.params?.op === 'commit-stop') {
      const dest = req.body.params.destinationReceipt?.destination;
      if (dest?.kind !== 'device' || !dest.id) return null;
      const other = await req.verifyWorkload(action, { ...resource, id: dest.id });
      if (other?.credentialId !== current.credentialId || other.version !== current.version
          || !other.grants?.some(grant => grant.action === action && grant.scope === 'resource'
            && grant.resource?.type === type && grant.resource.id === dest.id && grant.effect === 'allow')) return null;
    }
    return current;
  };
  try {
    const principal = await verify();
    if (!principal) return res.sendStatus(403);
    if ((req.body?.origin !== undefined && (binding !== 'content-trim' || !['remote', 'local-touch', 'local-key'].includes(req.body.origin))) || (req.deviceIdSource === 'header'
        && req.deviceId !== 'fleet:' + principal.id)) return res.sendStatus(403);
    const ctx = {
      householdId: primary, actor: { kind, id: principal.id }, surface: 'service',
      credentialGrants: principal.grants, evidence: [{ kind, expiresAt: proofUntil(runtime.accessService) }],
    };
    const revalidate = async () => {
      const current = await verify();
      return current?.credentialId === principal.credentialId && current.version === principal.version
        && current.bindingRevision === principal.bindingRevision && current.id === principal.id
        && targetId() === id && req.householdId === primary;
    };
    res.set('Cache-Control', 'private, no-store');
    // Pairing a screen already gave it this, for its own record alone. The household
    // needs no second grant to match, and can still refuse the screen by name.
    const ownReport = Boolean(station) && binding === 'self' && action === 'device.write' && principal.id === id;
    if (ownReport && runtime.policies.readForDecision(primary).grants.some(grant => grant.effect === 'deny' && grant.action === action
        && (grant.grantee?.kind === kind && grant.grantee.id === id
          || grant.resource?.type === type && grant.resource.id === id))) return res.sendStatus(403);
    if (preview && ownReport) return invoke();
    if (preview) {
      const decision = await runtime.accessService.authorize(ctx, action, resource);
      if (decision.effect !== 'allow') return res.sendStatus(decision.effect === 'unavailable' ? 503 : 403);
      return invoke();
    }
    if (activityRoute) {
      // Pin HTTP leases to the authenticated enrollment. Re-resolve policy
      // after a wait and require an individual device grant even on fleet reads.
      req.activityAccess = async deviceId => {
        if (!await revalidate()) return null;
        const rollout = req.activityRollout;
        if (deviceId !== undefined && !rollout?.canPublish(primary,deviceId)) return null;
        if (action === 'device.write' && binding === 'self' && principal.id === deviceId) {
          return {deviceId,connectionId:JSON.stringify([primary,deviceId,principal.credentialId,
            principal.version,principal.bindingRevision])};
        }
        if (action !== 'device.read' || !rollout?.canRead(primary,principal.id)
            || (binding !== 'directory' && id !== deviceId)) return null;
        const target = deviceId ? {type:'device',id:deviceId,householdId:primary} : resource;
        try {
          const proof = await verifyWorkload(action,target);
          if (proof?.kind !== 'device' || proof.householdId !== primary || proof.credentialId !== principal.credentialId || proof.version !== principal.version
            || proof.id !== principal.id || proof.bindingRevision !== principal.bindingRevision) return null;
          const caller = {...ctx,credentialGrants:proof.grants};
          const data = await runtime.accessService.resolveDataContext(caller,action,target,action+'.response',revalidate);
          const control = await mayControl(runtime.accessService,caller,target);
          // device.read already covers the whole legacy session queue.
          return {policyRevision:data.policyRevision,fullQueue:true,canControl:() => control,canView:(_entry,definition) => definition.privacy === 'household',canViewItem:() => true};
        } catch (error) { return refusedOnly(error); }
      };
    }
    if (ownReport) return await revalidate() ? invoke() : res.sendStatus(403);
    if (policy.kind === 'data') {
      req.accessData = await runtime.accessService.resolveDataContext(ctx, action, resource, action + '.response', revalidate);
      return invoke();
    }
    return await runtime.accessService.runAuthorized({ ctx, action, resource, revalidate }, invoke);
  } catch (error) {
    if (res.headersSent) return next(error);
    return res.sendStatus(accessErrorStatus(error) ?? 503);
  }
}

// The router supplies only the token-authenticated device and the current
// configuration owner. The credential registry independently pins the enrollment.
export const nfcDeviceBinding = principal => createHash('sha256').update(JSON.stringify([
  principal.householdId, principal.id, principal.credentialId, principal.bindingRevision,
  principal.owner?.accountId, principal.owner?.personId,
])).digest('hex');
// Authoring and live dispatch use the same current enrollment, credential,
// device configuration and verified owner when a grant pins a phone binding.
export function createNfcAssignmentDirectory({ configService, dataService, directory }) {
  const secrets = new NodeServiceCredentialSecrets();
  return householdId => {
    const devices = configService.getHouseholdDevices?.(householdId)?.devices ?? {};
    if (!Object.keys(devices).length) return [];
    const credentialStore = new YamlServiceCredentialStore({ dataService, householdIds: () => configService.getAllHouseholdIds() });
    const entries = dataService.household.readStrictEntry('auth/workloads', householdId).value?.entries ?? [];
    return entries.filter(row => row.kind === 'device' && devices[row.id] && row.usages?.includes('phone-inbox')
      && entries.filter(entry => entry.id === row.id && entry.kind === row.kind).length === 1).flatMap(row => {
      const phone = devices[row.id];
      if (phone.content_control?.provider !== 'phone-inbox') return [];
      const principal = credentialStore.read(householdId, row.credentialId);
      if (!principal || principal.revoked || principal.id !== row.id || principal.kind !== 'device'
          || !principal.usages.includes('phone-inbox')) return [];
      const currentNfcGrants = principal.grants.filter(grant => grant.action.startsWith('nfc.'));
      if (currentNfcGrants.some(grant => !row.grants?.some(item => item.action === grant.action
          && item.scope === grant.scope && item.grantee?.kind === 'device' && item.grantee.id === principal.id
          && item.resource?.type === grant.resource?.type && item.resource?.id === grant.resource?.id
          && (item.effect === undefined || item.effect === 'allow')))) return [];
      const member = directory.forAccount(householdId, principal.owner?.accountId);
      const token = configService.getHouseholdAuth(phone.content_control.auth_ref || 'dayside-android', householdId)?.[row.id]?.token;
      if (!member?.active || member.personId !== principal.owner?.personId || member.personId !== row.ownerPersonId
          || member.storageKey !== phone.owner || !token || !secrets.matches(token, principal.verifierDigest)) return [];
      return [{ principal, enrollment: row, label: phone.label ?? phone.name ?? row.id, nfcAdmin: phone.nfc_admin === true }];
    });
  };
}

const phonePath = '/api/v1/device/:deviceId/';
const nfcTarget = (ctx, input) => ctx.actor?.kind === 'device' && ctx.actor.id === input.deviceId
  && ctx.deviceOwner?.personId ? { type: 'device', id: input.deviceId, householdId: ctx.householdId,
    ownerId: ctx.deviceOwner.personId, ...(ctx.nfcBinding ? { binding: ctx.nfcBinding } : {}) } : null;

const householdTarget = ctx => ctx.actor?.kind === 'account' && ctx.householdId
  ? { type:'household', id:ctx.householdId, householdId:ctx.householdId } : null;

async function householdAdapter({req,res,runtime,primary,dispatch,invoke}) {
  bindHouseholdNfc(req, async effect => {
    const identity = req.authIdentity;
    if (!primary || req.householdId !== primary || identity?.householdId !== primary
        || !identity.session || identity.actor?.kind !== 'account') refuseContract();
    const ctx = {...identity,surface:'browser'};
    const revalidate = () => runtime.routes.isCurrent(identity)
      && !runtime.eligibilityConflicts(primary,identity.membership)
      && !!runtime.sessionStore.resolve({householdId:primary,accountId:identity.actor.id,sid:identity.session.id});
    return dispatch({ctx,input:{},revalidate,invoke:async access=>{
      const project = async () => {
        const allowed = async action => (await runtime.accessService.authorize(ctx,'nfc.household.'+action,householdTarget(ctx))).effect === 'allow';
        return effect({canRead:true,canMap:await allowed('map'),canRemove:await allowed('remove')});
      };
      return req.body.op === 'read' ? project() : access.authorizeAdditional('nfc.household.read',project);
    }});
  });
  return invoke();
}

export const nfcContracts = Object.freeze({
  owners: Object.freeze(['__capabilities/device-dispatch']),
  resolvers: Object.freeze({ 'nfc.household': householdTarget, 'nfc.device': nfcTarget, 'otp.device': nfcTarget, 'tablet.device': nfcTarget }),
  httpAdapters: Object.freeze({
    [contractParentKey({ surfaceId: 'http.device', channel: 'http', operation: 'POST ' + phonePath + 'tablet-escape' })]:
      ({ req, res, primary, runtime, selectKey, dispatch, invoke }) => {
        res.set('Cache-Control', 'private, no-store');
        bindNfcDispatch(req, async ({ deviceId, principal }, effect) => {
          const rule = runtime.catalog.contractOperation(selectKey());
          if (!primary || req.householdId !== primary || !principal.owner || rule?.action !== 'tablet.escape.request'
            || !req.verifyWorkload || req.screen || req.authIdentity?.session) refuseContract();
          const target = { type: 'device', id: deviceId, householdId: primary };
          const pinned = workloadPermission(principal, req.verifyWorkload);
          const revalidate = async () => Boolean(await pinned(rule.action, target));
          if (!await revalidate()) refuseContract();
          const ctx = { householdId: primary, actor: { kind: 'device', id: deviceId }, surface: 'service',
            deviceOwner: principal.owner, evidence: [{ kind: 'device', expiresAt: proofUntil(runtime.accessService) }] };
          return dispatch({ ctx, input: { deviceId }, revalidate, verifyPermission: pinned, invoke: effect });
        });
        return invoke();
      },
    [contractParentKey({surfaceId:'http.household',channel:'http',operation:'POST /api/v1/admin/household/nfc'})]: householdAdapter,
    ...Object.fromEntries(['nfc/admin', 'nfc/taps', 'otp/enroll'].map(route => [
    contractParentKey({ surfaceId: 'http.device', channel: 'http', operation: 'POST ' + phonePath + route }),
    ({ req, res, runtime, primary, selectKey, dispatch, invoke }) => {
      res.set('Cache-Control', 'private, no-store');
      bindNfcDispatch(req, async ({ deviceId, ownerKey, current, operationId }, effect) => {
        if (!primary || req.householdId !== primary || req.screen || req.authIdentity?.session
            || typeof req.verifyWorkload !== 'function' || !current()) refuseContract();
        const key = selectKey();
        const rule = key && runtime.catalog.contractOperation(key);
        const enrollment = route === 'otp/enroll';
        if (!rule || (enrollment && rule.action !== 'otp.cards.enroll')) refuseContract('unknown_operation');
        const target = { type: 'device', id: deviceId, householdId: primary };
        const verify = async (action, resource) => {
          const principal = await req.verifyWorkload(action, resource);
          const owner = principal?.owner;
          const member = owner && runtime.directory.forAccount(primary, owner.accountId);
          return principal?.kind === 'device' && principal.id === deviceId && principal.credentialId
            && principal.householdId === primary && owner?.householdId === primary
            && member?.active && member.householdId === primary && member.personId === owner.personId
            && (!enrollment || (member.ageClass === 'adult'
              && member.roles?.some(role => role === 'owner' || role === 'admin')))
            && member.storageKey === ownerKey && current() ? principal : null;
        };
        const principal = await verify(rule.action, target);
        if (!principal) refuseContract();
        const pinned = workloadPermission(principal, verify);
        const binding = () => {
          try {
            const enrolled = runtime.nfcAssignmentDevices?.(primary).find(row => row.principal.id === deviceId);
            return enrolled && nfcDeviceBinding(enrolled.principal) === nfcDeviceBinding(principal) ? nfcDeviceBinding(principal) : undefined;
          } catch {
            // Pinned assignments cannot match an unverifiable enrollment.
            return undefined;
          }
        };
        const verifiedBinding = binding();
        const revalidate = async () => Boolean(await pinned(rule.action, target)) && binding() === verifiedBinding;
        const ctx = { householdId: primary, actor: { kind: 'device', id: deviceId }, surface: 'service',
          deviceOwner: principal.owner, nfcBinding: verifiedBinding, evidence: [{ kind: 'device', expiresAt: proofUntil(runtime.accessService) }] };
        const partition = JSON.stringify([primary, principal.owner.personId, principal.owner.accountId,
          principal.credentialId, principal.bindingRevision, principal.version]);
        return dispatch({ ctx, input: { deviceId }, operationId, revalidate, verifyPermission: pinned,
          invoke: async access => {
          const allowed = async action => {
            const credential = await pinned(action,target);
            if (!credential) return false;
            const decision = await runtime.accessService.authorize({...ctx,credentialGrants:credential.grants},action,
              {...target,ownerId:principal.owner.personId});
            return decision.effect === 'allow';
          };
          const grants = async () => ({canMap:await allowed('nfc.tags.map'),canRemove:await allowed('nfc.tags.remove')});
          return effect({...access,partition,grants});
        } });
      });
      return invoke();
    },
  ]))}),
});

export const meetingAction = method => method === 'POST' ? 'device.meetings.join' : 'device.meetings.read';

export function hasMeetingGrant({ grants, action, deviceId, identity }) {
  // A household-wide entitlement alone cannot authorize a particular screen.
  const has = (kind, id) => grants.some(g => g.action === action && g.effect === 'allow'
    && g.scope === 'resource' && g.resource?.type === 'device' && g.resource.id === deviceId
    && g.grantee.kind === kind && g.grantee.id === id);
  return (has('person', identity.membership.personId) || has('account', identity.membership.accountId))
    && (identity.actor.kind === 'account' || has('device', identity.actor.id));
}

// Dispatch a short authorization check each time. Never retain an IAM write
// lock while a screen wakes, so a revocation can take effect before launch.
async function meetingAdapter({ req, res, runtime, primary, dispatch, invoke }) {
  res.set('Cache-Control', 'private, no-store');
  const deviceId = req.params.deviceId;
  if (!primary || req.householdId !== primary || req.screen) return res.status(403).json({ status: 'forbidden' });
  const identity = req.authIdentity;
  const target = { type: 'device', id: deviceId, householdId: primary };
  const action = meetingAction(req.method);
  let ctx, revalidate, verifyPermission, principalId;
  if (identity?.session) {
    if (identity.actor?.kind !== 'account' || identity.householdId !== primary || req.headers.authorization) {
      return res.status(403).json({ status: 'forbidden' });
    }
    ctx = { ...identity, surface: 'browser' };
    principalId = JSON.stringify([primary, 'account', identity.actor.id]);
    revalidate = () => runtime.routes.isCurrent(identity)
      && !runtime.eligibilityConflicts(primary, identity.membership)
      && !!runtime.sessionStore.resolve({ householdId: primary, accountId: identity.actor.id, sid: identity.session.id });
  } else {
    if (!req.headers.authorization || !req.verifyWorkload) return res.status(401).json({ status: 'unauthenticated' });
    const principal = await req.verifyWorkload(action, target);
    if (principal?.kind !== 'device' || !principal.credentialId || principal.householdId !== primary
        || principal.owner?.householdId !== primary || req.get('X-Dayside-Device') !== 'fleet:' + principal.id) {
      return res.status(403).json({ status: 'forbidden' });
    }
    const { id, owner } = principal;
    const pinned = workloadPermission(principal, req.verifyWorkload);
    verifyPermission = phone => async (operation, resource) => {
      const current = await pinned(operation, resource);
      const member = runtime.directory.forAccount(primary, owner.accountId);
      return current?.owner?.personId === owner.personId && current.owner.accountId === owner.accountId
        && member?.active && member.personId === owner.personId
        && !runtime.eligibilityConflicts(primary, member)
        && await phone(req, id, member.storageKey, principal) ? current : null;
    };
    ctx = { householdId: primary, actor: { kind: 'device', id }, surface: 'service', deviceOwner: owner,
      evidence: [{ kind: 'device', expiresAt: proofUntil(runtime.accessService, 65000) }] };
    principalId = JSON.stringify([primary, 'device', id, owner.personId]);
  }
  bindMeetingAccess(req, { principalId, authorize: async phone => {
    if (req.householdId !== primary || req.params.deviceId !== deviceId || req.screen || res.destroyed) return false;
    try {
      return await dispatch({ ctx, input: { deviceId }, verifyPermission: verifyPermission?.(phone), revalidate,
        invoke: ({ ctx: current }) => {
          if (res.destroyed || res.writableEnded || !runtime.routes.enabledFor(req)) return false;
          const { grants } = runtime.policies.readForDecision(primary);
          return hasMeetingGrant({ grants, action, deviceId, identity: current });
        },
      });
    } catch (error) {
      if ([401, 403].includes(accessErrorStatus(error))) return false;
      throw error;
    }
  } });
  return invoke();
}

export const meetingContracts = {
  resolvers: { 'meeting.device': (ctx, { deviceId }) => ({
    type: 'device', id: deviceId, householdId: ctx.householdId,
    ownerId: ctx.actor.kind === 'device' ? ctx.deviceOwner.personId : ctx.membership?.personId,
  }) },
  httpAdapters: Object.fromEntries(['GET', 'HEAD', 'POST'].map(method => [
    contractParentKey({ surfaceId: 'http.device', channel: 'http', operation: method + ' ' + phonePath + 'meetings/zoom' }),
    meetingAdapter,
  ])),
};
