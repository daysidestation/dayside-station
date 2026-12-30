import { describe, expect, it } from 'vitest';
import { queueStartIndex, queueRequestQuery, loadStartOf, withLoadStart, isHandoffLeafCommand } from './queueStart.js';

describe('queueStartIndex', () => {
  it('is the answer startIndex when it is inside the queue', () => {
    expect(queueStartIndex({ startIndex: 2 }, 5)).toBe(2);
  });
  it('is 0 for a show or music answer (no startIndex), or one out of range', () => {
    expect(queueStartIndex({}, 5)).toBe(0);
    expect(queueStartIndex(null, 5)).toBe(0);
    expect(queueStartIndex({ startIndex: 5 }, 5)).toBe(0);
    expect(queueStartIndex({ startIndex: -1 }, 5)).toBe(0);
    expect(queueStartIndex({ startIndex: '2' }, 5)).toBe(0);
  });
});

describe('queueRequestQuery', () => {
  it('asks the queue route to start at the handed-off item', () => {
    expect(queueRequestQuery({ startItem: 'talk:ldsgc/ldsgc202510/25' })).toBe('?start=talk%3Aldsgc%2Fldsgc202510%2F25&opens=titles');
    expect(queueRequestQuery({ shuffle: true, startItem: 'plex:9' })).toBe('?shuffle=true&start=plex%3A9&opens=titles');
  });
  it('is empty with nothing to say, and shuffle alone as before', () => {
    expect(queueRequestQuery()).toBe('?opens=titles');
    expect(queueRequestQuery({ startItem: '  ' })).toBe('?opens=titles');
    expect(queueRequestQuery({ shuffle: true })).toBe('?shuffle=true&opens=titles');
  });
});

describe('loadStartOf', () => {
  it('reads a hand-off position and speed from a load (numbers or query strings)', () => {
    expect(loadStartOf({ startSeconds: '978.4', playbackRate: '2' })).toEqual({ startSeconds: 978.4, playbackRate: 2, paused: false });
    expect(loadStartOf({ startSeconds: 0, playbackRate: 1.25 })).toEqual({ startSeconds: 0, playbackRate: 1.25, paused: false });
  });
  it('reads a paused hand-off', () => {
    expect(loadStartOf({ paused: '1' }).paused).toBe(true);
    expect(loadStartOf({ paused: true }).paused).toBe(true);
    expect(loadStartOf({ paused: '0' }).paused).toBe(false);
  });
  it('drops what is missing or out of range', () => {
    const none = { startSeconds: null, playbackRate: null, paused: false };
    expect(loadStartOf({})).toEqual(none);
    expect(loadStartOf(null)).toEqual(none);
    expect(loadStartOf({ startSeconds: '-3', playbackRate: '9' })).toEqual(none);
    expect(loadStartOf({ startSeconds: 'abc', playbackRate: '0' })).toEqual(none);
    expect(loadStartOf({ startSeconds: '', playbackRate: '' })).toEqual(none);
    // The settings layer's range, 0.5 to 3.
    expect(loadStartOf({ playbackRate: '0.25' }).playbackRate).toBeNull();
    expect(loadStartOf({ playbackRate: '3.5' }).playbackRate).toBeNull();
    expect(loadStartOf({ playbackRate: '3' }).playbackRate).toBe(3);
  });
});

describe('withLoadStart', () => {
  const items = [{ contentId: 'plex:1' }, { contentId: 'plex:2' }, { contentId: 'plex:3' }];

  it('starts the start item at the hand-off position and pins its speed', () => {
    const out = withLoadStart(items, 1, { startItem: 'plex:2', startSeconds: 978, playbackRate: 2 });
    expect(out[1]).toEqual({ contentId: 'plex:2', seconds: 978, resume: false, handedOff: true, loadPlaybackRate: 2 });
    expect(out[0]).toBe(items[0]);
    expect(out[2]).toBe(items[2]);
    expect(items[1]).toEqual({ contentId: 'plex:2' });
  });
  it('only the start item gets the position: the rest start where they would', () => {
    const out = withLoadStart(items, 0, { startSeconds: 30, playbackRate: null });
    expect(out[0]).toEqual({ contentId: 'plex:1', seconds: 30, resume: false, handedOff: true });
    expect(out[1]).toBe(items[1]);
  });
  it('a speed alone leaves the position to the item', () => {
    const out = withLoadStart(items, 0, { startSeconds: null, playbackRate: 1.5 });
    expect(out[0]).toEqual({ contentId: 'plex:1', loadPlaybackRate: 1.5 });
  });
  it('a paused hand-off holds the start item paused there', () => {
    const out = withLoadStart(items, 0, { startSeconds: 30, playbackRate: 2, paused: true });
    expect(out[0]).toEqual({ contentId: 'plex:1', seconds: 30, resume: false, handedOff: true, loadPlaybackRate: 2, loadPaused: true });
  });
  it('changes nothing when the start item is not the one named, or nothing was asked', () => {
    expect(withLoadStart(items, 0, { startItem: 'plex:2', startSeconds: 5, playbackRate: 2 })).toBe(items);
    expect(withLoadStart(items, 0, { startSeconds: null, playbackRate: null })).toBe(items);
    expect(withLoadStart([], 0, { startSeconds: 5, playbackRate: 2 })).toEqual([]);
  });
});

describe('isHandoffLeafCommand', () => {
  it('a play-now with a move id or a start position is a leaf hand-off', () => {
    expect(isHandoffLeafCommand('play-now', { contentId: 'youtube:x', moveId: 'mv' })).toBe(true);
    expect(isHandoffLeafCommand('play-now', { contentId: 'youtube:x', startSeconds: '1426.3' })).toBe(true);
    expect(isHandoffLeafCommand('play-now', { contentId: 'plex:1', startSeconds: 0 })).toBe(true);
  });

  it('a list position, a whole-list replace, another op or no hand-off is not', () => {
    expect(isHandoffLeafCommand('play-now', { contentId: 'plex:show', startItem: 'plex:2', startSeconds: 5 })).toBe(false);
    expect(isHandoffLeafCommand('play-now', { contentId: 'plex:list', clearRest: true, moveId: 'mv' })).toBe(false);
    expect(isHandoffLeafCommand('play-next', { contentId: 'plex:1', moveId: 'mv' })).toBe(false);
    expect(isHandoffLeafCommand('play-now', { contentId: 'plex:1' })).toBe(false);
  });
});

