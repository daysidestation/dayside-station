import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { expect, it, vi } from 'vitest';
import { WebSocketEventBus } from '#adapters/eventbus/WebSocketEventBus.mjs';
import { createLiveSwitch } from '#composition/access/liveSwitch.mjs';
import { readYamlFromPath } from '#system/utils/FileIO.mjs';
import { setBrowserPolicy, setLiveMode, setWarningMode } from '../../../../tools/cli/iam-rollout.mjs';

const reader = state => ({ system: { readStrictEntry: () => {
  if (state.error) throw new Error('unreadable');
  return { found: state.value !== undefined, value: state.value };
} } });

it('opens only for a clear false in a one-household installation, and follows the file', () => {
  let now = 0;
  const make = (state, ids = ['home']) => createLiveSwitch({ ids, clock: () => now, dataService: reader(state) });
  for (const value of [undefined, {}, { live: true }, { live: null }, { live: 'false' }]) expect(make({ value }).enforced()).toBe(true);
  expect(make({ value: { live: false } }).enforced()).toBe(false);
  expect(make({ value: { live: false } }, ['home', 'east']).enforced()).toBe(true);
  expect(make({ value: { live: false } }, []).enforced()).toBe(true);
  expect(make({ error: true }).enforced()).toBe(true);

  const state = { value: { live: false } };
  const live = make(state);
  expect(live.enforced()).toBe(false);
  state.value = { live: true };
  expect(live.enforced()).toBe(false);
  now += 15_000;
  expect(live.enforced()).toBe(true);
  state.value = { live: false };
  now += 15_000;
  expect(live.enforced()).toBe(false);
  // A damaged file neither opens nor closes the house.
  state.error = true;
  now += 15_000;
  expect(live.enforced()).toBe(false);
});

async function station(open, onTestFinished) {
  const state = { open };
  const access = {
    enforced: () => !state.open, connect: async () => null, active: () => false, accepts: () => true, revisionFor: () => 1,
    inventory: () => ({ mounted: [], opaque: [] }),
  };
  const server = createServer();
  const bus = new WebSocketEventBus({ socketAccess: access, logger: {} });
  await bus.start(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const clients = [];
  onTestFinished(async () => { clients.forEach(ws => ws.terminate()); await bus.stop(); server.close(); });
  return { bus, state, connect() {
    const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}/ws`);
    clients.push(ws);
    return ws;
  } };
}

it('while open, a relay without a sign-in sends and hears as before', async ({ onTestFinished }) => {
  const { bus, connect } = await station(true, onTestFinished);
  const handler = vi.fn();
  bus.onClientMessage(handler);
  const ws = connect();
  await once(ws, 'open');
  const heard = [];
  ws.on('message', raw => heard.push(JSON.parse(raw)));
  ws.send(JSON.stringify({ type: 'bus_command', action: 'subscribe', topics: ['doorbell', 'media:queue'] }));
  ws.send(JSON.stringify({ topic: 'pressure-mat', source: 'mat-relay' }));
  await vi.waitFor(() => expect(handler).toHaveBeenCalledOnce());
  bus.broadcast('doorbell', { ring: 1 });
  await bus.broadcastScoped({ householdId: 'home', topic: 'media:queue', payload: { items: [] } });
  await bus.broadcastScoped({ householdId: 'home', topic: 'media:queue', payload: { stale: 1 }, sourceCurrent: () => false });
  bus.broadcast('doorbell', { ring: 2 });
  await vi.waitFor(() => expect(heard.filter(row => row.topic).map(row => [row.topic, row.ring ?? row.stale])).toEqual(
    [['doorbell', 1], ['media:queue', undefined], ['doorbell', 2]]));
  // The release evidence must not call this covered.
  expect(bus.surfaceInventory().opaque).toMatchObject([{ channel: 'ws', reason: 'live_updates_open' }]);
});

it('closing it ends the connections that nobody signed in for, and refuses new ones', async ({ onTestFinished }) => {
  const { bus, state, connect } = await station(true, onTestFinished);
  const handler = vi.fn();
  bus.onClientMessage(handler);
  const ws = connect();
  await once(ws, 'open');
  state.open = false;
  expect(bus.broadcast('doorbell', {})).toBe(0);
  ws.send(JSON.stringify({ topic: 'pressure-mat', source: 'mat-relay' }));
  expect((await once(ws, 'close'))[0]).toBe(1008);
  expect(handler).not.toHaveBeenCalled();
  await expect(once(connect(), 'open')).rejects.toThrow(/403/);
  state.open = true;
  await once(connect(), 'open');
  expect(bus.surfaceInventory().opaque).toHaveLength(1);
});

it('each switch keeps the others', () => {
  const root = mkdtempSync(join(tmpdir(), 'live-switch-'));
  const file = join(root, 'system/auth/iam-rollout.yml');
  expect(setLiveMode('status', root)).toBe('on');
  expect(setLiveMode('off', root)).toBe('off');
  expect(readYamlFromPath(file)).toEqual({ enabled: false, live: false });
  setWarningMode('on', root);
  setBrowserPolicy('on', root);
  expect(readYamlFromPath(file)).toEqual({ enabled: true, live: false, warn: true });
  expect(setLiveMode('on', root)).toBe('on');
  expect(readYamlFromPath(file)).toEqual({ enabled: true, live: true, warn: true });
  expect(() => setLiveMode('maybe', root)).toThrow();
});
