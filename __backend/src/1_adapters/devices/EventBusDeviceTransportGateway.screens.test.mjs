import { beforeEach, expect, it, vi } from 'vitest';
import { EventBusDeviceTransportGateway } from './EventBusDeviceTransportGateway.mjs';
import { DeviceScreens } from '#apps/devices/services/DeviceScreens.mjs';
import { ClientIngressService } from '#apps/eventbus/ClientIngressService.mjs';
import { EventBusClientIngressAdapter } from '#adapters/eventbus/EventBusClientIngressAdapter.mjs';

let screens, outside, said, gateway, ingress;
beforeEach(() => {
  outside = []; said = [];
  const patterns = new Set(), clients = new Set();
  const publish = (topic, payload) => { said.push(topic); for (const [match, fn] of [...patterns]) if (match(topic)) fn(payload, topic); };
  const bus = { publish, broadcast: (topic, payload) => { outside.push([topic, payload]); publish(topic, payload); },
    subscribePattern: (match, fn) => { const row = [match, fn]; patterns.add(row); return () => patterns.delete(row); },
    onClientMessage: fn => { clients.add(fn); return () => clients.delete(fn); } };
  screens = new DeviceScreens({ list: () => [{ deviceId: 'den', screens: [
    { id: 'tv', page: 'den', display: 'tv' }, { id: 'desk', page: 'den-desk', display: null }] }] });
  gateway = new EventBusDeviceTransportGateway({ eventBus: bus, screens });
  ingress = new ClientIngressService({ heardAs: id => screens.heardAs(id),
    publications: new EventBusClientIngressAdapter({ eventBus: bus, isInside: id => screens.isInside(id) }) });
  ingress.say = message => { for (const fn of clients) fn('c', message); ingress.handle('c', message); };
});
const stop = target => gateway.buildCommand({ targetDevice: target, command: 'transport', commandId: 'c1', params: { action: 'stop' } });

it('sends one command to one page, and takes the answer of that page only', async () => {
  screens.setMain('den~desk');
  const answer = gateway.sendCommand('den', stop('den'), { timeoutMs: 500 });
  expect(outside).toEqual([['screen:den-desk', expect.objectContaining({ targetDevice: 'den-desk', commandId: 'c1' })]]);
  ingress.say({ topic: 'device-ack', deviceId: 'den', commandId: 'c1', ok: false });
  ingress.say({ topic: 'device-ack', deviceId: 'den-desk', commandId: 'c1', ok: true });
  expect(await answer).toMatchObject({ ok: true, commandId: 'c1' });
});

it('still hears the page that was asked when the main screen changes meanwhile', async () => {
  screens.setMain('den~tv');
  const answer = gateway.sendCommand('den', stop('den'), { timeoutMs: 500 });
  screens.setMain('den~desk');
  ingress.say({ topic: 'device-ack', deviceId: 'den', commandId: 'c1', ok: true });
  expect((await answer).ok).toBe(true);
});

it('tells the outside about the device only, from its main screen', () => {
  screens.setMain('den~tv');
  ingress.say({ topic: 'device-state', deviceId: 'den-desk', snapshot: { n: 1 } });
  expect(outside).toEqual([]);
  expect(said).toEqual(['device-state:den~desk']);
  screens.setMain('den~desk');
  ingress.say({ topic: 'device-state', deviceId: 'den-desk', snapshot: { n: 2 } });
  ingress.say({ topic: 'device-state', deviceId: 'den', snapshot: { n: 3 } });
  expect(outside).toEqual([['device-state:den', expect.objectContaining({ deviceId: 'den', snapshot: { n: 2 } })]]);
});

it('knows what each page and the device can take', () => {
  screens.setMain('den~tv');
  const heard = vi.fn();
  gateway.subscribeHandlerActivity(heard);
  ingress.say({ topic: 'command-handler-presence:den', deviceId: 'den', online: true });
  expect(heard.mock.calls.map(([{ deviceId }]) => deviceId)).toEqual(['den~tv', 'den']);
});

it('holds a command back while the screens change places, then sends it to the new one', async () => {
  screens.setMain('den~desk');
  screens.hold('den');
  const answer = gateway.sendCommand('den', stop('den'), { timeoutMs: 500 });
  expect(outside).toEqual([]);
  screens.setMain('den~tv'); screens.release('den');
  await Promise.resolve(); await Promise.resolve();
  expect(outside.map(([topic]) => topic)).toEqual(['screen:den']);
  ingress.say({ topic: 'device-ack', deviceId: 'den', commandId: 'c1', ok: true });
  expect((await answer).ok).toBe(true);
});

it('does not send a held command after its time is up', async () => {
  screens.hold('den');
  expect((await gateway.sendCommand('den', stop('den'), { timeoutMs: 5 })).ok).toBe(false);
  screens.release('den');
  await new Promise(resolve => { setTimeout(resolve, 5); });
  expect(outside).toEqual([]);
});

it('uses the screen nobody has to switch on until the station has said', () => {
  expect(screens.pageOf('den')).toBe('den-desk');
});

it('takes the page id of a further screen, used by somebody else, for the device', () => {
  screens.setMain('den~tv');
  gateway.publishScreenCommand('den-desk', stop('den-desk'));
  expect(outside.map(([topic]) => topic)).toEqual(['screen:den']);
});

it('gives a receipt the monitor signed the name the sender knows', async () => {
  screens.setMain('den~desk');
  const owner = { ownerInstanceId: 'o1', playbackRevision: 1, queueRevision: 1, sessionId: 's1', contentId: 'film:1', queueItemId: 'q1' };
  const command = gateway.buildCommand({ targetDevice: 'den', command: 'handoff', commandId: 'h1', params: { version: 1, transferId: 't1', op: 'status' } });
  const answer = gateway.sendCommand('den', command, { timeoutMs: 500 });
  ingress.say({ topic: 'device-ack', deviceId: 'den-desk', commandId: 'h1', ok: true, handoff: { transferId: 't1', phase: 'started', receipt: {
    transferId: 't1', phase: 'started', destination: { kind: 'device', id: 'den-desk', ownerInstanceId: 'o1' }, identity: owner,
    snapshotFingerprint: 'f', actualPosition: 1, liveEdge: false, receiptId: 'r1' } } });
  expect((await answer).handoff?.receipt.destination.id).toBe('den');
  const told = outside.find(([topic]) => topic === 'device-ack:den')[1];
  expect([told.deviceId, told.handoff.receipt.destination.id]).toEqual(['den', 'den']);
});

it('tells a listener about devices, and about each screen only when asked', () => {
  screens.setMain('den~desk');
  const devices = [], all = [];
  gateway.subscribeDeviceStates(({ deviceId }) => devices.push(deviceId));
  gateway.subscribeDeviceStates(({ deviceId }) => all.push(deviceId), { everyScreen: true });
  ingress.say({ topic: 'device-state', deviceId: 'den-desk', snapshot: null, ts: 't' });
  expect(devices).toEqual(['den']);
  expect(all).toEqual(['den~desk', 'den']);
});

it('counts what the main screen shows for the device', () => {
  screens.setMain('den~desk');
  const heard = [];
  gateway.subscribeScreenPresence(presence => heard.push(presence.countsFor));
  ingress.say({ type: 'screen.presence', deviceId: 'den-desk', active: true, playing: true });
  expect(heard).toEqual([['den~desk', 'den']]);
});
