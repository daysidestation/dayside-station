/**
 * Likeness of two texts from 0 to 1 by their shared pairs of letters (the Dice
 * coefficient, spaces ignored). Same figures as `string-similarity`, with the
 * pairs of each text counted once instead of in every comparison.
 */
export function letterPairs(value) {
  const text = value.replace(/\s+/g, '');
  const counts = new Map();
  for (let i = 0; i < text.length - 1; i++) {
    const pair = text.substring(i, i + 2);
    counts.set(pair, (counts.get(pair) || 0) + 1);
  }
  return { text, counts };
}

export function pairSimilarity(a, b) {
  if (a.text === b.text) return 1;
  if (a.text.length < 2 || b.text.length < 2) return 0;
  const [few, many] = a.counts.size <= b.counts.size ? [a.counts, b.counts] : [b.counts, a.counts];
  let shared = 0;
  for (const [pair, count] of few) shared += Math.min(count, many.get(pair) || 0);
  return (2 * shared) / (a.text.length + b.text.length - 2);
}
