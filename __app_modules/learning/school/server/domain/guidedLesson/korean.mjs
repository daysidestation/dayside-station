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
  const sentence = holds(item, value, options);
  if (sentence) return sentence;
  const { score } = scoreTypedDeterministic({ target: answers[0], typed: actual });
  return wrong(score >= 8 ? 'near' : 'form');
}
// He typed the whole sentence around the blank. Read each copy of an accepted
// answer in the spaced text: a copy negated by 안/못 standing as its own word
// before it (or 지 않/지 못 after it) makes the whole sentence wrong; a copy
// followed by the printed words, without the printed words before it, is the
// printed mistake; a copy spaced wrongly is the spacing mistake.
function holds(item, value, options) {
  const spaced = normalize(value, { ...options, ignoreSpaces: false });
  const compact = (t) => t.replace(/\s/g, '');
  const parts = Array.isArray(item.prompt) ? item.prompt : [];
  const field = parts.findIndex((part) => part?.field);
  const printedAt = (i) =>
    field >= 0 && typeof parts[i] === 'string' ? compact(normalize(parts[i], options)) : '';
  const [before, after] = [printedAt(field - 1), printedAt(field + 1)];
  // Index of every non-space character of the spaced text.
  const at = [...spaced].flatMap((ch, i) => (/\s/u.test(ch) ? [] : [i]));
  const chars = [...spaced];
  const whole = compact(spaced);
  const found = [];
  for (const raw of [item.answer, ...(item.accept ?? [])]) {
    if (typeof raw !== 'string') continue;
    const answer = normalize(raw, { ...options, ignoreSpaces: false });
    const key = compact(answer);
    if (key.length < 2) continue;
    for (let i = whole.indexOf(key); i >= 0; i = whole.indexOf(key, i + 1)) {
      const start = at[i];
      const end = at[i + key.length - 1] + 1;
      const head = chars.slice(0, start).join('');
      const tail = chars.slice(end).join('');
      const restCompact = whole.slice(i + key.length);
      const followsPrinted = Boolean(after) && restCompact.startsWith(after);
      const leadsPrinted = Boolean(before) && whole.slice(0, i).endsWith(before);
      if (followsPrinted && !leadsPrinted) found.push('printed');
      else if (/(^|\s)[안못]\s*$/u.test(head) || (!followsPrinted && /^\s*지\s*(않|못)/u.test(tail)))
        found.push('negated');
      else if (!options.ignoreSpaces && chars.slice(start, end).join('') !== answer) found.push('spacing');
      else found.push('ok');
    }
  }
  if (!found.length || found.includes('negated')) return null;
  const wrong = (mistake) => ({ correct: false, mistake });
  if (found.includes('ok')) return { correct: true };
  if (found.includes('printed')) return wrong('printed');
  return { ...wrong('spacing'), conceptual: true };
}
export function narrate({ gloss, ko }) {
  return [
    { lang: 'en', text: gloss },
    { lang: 'ko', text: ko },
  ].filter((s) => s.text);
}
export const korean = { use: 'korean@1', grade, normalize, narrate };
