// @vitest-environment daylight-dom
import { describe, it, expect, beforeEach } from 'vitest';
import { getPlaybackFit, setPlaybackFit, subscribePlaybackFit, resetPlaybackFit, DEFAULT_FIT } from './playbackFit.js';

describe('playbackFit', () => {
  beforeEach(() => { localStorage.clear(); resetPlaybackFit(); document.documentElement.removeAttribute('data-playback-fit'); });

  it('starts as fit and paints it on <html>', () => {
    expect(getPlaybackFit()).toBe(DEFAULT_FIT);
    expect(document.documentElement.getAttribute('data-playback-fit')).toBe('fit');
  });

  it('sets, paints, keeps and announces a mode', () => {
    const seen = [];
    subscribePlaybackFit((m) => seen.push(m));
    expect(setPlaybackFit('zoom')).toBe(true);
    expect(document.documentElement.getAttribute('data-playback-fit')).toBe('zoom');
    expect(seen).toEqual(['zoom']);
    resetPlaybackFit();
    expect(getPlaybackFit()).toBe('zoom');
  });

  it('refuses anything that is not a fit mode', () => {
    expect(setPlaybackFit('stretch')).toBe(false);
    expect(getPlaybackFit()).toBe('fit');
  });
});
