import { staysHere } from '#shared-contracts/device-activity/moving.mjs';
import { beforeEach, expect, it, vi } from 'vitest';
import { ScreenPairService } from './ScreenPairService.mjs';

const film = { sessionId: 's', state: 'playing', position: 60, currentItem: { contentId: 'plex:1' }, queue: { items: [] } };
let now, power, connected, online, activities, sessions, told, pairs, readPower;

beforeEach(() => {
  now = 0; power = 'off'; connected = true; online = true; activities = {}; told = [];
  const snapshots = {};
  sessions = { snapshots, calls: [], accept: true,
    getSnapshot: id => (snapshots[id] ? { online: true, snapshot: snapshots[id] } : null),
    transport: vi.fn(async (id, { action }) => {
      sessions.calls.push(action + ' ' + id);
      if (action === 'pause') snapshots[id] = { ...snapshots[id], state: 'paused', position: 61.5 };
      if (action === 'stop') delete snapshots[id];
      if (action === 'play') snapshots[id] = { ...snapshots[id], state: 'playing' };
      return { ok: true };
    }),
    queue: vi.fn(async (id, _command, { op }) => { sessions.calls.push(op + ' ' + id); return { ok: true }; }),
    adoptSnapshot: vi.fn(async (id, _command, snapshot) => { sessions.calls.push('adopt ' + id); if (sessions.accept) snapshots[id] = snapshot; return { ok: sessions.accept }; }) };
  readPower = vi.fn(async () => ({ tv: power }));
  pairs = make();
});
const make = (listed = [{ tv: 'den-tv', monitor: 'den-desk', display: 'tv' }], onLead = (id, view) => told.push([id, main(view) === id])) => new ScreenPairService({ pairs: () => listed, readPower,
  readReport: () => ({ online, report: { displays: [{ id: 'tv', connected }] } }), activitiesOf: id => activities[id] ?? [], sessions,
  onLead, scheduler: {}, clock: { now: () => now } });
const main = ({ screens }) => screens.find(screen => screen.role === 'main')?.page;
const after = async (ms) => { now += ms; await pairs.tick(); };
const lead = () => ['den-tv', 'den-desk'].find(id => pairs.answer(id).lead) ?? null;
const settle = async (value) => { power = value; await after(3000); await after(4000); };

it('says nothing about a screen outside a pair, and reads nothing without one', async () => {
  expect(pairs.answer('gym')).toBeNull();
  expect(pairs.view('gym')).toEqual({ screens: [], ready: true });
  expect(pairs.view('den-desk')).toMatchObject({ ready: false, screens: [{ page: 'den-tv', role: null }, { page: 'den-desk', role: null }] });
  expect(pairs.answer('den-tv')).toEqual({ tv: true, lead: null, other: 'den-desk', displays: [], epoch: expect.any(String), revision: 0, ready: false });
  online = false;
  await after(3000);
  pairs = make([]);
  await after(3000);
  expect(readPower).not.toHaveBeenCalled();
});

it('follows the TV once it has settled, and tells both screens', async () => {
  await after(0);
  expect(lead()).toBe('den-desk');
  expect([pairs.answer('den-tv').tv, pairs.answer('den-desk').tv]).toEqual([true, false]);
  power = 'on';
  await after(3000);
  expect(told.slice(-2)).toEqual([['den-tv', true], ['den-desk', false]]);
  power = 'off'; await after(3000); power = 'on'; await after(3000); await after(4000);
  expect(lead()).toBe('den-tv');
  connected = false;
  await after(3000); await after(4000);
  expect([lead(), pairs.displays('den-tv')]).toEqual(['den-desk', [{ id: 'tv', state: 'no-picture' }]]);
});

it('keeps the charge while the TV cannot be read', async () => {
  await settle('on');
  readPower.mockRejectedValue(new Error('away'));
  for (let i = 0; i < 2; i++) await after(3000);
  expect(pairs.displays('den-tv')[0].state).toBe('on');
  for (let i = 0; i < 5; i++) await after(3000);
  expect([pairs.displays('den-tv')[0].state, lead()]).toEqual(['unknown', 'den-tv']);
});

it('takes what is playing along, from where it stopped', async () => {
  await after(0);
  sessions.snapshots['den-desk'] = film;
  power = 'on'; await after(3000); // the first look that sees it on
  expect(sessions.calls).toEqual(['pause den-desk', 'adopt den-tv', 'stop den-desk', 'clear den-desk']);
  expect(sessions.snapshots).toEqual({ 'den-tv': { ...film, position: 61.5 } });
  const [, moveId] = sessions.adoptSnapshot.mock.calls[0];
  expect(sessions.transport.mock.calls.map(([, { move }]) => move.moveId)).toEqual([moveId, moveId]);
});

it('leaves a paused item paused', async () => {
  await after(0);
  sessions.snapshots['den-desk'] = { ...film, state: 'paused' };
  await settle('on');
  expect(sessions.calls).toEqual(['adopt den-tv', 'stop den-desk', 'clear den-desk']);
  expect(sessions.adoptSnapshot.mock.calls[0][3]).toEqual({ autoplay: false });
});

it('gives the charge back when the TV does not take it, goes on playing there, and does not keep trying', async () => {
  await after(0);
  sessions.snapshots['den-desk'] = film;
  sessions.accept = false;
  await settle('on');
  await after(3000);
  expect(lead()).toBe('den-desk');
  expect(sessions.calls).toEqual(['pause den-desk', 'adopt den-tv', 'stop den-tv', 'play den-desk']);
  expect(sessions.snapshots['den-desk'].state).toBe('playing');
  // Only the screen that is left goes home, so the TV's stop does not name the move.
  expect(sessions.transport.mock.calls.filter(([id]) => id === 'den-tv').map(([, { action, move }]) => [action, move])).toEqual([['stop', undefined]]);
  sessions.accept = true;
  await settle('off'); await settle('on');
  expect(lead()).toBe('den-tv');
});

it.each([
  ['nothing', undefined], ['something else', { ...film, currentItem: { contentId: 'plex:2' } }],
])('lets the TV take charge once the monitor has %s in place of what the TV refused', async (_what, next) => {
  await after(0);
  sessions.snapshots['den-desk'] = film;
  sessions.accept = false;
  await settle('on');
  expect(lead()).toBe('den-desk');
  sessions.accept = true;
  sessions.snapshots['den-desk'] = next;
  await after(3000);
  expect(lead()).toBe('den-tv');
});

it('leaves a paused item paused on the monitor when the TV does not take it', async () => {
  await after(0);
  sessions.snapshots['den-desk'] = { ...film, state: 'paused' };
  sessions.accept = false;
  await settle('on');
  // The TV may have opened an empty player to take it.
  expect(sessions.calls).toEqual(['adopt den-tv', 'stop den-tv']);
  expect(sessions.snapshots['den-desk'].state).toBe('paused');
});

it('stays with the monitor when the TV is off, even if the move there fails', async () => {
  await settle('on');
  sessions.snapshots['den-tv'] = film;
  sessions.accept = false;
  await settle('off');
  expect(lead()).toBe('den-desk');
  expect(sessions.snapshots['den-tv'].state).toBe('paused');
});

it('waits for a lesson on the monitor to end', async () => {
  await after(0);
  activities['den-desk'] = [{ id: 'p', schema: 'piano.practice', payload: { exercise: 'x' }, contexts: [staysHere('p')] }];
  await settle('on');
  expect(lead()).toBe('den-desk');
  activities = {};
  await after(3000);
  expect(lead()).toBe('den-tv');
});

// Published by PianoVisualizer's Sheet Music entry and the active ScorePlayer.
const office = { id: 'app', schema: 'app.running', foreground: true, payload: { appId: 'piano', mode: 'office-learn' } };
const drill = { id: 'drill', parentId: 'app', schema: 'piano.practice', focused: true,
  payload: { instrument: 'Piano', exercise: 'score', performing: true }, contexts: [staysHere('drill')] };
const recording = { id: 'record', schema: 'piano.studio', payload: { recording: true }, contexts: [staysHere('record')] };

async function leadAt(entries, elapsed) {
  await after(0);
  activities['den-desk'] = entries;
  power = 'on';
  await after(0);
  await after(elapsed);
  return lead();
}

it('learnHeld', async () => {
  expect(await leadAt([office, drill], 3999)).toBe('den-desk');
});

it('transfer', async () => {
  sessions.snapshots['den-desk'] = film;
  sessions.accept = false;
  expect(await leadAt([office, drill], 4000)).toBe('den-tv');
  activities = { 'den-tv': [office, drill] };
  sessions.snapshots['den-tv'] = film;
  connected = false;
  await after(0);
  await after(4000);
  expect(lead()).toBe('den-desk');
  expect(sessions.calls).toEqual([]);
});

it('otherHold', async () => {
  expect(await leadAt([office, drill, recording], 4000)).toBe('den-desk');
});

it('does not exempt the tablet or a different app instance', async () => {
  const tablet = { ...office, id: 'tablet', payload: { appId: 'piano', mode: 'sheetmusic' } };
  expect(await leadAt([office, tablet, { ...drill, parentId: tablet.id }], 4000)).toBe('den-desk');
});

it('unknown', async () => {
  power = null;
  await after(0);
  expect(pairs.answer('den-tv')).toMatchObject({ ready: false, lead: null });
  await settle('on');
  const initial = pairs.answer('den-tv');
  await settle(null);
  expect(pairs.answer('den-tv')).toMatchObject({ ready: true, lead: true, epoch: initial.epoch });
  expect(pairs.answer('den-tv').revision).toBeGreaterThan(initial.revision);
});

it('versions ownership changes and film rollback for both screens', async () => {
  const updates = [];
  pairs = make(undefined, (id, answer) => updates.push({ id, ...answer }));
  await after(0);
  sessions.snapshots['den-desk'] = film;
  sessions.accept = false;
  await settle('on');
  const tv = updates.filter(e => e.id === 'den-tv');
  const monitor = updates.filter(e => e.id === 'den-desk');
  expect(tv.slice(-2).map(e => main(e) === 'den-tv')).toEqual([true, false]);
  tv.forEach(({ revision, epoch }, i) => {
    expect(revision).toBeGreaterThan(tv[i - 1]?.revision ?? 0);
    expect(monitor[i]).toMatchObject({ revision, epoch });
  });
  expect(tv.at(-1).revision).toBe(pairs.answer('den-tv').revision);
});

it('does not let an earlier failed film move pin the Learn picker', async () => {
  sessions.snapshots['den-desk'] = film;
  sessions.accept = false;
  expect(await leadAt([], 4000)).toBe('den-desk');
  activities['den-desk'] = [office];
  await after(3000);
  expect(lead()).toBe('den-tv');
  expect(sessions.calls).toEqual(['pause den-desk', 'adopt den-tv', 'stop den-tv', 'play den-desk']);
});
