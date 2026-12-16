import { describe, expect, it } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import { ServiceCredentialRegistry } from '#apps/auth/ServiceCredentialRegistry.mjs';
import { createHouseholdMqttBinding } from './HouseholdMqttBinding.mjs';

const credentials = {
  householdId: 'house-a', username: 'mqtt-house-a', password: 'fixture-secret',
  topicNamespace: 'households/house-a', brokerAclEnforced: true,
  credentialIdentity: {
    householdId: 'house-a', credentialId: 'mqtt-backend', version: 3, kind: 'service', id: 'mqtt-backend',
    grants: ['connect', 'subscribe', 'publish'].map(direction => ({ action: `mqtt.household.${direction}`, scope: 'resource', resource: { type: 'mqtt-household', id: 'house-a' }, grantee: { kind: 'service', id: 'mqtt-backend' }, effect: 'allow' })),
  },
  verifyCredentialVersion: async () => credentials.credentialIdentity,
};

describe('HouseholdMqttBinding', () => {
  it('requires broker identity, household namespace, and broker-side ACL enforcement', () => {
    expect(() => createHouseholdMqttBinding({ ...credentials, brokerAclEnforced: false }))
      .toThrow(/broker ACL enforcement are required/);
    expect(() => createHouseholdMqttBinding({ ...credentials, username: null }))
      .toThrow(/credentials/);
    expect(() => createHouseholdMqttBinding({ ...credentials, topicNamespace: 'households/house-b' }))
      .toThrow(/not bound to household house-a/);
    expect(() => createHouseholdMqttBinding({ ...credentials, credentialIdentity: null }))
      .toThrow(/enrolled, versioned household credential/);
  });

  it('maps exact local topics into the server-selected household namespace', () => {
    const binding = createHouseholdMqttBinding(credentials);
    expect(binding.topic('zigbee2mqtt/bike-a')).toBe('households/house-a/zigbee2mqtt/bike-a');
    expect(binding.filter('zigbee2mqtt/#')).toBe('households/house-a/zigbee2mqtt/#');
    expect(binding.filter('+/state')).toBe('households/house-a/+/state');
    expect(binding.allows('households/house-a/zigbee2mqtt/bike-a')).toBe(true);
    expect(binding.allows('households/house-b/zigbee2mqtt/bike-a')).toBe(false);
    expect(binding.allows('households/house-a')).toBe(false);
  });

  it('rejects wildcard and path tricks in configured local topic names', () => {
    const binding = createHouseholdMqttBinding(credentials);
    for (const topic of ['#', '+/bike', '../house-b/topic', 'zigbee2mqtt//bike', '/bike']) {
      expect(() => binding.topic(topic)).toThrow(/concrete relative topic/);
    }
    for (const filter of ['#/', 'devices/#/state', 'device+', 'devices//state', '../#']) {
      expect(() => binding.filter(filter)).toThrow(/invalid wildcard or path segment/);
    }
  });

  it('requires separate current grants for subscribe and publish operations', async () => {
    const currentIdentity = {
      ...credentials.credentialIdentity,
      grants: credentials.credentialIdentity.grants.filter(grant => grant.action !== 'mqtt.household.subscribe'),
    };
    const binding = createHouseholdMqttBinding({
      ...credentials,
      verifyCredentialVersion: async () => currentIdentity,
    });
    await expect(binding.isCurrent('subscribe')).resolves.toBe(false);
    await expect(binding.isCurrent('publish')).resolves.toBe(true);
  });

  it('reports the enrollment as stale after credential version rotation or revocation', async () => {
    const binding = createHouseholdMqttBinding({ ...credentials, verifyCredentialVersion: async () => null });
    await expect(binding.isCurrent()).resolves.toBe(false);
    const rotatedBinding = createHouseholdMqttBinding({
      ...credentials,
      verifyCredentialVersion: async () => ({ ...credentials.credentialIdentity, version: 4 }),
    });
    await expect(rotatedBinding.isCurrent()).resolves.toBe(false);
  });

  it('binds two real enrolled service credentials to separate household topic scopes and observes revocation', async () => {
    const records = new Map();
    const key = (householdId, credentialId) => `${householdId}:${credentialId}`;
    const registry = new ServiceCredentialRegistry({
      repository: {
        read: async (householdId, credentialId) => records.get(key(householdId, credentialId)) ?? null,
        write: async (record, expectedVersion) => {
          const current = records.get(key(record.householdId, record.credentialId)) ?? null;
          if ((current?.version ?? null) !== expectedVersion) throw new Error('stale fixture write');
          records.set(key(record.householdId, record.credentialId), record);
        },
      },
      secrets: {
        generate: () => randomBytes(32).toString('base64url'),
        digest: credential => createHash('sha256').update(credential).digest('hex'),
        matches: (credential, digest) => createHash('sha256').update(credential).digest('hex') === digest,
      },
      runManagementAuthorized: (_input, effect) => effect(),
      resolveEnrollment: async (householdId, credentialId) => ({
        kind: 'service', id: `mqtt-${householdId}`, usages: ['mqtt.household.connect'],
        grants: ['connect', 'subscribe', 'publish'].map(direction => ({
          id: `mqtt-${direction}-${householdId}`, action: `mqtt.household.${direction}`,
          grantee: { kind: 'service', id: `mqtt-${householdId}` }, scope: 'resource',
          resource: { type: 'mqtt-household', id: householdId }, effect: 'allow',
        })),
      }),
      now: () => 1_800_000_000_000,
    });

    async function enroll(householdId) {
      const credentialId = `broker-${householdId}`;
      const issued = await registry.issue({
        ctx: { householdId }, householdId, credentialId, kind: 'service', id: `mqtt-${householdId}`,
      });
      const identity = await registry.verify({
        credential: issued.credential, usage: 'mqtt.household.connect', originHouseholdId: householdId,
      });
      const binding = createHouseholdMqttBinding({
        householdId, username: `mqtt-${householdId}`, password: `broker-secret-${householdId}`,
        topicNamespace: `households/${householdId}`, brokerAclEnforced: true,
        credentialIdentity: identity,
        verifyCredentialVersion: input => registry.verifyVersion(input),
      });
      return { credentialId, binding };
    }

    const a = await enroll('house-a');
    const b = await enroll('house-b');
    expect(a.binding.topic('zigbee2mqtt/device/state')).not.toBe(b.binding.topic('zigbee2mqtt/device/state'));
    await expect(a.binding.isCurrent()).resolves.toBe(true);
    await expect(a.binding.isCurrent('subscribe')).resolves.toBe(true);
    await expect(a.binding.isCurrent('publish')).resolves.toBe(true);
    await expect(b.binding.isCurrent()).resolves.toBe(true);

    await registry.revoke({ ctx: { householdId: 'house-a' }, householdId: 'house-a', credentialId: a.credentialId, expectedVersion: 1 });
    await expect(a.binding.isCurrent()).resolves.toBe(false);
    await expect(a.binding.isCurrent('subscribe')).resolves.toBe(false);
    await expect(b.binding.isCurrent()).resolves.toBe(true);
  });
});
