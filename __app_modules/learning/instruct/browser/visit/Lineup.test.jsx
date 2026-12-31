// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useLineup } from './Lineup.jsx';
import { countDown } from './timer/timer.mjs';

it('rewrites existing lineup rows with checked data, retaining display information and notes', () => {
  const key = 'instruct.visit.lineup';
  const row = { id: 'timer:1', title: 'Timer', from: 'Practice', image: '/timer', last: 'Done' };
  localStorage.setItem(key, JSON.stringify([
    { ...row, kind: 'instruct.timer', plan: { seconds: 60, ignore: true } },
    null, { ...row, kind: 'instruct.timer', plan: {} }, { ...row, kind: 'gone' },
  ]));
  const providers = new Map([['instruct.timer', countDown]]);
  const expected = [{ ...row, provider: 'instruct.timer', data: { seconds: 60 } }];
  expect(renderHook(() => useLineup(providers)).result.current.items).toEqual(expected);
  expect(JSON.parse(localStorage.getItem(key))).toEqual(expected);
  expect(renderHook(() => useLineup(providers)).result.current.items).toEqual(expected);
});
