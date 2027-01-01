import { describe, expect, it, vi } from 'vitest';
import { windowContentId } from '../../../../../frontend/src/lib/contentIdPath.js';
import { hasWindows, openTitleWindow, windowAddress, windowBox } from './openWindow.js';

const pointer = (matches) => ({ matchMedia: () => ({ matches }) });

describe('a title in a window of its own', () => {
  it('is 16:9 and fits the display it opens on', () => {
    for (const screen of [{ availWidth: 1440, availHeight: 860 }, { availWidth: 3440, availHeight: 1400 }, { availWidth: 1024, availHeight: 1300 }]) {
      const { width, height, left, top } = windowBox(screen);
      expect(width / height).toBeCloseTo(16 / 9, 1);
      expect(left).toBeGreaterThanOrEqual(0);
      expect(top).toBeGreaterThanOrEqual(0);
      expect(left + width).toBeLessThanOrEqual(screen.availWidth);
      expect(top + height).toBeLessThanOrEqual(screen.availHeight);
    }
  });

  it('keeps the whole id in its address', () => {
    const id = 'files:docs/a & b #1.mxl';
    expect(windowAddress('plex:662277')).toBe('/content/plex:662277');
    expect(windowAddress('retroarch:snes')).toBe('/content/games/snes');
    expect(windowAddress('retroarch:snes/game')).toBe('/content/games/snes/game');
    for (const key of [id, 'plex:42', 'files:music/50%/a:b.flac', 'console:snes', 'game:snes/game']) {
      expect(windowContentId(new URL(windowAddress(key), 'http://x'))).toBe(key);
    }
    expect(windowAddress('game:snes/game')).toBe(windowAddress('retroarch:snes/game'));
    expect(windowAddress('arcade:snes/game')).toBe(windowAddress('game:snes/game'));
    expect(windowAddress('console:snes')).toBe('/content/games/snes');
    expect(windowContentId(new URL('http://x/content/games/snes/one/two'))).toBeNull();
    expect(windowContentId(new URL('http://x/screen/window?item=plex%3A42'))).toBe('plex:42');
  });

  it('comes back to the same window for the same title, and says when the browser blocked it', () => {
    const focus = vi.fn();
    const open = vi.fn(() => ({ focus }));
    expect(openTitleWindow('plex:1', { open, screen: {} })).toBe(true);
    openTitleWindow('plex:1', { open, screen: {} });
    openTitleWindow('plex:2', { open, screen: {} });
    const names = open.mock.calls.map(([, name]) => name);
    expect(names[0]).toBe(names[1]);
    expect(names[2]).not.toBe(names[0]);
    expect(focus).toHaveBeenCalledTimes(3);
    expect(openTitleWindow('plex:1', { open: () => null, screen: {} })).toBe(false);
  });

  it('is offered where there is a mouse', () => {
    expect(hasWindows(pointer(true))).toBe(true);
    expect(hasWindows(pointer(false))).toBe(false);
    expect(hasWindows({})).toBe(false);
  });
});
