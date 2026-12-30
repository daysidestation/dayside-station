// Stable keys are persisted on goals. Settings are shared between the editor
// and plan authoring. Each source keeps ownership of its records and totals.
export const GOAL_SOURCES = Object.freeze({
  plan: { label: 'Goal progress', kind: 'progress' },
  manual: { label: 'Manual check-in', kind: 'check-in' },
  exercise: {
    label: 'Exercise minutes · Health', kind: 'target', unit: 'min', max: 1440,
    suggest: /\b(exercise|workouts?|walking|running|cycling|swimming)\b/i,
  },
  entropy: {
    label: 'Existing reminder · Entropy', kind: 'reference', item: 'Reminder',
    hint: 'Uses the existing reminder’s status. Green counts as met.',
  },
  school: {
    label: 'Materials · School', kind: 'reference', item: 'Material',
    hint: 'Follows completed units in School.',
  },
});
