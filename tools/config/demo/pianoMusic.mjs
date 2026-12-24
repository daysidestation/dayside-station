/**
 * The demo piano's music: the scores, tunes and exercises written in
 * content/piano, with the notes read out of the score files.
 */
import fs from 'node:fs';
import { musicXmlToNotes } from '../../../__capabilities/music-notation/portable/musicXmlToNotes.mjs';
import { readContent } from './content.mjs';

const SCORES = new URL('../../../__docs/configuration/demo/content/piano/scores/', import.meta.url);
const { pieces, tunes } = readContent('piano/scores');
const EXERCISES = readContent('piano/exercises');

/** One hand's notes from a two-staff score: the other staff's become empty time. */
function handNotes(xml, staff) {
  const alone = xml.replace(/<note\b[\s\S]*?<\/note>/g, (note) => {
    if (note.includes(`<staff>${staff}</staff>`)) return note;
    return /<chord\b/.test(note) ? '' : `<forward>${/<duration>\d+<\/duration>/.exec(note)?.[0] ?? ''}</forward>`;
  });
  const { ppq, notes } = musicXmlToNotes(alone);
  return notes.map(({ ticks, durationTicks, midi }) => ({ midi, beat: ticks / ppq, beats: durationTicks / ppq }));
}

function readScore(folder, slug) {
  const xml = fs.readFileSync(new URL(`${folder}/${slug}.musicxml`, SCORES), 'utf8');
  const read = (tag) => new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(xml)[1];
  return {
    slug, folder, xml, title: read('work-title'), fifths: Number(read('fifths')), beats: Number(read('beats')), bpm: Number(read('per-minute')),
    bars: xml.match(/<measure\b/g).length, rh: handNotes(xml, 1), lh: handNotes(xml, 2),
  };
}

/** `passages` are what Learn teaches, by bar number. */
export const PIECES = pieces.map(({ piece, folder, passages }) => ({ ...readScore(folder, piece), passages }));
/** Short tunes for the Composer shelf. `who` is a role in players.yml. */
export const TUNES = tunes.map(({ tune, ...about }) => ({ ...readScore('tunes', tune), ...about }));

/** A piece or a tune. */
export const pieceBySlug = (slug) => [...PIECES, ...TUNES].find((piece) => piece.slug === slug);
export const scoreIdOf = ({ folder, slug }) => `files:docs/sheet-music/${folder}/${slug}.musicxml`;

/** Notes played from one bar number to another, with their beat from the start of the range. */
export function notesBetween(piece, { from, to } = { from: 1, to: piece.bars }, parts = ['rh', 'lh']) {
  const [start, end] = [(from - 1) * piece.beats, to * piece.beats];
  return parts.flatMap((part) => piece[part].filter(({ beat }) => beat >= start && beat < end).map((note) => ({ ...note, beat: note.beat - start })))
    .sort((a, b) => a.beat - b.beat || a.midi - b.midi);
}

const SEMITONES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
/** The piano key a written note such as `F#4` is; C4 is 60. */
export function midiOf(written) {
  const [, step, sharp, octave] = /^([A-G])(#?)(\d)$/.exec(written) ?? [];
  if (!step) throw new Error(`Unknown note ${written}`);
  return (Number(octave) + 1) * 12 + SEMITONES[step] + (sharp ? 1 : 0);
}

const WHITE_KEYS = Object.values(SEMITONES);
const whiteKey = (index) => WHITE_KEYS[index % 7] + 12 * Math.floor(index / 7);
export const hanonId = (number) => `${EXERCISES.hanon.exercise.id}/${String(number).padStart(3, '0')}`;

/** A study played on C and once more a step higher, by both hands. */
const hanonStudy = ({ steps }, index) => ({
  ...EXERCISES.hanon.exercise, id: hanonId(index + 1), title: `${EXERCISES.hanon.exercise.title} ${index + 1}`,
  events: [0, 1].flatMap((up) => steps.map((step) => {
    const midi = 48 + whiteKey(step + up);
    return { value: '16th', notes: [{ midi: midi + 12, hand: 'right' }, { midi, hand: 'left' }] };
  })),
});

/** The exercise library, by file name under content/music. */
export const BANK = {
  ...EXERCISES.library,
  ...Object.fromEntries(EXERCISES.hanon.studies.map(hanonStudy).map((exercise) => [exercise.id, exercise])),
};
/** Tries at the exercise programs. */
export const EXERCISES_PLAYED = EXERCISES.played;
