import { contractBinding, dispatchContract } from './contractDispatch.mjs';
import { tokenResolver } from '#api/middleware/tokenResolver.mjs';

import { mqttDeliveryTopics, registerMqttProjections } from './householdMqttInputs.mjs';


const self = 'access.sessions.self';

function registerSocketSurfaces(catalog, path, topics) {
  registerMqttProjections(catalog);
  function register(operation, action, projectionId) {
    catalog.registerSurface({ channel: 'ws', surfaceId: 'browser-socket', operation,
      action, projectionId, owner: 'eventbus', kind: 'data' });
  }
  register('upgrade ' + path, self, self);
  for (const [topic, [action, projectionId]] of topics) {
    register('subscribe ' + topic, self, self);
    register('deliver ' + topic, action, projectionId);
  }
}

/** Only the server publisher can supply a resource. A subscription records
 * interest, never a grant, and cannot trigger a cache replay. */
export function createScopedSocketAccess({ scopedAuth, domainConfig, path = '/ws', media, requireIsolation = false }) {
  if (!scopedAuth) return requireIsolation ? {
    connect: async () => null, accepts: () => false,
    inventory: () => ({ mounted: [], opaque: [{ channel: 'ws', reason: 'scoped_sessions_required' }] }),
  } : null;
  const topics = new Map(Object.entries(mqttDeliveryTopics));
  const { catalog } = scopedAuth;
  if (media) {
    if (!catalog.action('media.queue')) catalog.registerAction({
      id:'media.queue', scope:'household', callerKinds:['account'], surfaces:['browser'], proof:['session'],
    });
    catalog.registerProjection({ id:'media.queue.live', action:'media.queue', audience:'actor' });
    topics.set('media:queue', ['media.queue','media.queue.live','media']);
    catalog.registerSurface({ channel:'ws', surfaceId:'browser-socket', operation:'publish media:command',
      action:'media.queue', owner:'media', kind:'command', effectTarget:'media.queue' });
  }
  registerSocketSurfaces(catalog, path, topics);
  const { sessionStore, tokenOptions, accessService, routes } = scopedAuth;
  const keyFor = operation => ({ surfaceId: 'browser-socket', channel: 'ws', operation });
  async function bound(operation, ctx, input, invoke, revalidate) {
    const key = keyFor(operation);
    const binding = contractBinding(catalog, key);
    if (!binding) return false;
    if (binding.legacy) return invoke();
    return dispatchContract({ catalog, accessService, key, ctx, input, invoke, revalidate });
  }
  const authenticate = tokenResolver({ sessionStore, scopedSessions: tokenOptions, jwtConfig: {} });
  const hosts = new Map();
  for (const [name, id] of Object.entries(domainConfig?.domain_mapping ?? {})) {
    const key = name.toLowerCase();
    hosts.set(key, hosts.has(key) && hosts.get(key) !== id ? null : id);
  }
  const bindings = new WeakMap();
  const revisionFor = id => scopedAuth.policies.read(id).revision;
  function active(identity) {
    const req = bindings.get(identity);
    if (!req || req.policyRevision == null || req.policyRevision !== revisionFor(identity.householdId)
        || hosts.get(req.headers.host) !== identity.householdId
        || req.headers.origin !== 'https://' + req.headers.host
        || !tokenOptions.enabledFor(req) || !tokenOptions.boundFor(req)) return false;
    const { householdId, actor, session, membership, evidence } = identity;
    const now = routes.now();
    if (now >= evidence[0].expiresAt) return false;
    const live = sessionStore.resolve({ householdId, accountId: actor.id, sid: session.id, now });
    if (!live || live.credentialRevision !== session.credentialRevision
        || tokenOptions.credentialRevision(actor.id) !== live.credentialRevision) return false;
    const member = tokenOptions.memberships.forAccount(householdId, actor.id);
    return member?.active === true && member.ageClass === 'adult' && member.accountId === actor.id
      && member.householdId === householdId && member.personId === membership.personId
      && member.revision === membership.revision;
  }
  async function checkQueue(actor, snapshot, revision, operation, live = () => true) {
    const audience = actor.membership.personId;
    if (!media || actor.householdId !== media.ownerId || !audience) throw new Error('Invalid queue audience');
    const checkPolicy = async () => {
      if (accessService.selectPolicy) await accessService.resolveDataContext(actor, 'media.queue',
        { householdId: media.ownerId, type: 'media', id: '/queue' }, 'media.queue.live');
    };
    await checkPolicy();
    let deadline = Infinity;
    async function requireGrant(itemId, operation) {
      const grant = await media.authorizePlayback({ actor, audience, itemId, operation });
      if (!grant?.ok || grant.audience !== audience || grant.ownerId !== media.ownerId) throw new Error('Queue denied');
      deadline = Math.min(deadline, grant.expiresAt);
    }
    await requireGrant('/queue', 'queue');
    for (const item of snapshot.items) await requireGrant(item.contentId, operation);
    await checkPolicy();
    if (!live() || !active(actor) || !(deadline > routes.now()) || revisionFor(actor.householdId) !== revision) {
      throw new Error('Queue authority expired');
    }
  }
  async function canDeliver({principal, topic, resource, revision, payload}) {
    try {
      const expected = topics.get(topic);
      if (!expected || resource?.type !== expected[2] || resource.householdId !== principal.householdId
          || revision == null || revisionFor(principal.householdId) !== revision || !active(principal)) return false;
      return await bound('deliver ' + topic, principal, { resource }, async () => {
        if (topic === 'media:queue') {
          if (resource.id !== '/queue') return false;
          await checkQueue(principal, payload, revision, 'resume');
        } else {
          const [action, projectionId] = expected;
          const data = await accessService.resolveDataContext(principal, action, resource, projectionId);
          if (data.householdId !== principal.householdId || data.projectionId !== projectionId
              || data.policyRevision !== revision) return false;
        }
        return active(principal) && revisionFor(principal.householdId) === revision;
      }, () => active(principal) && revisionFor(principal.householdId) === revision);
    } catch { return false; }
  }
  return {
    canDeliver, revisionFor,
    async publish(actor, message, live) {
      if (!media || message.topic !== 'media:command' || actor.householdId !== media.ownerId
          || !active(actor) || !live()) return;
      const { action, contentId } = message;
      if (['play','add','queue'].includes(action) && (typeof contentId !== 'string' || !contentId.trim())) return;
      const revision = revisionFor(actor.householdId);
      if (revision == null) return;
      const guard = snapshot => checkQueue(actor, snapshot, revision, 'cast', live);
      await guard({items:[]});
      return bound('publish media:command', actor, { action, contentId },
        () => media.execute({ action, contentId, householdId:actor.householdId }, guard),
        () => active(actor) && live());
    },
    async connect({ headers }) {
      const host = headers.host?.toLowerCase();
      const householdId = hosts.get(host);
      if (!householdId || headers.origin !== 'https://' + host) return null;
      const req = { headers, householdId, householdBinding: { mapped: true, ingressKind: 'browser' } };
      if (!tokenOptions.enabledFor(req) || !tokenOptions.boundFor(req)) return null;
      authenticate(req, null, () => {});
      if (!req.authIdentity) return null;
      const identity = { ...req.authIdentity, surface: 'browser' };
      bindings.set(identity, { householdId, householdBinding:req.householdBinding,
        policyRevision:revisionFor(householdId), headers:{host, origin:headers.origin} });
      if (!active(identity)) return null;
      const resource = { householdId, type: 'sessions', id: householdId, ownerId: identity.membership.personId };
      return await bound('upgrade ' + path, identity, { resource }, async () => {
        const grant = await accessService.resolveDataContext(identity, self, resource, self);
        if (grant.householdId !== householdId || grant.projectionId !== self || grant.policyRevision !== revisionFor(householdId) || !active(identity)) return null;
        return identity;
      }, () => active(identity)) || null;
    },
    active,
    accepts: topic => {
      if (!topics.has(topic)) return false;
      const binding = contractBinding(catalog, keyFor('subscribe ' + topic));
      // Subscription records interest only. A protected contract requires
      // an authenticated asynchronous subscription adapter before admission.
      return !!binding?.legacy || binding?.contract?.access === 'public';
    },
    deliver(principal, frame, revision) {
      const expected = topics.get(frame.topic);
      if (!expected || expected[0] !== frame.action || expected[1] !== frame.projectionId
          || frame.householdId !== principal.householdId || frame.retain || frame.replay) return false;
      return canDeliver({ ...frame, principal, revision });
    },
    inventory(path) {
      const mounted = [{ channel:'ws', surfaceId:'browser-socket', operation:'upgrade ' + path }];
      if (media) mounted.push({ channel:'ws', surfaceId:'browser-socket', operation:'publish media:command' });
      for (const [topic] of topics) {
        mounted.push({ channel:'ws', surfaceId:'browser-socket', operation:'subscribe ' + topic });
        mounted.push({ channel:'ws', surfaceId:'browser-socket', operation:'deliver ' + topic });
      }
      return { mounted, opaque: [] };
    },
  };
}
