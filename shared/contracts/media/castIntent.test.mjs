import { describe, it, expect } from 'vitest';
import { normalizeCastIntent } from './castIntent.mjs';

describe('normalizeCastIntent', () => {
  it('reads the queue, the item to start on and the offset into it', () => {
    expect(normalizeCastIntent({ queue: 'plex:100', startItem: 'plex:101', startSeconds: '7.3' }))
      .toEqual({ contentId: 'plex:100', start: 'plex:101', startSeconds: 7.3 });
  });
  it('still reads the older `start` key, and it wins over `startItem`', () => {
    expect(normalizeCastIntent({ play: 'plex:1', start: 'plex:2' })).toEqual({ contentId: 'plex:1', start: 'plex:2' });
    expect(normalizeCastIntent({ play: 'plex:1', start: 'plex:2', startItem: 'plex:3' }).start).toBe('plex:2');
  });
  it('keeps a known repeat mode and drops anything else', () => {
    expect(normalizeCastIntent({ play: 'plex:1', repeat: 'one' }).repeat).toBe('one');
    expect(normalizeCastIntent({ play: 'plex:1', repeat: 'bogus' })).not.toHaveProperty('repeat');
  });
  it('reads shuffle as a flag only when it was said', () => {
    for (const v of ['1', 'true', true]) expect(normalizeCastIntent({ play: 'plex:1', shuffle: v }).shuffle).toBe(true);
    for (const v of ['0', 'false', false]) expect(normalizeCastIntent({ play: 'plex:1', shuffle: v }).shuffle).toBe(false);
    expect(normalizeCastIntent({ play: 'plex:1' })).not.toHaveProperty('shuffle');
  });
  it('has a null contentId when no content key is given', () => {
    expect(normalizeCastIntent({})).toEqual({ contentId: null });
    expect(normalizeCastIntent()).toEqual({ contentId: null });
  });
  it('takes the first non-empty content key in the order play, queue, contentId, plex', () => {
    expect(normalizeCastIntent({ play: '', queue: 'plex:2', contentId: 'plex:3', plex: 'plex:4' }).contentId).toBe('plex:2');
    expect(normalizeCastIntent({ plex: 'plex:4', contentId: 'plex:3' }).contentId).toBe('plex:3');
  });
  it('drops a startSeconds that is not a finite number >= 0, and treats an empty startItem as absent', () => {
    for (const v of ['abc', -1, '-1', NaN, Infinity, '']) {
      expect(normalizeCastIntent({ play: 'plex:1', startSeconds: v })).not.toHaveProperty('startSeconds');
    }
    expect(normalizeCastIntent({ play: 'plex:1', startSeconds: 0 }).startSeconds).toBe(0);
    expect(normalizeCastIntent({ play: 'plex:1', startItem: '' })).toEqual({ contentId: 'plex:1' });
  });
});
