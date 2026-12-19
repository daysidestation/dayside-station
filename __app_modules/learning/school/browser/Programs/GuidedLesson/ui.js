// The screen's words come from the server's copy map (application/guidedLesson/
// copy.mjs), sent in every view as `view.ui`; a course may change any of them.
// The only wording held here is what shows before the first view arrives,
// when there is no course copy yet. A key with no wording at all shows as
// `section.key`, visibly, and logs a warning: never an empty string.
import getLogger from "../../../../../../frontend/src/lib/logging/Logger.js";

/** Built-in English for the lines shown before a view (no course copy yet). */
export const BEFORE_VIEW = Object.freeze({
  screen: Object.freeze({
    opening: 'Opening lesson…',
    connectFailed: 'We couldn’t connect.',
    tryAgain: 'Try again',
    saveExit: 'Save and exit',
    lessonTitle: 'Guided lesson',
  }),
});

let logger;
const warned = new Set();
function warnMissing(section, key) {
  const id = section + '.' + key;
  if (warned.has(id)) return;
  warned.add(id);
  try {
    logger ??= getLogger().child({ component: 'school-guided-lesson' });
    logger.warn('school.guided-lesson.copy-missing', { section, key });
  } catch {
    /* A logging fault never breaks the screen. */
  }
}

const fill = (line, values = {}) =>
  String(line).replace(/\{(\w+)\}/g, (whole, key) => (values[key] === undefined ? whole : String(values[key])));

/** `say('screen', 'skip')`, or with values: `say('screen', 'pageMark', { count: 2 })`. */
export const wordsOf = (view) => (section, key, values) => {
  const line = view?.ui?.[section]?.[key] ?? BEFORE_VIEW[section]?.[key];
  if (typeof line === 'string' && line) return fill(line, values);
  warnMissing(section, key);
  return section + '.' + key;
};
