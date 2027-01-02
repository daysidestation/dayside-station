import { expect, it } from 'vitest';
import { PianoConfigProjection } from './PianoConfigProjection.mjs';

it('limits the household display to shared and individual playback settings', () => {
  const projection = new PianoConfigProjection({ configService: {
    getHouseholdAppConfig(id, app) {
      expect([id, app]).toEqual(['home', 'piano']);
      return { bridge_supervisor: { token: 'hidden' }, games: { active: true },
        office: { timing: { clickLeadMs: 2 }, private: true },
        pianos: { first: { keyboard: { startNote: 21 }, link_recovery: { host: 'private' } } } };
    },
    getHouseholdTimezone: id => id === 'home' ? 'UTC' : null,
  } });
  expect(projection.display('home')).toEqual({ householdTimezone: 'UTC', parsed: {
    games: { active: true }, office: { timing: { clickLeadMs: 2 } }, pianos: { first: { keyboard: { startNote: 21 } } },
  } });
});

it('serves an edit to the piano config file without a restart (re-read on each display request)', () => {
  let onDisk = { sheetmusic: { learners: { a: { hands: 'right' } } } };
  let served = onDisk;
  const projection = new PianoConfigProjection({ configService: {
    getHouseholdAppConfig: () => served,
    reloadHouseholdAppConfig: () => { served = onDisk; return onDisk; },
    getHouseholdTimezone: () => 'UTC',
  } });
  expect(projection.display('home').parsed.sheetmusic.learners.a).toEqual({ hands: 'right' });
  onDisk = { sheetmusic: { learners: { a: { hands: 'right', perform: 'guided' } } } };
  expect(projection.display('home').parsed.sheetmusic.learners.a).toEqual({ hands: 'right', perform: 'guided' });
});

it('keeps serving the last good config when the file cannot be re-read', () => {
  const warn = [];
  const projection = new PianoConfigProjection({ configService: {
    getHouseholdAppConfig: () => ({ games: { active: true } }),
    reloadHouseholdAppConfig: () => { throw new Error('bad yaml'); },
    getHouseholdTimezone: () => 'UTC',
  }, logger: { warn: (event, data) => warn.push([event, data]) } });
  expect(projection.display('home').parsed).toEqual({ games: { active: true } });
  expect(warn[0][0]).toBe('piano.config.reload-failed');
});

it('carries the shared-room page\'s own device block, and nothing else about that device', () => {
  const projection = new PianoConfigProjection({ configService: {
    getHouseholdAppConfig: () => ({}), getHouseholdTimezone: () => 'UTC',
    getDeviceConfig: (id, household) => id === 'office-tv' && household === 'home' ? { os_control: { host: 'private', user: 'private' },
      modules: { 'piano-visualizer': { keyboard: { startNote: 28 }, on_open: 'piano_open', on_close: 'piano_close', secret: 'x' } } } : null,
  } });
  expect(projection.display('home').visualizer).toEqual({ keyboard: { startNote: 28 }, on_open: 'piano_open', on_close: 'piano_close' });
  expect(projection.display('other')).not.toHaveProperty('visualizer');
});

it('serves the together screens map with the display settings', () => {
  const projection = new PianoConfigProjection({ configService: {
    getHouseholdAppConfig: () => ({ together: { screens: { 'office-tv': 'Office' } }, bridge_supervisor: { token: 'hidden' } }),
    getHouseholdTimezone: () => 'UTC',
  } });
  expect(projection.display('home').parsed).toEqual({ together: { screens: { 'office-tv': 'Office' } } });
});
