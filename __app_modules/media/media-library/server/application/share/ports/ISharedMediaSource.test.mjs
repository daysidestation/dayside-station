import { describe, it, expect } from 'vitest';
import { ISharedMediaSource, isSharedMediaSource } from './ISharedMediaSource.mjs';

const recognize = () => null;

describe('isSharedMediaSource', () => {
  it('takes a source that recognizes and fetches', () => {
    expect(isSharedMediaSource({ recognize, fetch: async () => {} })).toBe(true);
  });
  it('refuses a source that cannot do both', () => {
    expect(isSharedMediaSource({ recognize })).toBe(false);
    expect(isSharedMediaSource(null)).toBe(false);
    expect(isSharedMediaSource({ fetch: async () => {} })).toBe(false);
  });
  it('refuses a subclass that defines no fetch (the base class defines none)', () => {
    class Unfinished extends ISharedMediaSource { recognize() { return null; } }
    class Fetched extends Unfinished { async fetch() { return { kind: 'failed', error: 'x' }; } }
    expect(isSharedMediaSource(new Unfinished())).toBe(false);
    expect(isSharedMediaSource(new Fetched())).toBe(true);
  });
});
