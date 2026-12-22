import { describe, it, expect } from 'vitest';
import { queueStartsWith } from './castReplace.js';

describe('queueStartsWith', () => {
  it('matches the first item by any id spelling, with or without the plex: prefix', () => {
    expect(queueStartsWith([{ id: '701229' }], 'plex:701229')).toBe(true);
    expect(queueStartsWith([{ contentId: 'plex:701229' }], 701229)).toBe(true);
    expect(queueStartsWith([{ plex: '701229' }, { id: '5' }], '701229')).toBe(true);
  });
  it('is false for another first item, an empty queue or no target', () => {
    expect(queueStartsWith([{ id: '674293' }, { id: '701229' }], '701229')).toBe(false);
    expect(queueStartsWith([], '701229')).toBe(false);
    expect(queueStartsWith(null, '701229')).toBe(false);
    expect(queueStartsWith([{ id: '1' }], null)).toBe(false);
  });
});
