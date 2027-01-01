// A sample household built from the cases the Library has to survive, served
// to the page in place of a station. Nothing here is real: every name, title
// and picture is made up, and every answer is given by the test itself.
//
// What it holds on purpose:
// - an Up next of mixed art shapes (poster, wide, square), among them a programme with a
//   square cover and a saved query with a tall one, which stands whole in a query's square frame;
// - an item with no art, an item with no title, a 90-character title;
// - a list of one square cover among four posters (what the den screen played earlier);
// - a screen whose name equals its room ("Kitchen" in "Kitchen");
// - a section with one item (Favourites) and one with none (today's picks).
import { buildDeviceStateReplayComplete } from '../../../../../shared/contracts/media/envelopes.mjs';
import { withArt } from '../../../../../__capabilities/content-catalog/server/media-terms.mjs';
import { shellAnswer } from '../appShell.fixture.mjs';
import { displaysAnswer } from './displays.fixture.mjs';

export const LONG_TITLE = 'The Remarkably Long and Winding Chronicle of the Lighthouse Keepers of the Northern Shores';
/** A device named with more words than any header has room for. */
export const LONG_DEVICE_NAME = 'Upstairs hall tablet by the linen cupboard';

const SHAPES = { poster: [400, 600], wide: [640, 360], square: [500, 500] };
const TINTS = ['#3b5b7a', '#7a4b3b', '#4b7a55', '#6a4b7a', '#7a6f3b', '#3b6f7a'];

/** A made-up cover of a known natural size, so the page reports real dimensions. */
export function artBody(name) {
  const [shape, index = '0'] = name.replace(/\.svg$/, '').split('-');
  const [width, height] = SHAPES[shape] ?? SHAPES.square;
  const tint = TINTS[Number(index) % TINTS.length];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`
    + `<rect width="100%" height="100%" fill="${tint}"/>`
    + `<rect x="8" y="8" width="${width - 16}" height="${height - 16}" fill="none" stroke="#fff" stroke-width="8"/>`
    + `<circle cx="${width / 2}" cy="${height / 2}" r="${Math.min(width, height) / 4}" fill="#fff" opacity="0.7"/></svg>`;
}
const art = (shape, index) => `/fixture-art/${shape}-${index}.svg`;
/** The `art` a station says for an item: its picture's address, and a shape by what the item is. */
const artSaid = (entry) => withArt(entry).art;

const hoursAgo = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString();

// One entry per case. `title: null` is the item with no title.
export const FILM = { contentId: 'plex:101', title: 'The Paper Kite', type: 'movie', thumbnail: art('poster', 0), duration: 5400 };
const EPISODE = { contentId: 'plex:102', title: 'Low Tide', type: 'episode', thumbnail: art('wide', 1), duration: 1500, grandparentTitle: 'Harbour Lights', parentIndex: 1, itemIndex: 3 };
const ALBUM = { contentId: 'plex:103', title: 'Songs for a Slow Morning', type: 'album', thumbnail: art('square', 2) };
// The one item with no art. It has no picture at all, which is not the same as a picture that failed.
const NO_ART = { contentId: 'plex:104', title: 'A Film With No Poster', type: 'movie', thumbnail: null, duration: 4800 };
const NO_TITLE = { contentId: 'plex:105', title: null, type: 'movie', thumbnail: art('poster', 3), duration: 4200 };
const LONG = { contentId: 'plex:106', title: LONG_TITLE, type: 'movie', thumbnail: art('poster', 4), duration: 7200 };
const PROGRAM = { contentId: 'program:sample-mornings', title: 'Sample Mornings', type: 'program', thumbnail: art('square', 5) };
const QUERY = { contentId: 'query:sample-shorts', title: 'Sample Shorts', type: 'query', thumbnail: art('poster', 6) };
export const CASES = Object.freeze([FILM, PROGRAM, QUERY, EPISODE, ALBUM, NO_ART, NO_TITLE, LONG].map((entry) => withArt(entry)));

const PARTWAY_ON = { 0: 'den-tv', 3: 'playroom-tv' };
// The server leaves out of Up next what it cannot name.
const NAMED = CASES.filter((entry) => entry.title);
const suggestion = (entry) => ({ ...withArt(entry), id: entry.contentId, kind: 'item' });
const carried = (entry, index) => ({
  ...entry, playhead: 600, percent: 20 + index * 10, finished: false, lastPlayed: hoursAgo(2 + index * 20), playedOn: { deviceId: `fleet:${PARTWAY_ON[index] ?? 'den-tv'}` },
  // The first two were stopped before their end, each on a device of its own; the rest are only next.
  ...(PARTWAY_ON[index] && { reason: 'unfinished', spots: [{ deviceId: `fleet:${PARTWAY_ON[index]}`, playhead: 600, duration: entry.duration ?? 1800, open: true, lastPlayed: hoursAgo(2 + index * 20) }] }),
});
const PICKS = [
  { ...FILM, contentId: 'plex:121', title: 'Sample Film 2', thumbnail: art('poster', 1), text: 'Not watched yet' },
  { ...ALBUM, contentId: 'plex:131', title: 'Rain on the Roof', text: 'A favourite, last played 70 days ago' },
  { ...EPISODE, contentId: 'plex:132', title: 'High Water', thumbnail: art('wide', 4), text: 'Next in Harbour Lights' },
  { ...LONG, contentId: 'plex:133', text: 'Added this week' },
  { ...NO_ART, contentId: 'plex:134', title: 'The Quarry', text: 'Not watched yet' },
].map(({ text, ...entry }) => ({ ...suggestion(entry), reason: { code: 'unwatched', text } }));
const OCCASIONS = [
  { id: 'program:sample-mornings', name: 'Sample Mornings', target: 'program:sample-mornings', kind: 'program', mode: 'start', usualScreen: 'fleet:kitchen' },
  { id: 'menu:sample-films', name: 'Family film night', target: 'menu:sample-films', kind: 'menu', mode: 'pick', usualScreen: 'fleet:den-tv' },
  { id: 'agenda:sample-evening', name: 'Sunday evening', target: 'agenda:sample-evening', kind: 'agenda', mode: 'pick', usualScreen: 'fleet:den-tv' },
];
const row = (entry, extra = {}) => ({
  id: entry.contentId, title: entry.title, type: entry.type, itemType: 'leaf', duration: entry.duration ?? null,
  thumbnail: entry.thumbnail, art: artSaid(entry), ...extra,
});

const LIBRARY_PATH = 'plex/library/sections/6/all';
const library = (n, title, type) => ({ id: `plex:library/sections/${n}/all`, title, type, itemType: 'container', sourceType: 'librarySection' });
// The shelves of the Catalog (`GET /api/v1/library`): `[key, title, count, from]`.
const shelf = ([key, title, count, from, more]) => ({ key, title, word: null, kind: null, art: null, covers: [], ...(count === null ? {} : { count }), from: [from ?? `plex:item:${key}`], ...more });
const SHELVES = [
  ['Your lists', [['playlists', 'Playlists', 14, 'plex:playlists'], ['programs', 'Programs', 6, 'program:']]],
  ['Watch', [['movies', 'Movies', 3656, 'plex:6', { kind: 'film' }], ['tv', 'TV Shows', 247, 'plex:8', { kind: 'show' }], ['documentaries', 'Documentaries', 312, undefined, { kind: 'film' }], ['stage', 'Stage', 88, undefined, { kind: 'film' }], ['slow-tv', 'Slow TV', null]]],
  ['Listen', [['music', 'Music', 1204, 'plex:9', { kind: 'music' }], ['audiobooks', 'Audiobooks', 71, undefined, { kind: 'book' }], ['kids-stories', LONG_TITLE, 45], ['ambient', 'Ambient', 19, undefined, { kind: 'music' }]]],
  ['Read', [['poetry', 'Poetry', 32, 'readalong:poetry', { kind: 'poems', opens: 'text:poem' }], ['books', 'Books', 480, 'komga:lib:a'], ['comics', 'Comics', 96, 'komga:lib:b'], ['magazines', 'Magazines', 8, 'komga:lib:c']]],
  ['Learn', [['lectures', 'Lectures', 57, undefined, { kind: 'course' }], ['cooking', 'Cooking', 23, undefined, { kind: 'course' }]]],
].map(([title, shelves]) => ({ title, shelves: shelves.map(shelf) }));
const MOVIES_SHELF = { shelf: { key: 'movies', title: 'Movies', word: 'Films', kind: 'film', from: ['plex:6'] },
  panels: [{ key: 'all', title: 'Movies', count: 12 }, { key: 'collections', title: 'Collections', count: 3 }, { key: 'genres', title: 'Genres', count: 35 }, { key: 'decades', title: 'Decades', count: 14 }], panel: 'all' };
const LIBRARIES = [library(6, 'Movies', 'movie'), library(8, 'TV Shows', 'show'), library(9, 'Music', 'artist')];
// A library of mostly posters with one wide picture among them, and each awkward case.
const LIBRARY_ROWS = [
  row(FILM, { year: 1962 }),
  row({ ...EPISODE, type: 'movie', title: 'A Wide Picture Among Posters' }),
  row(NO_ART),
  row(NO_TITLE),
  row(LONG),
  ...Array.from({ length: 7 }, (_, index) => row(
    { contentId: `plex:${120 + index}`, title: `Sample Film ${index + 1}`, type: 'movie', thumbnail: art('poster', index), duration: 5400 },
  )),
];

// One square cover among four posters, one under another: each once had a width of its own.
export const SQUARE_AMONG_POSTERS = Object.freeze([FILM, LONG, PROGRAM, NO_TITLE, { ...FILM, contentId: 'plex:121', title: 'Sample Film 2', thumbnail: art('poster', 1) }]
  .map((entry) => withArt(entry)));

const sitting = (id, screen, label, startedAt, items, kind = 'media') => ({
  id: `fleet:${screen}|${startedAt}`, deviceId: `fleet:${screen}`, screenId: screen, kind, surface: 'media', launchedFrom: null, origin: null,
  startedAt, lastStartedAt: items.at(-1)?.startedAt ?? startedAt, count: items.length, label, audience: [], items,
});
const played = (entry, startedAt) => ({ contentId: entry.contentId, title: entry.title, thumbnail: entry.thumbnail, art: artSaid(entry), type: entry.type, startedAt });

// A house with a screen or speaker in most rooms: a short list hides how far a late line pushes the rest.
// Each one takes content (`content_control`), or no list of devices to play on would name it.
const SCREENS = [
  { id: 'den-tv', name: 'Den TV', room: 'Den', type: 'shield-tv' },
  // The screen whose name equals its room.
  { id: 'kitchen', name: 'Kitchen', room: 'Kitchen', type: 'android-tablet' },
  { id: 'study-speaker', name: 'Study speaker', room: 'Study', type: 'speaker' },
  { id: 'playroom-tv', name: 'Playroom TV', room: 'Playroom', type: 'shield-tv' },
  { id: 'office-screen', name: 'Office screen', room: 'Office', type: 'linux-pc' },
  { id: 'hall-tablet', name: 'Hall tablet', room: 'Upstairs hall', type: 'android-tablet' },
  { id: 'garage-screen', name: 'Garage screen', room: 'Garage', type: 'linux-pc' },
  { id: 'porch-speaker', name: 'Porch speaker', room: 'Porch', type: 'speaker' },
];

// What a full house has besides, for the pages that list every device.
const MORE_SCREENS = [
  { id: 'lounge-tv', name: 'Living Room TV', room: 'Living Room', type: 'shield-tv' },
  { id: 'gym-tv', name: 'Garage Gym TV', room: 'Garage', type: 'linux-pc' },
  { id: 'piano-tablet', name: 'Piano tablet', room: 'Lounge', type: 'android-tablet' },
  { id: 'blue-headphones', name: 'Blue headphones', type: 'speaker' },
  { id: 'browser:laptop', name: null, type: 'browser' },
  { id: 'browser:desk', name: null, type: 'browser' },
];

/** The screens as this household names them; with `everyDevice`, all of a full house; with `longNames`, the hall tablet has a long one (the name given, else LONG_DEVICE_NAME) and is the destination. */
const screensIn = ({ longNames = false, everyDevice = false }) => [...SCREENS, ...(everyDevice ? MORE_SCREENS : [])].map((screen) => (longNames && screen.id === 'hall-tablet' ? { ...screen, name: typeof longNames === 'string' ? longNames : LONG_DEVICE_NAME } : screen));
/** The film the den screen plays, when it plays one. */
const filmOn = ({ longNames = false }) => (longNames ? LONG : FILM);

/** The frame a playing screen publishes about itself. */
export function playingFrame(deviceId = 'den-tv', film = FILM) {
  const STATE_ITEM = { queueItemId: 'q1', contentId: film.contentId, title: film.title, format: 'video', duration: film.duration, thumbnail: film.thumbnail, art: artSaid(film) };
  const ts = new Date().toISOString();
  return {
    topic: `device-state:${deviceId}`, deviceId, ts,
    snapshot: {
      sessionId: deviceId, state: 'playing', position: 620, currentItem: STATE_ITEM,
      queue: { items: [STATE_ITEM], currentIndex: 0, upNextCount: 0 },
      config: { shader: null, shuffle: false, repeat: 'off', volume: 50, playbackRate: 1 },
      meta: { ownerId: deviceId, updatedAt: ts, playbackOwner: {
        ownerInstanceId: deviceId, playbackRevision: 1, queueRevision: 1, sessionId: deviceId,
        contentId: STATE_ITEM.contentId, queueItemId: STATE_ITEM.queueItemId,
      } },
    },
  };
}

/** The frame of a screen that is on and plays nothing. */
export function idleFrame(deviceId) {
  const { snapshot, ...frame } = playingFrame(deviceId);
  const playbackOwner = { ...snapshot.meta.playbackOwner, contentId: null, queueItemId: null };
  return { ...frame, snapshot: {
    ...snapshot, state: 'idle', position: 0, currentItem: null,
    queue: { items: [], currentIndex: -1, upNextCount: 0 }, meta: { ...snapshot.meta, playbackOwner },
  } };
}

/** What `states` says of one device: { state, film: its place among CASES, ageMs: how long it has been silent, activity: what else is on it, revision: of a later answer }. */
function stateFrame(deviceId, { state, film = 0, ageMs = 0 }) {
  if (state === 'idle') return { ...idleFrame(deviceId), ageMs };
  const frame = playingFrame(deviceId, CASES[film]);
  return { ...frame, ageMs, snapshot: { ...frame.snapshot, state } };
}

/**
 * What the station sends back for one message from the page: for a subscribe
 * that names screens' states, the last report of each screen that has one,
 * then the message that says it has finished (`subscribeClient` in
 * WebSocketEventBus.mjs).
 */
export function subscribeReplies(message, { playing, inUse = false, longNames, states = {}, house = null }) {
  if (message?.type !== 'bus_command' || message.action !== 'subscribe') return [];
  const topics = (message.topics ?? []).filter((topic) => topic.startsWith('device-state:'));
  if (!topics.length) return [];
  const reports = {
    ...(playing && { 'device-state:den-tv': playingFrame('den-tv', filmOn({ longNames })) }), ...(inUse && { 'device-state:hall-tablet': idleFrame('hall-tablet') }),
    ...Object.fromEntries(Object.entries(states).map(([id, said]) => [`device-state:${id}`, stateFrame(id, said)])),
    ...Object.fromEntries((house?.ids() ?? []).map((id) => [`device-state:${id}`, house.frame(id)])),
  };
  return [
    ...topics.filter((topic) => reports[topic]).map((topic) => ({ ageMs: 0, ...reports[topic], reason: 'initial' })),
    buildDeviceStateReplayComplete({ topics }),
  ];
}

/**
 * How long each answer takes. A station does not answer at once, and a page
 * that only holds still when it does has not been measured. The order is
 * fixed so two runs meet the same sequence; `latencyFor` gives the same reads
 * in the opposite order.
 */
export const LATENCY_MS = Object.freeze({
  shell: 40, config: 120, screens: 180, devices: 220, carryOn: 300, list: 300, info: 260,
  suggestions: 360, history: 400, picks: 450, occasions: 500, displays: 350, recent: 650, other: 150, 'known-empty': 150, art: 600,
  activity: 80, lateActivity: 350, activityHold: 5000, socket: 300, replay: 50, screenReport: 400, houseGoesAway: 1500,
});

// The reads whose order can differ from one house, or one evening, to the next.
const DATA_PACES = ['config', 'screens', 'devices', 'carryOn', 'list', 'info', 'suggestions', 'history', 'picks', 'occasions', 'displays', 'recent', 'other', 'known-empty'];
const DATA_SPAN = Math.min(...DATA_PACES.map((pace) => LATENCY_MS[pace])) + Math.max(...DATA_PACES.map((pace) => LATENCY_MS[pace]));

/**
 * How long one answer takes under an arrival order. `reversed` mirrors the
 * data reads: the first to arrive becomes the last. What each screen is in use
 * for is read in two steps, three screens at a time, so it is late by a time of
 * its own: after the screens' states, inside the time the page gives it. The
 * page's own start, its pictures and its socket keep their time.
 * @param {string} pace @param {'planned'|'reversed'} [order]
 */
export function latencyFor(pace, order = 'planned') {
  if (pace === 'activity' && order === 'reversed') return LATENCY_MS.lateActivity;
  return order === 'reversed' && DATA_PACES.includes(pace) ? DATA_SPAN - LATENCY_MS[pace] : LATENCY_MS[pace];
}

const ACTIVITY_REVISION = 7;
// Something is on that is no playback, so it shows only in this read and never in the screen's state.
const LESSON = { id: 'learning.session', schema: 'learning.session', version: 1, label: 'Fractions', primary: true, payload: { courseId: 'fractions', phase: 'lesson' } };

/**
 * What one screen is in use for, as `GET /device/:id/activities` answers
 * (`readActivities` in the device router): 401 when nobody is signed in; the
 * summary, then its rows, of one revision; and a read that names the revision
 * it already has is held until it changes, five seconds at most.
 */
function activityAnswer(deviceId, query, { signedIn, playing, inUse, longNames, states = {}, house = null }) {
  if (!signedIn) return ['activity', null, 401];
  const now = Date.now();
  const live = house?.frame(deviceId)?.snapshot;
  if (live) {
    const on = live.currentItem && { id: 'media.playback', schema: 'media.playback', version: 1, label: live.currentItem.title, primary: true, payload: live };
    return ['activity', { version: 1, deviceId, revision: house.revision, observedAt: now, lastContactAt: now, status: {}, activities: on ? [on] : [] }];
  }
  const said = states[deviceId];
  const revision = said?.revision ?? ACTIVITY_REVISION;
  // Heard from only where it has said something.
  const heardAt = said ? now - (said.ageMs ?? 0) : (deviceId === 'den-tv' && playing) || (deviceId === 'hall-tablet' && inUse) ? now : null;
  const on = {
    'den-tv': playing && { id: 'media.playback', schema: 'media.playback', version: 1, label: filmOn({ longNames }).title, primary: true, payload: playingFrame('den-tv', filmOn({ longNames })).snapshot },
    'hall-tablet': inUse && LESSON,
  }[deviceId] || said?.activity || (said && said.state !== 'idle' && { id: 'media.playback', schema: 'media.playback', version: 1, label: CASES[said.film].title, primary: true, payload: stateFrame(deviceId, said).snapshot });
  const page = {
    version: 1, deviceId, revision, observedAt: now, ...(heardAt && { lastContactAt: heardAt }), status: said?.ageMs > 120_000 ? { reachable: false } : {},
    activities: on ? [on] : [],
  };
  return [query.get('since') === String(revision) ? 'activityHold' : 'activity', page];
}

/**
 * The household's answer to one read, as [how long it takes, the body, the
 * status when it is not 200], or null when it has no case for the read. Never an empty answer by default: a
 * read the page renamed must be noticed, not fed nothing.
 */
export function answerFor(pathname, search, { signedIn, playing, inUse = false, longNames = false, onDisplay = false, fullToday = false, everyDevice = false, failedStart = null, states = {}, house = null }) {
  const path = decodeURIComponent(pathname).replace(/^\/api\/v1\//, '');
  if (path === 'auth/context') {
    return ['shell', { needsSetup: false, browserAccess: signedIn ? { signedIn: true, apps: ['admin', 'finance'] } : { signedIn: false, apps: [] } }];
  }
  if (path === 'supervision/bootstrap') return ['shell', shellAnswer(pathname)];
  if (path === 'media/config') return ['config', { searchScopes: [
    { key: 'all', label: 'All' },
    { key: 'films', label: 'Films', icon: 'movie', params: 'source=plex&plex.libraryId=6' },
    { key: 'series', label: 'Series', icon: 'tv', params: 'source=plex&plex.libraryId=8' },
    { key: 'music', label: 'Music', icon: 'music', params: 'source=plex&plex.libraryId=9' },
  ] }];
  if (path === 'media/screens') return ['screens', { screens: screensIn({ longNames, everyDevice }).map(({ id, name, room }) => ({ id: id.includes(':') ? id : `fleet:${id}`, name, room })) }];
  if (path === 'device/config') return ['devices', { devices: Object.fromEntries(screensIn({ longNames, everyDevice }).filter(({ type }) => type !== 'browser').map(({ id, name, type }) => [id, { name, type, fleet: true, content_control: { provider: 'dayside-android' } }])) }];
  // Every configured screen's summary in one answer; its rows are read from the screen.
  if (path === 'device/activities') {
    if (!signedIn) return ['activity', null, 401];
    const ids = screensIn({ longNames, everyDevice }).filter(({ type }) => type !== 'browser').map(({ id }) => id);
    return ['activity', { withheld: 0, devices: ids.map((id) => activityAnswer(id, new URLSearchParams(), { signedIn, playing, inUse, longNames, states, house })[1]) }];
  }
  if (path === 'media/suggestions') return ['suggestions', { generatedAt: '2026-01-01T00:00:00.000Z', degraded: false, unresolved: 0, rows: [
    { id: 'carry-on', title: 'Up next', items: NAMED.map(suggestion) },
    // The section with one item.
    { id: 'favourites', title: 'Favourites', items: [suggestion(ALBUM)] },
  ] }];
  if (path === 'media/household/carry-on') return ['carryOn', {
    degraded: false, unresolved: 0, items: NAMED.map(carried),
    nowOn: [
      ...(playing ? [{ ...withArt(filmOn({ longNames })), deviceId: 'fleet:den-tv', playhead: 620 }] : []),
      ...(house?.ids() ?? []).map((id) => [id, house.frame(id).snapshot]).filter(([, { currentItem }]) => currentItem)
        .map(([id, { currentItem, position }]) => ({ ...currentItem, deviceId: `fleet:${id}`, playhead: Math.round(position) })),
    ],
  }];
  if (path === 'media/household/favourites') return ['other', { items: [{ id: ALBUM.contentId, kind: 'item', title: ALBUM.title, thumbnail: ALBUM.thumbnail, art: artSaid(ALBUM), type: ALBUM.type }] }];
  // The sections with none, unless the household has a full day.
  if (path === 'media/picks') return ['picks', { date: '2026-01-01', items: fullToday ? PICKS : [] }];
  const displays = /^media\/displays(?:\/([^/]+))?$/.exec(path);
  if (displays) return ['displays', ...displaysAnswer(displays[1], search, { onDisplay })];
  if (path === 'media/occasions') return ['occasions', { occasions: fullToday ? OCCASIONS : [] }];
  if (path === 'queue/program/sample-mornings') return ['list', { items: [row(ALBUM, { duration: 900 })], totalDuration: 900, whole: { count: 2, totalDuration: 2400, thumbnail: null } }];
  if (path === 'list/menu/sample-films') return ['list', { title: 'Family film night', items: [row(LONG), row(FILM)], total: 2 }];
  if (path === 'list/agenda/sample-evening') return ['list', { title: 'Sunday evening', items: [row(EPISODE)], total: 1 }];
  if (path === 'media/started-by') return ['other', { screens: [] }];
  if (path === 'media/household/history') {
    const first = hoursAgo(3);
    const second = hoursAgo(27);
    return ['history', { tz: 'UTC', degraded: false, sittings: [
      sitting('a', 'den-tv', 'Evening in the den', first, [played(FILM, first), played(EPISODE, hoursAgo(2.5)), played(ALBUM, hoursAgo(2))]),
      sitting('b', 'kitchen', LONG_TITLE, second, [played(LONG, second), played(NO_ART, hoursAgo(26)), played(NO_TITLE, hoursAgo(25))]),
      // The newest play of each: one left near its end, one finished.
      sitting('d', 'den-tv', FILM.title, hoursAgo(1), [{ ...played(FILM, hoursAgo(1)), place: { playhead: 4800, duration: 5400, finished: false } }]),
      sitting('e', 'kitchen', EPISODE.title, hoursAgo(2), [{ ...played(EPISODE, hoursAgo(2)), parentIndex: 1, itemIndex: 3, grandparentTitle: EPISODE.grandparentTitle, place: { playhead: 1490, duration: 1500, finished: true } }]),
      sitting('c', 'study-speaker', 'Songs for a Slow Morning', hoursAgo(50), [played(ALBUM, hoursAgo(50))], 'ambient'),
    ] }];
  }
  if (path === 'library') return ['list', { groups: SHELVES }];
  if (path === 'list/' || path === 'list') return ['list', { items: [
    { id: 'plex:', title: 'plex', itemType: 'container' },
    { id: 'singalong:', title: 'singalong', itemType: 'container' },
    // A source with nothing in it.
    { id: 'files:', title: 'files', itemType: 'container' },
  ], total: 3 }];
  if (path === 'list/plex') return ['list', { items: LIBRARIES, total: LIBRARIES.length }];
  if (path === 'list/singalong') return ['list', { items: [{ id: 'singalong:hymn', title: 'Hymns', itemType: 'container' }], total: 1 }];
  if (path === 'list/files') return ['list', { items: [], total: 0 }];
  if (path === `list/${LIBRARY_PATH}/expand` || path === `list/${LIBRARY_PATH}` || path === 'library/shelf/movies') {
    const query = new URLSearchParams(search);
    const skip = Number(query.get('skip')) || 0;
    const take = Number(query.get('take')) || LIBRARY_ROWS.length;
    return ['list', { items: LIBRARY_ROWS.slice(skip, skip + take), total: LIBRARY_ROWS.length, ...(path.startsWith('library/') && MOVIES_SHELF) }];
  }
  if (path === 'list/plex/library/sections/6/recentlyAdded') return ['recent', { items: LIBRARY_ROWS.slice(5, 9), total: 4 }];
  if (path === 'list/plex/library/sections/6/firstCharacter') {
    const letters = [...new Set(LIBRARY_ROWS.map(({ title }) => title?.[0]?.toUpperCase()).filter(Boolean))].sort();
    return ['list', { items: letters.map((title) => ({ id: `plex:library/sections/6/firstCharacter/${title}`, title, itemType: 'container' })), total: letters.length }];
  }
  if (/^list\/plex\/library\/sections\/\d+\//.test(path)) return ['list', { items: [], total: 0 }];
  if (path === `info/${LIBRARY_PATH}`) return ['info', { id: `plex:library/sections/6/all`, title: 'Movies', type: 'movie', itemType: 'container', capabilities: ['listable'] }];
  const item = /^info\/(plex|program|query)\/([\w-]+)$/.exec(path);
  if (item) {
    const entry = CASES.find((candidate) => candidate.contentId === `${item[1]}:${item[2]}`) ?? { contentId: `${item[1]}:${item[2]}`, title: `Sample Film ${item[2]}`, type: 'movie', thumbnail: art('poster', 1), duration: 5400 };
    return ['info', {
      id: entry.contentId, contentId: entry.contentId, title: entry.title, type: entry.type, itemType: 'leaf', thumbnail: entry.thumbnail, art: artSaid(entry),
      duration: entry.duration ?? null, capabilities: ['playable', 'displayable'], format: 'video',
      metadata: { type: entry.type, year: 1962, summary: 'A made-up film about a kite, a long afternoon and a lighthouse. It exists to fill a page with a paragraph of ordinary length.' },
    }];
  }
  if (path === 'media/household/recent') return ['other', { items: CASES.slice(0, 3).map((entry, index) => ({ ...entry, lastPlayed: hoursAgo(3 + index), playedOn: { deviceId: `fleet:${SCREENS[index * 2].id}` } })) }];
  if (path === 'media/screens/den-tv/played-earlier') return ['other', { deviceId: 'fleet:den-tv', items: SQUARE_AMONG_POSTERS.map((entry, index) => ({ ...entry, startedAt: hoursAgo(3 + index) })) }];
  // Read per screen; this household has nothing to say in any of them.
  if (/^media\/screens\/[^/]+\/played-earlier$/.test(path)) return ['other', { items: [] }];
  if (/^media\/screens\/[^/]+\/started-by$/.test(path)) return ['other', { startedBy: null }];
  if (/^device\/[^/]+\/meetings\/zoom$/.test(path)) return ['other', { available: false }];
  // No screen of this household keeps a sound mix.
  if (/^device\/[^/]+\/mix$/.test(path)) return ['known-empty', null, 404];
  const started = house && /^device\/([^/]+)\/start-status$/.exec(path)?.[1];
  if (started) return ['other', { ok: true, status: house.startStatus(started) }];
  if (failedStart && path === `device/${failedStart}/start-status`) return ['other', { status: { phase: 'failed', step: 'power', error: 'timeout', contentId: FILM.contentId, updatedAt: hoursAgo(0.1) } }];
  if (/^device\/[^/]+\/start-status$/.test(path)) return ['known-empty', {}];
  const activities = /^device\/([^/]+)\/activities$/.exec(path);
  if (activities) return activityAnswer(activities[1], new URLSearchParams(search), { signedIn, playing, inUse, longNames, states, house });
  return null;
}

/** The writes a page makes by itself as it opens. Anything else it sends has no answer here. */
const EXPECTED_WRITES = [/^POST device\/[^/]+\/(activities|prepare)$/, /^POST media\/screens\/announce$/];

/** The way from a page to the house, for `conditions.link`: `down()` cuts the live link and every read, `up()` lets both through again. */
export function createLink({ isDown = false } = {}) {
  const open = new Set();
  const cut = (socket) => socket.close({ code: 1011, reason: 'gone' });
  const link = {
    isDown,
    /** False when the way is cut: the socket is closed at once. */
    hold(socket) {
      if (link.isDown) { cut(socket); return false; }
      open.add(socket);
      return true;
    },
    down() { link.isDown = true; for (const socket of open) cut(socket); open.clear(); },
    up() { link.isDown = false; },
  };
  return link;
}

/**
 * Answer every request the Library makes from this household, and nothing
 * from anywhere else.
 *
 * Returns what the page was actually given, for a row to record beside what
 * was planned: `unanswered` (requests with no case here; each got a 404),
 * `delivered.signedIn`, `delivered.answered` (the reads answered so far),
 * `delivered.socketClosedAt` (the page's clock at that moment) and
 * `delivered.socketClosed` (true once THIS household dropped the live link;
 * it does so only when `conditions.dropSocket` asks, so otherwise the house
 * never goes away and any "lost touch" warning is false).
 *
 * Every answer waits its time, then for the page to have painted, and answers
 * land one at a time. So the page always draws the state before an answer and
 * then the state after it, on a fast machine and on a starved one alike.
 * @param {import('@playwright/test').Page} page
 * @param {{signedIn: boolean, firstUseCard: boolean, playing: boolean, inUse?: boolean, longNames?: boolean|string, onDisplay?: boolean, everyDevice?: boolean, states?: object, failedStart?: string, dropSocket?: boolean, house?: ReturnType<typeof import('./liveHouse.fixture.mjs').createLiveHouse>, link?: ReturnType<typeof createLink>, answerOrder?: 'planned'|'reversed'}} conditions
 */
export async function serveHousehold(page, origin, conditions) {
  const unanswered = new Set();
  const delivered = { signedIn: null, answered: new Set(), socketClosed: false, socketClosedAt: null };
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const painted = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    .catch(() => { /* between documents, or the page has gone */ });
  let turn = Promise.resolve();
  const inTurn = (deliver) => {
    const mine = turn.then(painted).then(deliver);
    turn = mine.catch(() => {});
    return mine;
  };

  await page.context().route('**/*', (route) => (
    new URL(route.request().url()).origin === origin ? route.fallback() : route.abort()
  ));
  // A browser a program drives is never asked for a name; this one passes as a person's.
  if (conditions.firstUseCard) await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false, configurable: true }));
  if (conditions.longNames) await page.addInitScript(() => localStorage.setItem('media-app.cast-target', JSON.stringify({ mode: 'transfer', targetIds: ['hall-tablet'], here: false })));
  // The live link opens a moment after the page first draws, as it does over
  // a network: a page is drawn before its socket has finished connecting.
  await page.routeWebSocket('**/*', async (socket) => {
    // Once this household has gone away it stays away: a second socket never opens.
    if (conditions.link && !conditions.link.hold(socket)) return;
    if (delivered.socketClosed) { await page.waitForEvent('close', { timeout: 0 }).catch(() => {}); return; }
    // The station answers a subscribe at once, so subscribes sent together are answered together.
    const heard = [];
    socket.onMessage((raw) => {
      let message;
      try { message = JSON.parse(raw); } catch { return; }
      heard.push(message);
      if (heard.length > 1) return;
      wait(LATENCY_MS.replay).then(() => inTurn(() => {
        for (const reply of heard.splice(0).flatMap((each) => subscribeReplies(each, conditions))) socket.send(JSON.stringify(reply));
      })).catch(() => { /* the page has gone */ });
    });
    await page.waitForSelector('[data-testid$="-view"], [data-testid="peek-panel"], [data-testid="fleet-loading"]', { state: 'attached', timeout: 30_000 }).catch(() => {});
    await wait(LATENCY_MS.socket);
    await inTurn(() => {});
    if (conditions.playing) {
      wait(LATENCY_MS.screenReport).then(() => inTurn(() => socket.send(JSON.stringify(playingFrame('den-tv', filmOn(conditions)))))).catch(() => { /* the page has gone */ });
    }
    if (conditions.house) {
      const leave = conditions.house.join((message) => inTurn(() => socket.send(JSON.stringify(message))).catch(() => { /* the page has gone */ }));
      socket.onClose(leave);
      page.once('close', leave);
    }
    if (conditions.dropSocket) {
      wait(LATENCY_MS.houseGoesAway).then(() => inTurn(async () => {
        delivered.socketClosedAt = await page.evaluate(() => performance.now());
        delivered.socketClosed = true;
        return socket.close({ code: 1011, reason: 'gone' });
      })).catch(() => {});
    }
  });
  await page.route('**/fixture-art/*.svg', async (route) => {
    await wait(LATENCY_MS.art);
    await inTurn(() => route.fulfill({ contentType: 'image/svg+xml', body: artBody(new URL(route.request().url()).pathname.split('/').pop()) }))
      .catch(() => { /* the page moved on before the picture */ });
  });
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const { pathname, search } = new URL(request.url());
    if (conditions.link?.isDown) return route.abort('internetdisconnected').catch(() => {});
    const path = decodeURIComponent(pathname).replace(/^\/api\/v1\//, '');
    const refuse = () => {
      unanswered.add(`${request.method()} ${decodeURIComponent(pathname)}`);
      return route.fulfill({ status: 404, json: { error: 'The sample household has no answer for this request' } }).catch(() => {});
    };
    const query = new URLSearchParams(search);
    const byDevice = conditions.house?.answer(request.method(), path, query, request.method() === 'GET' ? null : request.postDataJSON());
    if (byDevice) return byDevice.then(({ status, json }) => route.fulfill({ status, json })).catch(() => { /* the page has gone */ });
    // A read that names the revision it has is held until something changes.
    if (conditions.house && /\/activities$/.test(path) && query.get('since') === String(conditions.house.revision)) await conditions.house.nextChange(LATENCY_MS.activityHold);
    if (request.method() !== 'GET') {
      if (!EXPECTED_WRITES.some((write) => write.test(`${request.method()} ${path}`))) return refuse();
      return route.fulfill({ json: {} }).catch(() => {});
    }
    const answer = answerFor(pathname, search, conditions);
    if (!answer) return refuse();
    const [pace, json, status = 200] = answer;
    await wait(latencyFor(pace, conditions.answerOrder));
    const sent = await inTurn(() => (status === 200 ? route.fulfill({ json }) : route.fulfill({ status, body: '' }))).then(() => true, () => false /* the page moved on before the answer */);
    if (sent) delivered.answered.add(path);
    if (sent && path === 'auth/context') delivered.signedIn = json.browserAccess?.signedIn === true;
  });
  return { unanswered, delivered };
}

/**
 * The pages measured. `shows` is text the page must have drawn before it
 * counts as measured (a loading or error state has none of it); `covers` is
 * how many cover pictures it must have loaded. `onPhoneWhilePlaying` replaces
 * both at a phone's width while a screen plays, for a page that folds then.
 */
export const PAGES = Object.freeze([
  { id: 'devices', name: 'Devices', url: '/library/devices', ready: 'fleet-view', shows: SCREENS.map((screen) => screen.name), covers: 0 },
  { id: 'today', name: 'Today', url: '/library', ready: 'home-view', shows: ['Today', 'Up next', FILM.title, NO_ART.title], covers: 4 },
  { id: 'catalog', name: 'Catalog', url: '/library/catalog', ready: 'catalog-view', shows: ['Catalog', 'Your lists', 'Favourites', 'Movies', 'TV Shows', 'Music', LONG_TITLE], covers: 0 },
  { id: 'favourites', name: 'Catalog > Favourites', url: '/library/favourites', ready: 'home-section-view', shows: ['Favourites', ALBUM.title], covers: 1 },
  { id: 'catalog-shelf', name: 'Catalog > a shelf', url: '/library/catalog/movies', ready: 'browse-view', shows: ['Movies', FILM.title, 'A Wide Picture Among Posters', NO_ART.title, 'Sample Film 7'], covers: 11 },
  { id: 'item', name: 'Item page', url: `/library/item/${FILM.contentId}`, ready: 'detail-view', shows: [FILM.title, 'A made-up film about a kite'], covers: 1 },
  { id: 'screen', name: 'A device', url: '/library/devices/den-tv', ready: 'peek-panel', shows: ['Den TV', 'Played earlier', FILM.title, PROGRAM.title, 'Sample Film 2'], covers: 5,
    // On a phone the list is folded while something plays: only what plays has a picture.
    onPhoneWhilePlaying: { shows: ['Den TV', 'Played earlier', FILM.title], covers: 1 } },
  { id: 'history', name: 'History', url: '/library/history', ready: 'history-view', shows: ['History', 'Evening in the den', 'Songs for a Slow Morning'], covers: 3 },
]);
