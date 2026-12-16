const HOUSEHOLD_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;

function normalizeTopicNamespace(namespace) {
  if (typeof namespace !== 'string') return null;
  const normalized = namespace.replace(/^\/+|\/+$/g, '');
  if (!normalized || normalized.split('/').some(part => !part || part === '.' || part === '..' || /[+#]/.test(part))) return null;
  return normalized;
}

/**
 * Bind one backend MQTT connection to its server-selected household. Broker
 * ACL enforcement is a required assertion because client-side topic prefixes
 * alone cannot stop a credential from subscribing to another namespace.
 */
function hasHouseholdGrant(identity, householdId, direction = 'connect') {
  const action = direction === 'connect' ? 'mqtt.household.connect'
    : direction === 'subscribe' ? 'mqtt.household.subscribe'
      : direction === 'publish' ? 'mqtt.household.publish' : null;
  const matches = candidate => candidate?.scope === 'resource'
    && candidate.resource?.type === 'mqtt-household'
    && candidate.resource?.id === householdId
    && candidate.grantee?.kind === identity?.kind
    && candidate.grantee?.id === identity?.id
    && candidate.effect === 'allow';
  return action !== null
    && identity?.householdId === householdId
    && typeof identity.credentialId === 'string'
    && Number.isSafeInteger(identity.version)
    && identity.grants?.some(grant => grant?.action === 'mqtt.household.connect' && matches(grant)) === true
    && identity.grants?.some(grant => grant?.action === action && matches(grant)) === true;
}

export function createHouseholdMqttBinding({
  householdId, username, password, topicNamespace, brokerAclEnforced,
  credentialIdentity, verifyCredentialVersion,
} = {}) {
  if (typeof householdId !== 'string' || !HOUSEHOLD_ID.test(householdId)) {
    throw new TypeError('MQTT household binding requires a valid server-selected household ID');
  }
  const namespace = normalizeTopicNamespace(topicNamespace);
  if (!username || typeof username !== 'string' || !password || typeof password !== 'string'
      || brokerAclEnforced !== true || !namespace) {
    throw new Error(`MQTT household ${householdId} is unavailable: credentials, a topic namespace, and broker ACL enforcement are required`);
  }
  if (namespace !== `households/${householdId}`) {
    throw new Error(`MQTT topic namespace is not bound to household ${householdId}`);
  }
  if (!hasHouseholdGrant(credentialIdentity, householdId)
      || typeof verifyCredentialVersion !== 'function') {
    throw new Error(`MQTT household ${householdId} is unavailable: an enrolled, versioned household credential with the exact MQTT grant is required`);
  }

  return Object.freeze({
    householdId,
    username,
    password,
    topicNamespace: namespace,
    credentialId: credentialIdentity.credentialId,
    credentialVersion: credentialIdentity.version,
    async isCurrent(direction = 'connect') {
      if (!['connect', 'subscribe', 'publish'].includes(direction)) return false;
      const current = await verifyCredentialVersion({
        householdId,
        credentialId: credentialIdentity.credentialId,
        version: credentialIdentity.version,
        usage: 'mqtt.household.connect',
      });
      return hasHouseholdGrant(current, householdId, direction)
        && current.credentialId === credentialIdentity.credentialId
        && current.version === credentialIdentity.version
        && current.kind === credentialIdentity.kind
        && current.id === credentialIdentity.id;
    },
    topic(localTopic) {
      if (typeof localTopic !== 'string' || !localTopic || localTopic.startsWith('/')
          || localTopic.split('/').some(part => !part || part === '.' || part === '..' || /[+#]/.test(part))) {
        throw new TypeError('MQTT local topic must be a concrete relative topic');
      }
      return `${namespace}/${localTopic}`;
    },
    filter(localFilter) {
      if (typeof localFilter !== 'string' || !localFilter || localFilter.startsWith('/')) {
        throw new TypeError('MQTT local filter must be a relative topic filter');
      }
      const parts = localFilter.split('/');
      if (parts.some((part, index) => !part || part === '.' || part === '..'
          || (part.includes('+') && part !== '+')
          || (part.includes('#') && (part !== '#' || index !== parts.length - 1)))) {
        throw new TypeError('MQTT local filter contains an invalid wildcard or path segment');
      }
      return `${namespace}/${localFilter}`;
    },
    allows(topic) {
      return typeof topic === 'string' && topic.startsWith(`${namespace}/`)
        && !topic.slice(namespace.length + 1).split('/').some(part => !part || part === '.' || part === '..' || /[+#]/.test(part));
    },
  });
}

export default createHouseholdMqttBinding;
