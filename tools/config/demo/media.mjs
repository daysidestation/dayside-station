/**
 * The demo's media library and four weeks of plays. Songs, poems, tunes and slow
 * films all live in the household's own folders, so nothing here needs Plex.
 * The history goes through the app's own play ledger rows and progress store.
 */
import fs from 'node:fs';
import path from 'node:path';
import { stringify } from 'yaml';
import { buildPlayLedgerRow } from '../../../__app_modules/media/media/server/domain/playLedger.mjs';
import { addFavourite } from '../../../__app_modules/media/media/server/domain/householdMediaList.mjs';
import { touchScreen } from '../../../__app_modules/media/media/server/domain/screenRegistry.mjs';
import { YamlHouseholdMediaListsDatastore } from '../../../__app_modules/media/media/server/adapters/persistence/YamlHouseholdMediaListsDatastore.mjs';
import { YamlOccasionsStore } from '../../../__app_modules/media/media/server/adapters/persistence/YamlOccasionsStore.mjs';
import { YamlScreenRegistryDatastore } from '../../../__app_modules/media/media/server/adapters/persistence/YamlScreenRegistryDatastore.mjs';
import { YamlMediaProgressMemory } from '../../../__capabilities/playback/server/adapters/persistence/YamlMediaProgressMemory.mjs';
import { MediaProgress } from '../../../__capabilities/content-catalog/server/progress.mjs';
import { readYamlFromPath, saveYamlToPathAtomic } from '../../../__backend/src/0_system/utils/FileIO.mjs';
import { between, makeRandom, pick } from './random.mjs';
import { dDay, historyDates } from './script.mjs';
import { demoNow, localStamp, localToIso } from './localTime.mjs';
import { parseTune, renderTune, renderWash, toWav, tuneSeconds } from './tones.mjs';
import { makeFilms } from './filmClips.mjs';
import { CHIMES, FILMS, LONG_TRACKS, POEMS, SONG_SETS, WASHES } from './mediaTexts.mjs';

// Who listens and watches. A rename is an edit here only.
const PEOPLE = {
  head: 'olive', rider: 'popeye', learner: 'robin-hood', musician: 'mickey',
  little: 'winnie', detective: 'sherlock', visitor: 'dorothy',
};
// Screens that have opened the app. The prefix marks this seeder's own rows.
const SCREEN_PREFIX = 'browser:demo-';
const SCREENS = {
  tv: { id: `${SCREEN_PREFIX}living-room`, name: 'Living Room TV', room: 'Living room' },
  office: { id: `${SCREEN_PREFIX}office`, name: 'Office Screen', room: 'Office' },
  kitchen: { id: `${SCREEN_PREFIX}kitchen`, name: 'Kitchen Screen', room: 'Kitchen' },
};
const DECIDED_BY = 'demo-seed';
const PLAYER = 'The Demo Music Box';

const FILM_IDS = FILMS.map((film) => `files:${film.file}`);
// Films watched a piece at a time, every so many days: what "Carry on" offers.
const IN_PIECES = [
  { item: FILM_IDS[0], every: 3, minutes: 20 * 60 + 15, screen: 'tv', who: ['visitor', 'rider'] },
  { item: FILM_IDS[1], every: 4, minutes: 20 * 60 + 40, screen: 'office', who: ['head'] },
];

const LISTS = {
  'menus/tv': { title: 'Living Room', items: [
    { label: 'Films', input: 'watchlist:film-night', action: 'List', uid: 'demo-tv-films' },
    { label: 'Sing Together', input: 'menu:sing-together', action: 'List', uid: 'demo-tv-sing' },
    { label: 'Poems', input: 'watchlist:poems-to-hear', action: 'List', uid: 'demo-tv-poems' },
    { label: 'Music Box', input: 'program:music-box', action: 'Queue', uid: 'demo-tv-music' },
    { label: 'Evening Wind-Down', input: 'program:evening-wind-down', action: 'Queue', uid: 'demo-tv-evening' },
    { label: 'Party Games', input: 'app:party-games', action: 'Open', uid: 'demo-tv-games' },
    { label: 'Gratitude', input: 'app:gratitude', action: 'Open', uid: 'demo-tv-gratitude' },
    { label: 'School', input: 'app:school', action: 'Open', uid: 'demo-tv-school' },
    { label: 'Weekly Review', input: 'app:weekly-review', action: 'Open', uid: 'demo-tv-review' },
  ] },
  'menus/office': { title: 'Office', items: [
    { label: 'Music Box', input: 'program:music-box', action: 'Queue', uid: 'demo-office-music' },
    { label: 'Rain on the Roof', input: `files:${WASHES[0].file}`, action: 'Play', uid: 'demo-office-rain' },
    { label: 'A Poem', input: 'watchlist:poems-to-hear', action: 'List', uid: 'demo-office-poems' },
  ] },
  'menus/sing-together': { title: 'Sing Together', items: SONG_SETS.flatMap((set) => set.songs.map((song) => ({
    label: song.title, input: `singalong:${set.id}/${song.number}`, action: 'Play', uid: `demo-sing-${set.id}-${song.number}`,
  }))) },
  'watchlists/film-night': { title: 'Film Night', items: FILMS.map((film, index) => ({
    label: film.title, input: `files:${film.file}`, action: 'Play', uid: `demo-film-${index + 1}`,
  })) },
  'watchlists/poems-to-hear': { title: 'Poems to Hear', items: POEMS.map((poem) => ({
    label: poem.title, input: `readalong:poetry/${poem.set}/${poem.file}`, action: 'Play', uid: `demo-poem-${poem.file}`,
  })) },
  'programs/evening-wind-down': { title: 'Evening Wind-Down', items: [
    { label: 'One song', input: 'singalong:nursery/1', action: 'Play', uid: 'demo-evening-song' },
    { label: 'One poem', input: 'readalong:poetry/childhood/bed-in-summer', action: 'Play', uid: 'demo-evening-poem' },
    { label: 'Slow surf', input: `files:${WASHES[1].file}`, action: 'Play', uid: 'demo-evening-surf' },
  ] },
  'programs/music-box': { title: 'Music Box', items: LONG_TRACKS.map((track, index) => ({
    label: track.title, input: `files:${track.file}`, action: 'Play', uid: `demo-music-${index + 1}`,
  })) },
};

/** The lists, or with no films to show, the ones that do not need them. */
function listsFor(withFilms) {
  if (withFilms) return LISTS;
  const { 'watchlists/film-night': _films, ...rest } = LISTS;
  return { ...rest, 'menus/tv': { ...LISTS['menus/tv'], items: LISTS['menus/tv'].items.filter((item) => item.input !== 'watchlist:film-night') } };
}

const FAVOURITES = [
  ['singalong:nursery/1', 'Twinkle, Twinkle, Little Star', 'song'],
  [`files:${LONG_TRACKS[1].file}`, LONG_TRACKS[1].title, 'audio'],
  ['readalong:poetry/classics/jabberwocky', 'Jabberwocky', 'chapter'],
  [FILM_IDS[2], FILMS[2].title, 'video'],
];

const tuneOf = (song) => {
  const once = parseTune(song.tune);
  return song.verses.flatMap(() => once);
};
const trackNotes = (track) => Array.from({ length: track.rounds }, () => track.tunes.flatMap((tune) => [...parseTune(tune), { midi: null, beats: 3 }])).flat();
const poemSeconds = (poem) => 6 + poem.verses.flat().length * 4;

/** Everything that can be played, by content id. */
function catalog() {
  const items = new Map();
  const add = (id, title, kind, seconds, storage) => items.set(id, { id, title, kind, seconds: Math.round(seconds), storage });
  for (const set of SONG_SETS) for (const song of set.songs) {
    add(`singalong:${set.id}/${song.number}`, song.title, 'song', tuneSeconds(tuneOf(song), song.bpm), 'singalong');
  }
  for (const poem of POEMS) add(`readalong:poetry/${poem.set}/${poem.file}`, poem.title, 'chapter', poemSeconds(poem), 'readalong');
  for (const track of LONG_TRACKS) add(`files:${track.file}`, track.title, 'audio', tuneSeconds(trackNotes(track), track.bpm), 'files');
  for (const wash of WASHES) add(`files:${wash.file}`, wash.title, 'audio', wash.seconds, 'files');
  for (const film of FILMS) add(`files:${film.file}`, film.title, 'video', film.seconds, 'files');
  return items;
}

/** What a day at home sounds like. Each day has its own dice, so a later run repeats the past exactly. */
function playsFor(day, seed) {
  const random = makeRandom(`${seed}:media:${day}`);
  const weekday = new Date(`${day}T00:00:00.000Z`).getUTCDay();
  const plays = [];
  const add = (item, minutes, screen, who, context = {}) => plays.push({
    item, minutes: Math.round(minutes), screen, who: who.map((role) => PEOPLE[role]),
    context: { surface: 'media', initiation: 'picked', entry: { point: pick(random, ['home', 'browse', 'search']) }, ...context },
  });
  const song = (set) => pick(random, SONG_SETS.find((entry) => entry.id === set).songs.map((entry) => `singalong:${set}/${entry.number}`));
  const poem = (set) => pick(random, POEMS.filter((entry) => entry.set === set).map((entry) => `readalong:poetry/${set}/${entry.file}`));
  const list = (id, name) => ({ surface: 'screen-menu', entry: { point: 'browse' }, launchedFrom: { kind: id.split(':')[0], id, name } });

  if (random() < 0.6) add(song('nursery'), between(random, 400, 460), 'kitchen', ['little', 'head']);
  if (random() < 0.45) add(`files:${pick(random, LONG_TRACKS).file}`, between(random, 960, 1035), 'kitchen', ['musician', 'head'], list('program:music-box', 'Music Box'));
  if (random() < 0.3) add(`files:${pick(random, WASHES).file}`, between(random, 780, 900), 'office', ['detective']);
  if (random() < 0.35) add(poem('classics'), between(random, 1140, 1170), 'office', ['learner', 'detective']);
  if (weekday >= 1 && weekday <= 4) {
    const start = between(random, 1175, 1190);
    const evening = list('program:evening-wind-down', 'Evening Wind-Down');
    LISTS['programs/evening-wind-down'].items.forEach((entry, index) => add(entry.input, start + index * 3, 'tv', ['little', 'head'], evening));
  }
  if (weekday === 5 || weekday === 6) {
    // Not the first film: that one is always half seen.
    add(pick(random, FILM_IDS.slice(weekday === 5 ? 2 : 1)), between(random, 1140, 1165), 'tv', ['visitor', 'musician', 'rider'], list('watchlist:film-night', 'Film Night'));
  }
  if (weekday === 0) add(song('hymn'), between(random, 600, 640), 'tv', ['head', 'rider', 'musician', 'learner']);
  if (day.slice(5, 7) === '12' && random() < 0.6) add(song('carols'), between(random, 1080, 1120), 'tv', ['visitor', 'musician', 'little']);
  const dayNumber = Date.parse(`${day}T00:00:00.000Z`) / 86_400_000;
  for (const { item, every, minutes, screen, who } of IN_PIECES) {
    if (dayNumber % every !== 0) continue;
    add(item, minutes, screen, who);
    plays.at(-1).share = Math.round(between(random, 0.3, 0.75) * 100) / 100;
  }
  return plays;
}

/** The app's stores ask only where the household's folders are. */
const pathsFor = (dataDir) => ({ getHouseholdPath: (relative = '') => path.join(dataDir, 'household', relative) });

/** Writes a file that is not there yet; one somebody has changed since is left alone. */
function writeOnce(file, body) {
  if (fs.existsSync(file)) return 0;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof body === 'function' ? body() : body);
  return 1;
}

/** Whether two values would be saved as the same file. */
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const slug = (title) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const songFile = (song) => `${String(song.number).padStart(3, '0')}-${slug(song.title)}`;

function writeTexts(dataDir, withFilms) {
  const content = path.join(dataDir, 'content');
  for (const set of SONG_SETS) {
    const folder = path.join(content, 'singalong', set.id);
    writeOnce(path.join(folder, 'manifest.yml'), stringify({ description: set.description, kind: set.kind }));
    for (const song of set.songs) {
      const { tune: _tune, bpm: _bpm, ...words } = song;
      writeOnce(path.join(folder, `${songFile(song)}.yml`), stringify({ ...words, duration: Math.round(tuneSeconds(tuneOf(song), song.bpm)) }));
    }
  }
  const poetry = path.join(content, 'readalong/poetry');
  writeOnce(path.join(poetry, 'manifest.yml'), stringify({
    containerType: 'watchlist', contentType: 'paragraphs', kind: 'poems', ambient: false,
    volumeNames: { childhood: 'Poems for Children', classics: 'Old Favorites' },
    style: { fontFamily: 'serif', fontSize: '1.3rem', textAlign: 'left' },
  }));
  for (const { set, file, ...poem } of POEMS) {
    writeOnce(path.join(poetry, set, `${file}.yml`), stringify({ ...poem, duration: poemSeconds(poem) }));
  }
  const [lists, before] = [listsFor(withFilms), listsFor(!withFilms)];
  for (const name of Object.keys(LISTS)) {
    const file = path.join(content, 'lists', `${name}.yml`);
    // The films came or went since the last run: a list nobody has edited follows.
    const outdated = before[name] && !same(lists[name], before[name]) && fs.existsSync(file) && fs.readFileSync(file, 'utf8') === stringify(before[name]);
    if (outdated) fs.rmSync(file);
    if (lists[name]) writeOnce(file, stringify(lists[name]));
  }
}

/** Generated sound. A file already there is left alone. */
function writeMedia(mediaDir) {
  let files = 0;
  const wav = (file, make, { title, artist = PLAYER, album }) => {
    files += writeOnce(path.join(mediaDir, file), () => toWav(make(), { title, artist, album }));
  };
  for (const set of SONG_SETS) for (const song of set.songs) {
    wav(`audio/singalong/${set.id}/${songFile(song)}.wav`, () => renderTune(tuneOf(song), { bpm: song.bpm }), { title: song.title, artist: song.composer });
  }
  // Each poem plays over soft surf, so the words move along with it.
  for (const poem of POEMS) {
    wav(`audio/readalong/poetry/${poem.set}/${poem.file}.wav`,
      () => renderWash({ seconds: poemSeconds(poem), random: makeRandom(`poem:${poem.file}`), softness: 0.04 }), { title: poem.title, artist: poem.author });
  }
  for (const track of LONG_TRACKS) wav(track.file, () => renderTune(trackNotes(track), { bpm: track.bpm, rate: 8000 }), track);
  for (const wash of WASHES) wav(wash.file, () => renderWash({ ...wash, random: makeRandom(wash.file) }), wash);
  for (const chime of CHIMES) wav(chime.file, () => renderTune(parseTune(chime.tune), { bpm: chime.bpm }), { title: chime.title, album: 'Chimes' });
  return files;
}

function writeLedger(dataDir, rowsByDay) {
  const root = path.join(dataDir, 'household/history/media-plays');
  fs.mkdirSync(root, { recursive: true });
  for (const [day, rows] of rowsByDay) {
    const file = path.join(root, `${day}.yml`);
    const existing = fs.existsSync(file) ? readYamlFromPath(file) : [];
    const kept = (Array.isArray(existing) ? existing : []).filter((row) => !String(row?.deviceId).startsWith(SCREEN_PREFIX));
    const next = [...kept, ...rows].sort((a, b) => String(a.localTime).localeCompare(String(b.localTime)));
    if (!same(existing, next)) saveYamlToPathAtomic(file, next);
  }
}

/** How far each thing got, worked out from the plays themselves. */
async function writeProgress(dataDir, items, plays) {
  const memory = new YamlMediaProgressMemory({ basePath: path.join(dataDir, 'household/media/memory') });
  const seen = new Map();
  for (const play of plays) seen.set(play.item, { count: (seen.get(play.item)?.count ?? 0) + 1, last: play });
  for (const [id, { count, last }] of seen) {
    const item = items.get(id);
    const held = await memory.findProgress(id, item.storage);
    // Somebody using the demo has played this since: their place stands.
    if (held && !String(held.lastDevice ?? '').startsWith(SCREEN_PREFIX)) continue;
    const share = last.share ?? 1;
    const playhead = Math.round(item.seconds * share);
    const percent = Math.round(share * 1000) / 10;
    const lastPlayed = last.localTime;
    if (held && held.lastPlayed === lastPlayed && held.playCount === count && held.playhead === playhead) continue;
    await memory.saveProgress(new MediaProgress({
      contentId: id, playhead, duration: item.seconds, percent, playCount: count, lastPlayed,
      watchTime: item.seconds * (count - 1) + playhead,
      completedAt: share === 1 ? lastPlayed : null,
      lastDevice: last.deviceId,
      spots: { [last.deviceId]: { playhead, duration: item.seconds, percent, lastPlayed } },
    }), item.storage);
  }
  return seen.size;
}

function occasionsFor(plays) {
  const make = (id, name, screen, usualHour, usualWeekdays) => {
    const days = [...new Set(plays.filter((play) => play.context.launchedFrom?.id === id).map((play) => play.day))];
    return {
      id, name, source: 'list', listKind: id.split(':')[0], target: id, verdict: 'living', confidence: 0.9,
      decidedBy: DECIDED_BY, mode: 'start', usualScreen: SCREENS[screen].id,
      usualWeekdays, usualHour, evidence: { days: days.length, firstDay: days[0] ?? null, lastDay: days.at(-1) ?? null },
    };
  };
  return [
    make('program:evening-wind-down', 'Evening Wind-Down', 'tv', 19.7, ['Mon', 'Tue', 'Wed', 'Thu']),
    make('watchlist:film-night', 'Film Night', 'tv', 19.2, ['Fri', 'Sat']),
    make('program:music-box', 'Cooking with the Music Box', 'kitchen', 16.5, []),
  ].filter((entry) => entry.evidence.days > 0);
}

/**
 * Songs, poems, tunes, films, lists and who played what. `mediaDir` may be
 * missing: the words and history are still written, only the sound is not.
 * Nothing is played that had not finished by `now`. When the films cannot be
 * made, nothing mentions them.
 */
export async function seedMedia({ dataDir, mediaDir, today, now, seed, timeZone, users = [], ffmpeg, dryRun = false }) {
  const films = makeFilms({ mediaDir, ffmpeg, dryRun });
  const withFilms = films.filmsSkipped === 0;
  const items = catalog();
  const members = new Set(users.map((user) => user.id));
  const until = demoNow({ now, today, timeZone }).getTime();
  const plays = [];
  for (const day of historyDates(today)) {
    for (const play of playsFor(day, seed)) {
      if (!withFilms && FILM_IDS.includes(play.item)) continue;
      const localTime = localStamp(day, play.minutes);
      const startedAt = localToIso(localTime, timeZone);
      if (Date.parse(startedAt) + items.get(play.item).seconds * (play.share ?? 1) * 1000 > until) continue;
      plays.push({ ...play, day, localTime, startedAt, deviceId: SCREENS[play.screen].id });
    }
  }
  plays.sort((a, b) => a.localTime.localeCompare(b.localTime));

  const rowsByDay = new Map();
  for (const play of plays) {
    const item = items.get(play.item);
    const row = buildPlayLedgerRow({
      deviceId: play.deviceId, contentId: play.item, localTime: play.localTime,
      startedAt: play.startedAt, metadata: { title: item.title, type: item.kind },
      context: { ...play.context, audience: play.who.filter((id) => members.has(id)) },
    });
    rowsByDay.set(play.day, [...(rowsByDay.get(play.day) ?? []), row]);
  }
  const counts = {
    songs: SONG_SETS.reduce((sum, set) => sum + set.songs.length, 0), poems: POEMS.length, ...films,
    lists: Object.keys(listsFor(withFilms)).length, plays: plays.length, playedItems: new Set(plays.map((play) => play.item)).size, mediaFiles: 0,
  };
  if (dryRun) return counts;

  writeTexts(dataDir, withFilms);
  if (mediaDir) counts.mediaFiles = writeMedia(mediaDir);
  writeLedger(dataDir, rowsByDay);
  await writeProgress(dataDir, items, plays);

  const configService = pathsFor(dataDir);
  const lists = new YamlHouseholdMediaListsDatastore({ configService });
  // Once only, so a favourite somebody takes away stays away.
  if (!fs.existsSync(path.join(dataDir, 'household/media/favourites.yml'))) {
    let favourites = [];
    FAVOURITES.forEach(([id, title, type], index) => {
      if (!withFilms && FILM_IDS.includes(id)) return;
      favourites = addFavourite(favourites, { id, title, type }, localStamp(dDay(today, 26 - index * 6), 1200));
    });
    await lists.saveFavourites(favourites);
  }

  const occasions = new YamlOccasionsStore({ configService });
  const held = await occasions.load();
  const others = (held?.occasions ?? []).filter((entry) => entry.decidedBy !== DECIDED_BY);
  const next = {
    // The app works these out in the small hours.
    builtAt: [today, dDay(today, 1)].map((day) => localToIso(localStamp(day, 240), timeZone)).find((at) => Date.parse(at) <= until),
    model: held?.model ?? null,
    occasions: [...others, ...occasionsFor(plays).filter((entry) => !others.some((other) => other.id === entry.id))],
  };
  if (!same([held?.builtAt, held?.occasions], [next.builtAt, next.occasions])) await occasions.save(undefined, next);

  const registry = new YamlScreenRegistryDatastore({ configService });
  let state = await registry.load();
  const before = state;
  for (const { id, name, room } of Object.values(SCREENS)) {
    const last = plays.findLast((play) => play.deviceId === id);
    if (!last || String(state.screens?.[id]?.lastSeen ?? '') >= last.startedAt) continue;
    state = touchScreen(state, id, { name, room, at: last.startedAt, playing: true }).state;
  }
  if (state !== before) await registry.save(state);
  return counts;
}
