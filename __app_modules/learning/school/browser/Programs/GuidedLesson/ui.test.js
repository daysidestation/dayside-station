import { it, expect, vi } from 'vitest';

const warn = vi.fn();
vi.mock('../../../../../../frontend/src/lib/logging/Logger.js', () => ({
  default: () => ({ child: () => ({ warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() }) }),
}));
const { wordsOf, BEFORE_VIEW } = await import('./ui.js');

it("reads the view's words and fills their placeholders", () => {
  const say = wordsOf({ ui: { screen: { pageMark: 'Mark {count} as done' } } });
  expect(say('screen', 'pageMark', { count: 2 })).toBe('Mark 2 as done');
});

it('falls back to built-in English before a view, and otherwise shows the missing key and warns', () => {
  expect(wordsOf(null)('screen', 'opening')).toBe(BEFORE_VIEW.screen.opening);
  // A view's own words win over the built-in ones.
  expect(wordsOf({ ui: { screen: { opening: 'Loading…' } } })('screen', 'opening')).toBe('Loading…');
  const say = wordsOf({ ui: { screen: {} } });
  expect(say('screen', 'skip')).toBe('screen.skip');
  expect(say('titles', 'target')).toBe('titles.target');
  expect(warn).toHaveBeenCalledWith('school.guided-lesson.copy-missing', { section: 'screen', key: 'skip' });
  // Never an empty string, even for an empty line.
  expect(wordsOf({ ui: { screen: { skip: '' } } })('screen', 'skip')).toBe('screen.skip');
});
