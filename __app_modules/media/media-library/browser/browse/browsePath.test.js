import { describe, expect, it } from 'vitest';
import { browseListUrl, canonicalBrowsePath, infoUrl } from './browsePath.js';

describe('canonicalBrowsePath', () => {
  it('maps legacy readalong audio folders to the readalong catalog', () => {
    expect(canonicalBrowsePath('files/audio/readalong/poetry/after-prayer'))
      .toBe('readalong/poetry/after-prayer');
  });

  it('maps legacy readalong video folders and strips an item extension', () => {
    expect(canonicalBrowsePath('/files/video/readalong/talks/ldsgc/12.mp4/'))
      .toBe('readalong/talks/ldsgc/12');
  });

  it('leaves ordinary filesystem paths alone', () => {
    expect(canonicalBrowsePath('files/audio/music/album')).toBe('files/audio/music/album');
  });

  it('takes a saved letter page as it was written once, encoded for the request', () => {
    expect(canonicalBrowsePath('plex/library/sections/6/firstCharacter/%2523')).toBe('plex/library/sections/6/firstCharacter/%23');
  });
});

it('nothing in a name ends the request it stands in', () => {
  expect(browseListUrl('files/a#b/c?d', { modifiers: { expand: true }, take: 5 })).toBe('api/v1/list/files/a%23b/c%3Fd/expand?take=5');
  expect(browseListUrl('plex/library/sections/6/firstCharacter/%23')).toBe('api/v1/list/plex/library/sections/6/firstCharacter/%2523?take=50');
  expect(infoUrl('files:a#b.mp3')).toBe('api/v1/info/files/a%23b.mp3');
});
