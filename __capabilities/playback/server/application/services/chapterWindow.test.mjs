import { expect, it, vi } from 'vitest';
import { chapterWindows } from './chapterWindow.mjs';

it('finds a chapter of a recording by its number, and nothing else', () => {
  const lookup = vi.fn((id) => (id === 'plex:1' ? { segments: [
    { n: 1, start: 0, end: 60.5, contentId: 'plex:1' }, { n: 2, start: 60.5, end: 200, contentId: 'plex:1' },
    { n: 3, contentId: 'plex:1' }, { n: 4, start: 5, end: 9, contentId: 'plex:other' },
  ] } : null));
  const windowOf = chapterWindows({ lookup });
  expect(windowOf('plex:1#2')).toEqual({ start: 60.5, end: 200 });
  expect(['plex:1#1', 'plex:1#3', 'plex:1#4', 'plex:1#9', 'plex:2#1'].map(windowOf)).toEqual([{ start: 0, end: 60.5 }, null, null, null, null]);
  lookup.mockClear();
  expect(['plex:1', 'immich:abc#clip', null].map(windowOf)).toEqual([null, null, null]);
  expect(lookup).not.toHaveBeenCalled();
  expect(chapterWindows(null)('plex:1#2')).toBeNull();
});
