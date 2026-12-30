import { describe, it, expect, vi } from 'vitest';
import { LibrarySharedSource } from './LibrarySharedSource.mjs';

const ASSET = '00000000-1111-4222-8333-444444444444';
const SERVER = 'ab'.repeat(20);
const film = server => `https://films.example.org/web/index.html#!/server/${server}/details?key=%2Flibrary%2Fmetadata%2F1234`;
const logger = { info() {}, warn() {}, debug() {} };
const make = (item, plexServer = async () => SERVER) => {
  const resolveItem = vi.fn(async () => item);
  return { resolveItem, source: new LibrarySharedSource({ resolveItem, plexServer, logger }) };
};

describe('a page of one of the household libraries', () => {
  it('plays the photo it shows, described by the library, with nothing fetched', async () => {
    const { source, resolveItem } = make({ title: 'clip.mp4', thumbnail: '/api/v1/proxy/immich/x', duration: 36, metadata: { location: 'Exampleton' } });
    const { provider, sourceId } = source.recognize(`https://photos.example.org/photos/${ASSET}`);
    expect(provider).toBe('immich');
    expect(source.contentIdFor(sourceId)).toBe(`immich:${ASSET}`);
    expect(await source.preview(sourceId)).toEqual({ title: 'clip.mp4', channel: 'Exampleton', thumbnail: '/api/v1/proxy/immich/x', durationSec: 36 });
    expect(resolveItem).toHaveBeenCalledWith(`immich:${ASSET}`);
    expect(await source.fetch(sourceId)).toMatchObject({ reason: 'error' });
  });

  it('opens a magazine, which has pages and no file to play', async () => {
    const { source } = make({ title: 'May 1985', metadata: { contentFormat: 'readable_paged', parentTitle: 'Example Monthly' } });
    const { sourceId } = source.recognize('https://comics.example.org/book/0ABCDEFGHJKMN/read?page=5');
    expect(source.streamContentId(sourceId)).toBe('komga:0ABCDEFGHJKMN');
    expect(await source.holds(sourceId)).toBe(true);
    expect(await source.preview(sourceId)).toMatchObject({ format: 'readable_paged', title: 'May 1985', channel: 'Example Monthly' });
  });

  it('plays a film of the household\'s own Plex server, never the same number of another', async () => {
    const { source, resolveItem } = make({ title: 'A film' });
    const own = source.recognize(film(SERVER.toUpperCase())).sourceId;
    expect(source.contentIdFor(own)).toBe('plex:1234');
    expect(await source.holds(own)).toBe(true);
    resolveItem.mockClear();
    const other = source.recognize(film('cd'.repeat(20))).sourceId;
    expect(await source.holds(other)).toBe(false);
    expect(await source.preview(other)).toBeNull();
    expect(await source.fetch(other)).toMatchObject({ reason: 'unavailable' });
    expect(resolveItem).not.toHaveBeenCalled();
    expect(await make({ title: 'A film' }, async () => null).source.holds(own)).toBe(false);
  });

  it('has nothing for an item the library does not have, or while it cannot be asked', async () => {
    expect(await make(null).source.holds(`immich:${ASSET}`)).toBe(false);
    const source = new LibrarySharedSource({ resolveItem: async () => { throw new Error('away'); }, logger });
    expect(await source.preview(`immich:${ASSET}`)).toBeNull();
  });

  it('takes no other address', () => expect(make(null).source.recognize('https://example.org/story')).toBeNull());
});
