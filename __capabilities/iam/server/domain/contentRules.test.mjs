import { describe, expect, it } from 'vitest';
import { decideContent, effectiveContentRules, filterContent, validateContentRules } from './contentRules.mjs';

const role = (id, content, parents = []) => ({ id, parents, ...(content ? { content } : {}) });
const roles = [
  role('child', { maxRating: 'PG', libraries: ['kids', 'nature'], blockLabels: ['parents-only'] }),
  role('teen', { maxRating: 'PG-13' }, ['child']),
  role('parent', { unrestricted: true }, ['child']),
  role('grandma', { people: ['Nora'] }),
  role('helper'),
];
const rules = id => [effectiveContentRules(id, roles)].filter(Boolean);
const film = (over = {}) => ({ libraryId: 'kids', lineage: ['plex:1'], labels: [], rating: 'PG', people: [], ...over });
const verdict = (id, item) => decideContent(rules(id), item).effect;

describe('content rules', () => {
  it('gives two callers of one operation different items', () => {
    const items = [film(), film({ lineage: ['plex:2'], rating: 'PG-13' }), film({ lineage: ['plex:3'], rating: 'R' })];
    const seen = id => filterContent(rules(id), items, item => item).map(item => item.lineage[0]);
    expect(seen('child')).toEqual(['plex:1']);
    expect(seen('teen')).toEqual(['plex:1', 'plex:2']);
    expect(seen('helper')).toHaveLength(3);
  });

  it('refuses an unrated or unknown item under a rating limit', () => {
    for (const rating of [undefined, null, 'NR', 'Unrated', 'Approved']) expect(verdict('child', film({ rating }))).toBe('deny');
    expect(decideContent(rules('child'), null)).toEqual({ effect: 'deny', reason: 'content_unknown' });
  });

  it('compares film and television ratings on one scale', () => {
    expect(verdict('child', film({ rating: 'TV-PG' }))).toBe('allow');
    expect(verdict('child', film({ rating: 'TV-14' }))).toBe('deny');
    expect(verdict('teen', film({ rating: 'TV-14' }))).toBe('allow');
    expect(verdict('teen', film({ rating: 'TV-MA' }))).toBe('deny');
  });

  it('keeps inherited limits that a child role does not replace', () => {
    expect(verdict('teen', film({ libraryId: 'films' }))).toBe('deny');
    expect(verdict('teen', film({ labels: ['Parents-Only'] }))).toBe('deny');
  });

  it('applies a blocked label over every allowance, and when labels are unknown', () => {
    expect(verdict('parent', film({ rating: 'R', libraryId: 'films' }))).toBe('allow');
    expect(verdict('parent', film({ labels: ['parents-only'] }))).toBe('deny');
    expect(verdict('child', film({ labels: undefined }))).toBe('deny');
    expect(decideContent([...rules('child'), { unrestricted: true }], film({ labels: ['parents-only'] })).effect).toBe('deny');
  });

  it('limits photos to those showing a named person', () => {
    const photo = people => ({ libraryId: 'immich', lineage: ['immich:1'], labels: [], people });
    expect(verdict('grandma', photo(['Nora', 'Sam']))).toBe('allow');
    expect(verdict('grandma', photo(['Sam']))).toBe('deny');
    expect(verdict('grandma', photo(undefined))).toBe('deny');
  });

  it('lets a named show stand as an exception to rating and library', () => {
    const allowed = [{ maxRating: 'G', items: ['plex:show'] }];
    expect(decideContent(allowed, film({ rating: 'PG-13', lineage: ['plex:episode', 'plex:show'] })).effect).toBe('allow');
    expect(decideContent([{ items: ['plex:show'] }], film()).reason).toBe('content_not_listed');
  });

  it('rejects unknown fields, unknown ratings, mixed forms and disagreeing parents', () => {
    for (const bad of [null, {}, { rating: 'PG' }, { maxRating: 'NR' }, { libraries: 'kids' }, { libraries: ['a', 'a'] },
      { unrestricted: true, maxRating: 'G' }, { unrestricted: false }]) expect(() => validateContentRules(bad)).toThrow();
    expect(() => validateContentRules({ maxRating: 'PG', blockLabels: ['x'] })).not.toThrow();
    const split = [role('a', { maxRating: 'G' }), role('b', { maxRating: 'R' }), role('c', null, ['a', 'b'])];
    expect(() => effectiveContentRules('c', split)).toThrow();
  });
});
