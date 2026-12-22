// What a player chases: one streak to beat at a time. Pure.

/**
 * The streaks above this player, lowest first: their best this week, their
 * best ever, and the week's leader. Equal streaks are one goal, named by the
 * hardest of them. A guest chases the guest best.
 */
export function streakGoals({ player, board, guestBest = null, nameOf = (id) => id }) {
  if (!player) return [];
  if (player.guest) return guestBest ? [{ streak: guestBest, whose: 'the guest best' }] : [];
  const leader = board?.week?.[0] ?? null;
  const byStreak = new Map();
  const add = (streak, whose) => { if (streak > 0) byStreak.set(streak, { streak, whose }); };
  add(board?.weekBest?.streak, 'your best this week');
  add(board?.best?.streak, 'your best ever');
  if (leader && leader.user_id !== player.id) add(leader.streak, `${nameOf(leader.user_id)}’s best this week`);
  return [...byStreak.values()].sort((a, b) => a.streak - b.streak);
}

/** The goal still standing once the round's best streak is `best`, or null when all are beaten. */
export function nextGoal(goals, best = 0) {
  return goals.find((goal) => goal.streak >= best) ?? null;
}

/** The hardest goal beaten by going from `before` to `best`, or null. */
export function goalBeaten(goals, before, best) {
  return goals.filter((goal) => goal.streak >= before && goal.streak < best).at(-1) ?? null;
}

/** The start of the week, Monday 4 am local: the household's school week and day boundary. */
export function startOfWeek(now) {
  const d = new Date(now);
  d.setHours(d.getHours() - 4);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  d.setHours(4, 0, 0, 0);
  return d;
}
