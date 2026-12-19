import { scoreTypedDeterministic } from '../cardLadder/typedScore.mjs';
import { jamoBySyllable } from '../cardLadder/jamo.mjs';
import { compact, normalize, closest } from './text.mjs';

export { compact, normalize, closest };

const HANGUL = /[가-힣]/u;
const stringsOf = (item) =>
  [...(Array.isArray(item?.prompt) ? item.prompt : [item?.prompt]), item?.ask].filter((p) => typeof p === 'string');

/**
 * The effort gate (owner ruling 2026-12-18: a worksheet, not a quiz): a real
 * attempt is Korean text that tries to answer. No Hangul, one character
 * repeated, or a copy of the printed prompt or the instruction is not one.
 * Junk that passes this (a mash of syllables) is for the judge to call.
 */
export function isRealAttempt(value, item = {}) {
  if (typeof value !== 'string') return false;
  const text = value.normalize('NFC');
  if (!HANGUL.test(text)) return false;
  const letters = compact(normalize(text));
  if (letters.length >= 3 && new Set(letters).size < 2) return false;
  const parts = stringsOf(item);
  const printed = [...parts, parts.join(' ')].map((p) => compact(normalize(p))).filter(Boolean);
  return !printed.includes(letters);
}

export function grade(item, value, options = {}) {
  const action = item.transfer?.with.action;
  const wrong = (mistake) => ({ correct: false, mistake });
  if (typeof value !== 'string' || !value.trim()) return wrong('empty');
  if (action === 'personal')
    return /[가-힣]/u.test(value.normalize('NFC'))
      ? { correct: true, meaningCheck: true }
      : wrong('personal');
  if (action === 'count')
    return /^\d+$/.test(value.trim()) && value.trim() === item.answer
      ? { correct: true }
      : wrong('recount');
  const actual = normalize(value, options);
  const answers = [item.answer, ...(item.accept ?? [])].map((a) => normalize(a, options));
  if (!actual) return wrong('empty');
  if (answers.includes(actual)) return { correct: true };
  // The right words with only the spacing off is a certain right-with-a-slip:
  // it counts, and the book gets the printed spelling.
  if (answers.some((a) => compact(a) === compact(actual))) return { correct: true, slip: 'spacing' };
  // An open question (his own guess or idea) has only example answers, so no
  // rule can call a real attempt wrong: the judge reads it with the question
  // and the point.
  // A Korean blank (or an open question) needs a real attempt in Korean
  // before anything else is weighed: no credit, and "give it a try" first.
  if ((item.open || HANGUL.test(item.answer ?? '')) && !isRealAttempt(value, item)) return wrong('effort');
  if (item.open) return { ...wrong('form'), provisional: true };
  if (Array.isArray(item.prompt)) {
    const field = item.prompt.findIndex((part) => part?.field);
    const suffix = item.prompt[field + 1];
    if (field >= 0 && typeof suffix === 'string') {
      const printed = compact(normalize(suffix, options));
      if (printed && answers.some((a) => compact(actual) === compact(a) + printed))
        // The answer, with the words printed after the blank typed too: right,
        // wherever the blank sits. The book gets just the answer.
        return { correct: true, slip: 'printed-suffix' };
    }
  }
  // Only the rules above are certain. Anything else (a whole sentence, a
  // synonym, a slip) is a provisional letter-distance verdict that the
  // typed-decision judge may overrule (application/guidedLesson/answerJudge).
  const { score } = scoreTypedDeterministic({ target: answers[0], typed: actual });
  return { ...wrong(score >= 8 ? 'near' : 'form'), provisional: true };
}
export function narrate({ gloss, ko }) {
  return [
    { lang: 'en', text: gloss },
    { lang: 'ko', text: ko },
  ].filter((s) => s.text);
}
/**
 * The Korean topic adapter: grading rules plus the language profile the
 * generic engine, judge and view read (see guided-lesson.md, "Topic
 * adapters"). Everything Korean lives here.
 */
export const korean = Object.freeze({
  use: 'korean@1',
  grade,
  normalize,
  compact,
  closest,
  narrate,
  isRealAttempt,
  // The language profile.
  language: 'Korean',
  lang: 'ko',
  script: 'Hangul',
  /** Is this run of text in the language (for narration and the effort gate)? */
  speaks: (text) => HANGUL.test(String(text ?? '').normalize('NFC')),
  /** Mixed text in runs, each with its voice, so an English voice never reads Hangul. */
  runs: (text) =>
    (String(text).match(/[가-힣ㄱ-ㅎ][가-힣ㄱ-ㅎ\s\d.,!?…·~-]*|[^가-힣ㄱ-ㅎ]+/gu) ?? []).map((run) => ({
      lang: HANGUL.test(run) ? 'ko' : 'en',
      text: run,
    })),
  /** The attempt spelled out letter by letter, so the judge can tell a 받침 slip from a different word. */
  spell: (text) => jamoBySyllable(text),
  /** Slip kinds this language adds to the judge's list; each counts as right with a slip. */
  slipKinds: Object.freeze({ batchim: 'A wrong or missing 받침 (final consonant) in the intended word' }),
  /** Notes for the judge about the language, sent as data. */
  notes:
    'Korean syllables can end in a final consonant (받침); a wrong or missing 받침 is a spelling slip, not a ' +
    'different word. Polite (-요), plain and casual endings are all valid unless the point says otherwise. ' +
    'The answer buried inside a different word is wrong (나가요 for 가요). Words printed around the blank, ' +
    'such as 안 or 못, belong to the sentence, not to the attempt.',
  /** Learner-facing words this language adds to or changes in the course copy. */
  copy: Object.freeze({
    feedback: Object.freeze({
      effort: 'Give it a try in Korean first.',
      personal: 'Write it in Korean, even a few words.',
    }),
    nearSlip: Object.freeze({ batchim: 'Very close. Check the bottom letter (받침).' }),
  }),
});
