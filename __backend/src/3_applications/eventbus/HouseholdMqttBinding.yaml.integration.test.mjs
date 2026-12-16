import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { YamlServiceCredentialEnrollmentSource } from '#adapters/auth/YamlServiceCredentialEnrollmentSource.mjs';
import { YamlServiceCredentialStore, NodeServiceCredentialSecrets } from '#adapters/auth/YamlServiceCredentialStore.mjs';
import { ServiceCredentialRegistry } from '#apps/auth/ServiceCredentialRegistry.mjs';
import { createHouseholdMqttBinding } from './HouseholdMqttBinding.mjs';

const roots = [];
afterEach(async () => Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))));

describe('HouseholdMqttBinding YAML enrollment integration', () => {
  it('binds enrolled service credentials to distinct households and stops effects on revocation', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'mqtt-household-credential-'));
    roots.push(root);
    const dataService = new DataService({ configService: {
      getDataDir: () => root,
      getHouseholdPath: (relativePath, householdId) => path.join(root, householdId, relativePath),
    } });
    const householdIds = () => ['house-a', 'house-b'];
    for (const householdId of householdIds()) {
      expect(dataService.household.writeAtomic('auth/service-enrollments', {
        schema: 'household-service-enrollments/v1', householdId,
        enrollments: [{
          credentialId: 'mqtt-backend', kind: 'service', id: `mqtt-${householdId}`,
          usages: ['mqtt.household.connect'],
          grants: ['connect', 'subscribe', 'publish'].map(direction => ({
            id: `mqtt-${direction}-${householdId}`, action: `mqtt.household.${direction}`,
            grantee: { kind: 'service', id: `mqtt-${householdId}` }, scope: 'resource',
            resource: { type: 'mqtt-household', id: householdId }, effect: 'allow',
          })),
        }],
      }, householdId)).toBe(true);
    }
    const enrollmentSource = new YamlServiceCredentialEnrollmentSource({ dataService, householdIds });
    const registry = new ServiceCredentialRegistry({
      repository: new YamlServiceCredentialStore({ dataService, householdIds }),
      secrets: new NodeServiceCredentialSecrets(),
      runManagementAuthorized: async (_request, effect) => effect(),
      resolveEnrollment: (householdId, credentialId) => enrollmentSource.resolve(householdId, credentialId),
      now: () => 1_800_000_000_000,
    });

    async function bind(householdId) {
      const issued = await registry.issue({
        ctx: { householdId }, householdId, credentialId: 'mqtt-backend',
        kind: 'service', id: `mqtt-${householdId}`,
      });
      const identity = await registry.verify({
        credential: issued.credential,
        usage: 'mqtt.household.connect',
        originHouseholdId: householdId,
      });
      return {
        issued,
        binding: createHouseholdMqttBinding({
          householdId,
          username: `mqtt-${householdId}`,
          password: `fixture-password-${householdId}`,
          topicNamespace: `households/${householdId}`,
          brokerAclEnforced: true,
          credentialIdentity: identity,
          verifyCredentialVersion: input => registry.verifyVersion(input),
        }),
      };
    }

    const a = await bind('house-a');
    const b = await bind('house-b');
    expect(a.binding.topic('zigbee2mqtt/shared-device/state'))
      .not.toBe(b.binding.topic('zigbee2mqtt/shared-device/state'));
    await expect(a.binding.isCurrent()).resolves.toBe(true);
    await expect(a.binding.isCurrent('subscribe')).resolves.toBe(true);
    await expect(a.binding.isCurrent('publish')).resolves.toBe(true);
    await expect(b.binding.isCurrent()).resolves.toBe(true);
    const foreignIdentity = await registry.verify({
      credential: a.issued.credential, usage: 'mqtt.household.connect', originHouseholdId: 'house-a',
    });
    expect(() => createHouseholdMqttBinding({
      householdId: 'house-b', username: 'mqtt-house-b', password: 'fixture-password-house-b',
      topicNamespace: 'households/house-b', brokerAclEnforced: true,
      credentialIdentity: foreignIdentity,
      verifyCredentialVersion: input => registry.verifyVersion(input),
    })).toThrow(/enrolled, versioned household credential/);

    await registry.revoke({
      ctx: { householdId: 'house-a' }, householdId: 'house-a', credentialId: 'mqtt-backend', expectedVersion: 1,
    });
    await expect(a.binding.isCurrent()).resolves.toBe(false);
    await expect(a.binding.isCurrent('publish')).resolves.toBe(false);
    await expect(b.binding.isCurrent()).resolves.toBe(true);
  });
});
