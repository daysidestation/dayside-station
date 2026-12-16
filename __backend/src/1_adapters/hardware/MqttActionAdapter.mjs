import mqtt from 'mqtt';
import { MqttSubscriptionState } from './MqttSubscriptionState.mjs';

/** Subscribes to configured Zigbee2MQTT action topics for playback hub controls. */
export class MqttActionAdapter {
  #subscriptions = new MqttSubscriptionState();

  subscriptionStatus() {
    return this.#subscriptions.snapshot(this.#topics, this.#client?.connected && !this.#stopping);
  }

  #brokerUrl;
  #topics;
  #controller;
  #client = null;
  #connect;
  #logger;
  #stopping = false;

  constructor({ brokerUrl, topics, controller, connect = mqtt.connect, logger = console } = {}) {
    if (typeof brokerUrl !== 'string' || !brokerUrl) throw new TypeError('brokerUrl is required');
    if (!Array.isArray(topics) || topics.length === 0) throw new TypeError('at least one MQTT topic is required');
    if (!controller || typeof controller.handleAction !== 'function') throw new TypeError('controller.handleAction is required');
    this.#brokerUrl = brokerUrl;
    this.#topics = [...new Set(topics)];
    this.#controller = controller;
    this.#connect = connect;
    this.#logger = logger;
  }

  start() {
    if (this.#client) return;
    this.#stopping = false;
    this.#client = this.#connect(this.#brokerUrl, { reconnectPeriod: 5000, connectTimeout: 10000, resubscribe: false });
    this.#client.on('connect', () => {
      const acknowledge = this.#subscriptions.begin();
      this.#client.subscribe(this.#topics, { qos: 0 }, (error, grants) => {
        acknowledge(error, grants);
        if (error) this.#logger.error?.('playback-hub.dial.subscribe_failed', { error: error.message });
        else this.#logger.info?.('playback-hub.dial.subscribed', { topics: this.#topics });
      });
    });
    this.#client.on('message', (topic, message, packet) => {
      if (packet?.retain || packet?.dup || this.#stopping || !this.#topics.includes(topic)) return;
      const text = message.toString().trim();
      if (!text) return;
      let action = text;
      if (/^[\[{"']/.test(text)) {
        try {
          const parsed = JSON.parse(text);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || typeof parsed.action !== 'string') return;
          action = parsed.action.trim();
        } catch { return; }
      }
      if (!action) return;
      Promise.resolve(this.#controller.handleAction(topic, action)).catch(error => {
        this.#logger.warn?.('playback-hub.dial.action_failed', { error: error.message });
      });
    });
    this.#client.on('close', () => { if (!this.#stopping) this.#controller.disconnect?.(); });
    this.#client.on('error', error => {
      this.#logger.error?.('playback-hub.dial.mqtt_error', { code: error.code, error: error.message });
    });
  }

  async stop() {
    this.#stopping = true;
    this.#controller.disconnect?.();
    const client = this.#client;
    this.#client = null;
    if (!client) return;
    await new Promise(resolve => client.end(false, {}, resolve));
  }
}
