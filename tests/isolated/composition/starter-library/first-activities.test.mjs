import { expect, it } from 'vitest';
import source from '../../../../__capabilities/starter-library/packs/first-activities/source.json';
import { activityPages } from '../../../../tools/scripts/starter-library/first-activities.mjs';

it('covers four activities in five pages', () => {
  const pages = activityPages(source);
  expect(pages.map(p => p.topic)).toEqual(['cover', 'games', 'household', 'money', 'personal']);
  expect(pages.map(p => p.index)).toEqual([1, 2, 3, 4, 5]);
  expect(pages[0].title).toBe('Four things to try today');
  for (const page of pages) {
    expect(page.text).not.toMatch(/https?:|sign in|account number|send money/i);
    expect(page).toEqual({ ...source[page.index - 1], index: page.index });
  }
});

it('requires descriptions', () => {
  const copy = structuredClone(source);
  copy[2].description = '';
  expect(() => activityPages(copy)).toThrow(/description/);
});

it('rejects a missing, extra or misplaced page', () => {
  const copy = structuredClone(source);
  expect(() => activityPages(copy.slice(0, 4))).toThrow(/five/);
  expect(() => activityPages([...copy, copy[0]])).toThrow(/five/);
  [copy[1], copy[2]] = [copy[2], copy[1]];
  expect(() => activityPages(copy)).toThrow(/games/);
});

it.each([
  ['title', ' '],
  ['text', null],
  ['description', undefined],
  ['description', '   '],
  ['description', source[3].text],
  ['text', '<form></form>'],
  ['title', 'https://example.org'],
])('rejects invalid %s content (%s)', (field, value) => {
  const copy = structuredClone(source);
  copy[3][field] = value;
  expect(() => activityPages(copy)).toThrow(new RegExp(field));
});

it('rejects embedded actions', () => {
  const copy = structuredClone(source);
  copy[4].action = 'save';
  expect(() => activityPages(copy)).toThrow(/action/);
});
