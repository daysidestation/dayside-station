import { expect, it } from 'vitest';
import { contentIdPath, encodeContentId } from './contentIdPath.js';

it.each([
  ['plex:12', 'plex:12', 'plex/12'],
  ['files:a b/c#d.mp3', 'files:a%20b/c%23d.mp3', 'files/a%20b/c%23d.mp3'],
  ['files:a?b%.mp3', 'files:a%3Fb%25.mp3', 'files/a%3Fb%25.mp3'],
  ['plex:library/sections/6/all?genre=4', 'plex:library/sections/6/all%3Fgenre%3D4', 'plex/library/sections/6/all%3Fgenre%3D4'],
  ['abs:lib:1', 'abs:lib:1', 'abs/lib:1'],
])('%s keeps its slashes and colons, and nothing in it ends the path', (id, encoded, path) => {
  expect(encodeContentId(id)).toBe(encoded);
  expect(contentIdPath(id)).toBe(path);
  expect(new URL(`/${path}?take=5`, 'http://a.test').search).toBe('?take=5');
});
