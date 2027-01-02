// What Play, the header, Move to and the fling list say of the device a play goes to, before the press.
import { describe, expect, it } from 'vitest';
import { canonicalFleetEntries } from './browserLiveness.js';
import { reportingLabel, reportingNote } from './reportingLabel.js';

const MINUTE = 60_000;
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const playing = (ms, over) => ({ snapshot: { state: 'playing', currentItem: { contentId: 'plex:1', title: 'Bluey' } }, receivedAt: ago(ms), ...over });
const idle = (ms, over) => ({ snapshot: { state: 'idle' }, receivedAt: ago(ms), ...over });
const late = (ms) => ({ isStale: ms >= 25_000 });
const lesson = { id: 'l', schema: 'learning.session', version: 1, label: 'Fractions', primary: true, payload: {} };
const read = (ms, more) => ({ version: 1, revision: 2, status: {}, lastContactAt: Date.now() - ms, activities: [], ...more });
const phone = { type: 'phone', content_control: {} };

function fleetOf({ entry = null, registered = {}, activity = null, like = {}, ...more }) {
  const byId = new Map([['fleet:den-tv', { id: 'fleet:den-tv', ...registered }]]);
  const bySource = new Map(entry ? [['den-tv', entry]] : []);
  const entries = canonicalFleetEntries(bySource, byId);
  const state = entries.get('den-tv')?.displayState ?? 'unknown';
  const device = { id: 'den-tv', name: 'Den TV', type: 'shield-tv', content_control: { provider: 'dayside-android' }, state, displayState: state, ...like };
  return {
    devices: [device], entries, registry: { byId }, statesKnown: true, connection: 'connected',
    store: { getAll: () => bySource, getEntry: (id) => entries.get(id) ?? null },
    activities: new Map(activity ? [['den-tv', activity]] : []), ...more,
  };
}
const said = (house) => reportingNote(fleetOf(house), ['den-tv']);

describe('what a play says of the device it goes to', () => {
  it.each([
    ['plays, and is 30 s late', { entry: playing(30_000, late(30_000)) }, null],
    ['is paused, and 100 s late', { entry: { ...playing(100_000, late(100_000)), snapshot: { state: 'paused' } } }, null],
    ['has said nothing for two minutes', { entry: playing(2 * MINUTE, late(2 * MINUTE)) }, 'Not reporting'],
    ['was never heard', {}, 'Not reporting'],
    ['is online by the house list', { registered: { online: true } }, null],
    ['said it is off', { entry: idle(5_000, { offline: true }) }, null],
    ['is a phone, 30 s late', { like: phone, entry: idle(30_000, late(30_000)) }, null],
    ['is a phone with the app closed (nothing can be sent to it)', { like: phone }, null],
    ['answers a read, though it reports no state', { activity: read(5_000) }, null],
    ['answered no read for a while, whatever an older list says', { activity: read(6 * MINUTE), registered: { online: true } }, 'Not reporting'],
  ])('one that %s', (_, house, words) => expect(said(house)).toBe(words));

  it('a read of its activities that was lost or refused changes none of it', () => {
    for (const house of [{ entry: idle(5_000) }, { entry: playing(30_000, late(30_000)) }, { registered: { online: true } }]) {
      expect(said({ ...house, activity: read(5_000, { activities: [lesson] }) })).toBeNull();
      expect(said({ ...house, activity: read(5_000, { activities: [lesson], stale: true }) })).toBeNull();
      expect(said(house)).toBeNull();
    }
    expect(said({ activity: read(5_000, { stale: true }) })).toBeNull();
  });

  it('says nothing before the devices have answered, or when this page lost the house', () => {
    expect(said({ statesKnown: false })).toBeNull();
    expect(said({ connection: 'lost' })).toBeNull();
  });

  it('counts the silent ones of several, and adds the note to a label', () => {
    const fleet = fleetOf({});
    fleet.devices.push({ id: 'office', name: 'Office', type: 'shield-tv', state: 'idle', displayState: 'idle' });
    expect(reportingNote(fleet, ['den-tv', 'office'])).toBe('1 not reporting');
    expect(reportingLabel('Play on Den TV', fleet, ['den-tv'])).toBe('Play on Den TV · Not reporting');
  });
});
