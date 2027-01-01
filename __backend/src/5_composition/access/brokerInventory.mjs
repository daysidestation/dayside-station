/** Connection state never proves a legacy input has household authority. */
export function inspectBrokerInputs(householdId, adapters) {
  const opaque = [];
  for (const adapter of adapters) {
    for (const { topic, status } of adapter.subscriptionStatus()) {
      if (typeof topic !== 'string' || !topic || !['offline', 'ungranted', 'granted'].includes(status)) {
        throw new Error('Invalid broker subscription inventory');
      }
      opaque.push({ channel: 'mqtt', householdId, operation: 'subscribe ' + topic,
        status, reason: 'legacy_broker_input' });
    }
  }
  return { mounted: [], opaque };
}

// Entries come from the constructed, household-authorized input registry.
// A connection's acknowledgement describes availability, independently of the
// installed operation identity used to compile and retain its policy.
export function inspectBoundBrokerInputs({ householdId, entries, sensor, selector, closed }) {
  const mounted = [], opaque = [];
  const statuses = new Map([...sensor.subscriptionStatus(), ...selector.subscriptionStatus()].map(row => [row.topic, row.status]));
  for (const [local, entry] of entries) {
    const status = closed ? 'offline' : statuses.get(local) ?? 'offline';
    if (!closed) mounted.push({ ...entry, householdId, status });
    if (status !== 'granted') opaque.push({ ...entry, householdId, status, reason: 'broker_input_unavailable' });
  }
  return { mounted, opaque };
}

// Compare the installation's declared broker subscriptions with evidence from
// live adapters. Tuple keys prevent one household or operation from masking
// another, even when both subscribe to the same local topic name.
const keyOf = value => typeof value === 'string' ? value : JSON.stringify([value?.householdId, value?.operation]);

export function missingInputs(expected, reported) {
  const actual = new Set(reported.map(keyOf));
  return [...new Set(expected.map(keyOf))].filter(key => !actual.has(key)).sort();
}

export function expectedHouseholdBrokerInputs({ householdId, fitness = {}, partySelectors = [] }) {
  const topics = [
    ...(fitness.equipment ?? []).filter(row => row?.sensor?.type === 'vibration' && row.sensor.mqtt_topic)
      .map(row => row.sensor.mqtt_topic),
    ...(fitness.selectors ?? []).map(row => row?.mqtt_topic).filter(Boolean),
    ...partySelectors.map(row => row?.mqtt_topic).filter(Boolean),
  ];
  // createHouseholdMqttBinding rejects every namespace other than this exact
  // household binding, so expected and mounted operations share this prefix.
  const namespace = `households/${householdId}/`;
  return [...new Set(topics)].map(topic => JSON.stringify([householdId, `subscribe ${namespace}${topic}`]));
}

// A configured subscription that no adapter mounted or reported is opaque, so
// a household whose setup failed cannot look covered by an empty report.
export function reconcileHouseholdBrokerInventory({ households, reports, unavailable = [] }) {
  const mounted = reports.flatMap(report => report.mounted);
  const opaque = [...unavailable, ...reports.flatMap(report => report.opaque)];
  const expected = households.flatMap(({ householdId, fitness, partySelectors }) =>
    expectedHouseholdBrokerInputs({ householdId, fitness, partySelectors }));
  const missing = missingInputs(expected, [...mounted, ...opaque]).map(key => {
    const [householdId, operation] = JSON.parse(key);
    return { channel: 'mqtt', householdId, operation, reason: 'declared_subscription_missing' };
  });
  return { mounted, opaque: [...opaque, ...missing] };
}
