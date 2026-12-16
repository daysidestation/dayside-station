/** Discard late SUBACKs from an earlier connection, including reconnects on the same client. */
export class MqttSubscriptionState {
  #grants = new Set();

  begin() {
    const grants = this.#grants = new Set();
    return (error, acknowledgements) => {
      if (error || !Array.isArray(acknowledgements)) return;
      for (const ack of acknowledgements) {
        if ([0, 1, 2].includes(ack?.qos)) grants.add(ack.topic);
      }
    };
  }

  snapshot(topics, connected) {
    return [...topics].map(topic => ({
      topic, status: !connected ? 'offline' : this.#grants.has(topic) ? 'granted' : 'ungranted',
    }));
  }
}
