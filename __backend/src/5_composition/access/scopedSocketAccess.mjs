import { matchesRegisteredDispatch, registeredBindingDTO } from './registeredDispatch.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { permissionRecord } from './contractCatalog.mjs';
import { tokenResolver } from '#api/middleware/tokenResolver.mjs';

import { mqttDeliveryTopics, registerMqttProjections } from './householdMqttInputs.mjs';


const self = 'access.sessions.self';

/** Only the server publisher can supply a resource. A subscription records
 * interest, never a grant, and cannot trigger a cache replay. */
export function createScopedSocketAccess({ scopedAuth, domainConfig, path = '/ws', media, requireIsolation = false, live = null }) {
  if (!scopedAuth) return requireIsolation ? {
    connect: async () => null, accepts: () => false,
    inventory: () => ({ mounted: [], opaque: [{ channel: 'ws', reason: 'scoped_sessions_required' }] }),
  } : null;
  const topics = new Map(Object.entries(mqttDeliveryTopics));
  const { catalog } = scopedAuth;
  registerMqttProjections(catalog);
  const keyFor = operation => ({ surfaceId: 'browser-socket', channel: 'ws', operation });
  const installed = new Map();
  function register(operation, action, socketPolicy, socketResourceType, projectionId, effectTarget = null) {
    const binding = catalog.registerSurface({ ...keyFor(operation), action, projectionId, effectTarget,
      owner: socketPolicy.startsWith('lesson-') ? 'instruct' : effectTarget ? 'media' : 'eventbus', kind: effectTarget ? 'command' : 'data' });
    installed.set(operation, { binding, socketPolicy, socketResourceType });
  }
  if (media) {
    if (!catalog.action('media.queue')) catalog.registerAction({
      id:'media.queue', scope:'household', callerKinds:['account'], surfaces:['browser'], proof:['session'],
    });
    catalog.registerProjection({ id:'media.queue.live', action:'media.queue', audience:'actor' });
    topics.set('media:queue', ['media.queue','media.queue.live','media']);
    register('publish media:command', 'media.queue', 'queue-command', 'media', null, 'media.queue');
  }
  register('upgrade ' + path, self, 'session', 'sessions', self);
  for (const [topic, [action, projectionId, resourceType]] of topics) {
    register('subscribe ' + topic, self, 'interest', 'sessions', self);
    register('deliver ' + topic, action, topic === 'media:queue' ? 'queue-delivery' : 'projection', resourceType, projectionId);
  }
  const { sessionStore, tokenOptions, accessService, routes } = scopedAuth;
  function current(operation) {
    const entry = installed.get(operation);
    const key = keyFor(operation);
    if (!entry || scopedAuth.contractsReady?.() === false || catalog.surface(key) !== entry.binding) return false;
    const contract = catalog.contractOperation(key);
    if (!contract) return catalog.openApi() === null;
    return catalog.registeredDispatchSurface(key) === entry.binding
      && matchesRegisteredDispatch(contract, entry.binding)
      && contract.registeredDispatch.socketPolicy === entry.socketPolicy
      && contract.resourceType === entry.socketResourceType;
  }
  const deliveryCurrent = topic => current('subscribe ' + topic) && current('deliver ' + topic);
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
    if (!current('upgrade ' + path) || !req || req.policyRevision == null || req.policyRevision !== revisionFor(identity.householdId)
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
      if (!deliveryCurrent(topic)) return false;
      if (topic === 'media:queue') {
        if (resource.id !== '/queue') return false;
        await checkQueue(principal, payload, revision, 'resume');
      } else {
        const [action, projectionId] = expected;
        const data = await accessService.resolveDataContext(principal, action, resource, projectionId);
        if (data.householdId !== principal.householdId || data.projectionId !== projectionId
            || data.policyRevision !== revision) return false;
      }
      return deliveryCurrent(topic) && active(principal) && revisionFor(principal.householdId) === revision;
    } catch { return false; }
  }
  return {
    // Asked by the bus before each decision, so the switch works without a restart.
    enforced: () => live?.enforced() !== false,
    canDeliver, deliveryCurrent, revisionFor,
    installProtocol(protocol) {
      const [manifest] = loadContractManifests(['__backend']);
      const participant = protocol === 'instruct.participant.v1';
      const conversation = protocol === 'instruct.media.v1';
      if (conversation || participant || protocol === 'instruct.activity.v1') {
        const action = conversation ? 'instruct.media.read' : participant ? 'instruct.participant.read' : 'instruct.activity.read';
        const projection = conversation ? 'instruct.media.signaling' : participant ? 'instruct.participant.assignments' : 'instruct.activity.status';
        const permission = manifest.permissions.find(item => item.id === action);
        if (!permission || permission.authority || permission.defaultRoles.length) throw new Error('Invalid lesson status permission');
        if (!catalog.action(action)) catalog.registerAction(permission);
        catalog.registerRolePermission(permissionRecord({ ...permission, operations: [] }, null));
        catalog.registerProjection({ id: projection, action, audience: 'actor' });
        register('subscribe ' + protocol, action, 'lesson-interest', 'router', projection);
        register('deliver ' + protocol, action, 'lesson-delivery', 'router', projection);
        const command = conversation ? 'instruct.media.write' : participant ? 'instruct.participant.write' : 'instruct.guidance.write';
        const guidance = manifest.permissions.find(item => item.id === command);
        if (!guidance || guidance.authority || guidance.defaultRoles.length) throw new Error('Invalid guidance permission');
        if (!catalog.action(command)) catalog.registerAction(guidance);
        catalog.registerRolePermission(permissionRecord({ ...guidance, operations: [] }, null));
        register('publish ' + protocol, command, 'lesson-command', 'router', null, command);
        return;
      }
      if (protocol !== 'instruct.v1') throw new Error('Unknown private protocol');
      for (const action of ['instruct.observe.read', 'instruct.direct.write']) {
        const permission = manifest.permissions.find(item => item.id === action);
        if (permission?.authority !== 'admin') throw new Error('Missing live lesson permission');
        if (!catalog.action(action)) catalog.registerAction(permission);
        catalog.registerRolePermission(permissionRecord({ ...permission, operations: [] }, permission.authority));
      }
      const read = 'instruct.observe.read';
      catalog.registerProjection({ id: 'instruct.live.snapshot', action: read, audience: 'actor' });
      register('subscribe instruct.v1', read, 'lesson-interest', 'router', 'instruct.live.snapshot');
      register('deliver instruct.v1', read, 'lesson-delivery', 'router', 'instruct.live.snapshot');
      register('publish instruct.v1', 'instruct.direct.write', 'lesson-command', 'router', null, 'instruct.direct.write');
    },
    protocolCurrent: name => ['instruct.activity.v1', 'instruct.participant.v1', 'instruct.media.v1'].includes(name)
      ? current('subscribe ' + name) && current('deliver ' + name) && current('publish ' + name) && live?.enforced() !== false
      : name === 'instruct.v1' && current('subscribe instruct.v1')
      && current('deliver instruct.v1') && current('publish instruct.v1'),
    async publish(actor, message, live) {
      if (!media || message.topic !== 'media:command' || !current('publish media:command') || actor.householdId !== media.ownerId
          || !active(actor) || !live()) return;
      const { action, contentId } = message;
      if (['play','add','queue'].includes(action) && (typeof contentId !== 'string' || !contentId.trim())) return;
      const revision = revisionFor(actor.householdId);
      if (revision == null) return;
      const stillCurrent = () => current('publish media:command') && live();
      const guard = snapshot => checkQueue(actor, snapshot, revision, 'cast', stillCurrent);
      await guard({items:[]});
      if (!stillCurrent()) return;
      return media.execute({ action, contentId, householdId:actor.householdId }, guard);
    },
    restricted({ headers }) {
      const householdId = hosts.get(headers.host?.toLowerCase());
      if (!householdId) return false;
      const req = { headers, householdId, householdBinding: { mapped: true, ingressKind: 'browser' } };
      authenticate(req, null, () => {});
      return req.authIdentity?.membership?.roles?.includes('instruct-only') === true;
    },
    async connect({ headers }) {
      const host = headers.host?.toLowerCase();
      const householdId = hosts.get(host);
      if (!current('upgrade ' + path) || !householdId || headers.origin !== 'https://' + host) return null;
      const req = { headers, householdId, householdBinding: { mapped: true, ingressKind: 'browser' } };
      if (!tokenOptions.enabledFor(req) || !tokenOptions.boundFor(req)) return null;
      authenticate(req, null, () => {});
      if (!req.authIdentity) return null;
      const identity = { ...req.authIdentity, surface: 'browser' };
      const designated = identity.membership?.roles?.includes('instruct-only') === true;
      // The same reading as the socket server, which selects the first offered protocol.
      const protocol = headers['sec-websocket-protocol']?.split(',')[0].trim();
      const observer = protocol === 'instruct.activity.v1';
      if (protocol === 'instruct.media.v1') {
        if (live?.enforced() !== true || !await routes.instructionAccess?.mediaEndpoint(identity)) return null;
      } else if (observer !== designated || (observer && (live?.enforced() === false
          || !await routes.instructionAccess?.enter(identity)))) return null;
      if (protocol === 'instruct.participant.v1'
          && (live?.enforced() === false || !await routes.instructionAccess?.participant(identity))) return null;
      bindings.set(identity, { householdId, householdBinding:req.householdBinding,
        policyRevision:revisionFor(householdId), headers:{host, origin:headers.origin} });
      if (!active(identity)) return null;
      const resource = { householdId, type: 'sessions', id: householdId, ownerId: identity.membership.personId };
      const grant = await accessService.resolveDataContext(identity, self, resource, self);
      if (grant.householdId !== householdId || grant.projectionId !== self || grant.policyRevision !== revisionFor(householdId)
          || !active(identity) || !current('upgrade ' + path)) return null;
      return identity;
    },
    active,
    // WebSocketEventBus checks the live authenticated session before recording
    // interest. A subscribed topic must still pass the independent data gate.
    accepts: topic => topics.has(topic) && current('subscribe ' + topic),
    deliver(principal, frame, revision) {
      const expected = topics.get(frame.topic);
      if (!expected || expected[0] !== frame.action || expected[1] !== frame.projectionId
          || frame.householdId !== principal.householdId || frame.retain || frame.replay) return false;
      return canDeliver({ ...frame, principal, revision });
    },
    inventory(mountedPath) {
      const mounted = [...installed].map(([operation, { binding, socketPolicy, socketResourceType }]) => ({
        ...keyFor(socketPolicy === 'session' ? 'upgrade ' + mountedPath : operation),
        source: '__backend/src/5_composition/access/scopedSocketAccess.mjs', sourceOwner: '__backend',
        socketPolicy, socketResourceType,
        ...(socketPolicy !== 'session' || mountedPath === path ? { mountedBinding: registeredBindingDTO(binding) } : {}),
      }));
      return { mounted, opaque: [] };
    },
  };
}
