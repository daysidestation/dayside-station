import { tokenResolver } from '#api/middleware/tokenResolver.mjs';

import { mqttDeliveryTopics, registerMqttProjections } from './householdMqttInputs.mjs';

const topics = new Map(Object.entries(mqttDeliveryTopics));
const self = 'access.sessions.self';

function registerSocketSurfaces(catalog, path) {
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
export function createScopedSocketAccess({ scopedAuth, domainConfig, path = '/ws' }) {
  if (!scopedAuth) return null;
  registerSocketSurfaces(scopedAuth.catalog, path);
  const { sessionStore, tokenOptions, accessService, routes } = scopedAuth;
  const authenticate = tokenResolver({ sessionStore, scopedSessions: tokenOptions, jwtConfig: {} });
  const hosts = new Map();
  for (const [name, id] of Object.entries(domainConfig?.domain_mapping ?? {})) {
    const key = name.toLowerCase();
    hosts.set(key, hosts.has(key) && hosts.get(key) !== id ? null : id);
  }
  function active(identity) {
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
  return {
    async connect({ headers }) {
      const host = headers.host?.toLowerCase();
      const householdId = hosts.get(host);
      if (!householdId || headers.origin !== 'https://' + host) return null;
      const req = { headers, householdId, householdBinding: { mapped: true, ingressKind: 'browser' } };
      if (!tokenOptions.enabledFor(req) || !tokenOptions.boundFor(req)) return null;
      authenticate(req, null, () => {});
      if (!req.authIdentity || !active(req.authIdentity)) return null;
      const identity = { ...req.authIdentity, surface: 'browser' };
      const resource = { householdId, type: 'sessions', id: householdId, ownerId: identity.membership.personId };
      const grant = await accessService.resolveDataContext(identity, self, resource, self);
      if (grant.householdId !== householdId || grant.projectionId !== self || !active(identity)) return null;
      return identity;
    },
    active,
    accepts: topic => topics.has(topic),
    async deliver(identity, { topic, resource, householdId, action, projectionId }) {
      const expected = topics.get(topic);
      if (!expected || expected[0] !== action || expected[1] !== projectionId || expected[2] !== resource?.type
          || householdId !== identity.householdId || resource.householdId !== householdId) return false;
      const data = await accessService.resolveDataContext(identity, action, resource, projectionId);
      return data.householdId === householdId && data.projectionId === projectionId
        && data.policyRevision === scopedAuth.policies.read(householdId).revision;
    },
    inventory(path) {
      const mounted = [{ channel:'ws', surfaceId:'browser-socket', operation:'upgrade ' + path }];
      for (const [topic] of topics) {
        mounted.push({ channel:'ws', surfaceId:'browser-socket', operation:'subscribe ' + topic });
        mounted.push({ channel:'ws', surfaceId:'browser-socket', operation:'deliver ' + topic });
      }
      return { mounted, opaque: [] };
    },
  };
}
