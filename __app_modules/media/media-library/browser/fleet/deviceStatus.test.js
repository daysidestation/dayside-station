import { describe, expect, it } from 'vitest';
import { deviceStatus, statusLine } from './deviceStatus.js';

describe('statusLine', () => {
  it('says the state, and the room only when the name does not', () => {
    expect(statusLine({ name: 'Office', room: 'Office', on: true })).toBe('On');
    expect(statusLine({ name: 'Den TV', room: 'Den', on: false })).toBe('Off');
    expect(statusLine({ name: 'Den TV', room: 'Upstairs', on: true })).toBe('On · Upstairs');
  });
  it('says how old an old report is, and what is open', () => {
    expect(statusLine({ name: 'Den TV', heardAgoMs: 360000, known: false })).toBe('Not sure, last heard 6 min ago');
    expect(statusLine({ name: 'Den TV', on: true, app: 'Recipes' })).toBe('In use: Recipes');
  });
  it('a device that answers without a state of its own is on; one that no longer does says since when', () => {
    const of = (ms) => deviceStatus({ id: 'tv' }, { name: 'TV', state: 'unknown', activity: { status: {}, lastContactAt: Date.now() - ms, activities: [] } });
    expect(of(1000)).toMatchObject({ text: 'On', is: 'on' });
    expect(of(20 * 60_000)).toMatchObject({ text: 'Not sure, last heard 20 min ago', is: 'unsure' });
  });
  it('goes by the age the house gives, and by its time only without one', () => {
    const of = (over) => deviceStatus({ id: 'tv' }, { name: 'TV', state: 'unknown', activity: { status: {}, activities: [], ...over } });
    const hour = 3_600_000;
    expect(of({ lastContactAt: Date.now() - 5 * hour, heardAt: Date.now() - 1000 })).toMatchObject({ text: 'On', is: 'on' });
    expect(of({ lastContactAt: Date.now() + 5 * hour, heardAt: Date.now() - 20 * 60_000 })).toMatchObject({ text: 'Not sure, last heard 20 min ago', is: 'unsure' });
  });
  it('names the day once a device has been silent for one', () => {
    const threeDays = 3 * 86_400_000;
    const day = new Date(Date.now() - threeDays).toLocaleDateString([], { weekday: 'long' });
    expect(statusLine({ name: 'Garage TV', heardAgoMs: threeDays, known: false })).toBe(`Not heard from since ${day}`);
  });
  it('tells two devices of one name apart by when they were last heard', () => {
    expect(statusLine({ name: 'A browser', on: true, heardAgoMs: 120000, tellApart: true })).toBe('On · last heard 2 min ago');
  });
});

describe('deviceStatus', () => {
  const line = (state, extra) => deviceStatus({ id: 'den' }, { name: 'Den TV', state, ...extra });
  it.each([
    ['idle', 'On', 'on'], ['off', 'Off', 'off'], ['unknown', 'Not reporting', 'unsure'], ['uncertain', 'Not sure', 'unsure'], ['error', 'Something went wrong', 'on'],
  ])('%s reads "%s"', (state, text, is) => expect(line(state)).toMatchObject({ text, is }));
  it('claims nothing of a device nobody has asked', () => {
    expect(line('unknown', { statesKnown: false })).toMatchObject({ text: 'Not known', is: 'unsure' });
  });
  it('measures how long ago the house heard a device on this page\'s own clock', () => {
    const registered = { online: false, lastSeen: new Date(Date.now() - 60 * 60_000).toISOString(), heardAt: Date.now() - 6 * 60_000 };
    expect(line('unknown', { registered }).text).toBe('Not sure, last heard 6 min ago');
  });
  it('a phone nobody has asked about is not told to open its app', () => {
    expect(deviceStatus({ id: 'phone', type: 'phone' }, { name: 'Phone', state: 'unknown', statesKnown: false }).text).toBe('Not known');
  });
  it('an old report of playback is not said as now', () => {
    const entry = { receivedAt: Date.now() - 60_000, isStale: true };
    expect(line('playing', { entry, now: { kind: 'playing', sure: false } }).text).toBe('Not sure, last heard 1 min ago');
    expect(line('playing', { entry, now: { kind: 'playing', sure: true } }).text).toBe('Playing');
  });
  it('a device that reported off is off, whatever it was doing when last read', () => {
    const activity = { stale: true, lastContactAt: Date.now() - 60_000, activities: [{ id: 'l', schema: 'learning.session', version: 1, primary: true, label: 'Fractions', payload: {} }] };
    for (const state of ['off', 'idle']) {
      expect(line(state, { entry: { offline: true }, activity, now: { kind: 'inUse', sure: false } })).toMatchObject({ text: 'Off', is: 'off' });
    }
  });
  it('an app that is only open is named on the line', () => {
    const activity = { activities: [{ schema: 'app.running', version: 1, label: 'Recipes', primary: true, payload: { appId: 'recipes' } }] };
    expect(line('idle', { activity })).toMatchObject({ text: 'In use: Recipes', is: 'on' });
  });
  it('says the state by itself too, for a list that has the room elsewhere', () => {
    expect(deviceStatus({ id: 'den', location: 'Upstairs' }, { name: 'Den TV', state: 'idle' })).toEqual({ text: 'On · Upstairs', doing: 'On', is: 'on' });
  });
});
