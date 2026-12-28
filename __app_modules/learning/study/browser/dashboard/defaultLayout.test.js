import { expect, it } from 'vitest';
import { validateDashboard } from '../../../../../shared/contracts/studyDashboard.mjs';
import { defaultLayout } from './defaultLayout.js';

it('seeds distinct sources once and permits repeated tiles', () => {
  const layout = defaultLayout(['a', 'b', 'b', 'c', 'd'], 'c');
  const tab = layout.tabs[0];
  expect(Object.values(tab.tiles).map(t => t.list)).toEqual(['c', 'a', 'b']);
  expect(tab.phone).toEqual([{ tiles: ['w1'] }, { tiles: ['w2'] }, { tiles: ['w3'] }]);
  tab.tiles.w2.list = 'c';
  expect(validateDashboard(layout).ok).toBe(true);
  expect(defaultLayout([], 'missing')).toBeNull();
});

it.each([{ list: '../a' }, { list: 1 }, { action: 'play' }, { pacing: 'dated' }, { target: 'device' },
  { showUpcoming: null }, { showProgress: 1 }, { format: 'tiny' }, { extra: true }])('rejects invalid options %j', patch => {
  const layout = defaultLayout(['a']);
  Object.assign(layout.tabs[0].tiles.w1, patch);
  expect(validateDashboard(layout).ok).toBe(false);
});
