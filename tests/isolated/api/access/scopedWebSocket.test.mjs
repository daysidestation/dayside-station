import { createEventBus } from '#composition/bootstrap.mjs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { expect, it, vi } from 'vitest';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { checkSurfaceCoverage } from '#composition/access/surfaceCatalog.mjs';
import { signToken } from '#system/auth/jwt.mjs';
import { WebSocketEventBus } from '#adapters/eventbus/WebSocketEventBus.mjs';
import { createScopedSocketAccess } from '#composition/access/scopedSocketAccess.mjs';
import { SESSION_COOKIE } from '#api/middleware/tokenResolver.mjs';

const secret = 'local-test-key';
const token = signToken({ sub: 'person', hid: 'home', aid: 'adult', sid: 'sid' }, secret, { issuer: 'tests', expiresIn: 3600 });
const frame = { householdId: 'home', topic: 'vibration', resource: { householdId:'home', type:'fitness.equipment', id:'bike' },
  action:'fitness.sensor.read', projectionId:'fitness.live.sensor', payload:{ count: 2 } };

async function setup({ onTestFinished }) {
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
  const socketAccess = createScopedSocketAccess({ scopedAuth, domainConfig:{domain_mapping:{'home.test':'home','other.test':'other'}} });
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
  return { bus, connect, resolve, resolveDataContext, member, catalog };
}

it('refuses missing, foreign and unmapped upgrades', async context => {
  const { connect } = await setup(context);
  for (const args of [['home.test',''], ['other.test'], ['unknown.test'], ['home.test',undefined,'http://home.test']]) {
    await expect(once(connect(...args),'open')).rejects.toThrow(/403/);
  }
});

it('delivers only the bound household projection, rechecking the session after authorization', async context => {
  const { bus, connect, resolve, resolveDataContext } = await setup(context);
  const ws = connect();
  await once(ws,'open');
  const received = [];
  ws.on('message', raw => received.push(JSON.parse(raw)));
  ws.send(JSON.stringify({type:'bus_command',action:'subscribe',topics:['vibration','*','device-state:a']}));
  await once(ws,'message');
  expect(received[0].currentSubscriptions).toEqual(['vibration']);
  expect(bus.broadcast('vibration',{count:99})).toBe(0);
  expect(await bus.broadcastScoped({...frame,householdId:'other'})).toBe(0);
  expect(await bus.broadcastScoped({...frame,projectionId:'other'})).toBe(0);
  expect(resolveDataContext).toHaveBeenCalledOnce();
  expect(resolveDataContext.mock.calls[0][1]).toBe('access.sessions.self');
  const next = once(ws,'message');
  expect(await bus.broadcastScoped(frame)).toBe(1);
  await next;
  expect(received[1]).toMatchObject({topic:'vibration',count:2});
  resolveDataContext.mockImplementationOnce(async () => { resolve.mockReturnValue(null); return { householdId:'home', projectionId:frame.projectionId, policyRevision:1 }; });
  const closed = once(ws,'close');
  expect(await bus.broadcastScoped(frame)).toBe(0);
  expect((await closed)[0]).toBe(1008);
  expect(received).toHaveLength(2);
});

it('never carries a topic that nobody declared, even when the policy would allow it', async context => {
  const { bus, connect, resolveDataContext } = await setup(context);
  const ws = connect();
  await once(ws,'open');
  const received = [];
  ws.on('message', raw => received.push(JSON.parse(raw)));
  const acknowledged = once(ws,'message');
  ws.send(JSON.stringify({type:'bus_command',action:'subscribe',topics:['nobody-declared-this','vibration']}));
  await acknowledged;
  expect(received[0].currentSubscriptions).toEqual(['vibration']);
  resolveDataContext.mockClear();
  expect(await bus.broadcastScoped({...frame,topic:'nobody-declared-this'})).toBe(0);
  expect(resolveDataContext).not.toHaveBeenCalled();
  // The same frame on a declared topic arrives, and is the only one that does.
  const next = once(ws,'message');
  expect(await bus.broadcastScoped(frame)).toBe(1);
  await next;
  expect(received.slice(1).map(message => message.topic)).toEqual(['vibration']);
});

it('rejects unproven client effects, identity claims and revoked inbound sessions', async context => {
  const { bus, connect, member } = await setup(context);
  const handler = vi.fn();
  bus.onClientMessage(handler);
  const ws = connect();
  await once(ws,'open');
  ws.send(JSON.stringify({type:'identify',clientId:'fake'}));
  ws.send(JSON.stringify({topic:'vibration',householdId:'home'}));
  ws.send(JSON.stringify({type:'bus_command',action:'clear_subscriptions'}));
  const [ack] = await once(ws,'message');
  expect(JSON.parse(ack).type).toBe('bus_ack');
  member.active=false;
  ws.send(JSON.stringify({type:'bus_command',action:'subscribe',topic:'vibration'}));
  expect((await once(ws,'close'))[0]).toBe(1008);
  expect(handler).not.toHaveBeenCalled();
});

it('classifies the scoped upgrade, subscriptions and projection deliveries', async context => {
  const { bus, catalog } = await setup(context);
  const report = bus.surfaceInventory();
  expect(report.opaque).toEqual([]);
  expect(report.mounted).toHaveLength(7);
  expect(checkSurfaceCoverage({ catalog, ...report }).unclassified).toEqual([]);
});

it('cannot reuse a legacy singleton when scoped access is requested', async () => {
  const server = createServer();
  const bus = await createEventBus({ httpServer:server, logger:{} });
  try {
    await expect(createEventBus({ httpServer:server, logger:{}, socketAccess:{} })).rejects.toThrow(/access contexts/);
  } finally {
    await bus.stop();
    server.close();
  }
});
