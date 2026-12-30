import { describe, expect, it } from 'vitest';
import { readSnapshot } from '../../../../../shared/contracts/device-activity/registry.mjs';
import { validateSessionSnapshot } from '../../../../../shared/contracts/media/shapes.mjs';
import { CASES, LATENCY_MS, LONG_DEVICE_NAME, LONG_TITLE, PAGES, answerFor, artBody, idleFrame, latencyFor, playingFrame, subscribeReplies } from './worstCaseHousehold.fixture.mjs';
import { CONDITION_SETS, CONTROLS, EXPECTED, SCREENSHOT_MARKS_MS, STEERED_AT, VIEWPORTS, pagesFor } from './plan.mjs';

describe('the sample household', () => {
  it('holds a title of exactly 90 characters', () => {
    expect(LONG_TITLE).toHaveLength(90);
  });

  it('serves covers of three natural shapes', () => {
    expect(artBody('poster-0.svg')).toMatch(/width="400" height="600"/);
    expect(artBody('wide-1.svg')).toMatch(/width="640" height="360"/);
    expect(artBody('square-2.svg')).toMatch(/width="500" height="500"/);
  });

  it('says the shape of every cover as the station does, by what the item is', () => {
    const { rows } = answerFor('/api/v1/media/suggestions', '', { signedIn: true, playing: false })[1];
    const said = Object.fromEntries(rows[0].items.map((item) => [item.id, item.art]));
    expect(said['program:sample-mornings']).toEqual({ url: '/fixture-art/square-5.svg', shape: 'square' });
    expect(said['query:sample-shorts']).toEqual({ url: '/fixture-art/poster-6.svg', shape: 'square' });
    expect(said['plex:104']).toEqual({ url: null, shape: 'tall' });
  });

  it('holds a list of one square cover among four posters', () => {
    const { items } = answerFor('/api/v1/media/screens/den-tv/played-earlier', '', { signedIn: true, playing: false })[1];
    expect(items.map((item) => item.art.shape)).toEqual(['tall', 'tall', 'square', 'tall', 'tall']);
    expect(PAGES.find((page) => page.id === 'screen').covers).toBe(items.length);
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

  it('can play the 90-character title and give a device a long name', () => {
    const long = { signedIn: true, playing: true, longNames: true };
    const subscribe = { type: 'bus_command', action: 'subscribe', topics: ['device-state:den-tv'] };
    expect(subscribeReplies(subscribe, long)[0].snapshot.currentItem.title).toBe(LONG_TITLE);
    expect(answerFor('/api/v1/media/household/carry-on', '', long)[1].nowOn[0].title).toBe(LONG_TITLE);
    const names = (conditions) => Object.values(answerFor('/api/v1/device/config', '', conditions)[1].devices).map((device) => device.name);
    expect(names(long)).toContain(LONG_DEVICE_NAME);
    expect(names({ ...long, longNames: false })).not.toContain(LONG_DEVICE_NAME);
    expect(answerFor('/api/v1/media/screens', '', long)[1].screens.map((screen) => screen.name)).toContain(LONG_DEVICE_NAME);
  });

  it('measures both phone widths, and the long names on both', () => {
    expect(VIEWPORTS.map((viewport) => viewport.width)).toEqual([1440, 900, 390, 360]);
    expect(CONDITION_SETS.find((set) => set.id === 'long-names')).toMatchObject({ playing: true, longNames: true });
  });

  it('has a load on which somebody else changes what plays, on the pages that show it', () => {
    const steered = CONDITION_SETS.find((set) => set.id === 'others-steer');
    expect(steered).toMatchObject({ signedIn: true, playing: true, steered: true });
    expect(pagesFor(steered).map((page) => page.id)).toEqual(['devices', 'today', 'item', 'screen']);
    // Each change is drawn before the last picture is taken.
    expect(STEERED_AT.length).toBeGreaterThan(3);
    expect(Math.max(...STEERED_AT.map(([at]) => at))).toBeLessThan(SCREENSHOT_MARKS_MS.at(-1) - 1000);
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

  it('reports screens in the shape the station accepts', () => {
    for (const frame of [playingFrame(), idleFrame('hall-tablet')]) expect(validateSessionSnapshot(frame.snapshot).errors).toEqual([]);
  });

  it('answers what a screen is in use for as the station does', () => {
    const read = (search, conditions) => answerFor('/api/v1/device/hall-tablet/activities', `?version=1${search}`, { signedIn: true, playing: false, ...conditions });
    expect(read('', { signedIn: false })).toEqual(['activity', null, 401]);
    const [pace, summary] = read('', { inUse: true });
    expect(pace).toBe('activity');
    expect(answerFor('/api/v1/device/activities', '?version=1', { signedIn: false, playing: false })).toEqual(['activity', null, 401]);
    const all = answerFor('/api/v1/device/activities', '?version=1', { signedIn: true, playing: true })[1].devices.map(readSnapshot);
    expect(all.find(({ deviceId }) => deviceId === 'den-tv').activities.map((row) => row.schema)).toEqual(['media.playback']);
    expect(readSnapshot(summary).activities.map((row) => row.schema)).toEqual(['learning.session']);
    expect(read(`&view=detail&revision=${summary.revision}`, { inUse: true })[1].revision).toBe(summary.revision);
    // Nothing has changed since: the read is held.
    expect(read(`&since=${summary.revision}`, { inUse: true })[0]).toBe('activityHold');
    expect(readSnapshot(read('')[1]).activities).toEqual([]);
    // A screen that plays says so here as well, in a form the page accepts.
    const film = readSnapshot(answerFor('/api/v1/device/den-tv/activities', '?version=1', { signedIn: true, playing: true })[1]).activities;
    expect(film.map((row) => [row.schema, row.payload.currentItem?.title])).toEqual([['media.playback', 'The Paper Kite']]);
    // The screen with the lesson reports itself on and idle: only this read says what it is in use for.
    expect(subscribeReplies({ type: 'bus_command', action: 'subscribe', topics: ['device-state:hall-tablet'] }, { inUse: true })[0])
      .toMatchObject({ topic: 'device-state:hall-tablet', snapshot: { state: 'idle', currentItem: null } });
    // Late means after the screens' states, in the order that looks for it.
    expect(latencyFor('activity', 'reversed')).toBeGreaterThan(LATENCY_MS.replay);
  });

  it('measures the done-rule pages signed in, with a screen in use, under the reversed order', () => {
    const reversed = CONDITION_SETS.find((set) => set.id === 'signed-in-reversed');
    expect(reversed).toMatchObject({ signedIn: true, inUse: true, playing: false, answerOrder: 'reversed' });
    expect(pagesFor(reversed).map((page) => page.id)).toEqual(['devices', 'today', 'catalog']);
  });

  it('measures the done-rule pages signed out under the reversed order as well', () => {
    const reversed = CONDITION_SETS.find((set) => set.id === 'signed-out-reversed');
    expect(reversed).toMatchObject({ signedIn: false, firstUseCard: false, playing: false, answerOrder: 'reversed', sweep: false });
    expect(pagesFor(reversed).map((page) => page.id)).toEqual(['devices', 'today', 'catalog']);
    expect(pagesFor(CONDITION_SETS[0])).toHaveLength(PAGES.length);
    expect(EXPECTED.rows).toBe((4 * PAGES.length + 6 + 3 + 4) * VIEWPORTS.length);
  });
});
