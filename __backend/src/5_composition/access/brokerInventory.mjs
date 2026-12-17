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

export function inspectBoundBrokerInputs({ householdId, entries, sensor, selector, closed }) {
  const mounted = [], opaque = [];
  const statuses = new Map([...sensor.subscriptionStatus(), ...selector.subscriptionStatus()].map(row => [row.topic, row.status]));
  for (const [local, entry] of entries) {
    const status = closed ? 'offline' : statuses.get(local) ?? 'offline';
    if (status === 'granted') mounted.push({ ...entry, status });
    else opaque.push({ ...entry, householdId, status, reason: 'broker_input_unavailable' });
  }
  return { mounted, opaque };
}
