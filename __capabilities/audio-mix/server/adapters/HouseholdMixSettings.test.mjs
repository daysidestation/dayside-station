import { describe, it, expect } from 'vitest';
import { HouseholdMixSettings } from './HouseholdMixSettings.mjs';

const configService = {
  getHouseholdAppConfig: (hid, app) => (hid === 'h1' && app === 'audio-mix' ? { defaults: { music: 50 } } : null),
  getHouseholdDevices: (hid) => (hid === 'h1' ? {
    devices: {
      'screen-a': { type: 'linux-pc', mix: { defaults: { music: 40 }, locks: ['master'] } },
      'tablet-a': { type: 'android-tablet', volume: { provider: 'x' } },
    },
  } : {}),
};

describe('HouseholdMixSettings', () => {
  const settings = new HouseholdMixSettings({ configService, householdId: 'h1' });

  it('a device in devices.yml is known, with merged settings', () => {
    const { known, settings: s } = settings.forDevice('screen-a');
    expect(known).toBe(true);
    expect(s.defaults.music.level).toBe(40);
    expect(s.locks).toEqual(['master']);
    expect(s.phoneVolume).toBe('master');
    expect(settings.forDevice('tablet-a').settings.phoneVolume).toBe('output');
    expect(settings.forDevice('tablet-a').settings.defaults.music.level).toBe(50);
  });

  it('only a device with a mix block is configured', () => {
    expect(settings.forDevice('screen-a').configured).toBe(true);
    expect(settings.forDevice('tablet-a')).toMatchObject({ known: true, configured: false });
    expect(settings.forDevice('browser:abc').configured).toBe(false);
  });

  it('anything else is unknown', () => {
    expect(settings.forDevice('browser:abc').known).toBe(false);
    expect(settings.forDevice('__proto__').known).toBe(false);
    expect(settings.forDevice('constructor').known).toBe(false);
    expect(settings.forDevice(undefined).known).toBe(false);
  });

  it('mixes a further screen by the settings of its device', () => {
    const own = new HouseholdMixSettings({ householdId: 'h1', configService: { getHouseholdAppConfig: () => null, getHouseholdDevices: () => ({ devices: {} }),
      getScreenPages: () => ({ 'den-desk': { mix: { defaults: { master: 40 } }, pageOf: { device: 'den', screen: 'desk' } } }) } });
    expect(own.forDevice('den-desk')).toMatchObject({ known: true, configured: true });
    expect(own.forDevice('gone').known).toBe(false);
  });
});
