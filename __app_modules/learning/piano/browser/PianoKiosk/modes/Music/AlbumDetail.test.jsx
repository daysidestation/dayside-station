// @vitest-environment dayside-dom
import { it, vi, expect } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import AlbumDetail from './AlbumDetail.jsx';

const api = vi.hoisted(() => vi.fn());
const info = vi.hoisted(() => vi.fn());
vi.mock('../../../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: api }));
vi.mock('../../../../../../../frontend/src/lib/ui/createAppLogger.js', () => ({ createAppLogger: () => ({ info }) }));

it('keeps the track column, recovers, and cancels a superseded queue', async () => {
  const first = Promise.withResolvers();
  const late = Promise.withResolvers();
  const track = { title: 'Record', mediaUrl: '/mock', image: '/mock-cover' };
  api.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ items: [track] })
    .mockReturnValueOnce(late.promise).mockResolvedValueOnce({ items: [] });
  const album = id => <AlbumDetail album={{ id }} />;
  const view = render(album('a'));
  const column = view.container.querySelector('.piano-album-detail__tracks');
  expect(column.querySelectorAll('.piano-track-list__row')).toHaveLength(8);
  await act(async () => first.reject(new Error('private')));
  expect(screen.getByRole('alert').textContent).not.toContain('private');
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText('Record');
  expect(column.isConnected).toBe(true);
  view.rerender(album('b'));
  expect(screen.queryByText('Record')).toBeNull();
  view.rerender(album('c'));
  await screen.findByText('No tracks found.');
  await act(async () => late.resolve({ items: [track] }));
  expect(screen.queryByText('Record')).toBeNull();
  expect(info.mock.calls.filter(([event]) => event === 'ui.loading.complete').map(([,d]) => d.outcome))
    .toEqual(['failed', 'loaded', 'cancelled', 'empty']);
});
