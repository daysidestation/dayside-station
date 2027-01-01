import { describe, it, expect } from 'vitest';
import { RESERVED_TAB_IDS, fromUrl, savedParamsRemoved, toUrl } from './routes.js';

const at = (address) => new URL(address, 'https://home.test');

// Every address, and the page it is. Both ways.
const PLACES = [
  ['/library', 'today', {}],
  ['/library/today/up-next', 'today-section', { section: 'up-next' }],
  ['/library/today/for-now', 'today-section', { section: 'for-now' }],
  ['/library/favourites', 'favourites', {}],
  ['/library/on-display', 'displays', {}],
  ['/library/on-display/winter', 'displays', { tab: 'winter' }],
  ['/library/on-display/shelf/advent', 'display', { display: 'advent' }],
  ['/library/on-display/arrange', 'arrange', {}],
  ['/library/on-display/arrange/winter', 'arrange', { tab: 'winter' }],
  ['/library/on-display/arrange/winter/advent', 'arrange', { tab: 'winter', display: 'advent' }],
  ['/library/on-display/shelf/advent/arrange', 'arrange', { display: 'advent' }],
  ['/library/catalog', 'catalog', {}],
  ['/library/catalog/games/snes', 'catalog', { path: 'retroarch/snes' }],
  ['/library/catalog/movies', 'catalog', { shelf: 'movies' }],
  ['/library/catalog/source/plex', 'catalog', { path: 'plex' }],
  ['/library/catalog/plex/12', 'catalog', { path: 'plex/12' }],
  ['/library/catalog/files/a%20b/c%23d.mp4', 'catalog', { path: 'files/a b/c#d.mp4' }],
  ['/library/item/games/snes', 'item', { contentId: 'retroarch:snes' }],
  ['/library/item/games/snes/game', 'item', { contentId: 'retroarch:snes/game' }],
  ['/library/item/plex/12', 'item', { contentId: 'plex:12' }],
  ['/library/item/files/a/b%20c.mp3', 'item', { contentId: 'files:a/b c.mp3' }],
  ['/library/item/files/100%25/caf%C3%A9%3F.mp3', 'item', { contentId: 'files:100%/café?.mp3' }],
  ['/library/read/komga/book/7', 'read', { contentId: 'komga:book/7' }],
  ['/library/picture/immich/abc', 'picture', { contentId: 'immich:abc' }],
  ['/library/item/abs/lib:7', 'item', { contentId: 'abs:lib:7' }],
  ['/library/devices', 'devices', {}],
  ['/library/devices/here', 'now-playing', {}],
  ['/library/devices/den-tv', 'device', { deviceId: 'den-tv' }],
  ['/library/devices/den-tv/kept', 'kept', { deviceId: 'den-tv' }],
  ['/library/history', 'history', {}],
  ['/library/settings/devices', 'house-devices', {}],
  ['/library/settings/started-by-itself', 'started-by-itself', {}],
];

// Every address the app wrote before its pages had addresses of their own, and what it opens now.
const SAVED = [
  ['view=home', '/library'],
  ['view=home-section&section=carry-on', '/library/today/up-next'],
  ['view=home-section&section=picks', '/library/today/for-now'],
  ['view=home-section&section=favourites', '/library/favourites'],
  ['view=home-section&section=gone', '/library'],
  ['view=home-section', '/library'],
  ['view=displays', '/library/on-display'],
  ['view=displays&tab=winter', '/library/on-display/winter'],
  ['view=display&display=advent', '/library/on-display/shelf/advent'],
  ['view=arrange', '/library/on-display/arrange'],
  ['view=arrange&tab=winter', '/library/on-display/arrange/winter'],
  ['view=arrange&tab=winter&display=advent', '/library/on-display/arrange/winter/advent'],
  ['view=arrange&display=advent', '/library/on-display/shelf/advent/arrange'],
  ['view=browse', '/library/catalog'],
  ['view=browse&path=', '/library/catalog'],
  ['view=browse&path=plex', '/library/catalog/source/plex'],
  ['view=browse&path=plex/123', '/library/catalog/plex/123'],
  ['view=browse&path=plex%2F123', '/library/catalog/plex/123'],
  ['view=browse&path=/plex/123/', '/library/catalog/plex/123'],
  ['view=browse&path=files/audio/readalong/scripture/one.mp3', '/library/catalog/readalong/scripture/one'],
  ['view=detail&contentId=plex:1', '/library/item/plex/1'],
  ['view=detail&contentId=files%3Aa%2Fb+c.mp3', '/library/item/files/a/b%20c.mp3'],
  ['view=read&contentId=komga:7', '/library/read/komga/7'],
  ['view=nowPlaying', '/library/devices/here'],
  ['view=fleet', '/library/devices'],
  ['view=peek&deviceId=den-tv', '/library/devices/den-tv'],
  ['view=phone-keeps&deviceId=phone', '/library/devices/phone/kept'],
  ['view=screens', '/library/settings/devices'],
  ['view=routines', '/library/settings/started-by-itself'],
  ['view=history', '/library/history'],
];

describe('the addresses of the Library', () => {
  it.each(PLACES)('%s both ways', (address, view, params) => {
    expect(fromUrl(at(address))).toEqual({ entry: { view, params }, saved: false });
    expect(toUrl({ view, params })).toBe(address);
    expect(address).not.toMatch(/fleet|peek|detail|%2F/i);
  });

  it.each(SAVED)('?%s opens %s', (search, address) => {
    const read = fromUrl(at(`/library?${search}`));
    expect(read.saved).toBe(true);
    expect(toUrl(read.entry)).toBe(address);
    expect(fromUrl(at(address)).entry).toEqual(read.entry);
  });

  it.each([
    '/library/nowhere', '/library/catalog/source', '/library/catalog/source/plex/12', '/library/item', '/library/today/gone', '/library/history/1',
    '/library/devices/den-tv/other', '/library/devices/here/kept', '/library/settings', '/library/on-display/winter/advent',
    '/library/on-display/arrange/a/b/c', '/library/on-display/shelf/a/arrange/b', '/library/on-display/shelf/a/b', '/library/item/plex:%E0%A4%A', '/library/catalog/plex//12',
    '/library?view=gone', '/library?view=detail', '/library?view=peek', '/library?view=read', '/library?view=phone-keeps', '/library?view=toString',
  ])('%s leads nowhere, and stays as it was asked for', (address) => {
    const read = fromUrl(at(address));
    expect(read).toEqual({ entry: { view: 'not-found', params: { asked: address } }, saved: false });
    expect(toUrl(read.entry)).toBe(address);
  });

  it('keeps what is not its own out of what was asked for', () => {
    expect(fromUrl(at('/library?view=gone&play=plex:1')).entry.params.asked).toBe('/library?view=gone');
    expect(savedParamsRemoved('?view=detail&contentId=plex:1&play=plex:2&from=phone')).toBe('?play=plex:2&from=phone');
    expect(savedParamsRemoved('?view=fleet')).toBe('');
  });

  it('takes a closing slash and the menu page in full', () => {
    expect(fromUrl(at('/library/')).entry).toEqual({ view: 'today', params: {} });
    expect(fromUrl(at('/library/today')).entry).toEqual({ view: 'today', params: {} });
    expect(fromUrl(at('/library/history/')).entry).toEqual({ view: 'history', params: {} });
  });

  it.each([
    ['/library/item/plex:12', '/library/item/plex/12'], ['/library/item/files:a/b%20c.mp3', '/library/item/files/a/b%20c.mp3'],
    ['/library/read/komga:book/7', '/library/read/komga/book/7'], ['/library/item/abs:lib:7', '/library/item/abs/lib:7'],
  ])('%s, from when an id kept its colon, is %s', (before, address) => {
    expect(fromUrl(at(before)).entry).toEqual(fromUrl(at(address)).entry);
    expect(toUrl(fromUrl(at(before)).entry)).toBe(address);
  });

  it('an ordinary id needs no escape, so an installed phone takes its address', () => {
    // Backend.pagePath of the apps installed before 2027.
    const taken = /^(\/[A-Za-z0-9._~-]+)+$/;
    for (const contentId of ['plex:12', 'komga:0ABC', 'files:music/one_two.mp3', 'singalong:hymn/2']) expect(toUrl({ view: 'item', params: { contentId } })).toMatch(taken);
  });

  it.each([
    ['/Library/item/plex:1', 'item', { contentId: 'plex:1' }], ['/LIBRARY/Item/files/A/B.mp3', 'item', { contentId: 'files:A/B.mp3' }],
    ['/library/Today/Up-Next', 'today-section', { section: 'up-next' }], ['/Library/Devices/Here', 'now-playing', {}],
    ['/library/Devices/Den/Kept', 'kept', { deviceId: 'Den' }], ['/library/On-Display/Shelf/Advent', 'display', { display: 'Advent' }],
    ['/library/On-Display/Arrange/Winter', 'arrange', { tab: 'Winter' }], ['/library/Catalog/Source/plex', 'catalog', { path: 'plex' }],
    ['/library/Catalog/Films', 'catalog', { shelf: 'Films' }], ['/library/Settings/Devices', 'house-devices', {}],
  ])('%s: capitals in the fixed words lead to the same page, and ids stay as they are', (address, view, params) => {
    expect(fromUrl(at(address)).entry).toEqual({ view, params });
  });

  it('a page with its own address is not moved by an old parameter', () => {
    expect(fromUrl(at('/library/history?view=fleet'))).toEqual({ entry: { view: 'history', params: {} }, saved: false });
  });

  it('a tab named like a page of On display is reached as the first tab', () => {
    expect(RESERVED_TAB_IDS).toEqual(['shelf', 'arrange']);
    expect(toUrl({ view: 'displays', params: { tab: 'shelf' } })).toBe('/library/on-display');
    expect(toUrl({ view: 'displays', params: { tab: 'arrange' } })).toBe('/library/on-display');
    expect(fromUrl(at('/library/on-display/shelf')).entry).toEqual({ view: 'displays', params: {} });
    expect(fromUrl(at('/library?view=displays&tab=shelf')).entry).toEqual({ view: 'displays', params: { tab: 'shelf' } });
  });

  it.each([
    ['item', { contentId: 'url:https://a.test/b' }], ['item', { contentId: 'files:a/../b' }], ['item', { contentId: 'files:a/' }], ['device', { deviceId: 'Here' }], ['item', {}],
    ['device', { deviceId: 'here' }], ['device', { deviceId: 'a/b' }], ['catalog', { path: 'source/one' }],
    ['item', { contentId: 'files:\ud800' }], ['nothing', {}],
  ])('%s %j has no address', (view, params) => {
    expect(toUrl({ view, params })).toBeNull();
  });

  it('an old link to something without an address still opens it', () => {
    expect(fromUrl(at('/library?view=detail&contentId=url:https://a.test/b')))
      .toEqual({ entry: { view: 'item', params: { contentId: 'url:https://a.test/b' } }, saved: true });
  });

  it('carries only what the address needs', () => {
    expect(toUrl({ view: 'catalog', params: { path: 'app/' } })).toBe('/library/catalog/source/app');
    expect(toUrl({ view: 'catalog', params: { path: 'plex/12', label: 'A', scrollTop: 40 } })).toBe('/library/catalog/plex/12');
  });
});
