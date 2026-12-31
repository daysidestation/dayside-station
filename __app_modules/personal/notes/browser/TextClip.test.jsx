import { MantineProvider } from '@mantine/core';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import TextClip, { worthTidying } from './TextClip.jsx';

const tidyWords = vi.hoisted(() => vi.fn());
vi.mock('./deliver.js', async original => ({ ...await original(), tidyWords, readNotebooks: async () => null }));
const TEXT = 'Ann: 2 *big* eggs\nBo: 1 lemon';
const show = props => {
  const onSave = vi.fn();
  const view = more => <MantineProvider><TextClip text={TEXT} source="https://example.org/a" onSave={onSave} {...props} {...more} /></MantineProvider>;
  const { rerender } = render(view());
  return { onSave, again: more => rerender(view(more)) };
};
const title = () => screen.getByRole('textbox', { name: 'Title' });
const save = () => act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
beforeEach(() => { tidyWords.mockReset(); });

it('takes a copied text, not one short line', () => {
  expect(worthTidying('Buy eggs')).toBe(false);
  expect(worthTidying('Buy\neggs')).toBe(true);
  expect(worthTidying('x'.repeat(81))).toBe(true);
});

it('saves the title and the layout that the station found', async () => {
  tidyWords.mockResolvedValue({ title: 'Eggs and a lemon', body: '- **Ann**: 2 *big* eggs' });
  const { onSave } = show();
  expect(title()).toHaveValue('Ann: 2 *big* eggs');
  expect(await screen.findByText('Ann')).toBeVisible();
  await save();
  expect(onSave).toHaveBeenCalledWith({ title: 'Eggs and a lemon', body: '- **Ann**: 2 *big* eggs', sourceUrl: 'https://example.org/a' }, 'Eggs and a lemon');
});

it('keeps the text as it was copied where there is no layout, and a title the person typed', async () => {
  let answer;
  tidyWords.mockReturnValue(new Promise(done => { answer = done; }));
  const { onSave } = show();
  fireEvent.change(title(), { target: { value: 'Mine' } });
  await act(async () => answer({ title: 'Eggs', body: null }));
  expect(title()).toHaveValue('Mine');
  await save();
  expect(onSave.mock.calls[0][0]).toMatchObject({ title: 'Mine', body: 'Ann: 2 \\*big\\* eggs  \nBo: 1 lemon' });
});

it('waits a moment for the answer when Save is pressed first, and saves once', async () => {
  let answer;
  tidyWords.mockReturnValue(new Promise(done => { answer = done; }));
  const { onSave } = show();
  await save();
  await save();
  expect(onSave).not.toHaveBeenCalled();
  await act(async () => answer({ title: 'Eggs', body: '- eggs' }));
  expect(onSave).toHaveBeenCalledTimes(1);
  expect(onSave.mock.calls[0][0]).toMatchObject({ title: 'Eggs', body: '- eggs' });
});

it('sends nothing to be read until it is a note', async () => {
  tidyWords.mockResolvedValue({ title: null, body: null });
  const { again } = show({ deciding: true });
  expect(tidyWords).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  await act(async () => again({ deciding: false }));
  expect(tidyWords).toHaveBeenCalledTimes(1);
});
