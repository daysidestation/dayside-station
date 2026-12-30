// The search opened for one device (a magnifier on Devices): what that device can take, and the words for what it can't.
import { describe, expect, it } from 'vitest';
import { itemsForPick, leftOutNote, makePick } from './pickFor.js';

const tv = { id: 'den-tv', type: 'shield-tv', name: 'Den TV', content_control: { provider: 'ws' } };
const speaker = { id: 'kitchen-speaker', type: 'speaker', name: 'Kitchen speaker', content_control: { provider: 'ws' } };
const desk = { id: 'desk', type: 'linux-pc', name: 'Desk', content_control: { provider: 'ws' } };
const words = (id, capabilities) => new Map([[`fleet:${id}`, { capabilities }]]);
const PLAYS = { transport: ['play', 'pause'], load: ['queue'], reading: [] };
const SHOWS_PAGES = { transport: [], load: ['display'], reading: ['page'] };

const film = { id: 'plex:1', title: 'A film', type: 'movie' };
const song = { id: 'plex:2', title: 'A song', type: 'track' };
const comic = { id: 'komga:3', title: 'A comic', mediaType: 'document', format: 'readable_paged' };
const camera = { id: 'camera:door', title: 'Front door', type: 'camera' };
const ALL = [film, song, comic, camera];
const ids = (pick) => itemsForPick(ALL, pick).map((item) => item.id);

describe('itemsForPick', () => {
  it('with no pick, everything', () => {
    expect(itemsForPick(ALL, null)).toBe(ALL);
  });
  it('a TV that plays and shows no pages: no comics', () => {
    expect(ids(makePick({ deviceId: 'den-tv' }, { devices: [tv], screens: words('den-tv', PLAYS) }))).toEqual(['plex:1', 'plex:2', 'camera:door']);
  });
  it('a speaker: only things to listen to', () => {
    expect(ids(makePick({ deviceId: 'kitchen-speaker' }, { devices: [speaker] }))).toEqual(['plex:2']);
  });
  it('a device that only shows pages: no films, no music', () => {
    expect(ids(makePick({ deviceId: 'desk' }, { devices: [desk], screens: words('desk', SHOWS_PAGES) }))).toEqual(['komga:3']);
  });
  it('this browser takes everything', () => {
    expect(ids(makePick({ deviceId: 'browser:me' }, { devices: [], localId: 'browser:me' }))).toHaveLength(4);
  });
});

describe('leftOutNote', () => {
  const note = (device, screens) => leftOutNote(makePick({ deviceId: device.id, name: device.name }, { devices: [device], screens }));
  it('names what is left out and why', () => {
    expect(note(tv, words('den-tv', PLAYS))).toBe('Magazines and comics are left out: Den TV can’t show them.');
    expect(note(speaker)).toBe('Only things to listen to: Kitchen speaker has no picture.');
    expect(note(desk, words('desk', SHOWS_PAGES))).toBe('Films and music are left out: Desk can’t play them.');
  });
  it('is empty when nothing is left out', () => {
    expect(note(tv)).toBeNull();
    expect(leftOutNote(null)).toBeNull();
  });
});

describe('makePick', () => {
  it('aims at the device, or here for this browser', () => {
    expect(makePick({ deviceId: 'den-tv' }, { devices: [tv] })).toMatchObject({ deviceId: 'den-tv', name: 'Den TV', targetIds: ['den-tv'], here: false });
    expect(makePick({ deviceId: 'browser:me' }, { devices: [], localId: 'browser:me' })).toMatchObject({ targetIds: [], here: true });
  });
  it('without a device is no pick', () => {
    expect(makePick(null, {})).toBeNull();
    expect(makePick({ deviceId: '' }, {})).toBeNull();
  });
});
