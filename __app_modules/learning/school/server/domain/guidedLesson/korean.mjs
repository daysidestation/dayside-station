import { scoreTypedDeterministic } from '../cardLadder/typedScore.mjs';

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
  const compact = (t) => t.replace(/\s/g, '');
  if (answers.some((a) => compact(a) === compact(actual))) return { ...wrong('spacing'), conceptual: true };
  if (Array.isArray(item.prompt)) {
    const field = item.prompt.findIndex((part) => part?.field);
    const suffix = item.prompt[field + 1];
    if (field >= 0 && typeof suffix === 'string') {
      const printed = compact(normalize(suffix, options));
      if (printed && answers.some((a) => compact(actual) === compact(a) + printed)) return wrong('printed');
    }
  }
  // He typed the whole sentence around the blank: right if it holds an accepted
  // answer that is not negated just before it.
  const whole = compact(actual);
  if (answers.some((a) => { const i = whole.indexOf(compact(a)); return compact(a).length > 1 && i >= 0 && !/[안못]$/u.test(whole.slice(0, i)); }))
    return { correct: true };
  const { score } = scoreTypedDeterministic({ target: answers[0], typed: actual });
  return wrong(score >= 8 ? 'near' : 'form');
}
export function narrate({ gloss, ko }) {
  return [
    { lang: 'en', text: gloss },
    { lang: 'ko', text: ko },
  ].filter((s) => s.text);
}
export const korean = { use: 'korean@1', grade, normalize, narrate };
