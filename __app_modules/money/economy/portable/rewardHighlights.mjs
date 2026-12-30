/**
 * The few goals and contests worth showing when there is no room for all.
 * Both keep the household's own order among equals.
 */
const ranked = (rows, rankOf, count) => rows.map((row, i) => [row, rankOf(row), i])
  .sort((a, b) => a[1] - b[1] || a[2] - b[2]).slice(0, count).map(([row]) => row);

/** Nearest to done first, then earned, then not started; a goal with nothing to do this week is last. */
export function goalHighlights(goals, count) {
  return ranked(goals, ({ state, progress, target }) => {
    if (state === 'earned') return 1;
    if (state === 'indeterminate' || !Number.isFinite(progress) || !(target > 0)) return 3;
    return progress > 0 ? 1 - Math.min(1, progress / target) : 2;
  }, count);
}

/** The learner's own wins and leads first, then the ones somebody else leads, then the open ones. */
export function contestHighlights(contests, learnerId, count) {
  return ranked(contests, ({ status, holderIds = [], contenderIds = [] }) => {
    const ids = status === 'won' ? holderIds : status === 'pending' ? contenderIds : [];
    return ids.includes(learnerId) ? 0 : ids.length ? 1 : status === 'pending' ? 2 : 3;
  }, count);
}

const AREAS = ['school', 'piano', 'fitness', 'arcade'];
/** Where a goal or contest lives. The first of its `contexts` is its home; the rest are places it also shows. */
export const rewardArea = ({ contexts }) => contexts?.[0] ?? 'school';

/** The rows by home area, in the household's order inside each. An area with nothing in it is left out. */
export function groupByArea(rows) {
  return [...new Set([...AREAS, ...rows.map(rewardArea)])]
    .map(area => ({ area, rows: rows.filter(row => rewardArea(row) === area) })).filter(group => group.rows.length > 0);
}
