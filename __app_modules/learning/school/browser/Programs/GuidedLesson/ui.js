// The screen's words come from the server's copy map (application/guidedLesson/
// copy.mjs), sent in every view as `view.ui`; a course may change any of them.
// This file holds no wording: only the lookup and the {placeholder} fill.
const fill = (line, values = {}) =>
  String(line ?? '').replace(/\{(\w+)\}/g, (whole, key) => (values[key] === undefined ? whole : String(values[key])));

/** `say('screen', 'skip')`, or with values: `say('screen', 'pageMark', { count: 2 })`. */
export const wordsOf = (view) => (section, key, values) => fill(view?.ui?.[section]?.[key], values);
