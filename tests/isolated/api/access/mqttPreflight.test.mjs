import { it, expect, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { provisionBroker } from '../../../../scripts/access/preflight/broker.mjs';
import { createHouseholdMqttInputs } from '#composition/access/householdMqttInputs.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { toFolderName } from '#system/utils/householdDirs.mjs';
import { expectedHouseholdBrokerInputs, missingInputs, reconcileHouseholdBrokerInventory } from '#composition/access/brokerInventory.mjs';

it('distinguishes an absent configured broker subscription from an unused broker', () => {
  const key = JSON.stringify(['home', 'subscribe sensor']);
  expect(missingInputs([key], [])).toEqual([key]);
  expect(missingInputs([key], [{ householdId: 'east', operation: 'subscribe sensor' }])).toEqual([key]);
  expect(missingInputs([key], [{ householdId: 'home', operation: 'subscribe sensor' }])).toEqual([]);
  expect(missingInputs([], [])).toEqual([]);
});

it('derives expected broker subscription tuples from configured household inputs', () => {
  expect(expectedHouseholdBrokerInputs({ householdId: 'home', fitness: {
    equipment: [{ sensor: { type: 'vibration', mqtt_topic: 'fit/one' } }, { sensor: { type: 'camera', mqtt_topic: 'ignored' } }],
    selectors: [{ mqtt_topic: 'selector/one' }],
  }, partySelectors: [{ mqtt_topic: 'party/one' }] })).toEqual([
    JSON.stringify(['home', 'subscribe households/home/fit/one']),
    JSON.stringify(['home', 'subscribe households/home/selector/one']),
    JSON.stringify(['home', 'subscribe households/home/party/one']),
  ]);
});

it('keeps configured subscriptions opaque when setup failed or no adapter mounted them', () => {
  const inventory = reconcileHouseholdBrokerInventory({
    households: [{ householdId: 'home', fitness: { selectors: [{ mqtt_topic: 'fit/rider' }] } }],
    reports: [],
    unavailable: [{ channel: 'mqtt', householdId: 'home', reason: 'broker_authority_unavailable' }],
  });
  expect(inventory.mounted).toEqual([]);
  expect(inventory.opaque).toContainEqual({ channel: 'mqtt', householdId: 'home', reason: 'broker_authority_unavailable' });
  expect(inventory.opaque).toContainEqual({
    channel: 'mqtt', householdId: 'home', operation: 'subscribe households/home/fit/rider',
    reason: 'declared_subscription_missing',
  });
});

it('does not duplicate a configured subscription already reported by an adapter', () => {
  const row = { channel: 'mqtt', householdId: 'home', operation: 'subscribe households/home/fit/rider', status: 'ungranted', reason: 'broker_input_unavailable' };
  const inventory = reconcileHouseholdBrokerInventory({
    households: [{ householdId: 'home', fitness: { selectors: [{ mqtt_topic: 'fit/rider' }] } }],
    reports: [{ mounted: [], opaque: [row] }],
  });
  expect(inventory.opaque).toEqual([row]);
  const mounted = { surfaceId: 'household-mqtt', channel: 'mqtt', householdId: 'home', operation: 'subscribe households/home/fit/rider', status: 'granted' };
  expect(reconcileHouseholdBrokerInventory({
    households: [{ householdId: 'home', fitness: { selectors: [{ mqtt_topic: 'fit/rider' }] } }],
    reports: [{ mounted: [mounted], opaque: [] }],
  })).toEqual({ mounted: [mounted], opaque: [] });
});

it('isolates identical sensor topics and closes delivery on service revocation', async () => {
  const data = mkdtempSync(join(tmpdir(), 'iam-broker-'));
  const inputs = [];
  const frames = [];
  const read = (id, file) => JSON.parse(readFileSync(join(data, toFolderName(id), file), 'utf8'));
  const catalog = createFoundationActionCatalog();
  let broker;
  try {
    broker = await provisionBroker(data);
    for (const householdId of ['default', 'east']) {
      const adapter = await createHouseholdMqttInputs({
        householdId, catalog, registry: broker.registry, logger: { info() {}, debug() {}, error() {}, warn() {} },
        configService: {
          getHouseholdIntegration: id => read(id, 'integrations.yml').mqtt,
          getHouseholdAuth: (_, id) => read(id, 'auth/mqtt.yml'),
          getHouseholdAppConfig: () => ({ equipment: [{ id: 'bike', sensor: { type: 'vibration', mqtt_topic: 'bike' } }] }),
        },
        broadcast: frame => frames.push(frame),
      });
      inputs.push(adapter);
      adapter.start();
    }
    await vi.waitFor(() => expect(inputs.map(adapter => adapter.surfaceInventory().mounted[0]?.status)).toEqual(['granted', 'granted']));
    broker.publish('households/default/bike', { vibration: true });
    await vi.waitFor(() => expect(frames.map(frame => frame.householdId)).toEqual(['default']));
    expect(await frames[0].sourceCurrent()).toBe(true);
    await broker.registry.revoke({ householdId: 'default', ctx: { householdId: 'default' },
      credentialId: 'mqtt-backend', expectedVersion: 1 });
    expect(await frames[0].sourceCurrent()).toBe(false);
    broker.publish('households/default/bike', { vibration: false });
    broker.publish('households/east/bike', { vibration: true });
    await vi.waitFor(() => {
      expect(inputs[0].surfaceInventory().opaque).toHaveLength(1);
      expect(frames.map(frame => frame.householdId)).toEqual(['default', 'east']);
    });
  } finally {
    inputs.forEach(adapter => adapter.close());
    broker?.close();
    rmSync(data, { recursive: true, force: true });
  }
});
