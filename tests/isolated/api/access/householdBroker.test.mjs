import { it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { createHouseholdMqttInputs } from '#composition/access/householdMqttInputs.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { createRuntimeStartup } from '#composition/access/runtimeStartup.mjs';
import { inventory } from '#composition/access/operationInventory.mjs';
import { compileContracts } from '#composition/access/contractCatalog.mjs';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';

function fixture(id = 'one') {
  const clients = [];
  const connect = vi.fn(() => {
    const client = Object.assign(new EventEmitter(), {
      connected:true, end:vi.fn(), subscribe:vi.fn((topic, callback) => callback(null, [{ topic, qos:0 }])),
    });
    clients.push(client);
    return client;
  });
  const identity = { householdId:id, kind:'service', id:'mqtt', credentialId:'mqtt', version:1,
    grants:['connect','subscribe'].map(kind => ({action:'mqtt.household.'+kind, scope:'resource',
      resource:{type:'mqtt-household',id},grantee:{kind:'service',id:'mqtt'},effect:'allow'})) };
  const registry = { verify:vi.fn(async () => identity), verifyVersion:vi.fn(async () => identity) };
  const integration = { url:'mqtts://example.test', namespace:'households/'+id, broker_acl_enforced:true };
  const configService = {
    getHouseholdIntegration:() => integration,
    getHouseholdAuth:() => ({ username:id,password:'secret',credential:'service-proof' }),
    getHouseholdAppConfig:() => ({ selectors:[{ id:'selector', equipment:'bike', mqtt_topic:'buttons', buttons:{press:'sam'} }] }),
  };
  const broadcast = vi.fn();
  const create = (options = {}) => createHouseholdMqttInputs({ householdId:id, configService, registry, catalog:new ActionCatalog(), ...options,
    connect, memberFor:() => ({active:true, householdId:id, personId:'sam'}), logger:{}, broadcast });
  return {create, clients, integration, registry, broadcast, connect, configService};
}

it('refuses missing household authority before connection, including broker ACL and foreign identity', async () => {
  const f = fixture();
  f.integration.broker_acl_enforced = false;
  await expect(f.create()).rejects.toThrow();
  f.integration.broker_acl_enforced = true;
  f.registry.verify.mockResolvedValue(null);
  await expect(f.create()).rejects.toThrow();
  expect(f.connect).not.toHaveBeenCalled();
});

it('partitions identical local topics and rejects retained, foreign and revoked inputs', async () => {
  const f = fixture();
  const inputs = await f.create();
  inputs.start();
  try {
    await vi.waitFor(() => expect(f.clients).toHaveLength(1));
    expect(f.connect).toHaveBeenCalledWith('mqtts://example.test', expect.objectContaining({username:'one',password:'secret'}));
    const [client] = f.clients;
    client.emit('connect');
    await vi.waitFor(() => expect(client.subscribe).toHaveBeenCalledWith('households/one/buttons', expect.any(Function)));
    const deliver = (id, retain = false) => client.emit('message','households/'+id+'/buttons', Buffer.from('{"action":"press"}'), {retain});
    deliver('two');
    deliver('one',true);
    deliver('one');
    await vi.waitFor(() => expect(f.broadcast).toHaveBeenCalledTimes(1));
    expect(f.broadcast).toHaveBeenCalledWith(expect.objectContaining({householdId:'one',topic:'rider_select'}));
    expect(inputs.surfaceInventory().mounted[0]).toMatchObject({ operation:'subscribe households/one/buttons',status:'granted' });
    f.registry.verifyVersion.mockResolvedValue(null);
    deliver('one');
    await new Promise(resolve => setImmediate(resolve));
    expect(f.broadcast).toHaveBeenCalledTimes(1);
  } finally { inputs.close(); }
});

it('rechecks authority before reconnect and cancels pending retries during shutdown', async () => {
  vi.useFakeTimers();
  const f = fixture();
  const inputs = await f.create();
  try {
    inputs.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.connect).toHaveBeenCalledTimes(1);
    f.clients[0].emit('close');
    f.registry.verifyVersion.mockResolvedValue(null);
    await vi.advanceTimersByTimeAsync(5000);
    expect(f.connect).toHaveBeenCalledTimes(1);
    f.registry.verifyVersion.mockImplementation(() => { throw new Error('unavailable'); });
    await vi.advanceTimersByTimeAsync(7500);
    expect(f.connect).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);
    inputs.close();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    inputs.close();
    vi.useRealTimers();
  }
});

it('uses the configured sensor resource, never the household or equipment supplied by a packet', async () => {
  const f = fixture('two');
  f.configService.getHouseholdAppConfig = () => ({ equipment:[
    { id:'server-bike', type:'bike', sensor:{ type:'vibration', mqtt_topic:'sensor' } },
  ] });
  const inputs = await f.create();
  try {
    inputs.start();
    await vi.waitFor(() => expect(f.clients).toHaveLength(1));
    const [client] = f.clients;
    client.emit('connect');
    await vi.waitFor(() => expect(client.subscribe).toHaveBeenCalled());
    const bytes = Buffer.from('{"vibration":true,"householdId":"one","equipmentId":"attacker-bike"}');
    client.emit('message','households/two/sensor',bytes,{retain:true});
    client.emit('message','households/two/sensor',bytes,{retain:false});
    await vi.waitFor(() => expect(f.broadcast).toHaveBeenCalledTimes(1));
    expect(f.broadcast).toHaveBeenCalledWith(expect.objectContaining({
      topic:'vibration', action:'fitness.sensor.read', projectionId:'fitness.live.sensor',
      resource:{householdId:'two',type:'fitness.equipment',id:'server-bike'},
    }));
  } finally { inputs.close(); }
});


it('refuses the actual broker subscription when its compiled permission is denied', async () => {
  const f = fixture();
  const catalog = new ActionCatalog();
  const accessService = new AccessService({ catalog, clock: Date.now, memberships: {},
    policies: { read: () => ({ householdId: 'one', revision: 1, grants: [] }) } });
  const authorize = vi.spyOn(accessService, 'runAuthorized');
  const inputs = await f.create({ catalog, accessService });
  const key = { surfaceId: 'household-mqtt', channel: 'mqtt', operation: 'subscribe households/one/buttons', variant: '' };
  const manifest = { version: 1, owner: '__capabilities/device-dispatch', permissions: [{ id: 'fixture.subscribe', label: 'Fixture permission', serviceId: 'fixture',
    scope: 'household', resourceType: 'mqtt-household', defaultRoles: [], sensitive: false, effects: ['read'], resolver: 'fixture',
    callerKinds: ['service'], surfaces: ['service'], proof: ['service'] }], operations: [{ ...key, action: 'fixture.subscribe',
    operationId: 'fixture.subscribe', access: 'protected' }] };
  expect(compileContracts({ catalog, manifests: [manifest], rows: [{ ...key, observed: true }],
    resolvers: { fixture: ctx => ({ type: 'mqtt-household', id: ctx.householdId, householdId: ctx.householdId }) } }).issues).toEqual([]);
  try {
    inputs.start();
    await vi.waitFor(() => expect(f.clients).toHaveLength(1));
    f.clients[0].emit('connect');
    await vi.waitFor(() => expect(authorize).toHaveBeenCalledTimes(1));
    expect(f.clients[0].subscribe).not.toHaveBeenCalled();
    expect(f.broadcast).not.toHaveBeenCalled();
  } finally { inputs.close(); }
});


it('observes installed offline subscriptions before compilation and starts legacy delivery after the snapshot installs', async () => {
  const f = fixture();
  const catalog = new ActionCatalog();
  const accessService = new AccessService({ catalog, clock: Date.now, memberships: {},
    policies: { read: () => ({ householdId: 'one', revision: 1, grants: [] }) } });
  const startup = createRuntimeStartup();
  let ready = false;
  const inputs = await f.create({ catalog, accessService, contractsReady: () => ready });
  startup.register(() => inputs.start());
  const key = { surfaceId: 'household-mqtt', channel: 'mqtt', operation: 'subscribe households/one/buttons' };
  try {
    const report = inputs.surfaceInventory();
    expect(report.mounted).toEqual([{ ...key, householdId: 'one', status: 'offline' }]);
    expect(report.opaque).toEqual([expect.objectContaining({ ...key, reason: 'broker_input_unavailable', status: 'offline' })]);
    expect(f.connect).not.toHaveBeenCalled();
    // Compile an unrelated HTTP owner from its mounted operation. The broker
    // remains offline during capture, but its installed selector is observed.
    const health = { surfaceId: 'platform', channel: 'http', operation: 'GET /health', variant: '' };
    const manifest = { version: 1, owner: '__capabilities/device-dispatch', permissions: [], operations: [{ ...health,
      operationId: 'fixture.health', action: null, access: 'public', reason: 'Health check',
      http: { security: [], responses: { 200: { description: 'OK' } } } }] };
    const rows = inventory({ mounted: [health, ...report.mounted], opaque: report.opaque, registrations: catalog.inventory() }).rows;
    expect(rows.find(row => row.operation === key.operation)).toMatchObject({ observed: true, status: 'offline' });
    await startup.start(() => {
      expect(f.connect).not.toHaveBeenCalled();
      expect(compileContracts({ catalog, manifests: [manifest], rows, resolvers: {} }).issues).toEqual([]);
      expect(catalog.surface(key)).toMatchObject({ kind: 'data' });
      ready = true;
    });
    await vi.waitFor(() => expect(f.clients).toHaveLength(1));
    f.clients[0].emit('connect');
    await vi.waitFor(() => expect(inputs.surfaceInventory().mounted[0].status).toBe('granted'));
    f.clients[0].emit('message', 'households/one/buttons', Buffer.from('{"action":"press"}'), { retain: false });
    await vi.waitFor(() => expect(f.broadcast).toHaveBeenCalledTimes(1));
  } finally { inputs.close(); }
});
