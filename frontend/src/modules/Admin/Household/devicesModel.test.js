import { describe, expect, it } from 'vitest';
import { boardsLine, commandRefusal, counts, dayMarks, facts, headline, lastUse, resting, screenLine, screenshotSource, sections, useRuns, when } from './devicesModel.js';

const now = new Date(2026, 11, 24, 15, 0).getTime();
const ago = minutes => new Date(now - minutes * 60_000).toISOString();
const device = (id, more = {}) => ({ id, name: id, type: 'shield-tv', place: null, via: null, now: null, usedAt: [], bootedAt: null,
  vitals: {}, sources: [id], ...more, connection: { state: 'connected', lastSeenAt: ago(0), detail: '', ...more.connection },
  software: { state: 'unknown', build: null, ...more.software } });
const missing = minutes => ({ state: 'not-heard', lastSeenAt: ago(minutes) });
const song = { state: 'playing', title: 'Song', image: null, position: 145, duration: 406 };

describe('sections', () => {
  it('puts each device in the first section that fits', () => {
    const got = sections([
      device('tv', { now: song, usedAt: [ago(15)] }), device('office', { usedAt: [ago(300)] }), device('tablet'),
      device('panel', { type: 'display', connection: missing(9000), usedAt: [ago(300)] }),
      device('mat', { type: 'relay' }), device('printer', { type: 'laser-printer', connection: { state: 'unknown' } }),
    ], { now });
    const ids = Object.fromEntries(Object.entries(got).map(([k, rows]) => [k, rows.map(r => r.id ?? r.devices.map(d => d.id).join())]));
    expect(ids).toEqual({ playing: ['tv'], looks: ['panel'], used: ['office'], idle: ['tablet'], boards: ['mat'], other: ['printer'] });
  });

  it('gives one row per cause: a missing hub explains its speakers, and one old build is one row', () => {
    const { looks } = sections([
      device('hub', { type: 'hub', connection: missing(200) }), device('red', { type: 'speaker', via: 'hub', connection: missing(200) }),
      device('a', { software: { state: 'behind' } }), device('b', { software: { state: 'behind' } }),
    ], { now });
    expect(looks.map(l => l.devices.map(d => d.id))).toEqual([['hub'], ['a', 'b']]);
  });

  it('waits an hour before a missing device needs a look, and says so in its own row meanwhile', () => {
    const portal = device('portal', { connection: missing(10) });
    expect(sections([portal], { now }).looks).toEqual([]);
    expect(resting(portal, now)).toBe('Last heard from at 2:50 PM');
  });

  it('narrows to a tab and a search, by name, room or what is on', () => {
    const all = [device('tv', { place: 'Den', now: song }), device('red', { type: 'speaker', place: 'Den' }), device('blue', { type: 'speaker' })];
    const names = options => Object.values(sections(all, { now, ...options })).flat().map(d => d.id);
    expect(names({ tab: 'speaker' })).toEqual(['red', 'blue']);
    expect(names({ search: 'den' })).toEqual(['tv', 'red']);
    expect(names({ search: 'song' })).toEqual(['tv']);
    expect(counts(all)).toEqual({ all: 3, screen: 1, speaker: 2, board: 0, other: 0 });
  });
});

describe('the use bar', () => {
  it('joins neighbouring quarter hours and drops what is over a day old', () => {
    const runs = useRuns([ago(1500), ago(720), ago(705), ago(60)], now);
    expect(runs).toHaveLength(2);
    expect(runs[0].from).toBeCloseTo(0.5);
    expect(runs[0].to - runs[0].from).toBeCloseTo(30 / 1440);
  });
  it('marks the hours in order, and says when use ended', () => {
    expect(dayMarks(now).map(m => m.label)).toEqual(['6 PM', 'Midnight', '6 AM', 'Noon']);
    expect(lastUse([ago(75)], now)).toBe('until about 2:00 PM');
    expect(lastUse([ago(17 * 60)], now)).toBe('until about 10:15 PM yesterday');
    expect(lastUse([ago(5)], now)).toBe('in use a moment ago');
  });
});

it('says times and totals the way a person would', () => {
  expect([when(ago(5), now), when(ago(20 * 60), now), when(new Date(2026, 7, 23, 9).toISOString(), now)])
    .toEqual(['at 2:55 PM', 'yesterday at 7:00 PM', 'on August 23']);
  expect(headline({ playing: [{ now: song }, { now: song }, { now: { ...song, state: 'paused' } }], looks: [1] })).toBe('Two are playing, and one needs a look');
  expect(headline({ playing: [], looks: [] })).toBe('Nothing is playing, and nothing needs a look');
  expect(boardsLine([device('a'), device('b', { connection: { state: 'unknown' } })])).toBe('Two, one not heard from yet');
});

it('does not report a battery that is not there, or repeat a missing device', () => {
  const plugged = device('tv', { vitals: { batteryPercent: 100, charging: true }, software: { state: 'none' } });
  expect(facts(plugged, {}, now)).toEqual([{ label: 'Status', value: 'Connected' }]);
  expect(resting(plugged, now)).toBe('Connected');
  expect(resting(device('phone', { type: 'phone', vitals: { batteryPercent: 40, charging: false } }), now)).toBe('Battery 40%');
  const [row] = sections([device('tab', { connection: { state: 'not-heard', lastSeenAt: null, detail: 'The app did not answer' } })], { now }).looks;
  expect(row).toMatchObject({ text: 'is not answering', note: '' });
});

it('lists only the facts a device has given', () => {
  const rows = facts(device('red', { via: 'hub', software: { state: 'none' }, vitals: { signalDbm: -55, freeMemoryBytes: 2048 } }), { hub: 'Speaker hub' }, now);
  expect(rows).toEqual([{ label: 'Status', value: 'Connected' }, { label: 'Connects through', value: 'Speaker hub' },
    { label: 'Memory', value: '2 KB free' }, { label: 'Wi-Fi', value: 'Strong, -55 dBm' }]);
});

describe('a kiosk lock', () => {
  const kiosk = state => device('hall', { lock: { state, text: 'Its app let go.' } });
  it('needs a look only when it is known to be open or cannot be told', () => {
    const looks = state => sections([kiosk(state)], { now }).looks.map(row => [row.text, row.note]);
    expect(looks('not-locked')).toEqual([['isn\'t fully locked', 'Its app let go.']]);
    expect(looks('cannot-watch')).toHaveLength(1);
    for (const state of ['locked', 'unknown', 'unlocked-on-purpose', 'not-watched']) expect(looks(state)).toEqual([]);
  });
  it('is one of the facts, and absent for anything else', () => {
    const lock = d => facts(d, {}, now).find(fact => fact.label === 'Lock')?.value;
    expect(lock(kiosk('not-locked'))).toBe('Not fully locked. Its app let go.');
    expect(lock(kiosk('locked'))).toBe('Fully locked');
    expect(lock(kiosk('not-watched'))).toBe('Lock not watched');
    expect(lock(device('lamp', { lock: null }))).toBeUndefined();
  });
});

describe('a device with several screens', () => {
  it('says which is the main one and what each is doing', () => {
    expect(screenLine({ role: 'main', power: 'no-picture', connection: 'online' })).toBe('Main screen, no picture');
    expect(screenLine({ role: 'sidecar', power: 'off', connection: 'online' })).toBe('Off');
    expect(screenLine({ role: 'sidecar', power: 'unknown', connection: 'online' })).toBe('');
    expect(screenLine({ role: 'main', power: 'on', connection: 'offline' })).toBe('Main screen, not connected');
    expect(screenLine({ role: null, power: 'on', connection: 'quiet' })).toBe('Not connected');
    expect(screenLine({ role: null, power: 'on', connection: 'unknown' })).toBe('Not heard from yet');
  });

  it('shows only a picture, and says why a command was not done', () => {
    expect(screenshotSource({ type: 'text/html', data: 'AAAA' })).toBeNull();
    expect(screenshotSource(undefined)).toBeNull();
    expect(commandRefusal({ status: 401, body: { error: 'operator_required' } }).text).toBe('Sign in as an administrator to do this.');
    expect(commandRefusal({ status: 409, body: { state: 'offline' } }).inUse).toBeUndefined();
    expect(commandRefusal({ status: 502 }).text).toBe('Station didn\'t answer. Try again in a moment.');
  });
});

describe('a measured temperature', () => {
  it('is shown in whole degrees', () => {
    const device = { id: 'office', connection: { state: 'connected', detail: '' }, software: { state: 'none' }, vitals: { temperatureC: 88.625 } };
    expect(facts(device, {}, new Date()).find(f => f.label === 'Temperature').value).toBe('89 °C');
  });
});
