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
      return { ok: true };
    }),
    adoptSnapshot: vi.fn(async (id, _command, snapshot) => { sessions.calls.push('adopt ' + id); if (sessions.accept) snapshots[id] = snapshot; return { ok: sessions.accept }; }) };
  readPower = vi.fn(async () => ({ tv: power }));
  pairs = make();
});
const make = (listed = [{ tv: 'den-tv', monitor: 'den-desk', display: 'tv' }]) => new ScreenPairService({ pairs: () => listed, readPower,
  readReport: () => ({ online, report: { displays: [{ id: 'tv', connected }] } }), activitiesOf: id => activities[id] ?? [], sessions,
  onLead: (id, { lead }) => told.push([id, lead]), scheduler: {}, clock: { now: () => now } });
const after = async (ms) => { now += ms; await pairs.tick(); };
const lead = () => ['den-tv', 'den-desk'].find(id => pairs.answer(id).lead) ?? null;
const settle = async (value) => { power = value; await after(3000); await after(4000); };

it('says nothing about a screen outside a pair, and reads nothing without one', async () => {
  expect(pairs.answer('gym')).toBeNull();
  expect(pairs.answer('den-tv')).toEqual({ tv: true, lead: null, other: 'den-desk', displays: [], companion: null });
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
  power = 'on'; await after(3000);
  expect(lead()).toBe('den-desk'); // it waits for the TV to settle
  await after(4000);
  expect(sessions.calls).toEqual(['pause den-desk', 'adopt den-tv', 'stop den-desk']);
  expect(sessions.snapshots).toEqual({ 'den-tv': { ...film, position: 61.5 } });
  const [, moveId] = sessions.adoptSnapshot.mock.calls[0];
  expect(sessions.transport.mock.calls.map(([, { move }]) => move.moveId)).toEqual([moveId, moveId]);
});

it('leaves a paused item paused', async () => {
  await after(0);
  sessions.snapshots['den-desk'] = { ...film, state: 'paused' };
  await settle('on');
  expect(sessions.calls).toEqual(['adopt den-tv', 'stop den-desk']);
  expect(sessions.adoptSnapshot.mock.calls[0][3]).toEqual({ autoplay: false });
});

it('gives the charge back when the TV does not take it, and does not keep trying', async () => {
  await after(0);
  sessions.snapshots['den-desk'] = film;
  sessions.accept = false;
  await settle('on');
  await after(3000);
  expect(lead()).toBe('den-desk');
  expect(sessions.calls).toEqual(['pause den-desk', 'adopt den-tv']);
  expect(sessions.snapshots['den-desk'].state).toBe('paused');
  sessions.accept = true;
  await settle('off'); await settle('on');
  expect(lead()).toBe('den-tv');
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
