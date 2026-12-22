/**
 * The demo piano's music: short public-domain tunes and a few pieces written
 * for the demo, typed out here and engraved as MusicXML, plus the exercise
 * bank. Nothing is downloaded.
 *
 * A bar is a list of notes, `PITCH:BEATS`; `r` is a rest and `+` joins a chord.
 * `passages` are what Learn teaches, by bar position (from 0, inclusive).
 */
const DIVISIONS = 4;
const TYPES = { 0.5: ['eighth', 0], 1: ['quarter', 0], 1.5: ['quarter', 1], 2: ['half', 0], 3: ['half', 1], 4: ['whole', 0] };
const SHARPS = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];
const SEMITONES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

const ODE_A = ['E4:1 E4:1 F4:1 G4:1', 'G4:1 F4:1 E4:1 D4:1', 'C4:1 C4:1 D4:1 E4:1'];
const ODE_BASS = ['C3+G3:4', 'G2+G3:4', 'C3+G3:4'];
const STAR_A = ['C4:1 C4:1 G4:1 G4:1', 'A4:1 A4:1 G4:2', 'F4:1 F4:1 E4:1 E4:1', 'D4:1 D4:1 C4:2'];
const STAR_B = ['G4:1 G4:1 F4:1 F4:1', 'E4:1 E4:1 D4:2'];
const STAR_BASS_A = ['C3:2 E3:2', 'F3:2 E3:2', 'D3:2 C3:2', 'G2:2 C3:2'];
const STAR_BASS_B = ['E3:2 D3:2', 'C3:2 G2:2'];
const MINUET_A = ['D5:1 G4:.5 A4:.5 B4:.5 C5:.5', 'D5:1 G4:1 G4:1', 'E5:1 C5:.5 D5:.5 E5:.5 F#5:.5', 'G5:1 G4:1 G4:1',
  'C5:1 D5:.5 C5:.5 B4:.5 A4:.5', 'B4:1 C5:.5 B4:.5 A4:.5 G4:.5'];

export const PIECES = [
  {
    slug: 'hot-cross-buns', folder: 'first-pieces', title: 'Hot Cross Buns', composer: 'Traditional', fifths: 0, beats: 4, bpm: 84,
    passages: [[0, 1], [2, 3]],
    rh: ['E4:1 D4:1 C4:2', 'E4:1 D4:1 C4:2', 'C4:.5 C4:.5 C4:.5 C4:.5 D4:.5 D4:.5 D4:.5 D4:.5', 'E4:1 D4:1 C4:2'],
    lh: ['C3:2 E3:2', 'C3:2 E3:2', 'C3:2 G3:2', 'G3:2 C3:2'],
  },
  {
    slug: 'twinkle-twinkle', folder: 'first-pieces', title: 'Twinkle, Twinkle, Little Star', composer: 'Traditional', fifths: 0, beats: 4, bpm: 92,
    passages: [[0, 3], [4, 7], [8, 11]],
    rh: [...STAR_A, ...STAR_B, ...STAR_B, ...STAR_A],
    lh: [...STAR_BASS_A, ...STAR_BASS_B, ...STAR_BASS_B, ...STAR_BASS_A],
  },
  {
    slug: 'ode-to-joy', folder: 'first-pieces', title: 'Ode to Joy', composer: 'Ludwig van Beethoven', fifths: 0, beats: 4, bpm: 96,
    passages: [[0, 3], [4, 7], [8, 11], [12, 15]],
    rh: [...ODE_A, 'E4:1.5 D4:.5 D4:2', ...ODE_A, 'D4:1.5 C4:.5 C4:2',
      'D4:1 D4:1 E4:1 C4:1', 'D4:1 E4:.5 F4:.5 E4:1 C4:1', 'D4:1 E4:.5 F4:.5 E4:1 D4:1', 'C4:1 D4:1 G3:2', ...ODE_A, 'D4:1.5 C4:.5 C4:2'],
    lh: [...ODE_BASS, 'G2+G3:4', ...ODE_BASS, 'G2:2 C3:2', 'G2+G3:4', 'G2+G3:4', 'G2+G3:4', 'A2:2 G2:2', ...ODE_BASS, 'G2:2 C3:2'],
  },
  {
    slug: 'rainy-window-waltz', folder: 'recital-pieces', title: 'Rainy Window Waltz', composer: 'Written for this demo', fifths: 0, mode: 'minor', beats: 3, bpm: 108,
    passages: [[0, 3], [4, 7], [8, 11], [12, 15]],
    rh: ['E5:2 C5:1', 'A4:3', 'D5:2 B4:1', 'G#4:3', 'C5:1 B4:1 A4:1', 'E4:2 A4:1', 'B4:1 A4:1 G#4:1', 'A4:3',
      'G4:2 C5:1', 'E5:3', 'D5:2 G4:1', 'B4:3', 'E5:2 C5:1', 'A4:2 F4:1', 'E4:1 G#4:1 B4:1', 'A4:3'],
    lh: ['A2:1 E3+C4:1 E3+C4:1', 'A2:1 E3+C4:1 E3+C4:1', 'E2:1 E3+B3:1 E3+B3:1', 'E2:1 E3+B3:1 E3+B3:1',
      'A2:1 E3+C4:1 E3+C4:1', 'A2:1 E3+C4:1 E3+C4:1', 'E2:1 E3+D4:1 E3+D4:1', 'A2:3',
      'C3:1 E3+G3:1 E3+G3:1', 'C3:1 E3+G3:1 E3+G3:1', 'G2:1 D3+B3:1 D3+B3:1', 'G2:1 D3+B3:1 D3+B3:1',
      'A2:1 E3+C4:1 E3+C4:1', 'D3:1 F3+A3:1 F3+A3:1', 'E2:1 E3+B3:1 E3+B3:1', 'A2:3'],
  },
  {
    slug: 'minuet-in-g', folder: 'recital-pieces', title: 'Minuet in G', composer: 'Christian Petzold', fifths: 1, beats: 3, bpm: 112,
    passages: [[0, 3], [4, 7], [8, 11], [12, 15]],
    rh: [...MINUET_A, 'F#4:1 G4:.5 A4:.5 B4:.5 G4:.5', 'A4:3', ...MINUET_A, 'A4:1 B4:.5 A4:.5 G4:.5 F#4:.5', 'G4:3'],
    lh: ['G3:2 A3:1', 'B3:3', 'C4:3', 'B3:3', 'A3:3', 'G3:3', 'D4:1 B3:1 G3:1', 'D4:1 D3:.5 C4:.5 B3:.5 A3:.5',
      'B3:2 A3:1', 'G3:1 B3:1 G3:1', 'C4:3', 'B3:1 C4:.5 B3:.5 A3:.5 G3:.5', 'A3:2 F#3:1', 'G3:2 B3:1', 'C4:1 D4:1 D3:1', 'G3:2 G2:1'],
  },
  {
    slug: 'paper-boats', folder: 'recital-pieces', title: 'Paper Boats', composer: 'Written for this demo', fifths: 1, beats: 4, bpm: 88,
    passages: [[0, 3], [4, 7]],
    rh: ['G4:1 A4:1 B4:2', 'D5:1 B4:1 A4:2', 'G4:1 B4:1 E5:2', 'D5:4', 'E5:1 D5:1 B4:2', 'C5:1 B4:1 A4:2', 'B4:1 A4:1 F#4:2', 'G4:4'],
    lh: ['G2:1 D3:1 G3:1 D3:1', 'D3:1 A3:1 D3:1 A3:1', 'E3:1 B3:1 E3:1 B3:1', 'G2:1 D3:1 G3:1 D3:1',
      'C3:1 G3:1 C3:1 G3:1', 'A2:1 E3:1 A3:1 E3:1', 'D3:1 A3:1 D3:1 A3:1', 'G2:4'],
  },
];

/** Short tunes for the Composer shelf. `who` is a role in piano.mjs. */
export const TUNES = [
  { slug: 'before-breakfast', who: 'beginner', daysBack: 9, share: true, title: 'A Hum for Before Breakfast', composer: 'A family tune', fifths: 0, beats: 4, bpm: 90,
    rh: ['C5:1 G4:1 E4:2', 'F4:1 A4:1 G4:2', 'E4:1 F4:1 G4:1 A4:1', 'G4:4'], lh: ['C3+G3:4', 'F3+A3:4', 'C3+G3:4', 'C3+E3:4'] },
  { slug: 'nothing-in-the-cupboard', who: 'main', daysBack: 17, share: false, title: 'Nothing Left in the Cupboard', composer: 'A family tune', fifths: 0, beats: 3, bpm: 76,
    rh: ['A4:2 B4:1', 'C5:3', 'B4:2 A4:1', 'E4:3'], lh: ['A2+E3:3', 'F2+C3:3', 'E2+B2:3', 'A2+E3:3'] },
];

export const scoreIdOf = ({ folder, slug }) => `files:docs/sheet-music/${folder}/${slug}.musicxml`;

function parsePitch(text) {
  const [, step, sharp, octave] = /^([A-G])(#?)(\d)$/.exec(text) ?? [];
  if (!step) throw new Error(`Unknown pitch ${text}`);
  return { step, alter: sharp ? 1 : 0, octave: Number(octave), midi: (Number(octave) + 1) * 12 + SEMITONES[step] + (sharp ? 1 : 0) };
}

function parseBar(bar, beats) {
  const notes = bar.split(' ').map((token) => {
    const [pitches, length] = token.split(':');
    return { beats: Number(length), pitches: pitches === 'r' ? [] : pitches.split('+').map(parsePitch) };
  });
  if (notes.reduce((sum, note) => sum + note.beats, 0) !== beats) throw new Error(`Bar does not hold ${beats} beats: ${bar}`);
  return notes;
}

function noteXml(note, staff, fifths) {
  const [type, dots] = TYPES[note.beats];
  const lead = `<duration>${note.beats * DIVISIONS}</duration><voice>${staff === 1 ? 1 : 5}</voice><type>${type}</type>${'<dot/>'.repeat(dots)}`;
  if (!note.pitches.length) return `<note><rest/>${lead}<staff>${staff}</staff></note>`;
  return note.pitches.map(({ step, alter, octave }, index) => {
    const inKey = SHARPS.slice(0, fifths).includes(step) ? 1 : 0;
    const accidental = alter === inKey ? '' : `<accidental>${alter ? 'sharp' : 'natural'}</accidental>`;
    return `<note>${index ? '<chord/>' : ''}<pitch><step>${step}</step>${alter ? `<alter>${alter}</alter>` : ''}<octave>${octave}</octave></pitch>${lead}${accidental}<staff>${staff}</staff></note>`;
  }).join('');
}

export function toMusicXml({ title, composer, fifths, mode = 'major', beats, bpm, rh, lh }) {
  if (rh.length !== lh.length) throw new Error(`${title}: the hands have different lengths`);
  const hand = (text, staff) => parseBar(text, beats).map((note) => noteXml(note, staff, fifths)).join('');
  const bars = rh.map((bar, index) => {
    const opening = index ? '' : `
      <attributes><divisions>${DIVISIONS}</divisions><key><fifths>${fifths}</fifths><mode>${mode}</mode></key><time><beats>${beats}</beats><beat-type>4</beat-type></time><staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>
      <direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${bpm}</per-minute></metronome></direction-type><staff>1</staff><sound tempo="${bpm}"/></direction>`;
    const last = index === rh.length - 1 ? '<barline location="right"><bar-style>light-heavy</bar-style></barline>' : '';
    return `    <measure number="${index + 1}">${opening}
      ${hand(bar, 1)}
      <backup><duration>${beats * DIVISIONS}</duration></backup>
      ${hand(lh[index], 2)}${last}
    </measure>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0">
  <work><work-title>${title}</work-title></work>
  <identification><creator type="composer">${composer}</creator></identification>
  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1">
${bars.join('\n')}
  </part>
</score-partwise>
`;
}

/** Notes played between two bars, with their beat from the start of the range. */
export function notesBetween(piece, start, end, parts = ['rh', 'lh']) {
  return parts.flatMap((part) => piece[part].slice(start, end + 1).flatMap((bar, index) => {
    let beat = index * piece.beats;
    return parseBar(bar, piece.beats).flatMap((note) => {
      const at = beat;
      beat += note.beats;
      return note.pitches.map(({ midi }) => ({ midi, beat: at, beats: note.beats }));
    });
  })).sort((a, b) => a.beat - b.beat || a.midi - b.midi);
}

// Exercise bank

const WHITE = [0, 2, 4, 5, 7, 9, 11];
const degree = (index) => WHITE[index % 7] + 12 * Math.floor(index / 7);
/** The first six five-finger studies (Hanon, 1873), as scale steps above the thumb. */
const STUDIES = [
  [0, 2, 3, 4, 5, 4, 3, 2], [0, 2, 5, 4, 3, 4, 3, 2], [0, 2, 5, 4, 3, 2, 3, 4],
  [0, 1, 0, 2, 5, 4, 3, 2], [0, 5, 4, 5, 3, 4, 2, 3], [0, 5, 4, 5, 3, 5, 2, 5],
];
const PROVENANCE = { tradition: 'classical', source: { license: 'Public domain' } };

function study(steps, index) {
  return {
    schema_version: 1, id: `drills/hanon/${String(index + 1).padStart(3, '0')}`, title: `Hanon Exercise No. ${index + 1}`,
    subtitle: 'Even fingers, both hands together', key: 'C', meter: '2/4', staff: 'grand',
    tempo: { unit: 'quarter', start_bpm: 60, target_bpm: 108 },
    events: [0, 1].flatMap((up) => steps.map((step) => {
      const midi = 48 + degree(step + up);
      return { value: '16th', notes: [{ midi: midi + 12, hand: 'right' }, { midi, hand: 'left' }] };
    })),
    supports: ['free', 'metronome', 'cued'], ordering: 'strict',
    expansion: { axes: { root: { values: ['C', 'F', 'G'] }, direction: { values: ['up-then-down', 'up'] }, span_octaves: { values: [1, 2] } } },
    provenance: PROVENANCE, tags: ['five-finger', 'evenness'], derived: { form: 'drill' },
  };
}

export const HANON_STEPS = STUDIES.length;
export const BANK = {
  index: { title: 'Exercise Library' },
  'scales/index': { title: 'Scales', subtitle: 'Every key, one hand or both', ordered: false },
  'scales/modes': {
    schema_version: 1, id: 'scales/modes', title: 'Major and minor scales', key: 'C', meter: '4/4', staff: 'treble',
    tempo: { unit: 'quarter', start_bpm: 60, target_bpm: 100 },
    events: [0, 2, 4, 5, 7, 9, 11, 12].map((step) => ({ value: 'quarter', notes: [{ midi: 60 + step, hand: 'right' }] })),
    supports: ['free', 'metronome', 'cued'], ordering: 'strict',
    expansion: { axes: {
      root: { values: 'all' },
      mode: { values: [{ id: 'ionian', intervals: [0, 2, 4, 5, 7, 9, 11, 12] }, { id: 'aeolian', intervals: [0, 2, 3, 5, 7, 8, 10, 12] }] },
      direction: { values: ['up', 'up-then-down'] }, span_octaves: { values: [1, 2] }, hand: { values: ['R', 'L', 'RL'] },
    } },
    provenance: PROVENANCE, tags: ['scale'], derived: { form: 'scale' },
  },
  'chords/index': { title: 'Chords', subtitle: 'Three notes at once', ordered: false },
  'chords/triads': {
    schema_version: 1, id: 'chords/triads', title: 'Triads', key: 'C', meter: '4/4', staff: 'treble',
    tempo: { unit: 'quarter', start_bpm: 60, target_bpm: 90 },
    events: [{ value: 'whole', notes: [60, 64, 67].map((midi) => ({ midi, hand: 'right' })) }],
    supports: ['free'], ordering: 'strict',
    expansion: { axes: {
      root: { values: 'all' }, quality: { values: [{ id: 'major', intervals: [0, 4, 7] }, { id: 'minor', intervals: [0, 3, 7] }] },
      inversion: { values: ['root', '1st', '2nd'] },
    } },
    provenance: PROVENANCE, tags: ['triad'], derived: { form: 'chord' },
  },
  'drills/index': { title: 'Drills', subtitle: 'Short patterns for strong, even fingers', ordered: false },
  'drills/hanon/index': { title: 'Hanon: The Virtuoso Pianist', subtitle: `Exercises 1–${STUDIES.length}`, ordered: true, provenance: PROVENANCE },
  ...Object.fromEntries(STUDIES.map(study).map((seed) => [seed.id, seed])),
};
