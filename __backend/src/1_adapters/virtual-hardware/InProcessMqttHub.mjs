/**
 * The MQTT broker of a household that has none: an object in this process, with
 * no address. `connect` has the shape of `mqtt.connect`, so the sensor and
 * selector adapters use it as they use a broker. What is published here goes to
 * those adapters and can go nowhere else.
 */
import { EventEmitter } from 'node:events';

class Client extends EventEmitter {
  connected = false;
  topics = new Set();
  #leave;

  constructor(leave) { super(); this.#leave = leave; }

  subscribe(topic, done = () => {}) {
    this.topics.add(topic);
    queueMicrotask(() => done(null, [{ topic, qos: 0 }]));
  }

  end() {
    if (!this.connected && !this.#leave) return;
    this.connected = false;
    this.#leave?.();
    this.#leave = null;
    this.emit('close');
  }
}

export class InProcessMqttHub {
  #clients = new Set();

  connect = () => {
    const client = new Client(() => this.#clients.delete(client));
    this.#clients.add(client);
    queueMicrotask(() => {
      if (!this.#clients.has(client)) return;
      client.connected = true;
      client.emit('connect');
    });
    return client;
  };

  hasListener(topic) { return [...this.#clients].some(({ connected, topics }) => connected && topics.has(topic)); }

  publish(topic, payload) {
    const bytes = Buffer.from(JSON.stringify(payload));
    for (const client of this.#clients) if (client.connected && client.topics.has(topic)) client.emit('message', topic, bytes, { retain: false });
  }
}
