/**
 * The demo's media library and four weeks of plays. Songs, poems, tunes and slow
 * films all live in the household's own folders, so nothing here needs Plex.
 * The history goes through the app's own play ledger rows and progress store.
 */
import fs from 'node:fs';
import path from 'node:path';
import { stringify } from 'yaml';
import { buildPlayLedgerRow } from '../../../__app_modules/media/media-library/server/domain/playLedger.mjs';
import { addFavourite } from '../../../__app_modules/media/media-library/server/domain/householdMediaList.mjs';
import { touchScreen } from '../../../__app_modules/media/media-library/server/domain/screenRegistry.mjs';
import { YamlHouseholdMediaListsDatastore } from '../../../__app_modules/media/media-library/server/adapters/persistence/YamlHouseholdMediaListsDatastore.mjs';
import { YamlOccasionsStore } from '../../../__app_modules/media/media-library/server/adapters/persistence/YamlOccasionsStore.mjs';
import { YamlScreenRegistryDatastore } from '../../../__app_modules/media/media-library/server/adapters/persistence/YamlScreenRegistryDatastore.mjs';
import { YamlMediaProgressMemory } from '../../../__capabilities/playback/server/adapters/persistence/YamlMediaProgressMemory.mjs';
import { MediaProgress } from '../../../__capabilities/content-catalog/server/progress.mjs';
import { readYamlFromPath, saveYamlToPathAtomic } from '../../../__backend/src/0_system/utils/FileIO.mjs';
import { between, makeRandom, pick } from './random.mjs';
import { dDay, historyDates } from './script.mjs';
import { demoNow, localStamp, localToIso } from './localTime.mjs';
import { parseTune, renderTune, renderWash, toWav, tuneSeconds } from './tones.mjs';
import { dateOf, readContent } from './content.mjs';
import { albumCovers } from './albumCovers.mjs';
import { makeCoinSound, makeFilms } from './filmClips.mjs';
import { makeGameSounds } from './gameSounds.mjs';
import { CALM, CHIMES, EPISODES, FILMS, LIBRARY, PLAYER, POEM_SETS, SONG_SETS, TRACKS, inGroup, poemSeconds, songNotes, trackNotes } from './mediaTexts.mjs';
import { writeWhole } from './wholeFile.mjs';

// Marks this seeder's own rows.
const SCREEN_PREFIX = 'browser:demo-';
const DECIDED_BY = 'demo-seed';
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const { screens, plays: HABITS, occasions: OCCASIONS, favourites: FAVOURITES } = readContent('media/habits');
const SCREENS = Object.fromEntries(Object.entries(screens).map(([key, screen]) => [key, { ...screen, id: SCREEN_PREFIX + screen.id }]));
const ITEMS = new Map(LIBRARY.map((item) => [item.id, item]));
// What needs ffmpeg to be made. The demo goes without either one when it cannot.
const CLIPS = { films: FILMS, episodes: EPISODES };

const LISTS = Object.fromEntries(Object.entries(readContent('media/lists')).map(([name, { title, needs, items, allOf }]) => [name, {
  title, needs, items: items ?? inGroup(allOf).map((item) => ({ label: item.title, input: item.id, action: 'Play', uid: item.uid })),
}]));

/** The lists the demo can fill: one of clips that were not made goes, and so does the menu entry that opens it. */
function listsFor(made) {
  const gone = Object.keys(LISTS).filter((name) => made[LISTS[name].needs] === false);
  const inputs = gone.map((name) => name.replace('s/', ':'));
  return Object.fromEntries(Object.entries(LISTS).filter(([name]) => !gone.includes(name))
    .map(([name, { title, items }]) => [name, { title, items: items.filter((item) => !inputs.includes(item.input)) }]));
}

const minutesOf = (clock) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));

/** Where a play was started from, for one opened from a menu entry such as `program:music-box`. */
function openedFrom(id) {
  const [kind, name] = id.split(':');
  return { surface: 'screen-menu', entry: { point: 'browse' }, launchedFrom: { kind, id, name: LISTS[`${kind}s/${name}`].title } };
}

/** What a day at home sounds like. Each day has its own dice, so a later run repeats the past exactly. */
function playsFor(day, seed) {
  const random = makeRandom(`${seed}:media:${day}`);
  const date = new Date(`${day}T00:00:00.000Z`);
  const plays = [];
  for (const habit of HABITS) {
    if (habit.days && !habit.days.includes(WEEKDAYS[date.getUTCDay()])) continue;
    if (habit.month && habit.month !== date.getUTCMonth() + 1) continue;
    if (habit.everyDays && (date.getTime() / 86_400_000) % habit.everyDays !== 0) continue;
    if (habit.chance && random() >= habit.chance) continue;
    let items = [habit.item];
    if (habit.wholeList) items = LISTS[habit.wholeList].items.map((entry) => entry.input);
    else if (habit.oneOf) items = [pick(random, typeof habit.oneOf === 'string' ? inGroup(habit.oneOf).map((item) => item.id) : habit.oneOf)];
    const start = habit.at ? minutesOf(habit.at) : between(random, minutesOf(habit.from), minutesOf(habit.to));
    items.forEach((item, index) => plays.push({
      item, minutes: Math.round(start + index * 3), screen: habit.screen, who: habit.who,
      context: {
        surface: 'media', initiation: 'picked', entry: { point: pick(random, ['home', 'browse', 'search']) },
        ...(habit.openedFrom && openedFrom(habit.openedFrom)),
      },
    }));
    if (habit.partWatched) plays.at(-1).share = Math.round(between(random, habit.partWatched.from, habit.partWatched.to) * 100) / 100;
  }
  return plays;
}

/** The app's stores ask only where the household's folders are. */
const pathsFor = (dataDir) => ({ getHouseholdPath: (relative = '') => path.join(dataDir, 'household', relative) });

/** Writes a file that is not there yet; one somebody has changed since is left alone. */
function writeOnce(file, body) {
  if (fs.existsSync(file)) return 0;
  writeWhole(file, typeof body === 'function' ? body() : body);
  return 1;
}

/** Whether two values would be saved as the same file. */
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const slug = (title) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const songFile = (song) => `${String(song.number).padStart(3, '0')}-${slug(song.title)}`;

// Arrange owns the layout and saved queries after the first seed. In particular,
// a household can remove a shelf without the daily simulation adding it back.
function seedDisplays(dataDir) {
  const file = path.join(dataDir, 'household/media/displays.yml');
  if (fs.existsSync(file)) return;
  const { tabs, displays: shelves } = readContent('media/displays');
  const displays = Object.entries(shelves).map(([id, { items, ...settings }]) => {
    const query = `display-demo-${id}`;
    writeOnce(path.join(dataDir, 'content/lists/queries', `${query}.yml`), stringify({ title: settings.name, items }));
    return { id, ...settings, query, turn: 'never' };
  });
  writeOnce(file, stringify({ tabs, displays }));
}

function writeTexts(dataDir, made) {
  const content = path.join(dataDir, 'content');
  for (const set of SONG_SETS) {
    const folder = path.join(content, 'singalong', set.id);
    writeOnce(path.join(folder, 'manifest.yml'), stringify({ description: set.description, kind: set.kind }));
    for (const song of set.songs) {
      const { tune: _tune, bpm: _bpm, ...words } = song;
      writeOnce(path.join(folder, `${songFile(song)}.yml`), stringify({ ...words, duration: Math.round(tuneSeconds(songNotes(song), song.bpm)) }));
    }
  }
  const poetry = path.join(content, 'readalong/poetry');
  writeOnce(path.join(poetry, 'manifest.yml'), stringify({
    containerType: 'watchlist', contentType: 'paragraphs', kind: 'poems', ambient: false,
    volumeNames: Object.fromEntries(POEM_SETS.map((set) => [set.id, set.name])),
    style: { fontFamily: 'serif', fontSize: '1.3rem', textAlign: 'left' },
  }));
  for (const set of POEM_SETS) for (const { file, ...poem } of set.poems) {
    writeOnce(path.join(poetry, set.id, `${file}.yml`), stringify({ ...poem, duration: poemSeconds(poem) }));
  }
  const lists = listsFor(made);
  const others = [true, false].flatMap((films) => [true, false].map((episodes) => listsFor({ films, episodes })));
  for (const name of Object.keys(LISTS)) {
    const file = path.join(content, 'lists', `${name}.yml`);
    // Clips came or went since the last run: a list nobody has edited follows.
    const written = fs.existsSync(file) && fs.readFileSync(file, 'utf8');
    const outdated = written && others.some((before) => before[name] && !same(lists[name], before[name]) && written === stringify(before[name]));
    if (outdated) fs.rmSync(file);
    if (lists[name]) writeOnce(file, stringify(lists[name]));
  }
}

/** Generated sound, and the covers of the music. A file already there is left alone. */
function writeMedia(mediaDir) {
  let files = 0;
  const wav = (file, make, { title, artist = PLAYER, album }) => {
    files += writeOnce(path.join(mediaDir, file), () => toWav(make(), { title, artist, album }));
  };
  for (const set of SONG_SETS) for (const song of set.songs) {
    wav(`audio/singalong/${set.id}/${songFile(song)}.wav`, () => renderTune(songNotes(song), { bpm: song.bpm }), { title: song.title, artist: song.composer });
  }
  // Each poem plays over soft surf, so the words move along with it.
  for (const set of POEM_SETS) for (const poem of set.poems) {
    wav(`audio/readalong/poetry/${set.id}/${poem.file}.wav`,
      () => renderWash({ seconds: poemSeconds(poem), random: makeRandom(`poem:${poem.file}`), softness: 0.04 }), { title: poem.title, artist: poem.author });
  }
  for (const track of TRACKS) wav(track.file, () => renderTune(trackNotes(track), { bpm: track.bpm, rate: 8000 }), track);
  for (const sound of CALM) wav(sound.file, () => renderWash({ ...sound, random: makeRandom(sound.file) }), sound);
  for (const chime of CHIMES) wav(chime.file, () => renderTune(parseTune(chime.tune), { bpm: chime.bpm }), chime);
  for (const [file, draw] of albumCovers) files += writeOnce(path.join(mediaDir, file), draw);
  return files;
}

function writeLedger(dataDir, rowsByDay) {
  const root = path.join(dataDir, 'household/history/media-plays');
  fs.mkdirSync(root, { recursive: true });
  for (const [day, rows] of rowsByDay) {
    const file = path.join(root, `${day}.yml`);
    const existing = fs.existsSync(file) ? readYamlFromPath(file) : [];
    // A clock reversal must not truncate a day already populated by a later refresh.
    const latest = rows.at(-1).startedAt;
    const kept = (Array.isArray(existing) ? existing : []).filter((row) =>
      !String(row?.deviceId).startsWith(SCREEN_PREFIX) || row.startedAt > latest);
    const next = [...kept, ...rows].sort((a, b) => String(a.localTime).localeCompare(String(b.localTime)));
    if (!same(existing, next)) saveYamlToPathAtomic(file, next);
  }
}

/** How far each thing got, worked out from the plays themselves. */
async function writeProgress(dataDir, plays) {
  const memory = new YamlMediaProgressMemory({ basePath: path.join(dataDir, 'household/media/memory') });
  const seen = new Map();
  for (const play of plays) seen.set(play.item, { count: (seen.get(play.item)?.count ?? 0) + 1, last: play });
  for (const [id, { count, last }] of seen) {
    const item = ITEMS.get(id);
    const held = await memory.findProgress(id, item.storage);
    // Somebody using the demo has played this since: their place stands.
    const ours = String(held?.lastDevice ?? '').startsWith(SCREEN_PREFIX) && held.spots?.[held.lastDevice]?.lastPlayed === held.lastPlayed;
    // A seek on another screen can update just its spot, leaving lastDevice unchanged.
    if (held && (!ours || Object.keys(held.spots ?? {}).some(device => !device.startsWith(SCREEN_PREFIX)))) continue;
    const share = last.share ?? 1;
    const playhead = Math.round(item.seconds * share);
    const percent = Math.round(share * 1000) / 10;
    const lastPlayed = last.localTime;
    if (held?.lastPlayed > lastPlayed) continue;
    if (held && held.lastPlayed === lastPlayed && held.playCount === count && held.playhead === playhead) continue;
    await memory.saveProgress(new MediaProgress({
      contentId: id, playhead, duration: item.seconds, percent, playCount: count, lastPlayed,
      watchTime: item.seconds * (count - 1) + playhead,
      completedAt: share === 1 ? lastPlayed : null,
      lastDevice: last.deviceId,
      spots: { [last.deviceId]: { playhead, duration: item.seconds, percent, lastPlayed } },
    }), item.storage, last.deviceId);
  }
  return seen.size;
}

function occasionsFor(plays) {
  return OCCASIONS.map(({ id, name, screen, usualHour, usualWeekdays }) => {
    const days = [...new Set(plays.filter((play) => play.context.launchedFrom?.id === id).map((play) => play.day))];
    return {
      id, name, source: 'list', listKind: id.split(':')[0], target: id, verdict: 'living', confidence: 0.9,
      decidedBy: DECIDED_BY, mode: 'start', usualScreen: SCREENS[screen].id,
      usualWeekdays, usualHour, evidence: { days: days.length, firstDay: days[0] ?? null, lastDay: days.at(-1) ?? null },
    };
  }).filter((entry) => entry.evidence.days > 0);
}

/**
 * Songs, poems, tunes, films, lists and who played what. `mediaDir` may be
 * missing: the words and history are still written, only the sound is not.
 * Nothing is played that had not finished by `now`. When the films or the show
 * cannot be made, nothing mentions them.
 */
export async function seedMedia({ dataDir, mediaDir, today, now, seed, timeZone, users = [], ffmpeg, dryRun = false }) {
  const clipCounts = {};
  const made = {};
  for (const [group, films] of Object.entries(CLIPS)) {
    const clips = await makeFilms({ films, mediaDir, ffmpeg, dryRun });
    made[group] = clips.skipped === 0;
    Object.assign(clipCounts, { [group]: clips.made, [`${group}Skipped`]: clips.skipped });
  }
  const isMissing = (id) => made[ITEMS.get(id).group] === false;
  makeCoinSound({ mediaDir, ffmpeg, dryRun });
  makeGameSounds({ mediaDir, ffmpeg, dryRun });
  const members = new Set(users.map((user) => user.id));
  const until = demoNow({ now, today, timeZone }).getTime();
  const plays = [];
  for (const day of historyDates(today)) {
    for (const play of playsFor(day, seed)) {
      if (isMissing(play.item)) continue;
      const localTime = localStamp(day, play.minutes);
      const startedAt = localToIso(localTime, timeZone);
      if (Date.parse(startedAt) + ITEMS.get(play.item).seconds * (play.share ?? 1) * 1000 > until) continue;
      plays.push({ ...play, day, localTime, startedAt, deviceId: SCREENS[play.screen].id });
    }
  }
  plays.sort((a, b) => a.localTime.localeCompare(b.localTime));

  const rowsByDay = new Map();
  for (const play of plays) {
    const item = ITEMS.get(play.item);
    const row = buildPlayLedgerRow({
      deviceId: play.deviceId, contentId: play.item, localTime: play.localTime,
      startedAt: play.startedAt, metadata: { title: item.title, type: item.kind },
      context: { ...play.context, audience: play.who.filter((id) => members.has(id)) },
    });
    rowsByDay.set(play.day, [...(rowsByDay.get(play.day) ?? []), row]);
  }
  const counts = {
    songs: inGroup('songs').length, poems: inGroup('poems').length, ...clipCounts,
    lists: Object.keys(listsFor(made)).length, plays: plays.length, playedItems: new Set(plays.map((play) => play.item)).size, mediaFiles: 0,
  };
  if (dryRun) return counts;

  writeTexts(dataDir, made);
  // Wait for the video pass so the first layout includes both film lists.
  if (made.films && made.episodes) seedDisplays(dataDir);
  if (mediaDir) counts.mediaFiles = writeMedia(mediaDir);
  writeLedger(dataDir, rowsByDay);
  await writeProgress(dataDir, plays);

  const configService = pathsFor(dataDir);
  const lists = new YamlHouseholdMediaListsDatastore({ configService });
  // Once only, so a favourite somebody takes away stays away.
  if (!fs.existsSync(path.join(dataDir, 'household/media/favourites.yml'))) {
    let favourites = [];
    for (const { id, added } of FAVOURITES) {
      if (isMissing(id)) continue;
      const { title, kind } = ITEMS.get(id);
      favourites = addFavourite(favourites, { id, title, type: kind }, localStamp(dateOf(added, today), 1200));
    }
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
