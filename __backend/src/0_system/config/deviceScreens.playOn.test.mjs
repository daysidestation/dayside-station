import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { devicesWithScreens, playOnProblems } from './deviceScreens.mjs';

const den = (play_on, more = {}) => ({ den: {
  device_control: { displays: { big: {} } },
  screens: { wall: { page: 'den', display: 'big', name: 'Wall' }, desk: { page: 'den-desk', name: 'Desk' } }, play_on, ...more } });
const read = (play_on) => devicesWithScreens(den(play_on))[0].playOn;
const keys = (devices) => playOnProblems(devices).map(({ key }) => key);

describe('play_on', () => {
  it('says which screen a send means, for people and for each automatic kind', () => {
    const playOn = { screen: 'wall', automatic: { scheduled: 'desk', ambience: 'current' } };
    expect(read(playOn)).toEqual(playOn);
    expect(playOnProblems(den(playOn))).toEqual([]);
    expect(read({ screen: 'current' })).toEqual({ screen: 'current', automatic: {} });
    expect(read({ automatic: { scan: 'wall' } })).toEqual({ screen: 'current', automatic: { scan: 'wall' } });
  });

  it('is not there without the setting', () => {
    expect(devicesWithScreens(den(undefined))[0]).not.toHaveProperty('playOn');
    expect(playOnProblems(den(undefined))).toEqual([]);
  });

  it.each([
    ['no such screen', { screen: 'roof' }, ['devices.den.play_on.screen']],
    ['the display instead of the screen', { screen: 'big' }, ['devices.den.play_on.screen']],
    ['no such kind', { screen: 'wall', automatic: { doorbell: 'wall' } }, ['devices.den.play_on.automatic.doorbell']],
    ['no such screen for a kind', { screen: 'wall', automatic: { scan: 'roof' } }, ['devices.den.play_on.automatic.scan']],
    ['a word it does not know', { scren: 'wall' }, ['devices.den.play_on.scren']],
    ['a word in place of the settings', 'wall', ['devices.den.play_on']],
    ['nothing', null, ['devices.den.play_on']],
    ['a list of kinds', { screen: 'wall', automatic: ['scan'] }, ['devices.den.play_on.automatic']],
  ])('is reported and left out whole with %s', (_, playOn, expected) => {
    expect(read(playOn)).toBeUndefined();
    expect(keys(den(playOn))).toEqual(expected);
    expect(devicesWithScreens(den(playOn))).toHaveLength(1);
  });

  it('is reported on a device whose screens the station does not switch between', () => {
    expect(keys({ hall: { play_on: { screen: 'current' } } })).toEqual(['devices.hall.play_on']);
    const three = den({ screen: 'wall' });
    three.den.screens.side = { page: 'den-side' };
    expect([keys(three), devicesWithScreens(three)[0].playOn]).toEqual([['devices.den.play_on'], undefined]);
  });

  it('takes a file without devices', () => expect([playOnProblems(undefined), playOnProblems({ hall: null })]).toEqual([[], []]));
});

it('is among the configuration warnings, and the station starts', async () => {
  const { ConfigService, loadConfig, validateConfig } = await import('./index.mjs');
  const root = mkdtempSync(join(tmpdir(), 'play-on-'));
  const put = (name, text) => { mkdirSync(join(root, name, '..'), { recursive: true }); writeFileSync(join(root, name), text); };
  try {
    put('users/member/profile.yml', '{}');
    put('household/household.yml', 'head: member\nusers: [member]');
    put('household/hardware/devices.yml', JSON.stringify({ devices: den({ screen: 'roof' }) }));
    const config = new ConfigService(validateConfig(loadConfig(root), root));
    expect(config.getConfigWarnings()).toEqual([{ app: 'devices', path: 'household/hardware/devices.yml', code: 'config.play_on.invalid',
      key: 'devices.den.play_on.screen', remedy: 'Name one of the device\'s screens, or current.' }]);
    expect(config.getDevicesWithScreens()[0]).toMatchObject({ deviceId: 'den' });
  } finally { rmSync(root, { recursive: true, force: true }); }
});
