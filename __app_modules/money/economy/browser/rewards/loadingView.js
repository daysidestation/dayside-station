// What the collection draws before its first answer: the same panels and rows, with
// nothing readable in them (`data-loading` masks the text). Drawing the real parts is
// what keeps every height in place when the answer lands.

import { metalsOf } from './PearlGoals.jsx';
import { rewardArea } from '../../portable/rewardHighlights.mjs';

// How many rows each view last had, so a second look has the right number at once.
const shapes = new Map();
const keyOf = (context, learnerId) => JSON.stringify([context ?? 'all', Boolean(learnerId)]);
const FIRST = {
  all: { goals: 10, contests: 13,
    goalAreas: [...Array(6).fill('school'), ...Array(3).fill('piano'), 'fitness'], contestAreas: [...Array(6).fill('fitness'), ...Array(7).fill('piano')] },
  fitness: { goals: 1, days: true, contests: 6, standings: 4 },
};

export function rememberShape(context, view) {
  shapes.set(keyOf(context, view.learnerId), {
    room: view.actions?.includes('room.view'),
    learners: view.learners.length,
    goals: view.goals?.length ?? 0,
    days: view.goals?.some(g => g.days) ?? false,
    contests: view.contests.length,
    goalAreas: view.goals?.map(rewardArea),
    contestAreas: view.contests.map(rewardArea),
    standings: view.contests.find(c => c.activity === 'rings')?.standings.length ?? 0,
    metals: metalsOf(view.achievements),
  });
}

const rows = (count, make) => Array.from({ length: count }, (_, i) => make(i));

export function loadingView({ context, learnerId, name }) {
  const { room, learners = 4, goals = 4, days, contests = 6, standings = 4, metals = [], goalAreas = [], contestAreas = [] } =
    shapes.get(keyOf(context, learnerId)) ?? FIRST[context ?? 'all'] ?? {};
  const blank = rows(learners, i => ({ learnerId: `loading-${i}`, name: 'Name', available: 10 }));
  return {
    mode: 'live', week: '2026-01-05', learnerId, actions: room ? ['room.view'] : [],
    learners: learnerId ? [{ learnerId, name: name || learnerId }, ...blank.slice(1)] : blank,
    wallet: { available: 10 }, period: { earned: 10 },
    goals: rows(goals, i => ({ ruleId: `loading-${i}`, contexts: [goalAreas[i] ?? 'school'], label: 'Loading goal', activity: null, state: 'pending',
      progress: 0, target: 1, unit: 'goals', awardedAmount: 0, value: 1, ...(days && { days: [] }) })),
    contests: rows(contests, i => ({ contestId: `loading-${i}`, contexts: [contestAreas[i] ?? 'piano'], label: 'Loading', activity: i ? null : 'rings', stone: 'Loading',
      color: null, value: 1, unit: 'rings', status: 'pending', eligibility: {}, leaderIds: [], holderIds: [], contenderIds: [],
      standings: i ? [] : rows(standings, n => ({ learnerId: `loading-${n}`, value: 0 })) })),
    achievements: { medallions: { bronze: 0, silver: 0, gold: 0, ...Object.fromEntries(metals.map(metal => [metal, 1])) } },
  };
}
