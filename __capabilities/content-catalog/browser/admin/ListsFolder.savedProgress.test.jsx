import React from 'react';
import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import ListsFolder from './ListsFolder.jsx';
import { DaysideAPI } from '../../../../frontend/src/lib/api.mjs';
import { resetApiResourceCache } from '../../../../frontend/src/lib/hooks/useApiResource.js';

vi.mock('../../../../frontend/src/lib/api.mjs', async original => ({ ...await original(), DaysideAPI: vi.fn() }));

const film = (number, extra) => ({ label: `Film ${number}`, input: `files: video/film-${number}.mp4`, action: 'Play', ...extra });
const saved = (number, percent, extra) => ({ id: `files:video/film-${number}.mp4`, percent, ...extra });
let answers;

beforeEach(() => {
  resetApiResourceCache();
  DaysideAPI.mockReset();
  answers = async () => ({ items: [saved(2, 80), saved(1, 45, { uid: 'one' })] });
  DaysideAPI.mockImplementation(async path => {
    if (path.startsWith('/api/v1/admin/content/lists/')) {
      return { title: 'Film Night', sections: [{ items: [film(1, { uid: 'one' }), film(2), film(3)] }] };
    }
    if (path.startsWith('/api/v1/list/')) return answers();
    return { items: [] };
  });
});

const open = type => render(<MantineProvider env="test"><MemoryRouter initialEntries={[`/admin/content/lists/${type}/film-night`]}>
  <Routes><Route path="/admin/content/lists/:type/:name" element={<ListsFolder resolveListEditor={() => null} agendasIndexUrl="/agendas" />} /></Routes>
</MemoryRouter></MantineProvider>);
const listReads = () => DaysideAPI.mock.calls.map(([path]) => path).filter(path => path.startsWith('/api/v1/list/'));

it('shows the saved place of each watchlist row, by its uid or by what it plays', async () => {
  open('watchlists');
  expect(await within(await screen.findByTestId('item-row-0-0')).findByText('45%')).toBeInTheDocument();
  expect(within(screen.getByTestId('item-row-0-1')).getByText('80%')).toBeInTheDocument();
  expect(within(screen.getByTestId('item-row-0-2')).queryByText(/%$/)).toBeNull();
  expect(listReads()).toEqual(['/api/v1/list/watchlist/film-night']);
});

it('keeps the list usable when the saved places cannot be read', async () => {
  answers = async () => { throw Object.assign(new Error('unavailable'), { status: 503 }); };
  open('watchlists');
  expect(await screen.findByTestId('item-row-0-0')).toBeInTheDocument();
  await waitFor(() => expect(listReads()).not.toEqual([]));
  expect(screen.queryByText(/%$/)).toBeNull();
});

it('asks for no saved places on a menu', async () => {
  open('menus');
  await screen.findByTestId('item-row-0-0');
  expect(listReads()).toEqual([]);
});

it('never writes a saved place back into the list', async () => {
  open('watchlists');
  const row = within(await screen.findByTestId('item-row-0-0'));
  await row.findByText('45%');
  fireEvent.click(row.getByRole('checkbox', { name: 'Film 1 active' }));
  await waitFor(() => expect(DaysideAPI.mock.calls.some(([, , method]) => method === 'PUT')).toBe(true));
  expect(DaysideAPI.mock.calls.find(([, , method]) => method === 'PUT')[1]).toEqual({ active: false });
});
