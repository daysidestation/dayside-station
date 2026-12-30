// @vitest-environment dayside-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { drawPicture, getPlaybackPicture, resetPlaybackPicture, setPlaybackPicture, subscribePlaybackPicture } from './playbackPicture.js';

const near = { zoom: 2, x: 0.25, y: 0.5 };
const whole = { zoom: 1, x: 0.5, y: 0.5 };
const root = document.documentElement;
beforeEach(() => { vi.stubGlobal('CSS', { supports: () => true }); resetPlaybackPicture(); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('shows a part of the film that is drawn, and tells who listens', () => {
  const heard = vi.fn();
  subscribePlaybackPicture(heard);
  expect(setPlaybackPicture(near)).toBe('nothing');
  const end = drawPicture('plex:1');
  expect(getPlaybackPicture()).toEqual(whole);
  expect(setPlaybackPicture({ zoom: 2, x: 0, y: 0.5 })).toBe('applied');
  expect(getPlaybackPicture()).toEqual(near);
  expect(root.hasAttribute('data-playback-near')).toBe(true);
  expect(root.style.getPropertyValue('--picture-x')).toBe('50%');
  expect(setPlaybackPicture({ zoom: 9 })).toBe('invalid');
  end();
  expect(getPlaybackPicture()).toBeNull();
  expect(root.hasAttribute('data-playback-near')).toBe(false);
  expect(heard).toHaveBeenCalledTimes(3);
});

it('starts every film whole, and keeps the view when the player is rebuilt for the same one', () => {
  vi.useFakeTimers();
  let end = drawPicture('plex:1');
  setPlaybackPicture(near);
  end();
  end = drawPicture('plex:1');
  expect(getPlaybackPicture()).toEqual(near);
  // The next player starts before the last one is gone.
  const next = drawPicture('plex:2');
  end();
  expect(getPlaybackPicture()).toEqual(whole);
  setPlaybackPicture(near);
  next();
  vi.advanceTimersByTime(60_000);
  drawPicture('plex:2');
  expect(getPlaybackPicture()).toEqual(whole);
});

it('offers nothing in a browser that cannot scale the picture', () => {
  vi.stubGlobal('CSS', { supports: () => false });
  drawPicture('plex:1');
  expect(getPlaybackPicture()).toBeNull();
});
