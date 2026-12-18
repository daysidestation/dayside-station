import mqttPacket from "mqtt-packet";
import { createServer as createBroker } from "node:net";
import { householdMqttConnector } from "#adapters/hardware/HouseholdMqttConnector.mjs";
import { createServer } from 'node:http';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { expect, it, vi } from 'vitest';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { signToken } from '#system/auth/jwt.mjs';
import { WebSocketEventBus } from '#adapters/eventbus/WebSocketEventBus.mjs';
import { createScopedSocketAccess } from '#composition/access/scopedSocketAccess.mjs';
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
  if (media?.observeBrowserPlayback) {
    const policy = { householdId: 'home', revision: 1, grants: [{ action: 'media.screen.report',
      scope: 'household', grantee: { kind: 'role', id: 'member' }, effect: 'allow' }] };
    member.roles = ['member'];
    const access = new AccessService({ catalog, policies: { read: () => policy }, memberships: { forAccount: () => member },
      clock: Date.now, logger: {} });
    scopedAuth.accessService.runAuthorized = access.runAuthorized.bind(access);
  }
  const socketAccess = createScopedSocketAccess({ scopedAuth, media, domainConfig:{domain_mapping:{'home.test':'home','other.test':'other'}} });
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

it('maps a browser playback broadcast to its signed-in HTTP device and household', async context => {
  const { mediaRequestDevice } = await import('../../../../__app_modules/media/media/server/composition/api-runtime.mjs');
  const { BrowserPlaybackTracker } = await import('../../../../__app_modules/media/media/server/application/BrowserPlaybackTracker.mjs');
  const { ScreenPlaybackService } = await import('../../../../__app_modules/media/media/server/application/ScreenPlaybackService.mjs');
  const { buildPlaybackStateBroadcast } = await import('../../../../shared/contracts/media/envelopes.mjs');
  const tracker = new BrowserPlaybackTracker();
  const observeBrowserPlayback = vi.fn(row => tracker.observe(row));
  const { connect, resolve } = await setup(context, { observeBrowserPlayback });
  const deviceId = mediaRequestDevice({ householdId: 'home', authIdentity: {
    householdId: 'home', actor: { kind: 'account', id: 'adult' }, session: { id: 'sid' },
  } });
  const identity = { clientId: 'browser-profile', deviceId, name: 'Room', connectedAt: new Date().toISOString() };
  const origin = { kind: 'routine', id: 'wake', name: 'Wake' };
  const report = buildPlaybackStateBroadcast({ identity, sessionId: 'player', state: 'playing', origin,
    currentItem: { contentId: 'plex:47', title: 'Lesson' } });
  const socket = connect();
  await once(socket, 'open');
  const send = message => socket.send(JSON.stringify(message));
  send({ ...report, deviceId: 'browser:foreign' });
  send({ ...report, householdId: 'other' });
  send(report);
  await vi.waitFor(() => expect(observeBrowserPlayback).toHaveBeenCalledOnce());
  const screens = new ScreenPlaybackService({ browserPlayback: tracker, playLedger: { plays: async () => [] } });
  expect(await screens.startedBy({ householdId: 'home', deviceId })).toMatchObject({
    deviceId, playing: { contentId: 'plex:47' }, startedBy: origin,
  });
  expect(tracker.list('other')).toEqual([]);
  expect(tracker.get('other', deviceId)).toBeNull();
  expect(tracker.get('home', 'browser:' + identity.clientId)).toBeNull();
  resolve.mockReturnValue(null);
  send(report);
  await once(socket, 'close');
  expect(observeBrowserPlayback).toHaveBeenCalledOnce();
});
