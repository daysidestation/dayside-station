import { expect, it } from 'vitest';
import { supervisedPath } from './supervisedPath.js';

it('is one path for every page of the Library, so moving within it never asks again and never stops what plays', () => {
  for (const path of ['/library', '/library/', '/library/item/plex/1', '/Library/Today', '/library/devices/here']) expect(supervisedPath(path)).toBe('/library');
});

it('is the path itself everywhere else', () => {
  for (const path of ['/', '/library-x', '/piano/games/chess', '/app/school/library/1']) expect(supervisedPath(path)).toBe(path);
});
