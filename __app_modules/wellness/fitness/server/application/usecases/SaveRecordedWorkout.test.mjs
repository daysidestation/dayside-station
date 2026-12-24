import { expect, it, vi } from 'vitest';
import { SaveRecordedWorkout } from './SaveRecordedWorkout.mjs';

const startedAt = Date.UTC(2026, 11, 22, 22, 0, 0);
const workout = { participantId: 'popeye', title: 'Easy Ride with Popeye', startedAt, endedAt: startedAt + 120_000, heartRate: Array(120).fill(130), cadence: Array(120).fill(80) };
const config = { zones: [{ id: 'cool', min: 0, color: 'blue', rings: 0 }, { id: 'warm', min: 120, color: 'yellow', rings: 2 }] };

function setup({ taken = [], answer = { kind: 'saved' }, loadConfig = () => config } = {}) {
  const sessions = { save: vi.fn(async () => answer), exists: vi.fn(async id => taken.includes(id)) };
  const people = { popeye: { display_name: 'Popeye', apps: { fitness: { heart_rate_zones: { warm: 140 } } } } };
  const useCase = new SaveRecordedWorkout({ sessions, findPerson: id => people[id] ?? null, loadConfig, getTimezone: () => 'America/New_York', householdId: 'home' });
  return { sessions, save: input => useCase.execute(input) };
}

it('saves one finished session through Fitness, with the rider’s own zones', async () => {
  const { sessions, save } = setup();
  expect(await save(workout)).toEqual({ saved: true });
  expect(sessions.save).toHaveBeenCalledTimes(1);
  const [{ sessionData, householdId, userAgent }] = sessions.save.mock.calls[0];
  expect({ householdId, userAgent }).toEqual({ householdId: 'home', userAgent: 'Dayside recording' });
  expect(sessionData).toMatchObject({ sessionId: '20261222170000', finalized: true, participants: { popeye: { display_name: 'Popeye', is_primary: true } }, treasureBox: { totalRings: 0 }, summary: { media: [{ title: 'Easy Ride with Popeye', primary: true }] } });
});

it('never replaces a workout that began in the same second', async () => {
  const { sessions, save } = setup({ taken: ['20261222170000', '20261222170001'] });
  await save(workout);
  expect(sessions.save.mock.calls[0][0].sessionData.sessionId).toBe('20261222170002');
});

it('saves nothing for a stranger, for a take that is too short, or without zones', async () => {
  const { sessions, save } = setup();
  expect(await save({ ...workout, participantId: 'nobody' })).toEqual({ saved: false, reason: 'unknown-person' });
  expect(await save({ ...workout, endedAt: startedAt + 30_000 })).toEqual({ saved: false, reason: 'too-short' });
  const bare = setup({ loadConfig: () => null });
  expect(await bare.save(workout)).toEqual({ saved: false, reason: 'no-zones' });
  expect(sessions.save).not.toHaveBeenCalled();
  expect(bare.sessions.save).not.toHaveBeenCalled();
});

it('says so when Fitness refuses the write', async () => {
  expect(await setup({ answer: { kind: 'forbidden' } }).save(workout)).toEqual({ saved: false, reason: 'forbidden' });
});
