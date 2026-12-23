/**
 * The demo piano's lessons, backing tracks and one album, made from
 * content/piano/lessons.yml: a drawn keyboard whose keys light up as they sound, over notes from the demo's
 * own music box. ffmpeg turns them into ordinary media files.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stringify } from 'yaml';
import { readContent } from './content.mjs';
import { PIECES, midiOf, notesBetween, pieceBySlug } from './pianoMusic.mjs';
import { renderTune, toWav } from './tones.mjs';

export const COURSE_LIBRARY = 'video/piano-courses';
export const BACKING_TRACKS = 'video/piano-backing-tracks/play-along';
export const ALBUMS = 'audio/piano-albums';

const WIDTH = 640;
const HEIGHT = 360;
const LOW = 43; // G2, the lowest note any lesson plays, to C6
const HIGH = 84;
const TAIL = 1.5;
const COLOR = { back: '0x1f2933', white: '0xf5f1e6', edge: '0x52606d', black: '0x101418', right: '0xf0b429', left: '0x47a3f3' };

const HANDS = { right: 'rh', left: 'lh' };
/** What a lesson or track plays: bars of a score, or notes one after another, a beat each. */
function musicOf({ piece: slug, bars, hand, bpm, notes, andBackDown }) {
  if (slug) {
    const piece = pieceBySlug(slug);
    return {
      bpm: piece.bpm * 0.8,
      notes: (hand ? [HANDS[hand]] : ['rh', 'lh']).flatMap((part) => notesBetween(piece, bars, [part]).map((note) => ({ ...note, hand: part }))),
    };
  }
  const up = notes.split(' ');
  const steps = andBackDown ? [...up, ...up.slice(0, -1).reverse()] : up;
  return { bpm, notes: steps.flatMap((step, beat) => step.split('+').map((note) => ({ midi: midiOf(note), beat, beats: 1, hand: HANDS[hand] }))) };
}
const withMusic = (item) => ({ ...item, music: musicOf(item) });

const { courses, backingTracks, album: ALBUM, watched } = readContent('piano/lessons');
export const COURSES = courses.map((course) => ({ ...course, lessons: course.lessons.map(withMusic) }));
const TRACKS = backingTracks.tracks.map(withMusic);
/** Who has watched how much of which course. */
export const WATCHED = watched;

const FILMS = [
  ...COURSES.flatMap(({ folder, lessons }) => lessons.map(({ file, music }) => ({ folder: `${COURSE_LIBRARY}/${folder}`, name: file, music }))),
  ...TRACKS.map(({ file, music }) => ({ folder: BACKING_TRACKS, name: file, music })),
];
const trackFile = (piece, index) => `${ALBUMS}/${ALBUM.folder}/${String(index + 1).padStart(2, '0')}-${piece.slug}.mp3`;
const CLIP_FILES = [...FILMS.map(({ folder, name }) => `${folder}/${name}.mp4`), ...PIECES.map(trackFile)];
export const CLIP_COUNT = CLIP_FILES.length;

export const courseId = (folder) => `files:${COURSE_LIBRARY}/${folder}`;
export const lessonId = (folder, name) => `${courseId(folder)}/${name}.mp4`;
export const lengthOf = ({ bpm, notes }) => Math.max(...notes.map((note) => note.beat + note.beats)) * 60 / bpm + TAIL;

/** Each hand as single lines of notes and rests, mixed: the music box plays one line at a time. */
function sound({ bpm, notes }) {
  const lines = [];
  for (const note of [...notes].sort((a, b) => a.beat - b.beat || b.midi - a.midi)) {
    const free = lines.find((line) => line.end <= note.beat);
    const line = free ?? { end: 0, notes: [] };
    if (!free) lines.push(line);
    if (note.beat > line.end) line.notes.push({ midi: null, beats: note.beat - line.end });
    line.notes.push({ midi: note.midi, beats: note.beats });
    line.end = note.beat + note.beats;
  }
  const rate = 22050;
  const voices = lines.map((line) => renderTune(line.notes, { bpm, rate, tail: TAIL }).samples);
  const samples = new Float32Array(Math.max(...voices.map((voice) => voice.length)));
  for (const voice of voices) for (let i = 0; i < voice.length; i += 1) samples[i] += voice[i] / Math.max(1.6, voices.length * 0.7);
  return { samples, rate };
}

const isBlack = (midi) => [1, 3, 6, 8, 10].includes(midi % 12);
const WHITE_KEYS = Array.from({ length: HIGH - LOW + 1 }, (_, index) => LOW + index).filter((midi) => !isBlack(midi));
const KEY_WIDTH = Math.floor((WIDTH - 20) / WHITE_KEYS.length);
const LEFT = Math.round((WIDTH - KEY_WIDTH * WHITE_KEYS.length) / 2);
function keyBox(midi) {
  if (!isBlack(midi)) return { x: LEFT + WHITE_KEYS.indexOf(midi) * KEY_WIDTH, y: 130, w: KEY_WIDTH - 2, h: 170 };
  const width = Math.round(KEY_WIDTH * 0.6);
  return { x: LEFT + (WHITE_KEYS.indexOf(midi - 1) + 1) * KEY_WIDTH - Math.round(width / 2) - 1, y: 130, w: width, h: 105 };
}
const box = ({ x, y, w, h }, color, when = '') => `drawbox=x=${x}:y=${y}:w=${w}:h=${h}:color=${color}:t=fill${when}`;

/** Drawn back to front: white keys, lit white keys, black keys, lit black keys. */
function keyboard({ bpm, notes }) {
  const all = Array.from({ length: HIGH - LOW + 1 }, (_, index) => LOW + index);
  const lit = (black) => notes.filter(({ midi }) => isBlack(midi) === black).map((note) => {
    const from = note.beat * 60 / bpm;
    // Let go a little early, so a repeated note is seen twice.
    const to = from + note.beats * 60 / bpm * 0.86;
    return box(keyBox(note.midi), COLOR[note.hand === 'lh' ? 'left' : 'right'], `:enable='between(t,${from.toFixed(3)},${to.toFixed(3)})'`);
  });
  return [
    box({ x: LEFT - 6, y: 120, w: KEY_WIDTH * WHITE_KEYS.length + 10, h: 186 }, COLOR.edge),
    ...all.filter((midi) => !isBlack(midi)).map((midi) => box(keyBox(midi), COLOR.white)), ...lit(false),
    ...all.filter(isBlack).map((midi) => box(keyBox(midi), COLOR.black)), ...lit(true),
  ].join(',');
}

function runFfmpeg(ffmpeg, args) {
  const result = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args], { encoding: 'utf8' });
  return !result.error && result.status === 0;
}

/** Written beside its final name first, so a stopped run never leaves half a file. */
function make(ffmpeg, file, args) {
  if (fs.existsSync(file)) return true;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const partial = `${file.slice(0, -path.extname(file).length)}.partial${path.extname(file)}`;
  const made = runFfmpeg(ffmpeg, [...args, partial]);
  if (made) fs.renameSync(partial, file);
  else fs.rmSync(partial, { force: true });
  return made;
}

const EXACT = ['-map_metadata', '-1', '-fflags', '+bitexact', '-flags:v', '+bitexact', '-flags:a', '+bitexact'];
const still = (ffmpeg, music, file, filter = '') => make(ffmpeg, file, [
  '-f', 'lavfi', '-i', `color=c=${COLOR.back}:s=${WIDTH}x${HEIGHT}:d=1`, '-frames:v', '1',
  // The first chord held down, whatever its place in the music.
  '-vf', `${keyboard({ bpm: 60, notes: music.notes.filter((note) => note.beat < 1).map((note) => ({ ...note, beat: 0, beats: 9 })) })}${filter}`,
  '-q:v', '4', '-update', '1',
]);

function film(ffmpeg, scratch, { folder, name, music }, mediaDir) {
  const file = path.join(mediaDir, folder, `${name}.mp4`);
  if (!fs.existsSync(file)) {
    const wav = path.join(scratch, 'sound.wav');
    fs.writeFileSync(wav, toWav(sound(music)));
    const seconds = lengthOf(music).toFixed(3);
    if (!make(ffmpeg, file, [
      '-f', 'lavfi', '-i', `color=c=${COLOR.back}:s=${WIDTH}x${HEIGHT}:r=15:d=${seconds}`, '-i', wav,
      '-vf', keyboard(music), '-t', seconds,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-pix_fmt', 'yuv420p', '-threads', '1',
      '-c:a', 'aac', '-b:a', '64k', '-movflags', '+faststart', ...EXACT,
    ])) return false;
  }
  still(ffmpeg, music, path.join(mediaDir, folder, `${name}.jpg`));
  return true;
}

function settings(mediaDir, folder, value) {
  const file = path.join(mediaDir, folder, 'metadata.yml');
  if (fs.existsSync(file)) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, stringify(value));
}

/**
 * Make whatever is missing; a file that is already there stays as it is.
 * Once all are there this only looks. Without a media folder or ffmpeg nothing is
 * made, and `clipsSkipped` says how many the demo is going without.
 */
export function makePianoClips({ mediaDir, ffmpeg = 'ffmpeg', dryRun = false }) {
  if (!mediaDir) return { clips: 0, clipsSkipped: CLIP_COUNT };
  const made = CLIP_FILES.filter((file) => fs.existsSync(path.join(mediaDir, file))).length;
  if (made === CLIP_COUNT) return { clips: made, clipsSkipped: 0 };
  if (spawnSync(ffmpeg, ['-version']).status !== 0) return { clips: made, clipsSkipped: CLIP_COUNT - made };
  if (dryRun) return { clips: CLIP_COUNT, clipsSkipped: 0 };
  // Names and posters first: the clips are what says this is finished.
  const poster = (folder, music, shape) => still(ffmpeg, music, path.join(mediaDir, folder, 'show.jpg'), shape);
  const tall = `,crop=${HEIGHT * 2 / 3}:${HEIGHT}`;
  const titles = (items) => Object.fromEntries(items.map(({ file, title }) => [file, title]));
  for (const { folder, title, summary, lessons } of COURSES) {
    const home = `${COURSE_LIBRARY}/${folder}`;
    poster(home, lessons.at(-1).music, tall);
    settings(mediaDir, home, { title, summary, labels: ['sequential'], lessons: titles(lessons) });
  }
  poster(BACKING_TRACKS, TRACKS[0].music, tall);
  settings(mediaDir, BACKING_TRACKS, { title: backingTracks.title, lessons: titles(TRACKS) });
  poster(`${ALBUMS}/${ALBUM.folder}`, musicOf({ piece: ALBUM.cover, bars: { from: 1, to: 1 } }), `,crop=${HEIGHT}:${HEIGHT}`);
  settings(mediaDir, `${ALBUMS}/${ALBUM.folder}`, { title: ALBUM.title });
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-piano-'));
  let clips = 0;
  try {
    for (const item of FILMS) if (film(ffmpeg, scratch, item, mediaDir)) clips += 1;
    for (const [index, piece] of PIECES.entries()) {
      const wav = path.join(scratch, 'track.wav');
      const file = path.join(mediaDir, trackFile(piece, index));
      if (!fs.existsSync(file)) fs.writeFileSync(wav, toWav(sound({ bpm: piece.bpm, notes: notesBetween(piece) })));
      if (make(ffmpeg, file, ['-i', wav, ...EXACT, '-metadata', `title=${piece.title}`, '-metadata', `artist=${ALBUM.artist}`,
        '-metadata', `album=${ALBUM.title}`, '-metadata', `track=${index + 1}`, '-b:a', '64k'])) clips += 1;
    }
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
  return { clips, clipsSkipped: CLIP_COUNT - clips };
}
