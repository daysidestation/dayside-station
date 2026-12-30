import { expect, it } from 'vitest';
import { createScoreReader, MAX_PARTS, PART_CHARS, readScorePart, readView, scoreParts } from './view.mjs';

it('sends a document in parts and puts it together again, also after a line that dropped half way', () => {
  const document = '<score>' + '𝄞é'.repeat(PART_CHARS) + '</score>';
  const parts = scoreParts('s1', document);
  const read = createScoreReader();
  expect(read(parts[0])).toBeNull();
  const answers = parts.map(part => read(readScorePart(JSON.parse(JSON.stringify(part)))));
  expect(answers.slice(0, -1).every(answer => answer === null)).toBe(true);
  expect(answers.at(-1)).toEqual({ id: 's1', document });
  expect(scoreParts('long', 'x'.repeat(PART_CHARS * MAX_PARTS + 1))).toBeNull();
});
it('reads the views it can draw', () => {
  expect(readView({ kind: 'screen', title: ' Games ' })).toEqual({ kind: 'screen', title: 'Games', label: null, next: null });
  expect(readView({ kind: 'page', title: 'Ode', score: 's1', from: 0, to: 7, at: { bar: 2, quarter: 1.5 } }))
    .toMatchObject({ kind: 'page', from: 0, to: 7, at: { bar: 2, quarter: 1.5 } });
  expect(readView({ kind: 'drill', title: 'Ode', score: 's1', from: 0, to: 3, cursor: 5, showCursor: true, wrong: 67, hands: ['rh'] }))
    .toMatchObject({ cursor: 5, showCursor: true, wrong: 67, hands: ['rh'], leadIn: 0, hidden: false });
});
it('says what is open when the music cannot be placed, and nothing for nonsense', () => {
  expect(readView({ kind: 'page', title: 'Ode', from: 4, to: 2, score: 's1' })).toMatchObject({ kind: 'screen', title: 'Ode' });
  for (const bad of [null, {}, { kind: 'video', title: 'x' }, { kind: 'screen' }]) expect(readView(bad)).toBeNull();
});
