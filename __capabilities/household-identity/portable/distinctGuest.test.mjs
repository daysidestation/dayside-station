import { describe, expect, it } from 'vitest';
import { guestNameCandidate } from './distinctGuest.mjs';

describe('guestNameCandidate', () => {
  it('names the candidates "Name", then "Name 2", "Name 3"', () => {
    expect([1, 2, 3].map((n) => guestNameCandidate('Visitor', n))).toEqual(['Visitor', 'Visitor 2', 'Visitor 3']);
  });
});
