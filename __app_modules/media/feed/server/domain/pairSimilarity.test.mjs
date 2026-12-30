import stringSimilarity from 'string-similarity';
import { describe, expect, it } from 'vitest';
import { letterPairs, pairSimilarity } from './pairSimilarity.mjs';

describe('pairSimilarity', () => {
  it('gives the same figures as string-similarity', () => {
    const texts = ['', 'a', 'ab', 'aa aa', 'aaaa', 'storm closes coast road', 'coast road closed storm', 'storm  closes coast road',
      'council votes new library budget', 'library budget vote council delays', 'banana bandana', 'bandana banana ana'];
    for (const a of texts) for (const b of texts) {
      expect(pairSimilarity(letterPairs(a), letterPairs(b)), `${a} / ${b}`).toBe(stringSimilarity.compareTwoStrings(a, b));
    }
  });
});
