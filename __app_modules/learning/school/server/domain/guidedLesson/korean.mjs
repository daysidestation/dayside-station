import { scoreTypedDeterministic } from '../cardLadder/typedScore.mjs';

export const compact = (text) => text.replace(/\s/g, '');
export function normalize(value, { ignoreSpaces = false, ignorePunctuation = true } = {}) {
  let text = value.normalize('NFKC').trim().toLowerCase();
  if (ignorePunctuation) text = text.replace(/\p{P}/gu, '').trim();
  return text.replace(/\s+/gu, ignoreSpaces ? '' : ' ');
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
  // rule can call a Korean attempt wrong: the judge reads it with the question
  // and the point. Only an attempt with no Korean in it is certain.
  if (item.open)
    return /[가-힣]/u.test(value.normalize('NFC')) ? { ...wrong('form'), provisional: true } : wrong('personal');
  if (Array.isArray(item.prompt)) {
    const field = item.prompt.findIndex((part) => part?.field);
    const suffix = item.prompt[field + 1];
    if (field >= 0 && typeof suffix === 'string') {
      const printed = compact(normalize(suffix, options));
      if (printed && answers.some((a) => compact(actual) === compact(a) + printed))
        // With the blank first, answer + the printed rest is the whole sentence.
        return field === 0 ? { correct: true, sentence: true } : wrong('printed');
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
export const korean = { use: 'korean@1', grade, normalize, compact, narrate };
