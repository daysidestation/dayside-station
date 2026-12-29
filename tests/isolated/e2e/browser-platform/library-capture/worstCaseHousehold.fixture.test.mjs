import { describe, expect, it } from 'vitest';
import { CASES, LATENCY_MS, LONG_TITLE, PAGES, answerFor, artBody, latencyFor, subscribeReplies } from './worstCaseHousehold.fixture.mjs';
import { CONDITION_SETS, CONTROLS, EXPECTED, VIEWPORTS, pagesFor } from './plan.mjs';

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

  it('answers a subscribe as the station does: what it knows of each screen, then that it has finished', () => {
    const subscribe = { type: 'bus_command', action: 'subscribe', topics: ['device-state:den-tv', 'device-start:den-tv', 'device-state:kitchen'] };
    const [replay, end, ...rest] = subscribeReplies(subscribe, { playing: true });
    expect(replay).toMatchObject({ topic: 'device-state:den-tv', reason: 'initial', snapshot: { state: 'playing' } });
    expect(end).toMatchObject({ type: 'device-state:replay-complete', topics: ['device-state:den-tv', 'device-state:kitchen'] });
    expect(rest).toEqual([]);
    // Nothing playing: no screen has reported, and the station still says it has finished.
    expect(subscribeReplies(subscribe, { playing: false }).map((frame) => frame.type)).toEqual(['device-state:replay-complete']);
    // Nothing to say to a subscribe that names no screen's state, or to any other message.
    expect(subscribeReplies({ ...subscribe, topics: ['*', 'playback_state'] }, { playing: true })).toEqual([]);
    expect(subscribeReplies({ ...subscribe, action: 'unsubscribe' }, { playing: true })).toEqual([]);
    expect(subscribeReplies({ topic: 'playback_state' }, { playing: true })).toEqual([]);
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

  it('answers in the planned order, or with the slow reads fast and the fast reads slow', () => {
    expect(latencyFor('screens', 'planned')).toBe(LATENCY_MS.screens);
    expect(latencyFor('occasions')).toBe(LATENCY_MS.occasions);
    // Reversed: what came first comes last.
    expect(latencyFor('screens', 'reversed')).toBeGreaterThan(latencyFor('occasions', 'reversed'));
    expect(latencyFor('config', 'reversed')).toBe(LATENCY_MS.recent);
    expect(latencyFor('recent', 'reversed')).toBe(LATENCY_MS.config);
    // The page's own start, its pictures and its socket keep their time.
    for (const pace of ['shell', 'art', 'socket', 'screenReport']) expect(latencyFor(pace, 'reversed')).toBe(LATENCY_MS[pace]);
  });

  it('measures the done-rule pages signed out under the reversed order as well', () => {
    const reversed = CONDITION_SETS.find((set) => set.id === 'signed-out-reversed');
    expect(reversed).toMatchObject({ signedIn: false, firstUseCard: false, playing: false, answerOrder: 'reversed', sweep: false });
    expect(pagesFor(reversed).map((page) => page.id)).toEqual(['devices', 'home', 'browse-root']);
    expect(pagesFor(CONDITION_SETS[0])).toHaveLength(PAGES.length);
    expect(EXPECTED.rows).toBe((4 * PAGES.length + 3) * VIEWPORTS.length);
  });
});
