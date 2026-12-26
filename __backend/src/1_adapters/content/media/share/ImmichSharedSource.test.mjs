import { describe, it, expect, vi } from 'vitest';
import { ImmichSharedSource } from './ImmichSharedSource.mjs';

const ID = '00000000-1111-4222-8333-444444444444';
const logger = { info() {}, warn() {}, debug() {} };
const make = (item = { title: 'clip.mp4', thumbnail: '/api/v1/proxy/immich/x', duration: 36, metadata: { location: 'Exampleton' } }, webUrl = 'https://photos.example.org') => {
  const resolveItem = vi.fn(async () => item);
  return { resolveItem, source: new ImmichSharedSource({ webUrl, resolveItem, logger }) };
};

describe('a page of the household photo library', () => {
  it.each([`/photos/${ID}`, `/photos/${ID.toUpperCase()}?at=1`, `/albums/${ID}/photos/${ID}`, `/search/photos/${ID}`])('is the photo it shows: %s', (path) => {
    expect(make().source.recognize('https://photos.example.org' + path)).toEqual({ provider: 'immich', sourceId: ID });
  });

  it.each([`https://photos.example.org/photos`, `https://photos.example.org/albums/${ID}`, `https://other.example.org/photos/${ID}`, `http://photos.example.org/photos/${ID}`, 'nope'])('is not %s', (url) => {
    expect(make().source.recognize(url)).toBeNull();
  });

  it('takes nothing when the household has no Immich address', () => {
    expect(make(null, null).source.recognize(`https://photos.example.org/photos/${ID}`)).toBeNull();
  });

  it('plays the id Media plays, described by the library, with nothing fetched', async () => {
    const { source, resolveItem } = make();
    expect(source.contentIdFor(ID)).toBe(`immich:${ID}`);
    expect(await source.preview(ID)).toEqual({ title: 'clip.mp4', channel: 'Exampleton', thumbnail: '/api/v1/proxy/immich/x', durationSec: 36 });
    expect(resolveItem).toHaveBeenCalledWith(`immich:${ID}`);
    expect(await source.fetch(ID)).toMatchObject({ reason: 'error' });
    expect(await make(null).source.fetch(ID)).toMatchObject({ reason: 'unavailable' });
  });
});
