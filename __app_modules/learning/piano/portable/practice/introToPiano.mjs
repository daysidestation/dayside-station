// Practice rules for the installed Introduction to Piano. The exercises come from the pack.
// This is local practice, with no course or school credit.
export const whiteKeys = [60, 62, 64, 65, 67, 69, 71, 72];
export const accidentalKeys = [61, 63, 66, 68, 70];
export const noteLabel = midi => ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'B♭', 'B', 'C'][midi - 60];
export const keyLabel = midi => midi === 60 ? 'Middle C' : midi === 72 ? 'High C' : noteLabel(midi);
export const startLesson = (index = 0) => ({ index, offset: 0, wrong: null, done: false });

export function playNote(state, midi, units) {
  if (state.done || !Number.isInteger(midi) || midi < 0 || midi > 127) return state;
  const target = units[state.index].notes[state.offset];
  if (target == null) return state;
  return target === midi
    ? { ...state, offset: state.offset + 1, wrong: null }
    : { ...state, wrong: midi };
}

export function advance(state, units) {
  if (state.done || state.offset !== units[state.index].notes.length) return state;
  return state.index === units.length - 1 ? { ...state, done: true } : startLesson(state.index + 1);
}
