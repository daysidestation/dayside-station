import { beforeEach, expect, it, vi } from 'vitest';
import { DeviceActivityService } from './DeviceActivityService.mjs';
import { DeviceScreens } from './DeviceScreens.mjs';

let now, screens, service;
const report = (id, label) => ({ mode: 'full', deviceId: id, observedAt: now, activities: [{ id: label, schema: 'app.running', version: 1,
  primary: true, label, payload: { appId: label } }] });
const page = id => {
  const token = service.open({ deviceId: screens.addressOf(id), connectionId: id, slot: 'browser', instanceId: 'i-' + id, generation: 1 });
  let revision = 0;
  return label => { now += 1; service.replace(token, ++revision, report(id, label)); };
};
const labels = id => service.current(id).activities.map(({ label }) => label);

beforeEach(() => {
  now = 1000;
  screens = new DeviceScreens({ list: () => [{ deviceId: 'den', screens: [
    { id: 'tv', page: 'den', display: 'tv' }, { id: 'desk', page: 'den-desk', display: null }] }] });
  screens.setMain('den~tv');
  service = new DeviceActivityService({ clock: { now: () => now }, screens, acceptsPublisher: id => id === 'den' });
});

it('keeps a record for each screen, and the device reports its main one', () => {
  page('den')('film'); page('den-desk')('beside');
  expect([labels('den'), labels('den~tv'), labels('den~desk')]).toEqual([['film'], ['film'], ['beside']]);
  expect(service.current('den').deviceId).toBe('den');
  expect(service.knownDeviceIds()).toEqual(['den']);
});

it('stays as it was while something moves, then reports the other screen under a higher number', () => {
  const tv = page('den'), desk = page('den-desk');
  desk('song'); screens.setMain('den~desk');
  const before = service.revision('den');
  const heard = vi.fn(); service.subscribe(heard);
  service.freeze('den');
  desk('home'); tv('song');
  expect([labels('den'), service.revision('den')]).toEqual([['song'], before]);
  expect(heard).not.toHaveBeenCalledWith('den');
  screens.setMain('den~tv');
  service.thaw('den');
  expect(labels('den')).toEqual(['song']);
  expect(service.revision('den')).toBeGreaterThan(before);
  expect(heard).toHaveBeenCalledWith('den');
});

it('tells who waits on the device about its main screen only', () => {
  const tv = page('den'), desk = page('den-desk');
  const heard = vi.fn(); service.subscribe(heard);
  desk('beside');
  expect(heard).not.toHaveBeenCalledWith('den');
  tv('film');
  expect(heard).toHaveBeenCalledWith('den');
});
