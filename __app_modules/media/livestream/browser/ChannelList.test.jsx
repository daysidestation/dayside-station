import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: api }));
import ChannelList from './ChannelList.jsx';

beforeEach(() => api.mockReset());
afterEach(cleanup);
const channel = (extra) => ({ name: 'Kitchen Radio', status: 'off', listenerCount: 0, saved: true, description: 'Tunes for cooking', ...extra });

it('shows a written channel as off, and starts it only when asked', async () => {
  api.mockResolvedValueOnce({ channels: [channel()] });
  render(<ChannelList />);
  expect(await screen.findByText('Tunes for cooking')).toBeTruthy();
  expect(screen.getByText('Off')).toBeTruthy();
  expect(api).toHaveBeenCalledTimes(1);
  api.mockResolvedValue({ channels: [channel({ status: 'playing', currentTrack: 'a/one.wav' })] });
  fireEvent.click(screen.getByRole('button', { name: 'Start' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Turn off' })).toBeTruthy());
  expect(api).toHaveBeenCalledWith('/api/v1/livestream/channels', { name: 'Kitchen Radio' }, 'POST');
});

it('says what a channel is when there are none, and says so when they cannot be read', async () => {
  api.mockResolvedValueOnce({ channels: [] });
  const { unmount } = render(<ChannelList />);
  expect(await screen.findByText(/No channels yet/)).toBeTruthy();
  unmount();
  api.mockRejectedValueOnce(new Error('HTTP 500: {"error":"x"}'));
  render(<ChannelList />);
  expect((await screen.findByRole('alert')).textContent).toBe('The channels could not be read. Try again in a moment.');
});
