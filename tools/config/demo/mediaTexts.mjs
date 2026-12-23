/**
 * The demo's media library, read from content/media: each verse split into its
 * lines, and every playable thing in one list with its id, length and kind.
 */
import { readContent } from './content.mjs';
import { parseTune, tuneSeconds } from './tones.mjs';

const withLines = (text) => ({ ...text, verses: text.verses.map((verse) => verse.trimEnd().split('\n')) });

export const SONG_SETS = readContent('media/songs').map((set) => ({ ...set, songs: set.songs.map(withLines) }));
export const POEM_SETS = readContent('media/poems').map((set) => ({ ...set, poems: set.poems.map(withLines) }));
export const FILMS = readContent('media/films');
export const EPISODES = readContent('media/episodes');
export const { artist: PLAYER, tracks: TRACKS, calm: CALM, chimes: CHIMES } = readContent('media/listening');

/** A song's tune, once for each verse. */
export const songNotes = (song) => song.verses.flatMap(() => parseTune(song.tune));
const allSongs = SONG_SETS.flatMap((set) => set.songs);
const tuneCalled = (title) => parseTune(allSongs.find((song) => song.title === title).tune);
/** A track's songs in turn, as many rounds as it asks for, with a rest after each. */
export const trackNotes = (track) => Array.from({ length: track.rounds }, () => track.songs.flatMap((title) => [...tuneCalled(title), { midi: null, beats: 3 }])).flat();
export const poemSeconds = (poem) => 6 + poem.verses.flat().length * 4;

const fromFile = (group, kind, uid, seconds) => (item, index) => ({ id: `files:${item.file}`, group, kind, storage: 'files', title: item.title, uid: `${uid}-${index + 1}`, seconds: Math.round(seconds(item)) });
/** Everything that can be played. A `group` such as songs/nursery is what the habits pick from. */
export const LIBRARY = [
  ...SONG_SETS.flatMap((set) => set.songs.map((song) => ({
    id: `singalong:${set.id}/${song.number}`, group: `songs/${set.id}`, kind: 'song', storage: 'singalong', title: song.title,
    uid: `demo-sing-${set.id}-${song.number}`, seconds: Math.round(tuneSeconds(songNotes(song), song.bpm)),
  }))),
  ...POEM_SETS.flatMap((set) => set.poems.map((poem) => ({
    id: `readalong:poetry/${set.id}/${poem.file}`, group: `poems/${set.id}`, kind: 'chapter', storage: 'readalong', title: poem.title,
    uid: `demo-poem-${poem.file}`, seconds: poemSeconds(poem),
  }))),
  ...TRACKS.map(fromFile('tracks', 'audio', 'demo-music', (track) => tuneSeconds(trackNotes(track), track.bpm))),
  ...CALM.map(fromFile('calm', 'audio', 'demo-calm', (sound) => sound.seconds)),
  ...FILMS.map(fromFile('films', 'video', 'demo-film', (film) => film.seconds)),
  ...EPISODES.map(fromFile('episodes', 'video', 'demo-season', (episode) => episode.seconds)),
];
/** The things in a group: `songs/nursery`, or `songs` for every set. */
export const inGroup = (group) => LIBRARY.filter((item) => item.group === group || item.group.startsWith(`${group}/`));
