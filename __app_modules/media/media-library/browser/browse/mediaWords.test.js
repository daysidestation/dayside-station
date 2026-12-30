// What the web app says of each kind of item, from the server's own words: the items
// here are described by the describer the routes use, so the input is what they send.
import { describe, expect, it } from 'vitest';
import { MediaDescriber } from '../../../../../__capabilities/content-catalog/server/media-describer.mjs';
import { plexMediaFacts } from '../../../../../__capabilities/content-catalog/server/adapters/providers/plex/plexMediaFacts.mjs';
import { credit, treeNode } from '../../../../../__capabilities/content-catalog/server/domain/media/mediaRelations.mjs';
import { kindLabel, offersShuffle } from '../../../../../__capabilities/content-catalog/browser/kind-labels.mjs';
import { resultSubtitle } from '../search/resultPresentation.js';
import { heroSubtitle } from '../shell/nowPlayingModel.js';
import {
  episodeSubtitle, goToOf, headerFacts, headerShape, personLine, personOf, placeLine, sectionsFor,
} from './browseHeaderModel.js';

const describer = new MediaDescriber({
  readConfig: () => ({ library_kinds: { Audiobooks: 'book', Courses: 'course', Talks: 'talks', Fitness: 'sessions', Vault: 'collection' } }),
});

/** An info answer: `item` with its words, relations and picture. */
const answered = (item) => describer.attach({ ...item }, item);

/** A Plex item as the info route answers it. `raw` is Plex's own record. */
function plex(raw, { section = null, labels = null, facts = {}, ...meta } = {}) {
  const container = ['show', 'season', 'artist', 'album', 'playlist', 'collection'].includes(raw.type);
  return answered({
    id: `plex:${raw.ratingKey}`, source: 'plex', type: raw.type, title: raw.title,
    ...(raw.seconds ? { duration: raw.seconds } : {}),
    ...(container ? { itemType: 'container' } : {}),
    metadata: {
      type: raw.type, year: raw.year, librarySectionTitle: section, ...(labels ? { labels } : {}),
      ...(container && raw.parentRatingKey ? { parentRatingKey: raw.parentRatingKey, parentTitle: raw.parentTitle } : {}),
      ...plexMediaFacts(raw, facts), ...meta,
    },
  });
}
/** A text item or level: its source declares the kind. */
const text = (id, type, title, mediaKind, metadata = {}, more = {}) => answered({
  id, source: id.split(':')[0], type, title, ...more, metadata: { mediaKind, artShape: 'square', ...metadata },
});
const album = (title, section, more = {}) => ({ type: 'track', ratingKey: 3, parentRatingKey: 2, grandparentRatingKey: 1, index: 3, parentLeafCount: 12, seconds: 180, parentTitle: title, section, ...more });
const episode = { type: 'episode', ratingKey: 13, title: 'The Kite', parentRatingKey: 12, grandparentRatingKey: 11, parentTitle: 'Season 1', grandparentTitle: 'Harbor Lane', seconds: 720 };
const lesson = { ...episode, title: 'Rhythm', parentTitle: 'How to Listen', grandparentTitle: 'Great Lessons' };
const COURSE = ['kind:course'];
const workout = { ...episode, title: 'Day 3', grandparentTitle: 'Morning Stretch' };
const FITNESS = { section: 'Fitness', itemIndex: 3, itemCount: 12 };

const ITEMS = {
  film: plex({ type: 'movie', ratingKey: 1, title: 'The Long Tide', year: 1999, seconds: 8160 }, { section: 'Movies' }),
  episode: plex(episode, { section: 'TV Shows', itemIndex: 3, parentIndex: 1 }),
  namedSeasonEpisode: plex({ ...episode, parentTitle: 'The Lost Reels' }, { section: 'TV Shows', itemIndex: 3, parentIndex: 1 }),
  season: plex({ type: 'season', ratingKey: 12, title: 'Season 1', parentRatingKey: 11, parentTitle: 'Harbor Lane' }, { leafCount: 52 }),
  show: plex({ type: 'show', ratingKey: 11, title: 'Harbor Lane', year: 2018 }, { seasonCount: 4, leafCount: 155 }),
  lesson: plex(lesson, { section: 'Lessons', labels: COURSE, itemIndex: 2, itemCount: 31 }),
  courseSeason: plex({ type: 'season', ratingKey: 12, title: 'How to Listen', parentRatingKey: 11, parentTitle: 'Great Lessons' }, { labels: COURSE, leafCount: 31 }),
  sessionInSeason1: plex(workout, FITNESS),
  sessionInSeason2: plex({ ...workout, parentTitle: 'Season 2' }, FITNESS),
  sessionInNamedSeason: plex({ ...workout, parentTitle: 'Evenings' }, FITNESS),
  sessionSeason: plex({ type: 'season', ratingKey: 12, title: 'Season 1', parentRatingKey: 11, parentTitle: 'Morning Stretch' }, { section: 'Fitness', leafCount: 12 }),
  sessionShow: plex({ type: 'show', ratingKey: 11, title: 'Morning Stretch' }, { section: 'Fitness', seasonCount: 3, leafCount: 12 }),
  lessonInSeason1: plex({ ...lesson, parentTitle: 'Season 1', grandparentTitle: 'How to Listen' }, { labels: COURSE, itemIndex: 3, itemCount: 12 }),
  showOfCourses: plex({ type: 'show', ratingKey: 11, title: 'Great Lessons' }, { labels: COURSE, seasonCount: 3, leafCount: 96 }),
  track: plex({ ...album('Night Songs'), title: 'Lantern', grandparentTitle: 'Ada Quill' }, { section: 'Music', artist: 'Ada Quill', album: 'Night Songs' }),
  compilationTrack: plex({ ...album('Winter Mix'), title: 'Snow', grandparentTitle: 'Various Artists', originalTitle: 'Ada Quill & Mara Fenwick' }, { section: 'Music', artist: 'Ada Quill & Mara Fenwick', album: 'Winter Mix' }),
  album: plex({ type: 'album', ratingKey: 2, title: 'Night Songs', year: 2009, parentRatingKey: 1, parentTitle: 'Ada Quill' }, { section: 'Music', leafCount: 12 }),
  artist: plex({ type: 'artist', ratingKey: 1, title: 'Ada Quill' }, { section: 'Music' }),
  audiobook: plex({ type: 'album', ratingKey: 2, title: 'The Salt Road', parentRatingKey: 1, parentTitle: 'Tomas Reed' }, { section: 'Audiobooks', leafCount: 20 }),
  chapter: plex({ ...album('The Salt Road', '', { index: 4, parentLeafCount: 20 }), title: 'The Ferry', grandparentTitle: 'Tomas Reed' }, { section: 'Audiobooks', artist: 'Tomas Reed', album: 'The Salt Road' }),
  wholeBook: plex({ ...album('The Salt Road', '', { index: 1, parentLeafCount: 1 }), title: 'The Salt Road', grandparentTitle: 'Tomas Reed' }, { section: 'Audiobooks' }),
  poem: text('readalong:poetry/hearth/02', 'chapter', 'Embers', 'poems', {
    itemIndex: 2, itemCount: 20, librarySectionTitle: 'Poetry',
    relations: { tree: [treeNode('parent', 'collection', { id: 'readalong:poetry/hearth', title: 'Hearth' })], credits: [credit('maker', 'Poet', 'Ada Quill'), credit('owner', 'Editor', 'Tomas Reed')] },
  }, { duration: 120 }),
  poemCollection: text('text:poem/hearth', 'series', 'Hearth', 'poems', {}, { itemType: 'container' }),
  hymn: text('singalong:hymn/12', 'hymn', 'Morning Bells', 'hymns', {
    itemIndex: 12, itemCount: 341,
    relations: { tree: [treeNode('parent', 'collection', { id: 'singalong:hymn', title: 'Hymns' })], credits: [credit('maker', 'Composer', 'Mara Fenwick')] },
  }, { duration: 180 }),
  chapterOfScripture: text('readalong:scripture/v1/ed/1', 'chapter', 'First Book 1', 'scripture', {
    relations: { tree: [treeNode('parent', 'collection', { title: 'Volume One' })], credits: [] },
  }),
  // A talk's source gives it a place but no relations.
  talk: text('talk:conf/ab202410/11', 'talk', 'On Patience', 'talks', { itemIndex: 3, itemCount: 33 }, { duration: 720 }),
  conference: text('text:talk/conf/ab202410', 'series', 'Autumn 2024', 'talks', {}, { itemType: 'container' }),
  conferences: text('text:talk/conf', 'collection', 'Conference', 'talks', {}, { itemType: 'container' }),
  poemsRoot: text('text:poem', 'collection', 'Poems', 'poems', {}, { itemType: 'container' }),
  scriptureRoot: text('text:scripture', 'collection', 'Scripture', 'scripture', {}, { itemType: 'container' }),
  hymnbook: text('text:hymn', 'collection', 'Hymns', 'hymns', {}, { itemType: 'container' }),
  playlist: plex({ type: 'playlist', ratingKey: 40, title: 'Sunday Piano' }, { childCount: 40 }),
  musicPlaylist: plex({ type: 'playlist', ratingKey: 41, title: 'Sunday Piano' }, { labels: ['kind:music'], childCount: 40 }),
  collection: plex({ type: 'collection', ratingKey: 42, title: 'Sea Films' }, { labels: ['kind:film'], childCount: 6 }),
  librarySection: answered({
    id: 'plex:library/sections/5/all', type: 'artist', title: 'Music', itemType: 'container',
    metadata: { type: 'artist', sourceType: 'librarySection', librarySectionTitle: 'Music', defaultKind: 'music' },
  }),
  clip: answered({
    id: 'familyphotos:a1', source: 'familyphotos', type: 'video', title: 'IMG 204', itemType: 'leaf', duration: 20,
    metadata: {
      type: 'video', mediaKind: 'clip', width: 1080, height: 1920, capturedAt: '2024-07-04T10:00:00',
      relations: { tree: [treeNode('parent', 'event', { id: 'familyphotos:album/7', title: 'Lake Day' }), treeNode('grandparent', 'year', { title: '2024' })], credits: [credit('person', 'Person', 'Mara', 'f00d-1')] },
    },
  }),
};
const without = (item) => { const { terms: _t, relations: _r, art: _a, ...rest } = item; return rest; };

describe('one row per kind: label, place, person, links', () => {
  it.each([
    ['film', 'Film', '1999', '', []],
    ['episode', 'Episode', 'Harbor Lane · S1 E3', '', ['Season: Season 1', 'Show: Harbor Lane']],
    ['namedSeasonEpisode', 'Episode', 'The Lost Reels · S1 E3', '', ['Season: The Lost Reels', 'Show: Harbor Lane']],
    ['season', 'Season', null, '', ['Show: Harbor Lane']],
    ['show', 'TV Show', null, '', []],
    ['lesson', 'Lesson', 'How to Listen · Lesson 2 of 31', '', ['Course: How to Listen', 'Show: Great Lessons']],
    ['sessionInSeason1', 'Session', 'Morning Stretch · Session 3 of 12', '', ['Season: Season 1', 'Show: Morning Stretch']],
    ['sessionInSeason2', 'Session', 'Morning Stretch · Season 2 · Session 3 of 12', '', ['Season: Season 2', 'Show: Morning Stretch']],
    ['sessionInNamedSeason', 'Session', 'Evenings · Session 3 of 12', '', ['Season: Evenings', 'Show: Morning Stretch']],
    ['sessionSeason', 'Season', null, '', ['Show: Morning Stretch']],
    ['sessionShow', 'Show', null, '', []],
    ['lessonInSeason1', 'Lesson', 'How to Listen · Lesson 3 of 12', '', ['Course: Season 1', 'Show: How to Listen']],
    ['courseSeason', 'Course', null, '', ['Show: Great Lessons']],
    ['showOfCourses', 'Collection', null, '', []],
    // The album artist is the one maker: a link under the maker's label, no second line.
    ['track', 'Song', 'Night Songs · Track 3 of 12', '', ['Album: Night Songs', 'Artist: Ada Quill']],
    ['compilationTrack', 'Song', 'Winter Mix · Track 3 of 12', 'Ada Quill & Mara Fenwick', ['Album: Winter Mix', 'Album artist: Various Artists']],
    ['album', 'Album', null, '', ['Artist: Ada Quill']],
    ['artist', 'Artist', null, '', []],
    ['audiobook', 'Book', null, '', ['Author: Tomas Reed']],
    ['chapter', 'Chapter', 'The Salt Road · Chapter 4 of 20', '', ['Book: The Salt Road', 'Author: Tomas Reed']],
    ['wholeBook', 'Chapter', null, '', ['Book: The Salt Road', 'Author: Tomas Reed']],
    ['poem', 'Poem', 'Hearth · Poem 2 of 20', 'Ada Quill', ['Poem collection: Hearth']],
    ['poemCollection', 'Poem collection', null, '', []],
    ['hymn', 'Hymn', 'Hymn 12', 'Mara Fenwick', ['Hymnbook: Hymns']],
    ['chapterOfScripture', 'Chapter', 'Volume One', '', []],
    ['talk', 'Talk', 'Talk 3 of 33', '', []],
    ['conference', 'Series', null, '', []],
    ['conferences', 'Collection', null, '', []],
    ['poemsRoot', 'Collection', null, '', []],
    ['scriptureRoot', 'Collection', null, '', []],
    ['hymnbook', 'Hymnbook', null, '', []],
    ['playlist', 'Playlist', null, '', []],
    ['collection', 'Collection', null, '', []],
    ['clip', 'Clip', 'Lake Day · Jul 4, 2024', '', ['Event: Lake Day']],
  ])('%s', (name, label, place, person, links) => {
    const item = ITEMS[name];
    const shown = goToOf(item);
    expect(kindLabel(item)).toBe(label);
    expect(placeLine(item)).toBe(place);
    expect(personLine(shown.person)).toBe(person);
    expect(shown.links.map((link) => `${link.role}: ${link.title}`)).toEqual(links);
  });

  it.each(Object.keys(ITEMS))('%s without words is told by its type and library alone', (name) => {
    const item = without(ITEMS[name]);
    expect(placeLine(item)).toBeNull();
    expect(personOf(item)).toBeNull();
    expect(goToOf(item).links.length).toBeLessThanOrEqual(1);
  });
});

describe('headerFacts in the server\'s words', () => {
  it.each([
    ['show', {}, ['TV Show', '2018', '4 seasons', '155 episodes']],
    ['season', {}, ['Season', '52 episodes']],
    ['courseSeason', {}, ['Course', '31 lessons']],
    ['sessionSeason', {}, ['Season', '12 sessions']],
    ['sessionShow', {}, ['Show', '3 seasons', '12 sessions']],
    ['showOfCourses', {}, ['Collection', '3 courses', '96 lessons']],
    ['album', {}, ['Album', '2009', '12 tracks']],
    ['artist', { itemCount: 13 }, ['Artist', '13 albums']],
    ['audiobook', { durationSeconds: 32681 }, ['Book', '9 hr 5 min']],
    ['poemCollection', { itemCount: 20 }, ['Poem collection', '20 poems']],
    ['conference', { itemCount: 33 }, ['Series', '33 talks']],
    ['hymnbook', { itemCount: 341 }, ['Hymnbook', '341 hymns']],
    // Rows that are not the kind's playable items are never counted in its units.
    ['conferences', { itemCount: 8 }, ['Collection', '8 items']],
    ['poemsRoot', { itemCount: 4 }, ['Collection', '4 items']],
    ['scriptureRoot', { itemCount: 5 }, ['Collection', '5 items']],
    ['collection', {}, ['Collection', '6 items']],
    ['playlist', {}, ['Playlist', '40 items']],
    ['musicPlaylist', {}, ['Playlist', '40 tracks']],
  ])('%s', (name, opts, facts) => {
    expect(headerFacts(ITEMS[name], opts)).toEqual(facts);
  });
  it('a library page keeps the words it had: its collection is its kind\'s, not its own', () => {
    expect(headerFacts(ITEMS.librarySection)).toEqual(headerFacts(without(ITEMS.librarySection)));
  });
  it('one is one', () => {
    const one = { ...ITEMS.showOfCourses, metadata: { ...ITEMS.showOfCourses.metadata, seasonCount: 1, leafCount: 1 } };
    expect(headerFacts(one)).toEqual(['Collection', '1 course', '1 lesson']);
  });
});

describe('the person line and the links', () => {
  it('names a maker, never the album\'s owner', () => {
    const track = { type: 'track', terms: { unit: 'track' }, relations: {
      tree: [{ role: 'grandparent', kind: 'artist', id: 'plex:99', title: 'A Label' }],
      credits: [{ role: 'maker', label: 'Artist', name: 'Ada Quill' }] } };
    expect(personOf(track)).toEqual({ label: 'Artist', names: [{ name: 'Ada Quill', contentId: null }] });
    expect(goToOf(track).links.map((link) => link.title)).toEqual(['A Label']);
  });
  it('one of several makers with a page is a link in the line, and not again below', () => {
    const track = plex({ ...album('Duets'), title: 'Tides', grandparentTitle: 'Ada Quill', originalTitle: 'Ada Quill feat. Mara Fenwick' });
    const { links, person } = goToOf(track);
    expect(person.names).toEqual([{ name: 'Ada Quill', contentId: 'plex:1' }, { name: 'Mara Fenwick', contentId: null }]);
    expect(links.map((link) => link.contentId)).toEqual(['plex:2']);
  });
  const ids = (item, shown) => goToOf(item, shown).links.map((link) => link.contentId);
  it.each([
    ['album', 'plex:1', 'Artist: Ada Quill'],
    ['audiobook', 'plex:1', 'Author: Tomas Reed'],
    ['season', 'plex:11', 'Show: Harbor Lane'],
    ['courseSeason', 'plex:11', 'Show: Great Lessons'],
  ])('Browse keeps the parent chip of %s, whatever the breadcrumb names', (name, parentId, chip) => {
    for (const item of [ITEMS[name], without(ITEMS[name])]) {
      for (const shown of [[], [parentId]]) {
        const { links, person } = goToOf(item, shown);
        expect(links.map((link) => `${link.role}: ${link.title}`)).toEqual([chip]);
        expect(links[0].thumbnail).toBe(`/api/v1/proxy/plex/library/metadata/${parentId.slice(5)}/thumb`);
        expect(person).toBeNull();
      }
    }
  });
  it('Browse shows any other container only where the breadcrumb does not; without a breadcrumb list every link is given', () => {
    const { tree } = ITEMS.season.relations;
    const season = { ...ITEMS.season, relations: { credits: [], tree: [treeNode('parent', 'collection', { id: 'plex:42', title: 'Sea Films' }), ...tree] } };
    expect(ids(season, [])).toEqual(['plex:11', 'plex:42']);
    expect(ids(season, ['plex:42'])).toEqual(['plex:11']);
    expect(ids(season, ['plex:11', 'plex:42'])).toEqual(['plex:11']);
    expect(ids(season)).toEqual(['plex:42', 'plex:11']);
  });
  it('a poem\'s collection opens its Library page', () => {
    expect(goToOf(ITEMS.poem).links).toEqual([{ contentId: 'text:poem/hearth', title: 'Hearth', role: 'Poem collection', kind: 'collection', thumbnail: null }]);
  });
  it('leaves out an id no page opens by', () => {
    const bare = { ...ITEMS.clip, relations: { tree: [{ role: 'parent', kind: 'event', id: 'f00d-1', title: 'Lake Day' }], credits: [] } };
    expect(goToOf(bare).links).toEqual([]);
  });
  it('a container of an item whose kind is not known is named by its title alone', () => {
    const song = text('singalong:odd/1', 'odd', 'One', undefined, { relations: { tree: [treeNode('parent', 'collection', { id: 'singalong:odd', title: 'Odd Songs' })], credits: [] } });
    expect(goToOf(song).links).toEqual([expect.objectContaining({ contentId: 'singalong:odd', title: 'Odd Songs', role: null })]);
  });
  it('words with no relations keep the one parent the item\'s own fields name', () => {
    const part = { id: 'shelf:book/1/part/2', type: 'track', title: 'Part 2', terms: { kind: 'book', unit: 'chapter', collection: 'book' }, relations: { tree: [], credits: [] }, metadata: { artistId: 'who/9', artist: 'Tomas Reed' } };
    expect(goToOf(part).links).toEqual([expect.objectContaining({ contentId: 'shelf:who/9', role: 'Author' })]);
  });
  it('unsure words are still shown', () => {
    const item = plex(episode, { itemIndex: 3, parentIndex: 1, kindUnread: true });
    expect(item.terms.unsure).toBe(true);
    expect(placeLine(item)).toBe('Harbor Lane · S1 E3');
  });
  it('a numbered season with no show to name keeps its own name, unless the number is said', () => {
    const alone = (terms) => ({ type: 'episode', title: 'Day 3', terms: { units: 'x', ...terms }, relations: { tree: [treeNode('parent', 'season', { id: 'plex:12', title: 'Season 1' })], credits: [] } });
    expect(placeLine(alone({ kind: 'sessions', ordinal: 'Session 3 of 12' }))).toBe('Season 1 · Session 3 of 12');
    expect(placeLine(alone({ kind: 'show', ordinal: 'S1 E3' }))).toBe('S1 E3');
  });
});

describe('the place on a page that links the show', () => {
  it.each([
    ['episode', 'S1 E3'],
    ['namedSeasonEpisode', 'The Lost Reels · S1 E3'],
    ['sessionInSeason1', 'Morning Stretch · Session 3 of 12'],
    ['sessionInSeason2', 'Morning Stretch · Season 2 · Session 3 of 12'],
    ['lesson', 'How to Listen · Lesson 2 of 31'],
    ['track', 'Night Songs · Track 3 of 12'],
    ['film', '1999'],
    ['season', null],
  ])('%s', (name, place) => {
    expect(placeLine(ITEMS[name], { showLinked: true })).toBe(place);
  });
});

describe('the line under what plays', () => {
  const instructed = { ...ITEMS.sessionInSeason1, relations: { ...ITEMS.sessionInSeason1.relations, credits: [credit('maker', 'Instructor', 'Mara Fenwick')] } };
  const single = plex({ ...album('Lantern EP', '', { index: 1, parentLeafCount: 1 }), title: 'Lantern', grandparentTitle: 'Ada Quill' });
  const unplaced = plex({ ...workout, parentTitle: 'Evenings' }, { section: 'Fitness' });
  it.each([
    ['an episode', ITEMS.episode, 'Harbor Lane · S1 E3'],
    ['an episode of a named season', ITEMS.namedSeasonEpisode, 'Harbor Lane · The Lost Reels · S1 E3'],
    ['a session', ITEMS.sessionInSeason1, 'Morning Stretch · Session 3 of 12'],
    ['a session of a later season', ITEMS.sessionInSeason2, 'Morning Stretch · Season 2 · Session 3 of 12'],
    ['a session of a named season', ITEMS.sessionInNamedSeason, 'Morning Stretch · Evenings · Session 3 of 12'],
    ['an item of a named season in a library of collections', plex({ ...episode, parentTitle: 'Named' }, { section: 'Vault', itemIndex: 3, itemCount: 12 }), 'Harbor Lane · Named · 3 of 12'],
    ['a session with an instructor', instructed, 'Mara Fenwick · Morning Stretch · Session 3 of 12'],
    ['a session with no number', unplaced, 'Morning Stretch · Evenings'],
    ['a lesson', ITEMS.lesson, 'How to Listen · Lesson 2 of 31'],
    ['a lesson in "Season 1"', ITEMS.lessonInSeason1, 'How to Listen · Lesson 3 of 12'],
    ['a lesson whose course has its own title', { ...ITEMS.lesson, title: 'How to Listen' }, 'Great Lessons · Lesson 2 of 31'],
    ['a track', ITEMS.track, 'Ada Quill · Night Songs · Track 3 of 12'],
    ['a single', single, 'Ada Quill · Lantern EP'],
    ['a single of its own name', { ...single, title: 'Lantern EP' }, 'Ada Quill'],
    ['a whole book in one part', ITEMS.wholeBook, 'Tomas Reed'],
  ])('%s', (_name, item, line) => {
    expect(heroSubtitle(item, null)).toBe(line);
  });
});

describe('an item without words', () => {
  // [type, library, label, facts after the label, shape: only a person's without the server's word]
  it.each([
    ['movie', 'Movies', 'Film', ['2000', '3 items'], null],
    ['show', 'TV Shows', 'TV Show', ['2000', '2 seasons', '7 episodes'], null],
    ['season', 'TV Shows', 'Season', ['2000', '7 episodes'], null],
    ['episode', 'TV Shows', 'Episode', ['2000', '3 items'], null],
    ['artist', 'Music', 'Artist', ['2000', '3 albums'], 'round'],
    ['album', 'Music', 'Album', ['2000', '7 tracks'], null],
    ['track', 'Music', 'Song', ['2000', '3 items'], null],
    ['artist', 'Audiobooks', 'Author', ['2000', '3 books'], 'round'],
    ['album', 'Audiobooks', 'Book', ['2000'], null],
    ['track', 'Audiobooks', 'Audiobook', ['2000', '3 items'], null],
    ['author', 'Audiobookshelf', 'Author', ['2000', '3 items'], 'round'],
    ['book', 'Audiobookshelf', 'Book', ['2000', '3 items'], null],
    ['audiobook', 'Audiobooks', 'Audiobook', ['2000', '3 items'], null],
    ['playlist', null, 'Playlist', ['2000', '3 items'], null],
    ['collection', 'Movies', 'Collection', ['2000', '3 items'], null],
    ['image', 'Photos', 'Image', ['2000', '3 items'], null],
    ['video', 'Photos', 'Video', ['2000', '3 items'], null],
  ])('%s in %s', (type, librarySectionTitle, label, facts, shape) => {
    const item = { id: 'x:1', type, title: 'T', metadata: { type, year: 2000, seasonCount: 2, leafCount: 7, childCount: 3, ...(librarySectionTitle ? { librarySectionTitle } : {}) } };
    expect(kindLabel(item)).toBe(label);
    expect(headerFacts(item, { itemCount: 4 })).toEqual([label, ...facts]);
    expect(headerShape(item)).toBe(shape);
    expect(offersShuffle(item)).toBe(true);
  });
});

describe('rows and result lines', () => {
  it.each([
    ['lesson', 'Lesson · 12 min'],
    ['film', 'Film · 2 hr 16 min'],
    ['talk', 'Talk · 12 min'],
    ['chapter', 'Audiobook · Tomas Reed — The Salt Road · 3 min'],
    ['episode', 'TV Show · S1 E3 · 12 min'],
    ['hymn', 'Hymn · 3 min'],
  ])('%s says the library and the kind once', (name, line) => {
    expect(resultSubtitle(ITEMS[name])).toBe(line);
  });
  it('counts a container in its units, and a show under "TV Shows" is said once', () => {
    const row = (type, words, childCount, section) => resultSubtitle({ type, itemType: 'container', childCount, terms: words, metadata: { librarySectionTitle: section } });
    expect(row('season', ITEMS.courseSeason.terms, 31)).toBe('Course · 31 lessons');
    expect(row('season', ITEMS.courseSeason.terms, 1)).toBe('Course · 1 lesson');
    expect(row('show', ITEMS.show.terms, 155, 'TV Shows')).toBe('TV Show · 155 episodes');
    expect(row('album', ITEMS.courseSeason.terms, 31, 'Courses')).toBe('Course · 31 lessons');
  });
  it('a lesson\'s row says Lesson 3; an episode\'s keeps E3', () => {
    const row = { itemIndex: 3, duration: 720 };
    expect(episodeSubtitle({ ...row, terms: ITEMS.lesson.terms })).toBe('Lesson 3 · 12 min');
    expect(episodeSubtitle({ ...row, terms: ITEMS.episode.terms })).toBe('E3 · 12 min');
  });
  it('a still picture is not called a clip, and a text library row with no type is not named', () => {
    expect(kindLabel({ ...ITEMS.clip, type: 'image' })).toBe('Image');
    expect(kindLabel({ id: 'text:poem/hearth', itemType: 'leaf', terms: ITEMS.poemCollection.terms })).toBeNull();
  });
  it('a person\'s page heads its sections with the rows\' own words', () => {
    const rows = [{ id: 'a', type: 'album', terms: ITEMS.audiobook.terms }, { id: 't', type: 'track', terms: ITEMS.chapter.terms }];
    const author = plex({ type: 'artist', ratingKey: 1, title: 'Tomas Reed' }, { section: 'Audiobooks' });
    expect(sectionsFor(author, rows).map((section) => section.label)).toEqual(['Books', 'Chapters']);
  });
  it('pictures: round for a person, else the shape the server says', () => {
    expect(['artist', 'album', 'poemCollection', 'show', 'season'].map((name) => headerShape(ITEMS[name]))).toEqual(['round', 'square', 'square', 'tall', 'tall']);
    expect(headerShape({ ...ITEMS.album, art: { url: '/a', shape: 'landscape' } })).toBe('landscape');
  });
});

describe('offersShuffle', () => {
  it('not for a work that plays in order; for anything else, unsure or without words, as before', () => {
    expect(['courseSeason', 'showOfCourses', 'audiobook', 'poemCollection'].map((name) => offersShuffle(ITEMS[name]))).toEqual([false, false, false, false]);
    expect(['season', 'show', 'album', 'playlist', 'hymnbook'].every((name) => offersShuffle(ITEMS[name]))).toBe(true);
    expect(offersShuffle({ terms: { ...ITEMS.courseSeason.terms, unsure: true } })).toBe(true);
    expect(offersShuffle(without(ITEMS.courseSeason))).toBe(true);
  });
});
