import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { beforeEach, expect, it, vi } from 'vitest';
import ScreensIndex from './ScreensIndex.jsx';
import { daysideApiResponse } from '../../../lib/api.mjs';

vi.mock('../../../lib/api.mjs', async original => ({ ...await original(), daysideApiResponse: vi.fn() }));

const den = { id: 'den', name: 'Den TV', paired: false, credentialId: null, version: null, areas: [] };
const hall = { id: 'hall', name: 'Hall tablet', paired: true, credentialId: 'screen.hall', version: 2, areas: [{ id: 'home', act: false }] };
let list, status;
const calls = name => daysideApiResponse.mock.calls.filter(([path]) => path.endsWith('/' + name)).map(([, init]) => init.data);

beforeEach(() => {
  list = { stationOrigin: 'https://station.example', areas: ['media', 'home', 'fitness'], screens: [den, hall] };
  status = 200;
  daysideApiResponse.mockReset().mockImplementation(async path => {
    const code = path.endsWith('/screens') ? 200 : status;
    return { ok: code === 200, status: code, json: async () => list };
  });
});
const show = () => render(<MantineProvider env="test"><ScreensIndex /></MantineProvider>);

it('pairs a screen with the code it shows and the chosen areas', async () => {
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Pair Den TV' }));
  const form = screen.getByRole('form', { name: 'Den TV' });
  expect(form.textContent).toContain('https://station.example/pair');
  const submit = within(form).getByRole('button', { name: 'Pair screen' });
  fireEvent.change(within(form).getByLabelText('Code on the screen'), { target: { value: 'abcd-efgh' } });
  expect(submit.disabled).toBe(true);
  fireEvent.click(within(form).getByLabelText('Home'));
  fireEvent.click(within(form).getByLabelText('Media'));
  fireEvent.click(within(form).getByLabelText('People can use Media'));
  fireEvent.click(submit);
  await screen.findByText('Den TV is paired.');
  expect(calls('pair')).toEqual([{ screenId: 'den', code: 'abcd-efgh', areas: [{ id: 'home', act: true }, { id: 'media', act: false }] }]);
});

it('says what to do about a wrong code or an old sign-in, and keeps the form', async () => {
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Pair Den TV' }));
  fireEvent.change(screen.getByLabelText('Code on the screen'), { target: { value: 'ABCDEFGH' } });
  fireEvent.click(screen.getByLabelText('Home'));
  for (const [code, text] of [[404, /No screen is showing that code/], [403, /sign-in from the last five minutes/]]) {
    status = code;
    fireEvent.click(screen.getByRole('button', { name: 'Pair screen' }));
    await screen.findByText(text);
    expect(screen.getByLabelText('Code on the screen').value).toBe('ABCDEFGH');
  }
});

it('changes areas without a code, and removes a screen after asking', async () => {
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Change Hall tablet' }));
  fireEvent.click(screen.getByLabelText('People can use Home'));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(calls('areas')).toEqual([{ screenId: 'hall', expectedVersion: 2, areas: [{ id: 'home', act: true }] }]));
  await screen.findByText(/Hall tablet is updated/);
  fireEvent.click(screen.getByRole('button', { name: 'Remove Hall tablet' }));
  expect(calls('revoke')).toEqual([]);
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove' }));
  await waitFor(() => expect(calls('revoke')).toEqual([{ credentialId: 'screen.hall', expectedVersion: 2 }]));
});

it('can pair before detailed access control is on, and says so', async () => {
  list = { ...list, ahead: true };
  status = 403;
  show();
  await screen.findByText('Pairing is optional for now');
  fireEvent.click(screen.getByRole('button', { name: 'Change Hall tablet' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByText(/Only a signed-in administrator/);
});

it('explains when the station has no address for screens', async () => {
  list = { ...list, stationOrigin: null };
  show();
  await screen.findByText('Screens need their own web address first');
  expect(screen.getByRole('button', { name: 'Pair Den TV' }).disabled).toBe(true);
});
