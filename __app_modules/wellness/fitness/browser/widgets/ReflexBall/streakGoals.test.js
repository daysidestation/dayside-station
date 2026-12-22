import { describe, expect, it } from 'vitest';
import { goalBeaten, nextGoal, startOfWeek, streakGoals } from './streakGoals.js';

const row = (user_id, streak) => ({ user_id, streak });
const me = { id: 'player-a' };
const nameOf = () => 'Player B';

describe('streak goals', () => {
  it('climbs from the week\'s best to the best ever to the week\'s leader', () => {
    const goals = streakGoals({ player: me, nameOf, board: { best: row('player-a', 17), weekBest: row('player-a', 6), week: [row('player-b', 23), row('player-a', 6)] } });
    expect(goals).toEqual([
      { streak: 6, whose: 'your best this week' }, { streak: 17, whose: 'your best ever' }, { streak: 23, whose: 'Player B’s best this week' },
    ]);
    expect(nextGoal(goals).streak).toBe(6);
    expect(nextGoal(goals, 6).streak).toBe(6); // equal is not beaten
    expect(nextGoal(goals, 7).streak).toBe(17);
    expect(nextGoal(goals, 24)).toBeNull();
    expect(goalBeaten(goals, 5, 6)).toBeNull();
    expect(goalBeaten(goals, 6, 7).streak).toBe(6);
    expect(goalBeaten(goals, 7, 8)).toBeNull();
    expect(goalBeaten(goals, 5, 20).streak).toBe(17); // hits the radio lost can jump two goals
  });

  it('equal streaks are one goal; the player leading the week has no one above them', () => {
    expect(streakGoals({ player: me, nameOf, board: { best: row('player-a', 9), weekBest: row('player-a', 9), week: [row('player-a', 9)] } })).toEqual([{ streak: 9, whose: 'your best ever' }]);
  });

  it('no board or no runs is no goal; a guest chases the guest best', () => {
    expect(streakGoals({ player: me, board: null })).toEqual([]);
    expect(streakGoals({ player: { guest: true }, board: { week: [row('player-b', 9)] } })).toEqual([]);
    expect(streakGoals({ player: { guest: true }, guestBest: 5 })).toEqual([{ streak: 5, whose: 'the guest best' }]);
  });

  it('the week turns over on Monday at 4 am', () => {
    const start = (...at) => { const d = startOfWeek(new Date(...at).getTime()); return [d.getMonth() + 1, d.getDate(), d.getHours()]; };
    expect(start(2026, 11, 22, 8)).toEqual([12, 21, 4]);
    expect(start(2026, 11, 21, 3, 59)).toEqual([12, 14, 4]);
    expect(start(2026, 11, 21, 4)).toEqual([12, 21, 4]);
    expect(start(2026, 11, 27, 23)).toEqual([12, 21, 4]);
  });
});
