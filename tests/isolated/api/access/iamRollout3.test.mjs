import mqttPacket from "mqtt-packet";
import { createServer as createBroker } from "node:net";
import { householdMqttConnector } from "#adapters/hardware/HouseholdMqttConnector.mjs";
import { createServer } from 'node:http';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { expect, it, vi } from 'vitest';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { signToken } from '#system/auth/jwt.mjs';
import { WebSocketEventBus } from '#adapters/eventbus/WebSocketEventBus.mjs';
import { createScopedSocketAccess } from '#composition/access/scopedSocketAccess.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { browserEntryResolvers } from '#composition/access/browserEntryContract.mjs';
import { compileContracts } from '#composition/access/contractCatalog.mjs';
import { inventory } from '#composition/access/operationInventory.mjs';
import { dispatchContract } from '#composition/access/contractDispatch.mjs';
import { SESSION_COOKIE } from '#api/middleware/tokenResolver.mjs';

const secret = 'local-test-key';
const token = signToken({ sub: 'person', hid: 'home', aid: 'adult', sid: 'sid' }, secret, { issuer: 'tests', expiresIn: 3600 });
const frame = { householdId: 'home', topic: 'vibration', resource: { householdId:'home', type:'fitness.equipment', id:'bike' },
  action:'fitness.sensor.read', projectionId:'fitness.live.sensor', payload:{ count: 2 } };

async function setup({ onTestFinished }, media) {
  const member = { personId:'person', accountId:'adult', householdId:'home', ageClass:'adult', active:true, roles:[], revision:1 };
  const session = { id:'sid', credentialRevision:1, expiresAt:Date.now()+3600000 };
  const resolve = vi.fn(() => session);
  const resolveDataContext = vi.fn(async (_ctx, _action, _resource, projectionId) => ({ householdId:'home', projectionId, policyRevision:1 }));
  const catalog = createFoundationActionCatalog();
  const scopedAuth = { catalog,
    tokenOptions:{ signingConfig: () => ({ secret, issuer:'tests', algorithm:'HS256' }), enabledFor:()=>true,
      boundFor:req=>req.householdBinding.mapped, memberships:{forAccount:()=>member}, credentialRevision:()=>1 },
    sessionStore:{resolve}, accessService:{resolveDataContext}, policies:{ read:()=>({revision:1}) },
    routes:{now:Date.now},
  };
  const socketAccess = createScopedSocketAccess({ scopedAuth, media, domainConfig:{domain_mapping:{'home.test':'home','other.test':'other'}} });
  socketAccess.installProtocol('instruct.v1');
  socketAccess.installProtocol('instruct.activity.v1');
  socketAccess.installProtocol('instruct.participant.v1');
  socketAccess.installProtocol('instruct.media.v1');
  const server = createServer();
  const bus = new WebSocketEventBus({ socketAccess, logger:{} });
  await bus.start(server);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const clients = [];
  const connect = (host='home.test', cookie=SESSION_COOKIE+'='+token, origin='https://'+host) => {
    const socket = new WebSocket('ws://127.0.0.1:'+server.address().port+'/ws', {headers:{host,cookie,origin}});
    clients.push(socket);
    return socket;
  };
  onTestFinished(async () => { clients.forEach(ws=>ws.terminate()); await bus.stop(); server.close(); });
  return { socketAccess, scopedAuth, bus, connect, resolve, resolveDataContext, member, catalog };
}

it('Stop realtime delivery on revocation', async context => {
  const { bus, connect, scopedAuth, resolveDataContext, member, socketAccess } = await setup(context);
  const ws = connect();
  await once(ws,'open');
  ws.send(JSON.stringify({ type:'bus_command', action:'subscribe', topic:'vibration' }));
  await once(ws,'message');
  const authorizedCount = await bus.broadcastScoped(frame);
  resolveDataContext.mockImplementationOnce(async () => {
    scopedAuth.policies.read = () => ({revision:2});
    return { householdId:'home', projectionId:frame.projectionId, policyRevision:2 };
  });
  const queuedAfterRevoke = await bus.broadcastScoped(frame);
  const foreignRetained = await bus.broadcastScoped({...frame, householdId:'other', retain:true});
  member.active = false;
  await expect(once(connect(),'open')).rejects.toThrow(/403/);
  expect([authorizedCount,queuedAfterRevoke,foreignRetained]).toEqual([1,0,0]);
  expect(socketAccess.canDeliver).toBeTypeOf('function');
});

it('binds queue writes and each delivery to the verified socket audience', async context => {
  const authorizePlayback = vi.fn(async ({audience, itemId}) => ({
    ok:itemId !== 'blocked', ownerId:'home', audience, expiresAt:Date.now()+5000,
  }));
  const save = vi.fn();
  const execute = vi.fn(async (command, guard) => {
    await guard({items:[{contentId:command.contentId}]});
    save(command);
  });
  const {bus, connect} = await setup(context, {ownerId:'home', authorizePlayback, execute});
  const ws = connect();
  await once(ws,'open');
  ws.send(JSON.stringify({ type:'bus_command', action:'subscribe', topic:'media:queue' }));
  await once(ws,'message');
  for (const contentId of ['blocked','allowed']) {
    ws.send(JSON.stringify({topic:'media:command', action:'add', householdId:'other', audience:'fake', contentId}));
  }
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(save).toHaveBeenCalledWith({action:'add', householdId:'home', contentId:'allowed'});
  for (const contentId of ['blocked','allowed']) {
    const count = await bus.broadcastScoped({householdId:'home', topic:'media:queue',
      action:'media.queue', projectionId:'media.queue.live', resource:{type:'media', id:'/queue', householdId:'home'},
      payload:{items:[{contentId}]}});
    expect(count).toBe(Number(contentId === 'allowed'));
  }
  expect(authorizePlayback.mock.calls.every(([input]) => input.audience === 'person')).toBe(true);
});

it('drops foreign and retained packets across two disposable broker namespaces', async ({onTestFinished}) => {
  const sockets = new Set();
  const broker = createBroker(socket => {
    sockets.add(socket);
    const parser = mqttPacket.parser();
    socket.on('data', data => parser.parse(data));
    const send = packet => socket.write(mqttPacket.generate(packet));
    parser.on('packet', packet => {
      if (packet.cmd === 'connect') send({cmd:'connack', returnCode:0});
      if (packet.cmd !== 'subscribe') return;
      send({cmd:'suback', messageId:packet.messageId, granted:[0]});
    });
  });
  const clients = [];
  onTestFinished(() => {
    clients.forEach(client => client.end(true));
    sockets.forEach(socket => socket.destroy());
    broker.close();
  });
  broker.listen(0,'127.0.0.1');
  await once(broker,'listening');
  const received = [];
  for (const id of ['a','b']) {
    const binding = { topic: name => 'households/'+id+'/'+name, isCurrent:async () => true };
    const connect = householdMqttConnector({binding,brokerUrl:'mqtt://127.0.0.1:'+broker.address().port});
    const client = connect(null,{});
    clients.push(client);
    client.on('message', (_,bytes) => received.push(id+':'+bytes));
    await once(client,'connect');
    await new Promise((resolve, reject) => {
      client.subscribe('input', error => error ? reject(error) : resolve());
    });
  }
  // Only acknowledged subscriptions are eligible for delivery. Exercise both
  // namespaces on both sockets, with retained packets before live traffic.
  for (const socket of sockets) {
    for (const retain of [true, false]) {
      for (const topic of ['households/a/input', 'households/b/input']) {
        socket.write(mqttPacket.generate({ cmd: 'publish', topic, retain, payload: topic + retain }));
      }
    }
  }
  await vi.waitFor(() => expect(received.sort()).toEqual(['a:households/a/inputfalse','b:households/b/inputfalse']));
});

function compileSocket(bus, catalog, edit = () => {}, changeRows = () => {}) {
  const [owner] = loadContractManifests(['__backend']);
  const operations = owner.operations.filter(row => row.channel === 'ws');
  expect(operations).toHaveLength(22);
  const manifest = { version: 1, owner: owner.owner, operations,
    permissions: owner.permissions.filter(row => operations.some(op => op.action === row.id)) };
  const rows = inventory({ ...bus.surfaceInventory(), registrations: catalog.inventory() }).rows;
  edit(manifest);
  changeRows(rows);
  return compileContracts({ catalog, manifests: [manifest], rows, resolvers: browserEntryResolvers });
}

it('joins actual installed socket handlers, rejects changed evidence, and retires selectors without effects', async context => {
  const save = vi.fn();
  let grantCurrent = true;
  let expireDuringGuard = false;
  const media = { ownerId: 'home', authorizePlayback: async ({ audience, itemId }) => ({
    ok: grantCurrent && itemId !== 'blocked', ownerId: 'home', audience, expiresAt: Date.now() + (expireDuringGuard && itemId !== '/queue' ? -1 : 5000),
  }), execute: async (command, guard) => { await guard({ items: [{ contentId: command.contentId }] }); save(command); } };
  const { bus, catalog, connect, resolveDataContext, socketAccess } = await setup(context, media);
  const report = bus.surfaceInventory();
  expect(report.mounted).toHaveLength(22);
  expect(report.mounted.every(row => row.sourceOwner === '__backend' && row.mountedBinding)).toBe(true);
  expect(compileSocket(bus, catalog, () => {}, rows => {
    delete rows.find(row => row.operation === 'deliver vibration').mountedBinding;
  }).issues).toContainEqual(expect.objectContaining({ code: 'invalid_registered_dispatch' }));
  expect(compileSocket(bus, catalog, manifest => {
    manifest.permissions.find(row => row.id === 'media.queue').effects = ['read'];
  }).issues).toContainEqual(expect.objectContaining({ code: 'invalid_registered_dispatch' }));
  for (const change of [
    rows => { rows.find(row => row.operation === 'deliver instruct.media.v1').socketPolicy = 'projection'; },
    rows => { rows.find(row => row.operation === 'deliver instruct.v1').socketPolicy = 'projection'; },
    rows => { rows.find(row => row.operation === 'subscribe vibration').socketPolicy = 'projection'; },
    rows => { rows.find(row => row.operation === 'deliver gaming').socketResourceType = 'media'; },
    rows => { rows.find(row => row.operation === 'upgrade /ws').sourceOwner = 'frontend'; },
  ]) expect(compileSocket(bus, catalog, () => {}, change).issues)
    .toContainEqual(expect.objectContaining({ code: 'invalid_registered_dispatch' }));
  expect(compileSocket(bus, catalog).issues).toEqual([]);
  const publish = { channel:'ws', surfaceId:'browser-socket', operation:'publish media:command' };
  expect(catalog.permissions().find(row => row.id === 'media.queue').effects).toEqual(['read', 'write', 'execute']);
  expect(catalog.registeredDispatchSurface(publish)).toBe(catalog.legacySurface(publish));
  await expect(dispatchContract({ catalog, key: publish, invoke: save })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(once(connect('home.test', ''), 'open')).rejects.toThrow(/403/);
  const ws = connect();
  await once(ws, 'open');
  ws.send(JSON.stringify({ type:'bus_command', action:'subscribe', topics:['vibration', 'media:queue', '*'] }));
  const [ack] = await once(ws, 'message');
  expect(JSON.parse(ack).currentSubscriptions).toEqual(['vibration', 'media:queue']);
  expect(resolveDataContext).toHaveBeenCalledOnce();
  resolveDataContext.mockRejectedValueOnce(new Error('no projection grant'));
  expect(await bus.broadcastScoped(frame)).toBe(0);
  expect(await bus.broadcastScoped({ ...frame, resource: { ...frame.resource, type: 'foreign' } })).toBe(0);
  expect(await bus.broadcastScoped(frame)).toBe(1);
  const principal = await socketAccess.connect({ headers: { host:'home.test', origin:'https://home.test', cookie:SESSION_COOKIE+'='+token } });
  const command = { topic:'media:command', action:'add', contentId:'allowed' };
  await expect(socketAccess.publish(principal, { ...command, contentId:'blocked' }, () => true)).rejects.toThrow('Queue denied');
  expect(save).not.toHaveBeenCalled();
  ws.send(JSON.stringify(command));
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
  grantCurrent = false;
  await expect(socketAccess.publish(principal, command, () => true)).rejects.toThrow('Queue denied');
  expect(save).toHaveBeenCalledOnce();
  grantCurrent = true;
  expireDuringGuard = true;
  await expect(socketAccess.publish(principal, command, () => true)).rejects.toThrow('Queue authority expired');
  expect(save).toHaveBeenCalledOnce();
  expireDuringGuard = false;
  expect(compileSocket(bus, catalog, manifest => {
    manifest.operations = manifest.operations.filter(row => row.operation !== publish.operation);
  }).issues).toEqual([]);
  expect(catalog.contractOperation(publish)).toBeNull();
  expect(catalog.legacySurface(publish)).not.toBeNull();
  expect(catalog.surface(publish)).toBeNull();
  expect(await bus.broadcastScoped(frame)).toBe(1);
  await socketAccess.publish(principal, command, () => true);
  expect(save).toHaveBeenCalledOnce();
  resolveDataContext.mockImplementationOnce(async (_actor, _action, _resource, projectionId) => {
    expect(compileSocket(bus, catalog, manifest => {
      manifest.operations = manifest.operations.filter(row => !['subscribe vibration', publish.operation].includes(row.operation));
    }).issues).toEqual([]);
    return { householdId: 'home', projectionId, policyRevision: 1 };
  });
  expect(await bus.broadcastScoped(frame)).toBe(0);
  expect(socketAccess.accepts('vibration')).toBe(false);
  expect(compileSocket(bus, catalog, manifest => {
    manifest.operations = manifest.operations.filter(row => !['subscribe vibration', 'deliver vibration', publish.operation].includes(row.operation));
    manifest.permissions = manifest.permissions.filter(row => row.id !== 'fitness.sensor.read');
  }).issues).toEqual([]);
  expect(await bus.broadcastScoped(frame)).toBe(0);
});

for (const retired of ['subscribe vibration', 'deliver vibration']) {
  it('refuses a frame when ' + retired + ' retires during publisher revalidation', async context => {
    const { bus, catalog, connect } = await setup(context, { ownerId: 'home' });
    expect(compileSocket(bus, catalog).issues).toEqual([]);
    const ws = connect();
    await once(ws, 'open');
    ws.send(JSON.stringify({ type:'bus_command', action:'subscribe', topics:['vibration', 'rider_select'] }));
    const [ack] = await once(ws, 'message');
    expect(JSON.parse(ack).currentSubscriptions).toEqual(['vibration', 'rider_select']);

    const received = [];
    ws.on('message', bytes => received.push(JSON.parse(bytes)));
    const positive = once(ws, 'message');
    expect(await bus.broadcastScoped({ ...frame, sourceCurrent: async () => true })).toBe(1);
    await positive;

    let retiredSnapshot;
    const sourceCurrent = vi.fn(async () => {
      await Promise.resolve();
      retiredSnapshot = compileSocket(bus, catalog, manifest => {
        manifest.operations = manifest.operations.filter(row => row.operation !== retired);
        if (retired === 'deliver vibration') {
          manifest.permissions = manifest.permissions.filter(row => row.id !== 'fitness.sensor.read');
        }
      });
      return true;
    });
    expect(await bus.broadcastScoped({ ...frame, sourceCurrent })).toBe(0);
    expect(sourceCurrent).toHaveBeenCalledOnce();
    expect(retiredSnapshot.issues).toEqual([]);
    const selector = { channel:'ws', surfaceId:'browser-socket', operation:retired };
    expect(catalog.contractOperation(selector)).toBeNull();
    expect(catalog.legacySurface(selector)).not.toBeNull();

    // A different live projection provides a wire-order barrier.
    const next = once(ws, 'message');
    expect(await bus.broadcastScoped({ ...frame, topic:'rider_select', action:'fitness.selector.read',
      projectionId:'fitness.live.selector' })).toBe(1);
    await next;
    expect(received.map(message => message.topic)).toEqual(['vibration', 'rider_select']);
  });
}
