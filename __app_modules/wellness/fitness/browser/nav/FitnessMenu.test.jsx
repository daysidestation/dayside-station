import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import FitnessMenu from './FitnessMenu.jsx';

const { api, info } = vi.hoisted(() => ({ api: vi.fn(), info: vi.fn() }));
vi.mock('@/lib/api.mjs', () => ({ DaysideAPI: api, normalizeImageUrl: url => url }));
vi.mock('@/lib/ui/createAppLogger.js', () => ({ createAppLogger: () => ({ info }) }));
vi.mock('./FitnessModuleMenu.jsx', () => ({ default: () => null }));
const config = { content: { nav_items: [
  { type: 'collection_group', target: { collection_ids: ['a', 'b'] } },
  ...['a', 'b'].map(collection_id => ({ type: 'collection', target: { collection_id } })),
] } };
const items = label => ({ items: [{ id: label, label }] });
const outcomes = () => info.mock.calls.filter(([event]) => event === 'ui.loading.complete').map(([, data]) => [data.regionId, data.outcome]);
beforeEach(() => { api.mockReset(); info.mockClear(); });

it('drops superseded tiles and settles only the selected collection', async () => {
  const first = Promise.withResolvers();
  const select = vi.fn();
  api.mockResolvedValueOnce(config).mockReturnValueOnce(first.promise).mockResolvedValueOnce(items('Second'));
  const menu = id => <FitnessMenu activeCollection={id} onContentSelect={select} />;
  const view = render(menu('a'));
  await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
  view.rerender(menu('b'));
  const tile = await screen.findByText('Second');
  await act(async () => first.resolve(items('First')));
  expect(screen.queryByText('First')).toBeNull();
  expect(outcomes()).toEqual([['configuration', 'loaded'], ['shows', 'cancelled'], ['shows', 'loaded']]);
  api.mockReturnValueOnce(new Promise(() => {}));
  view.rerender(menu('a'));
  fireEvent.pointerDown(tile);
  expect(select).not.toHaveBeenCalled();
  expect(screen.queryByText('Second')).toBeNull();
});

it('retries only failed reads, preserving successful items and distinguishing empty', async () => {
  const error = Object.assign(new Error('Offline'), { status: 503 });
  api.mockResolvedValueOnce(config).mockRejectedValueOnce(error).mockRejectedValueOnce(error)
    .mockResolvedValueOnce(items('One')).mockRejectedValueOnce(error).mockResolvedValueOnce(items('Two'));
  render(<FitnessMenu activeCollection={['a', 'b']} />);
  await screen.findByRole('alert');
  expect(screen.queryByText('No shows found')).toBeNull();
  fireEvent.click(screen.getByText('Retry'));
  await screen.findByText('One');
  fireEvent.click(await screen.findByText('Retry'));
  expect(screen.getByText('One')).toBeTruthy();
  await screen.findByText('Two');
  expect(api.mock.calls.map(([path]) => path.split('/').pop())).toEqual(['fitness', 'a', 'b', 'a', 'b', 'b']);
});

it('retries configuration and settles an empty menu without requesting shows', async () => {
  api.mockRejectedValueOnce(new Error('503')).mockResolvedValueOnce({});
  render(<FitnessMenu />);
  fireEvent.click(await screen.findByText('Retry'));
  await screen.findByText('No shows found');
  expect(api).toHaveBeenCalledTimes(2);
});

it('accepts an empty collection and never paints a fallback during fast configuration', async () => {
  api.mockResolvedValueOnce(config).mockResolvedValueOnce({ items: [] });
  render(<FitnessMenu activeCollection="a" />);
  await screen.findByText('No shows found');
  expect(outcomes()).toEqual([['configuration', 'loaded'], ['shows', 'empty']]);
  for (const [event, fields] of info.mock.calls) {
    if (event === 'ui.loading.complete') expect(fields).toMatchObject({ visibleMs: 0, missing: false });
  }
});

it('appends recovered playlists and higher-rated items after visible cards', async () => {
  api.mockResolvedValueOnce(config).mockRejectedValueOnce(new Error('503'))
    .mockResolvedValueOnce(items('Visible'))
    .mockResolvedValueOnce({ items: [
      { id: 'best', rating: 10, label: 'Best' },
      { id: 'list', sourceType: 'playlist', label: 'Playlist' },
      { id: 'Visible', label: 'Duplicate' },
    ] });
  render(<FitnessMenu activeCollection={['a', 'b']} />);
  const original = await screen.findByTestId('show-card');
  fireEvent.click(screen.getByText('Retry'));
  await screen.findByText('Playlist');
  const cards = screen.getAllByTestId('show-card');
  expect(cards.map(card => card.textContent)).toEqual(['Visible', 'Playlist', 'Best']);
  expect(cards[0]).toBe(original);
});
