import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import mqtt from 'mqtt';
import packets from 'mqtt-packet';
import { toFolderName } from '#system/utils/householdDirs.mjs';
import { ServiceCredentialRegistry } from '#apps/auth/ServiceCredentialRegistry.mjs';
import { NodeServiceCredentialSecrets, YamlServiceCredentialStore } from '#adapters/auth/YamlServiceCredentialStore.mjs';

// A private, subscribe-only MQTT 3.1.1 endpoint. The isolated backend cannot
// connect outbound. Verify the ACL from the parent before declaring it.
export async function provisionBroker(data) {
  const ids = ['default', 'east'];
  const auth = new Map();
  const subscriptions = new Map();
  const sockets = new Set();
  const server = createServer(socket => {
    sockets.add(socket);
    socket.once('close', () => { sockets.delete(socket); subscriptions.delete(socket); });
    socket.on('error', () => socket.destroy());
    const parser = packets.parser();
    parser.on('error', () => socket.destroy());
    socket.on('data', chunk => parser.parse(chunk));
    const send = response => socket.write(packets.generate(response));
    let id;
    parser.on('packet', packet => {
      if (!id && packet.cmd === 'connect') {
        if (!auth.has(packet.username) || packet.password?.toString() !== auth.get(packet.username).password) {
          return socket.end(packets.generate({ cmd: 'connack', returnCode: 4 }));
        }
        id = packet.username;
        subscriptions.set(socket, new Set());
        return send({ cmd: 'connack', returnCode: 0 });
      }
      if (id && packet.cmd === 'subscribe') {
        const granted = packet.subscriptions.map(({ topic }) => {
          if (!topic.startsWith('households/' + id + '/') || /[+#]/.test(topic)) return 128;
          subscriptions.get(socket).add(topic);
          return 0;
        });
        return send({ cmd: 'suback', messageId: packet.messageId, granted });
      }
      if (id && packet.cmd === 'pingreq') return send({ cmd: 'pingresp' });
      socket.destroy();
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  server.unref();
  const close = () => { for (const socket of sockets) socket.destroy(); server.close(); };
  const url = 'mqtt://127.0.0.1:' + server.address().port;
  const resolvePath = (file, id) => join(data, toFolderName(id), file);
  const registry = new ServiceCredentialRegistry({
    repository: new YamlServiceCredentialStore({
      dataService: { household: { resolvePath } }, householdIds: () => ids,
    }),
    secrets: new NodeServiceCredentialSecrets(), now: Date.now,
    runManagementAuthorized: (_request, issue) => issue(),
  });
  try {
    for (const householdId of ids) {
      const id = 'mqtt-' + householdId;
      const { credential } = await registry.issue({
        ctx: { householdId }, householdId, credentialId: 'mqtt-backend', kind: 'service', id, usages: ['mqtt.household.connect'],
        grants: ['connect', 'subscribe'].map(direction => ({
          id: 'mqtt-' + direction, action: 'mqtt.household.' + direction, scope: 'resource',
          grantee: { kind: 'service', id }, resource: { type: 'mqtt-household', id: householdId }, effect: 'allow',
        })),
      });
      auth.set(householdId, { username: householdId, password: randomBytes(32).toString('hex'), credential });
    }
    for (const [id, credentials] of auth) {
      const client = await mqtt.connectAsync(url, { username: id, password: credentials.password, reconnectPeriod: 0 });
      try {
        const grants = await client.subscribeAsync(ids.map(home => 'households/' + home + '/probe'))
          .then(rows => rows.map(row => row.qos), error => error.packet?.granted ?? []);
        if (grants.length !== ids.length || grants.some((grant, i) => grant !== (ids[i] === id ? 0 : 128))) {
          throw new Error('Broker ACL mismatch');
        }
      } finally { await client.endAsync(true); }
      const write = (name, value) => writeFileSync(resolvePath(name, id), JSON.stringify(value), { mode: 0o600, flag: 'wx' });
      write('auth/mqtt.yml', credentials);
      write('integrations.yml', { mqtt: { url, namespace: 'households/' + id, broker_acl_enforced: true } });
    }
  } catch (error) {
    close();
    throw error;
  }
  return {
    close, registry,
    publish(topic, value) {
      for (const [socket, topics] of subscriptions) {
        if (topics.has(topic)) socket.write(packets.generate({ cmd: 'publish', topic, payload: JSON.stringify(value) }));
      }
    },
  };
}
