/** An invented household: query files of every shape there is, and sources that hold what they ask for. */
import yaml from 'js-yaml';
import { vi } from 'vitest';
import { SavedQueryService } from '../../../__capabilities/content-catalog/server/application/SavedQueryService.mjs';

const FILES = {
  // Files with one kind at the root.
  news: 'type: freshvideo\nsources: [sample/one, sample/two]',
  birthday: 'type: immich\nsort: date_asc\nparams: { month: 3, day: 4, yearFrom: 2020 }',
  'one-year': 'type: immich\nsort: date_desc\nparams: { month: 3, day: 4, yearFrom: 2021, yearTo: 2021, mediaType: image }',
  evening: 'type: immich\nparams: { month: 3, day: 4, yearFrom: 2020 }\ntimeFilter: { "2021-03-04": { from: "18:00", to: "21:00" } }\nexclude: [p3]',
  mixed: 'type: immich\nsort: random\nparams: { month: 3, day: 4, yearFrom: 2020 }',
  'by-day': 'type: immich\nsort: day_desc_time_asc\nparams: { personIds: [anna], yearFrom: 2020, yearTo: 2022 }',
  'by-day-back': 'type: immich\nsort: day_asc_time_desc\nparams: { personIds: [anna, ben], match: all }',
  'mixed-in-years': 'type: immich\nsort: date_asc\nmixWithin: year\nparams: { personIds: [anna, ben], match: any }',
  picked: 'type: immich\ninstance: archive\nparams: { tags: [picked, no-such-tag], includeTags: [also] }\nslideshow: { duration: 9, effect: kenburns, zoom: 1.2 }',
  films: 'type: immich\nparams: { personIds: [anna], includeTags: [also] }\nclips: { v1: { start: 3, end: 8 }, v2: { start: 50, end: 10 } }\nvideoRules: { maxDuration: 20, segmentCount: 3, segmentLength: 5, shader: soft }',
  hello: 'type: titlecard\ntemplate: centered\nduration: 7\ntext: { title: Hello }\neffect: kenburns\nzoom: 1.3\ntheme: dark\ncss: "color: red"\nimage: ["immich:p1", "immich:p2", "immich:p3"]',
  songs: 'type: surround-segments\nparams: { works: sample/songs, kinds: [song], noRepeatSong: true, noRepeatRecording: true, fadeInMs: 200 }',
  'empty-photos': 'type: immich\nparams: { tags: [no-such-tag] }',
  odd: 'type: no-such-kind',

  // Files with items.
  ambiance: 'title: Ambiance\naudio: { queue: ["plex:900"], shuffle: true }\nitems:\n  - { type: plex, contentId: "plex:1" }\n  - { type: plex, contentId: "not an id" }',
  show: `
title: Show
cover: ["immich:p1", "immich:p2"]
audio: { queue: ["plex:900"] }
items:
  - { type: titlecard, text: { title: Opening }, image: "immich:p1", theme: light }
  - { type: immich, sort: date_asc, params: { month: 3, day: 4, yearFrom: 2020 }, slideshow: { duration: 4 } }
  - { type: titlecard, text: { title: Between }, image: ["immich:p1", "immich:p2"], days: weekend }
  - { type: titlecard, text: { title: Between the days } }
  - { type: immich, sort: random, params: { personIds: [anna] }, audio: { queue: ["plex:901"] } }
  - { type: titlecard, text: { title: The end } }`,
  'cards-only': 'items:\n  - { type: titlecard, text: { title: One } }\n  - { type: titlecard }',
  week: `
items:
  - { type: plex, contentId: "plex:1", days: weekdays, audio: { queue: ["plex:910"] } }
  - { type: plex, contentId: "plex:2", days: [Saturday, Sunday], audio: { queue: ["plex:911"] } }
  - { type: plex, contentId: "plex:3", days: "M•W•F" }
  - { type: plex, contentId: "plex:3", days: [] }`,
  nested: 'cover: "immich:p1"\naudio: { queue: ["plex:902"] }\nitems:\n  - { type: titlecard, text: { title: Of the outer } }\n  - { query: show }\n  - { query: songs }\n  - { query: no-such-query }\n  - { query: hello, days: Sunday }',
  'nested-music': 'items:\n  - { query: ambiance }\n  - { query: week, audio: { queue: ["plex:903"] } }',
  'nested-other-day': 'items:\n  - { query: songs, days: Sunday }\n  - { type: plex, contentId: "plex:1" }',
  'songs-other-day': 'items:\n  - { type: surround-segments, params: { works: sample/songs }, days: Sunday }\n  - { type: plex, contentId: "plex:1" }',
  'empty-with-music': 'items:\n  - { type: immich, params: { tags: [no-such-tag] }, audio: { queue: ["plex:904"] } }\n  - { type: plex, contentId: "plex:1", audio: { queue: ["plex:905"] } }',
  twice: 'items:\n  - { type: plex, contentId: "plex:1" }\n  - { type: plex, contentId: "plex:1" }\n  - { type: plex, contentId: "plex:1" }',
  reviewed: 'items:\n  - { type: reviewed-rotation, params: { program: sample, profile: tv, timeZone: America/Los_Angeles } }',
  'reviewed-with-music': 'audio: { queue: ["plex:900"] }\nitems:\n  - { type: reviewed-rotation, params: { program: sample, profile: tv, timeZone: America/Los_Angeles } }\n  - { type: plex, contentId: "plex:1" }',

  // Titles to look at.
  chosen: 'items:\n  - { type: titles, ids: ["films:3", "films:1", "films:9"] }',
  'a-list': 'items:\n  - { type: list, id: "menu:sample" }',
  latest: 'items:\n  - { type: newest, ids: ["shows:1", "shows:2"] }',
  'long-ago': 'items:\n  - { type: films, library: 6, ratings: [G], notPlayedFor: 90 }',
  everything: 'title: Everything\nitems:\n  - { type: titles, ids: ["films:3"] }\n  - { type: list, id: "menu:sample" }\n  - { type: newest, ids: ["shows:1"] }\n  - { type: films, library: 6, newest: 5 }',
  'nothing-in-it': 'items:\n  - { type: list, id: "menu:empty" }',

  // Both: what plays and what is looked at.
  both: 'items:\n  - { type: titles, ids: ["films:1"] }\n  - { type: plex, contentId: "plex:1" }',
};

export const QUERY_NAMES = Object.keys(FILES);
export const readFile = (name) => (Object.hasOwn(FILES, name) ? yaml.load(FILES[name]) : null);

const shot = (instance, id, at, more = {}) => ({
  id: `${instance}:${id}`, localId: id, title: `${at.slice(0, 10)} ${at.slice(11, 16).replace(':', '.')} ${id}`, mediaType: 'image', duration: 10,
  thumbnail: `/thumb/${id}`, mediaUrl: `/media/${id}`, metadata: { localDateTime: `${at}:00.000Z` }, who: [], tags: [], ...more,
});
const PHOTOS = {
  immich: () => [
    shot('immich', 'p1', '2020-03-04T10:00', { who: ['anna'] }), shot('immich', 'p2', '2021-03-04T10:05', { who: ['anna', 'ben'] }),
    shot('immich', 'p3', '2021-03-04T19:00', { who: ['ben'] }), shot('immich', 'p4', '2021-03-04T19:02', { who: ['anna'] }),
    shot('immich', 'p5', '2022-03-04T08:00', { who: ['anna', 'ben'] }), shot('immich', 'p6', '2022-03-05T08:00', { who: ['anna'], tags: ['also'] }),
    shot('immich', 'p7', '2026-03-04T08:00', { who: ['ben'], tags: ['also'] }),
    shot('immich', 'v1', '2021-07-01T09:00', { who: ['anna'], mediaType: 'video', duration: 60 }), shot('immich', 'v2', '2021-07-01T09:10', { who: ['anna'], mediaType: 'video', duration: 90 }),
    shot('immich', 'v3', '2021-03-04T11:00', { who: ['anna'], mediaType: 'video', duration: 15 }),
  ],
  archive: () => [
    shot('archive', 'a1', '1990-01-01T10:00', { tags: ['picked'] }), shot('archive', 'a2', '1991-01-01T10:00', { tags: ['picked', 'also'] }), shot('archive', 'a3', '1992-01-01T10:00', { tags: ['also'] }),
  ],
};
const photos = (instance) => ({
  search: async ({ mediaType, dateFrom, dateTo, personIds, tags }) => ({
    items: PHOTOS[instance]().filter(({ who, tags: its, mediaType: type, metadata: { localDateTime: at } }) => (!mediaType || type === mediaType)
      && (!dateFrom || (at >= dateFrom && at <= dateTo)) && (!personIds || personIds.every((id) => who.includes(id))) && (!tags || tags.some((tag) => its.includes(tag))))
      .map(({ who, tags: _tags, ...item }) => item),
  }),
});

const video = (id) => ({
  id, title: `Video ${id}`, mediaType: 'dash_video', duration: 600, thumbnail: `/thumb/${id}`, mediaUrl: `/media/${id}`,
  metadata: { type: 'episode', parentTitle: 'A series', Media: [{ Part: [{ Stream: [{ streamType: 2 }] }] }] },
});
const plex = {
  getItem: async (id) => (Number(id) < 800 ? video(`plex:${id}`) : null),
  // A series opens into its episodes.
  resolvePlayables: async (id) => (id === '3' ? [video('plex:31'), video('plex:32')] : [video(`plex:${id}`)]),
  describePlayback: () => ({ contentTimeline: { rendererStartSeconds: 0, contentStartSeconds: 0 } }),
};

const songs = (contentId, title) => ({
  contentId, title, year: 1950, segments: [
    { n: 1, name: 'First', kind: 'song', song: 'first', start: 10, end: 60, description: 'Said of it' }, { n: 2, name: 'Second', kind: 'song', song: 'second', start: 60, end: 120 },
    { n: 3, name: 'Clapping', kind: 'noise', start: 120, end: 130 }, { n: 4, name: 'Third', kind: 'song', song: `third ${contentId}`, start: 130, end: 200 },
  ],
});
const approved = (more = {}) => ({ status: 'approved', profiles: ['tv'], reviewer: 'someone', reviewedAt: '2026-01-01', evidence: 'seen', ...more });
const ROTATION = { groups: [
  { source: 'video', items: { 'plex:11': approved(), 'plex:12': approved(), 'plex:13': { ...approved(), status: 'refused' } } },
  { source: 'query:songs', items: { 'plex:21#1': approved({ segment: { start: 10, end: 60 } }), 'plex:22#4': approved({ segment: { start: 130, end: 200 } }), 'plex:22#1': approved({ segment: { start: 1, end: 2 } }) } },
] };

const file = (localId) => ({ id: `files:${localId}`, localId, title: localId, mediaType: 'video', duration: 300, thumbnail: `/thumb/${localId}`, metadata: { type: 'video' } });
const NEWS = { 'video/sample/one': ['20261228', '20261230'], 'video/sample/two': ['20261230', '20261229'] };
const fileAdapter = {
  mediaBasePath: '/no/such/folder',
  getList: async (folder) => [{ itemType: 'container', localId: `${folder}/old` }, ...(NEWS[folder] ?? []).map((day) => file(`${folder}/${day}.mp4`))],
  getItem: async (localId) => file(localId),
};

const film = (id, more = {}) => ({ id, title: `Film ${id}`, thumbnail: `/thumb/${id}`, metadata: { type: 'movie', contentRating: 'G', ...more } });
const LISTS = {
  'menu:sample': { children: [{ id: 'films:1', title: 'Our name for it', metadata: {} }, { id: 'app:clock', title: 'Clock', metadata: {} }, film('films:4'), { id: 'films:9', title: 'Gone', metadata: {} }] },
  'menu:empty': [],
};
const EPISODES = { 'shows:1': ['a', 'b', 'c'], 'shows:2': ['x'] };
const found = (id) => (/^films:[1-8]$/.test(id) ? { item: film(id), presence: 'found' } : { item: null, presence: 'missing' });
const contentCatalog = {
  resolveSource: (source, id) => (source === 'app' ? null : { source, localId: id }),
  readList: async (_, id) => LISTS[id] ?? null,
  getListPage: async (_, id, { skip, take }) => {
    const all = EPISODES[id]?.map((n) => ({ id: `shows:${n}`, title: `Part ${n}`, thumbnail: `/thumb/${n}`, metadata: { type: 'episode', parentTitle: id } }));
    return all ? { items: all.slice(skip, skip + take), total: all.length } : null;
  },
  // Films to look at are not opened here.
  plays: () => true,
  resolvePlayables: async ({ source }, localId) => (source === 'plex' ? plex.resolvePlayables(localId) : null),
  findItem: async (_, id) => (id.startsWith('plex:') ? { item: await plex.getItem(id.slice(5)), presence: 'found' } : found(id)),
  progressNamespace: async ({ source }) => source,
};
const FILMS = ['films:5', 'films:3', 'films:6', 'films:7', 'films:8', 'films:4'];

export const DISPLAYS = [
  { id: 'plain', name: 'Plain', query: 'everything' },
  { id: 'weekly', name: 'Weekly', query: 'everything', turn: 'weekly', pins: ['films:2', 'films:6'], leaveOut: ['films:7', 'films:2'] },
  { id: 'daily', name: 'Daily', query: 'long-ago', turn: 'daily', rows: 2 },
  { id: 'holiday', name: 'Holiday', query: 'chosen', up: { from: '11-15', to: 'epiphany' }, turn: 'never' },
  { id: 'spring', name: 'Spring', query: 'chosen', up: { from: '03-01', to: '05-31' } },
  { id: 'pin-with-our-name', query: 'a-list', pins: ['films:1'] },
  { id: 'pin-only-the-list-knows', query: 'a-list', pins: ['app:clock', 'films:1'] },
  { id: 'pin-also-left-out', query: 'a-list', pins: ['app:clock'], leaveOut: ['app:clock'] },
  { id: 'pin-nobody-has', query: 'a-list', pins: ['films:9', 'app:clock'] },
  { id: 'pins-only', name: 'Pins', query: 'nothing-in-it', pins: ['films:8', 'films:9'] },
];

/** Everything the two old readers and the model read with. Each call gives sources of its own. */
export function sampleHousehold() {
  const registry = {
    get: (name) => (Object.hasOwn(PHOTOS, name) ? photos(name) : name === 'plex' ? { getFilms: async () => ({ items: FILMS.map((id) => film(id)) }), getFilmLibraries: async () => [] } : null),
    resolve: (id) => (/^plex:/.test(id) ? { adapter: plex, localId: id.slice(5) } : null),
  };
  const savedQueryService = new SavedQueryService({ readQuery: readFile, listQueries: () => QUERY_NAMES });
  const queryReading = {
    savedQueryService, registry, fileAdapter,
    mediaProgressMemory: { findProgress: vi.fn(async (id) => (String(id).includes('two/20261230') ? { percent: 95 } : null)) },
    surroundSegments: { read: () => [songs('plex:21', 'A concert'), songs('plex:22', 'Another concert')] },
    rotationStore: { read: (program) => (program === 'sample' ? ROTATION : null) },
  };
  return { registry, savedQueryService, queryReading, contentCatalog };
}
