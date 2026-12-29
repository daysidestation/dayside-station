import { createServer } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { WebSocket } from 'ws';
import { expect, it, vi, onTestFinished } from 'vitest';
import { ActionCatalog, createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { createTempDir, deleteDir } from '#system/utils/FileIO.mjs';
import { signToken } from '#system/auth/jwt.mjs';
import { WebSocketEventBus } from '#adapters/eventbus/WebSocketEventBus.mjs';
import { createScopedSocketAccess } from '#composition/access/scopedSocketAccess.mjs';
import { createInstruct } from '#composition/instruct.mjs';
import { registerClientIngress } from '#composition/modules/clientIngress.mjs';
import { SESSION_COOKIE } from '#api/middleware/tokenResolver.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { browserEntryResolvers } from '#composition/access/browserEntryContract.mjs';
import { compileContracts } from '#composition/access/contractCatalog.mjs';
import { inventory } from '#composition/access/operationInventory.mjs';
import { checkSurfaceCoverage } from '#composition/access/surfaceCatalog.mjs';

export async function installedLessonSocket(onTestFinished, enforced) {
  const dir = await createTempDir(tmpdir() + '/instruct-socket-');
  const secret = 'fixture';
  const token = signToken({ sub: 'person', hid: 'home', aid: 'adult', sid: 'sid' }, secret, { issuer: 'tests', expiresIn: 3600 });
  const member = { personId: 'person', accountId: 'adult', householdId: 'home', ageClass: 'adult', active: true, roles: ['admin'], revision: 1 };
  const session = { id: 'sid', credentialRevision: 1, expiresAt: Date.now() + 3600000 };
  const catalog = new ActionCatalog(createFoundationActionCatalog().inventory().actions);
  catalog.registerProjection({ id: 'access.sessions.self', action: 'access.sessions.self', audience: 'actor' });
  const authorize = vi.fn(async () => ({ effect: 'allow', policyRevision: 1 }));
  const scopedAuth = { catalog,
    tokenOptions: { signingConfig: () => ({ secret, issuer: 'tests', algorithm: 'HS256' }), enabledFor: () => true,
      boundFor: req => req.householdBinding.mapped, memberships: { forAccount: () => member }, credentialRevision: () => 1 },
    sessionStore: { resolve: () => session }, policies: { read: () => ({ revision: 1 }) },
    accessService: { authorize, resolveDataContext: async (_, __, ___, projectionId) => ({ householdId: 'home', projectionId, policyRevision: 1 }) },
    routes: { now: Date.now, isCurrent: () => true },
  };
  const socketAccess = createScopedSocketAccess({ scopedAuth, live: { enforced: () => enforced }, domainConfig: { domain_mapping: { 'home.test': 'home' } } });
  const server = createServer();
  const eventBus = new WebSocketEventBus({ socketAccess, logger: {} });
  registerClientIngress({ eventBus });
  await eventBus.start(server);
  const { sessions } = createInstruct({ eventBus, scopedAuth, householdId: 'home', sessionPath: dir + '/sessions.json' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const sockets = [];
  const headers = { host: 'home.test', cookie: SESSION_COOKIE + '=' + token, origin: 'https://home.test' };
  const connect = async (protocol = 'instruct.v1', credentials = headers) => {
    const ws = new WebSocket('ws://127.0.0.1:' + server.address().port + '/ws', protocol, { headers: credentials });
    sockets.push(ws);
    const frames = [];
    ws.on('message', raw => frames.push(JSON.parse(raw)));
    await once(ws, 'open');
    return { ws, frames, send: message => ws.send(JSON.stringify(message)),
      async receive(type) {
        await vi.waitFor(() => expect(frames.some(frame => frame.type === type)).toBe(true));
        return frames.splice(frames.findIndex(frame => frame.type === type), 1)[0];
      } };
  };
  onTestFinished(async () => {
    sockets.forEach(ws => ws.terminate());
    await eventBus.stop();
    server.close();
    await deleteDir(dir);
  });
  const identity = await socketAccess.connect({ headers });
  const { sessionId } = await sessions.openSession({ householdId: 'home', identity }, { instructions: 'Count to ten', mode: 'instructor-led' });
  return { connect, sessionId, authorize, headers, catalog, eventBus };
}

it.each([true, false])('isolates installed lesson traffic, recovers on fresh direction and closes on revocation with live enforcement %s', async enforced => {
  const { connect, sessionId, authorize, headers } = await installedLessonSocket(onTestFinished, enforced);
  await expect(connect('instruct.v1', { ...headers, cookie: '' })).rejects.toThrow(/403/);
  const outsider = await connect([]);
  outsider.send({ type: 'bus_command', action: 'subscribe', topics: ['*', 'instruct.v1'] });
  await outsider.receive('bus_ack');
  const first = await connect();
  first.send({ type: 'observe', sessionId });
  expect(await first.receive('snapshot')).toMatchObject({ sessionId, state: 'ready', control: 'available' });
  first.send({ type: 'acquire', sessionId });
  const { generation } = await first.receive('acquire');
  expect((await first.receive('snapshot')).control).toBe('mine');
  first.send({ type: 'refresh', sessionId, generation });
  expect((await first.receive('refresh')).status).toBe('accepted');
  expect((await first.receive('snapshot')).control).toBe('mine');
  first.send({ type: 'renew', sessionId, generation });
  expect((await first.receive('renew')).status).toBe('accepted');
  const start = { type: 'direct', sessionId, generation, id: 'one', revision: 1, sequence: 1, action: 'start' };
  first.send(start);
  first.send(start);
  for (let i = 0; i < 2; i++) expect(await first.receive('direct')).toMatchObject({ status: 'accepted', revision: 2 });
  expect((await first.receive('snapshot')).state).toBe('active');
  first.ws.close();
  await once(first.ws, 'close');
  const second = await connect();
  second.send({ type: 'observe', sessionId });
  expect(await second.receive('snapshot')).toMatchObject({ state: 'active', revision: 2, control: 'available' });
  second.send({ type: 'acquire', sessionId });
  const resumed = await second.receive('acquire');
  expect(resumed.generation).not.toBe(generation);
  await second.receive('snapshot');
  for (const [index, action] of ['repeat', 'hold', 'resume', 'finish'].entries()) {
    second.send({ ...start, action, generation: resumed.generation, sequence: index + 1, revision: index + 2, id: 'new-' + index });
    expect((await second.receive('direct')).status).toBe('accepted');
    expect((await second.receive('snapshot')).state).toBe(['active', 'paused', 'active', 'completed'][index]);
  }
  expect(outsider.frames.some(frame => frame.sessionId === sessionId)).toBe(false);
  authorize.mockImplementation(async (_, action) => ({ effect: action === 'instruct.observe.read' ? 'deny' : 'allow', policyRevision: 1 }));
  const denied = await connect();
  const closed = once(denied.ws, 'close');
  denied.send({ type: 'observe', sessionId });
  expect((await closed)[0]).toBe(1008);
  expect(denied.frames).toEqual([]);
});

export function compileSocket(catalog, eventBus) {
  const [owner] = loadContractManifests(['__backend']);
  const operations = owner.operations.filter(row => row.channel === 'ws' && !row.operation.includes('media:'));
  const permissions = owner.permissions.filter(row => operations.some(op => op.action === row.id));
  const { mounted } = eventBus.surfaceInventory();
  const rows = inventory({ mounted, registrations: catalog.inventory() }).rows;
  const compiled = compileContracts({ catalog, manifests: [{ version: 1, owner: owner.owner, operations, permissions }],
    rows, resolvers: browserEntryResolvers });
  expect(compiled.issues).toEqual([]);
  expect(checkSurfaceCoverage({ catalog, mounted }).ok).toBe(true);
  return compiled.permissions.filter(row => row.serviceId === 'instruct');
}

it('registers distinct administrator, observer and participant selectors on the installed bus', async () => {
  const { catalog, eventBus, connect, sessionId } = await installedLessonSocket(onTestFinished, true);
  const permissions = compileSocket(catalog, eventBus);
  const status = permissions.find(row => row.id === 'instruct.activity.read');
  expect(status.authority).toBeNull();
  expect(status.operations.map(row => row.operation).sort()).toEqual(['deliver instruct.activity.v1', 'subscribe instruct.activity.v1']);
  const guidance = permissions.find(row => row.id === 'instruct.guidance.write');
  expect(guidance.authority).toBeNull();
  expect(guidance.operations.map(row => row.operation)).toEqual(['publish instruct.activity.v1']);
  const participant = permissions.filter(row => row.id.startsWith('instruct.participant.'));
  expect(participant.map(row => row.authority)).toEqual([null, null]);
  expect(participant.flatMap(row => row.operations.map(item => item.operation)).sort()).toEqual([
    'deliver instruct.participant.v1', 'publish instruct.participant.v1', 'subscribe instruct.participant.v1',
  ]);
  const media = permissions.filter(row => row.id.startsWith('instruct.media.'));
  expect(media.map(row => row.authority)).toEqual([null, null]);
  expect(media.flatMap(row => row.operations.map(item => item.operation)).sort()).toEqual([
    'deliver instruct.media.v1', 'publish instruct.media.v1', 'subscribe instruct.media.v1',
  ]);
  expect(permissions.filter(row => row !== status && row !== guidance && !participant.includes(row) && !media.includes(row)).map(row => row.authority)).toEqual(['admin', 'admin']);
  expect(permissions.flatMap(row => row.operations)).toHaveLength(12);
  const client = await connect();
  client.send({ type: 'observe', sessionId });
  expect((await client.receive('snapshot')).control).toBe('available');
});

it.each([true, false])('keeps an observe-only administrator connected without direction with live enforcement %s', async enforced => {
  const { connect, sessionId, authorize } = await installedLessonSocket(onTestFinished, enforced);
  const client = await connect();
  for (const forbidden of ['instruct.direct.write', 'instruct.sessions.write']) {
    authorize.mockImplementation(async (_, action) => ({ effect: action === forbidden ? 'deny' : 'allow', policyRevision: 1 }));
    client.send({ type: forbidden === 'instruct.direct.write' ? 'observe' : 'refresh', sessionId });
    expect(await client.receive('snapshot')).toMatchObject({ sessionId, control: 'available', canDirect: false });
    expect(client.ws.readyState).toBe(WebSocket.OPEN);
  }
});
