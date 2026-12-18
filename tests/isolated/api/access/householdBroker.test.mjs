import { it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { createHouseholdMqttInputs } from '#composition/access/householdMqttInputs.mjs';
import { reconcileHouseholdBrokerInventory } from '#composition/access/brokerInventory.mjs';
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
  const create = () => createHouseholdMqttInputs({ householdId:id, configService, registry, catalog:new ActionCatalog(),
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
    const inventory = reconcileHouseholdBrokerInventory({
      households: [{ householdId: 'one', fitness: f.configService.getHouseholdAppConfig('one', 'fitness') }],
      reports: [inputs.surfaceInventory()],
    });
    expect(inventory).toEqual({
      mounted: [{ surfaceId: 'household-mqtt', channel: 'mqtt', householdId: 'one',
        operation: 'subscribe households/one/buttons', status: 'granted' }],
      opaque: [],
    });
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
