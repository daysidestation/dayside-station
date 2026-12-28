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
  const answer = gateway.sendCommand('den', stop('den'), { timeoutMs: 500 });
  screens.setMain('den~desk');
  ingress.say({ topic: 'device-ack', deviceId: 'den', commandId: 'c1', ok: true });
  expect((await answer).ok).toBe(true);
});

it('tells the outside about the device only, from its main screen', () => {
  ingress.say({ topic: 'device-state', deviceId: 'den-desk', snapshot: { n: 1 } });
  expect(outside).toEqual([]);
  expect(said).toEqual(['device-state:den~desk']);
  screens.setMain('den~desk');
  ingress.say({ topic: 'device-state', deviceId: 'den-desk', snapshot: { n: 2 } });
  ingress.say({ topic: 'device-state', deviceId: 'den', snapshot: { n: 3 } });
  expect(outside).toEqual([['device-state:den', expect.objectContaining({ deviceId: 'den', snapshot: { n: 2 } })]]);
});

it('knows what each page and the device can take', () => {
  const heard = vi.fn();
  gateway.subscribeHandlerActivity(heard);
  ingress.say({ topic: 'command-handler-presence:den', deviceId: 'den', online: true });
  expect(heard.mock.calls.map(([{ deviceId }]) => deviceId)).toEqual(['den~tv', 'den']);
});
