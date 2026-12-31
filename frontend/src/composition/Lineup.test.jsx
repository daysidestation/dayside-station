// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { render, renderHook } from '@testing-library/react';
import { Lineup, useLineup } from '../../../__capabilities/calling/browser/public.mjs';
import { stageProviders as providers } from './stageProviders.js';

it('rewrites existing lineup rows with checked data, retaining display information and notes', () => {
  const key = 'instruct.visit.lineup';
  const row = { id: 'timer:1', title: 'Timer', from: 'Practice', image: '/timer', last: 'Done' };
  const book = { id: 'library:1', title: 'Wildlife', from: 'Nature', image: '/cover' };
  const sets = { id: 'sets:1', title: 'Squat', last: 'Squat 5' };
  const data = [{ name: 'Squat', sets: 1, reps: 5 }];
  localStorage.setItem(key, JSON.stringify([
    { ...row, kind: 'instruct.timer', plan: { seconds: 60, ignore: true } },
    { ...book, kind: 'library.book' },
    { ...sets, kind: 'fitness.sets', plan: data },
    null, { ...row, kind: 'instruct.timer', plan: {} }, { ...row, kind: 'gone' },
  ]));

  const expected = [
    { ...row, provider: 'instruct.timer', data: { seconds: 60 } },
    { ...book, provider: 'library.book' },
    { ...sets, provider: 'fitness.sets', data },
  ];
  expect(renderHook(() => useLineup(providers)).result.current.items).toEqual(expected);
  expect(JSON.parse(localStorage.getItem(key))).toEqual(expected);
  expect(renderHook(() => useLineup(providers)).result.current.items).toEqual(expected);
});

it('keeps the caller controls when an activity cannot summarize its place', () => {
  const broken = new Map([['test', { ...providers.get('instruct.timer'), summary() { throw new Error('invalid'); } }]]);
  const lineup = { items: [], note: vi.fn() };
  const view = render(<Lineup providers={broken} lineup={lineup} item={{ id: 'one', provider: 'test' }} place={{}} />);
  expect(view.getByText('Lineup')).toBeTruthy();
  expect(lineup.note).not.toHaveBeenCalled();
});
