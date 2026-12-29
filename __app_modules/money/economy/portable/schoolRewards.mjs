// One rule per subject lets Admin adjust the price of its program instances.
export function schoolActivities(from) {
  return ['language', 'arts', 'english', 'scripture', 'writing', 'math', 'science', 'civilization'].map(subject => ({
    id: 'activity-' + subject, label: subject[0].toUpperCase() + subject.slice(1) + ' activity',
    kind: 'school-activity', match: { subject }, ...(from ? { effective: { from } } : {}),
    reward: { silver: subject === 'language' ? 2 : 1 },
  }));
}

export const dailySilver = { 'green-day': 3, 'debrief-done': 3, 'pearl-green-week': 10 };

export const goals = [
  ['green-week', 'Green every school day', 'week-met', null, 'school', { silver: 5 }],
  ['debrief', 'Debrief every school day', 'debrief-week', null, 'school', { silver: 5 }],
  ['ring-days', '100 rings on 5 days', 'ring-days', null, 'fitness', { days: 5, min: 100 }],
  ['piano-practice', 'Practice piano on 4 days', 'activity-days', 'piano-practice', 'music', { days: 4 }],
  ['flashcards', 'Flashcards on 4 days', 'activity-days', 'card-goal', 'school', { days: 4 }],
  ['story-time', 'Story time on 4 days', 'activity-days', 'story-read', 'school', { days: 4 }],
  ['books', 'Finish a book', 'milestone', 'book-finished', 'school'],
  ['new-words', 'Master new words', 'milestone', 'cards-mastered', 'school'],
  ['explorer', 'Play 4 different games', 'activity-variety', 'game-variety', 'games', { count: 4 }],
  ['whole-piece', 'Play a whole piece', 'milestone', 'piano-whole-piece', 'music'],
];

// A proposal only. Admin can opt in by adding this dated rule to the ruleset.
export function certificationGoal(from, count = 5) {
  return {
    id: 'pearl-certifications', label: 'New piano certifications', kind: 'activity-variety',
    match: { activity: 'piano-certifications' }, count, effective: { from },
    award: { category: 'certifications', group: 'music' }, reward: { pearls: 1 },
  };
}
