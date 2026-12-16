import { EventEmitter } from 'node:events';
import mqtt from 'mqtt';

/** Present only acknowledged, current, local topic names to the existing hardware decoders. */
export function householdMqttConnector({ binding, brokerUrl, connect = mqtt.connect }) {
  return (_url, options) => {
    const local = new EventEmitter();
    const subscriptions = new Map();
    let client;
    let stopped = false;
    let generation = 0;
    local.connected = false;
    local.end = (...args) => {
      stopped = true;
      local.connected = false;
      subscriptions.clear();
      if (client) client.end(...args);
      else if (typeof args.at(-1) === 'function') args.at(-1)();
    };
    local.subscribe = (topic, callback) => {
      const full = binding.topic(topic);
      const epoch = generation;
      client.subscribe(full, (error, grants) => {
        if (stopped || !local.connected || epoch !== generation) return;
        const grant = grants?.find(row => row.topic === full && [0, 1, 2].includes(row.qos));
        if (error || !grant) return callback(new Error('Broker subscription denied'));
        subscriptions.set(full, topic);
        callback(null, [{ topic, qos:grant.qos }]);
      });
    };

    async function open() {
      const authorized = await binding.isCurrent('subscribe');
      if (stopped) return;
      if (!authorized) return local.emit('close');
      client = connect(brokerUrl, {
        ...options, username:binding.username, password:binding.password, reconnectPeriod:0, resubscribe:false,
      });
      client.on('error', () => { if (!stopped) local.emit('error', new Error('Broker connection failed')); });
      client.on('close', () => {
        generation++;
        subscriptions.clear();
        local.connected = false;
        if (!stopped) local.emit('close');
      });
      client.on('connect', () => {
        const epoch = ++generation;
        subscriptions.clear();
        local.connected = false;
        void binding.isCurrent('subscribe').then(ok => {
          if (stopped || epoch !== generation) return;
          if (!ok) return client.end(true);
          local.connected = true;
          local.emit('connect');
        }).catch(() => client.end(true));
      });
      client.on('message', (topic, bytes, packet) => {
        const localTopic = subscriptions.get(topic);
        if (stopped || !local.connected || !localTopic || packet?.retain !== false || packet.dup) return;
        const epoch = generation;
        void binding.isCurrent('subscribe').then(ok => {
          if (stopped || epoch !== generation || !local.connected) return;
          if (!ok) {
            local.end(true);
            local.emit('close');
            return;
          }
          local.emit('message', localTopic, bytes, packet);
        }).catch(() => { /* No proof, no delivery. */ });
      });
    }
    void open().catch(() => {
      if (stopped) return;
      local.emit('error', new Error('Broker authority unavailable'));
      local.emit('close');
    });
    return local;
  };
}
