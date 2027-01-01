import { MantineProvider } from '@mantine/core';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import TextClip, { worthTidying } from './TextClip.jsx';

const ask = vi.hoisted(() => ({ title: vi.fn(), layout: vi.fn() }));
vi.mock('./deliver.js', async original => ({ ...await original(), askTitle: ask.title, askLayout: ask.layout, readNotebooks: async () => null }));
const TEXT = 'Ann: 2 *big* eggs\nBo: 1 lemon', LISTED = '\u2022 2 eggs\n\u2022 1 lemon';
const show = props => {
  const onSave = vi.fn();
  const view = more => <MantineProvider><TextClip text={TEXT} source="https://example.org/a" onSave={onSave} {...props} {...more} /></MantineProvider>;
  const { rerender } = render(view());
  return { onSave, again: more => rerender(view(more)) };
};
const title = () => screen.getByRole('textbox', { name: 'Title' });
const save = () => act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
const later = () => { let answer; const waits = new Promise(done => { answer = done; }); return [waits, answer]; };
beforeEach(() => { ask.title.mockReset().mockResolvedValue(null); ask.layout.mockReset().mockResolvedValue(null); });

it('takes a copied text, not one short line', () => {
  expect(worthTidying('Buy eggs')).toBe(false);
  expect(worthTidying('Buy\neggs')).toBe(true);
  expect(worthTidying('x'.repeat(81))).toBe(true);
});

it('lays a list out at once and asks the station only for its title', async () => {
  const [waits, answer] = later();
  ask.title.mockReturnValue(waits);
  const { onSave } = show({ text: LISTED });
  // It opens on Tidy, so that nothing slides over a moment later.
  expect(screen.getByRole('radio', { name: 'Tidy' })).toBeChecked();
  expect(await screen.findAllByRole('listitem')).toHaveLength(2);
  expect(title()).toHaveValue('\u2022 2 eggs');
  await act(async () => answer('Eggs and a lemon'));
  expect(title()).toHaveValue('Eggs and a lemon');
  expect(ask.layout).not.toHaveBeenCalled();
  await save();
  expect(onSave).toHaveBeenCalledWith({ title: 'Eggs and a lemon', body: '- 2 eggs\n- 1 lemon', sourceUrl: 'https://example.org/a' }, 'Eggs and a lemon');
});

it('keeps the links and headings of the page the words were selected in', async () => {
  const { onSave } = show({ text: 'Eggs\nWhisk them well', html: '<h2>Eggs</h2><p>Whisk <a href="https://example.org/how">them</a> well</p>' });
  expect(await screen.findByText('them', {}, { timeout: 20_000 })).toBeVisible();
  await save();
  expect(onSave.mock.calls[0][0].body).toBe('## Eggs\n\nWhisk [them](https://example.org/how) well');
  expect(ask.layout).not.toHaveBeenCalled();
});

it('takes the layout the station finds for lines that no rule can place, and says when words stay as copied', async () => {
  ask.layout.mockResolvedValue('- **Ann**: 2 eggs');
  const { onSave } = show();
  expect(await screen.findByText('Ann')).toBeVisible();
  await save();
  expect(onSave.mock.calls[0][0].body).toBe('- **Ann**: 2 eggs');
  fireEvent.click(screen.getByText('As copied'));
  await save();
  expect(onSave.mock.calls[1][0].body).toBe('Ann: 2 \\*big\\* eggs  \nBo: 1 lemon');
});

it('keeps a title the person typed', async () => {
  const [waits, answer] = later();
  ask.title.mockReturnValue(waits);
  const { onSave } = show();
  fireEvent.change(title(), { target: { value: 'Mine' } });
  await act(async () => answer('Eggs'));
  expect(title()).toHaveValue('Mine');
  await save();
  expect(onSave.mock.calls[0][0]).toMatchObject({ title: 'Mine' });
});

it('waits a moment for the title when Save is pressed first, and saves once', async () => {
  const [waits, answer] = later();
  ask.title.mockReturnValue(waits);
  const { onSave } = show({ text: LISTED });
  await save();
  await save();
  expect(onSave).not.toHaveBeenCalled();
  await act(async () => answer('Eggs'));
  expect(onSave).toHaveBeenCalledTimes(1);
  expect(onSave.mock.calls[0][0]).toMatchObject({ title: 'Eggs', body: '- 2 eggs\n- 1 lemon' });
});

it('sends nothing to be read until it is a note', async () => {
  const { again } = show({ deciding: true });
  await act(async () => {});
  expect(ask.title).not.toHaveBeenCalled();
  expect(ask.layout).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  await act(async () => again({ deciding: false }));
  expect(ask.title).toHaveBeenCalledTimes(1);
});

it('retires a save waiting for an old text when the clip is replaced', async () => {
  const [waits, answer] = later();
  ask.title.mockReturnValueOnce(waits);
  const { onSave, again } = show({});
  await save();
  again({ text: LISTED });
  await act(async () => answer('Old'));
  expect(onSave).not.toHaveBeenCalled();
  expect(title()).toHaveValue('• 2 eggs');
});

it('does not read or save the original capture as a new account', async () => {
  const { setSessionUser } = await import('@/lib/auth.js');
  setSessionUser({ sub: 'first' }, 'fixture');
  const [waits, answer] = later();
  ask.title.mockReturnValue(waits);
  const { onSave } = show({});
  await save();
  await act(async () => setSessionUser({ sub: 'second' }, 'fixture'));
  await act(async () => answer('Late'));
  expect(onSave).not.toHaveBeenCalled();
  expect(ask.title).toHaveBeenCalledTimes(1);
  expect(screen.queryByLabelText('Title')).toBeNull();
  expect(screen.getByRole('alert')).toHaveTextContent('Sign-in changed');
});
