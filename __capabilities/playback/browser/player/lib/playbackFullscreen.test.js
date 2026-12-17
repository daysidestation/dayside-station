import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  getPlaybackFullscreen, offerPlaybackFullscreen, reportPlaybackFullscreen, requestPlaybackFullscreen,
  subscribePlaybackFullscreen, resetPlaybackFullscreen,
} from './playbackFullscreen.js';

describe('playbackFullscreen', () => {
  beforeEach(() => resetPlaybackFullscreen());

  it('is null and refuses a request while no app offers it', () => {
    expect(getPlaybackFullscreen()).toBeNull();
    expect(requestPlaybackFullscreen(true)).toBe(false);
  });

  it('passes a request to the offering app and reports what the app says it did', () => {
    const request = vi.fn();
    const heard = [];
    subscribePlaybackFullscreen((on) => heard.push(on));
    const withdraw = offerPlaybackFullscreen(false, request);
    expect(getPlaybackFullscreen()).toBe(false);
    expect(requestPlaybackFullscreen(true)).toBe(true);
    expect(request).toHaveBeenCalledWith(true);
    expect(getPlaybackFullscreen()).toBe(false); // the app has not switched yet
    reportPlaybackFullscreen(true);
    expect(getPlaybackFullscreen()).toBe(true);
    reportPlaybackFullscreen(true); // no change, no second notice
    withdraw();
    expect(getPlaybackFullscreen()).toBeNull();
    expect(heard).toEqual([false, true, null]);
  });

  it('refuses a value that is not a boolean', () => {
    offerPlaybackFullscreen(false, vi.fn());
    expect(requestPlaybackFullscreen('yes')).toBe(false);
  });

  it('an older offer withdrawn after a newer one leaves the newer in place', () => {
    const first = offerPlaybackFullscreen(false, vi.fn());
    offerPlaybackFullscreen(true, vi.fn());
    first();
    expect(getPlaybackFullscreen()).toBe(true);
  });
});
