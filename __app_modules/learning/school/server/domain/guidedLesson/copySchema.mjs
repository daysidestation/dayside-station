/**
 * The learner-facing wording a course may change with `copy:`, by section.
 * Only the key names live here (the domain validates a course); the English
 * defaults live in application/guidedLesson/copy.mjs, which a test keeps in
 * step with this list. A section listed as `'*'` takes any id as a key (the
 * near-miss line per slip kind, which a topic adapter may add).
 */
export const COPY_SECTIONS = Object.freeze({
  feedback: Object.freeze([
    'near',
    'form',
    'unsure',
    'openUnsure',
    'empty',
    'personal',
    'recount',
    'shape',
    'effort',
    'retry',
    'other',
  ]),
  nearSlip: '*',
  correction: Object.freeze(['right', 'try', 'example']),
  notices: Object.freeze(['later', 'again', 'star', 'proveMiss']),
  offer: Object.freeze(['question']),
  time: Object.freeze(['up', 'left']),
  // What a blank asks for, by the book's action (write is the default).
  asks: Object.freeze(['write', 'personal', 'oral', 'draw', 'mark', 'match', 'count']),
  // What to do in the book after a confirmed answer, by action (other: write it).
  writes: Object.freeze(['oral', 'draw', 'mark', 'match', 'other']),
  // The names of the audio clips. {language} is the topic's language.
  audio: Object.freeze([
    'explanation',
    'english',
    'inLanguage',
    'next',
    'question',
    'where',
    'lineInLanguage',
    'lineInEnglish',
    'answer',
    'original',
  ]),
  // Lines read aloud that are not on the page.
  spoken: Object.freeze(['next', 'inventory', 'offer']),
  // Labels for places in the book. {book} {page} {exercise} {part} {number}.
  labels: Object.freeze(['lesson', 'exercise', 'question', 'place', 'placePart', 'inventory', 'hidden']),
  // The help's last resorts: the fallback clue, the always-offered tip, and
  // the situation the tutor is told when the screen has no meaning line.
  help: Object.freeze(['clue', 'readAloud', 'situation']),
});

const text = (v) => typeof v === 'string' && v.trim().length > 0;
const key = (v) => /^[a-z][a-z0-9-]*$/i.test(v) && !Object.hasOwn(Object.prototype, v);

/** Known sections and keys only, every value a non-empty string. */
export function isValidCopy(copy) {
  if (!copy || typeof copy !== 'object' || Array.isArray(copy)) return false;
  return Object.entries(copy).every(([section, entries]) => {
    const keys = COPY_SECTIONS[section];
    if (!keys || !entries || typeof entries !== 'object' || Array.isArray(entries)) return false;
    return Object.entries(entries).every(
      ([k, v]) => (keys === '*' ? key(k) : keys.includes(k)) && text(v),
    );
  });
}
