import { describe, expect, it } from 'vitest';
import { devicesWithScreens, screenPages } from './deviceScreens.mjs';

const den = screens => ({ name: 'Den', plex: { id: 1 }, screen_reads: ['x'], content_control: { provider: 'websocket', topic: 'den-old' },
  device_control: { displays: { tv: {} } }, screens });
const both = { tv: { page: 'den', display: 'tv', name: 'TV' }, desk: { page: 'den-desk' } };

describe('a device with several screens', () => {
  it('lists its screens in order', () => {
    expect(devicesWithScreens({ den: den(both), hall: {} })).toEqual([{ deviceId: 'den', screens: [
      { id: 'tv', name: 'TV', page: 'den', display: 'tv' }, { id: 'desk', name: 'desk', page: 'den-desk', display: null }] }]);
  });

  it('gives the second page its device\'s settings, without what is the device\'s own', () => {
    expect(screenPages({ den: den(both) })).toEqual({ 'den-desk': { name: 'Den', label: 'Den desk', screen_reads: ['x'],
      content_control: { provider: 'websocket', topic: 'den-desk' }, pageOf: { device: 'den', screen: 'desk' } } });
  });

  it.each([
    ['one screen', { tv: { page: 'den' } }],
    ['a first page that is not the device', { desk: { page: 'den-desk' }, tv: { page: 'den' } }],
    ['a page that is a device too', { tv: { page: 'den' }, desk: { page: 'hall' } }],
    ['a page used twice', { tv: { page: 'den' }, desk: { page: 'den' } }],
    ['no page', { tv: { page: 'den' }, desk: {} }],
    ['a display it does not have', { tv: { page: 'den', display: 'gone' }, desk: { page: 'den-desk' } }],
    ['a list', [{ page: 'den' }, { page: 'den-desk' }]],
  ])('is a single screen with %s', (_, screens) => {
    expect(screenPages({ den: den(screens), hall: {} })).toEqual({});
  });

  it('takes a file without devices', () => {
    expect(devicesWithScreens(undefined)).toEqual([]);
    expect(screenPages(null)).toEqual({});
  });
});

it('finds a page by its id, and lists only the device', async () => {
  const { ConfigService } = await import('./ConfigService.mjs');
  const config = new ConfigService({ system: { defaultHouseholdId: 'home' }, households: { home: { devices: { devices: { den: den(both) } } } } });
  expect(config.getDeviceConfig('den-desk', 'home').pageOf).toEqual({ device: 'den', screen: 'desk' });
  expect(config.getDeviceConfig('gone', 'home')).toBeNull();
  expect(Object.keys(config.getHouseholdDevices('home').devices)).toEqual(['den']);
  expect(Object.keys(config.getDevicePages('home').devices)).toEqual(['den', 'den-desk']);
  expect(config.getDevicesWithScreens('home')).toHaveLength(1);
});
