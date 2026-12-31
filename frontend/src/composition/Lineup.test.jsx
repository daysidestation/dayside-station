// @vitest-environment jsdom
import { expect, it, onTestFinished, vi } from 'vitest';
import { fireEvent, render, renderHook } from '@testing-library/react';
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

it('offers and opens a saved pick even if its icon fails', () => {
  const error = new Error('Icon failed');
  const expected = event => { if (event.error === error) event.preventDefault(); };
  window.addEventListener('error', expected);
  onTestFinished(() => window.removeEventListener('error', expected));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  onTestFinished(() => vi.restoreAllMocks());
  const broken = new Map([['test', { ...providers.get('instruct.timer'), icon() { throw error; } }]]);
  const item = { provider: 'test', id: 'one', title: 'Timer' };
  const lineup = { items: [item], setKind: vi.fn() }, open = vi.fn();
  const view = render(<Lineup providers={broken} lineup={lineup} onOpen={open} />);
  fireEvent.click(view.getByRole('button', { name: /^Count down/ }));
  expect(lineup.setKind).toHaveBeenCalledWith('test');
  fireEvent.click(view.getByRole('button', { name: 'Open' }));
  expect(open).toHaveBeenCalledWith(item);
});

it('offers what is live only during a call, opens it at once and does not keep it', async () => {
  const pick = { id: 's1', opening: 's1', title: 'Shared screen' };
  const live = new Map([['live', { label: 'Share', about: 'Now', icon: () => null, inCallOnly: true, words: { start: 'Share' },
    Picker: ({ onPick }) => <button type="button" onClick={() => onPick(pick)}>Pick</button> }]]);
  const lineup = { items: [], kind: 'live', setKind: vi.fn(), add: vi.fn(), note: vi.fn() }, open = vi.fn();
  const view = render(<Lineup providers={live} lineup={lineup} />);
  expect(view.queryByRole('button', { name: 'Pick' })).toBeNull();
  expect(view.queryByRole('button', { name: /^Share/ })).toBeNull();
  view.rerender(<Lineup providers={live} lineup={lineup} onOpen={open} />);
  expect(view.queryByRole('button', { name: 'Pick' })).toBeNull(); // it still rings
  view.rerender(<Lineup providers={live} lineup={lineup} onOpen={open} answered />);
  fireEvent.click(view.getByRole('button', { name: 'Pick' }));
  expect(lineup.setKind).not.toHaveBeenCalled(); // it did not open, so the picker stays
  open.mockReturnValue(true);
  fireEvent.click(view.getByRole('button', { name: 'Pick' }));
  expect(open).toHaveBeenCalledWith({ ...pick, provider: 'live' });
  expect(lineup.add).not.toHaveBeenCalled();
  expect(lineup.setKind).toHaveBeenCalledWith(null);
});
