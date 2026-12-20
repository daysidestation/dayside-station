import { expect, it } from 'vitest';
import { modules, validateLesson, resolveModule, negotiate } from '../server/public.mjs';

const beats = Object.entries({
  image: { src: '/photo', alt: 'Drawing' }, text: { text: 'Read' },
  choice: { options: ['One', 'Two'] }, reveal: { text: 'Two' }, video: { src: '/clip' },
}).map(([id, inputs]) => ({ id, use: id + '@1', with: inputs }));
const doc = { id: 'lesson', objective: 'Compare', beats };
it('loads registered modules and accepts extensions', () => {
  expect(validateLesson(doc)).toEqual([]);
  const registry = { ...modules, 'graph@1': { validate: () => true } };
  expect(validateLesson({ ...doc, beats: [{ id: 'graph', use: 'graph@1' }] }, registry)).toEqual([]);
  expect(resolveModule('text@1', { text: 'Hi' })).toBe(modules['text@1']);
});
it('reports indexed duplicate IDs and input errors', () => {
  const invalid = [...beats];
  invalid[2] = { ...beats[2], id: beats[0].id, with: {} };
  expect(validateLesson({ ...doc, beats: invalid }).map(e => e.path)).toEqual(['beats[2].id', 'beats[2].with']);
});
it('negotiates display, response inputs, concurrency and audio per beat', () => {
  const surface = { width: 800, inputs: ['select'], simultaneous: 2, audio: true };
  expect(negotiate(doc, surface).every(r => r.status === 'supported')).toBe(true);
  expect(negotiate(doc, { ...surface, width: 0 })[0].status).toBe('blocked');
  expect(negotiate(doc, { ...surface, inputs: [] })[2].status).toBe('blocked');
  expect(negotiate({ ...doc, beats: [{ ...beats[2], response: 'each' }] }, { ...surface, simultaneous: 1 })[0].status).toBe('blocked');
  expect(negotiate(doc, { ...surface, audio: false })[4].status).toBe('blocked');
  expect(negotiate({ ...doc, beats: [{ ...beats[4], with: { src: '/clip', transcript: 'Narration' } }] }, { ...surface, audio: false })[0].status).toBe('fallback');
});
it('validates participation flags, prompts and private choice keys', () => {
  const choice = { ...beats[2], attributed: true, graded: true, answerKey: 1 };
  const paths = changes => validateLesson({ ...doc, beats: [{ ...choice, ...changes }] }).map(e => e.path);
  expect(paths({})).toEqual([]);
  expect(paths({ attributed: 'yes', graded: 1, answerKey: 2 })).toEqual(['beats[0].attributed', 'beats[0].graded', 'beats[0].answerKey']);
  expect(paths({ with: { options: ['One', 'Two'], prompt: 1 } })).toEqual(['beats[0].with']);
});
it('supports individual participation when the known audience has one person', () => {
  const single = { ...doc, beats: [{ ...beats[2], response: 'each' }] };
  expect(negotiate(single, { width: 800, inputs: ['select'], simultaneous: 1, audienceSize: 1 })[0].status).toBe('supported');
});
it('reports invalid optional transcripts at their indexed input paths', () => {
  const mediaBeats = ['audio@1', 'video@1'].map(use => ({ id: use, use, with: { src: '/clip', transcript: 42 } }));
  expect(validateLesson({ ...doc, beats: mediaBeats }).map(error => error.path)).toEqual(['beats[0].with', 'beats[1].with']);
});

it('rejects blank choices for Learning while preserving the School option predicate', async () => {
  const {validChoiceOptions} = await import('./registry.mjs');
  for (const blank of ['','  ','\t']) {
    const inputs = {options:['Yes',blank]};
    expect(validChoiceOptions(inputs)).toBe(true);
    expect(resolveModule('choice@1',inputs)).toBeNull();
  }
});

it('requires capacity even for one respondent', () => {
  const one = { beats: [{ ...beats[2], response: 'one' }] };
  expect(negotiate(one, {width:800, inputs:['select'], simultaneous:0})[0].status).toBe('blocked');
});
