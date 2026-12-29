import { createAssessmentAttempt, startAssessmentAttempt, observeAssessment, finalizeAssessmentAttempt } from '../../portable/music/assessmentAttempt.mjs';
import { maxPresses, practicing } from '../../portable/music/instruction.mjs';

const stages = ['practice', 'backing', 'video', 'demo', 'playback'];

export function accepts(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
  if (input.type === 'check') {
    const pitch = midi => Number.isInteger(midi) && midi >= 0 && midi <= 127;
    if (!Array.isArray(input.notes) || !input.notes.length || input.notes.length > maxPresses) return false;
    if (input.source === 'student') return Object.keys(input).length === 3 && input.notes.every(pitch);
    return Object.keys(input).length === 2 && input.notes.every(note =>
      note?.source === 'student' && Object.keys(note).length === 2 && pitch(note.midi));
  }
  return Object.keys(input).length === 1 && stages.includes(input.type);
}

export function position(snapshot) {
  const [stage, count, last, take = '0'] = (snapshot.resumeRef ?? 'practice:0:').split(':');
  if (![...stages, 'decision'].includes(stage) || !/^\d+$/.test(count) || !/^\d+$/.test(take) || (last && !/^piano-[a-f0-9]{64}$/.test(last))) return null;
  return { stage, attempts: Number(count), take: Number(take), last };
}

export function advance(state, action, input, id) {
  if (action !== 'activity') return ['start', 'repeat', 'next'].includes(action) ? { ...state, stage: 'practice', take: state.take + 1 } : state;
  if (!accepts(input)) return null;
  if (input.type !== 'check') return { ...state, stage: input.type };
  if (!practicing(state.stage)) return null;
  return { ...state, stage: 'decision', attempts: state.attempts + 1, last: id };
}

export function evaluate(events, notes) {
  const requirement = { rubric: { id: 'piano-instruction', version: '1', criteria: { completeness: 1, cleanliness: 1 } } };
  const start = createAssessmentAttempt({ expectation: { events }, requirement });
  let attempt = startAssessmentAttempt(start, { time: 0 });
  for (const note of notes) attempt = observeAssessment(attempt, note.midi ?? note).attempt;
  // Only native aggregate evidence survives. Drop key presses and note logs.
  const { status, score, criteria, diagnostics, rubric, verdict } = finalizeAssessmentAttempt(attempt).result;
  return { status, score, criteria, diagnostics, rubric, verdict };
}
