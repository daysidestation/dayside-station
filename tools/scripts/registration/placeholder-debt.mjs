/**
 * Entries that wait for data and do not declare their shape yet ("<id> widget" or
 * "<id> launch"). They show the fallback, or draw their own from inside.
 * This list only gets shorter: a new entry must declare a placeholder, and the
 * registration check fails while an entry that has one is still named here.
 */
export const PLACEHOLDER_DEBT = new Set([
  'bank launch',
  'gratitude launch',
  'lesson launch',
  'party-games launch',
  'party-games widget',
  'school launch',
  'school widget',
  'school-lesson widget',
  'school-reading widget',
  'screen-view launch',
  'videocall launch',
  'weekly-review launch',
  'weekly-review widget',
]);
