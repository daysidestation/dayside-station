/**
 * Text helpers any typed-answer topic can share: normalizing, spacing, and
 * the candidate closest to an attempt. Nothing here knows a language.
 */
export const compact = (text) => text.replace(/\s/g, '');
export function normalize(value, { ignoreSpaces = false, ignorePunctuation = true } = {}) {
  let text = value.normalize('NFKC').trim().toLowerCase();
  if (ignorePunctuation) text = text.replace(/\p{P}/gu, '').trim();
  return text.replace(/\s+/gu, ignoreSpaces ? '' : ' ');
}

/** The candidate sharing the most characters with the attempt (first wins a tie). */
export function closest(candidates, value) {
  const count = (text) => {
    const m = new Map();
    for (const ch of compact(normalize(text))) m.set(ch, (m.get(ch) ?? 0) + 1);
    return m;
  };
  const typed = count(value);
  let best = null,
    bestScore = -1;
  for (const candidate of candidates.filter((c) => typeof c === 'string')) {
    let shared = 0;
    for (const [ch, n] of count(candidate)) shared += Math.min(n, typed.get(ch) ?? 0);
    if (shared > bestScore) [best, bestScore] = [candidate, shared];
  }
  return best;
}
