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
