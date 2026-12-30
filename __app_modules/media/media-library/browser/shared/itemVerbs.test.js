// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { MEDIA_KINDS } from '../../../../../__capabilities/content-catalog/server/media-terms.mjs';
import { ITEM_VERBS, progressLine, verbKindOf, verbsOf, againLabels } from './itemVerbs.js';

const terms = (kind) => ({ terms: { kind, unit: 'x', collection: 'y' } });
const document = { mediaType: 'document', metadata: { contentFormat: 'readable_paged' } };
const ITEMS = [
  // what, item, kind, verb, resume, unit
  ['a film', { id: 'plex:1', type: 'movie' }, 'film', 'Play', 'Resume', 'time'],
  ['an episode', { id: 'plex:2', type: 'episode' }, 'show', 'Play', 'Resume', 'time'],
  ['a lesson, by the server', { id: 'plex:3', type: 'episode', ...terms('course') }, 'course', 'Play', 'Resume', 'time'],
  ['an album', { id: 'plex:4', type: 'album' }, 'music', 'Play', 'Resume', 'time'],
  ['an audiobook, by the server', { id: 'plex:5', type: 'album', ...terms('book') }, 'book', 'Listen', 'Continue', 'time'],
  ['an audiobook, by its library', { id: 'plex:5', type: 'track', metadata: { librarySectionTitle: 'Audiobooks' } }, 'book', 'Listen', 'Continue', 'time'],
  ['an audiobook in a household list', { contentId: 'plex:5', type: 'track', libraryKind: 'books' }, 'book', 'Listen', 'Continue', 'time'],
  ['a scripture reading', { id: 'scripture:a/1', type: 'chapter', ...terms('scripture') }, 'scripture', 'Listen', 'Continue', 'time'],
  ['a talk', { id: 'talk:a/1', type: 'talk' }, 'talks', 'Play', 'Resume', 'time'],
  ['a magazine', { id: 'komga:1', type: 'issue', ...document }, 'reading', 'Read', 'Continue reading', 'pages'],
  ['a magazine in a household list', { contentId: 'komga:1', type: 'issue' }, 'reading', 'Read', 'Continue reading', 'pages'],
  ['an ebook in a books library', { contentId: 'abs:1', type: 'ebook', libraryKind: 'books' }, 'reading', 'Read', 'Continue reading', 'pages'],
  ['something Komga holds, its type not said', { contentId: 'komga:1' }, 'reading', 'Read', 'Continue reading', 'pages'],
  ['a game, its type not said', { contentId: 'retroarch:a/1' }, 'game', 'Play', 'Play', null],
  ['a hymn, its type not said', { contentId: 'hymn:12' }, 'hymns', 'Play', 'Resume', 'time'],
  ['a video, its type not said', { id: 'x:1', mediaType: 'video' }, 'clip', 'Play', 'Resume', 'time'],
  ['a podcast', { id: 'abs:2', type: 'podcast' }, 'podcast', 'Listen', 'Continue', 'time'],
  ['a podcast in a books library', { id: 'abs:2', type: 'podcast', libraryKind: 'books' }, 'podcast', 'Listen', 'Continue', 'time'],
  ['a radio station', { id: 'x:1', type: 'radio' }, 'radio', 'Listen', 'Listen', null],
  ['a photo set', { id: 'immich:album:1', type: 'album', itemType: 'container' }, 'photos', 'View', 'View', 'count'],
  ['a photo', { id: 'immich:1', type: 'image' }, 'photos', 'View', 'View', 'count'],
  ['a game', { id: 'retroarch:a/1', type: 'game' }, 'game', 'Play', 'Play', null],
  ['a kind the server could not name', { id: 'x:1', type: 'movie', ...terms('unknown') }, 'film', 'Play', 'Resume', 'time'],
  ['something new', { id: 'x:1', type: 'hologram', ...terms('holograms') }, 'unknown', 'Play', 'Resume', null],
  ['nothing', null, 'unknown', 'Play', 'Resume', null],
];

describe('itemVerbs', () => {
  it.each(ITEMS)('%s', (_what, item, kind, verb, resumeVerb, unit) => {
    expect(verbKindOf(item)).toBe(kind);
    expect(verbsOf(item)).toMatchObject({ verb, resumeVerb, unit });
  });
  it('has a row for every kind the server can say', () => {
    expect(MEDIA_KINDS.filter((kind) => !ITEM_VERBS[kind])).toEqual([]);
  });
});

describe('progressLine', () => {
  const at = (more) => ({ playhead: 960, duration: 3600, finished: false, ...more });
  const film = { id: 'plex:1', type: 'movie' };
  const book = { id: 'plex:5', type: 'album', ...terms('book') };
  const issue = { id: 'komga:1', type: 'issue' };
  it.each([
    ['a film', film, at(), '44 min left'],
    ['a book in parts', book, at({ partIndex: 3, partCount: 8, remainingSec: 21780 }), 'Part 3 of 8 · 6 h 3 min left'],
    ['a book of one part', book, at({ partIndex: null, partCount: null, remainingSec: 2640 }), '44 min left'],
    ['a magazine', issue, at({ playhead: 41, duration: 212 }), 'Page 41 of 212'],
    ['an ebook with no page count', { type: 'ebook' }, { percent: 35.6 }, '36 % read'],
    ['a book hardly begun', { type: 'ebook' }, { percent: 0.4 }, null],
    ['a book one page in, of many', { type: 'ebook' }, { percent: 1 }, '1 % read'],
    ['pages, whatever the list left out', { contentId: 'komga:1' }, at({ playhead: 41, duration: 212 }), 'Page 41 of 212'],
    ['something nobody can name', { contentId: 'x:1' }, at({ playhead: 41, duration: 212 }), null],
    ['radio', { type: 'radio' }, at(), null],
    ['something finished', film, at({ finished: true }), null],
    ['something with no place', film, null, null],
    ['something of no known length', film, { playhead: 60, duration: 0 }, null],
    ['a game', { type: 'game' }, at(), null],
    ['photos', { type: 'image' }, at(), null],
  ])('%s', (_what, item, place, line) => expect(progressLine(item, place)).toBe(line));

  it('names the device, or each device where they differ', () => {
    const nameFor = (id) => ({ 'fleet:den-tv': 'Den TV', 'fleet:attic-tv': 'Attic TV' })[id];
    expect(progressLine(film, at({ playedOn: { deviceId: 'fleet:den-tv' } }), { nameFor })).toBe('44 min left · Den TV');
    const spots = [['fleet:den-tv', 2400, '2026-11-02 20:00:00'], ['fleet:attic-tv', 720, '2026-11-01 20:00:00']]
      .map(([deviceId, playhead, lastPlayed]) => ({ deviceId, playhead, duration: 3600, lastPlayed, open: true }));
    expect(progressLine(film, at({ spots }), { nameFor })).toBe('40 m on Den TV · 12 m on Attic TV');
  });
  it('a book waits for its parts instead of saying less first', () => {
    expect(progressLine(book, at(), { settled: false })).toBeUndefined();
    expect(progressLine(book, at({ partIndex: 3, partCount: 8, remainingSec: 21780 }), { settled: false })).toBe('Part 3 of 8 · 6 h 3 min left');
    expect(progressLine(film, at(), { settled: false })).toBe('44 min left');
  });
});

describe('againLabels', () => {
  it.each([
    [{ type: 'movie' }, ['Play again', 'Play X again']], [{ type: 'audiobook' }, ['Listen again', 'Listen to X again']],
    [{ type: 'issue' }, ['Read again', 'Read X again']],
  ])('%o', (item, [short, sentence]) => expect(againLabels([item], 'X')).toEqual({ short, sentence }));
  it('several kinds are played', () => expect(againLabels([{ type: 'audiobook' }, { type: 'movie' }], 'X').short).toBe('Play again'));
});
