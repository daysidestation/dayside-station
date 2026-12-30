// 2026-12-25: a TV rebuilt its player while the server was restarting. The one
// request for the item's details got a 502, nothing asked again, and the
// screen stayed black after the server was back.
import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SinglePlayer } from './SinglePlayer.jsx';
import { fetchMediaInfo } from '../lib/api.js';

vi.mock('../lib/api.js', () => ({ fetchMediaInfo: vi.fn() }));
vi.mock('../renderers/VideoPlayer.jsx', () => ({ VideoPlayer: () => <output data-testid="video" /> }));

const down = () => Object.assign(new Error('HTTP 502: Bad Gateway'), { status: 502, transient: true });
const film = { id: 'plex:1', contentId: 'plex:1', mediaUrl: '/api/v1/stream/plex:1', mediaType: 'dash_video', format: 'dash_video' };
const play = () => render(<SinglePlayer contentId="plex:1" clear={vi.fn()} advance={vi.fn()} />);
const wait = ms => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => { vi.useFakeTimers(); fetchMediaInfo.mockReset(); });
afterEach(() => vi.useRealTimers());

it('asks again until the server is back, then plays and stops asking', async () => {
  fetchMediaInfo.mockRejectedValue(down());
  play();
  await wait(90_000);
  const asked = fetchMediaInfo.mock.calls.length;
  expect(asked).toBeGreaterThan(5);
  expect(asked).toBeLessThan(15);
  expect(screen.queryByTestId('video')).toBeNull();
  fetchMediaInfo.mockResolvedValue(film);
  await wait(10_000);
  expect(screen.getByTestId('video')).toBeTruthy();
  const settled = fetchMediaInfo.mock.calls.length;
  await wait(60_000);
  expect(fetchMediaInfo).toHaveBeenCalledTimes(settled);
});

it('asks once for an item the server refuses', async () => {
  fetchMediaInfo.mockRejectedValue(Object.assign(new Error('HTTP 404: Not Found'), { status: 404, transient: false }));
  play();
  await wait(60_000);
  expect(fetchMediaInfo).toHaveBeenCalledTimes(1);
});

it('a title opened on its turn that is gone or plays nothing makes way for the next; one that could not be read does not', async () => {
  const refused = (reason, status) => Object.assign(new Error(`HTTP ${status}`), { status, transient: status >= 500, body: { error: 'No', ...(reason && { reason }) } });
  const ended = vi.fn();
  const advanced = async (item, reason, status = 404) => {
    fetchMediaInfo.mockReset().mockRejectedValue(refused(reason, status));
    const advance = vi.fn();
    const { unmount } = render(<SinglePlayer {...item} clear={vi.fn()} advance={ended} onPlaysNothing={advance} />);
    await wait(1_000);
    unmount();
    return advance.mock.calls.length;
  };
  const title = { contentId: 'plex:1', unopened: true };
  expect(await advanced(title, 'plays-nothing')).toBe(1);
  expect(await advanced(title)).toBe(1);
  expect(await advanced(title, undefined, 403)).toBe(0);
  expect(await advanced(title, undefined, 503)).toBe(0);
  expect(await advanced({ contentId: 'plex:1' }, 'plays-nothing')).toBe(0);
  // It never played, so it is not the end of an item.
  expect(ended).not.toHaveBeenCalled();
});

it('stops asking when the item goes away, and gives up after ten minutes', async () => {
  fetchMediaInfo.mockRejectedValue(down());
  const { unmount } = play();
  await wait(3_000);
  unmount();
  const asked = fetchMediaInfo.mock.calls.length;
  await wait(60_000);
  expect(fetchMediaInfo).toHaveBeenCalledTimes(asked);
  play();
  await wait(11 * 60_000);
  const total = fetchMediaInfo.mock.calls.length;
  await wait(5 * 60_000);
  expect(fetchMediaInfo).toHaveBeenCalledTimes(total);
});
