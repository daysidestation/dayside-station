import { describe, expect, it } from 'vitest';
import { CASES, LONG_TITLE, PAGES, answerFor, artBody } from './worstCaseHousehold.fixture.mjs';
import { CONTROLS, EXPECTED } from './plan.mjs';

describe('the sample household', () => {
  it('holds a title of exactly 90 characters', () => {
    expect(LONG_TITLE).toHaveLength(90);
  });

  it('serves covers of three natural shapes', () => {
    expect(artBody('poster-0.svg')).toMatch(/width="400" height="600"/);
    expect(artBody('wide-1.svg')).toMatch(/width="640" height="360"/);
    expect(artBody('square-2.svg')).toMatch(/width="500" height="500"/);
  });

  it('has exactly one item with no art, on purpose', () => {
    expect(CASES.filter((entry) => entry.thumbnail === null).map((entry) => entry.title)).toEqual(['A Film With No Poster']);
  });

  it('has no answer for a read it does not know, in place of an empty one', () => {
    const conditions = { signedIn: true, playing: false };
    expect(answerFor('/api/v1/media/renamed', '', conditions)).toBeNull();
    expect(answerFor('/api/v1/media/config', '', conditions)).not.toBeNull();
  });

  it('pages a library by skip and take', () => {
    const read = (search) => answerFor('/api/v1/list/plex/library/sections/6/all/expand', search, { signedIn: true, playing: false })[1];
    const all = read('');
    expect(all.items).toHaveLength(all.total);
    expect(read('?take=5').items.map((item) => item.id)).toEqual(all.items.slice(0, 5).map((item) => item.id));
    expect(read('?skip=5&take=4').items.map((item) => item.id)).toEqual(all.items.slice(5, 9).map((item) => item.id));
    expect(read('?skip=50').items).toEqual([]);
  });

  it('names what every page must show before it counts as measured', () => {
    for (const page of PAGES) {
      expect(page.shows.length, page.id).toBeGreaterThan(0);
      expect(Number.isInteger(page.covers), page.id).toBe(true);
    }
    expect(PAGES.find((page) => page.id === 'devices').shows).toHaveLength(8);
  });

  it('counts its controls in what a whole run leaves behind', () => {
    expect(CONTROLS.map((entry) => entry.id)).toEqual(['socket-closed', 'bar-overflow']);
    expect(EXPECTED.controls).toEqual(['socket-closed', 'bar-overflow']);
  });
});
