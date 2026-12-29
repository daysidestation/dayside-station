import { expect, it } from 'vitest';
import { applyRosterCommand, createSessionRoster } from './sessionRoster.mjs';

const join = (roster, nickname, deviceId) => applyRosterCommand(roster, { type: 'guest', nickname, deviceId });

it('C02.1: a guest key names a seat in one session, so the same key in another session is somebody else', () => {
  const monday = join(join(createSessionRoster(), 'Alex', 'pad-1'), 'Alex', 'pad-2');
  expect(monday.participants.map(row => row.participant_id)).toEqual(['guest:session-1', 'guest:session-2']);
  const tuesday = join(createSessionRoster(), 'Robin', 'pad-1');
  expect(tuesday.participants[0].participant_id).toBe('guest:session-1');
  // The key alone says nothing: only the roster it came from tells the two apart, and neither changes the other.
  const nameOf = (roster, id) => roster.participants.find(row => row.participant_id === id).display.name;
  expect([nameOf(monday, 'guest:session-1'), nameOf(tuesday, 'guest:session-1')]).toEqual(['Alex', 'Robin']);
  const moved = applyRosterCommand(tuesday, { type: 'transfer', participantId: 'guest:session-1', deviceId: 'pad-9' });
  expect(moved.bindings).toEqual({ 'pad-9': 'guest:session-1' });
  expect(monday.bindings).toEqual({ 'pad-1': 'guest:session-1', 'pad-2': 'guest:session-2' });
});

it('C02.1: a transfer moves only that holder, leaves the earlier roster as it was and gives no role', () => {
  const before = join(join(createSessionRoster(), 'Alex', 'pad-1'), 'Robin', 'pad-2');
  const after = applyRosterCommand(before, { type: 'transfer', participantId: 'guest:session-1', deviceId: 'pad-3' });
  expect(after.bindings).toEqual({ 'pad-2': 'guest:session-2', 'pad-3': 'guest:session-1' });
  expect(before.bindings).toEqual({ 'pad-1': 'guest:session-1', 'pad-2': 'guest:session-2' });
  expect(after.roles).toEqual({});
  // A device somebody else holds is never taken by a transfer.
  expect(applyRosterCommand(after, { type: 'transfer', participantId: 'guest:session-1', deviceId: 'pad-2' })).toBe(after);
});
