import React, { StrictMode } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

const api = vi.fn();
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({ DaysideAPI: (...a) => api(...a), DaysideMediaPath: (p) => p }));
vi.mock("../../../../../frontend/src/lib/logging/Logger.js", () => ({
  default: () => ({ child: () => ({ info: () => {}, debug: () => {}, warn: () => {}, error: () => {} }) }),
}));
import ArtLibrary from "./ArtLibrary.jsx";

const renderLib = () => render(<MantineProvider><ArtLibrary /></MantineProvider>);

// The work's title paints in a commit whose passive effects (the one that
// re-binds the window keydown listener to the focused work) can still be
// pending when the text is found: under a loaded gate a key pressed then hits
// the previous listener, whose `focused` is null, and mutate() quietly does
// nothing. An empty act() flushes those effects before any key is pressed.
const shown = async () => {
  await screen.findByText('Sunrise');
  await act(async () => {});
};

beforeEach(() => {
  api.mockReset();
  api.mockImplementation((path) => {
    if (path.includes('/config/files/')) return Promise.resolve({ parsed: { quickTags: ['impressionism', 'baroque'] } });
    if (path.startsWith('api/v1/admin/art/works')) {
      return Promise.resolve({ total: 1, works: [
        { id: 'a', image: '/img/a.png', meta: { title: 'Sunrise', artist: 'Monet', tags: [], hidden: false, flagged: false } },
      ] });
    }
    return Promise.resolve({ ok: true, meta: { title: 'Sunrise', tags: ['impressionism'] } });
  });
});

describe('ArtLibrary', () => {
  it.each([['/config/files/', 'Artwork settings'], ['/art/works', 'Artwork']])('recovers a failed %s request', async (fragment, label) => {
    const success = api.getMockImplementation();
    let failed = false;
    api.mockImplementation((path, ...args) => {
      if (!failed && path.includes(fragment)) {
        failed = true;
        return Promise.reject(new Error('Unavailable'));
      }
      return success(path, ...args);
    });
    renderLib();
    expect(await screen.findByText(label + ' failed to load')).toBeTruthy();
    if (fragment.includes('config')) expect(await screen.findByText('Sunrise')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(await screen.findByText('Sunrise')).toBeTruthy();
    expect(await screen.findByText(/1–2 quick-tag/)).toBeTruthy();
  });

  it('renders the focused work title', async () => {
    renderLib();
    await waitFor(() => expect(screen.getByText('Sunrise')).toBeTruthy());
  });

  it('keeps saved visible for 800 ms after the most recent completed save', async () => {
    renderLib();
    await shown();
    vi.useFakeTimers();
    try {
      await act(async () => fireEvent.keyDown(window, { key: 'x' }));
      act(() => vi.advanceTimersByTime(400));
      await act(async () => fireEvent.keyDown(window, { key: 'x' }));
      act(() => vi.advanceTimersByTime(400));
      expect(screen.getByText(/✓ saved/)).toBeVisible();
      act(() => vi.advanceTimersByTime(400));
      expect(screen.queryByText(/✓ saved/)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not start feedback when a save completes after exiting Art Library', async () => {
    const { unmount } = renderLib();
    await shown();
    let finishSave;
    api.mockReturnValueOnce(new Promise(resolve => { finishSave = resolve; }));
    fireEvent.keyDown(window, { key: 'x' });
    unmount();
    const schedule = vi.spyOn(globalThis, 'setTimeout');
    try {
      await act(async () => finishSave({ ok: true, meta: { hidden: true } }));
      expect(schedule.mock.calls.some(([, delay]) => delay === 800)).toBe(false);
    } finally {
      schedule.mockRestore();
    }
  });

  it('pressing "1" applies the first quick-tag via PATCH', async () => {
    renderLib();
    await shown();
    fireEvent.keyDown(window, { key: '1' });
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('api/v1/admin/art/works/a', { tags: ['impressionism'] }, 'PATCH'));
  });

  it('pressing "x" toggles hidden via PATCH', async () => {
    renderLib();
    await shown();
    fireEvent.keyDown(window, { key: 'x' });
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('api/v1/admin/art/works/a', { hidden: true }, 'PATCH'));
  });

  // Typing in search must not throw and must reload the list with the q filter.
  // (jsdom flushes updaters synchronously so it can't reproduce the null-currentTarget
  // timing bug, but this guards the handler shape + the search→reload path.)
  it('search reloads the list with a q filter', async () => {
    renderLib();
    await waitFor(() => expect(screen.getByText('Sunrise')).toBeTruthy());
    fireEvent.change(screen.getByPlaceholderText('search title / artist…'), { target: { value: 'monet' } });
    await waitFor(() =>
      expect(api.mock.calls.some(([p]) => typeof p === 'string' && p.includes('q=monet'))).toBe(true));
  });

  it('toggling "Don\'t crop" PATCHes crop.enabled:false', async () => {
    renderLib();
    await waitFor(() => expect(screen.getByText('Sunrise')).toBeTruthy());
    fireEvent.click(screen.getByLabelText(/don.t crop/i));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('api/v1/admin/art/works/a', { crop: { enabled: false } }, 'PATCH'));
  });
});

const loadingInfo = vi.hoisted(() => vi.fn());
vi.mock('#frontend/lib/ui/createAppLogger.js', () => ({
  createAppLogger: () => ({ info: loadingInfo, debug() {}, warn() {}, child: () => ({ info: loadingInfo, debug() {}, warn() {} }) }),
}));

const completions = () => loadingInfo.mock.calls.filter(([event, data]) =>
    event === 'ui.loading.complete' && data.componentId === 'ArtLibrary' && data.regionId === 'content').map(([, data]) => data);

it('settles one ArtLibrary wait per attempt through failure and empty retry', async () => {
  loadingInfo.mockClear();
  const held = Promise.withResolvers();
  api.mockImplementation(path => path.includes('/art/works') ? held.promise : Promise.resolve({ parsed: {} }));
  render(<StrictMode><MantineProvider><ArtLibrary /></MantineProvider></StrictMode>);
  expect(document.querySelector('.ds-slot--loading')).toBeTruthy();
  held.reject(new Error('offline'));
  await screen.findByRole('alert');
  api.mockResolvedValue({ works: [] });
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText('No artwork');
  const events = completions();
  expect(events.map(e => [e.waitType, e.outcome, e.missing])).toEqual([['api', 'failed', false], ['api', 'empty', false]]);
  expect(new Set(events.map(e => e.waitId)).size).toBe(2);
});

it('keeps ArtLibrary data through a transient refresh failure and clears it on refusal', async () => {
  loadingInfo.mockClear();
  renderLib();
  await screen.findByText('Sunrise');
  const held = Promise.withResolvers();
  api.mockReturnValueOnce(held.promise);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(screen.getByText('Sunrise')).toBeVisible();
  await act(async () => held.reject(new Error('offline')));
  expect(screen.getByText('Sunrise')).toBeVisible();
  api.mockRejectedValueOnce(Object.assign(new Error('forbidden'), { status: 403 }));
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await waitFor(() => expect(screen.queryByText('Sunrise')).toBeNull());
  expect(completions().map(e => [e.waitType, e.outcome])).toEqual([
    ['api', 'loaded'], ['refresh', 'failed'], ['refresh', 'failed'],
  ]);
});

it('never shows an earlier result while a different filter is waiting or refused', async () => {
  renderLib();
  await shown();
  const held = Promise.withResolvers();
  api.mockReturnValueOnce(held.promise);
  fireEvent.change(screen.getByPlaceholderText('search title / artist…'), { target: { value: 'sea' } });
  expect(screen.queryByText('Sunrise')).toBeNull();
  await act(async () => held.reject(Object.assign(new Error('denied'), { status: 403 })));
  expect(screen.getByRole('alert')).toBeVisible();
  expect(screen.queryByText('Sunrise')).toBeNull();
});
