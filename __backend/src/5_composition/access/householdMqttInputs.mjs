import { proofUntil } from './proofTime.mjs';
import { contractBinding, dispatchContract, refuseContract } from './contractDispatch.mjs';
import { inspectBoundBrokerInputs } from './brokerInventory.mjs';
import { YamlServiceCredentialStore, NodeServiceCredentialSecrets } from '#adapters/auth/YamlServiceCredentialStore.mjs';
import { ServiceCredentialRegistry } from '#apps/auth/ServiceCredentialRegistry.mjs';
import { createHouseholdMqttBinding } from '#apps/eventbus/HouseholdMqttBinding.mjs';
import { householdMqttConnector } from '#adapters/hardware/HouseholdMqttConnector.mjs';
import { MQTTSensorAdapter } from '#adapters/hardware/mqtt-sensor/MQTTSensorAdapter.mjs';
import { MQTTSelectorAdapter } from '#adapters/hardware/mqtt-selector/MQTTSelectorAdapter.mjs';

export const mqttDeliveryTopics = {
  vibration: ['fitness.sensor.read', 'fitness.live.sensor', 'fitness.equipment'],
  rider_select: ['fitness.selector.read', 'fitness.live.selector', 'fitness.equipment'],
  gaming: ['games.party.buzzer.read', 'games.party.live.buzzer', 'games.party.buzzer'],
};

export function registerMqttProjections(catalog) {
  for (const [action, projectionId] of Object.values(mqttDeliveryTopics)) {
    if (!catalog.action(action)) catalog.registerAction({
      id: action, scope: 'household', callerKinds: ['account'], surfaces: ['browser'], proof: ['session'],
    });
    if (!catalog.projection(action, projectionId)) catalog.registerProjection({ id: projectionId, action, audience: 'actor' });
  }
}

export function mqttCredentialVerifier({ configService, dataService }) {
  return new ServiceCredentialRegistry({
    repository: new YamlServiceCredentialStore({ dataService, householdIds: () => configService.getAllHouseholdIds() }),
    secrets: new NodeServiceCredentialSecrets(), now: Date.now,
    runManagementAuthorized() { throw new Error('Read-only MQTT credential verifier'); },
  });
}

export async function createHouseholdMqttInputs({
  householdId, configService, registry, catalog, accessService, contractsReady, broadcast, memberFor, logger, connect, partySelectors = [],
}) {
  const config = configService.getHouseholdIntegration(householdId, 'mqtt', { strict: true });
  const broker = URL.parse(config?.url);
  const ref = config?.auth_ref ?? 'mqtt';
  if (!broker?.hostname || !['mqtt:', 'mqtts:'].includes(broker.protocol) || broker.username || broker.password
      || broker.search || broker.hash || (broker.pathname && broker.pathname !== '/')
      || typeof ref !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(ref)) {
    throw new Error('Invalid household broker configuration');
  }
  const auth = configService.getHouseholdAuth(ref, householdId);
  const credentialIdentity = await registry.verify({
    credential: auth?.credential, usage: 'mqtt.household.connect', originHouseholdId: householdId,
  });
  if (credentialIdentity?.kind !== 'service') throw new Error('Broker service credential required');
  const binding = createHouseholdMqttBinding({
    householdId, username: auth?.username, password: auth?.password,
    topicNamespace: config.namespace, brokerAclEnforced: config.broker_acl_enforced,
    credentialIdentity, verifyCredentialVersion: input => registry.verifyVersion(input),
  });
  if (!await binding.isCurrent('subscribe')) throw new Error('Broker subscription not authorized');
  const connector = householdMqttConnector({ binding, brokerUrl: config.url, connect,
    authorizeSubscription: async (topic, invoke) => {
      if (contractsReady?.() === false) refuseContract('policy_adapter_unavailable');
      const key = { surfaceId: 'household-mqtt', channel: 'mqtt', operation: 'subscribe ' + topic };
      const registered = contractBinding(catalog, key);
      if (!registered || !await binding.isCurrent('subscribe')) refuseContract('unknown_operation');
      if (registered.legacy) return invoke();
      if (registered.contract.access === 'protected' && !accessService) refuseContract('policy_adapter_unavailable');
      const current = await registry.verifyVersion({ householdId, credentialId: credentialIdentity.credentialId,
        version: credentialIdentity.version, usage: 'mqtt.household.connect' });
      if (!current || current.kind !== 'service' || current.id !== credentialIdentity.id) refuseContract('unauthenticated');
      const ctx = { actor: { id: current.id, kind: current.kind }, householdId, surface: 'service',
        credentialGrants: current.grants, evidence: [{ kind: 'service', expiresAt: proofUntil(accessService) }] };
      return dispatchContract({ catalog, accessService, key, ctx, input: { topic, householdId }, invoke,
        revalidate: () => binding.isCurrent('subscribe') });
    },
  });
  registerMqttProjections(catalog);
  const entries = new Map();
  function register(local, topic) {
    if (entries.has(local) || typeof local !== 'string' || /[\s\p{Cc}\p{Cf}]/u.test(local)) throw new Error('Invalid or duplicate broker input');
    const [action, projectionId] = mqttDeliveryTopics[topic];
    const selector = { surfaceId: 'household-mqtt', channel: 'mqtt', operation: 'subscribe ' + binding.topic(local) };
    catalog.registerSurface({ ...selector, action, projectionId, owner: topic === 'gaming' ? 'party-games' : 'fitness', kind: 'data' });
    entries.set(local, selector);
  }
  let closed = false;
  function emit(topic, id, payload, ownerId) {
    const [action, projectionId, type] = mqttDeliveryTopics[topic];
    const resource = { householdId, type, id, ...(ownerId && { ownerId }) };
    void Promise.resolve(broadcast({ householdId, topic, resource, payload, action, projectionId,
      sourceCurrent: async () => {
        if (!await binding.isCurrent('subscribe') || closed) return false;
        if (!ownerId) return true;
        const member = memberFor(householdId, ownerId);
        return member?.active && member.householdId === householdId && member.personId === ownerId;
      },
    }))
      .catch(() => logger.warn?.('mqtt.delivery_failed', { householdId, topic }));
  }

  const fitness = configService.getHouseholdAppConfig(householdId, 'fitness') ?? {};
  const equipment = (fitness.equipment ?? []).filter(row => row?.sensor?.type === 'vibration' && row.sensor.mqtt_topic);
  const selectors = [...(fitness.selectors ?? []), ...partySelectors];
  for (const row of equipment) register(row.sensor.mqtt_topic, 'vibration');
  for (const row of selectors) register(row.mqtt_topic, row.equipment === 'party-games' ? 'gaming' : 'rider_select');
  const host = { host: broker.hostname, port: Number(broker.port) || 1883 };
  const sensor = new MQTTSensorAdapter(host, {
    connect: connector, logger, onMessage: payload => emit('vibration', payload.equipmentId, payload),
  });
  const selector = new MQTTSelectorAdapter(host, {
    connect: connector, logger, selectors, onSelect(selection) {
      const { selectorId, equipmentId, userId, action } = selection;
      if (equipmentId === 'party-games') {
        if (typeof userId === 'string' && userId) emit('gaming', selectorId, {
          environment: 'party-games', kind: 'buzz', buzzerId: selectorId, action, slot: userId, ts: Date.now(),
        });
        return;
      }
      const member = memberFor(householdId, userId);
      if (!member?.active || member.personId !== userId || member.householdId !== householdId) return;
      emit('rider_select', equipmentId, selection, userId);
    },
  });
  return {
    start() {
      if (equipment.length) sensor.init(equipment);
      if (selectors.length) selector.init();
    },
    close() { closed = true; sensor.close(); selector.close(); },
    surfaceInventory() {
      return inspectBoundBrokerInputs({ householdId, entries, sensor, selector, closed });
    },
  };
}
