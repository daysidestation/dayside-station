import { EventEmitter } from 'node:events';
import mqtt from 'mqtt';

/** Present only acknowledged, current, local topic names to the existing hardware decoders. */
export function householdMqttConnector({ binding, brokerUrl, connect = mqtt.connect, authorizeSubscription = null }) {
  return (_url, options) => {
    const local = new EventEmitter();
    const subscriptions = new Map();
    const pending = new Map();
    const packets = new Map();
    function clearSubscriptions() {
      subscriptions.clear();
      pending.clear();
      packets.clear();
    }
    let client;
    let stopped = false;
    let generation = 0;
    local.connected = false;
    local.end = (...args) => {
      stopped = true;
      local.connected = false;
      clearSubscriptions();
      if (client) client.end(...args);
      else if (typeof args.at(-1) === 'function') args.at(-1)();
    };
    local.subscribe = (topic, callback) => {
      const full = binding.topic(topic);
      const epoch = generation;
      const existing = pending.get(full);
      if (existing) {
        existing.callbacks.push(callback);
        return;
      }
      const request = { full, topic, epoch, callbacks:[callback], messageId:null, granted:false };
      pending.set(full, request);
      const finish = (error, grants) => {
        if (pending.get(full) !== request) return;
        pending.delete(full);
        if (packets.get(request.messageId) === request) packets.delete(request.messageId);
        if (stopped || !local.connected || epoch !== generation) return;
        const grant = grants?.find(row => row.topic === full && [0, 1, 2].includes(row.qos));
        if (error || !grant || (request.messageId !== null && !request.granted)) {
          subscriptions.delete(full);
          for (const notify of request.callbacks) notify(new Error('Broker subscription denied'));
          return;
        }
        subscriptions.set(full, topic);
        for (const notify of request.callbacks) notify(null, [{ topic, qos:grant.qos }]);
      };
      const subscribe = () => {
        if (stopped || !local.connected || generation !== epoch) return;
        client.subscribe(full, finish);
      };
      if (authorizeSubscription) {
        void Promise.resolve().then(() => authorizeSubscription(full, subscribe)).catch(finish);
      } else {
        try { subscribe(); }
        catch (error) {
          if (pending.get(full) !== request) throw error;
          finish(error);
        }
      }
    };

    async function open() {
      const authorized = await binding.isCurrent('subscribe');
      if (stopped) return;
      if (!authorized) return local.emit('close');
      client = connect(brokerUrl, {
        ...options, username:binding.username, password:binding.password, reconnectPeriod:0, resubscribe:false,
      });
      client.on('packetsend', packet => {
        if (packet.cmd !== 'subscribe' || packet.subscriptions?.length !== 1) return;
        const request = pending.get(packet.subscriptions[0].topic);
        if (!request || request.epoch !== generation || request.messageId !== null) return;
        if (!Number.isInteger(packet.messageId) || packet.messageId < 1 || packet.messageId > 65535) return;
        request.messageId = packet.messageId;
        packets.set(packet.messageId, packets.has(packet.messageId) ? null : request);
      });
      client.on('packetreceive', packet => {
        if (packet.cmd !== 'suback') return;
        const request = packets.get(packet.messageId);
        packets.delete(packet.messageId);
        if (!request) return;
        request.granted = packet.granted?.length === 1 && [0, 1, 2].includes(packet.granted[0]);
        if (request.granted) subscriptions.set(request.full, request.topic);
        else subscriptions.delete(request.full);
      });
      client.on('error', () => {
        for (const request of pending.values()) subscriptions.delete(request.full);
        pending.clear();
        packets.clear();
        if (!stopped) local.emit('error', new Error('Broker connection failed'));
      });
      client.on('close', () => {
        generation++;
        clearSubscriptions();
        local.connected = false;
        if (!stopped) local.emit('close');
      });
      client.on('connect', () => {
        const epoch = ++generation;
        clearSubscriptions();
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
        void binding.isCurrent('subscribe').then(async ok => {
          if (stopped || epoch !== generation || !local.connected) return;
          if (!ok) {
            local.end(true);
            local.emit('close');
            return;
          }
          if (subscriptions.get(topic) !== localTopic) return;
          const deliver = () => {
            if (!stopped && epoch === generation && local.connected && subscriptions.get(topic) === localTopic)
              local.emit('message', localTopic, bytes, packet);
          };
          if (authorizeSubscription) await authorizeSubscription(topic, deliver);
          else deliver();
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
