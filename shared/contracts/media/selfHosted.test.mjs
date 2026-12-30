import { describe, expect, it } from 'vitest';
import { libraryPage } from './selfHosted.mjs';

const ASSET = '00000000-1111-4222-8333-444444444444';
const SERVER = 'ab'.repeat(20);
const plex = (key, host = 'https://films.example.org/web/index.html') => `${host}#!/server/${SERVER}/details?key=${encodeURIComponent(key)}&context=home`;

describe('a page of a self-hosted library', () => {
  it.each([`/photos/${ASSET}`, `/photos/${ASSET.toUpperCase()}?at=1`, `/albums/${ASSET}/photos/${ASSET}`, `/search/photos/${ASSET}`])('is the Immich photo it shows: %s', path => {
    expect(libraryPage('https://photos.example.org' + path)).toEqual({ app: 'immich', item: ASSET });
    expect(libraryPage('http://192.0.2.7:2283' + path)).toEqual({ app: 'immich', item: ASSET });
  });

  it('is the Komga book it shows, or reads', () => {
    expect(libraryPage('https://comics.example.org/book/0ABCDEFGHJKMN')).toEqual({ app: 'komga', item: '0ABCDEFGHJKMN' });
    expect(libraryPage('https://comics.example.org/base/book/0ABCDEFGHJKMN/read?page=5')).toEqual({ app: 'komga', item: '0ABCDEFGHJKMN' });
    expect(libraryPage('https://comics.example.org/book/0ABCDEFGHJKMN/read-epub')).toEqual({ app: 'komga', item: '0ABCDEFGHJKMN' });
    expect(libraryPage('https://comics.example.org/oneshot/0ABCDEFGHJKMN')).toEqual({ app: 'komga', item: 'series:0ABCDEFGHJKMN' });
  });

  it('is the Plex item it shows, and says whose server that is', () => {
    expect(libraryPage(plex('/library/metadata/1234'))).toEqual({ app: 'plex', item: '1234', server: SERVER });
    expect(libraryPage(plex('/library/metadata/1234', 'https://app.plex.tv/desktop/'))).toEqual({ app: 'plex', item: '1234', server: SERVER });
  });

  it.each([
    'https://photos.example.org/photos', `https://photos.example.org/albums/${ASSET}`, 'https://shop.example.org/book/1234', 'https://comics.example.org/series/0ABCDEFGHJKMN',
    'https://films.example.org/web/index.html#!/', plex('/library/sections/2'), 'https://films.example.org/library/metadata/1234', `ftp://photos.example.org/photos/${ASSET}`, 'nope', '',
  ])('is not %s', address => expect(libraryPage(address)).toBeNull());
});
