import { weeklyDraw } from '../domain/earnings/weeklyDraw.mjs';
export { weeklyDraw, awardContests } from '../domain/earnings/weeklyDraw.mjs';

// Outside approved weekly terms only an explicit selection policy opts in to
// publishing. Pricing and unrelated earning rules continue to resolve live.
export async function drawForWeek({ household, week, rules, store, persist, approved = false }) {
  const saved = await store.read(week);
  const policy = rules.gemLimits?.filter(p => p.from <= week).at(-1)?.draw;
  const custom = policy?.slots !== undefined || policy?.guaranteed || policy?.activityWeights;
  if (!saved && !custom && !approved) return weeklyDraw({ week, rules });
  const record = saved ?? { household, week, draw: weeklyDraw({ week, rules }) };
  const published = !saved && persist ? await store.createOnce(record) : record;
  if (published.household !== household || published.week !== week || !Array.isArray(published.draw)) {
    throw new Error('Invalid stored weekly draw');
  }
  return weeklyDraw({ week, rules, selection: published.draw });
}
