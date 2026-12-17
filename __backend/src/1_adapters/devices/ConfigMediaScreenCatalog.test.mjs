import { describe, it, expect } from 'vitest';
import { ConfigMediaScreenCatalog, prepositionOf } from './ConfigMediaScreenCatalog.mjs';

const devices = {
  devices: {
    'livingroom-tv': { name: 'Living Room TV', location: 'Living Room', type: 'shield-tv', content_control: { provider: 'dayside-android' },
      device_control: { displays: { tv: { provider: 'homeassistant', on_script: 'script.tv_on' } } },
      volume: { provider: 'homeassistant', entity: 'media_player.living_room_tv' } },
    'office-tv': { name: 'Office TV', type: 'shield-tv', content_control: { provider: 'dayside-android' },
      device_control: { displays: { tv: { provider: 'homeassistant', on_script: 'script.office_tv_on' } } } },
    'garage-tv': { name: 'Garage TV', location: 'Garage', type: 'linux-pc', fleet: {}, remote_controls: ['fullscreen', 'fit', 'eject'] },
    'kitchen-relay': { name: 'Kitchen Relay', type: 'kitchen-relay' },
    'speaker-red': { name: 'Red Headset', location: "Kids' Rooms", type: 'speaker' },
    doorbell: { name: 'Doorbell Camera', type: 'ip-camera' },
    piano: { name: 'Piano', type: 'midi-keyboard' },
    portal: { type: 'android-tablet', content_control: {}, volume: { provider: 'dayside-android', cap: 55 } },
    'piano-tablet': { name: 'Piano Tablet', type: 'android-tablet', content_control: { provider: 'dayside-android' } },
  },
};

describe('ConfigMediaScreenCatalog', () => {
  it('lists devices.yml media surfaces as fleet: screens with name, room and type', () => {
    const catalog = new ConfigMediaScreenCatalog({ configService: { getHouseholdDevices: () => devices } });
    expect(catalog.list()).toEqual([
      // device_control is the TV's power; the homeassistant `volume:` block steps its media_player.
      { id: 'fleet:livingroom-tv', screenId: 'livingroom-tv', name: 'Living Room TV', room: 'Living Room', type: 'shield-tv', wakeable: true, power: 'device', volume: true, controls: ['fit'] },
      // Power alone is not volume.
      { id: 'fleet:office-tv', screenId: 'office-tv', name: 'Office TV', room: null, type: 'shield-tv', wakeable: true, power: 'device', volume: false, controls: ['fit'] },
      { id: 'fleet:garage-tv', screenId: 'garage-tv', name: 'Garage TV', room: 'Garage', type: 'linux-pc', wakeable: false, power: null, volume: false, controls: ['fit', 'fullscreen'] },
      // A speaker's volume is the playback hub's, not this list's.
      { id: 'fleet:speaker-red', screenId: 'speaker-red', name: 'Red Headset', room: "Kids' Rooms", type: 'speaker', wakeable: false, power: null, volume: false, controls: [] },
      // A `volume:` block reads its level back, so it steps.
      { id: 'fleet:portal', screenId: 'portal', name: 'portal', room: null, type: 'android-tablet', wakeable: false, power: null, volume: true, controls: ['fit'] },
      // Its own display: the Dayside Station app wakes the screen before content loads, and turns it off and on.
      { id: 'fleet:piano-tablet', screenId: 'piano-tablet', name: 'Piano Tablet', room: null, type: 'android-tablet', wakeable: true, power: 'screen', volume: false, controls: ['fit'] },
    ]);
  });
  it('carries devices.yml short_name as shortName, and leaves it out when unset or blank', () => {
    const catalog = new ConfigMediaScreenCatalog({ configService: { getHouseholdDevices: () => ({ devices: {
      'yellow-room-tablet': { name: 'Piano Tablet', short_name: ' Piano ', type: 'android-tablet', content_control: { provider: 'dayside-android' } },
      'office-tv': { name: 'Office Screen', type: 'linux-pc', fleet: {} },
      'den-tv': { name: 'Den TV', short_name: '  ', type: 'shield-tv', fleet: {} },
    } }) } });
    const [piano, office, den] = catalog.list();
    expect(piano.shortName).toBe('Piano');
    expect(office).not.toHaveProperty('shortName');
    expect(den).not.toHaveProperty('shortName');
  });
  it('carries devices.yml preposition as in or on: a bare on (YAML true) is on, unset or junk is left out', () => {
    const catalog = new ConfigMediaScreenCatalog({ configService: { getHouseholdDevices: () => ({ devices: {
      'office-tv': { name: 'Office Screen', short_name: 'Office', preposition: 'in', type: 'linux-pc', fleet: {} },
      'yellow-room-tablet': { name: 'Piano Tablet', short_name: 'Piano', preposition: true, type: 'android-tablet', content_control: {} },
      'portal': { name: 'Portal', preposition: ' ON ', type: 'android-tablet', content_control: {} },
      'den-tv': { name: 'Den TV', type: 'shield-tv', fleet: {} },
      'garage-tv': { name: 'Garage TV', preposition: 'under', type: 'linux-pc', fleet: {} },
    } }) } });
    const [office, piano, portal, den, garage] = catalog.list();
    expect(office.preposition).toBe('in');
    expect(piano.preposition).toBe('on');
    expect(portal.preposition).toBe('on');
    expect(den).not.toHaveProperty('preposition');
    expect(garage).not.toHaveProperty('preposition');
  });
  it('prepositionOf reads in, on and YAML true; null otherwise', () => {
    expect(prepositionOf('in')).toBe('in');
    expect(prepositionOf(true)).toBe('on');
    expect(prepositionOf('On')).toBe('on');
    expect(prepositionOf(false)).toBeNull();
    expect(prepositionOf(undefined)).toBeNull();
  });
  it('an unreadable device config is an empty list', () => {
    expect(new ConfigMediaScreenCatalog({ configService: { getHouseholdDevices: () => null } }).list()).toEqual([]);
  });
});
