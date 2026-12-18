import { describe, expect, it } from 'vitest';
import { compileScoreExpectation } from '../../../performance/assessmentAttempt.js';
import { demonstrationTimeline, DEMO_LEAD_MS } from './useRunDemonstration.js';
import { soundingEvents, writtenDurations, writtenKey } from './passageSounding.js';

// Listen plays the passage on the piano: each note must be held for its written length at the take's tempo, not
// struck and dropped. The engraver's cursor steps carry pitches but no lengths (osmdRender buildSteps); the lengths
// are on its per-note records (`layout.notes`) and its tie heads (`layout.ties`).
//
// One bar of 4/4 and a bit, at 60 bpm (1000 ms a quarter):
//   C4 quarter @0, D4 half @1, E4 dotted quarter @3, F4 eighth @4.5,
//   G4 quarter @5 tied to a quarter @6, then G4 quarter @7 (the same pitch struck again).
const written = [
  { midi: 60, onsetQuarter: 0, durationQuarters: 1 },
  { midi: 62, onsetQuarter: 1, durationQuarters: 2 },
  { midi: 64, onsetQuarter: 3, durationQuarters: 1.5 },
  { midi: 65, onsetQuarter: 4.5, durationQuarters: 0.5 },
  { midi: 67, onsetQuarter: 5, durationQuarters: 1, tie: 'start' },
  { midi: 67, onsetQuarter: 7, durationQuarters: 1 },
];
const layout = {
  notes: written.map((note) => ({ ...note, staff: 0 })),
  // As buildSteps gives them: no length on a step's notes.
  steps: written.map(({ midi, onsetQuarter, tie }) => ({ onsetQuarter, measure: onsetQuarter < 4 ? 0 : 1,
    notes: [{ midi, staff: 0, ...(tie ? { tie } : {}) }] })),
  ties: [{ midi: 67, staff: 0, onsetQuarter: 6, durationQuarters: 1, tie: 'stop', measure: 1 }],
};
const tempoMap = [{ onsetQuarter: 0, bpm: 60 }];

/** The compile input ScorePassage builds from the layout. */
function passageNotes() {
  const lengths = writtenDurations(layout.notes);
  return [
    ...layout.steps.flatMap((step) => step.notes.map((note) => ({ ...note, onsetQuarter: step.onsetQuarter, measureIndex: step.measure,
      writtenQuarters: lengths.get(writtenKey(step.onsetQuarter, note.staff, note.midi)) }))),
    ...layout.ties.map((tie) => ({ midi: tie.midi, tie: tie.tie, staff: tie.staff, onsetQuarter: tie.onsetQuarter,
      durationQuarters: tie.durationQuarters, measureIndex: tie.measure })),
  ];
}

const notesOf = (timeline) => timeline.filter((event) => event.type !== 'step')
  .map(({ t, type, note }) => [Math.round(t), type === 'note_on' ? 'on' : 'off', note]);

describe('Listen holds each note for its written length', () => {
  it('quarters, a half, a dotted note, an eighth and a tie: note-on to note-off is the written length', () => {
    const args = { notes: passageNotes(), source: { id: 'score' }, tempoMap };
    const expectation = { ...compileScoreExpectation(args), soundingEvents: soundingEvents(args) };
    const { timeline } = demonstrationTimeline(expectation);
    const at = (ms) => DEMO_LEAD_MS + ms;
    expect(notesOf(timeline)).toEqual([
      [at(0), 'on', 60], [at(990), 'off', 60],
      [at(1000), 'on', 62], [at(2990), 'off', 62],
      [at(3000), 'on', 64], [at(4490), 'off', 64],
      [at(4500), 'on', 65], [at(4990), 'off', 65],
      // The tie is one note two quarters long; the G struck after it is a fresh note, 10 ms after the release.
      [at(5000), 'on', 67], [at(6990), 'off', 67],
      [at(7000), 'on', 67], [at(7990), 'off', 67],
    ]);
  });

  it('the take\'s own expectation (judged as before) still carries no written lengths on untied notes', () => {
    const args = { notes: passageNotes(), source: { id: 'score' }, tempoMap };
    const judged = compileScoreExpectation(args);
    expect(judged.events.map((event) => event.durationQuarters)).toEqual([0, 0, 0, 0, 2, 0]);
  });

  it('with no written lengths at all, a note sounds until the next one rather than a 20 ms blip', () => {
    const { timeline } = demonstrationTimeline(compileScoreExpectation({ notes: passageNotes(), source: { id: 'score' }, tempoMap }));
    const lengths = [];
    const open = new Map();
    for (const [t, type, note] of notesOf(timeline)) {
      if (type === 'on') open.set(note, t); else { lengths.push(t - open.get(note)); open.delete(note); }
    }
    expect(lengths).toEqual([990, 1990, 1490, 490, 1990, 990]);
  });
});
