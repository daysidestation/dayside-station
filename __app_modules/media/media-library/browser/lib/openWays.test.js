import { describe, expect, it } from 'vitest';
import { openWayOf } from './openWays.js';

const rules = {
  isScore: (id) => /\.(mxl|musicxml)$/.test(id),
  fitnessPage: (record) => (record.metadata?.librarySectionID === 14 ? `/fitness/play/${record.id.split(':')[1]}` : null),
};
const way = (record) => openWayOf(record, rules);

describe('what each kind opens in', () => {
  it('a film or a song plays, and what holds them plays as a list', () => {
    expect(way({ id: 'plex:1', type: 'movie', capabilities: ['playable'] })).toEqual({ way: 'play' });
    expect(way({ id: 'plex:2', type: 'album' })).toEqual({ way: 'queue' });
    expect(way({ id: 'files:music', type: 'directory', capabilities: ['listable', 'queueable'] })).toEqual({ way: 'queue' });
  });

  it('a picture opens in art mode, and a camera plays: it is live', () => {
    expect(way({ id: 'immich:a', type: 'image' })).toEqual({ way: 'art' });
    expect(way({ id: 'starter:art/wave', type: 'artwork', mediaType: 'image' })).toEqual({ way: 'art' });
    expect(way({ id: 'camera:porch', type: 'camera' })).toEqual({ way: 'play' });
  });

  it('pages open in the reader; what cannot be read opens its own page', () => {
    expect(way({ id: 'komga:b', format: 'readable_paged' })).toEqual({ way: 'read' });
    expect(way({ id: 'komga:s', type: 'series', format: 'readable_paged' })).toEqual({ way: 'page', href: '/library/item/komga/s' });
    expect(way({ id: 'abs:e', type: 'ebook', format: 'readable_flow', fileFormat: 'mobi' })).toEqual({ way: 'page', href: '/library/item/abs/e' });
  });

  it('a score opens in sheet music', () => {
    expect(way({ id: 'files:docs/sheet-music/a.mxl', type: 'notation', mediaType: 'notation' })).toEqual({ way: 'score' });
  });

  it('a game opens on its own page, or the Library’s where there is no copy to play', () => {
    const metadata = { runtimes: {}, library: { system: 'gb', gameId: 'a b', saves: true } };
    expect(way({ id: 'retroarch:gb/a', metadata })).toEqual({ way: 'page', href: '/games/play/gb/a%20b' });
    expect(way({ id: 'retroarch:gb/a', metadata: { runtimes: {}, library: null } }).href).toBe('/library/item/retroarch/gb/a');
    expect(way({ id: 'retroarch:gb', type: 'console' }).href).toBe('/library/item/retroarch/gb');
  });

  it('fitness opens in the Fitness app', () => {
    expect(way({ id: 'plex:9', type: 'episode', metadata: { librarySectionID: 14 } })).toEqual({ way: 'page', href: '/fitness/play/9' });
  });
});
