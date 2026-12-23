import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';

let plex;
vi.mock('../../../lib/hooks/useApiResource.js', async (original) => ({
  ...await original(),
  useApiResource: (path) => ({
    data: path ? { films: [], worker: null, meta: { plex, indexedAt: null, total: 0, unlinked: 0, verified: 0, unmatched: 0 } } : null,
    hasResult: Boolean(path), loading: false, error: null, reload() {}, poll() {}, revalidating: false,
  }),
}));
const { FilterLibrary } = await import('./FilterLibrary.jsx');
const show = () => render(<MantineProvider env="test"><MemoryRouter><FilterLibrary /></MemoryRouter></MantineProvider>);
afterEach(cleanup);

it('says Plex is not connected, and offers no search of it', () => {
  plex = false;
  show();
  expect(screen.getByText(/Plex is not connected to this station/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Start a filter' })).toBeNull();
});

it('offers to start the first filter when Plex is connected', () => {
  plex = true;
  show();
  expect(screen.getByText(/No film has a filter yet/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Start a filter' })).toBeTruthy();
});

it('asks to clear a search only when there is one', () => {
  plex = true;
  show();
  expect(screen.queryByText(/Clear the search/)).toBeNull();
  fireEvent.change(screen.getByLabelText('Search titles'), { target: { value: 'zz' } });
  expect(screen.getByText(/Clear the search/)).toBeTruthy();
});
