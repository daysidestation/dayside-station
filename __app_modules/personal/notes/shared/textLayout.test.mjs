import { describe, expect, it } from 'vitest';
import { readText, writeText } from './textLayout.mjs';

const lay = (text, kinds = [], options = {}) => {
  const read = readText(text, options);
  return read.markdown ?? writeText(read, { kinds: Object.fromEntries(kinds.map((kind, at) => [at, kind])), starts: options.starts });
};
const words = text => text.match(/[\p{L}\p{N}]+/gu);

it('writes headings, lists and lines from what each line is', () => {
  const text = 'Lemon rice\nServes 4\nIngredients\n2 cups rice\n1 lemon';
  const body = lay(text, ['heading', 'text', 'heading', 'item', 'item']);
  expect(body).toBe('## Lemon rice\n\nServes 4\n\n## Ingredients\n\n- 2 cups rice\n- 1 lemon');
  expect(words(body)).toEqual(words(text));
});

it('keeps every word whatever it is told that the lines are', () => {
  const text = 'One\nTwo eggs\n\n• Three\n4. Four\nA\tB\nfive 5:15\n9:14 AM\nSix *seven* <b>';
  for (const kind of ['heading', 'item', 'speaker', 'text', 'rest', 'nonsense']) {
    const { pieces } = readText(text);
    expect(words(lay(text, pieces.map(() => kind)))).toEqual(words(text));
  }
});

it('knows tables, bullets, numbers and wrapped lines by itself', () => {
  expect(readText('Day\tTime\nMonday\t3:15').asked).toEqual([]);
  expect(lay('Day\tTime\nMonday\t3:15')).toBe('| Day | Time |\n| --- | --- |\n| Monday | 3:15 |');
  expect(lay('• Two eggs\n• One lemon\n1. Wash\n2. Cut')).toBe('- Two eggs\n- One lemon\n\n1. Wash\n2. Cut');
  expect(lay('To bring\n• Eggs\n• Milk', ['item'])).toBe('To bring\n\n- Eggs\n- Milk');
  expect(lay('It joined the lake to the river, and freight rates\nfell by half.')).toBe('It joined the lake to the river, and freight rates fell by half.');
});

it('puts the time beside who said it', () => {
  expect(lay('Sam\n9:14 AM\nThe van is booked.', ['speaker'])).toBe('**Sam** (9:14 AM)\n\nThe van is booked.');
});

it('starts a paragraph in a long line only where it is told to', () => {
  const sentences = Array.from({ length: 6 }, (_, n) => `Sentence ${n} says something about the canal and its many boats.`);
  const text = sentences.join(' '), read = readText(text);
  expect(read.breaks).toEqual([1, 2, 3, 4, 5]);
  expect(writeText(read, { starts: [false, false, true] })).toBe([sentences.slice(0, 3).join(' '), sentences.slice(3).join(' ')].join('\n\n'));
  expect(writeText(read)).toBe(text);
});

it('leaves the marks of a text that is Markdown already', () => {
  const text = '## Plan\n\n- **Two** eggs\n\n![plan](:/abc)\n\nSee [this](https://example.org) *now*';
  expect(lay(text, [], { written: true })).toBe(text);
  expect(lay('```\na\n```', [], { written: true })).toBe('```\na\n```');
  expect(lay('2 *big* <eggs> #1')).toBe('2 \\*big\\* \\<eggs\\> \\#1');
});

describe('messages that the page says twice', () => {
  const said = (who, what, when) => `Message from ${who}, ${what}, Monday, December 28 2026, ${when}. ${what}`;
  it('writes each one once, with who said it and when', () => {
    const text = `Can we move it? ${said('Sam Miller', "Let me ask. Can't say yet", '7:25 PM')} Yesterday • 8:18 PM Tue 8:18 PM ${said('you', 'ok', '8:18 PM')}`;
    const expected = "Can we move it?\n\n**Sam Miller** (Monday, December 28 2026, 7:25 PM): Let me ask. Can't say yet\n\n**you** (Monday, December 28 2026, 8:18 PM): ok";
    expect(lay(text)).toBe(expected);
    expect(lay(text.replaceAll('. ', '.\n').replaceAll(' Message', '\nMessage'))).toBe(expected);
  });
  it('is not a text that says the same thing again', () => {
    expect(readText('Doors open at 7:25 PM. Doors close at 9:10 PM. Doors open again.').markdown).toBeUndefined();
    expect(readText('Row, row, row your boat. Row, row, row your boat.').markdown).toBeUndefined();
  });
});
