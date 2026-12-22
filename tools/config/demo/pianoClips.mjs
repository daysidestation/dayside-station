/**
 * The demo piano's lessons, backing tracks and one album, all generated: a
 * drawn keyboard whose keys light up as they sound, over notes from the demo's
 * own music box. ffmpeg turns them into ordinary media files.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stringify } from 'yaml';
import { PIECES, notesBetween } from './pianoMusic.mjs';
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

const pieceOf = (slug) => PIECES.find((piece) => piece.slug === slug);
const part = (slug, start, end, hands = ['rh', 'lh']) => {
  const piece = pieceOf(slug);
  return { bpm: piece.bpm * 0.8, notes: hands.flatMap((hand) => notesBetween(piece, start, end, [hand]).map((note) => ({ ...note, hand }))) };
};
/** One note (or chord) after another, a beat each. */
const run = (hand, bpm, steps) => ({ bpm, notes: steps.flatMap((step, beat) => [step].flat().map((midi) => ({ midi, beat, beats: 1, hand }))) });
const upAndDown = (steps) => [...steps, ...steps.slice(0, -1).reverse()];
const major = [0, 2, 4, 5, 7, 9, 11, 12];
const minor = [0, 2, 3, 5, 7, 8, 10, 12];
const scale = (root, steps) => upAndDown(steps.map((step) => root + step));

/** Course folder → its settings and lessons. File names carry the order. */
export const COURSES = {
  'first-tunes': {
    title: 'First Tunes', summary: 'Find your hand position, then play four tunes everybody knows.',
    lessons: [
      ['01-five-notes', 'Five notes, five fingers', run('rh', 76, upAndDown([60, 62, 64, 65, 67]))],
      ['02-left-hand', 'The left hand joins in', run('lh', 76, upAndDown([48, 50, 52, 53, 55]))],
      ['03-hot-cross-buns', 'Hot Cross Buns', part('hot-cross-buns', 0, 3)],
      ['04-twinkle', 'Twinkle, Twinkle: the first line', part('twinkle-twinkle', 0, 3)],
      ['05-ode-to-joy', 'Ode to Joy: the opening', part('ode-to-joy', 0, 7)],
      ['06-minuet', 'Minuet in G: eight bars', part('minuet-in-g', 0, 7)],
    ],
  },
  'scales-and-chords': {
    title: 'Scales and Chords', summary: 'Four short warm-ups to play along with.',
    lessons: [
      ['01-c-major', 'C major, up and down', run('rh', 88, scale(60, major))],
      ['02-g-major', 'G major, with one sharp', run('rh', 88, scale(67, major))],
      ['03-a-minor', 'A minor', run('rh', 80, scale(57, minor))],
      ['04-three-chords', 'Three chords: C, F and G', run('rh', 60, [[60, 64, 67], [60, 65, 69], [60, 64, 67], [59, 62, 67], [60, 64, 67], [60, 65, 69], [59, 62, 67], [60, 64, 67]])],
    ],
  },
};
/** The left hand alone: the tune is yours to play. */
const TRACKS = [
  ['01-ode-to-joy', 'Ode to Joy (left hand only)', part('ode-to-joy', 0, 15, ['lh'])],
  ['02-twinkle-twinkle', 'Twinkle, Twinkle (left hand only)', part('twinkle-twinkle', 0, 11, ['lh'])],
];
const ALBUM = { folder: 'pieces-we-play', title: 'Pieces We Play', artist: 'The Demo Music Box' };

const FILMS = [
  ...Object.entries(COURSES).flatMap(([folder, course]) => course.lessons.map(([name, , music]) => ({ folder: `${COURSE_LIBRARY}/${folder}`, name, music }))),
  ...TRACKS.map(([name, , music]) => ({ folder: BACKING_TRACKS, name, music })),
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
  for (const [folder, course] of Object.entries(COURSES)) {
    const home = `${COURSE_LIBRARY}/${folder}`;
    poster(home, course.lessons.at(-1)[2], tall);
    settings(mediaDir, home, {
      title: course.title, summary: course.summary, labels: ['sequential'],
      lessons: Object.fromEntries(course.lessons.map(([name, title]) => [name, title])),
    });
  }
  poster(BACKING_TRACKS, TRACKS[0][2], tall);
  settings(mediaDir, BACKING_TRACKS, { title: 'Play-along', lessons: Object.fromEntries(TRACKS.map(([name, title]) => [name, title])) });
  poster(`${ALBUMS}/${ALBUM.folder}`, part('ode-to-joy', 0, 0), `,crop=${HEIGHT}:${HEIGHT}`);
  settings(mediaDir, `${ALBUMS}/${ALBUM.folder}`, { title: ALBUM.title });
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-piano-'));
  let clips = 0;
  try {
    for (const item of FILMS) if (film(ffmpeg, scratch, item, mediaDir)) clips += 1;
    for (const [index, piece] of PIECES.entries()) {
      const wav = path.join(scratch, 'track.wav');
      const file = path.join(mediaDir, trackFile(piece, index));
      if (!fs.existsSync(file)) fs.writeFileSync(wav, toWav(sound({ bpm: piece.bpm, notes: notesBetween(piece, 0, piece.rh.length - 1) })));
      if (make(ffmpeg, file, ['-i', wav, ...EXACT, '-metadata', `title=${piece.title}`, '-metadata', `artist=${ALBUM.artist}`,
        '-metadata', `album=${ALBUM.title}`, '-metadata', `track=${index + 1}`, '-b:a', '64k'])) clips += 1;
    }
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
  return { clips, clipsSkipped: CLIP_COUNT - clips };
}
