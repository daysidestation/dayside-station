// FIND.11a — Played earlier: newest first, picture, title, time played, full verbs.
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within, waitFor, act } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

const apiMock = vi.fn();
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({ normalizeImageUrl: (url) => url, DaysideAPI: (...args) => apiMock(...args) }));
const dispatch = vi.fn(); const dispatchLeafVerb = vi.fn();
vi.mock("../search/useContentDispatch.js", () => ({
  useContentDispatch: () => ({ dispatch, dispatchLeafVerb, playContainerAsQueue: vi.fn(), addContainerToQueue: vi.fn() }),
}));
vi.mock("../shell/NavProvider.jsx", () => ({ useNav: () => ({ push: vi.fn() }) }));
vi.mock("../logging/mediaLog.js", () => {
  const stub = new Proxy({}, { get: (t, k) => (t[k] ??= vi.fn()) });
  return { default: stub, mediaLog: stub };
});

import { PlayedEarlier } from "./PlayedEarlier.jsx";
import { invalidateApiResources, resetApiResourceCache } from "../../../../../frontend/src/lib/hooks/useApiResource.js";

const rows = [
  { contentId: 'plex:2', startedAt: new Date(Date.now() - 60_000).toISOString(), title: 'Song B', thumbnail: '/b.jpg', type: 'track', grandparentTitle: 'Artist' },
  { contentId: 'plex:1', startedAt: new Date(Date.now() - 3_600_000).toISOString(), title: 'Song A', thumbnail: null, type: 'track' },
];

beforeEach(() => {
  vi.clearAllMocks();
  resetApiResourceCache();
  apiMock.mockImplementation((path, body, method) => {
    if (method && method !== 'GET') return Promise.resolve({ ok: true });
    if (path.startsWith('api/v1/media/screens/livingroom-tv/played-earlier')) return Promise.resolve({ deviceId: 'fleet:livingroom-tv', items: rows });
    if (path === 'api/v1/media/household/favourites') return Promise.resolve({ items: [] });
    return Promise.reject(new Error(path));
  });
});

describe('PlayedEarlier', () => {
  it('lists the screen plays newest first with picture, title and time played', async () => {
    render(<MantineProvider><PlayedEarlier screenId="livingroom-tv" /></MantineProvider>);
    const first = await screen.findByTestId('played-earlier-0');
    expect(apiMock.mock.calls.map(c => c[0])).toContain('api/v1/media/screens/livingroom-tv/played-earlier?limit=10');
    expect(first).toHaveTextContent('Song B');
    expect(within(first).getByTestId('played-earlier-0-when')).toHaveTextContent(/Artist · Today/);
    expect(first.querySelector('img')).toHaveAttribute('src', '/b.jpg');
    expect(screen.getByTestId('played-earlier-1')).toHaveTextContent('Song A');
  });

  it('a row opens the item (a look, never a play) and offers favourites in its menu', async () => {
    render(<MantineProvider><PlayedEarlier screenId="livingroom-tv" /></MantineProvider>);
    fireEvent.click(await screen.findByTestId('played-earlier-0-play'));
    expect(dispatch).toHaveBeenCalledWith('plex:2', expect.objectContaining({ id: 'plex:2' }), { via: 'played-earlier' });
    expect(dispatchLeafVerb).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('played-earlier-0-more'));
    fireEvent.click(await screen.findByTestId('played-earlier-0-verb-more-more'));
    fireEvent.click(await screen.findByTestId('played-earlier-0-verb-favourite'));
    expect(apiMock).toHaveBeenCalledWith('api/v1/media/household/favourites', expect.objectContaining({ id: 'plex:2', kind: 'item' }), 'POST');
  });

  it('a play from its menu says it came from Played earlier, and which row', async () => {
    render(<MantineProvider><PlayedEarlier screenId="livingroom-tv" /></MantineProvider>);
    fireEvent.click(await screen.findByTestId('played-earlier-1-more'));
    fireEvent.click(await screen.findByTestId('played-earlier-1-verb-playNow'));
    expect(dispatchLeafVerb).toHaveBeenCalledWith('playNow', 'plex:1', expect.objectContaining({ id: 'plex:1' }),
      { entry: { point: 'history', position: 1 } });
  });

  it('keeps cached history visible and offers Retry after a refresh failure', async () => {
    let failReads = false;
    apiMock.mockImplementation((path, body, method) => {
      if (method && method !== 'GET') return Promise.resolve({ ok: true });
      if (path.startsWith('api/v1/media/screens/livingroom-tv/played-earlier')) {
        return failReads ? Promise.reject(new Error('History unavailable'))
          : Promise.resolve({ deviceId: 'fleet:livingroom-tv', items: rows });
      }
      if (path === 'api/v1/media/household/favourites') return Promise.resolve({ items: [] });
      return Promise.reject(new Error(path));
    });
    render(<MantineProvider><PlayedEarlier screenId="livingroom-tv" /></MantineProvider>);
    const first = await screen.findByTestId('played-earlier-0');

    failReads = true;
    act(() => invalidateApiResources(path => path.includes('/played-earlier')));

    await screen.findByRole('button', { name: 'Retry', exact: true });
    expect(first).toBeInTheDocument();
    expect(screen.queryByTestId('played-earlier-empty')).not.toBeInTheDocument();

    failReads = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry', exact: true }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Retry', exact: true })).not.toBeInTheDocument());
    expect(screen.getByTestId('played-earlier-0')).toHaveTextContent('Song B');
  });

  it('offers Retry for a successful response without an items list instead of showing empty', async () => {
    let historyReads = 0;
    let resolveRetry;
    apiMock.mockImplementation((path, body, method) => {
      if (method && method !== 'GET') return Promise.resolve({ ok: true });
      if (path.startsWith('api/v1/media/screens/livingroom-tv/played-earlier')) {
        historyReads += 1;
        if (historyReads === 1) return Promise.resolve({ deviceId: 'fleet:livingroom-tv' });
        return new Promise(resolve => { resolveRetry = resolve; });
      }
      if (path === 'api/v1/media/household/favourites') return Promise.resolve({ items: [] });
      return Promise.reject(new Error(path));
    });
    render(<MantineProvider><PlayedEarlier screenId="livingroom-tv" /></MantineProvider>);

    fireEvent.click(await screen.findByRole('button', { name: 'Retry', exact: true }));

    await waitFor(() => expect(historyReads).toBe(2));
    expect(screen.queryByRole('button', { name: 'Retry', exact: true })).not.toBeInTheDocument();
    expect(screen.queryByTestId('played-earlier-empty')).not.toBeInTheDocument();
    expect(screen.getByTestId('played-earlier-loading')).toBeInTheDocument();
    await act(async () => resolveRetry({ deviceId: 'fleet:livingroom-tv', items: [] }));
    await screen.findByTestId('played-earlier-empty');
    expect(screen.queryByRole('button', { name: 'Retry', exact: true })).not.toBeInTheDocument();
    expect(apiMock.mock.calls.filter(call => String(call[0]).includes('/played-earlier'))).toHaveLength(2);
  });
});

describe('PlayedEarlier space', () => {
  it('holds a page of rows under its title while it is read, and after a failure', async () => {
    let fail;
    apiMock.mockImplementation((path) => (path.includes('/played-earlier') ? new Promise((_, no) => { fail = no; }) : Promise.resolve({ items: [] })));
    render(<MantineProvider><PlayedEarlier screenId="livingroom-tv" /></MantineProvider>);
    expect(screen.getByText('Played earlier')).toBeInTheDocument();
    expect(screen.getByTestId('played-earlier-loading').querySelectorAll('.played-earlier-row .art-frame')).toHaveLength(10);
    await act(async () => fail(new Error('boom')));
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load what played here');
    expect(document.querySelectorAll('.played-earlier-row')).toHaveLength(10);
    expect(screen.queryByTestId('played-earlier-empty')).toBeNull();
  });

  it.each([[401, 'Sign in to see what played here', 'Sign in'], [403, 'This browser can’t see what played here', null]])('a read refused with %i says so and has no Retry', async (status, words, action) => {
    apiMock.mockImplementation((path) => (path.includes('/played-earlier') ? Promise.reject(Object.assign(new Error('refused'), { status })) : Promise.resolve({ items: [] })));
    render(<MantineProvider><PlayedEarlier screenId="livingroom-tv" /></MantineProvider>);
    expect(await screen.findByRole('alert')).toHaveTextContent(words + (action ?? ''));
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('keeps the rows on the page while Show more reads a longer list', async () => {
    const ten = Array.from({ length: 10 }, (_, i) => ({ ...rows[0], contentId: `plex:${i}`, startedAt: new Date(Date.now() - i * 1000).toISOString() }));
    apiMock.mockImplementation((path) => {
      if (path.includes('limit=10')) return Promise.resolve({ items: ten });
      return path.includes('/played-earlier') ? new Promise(() => {}) : Promise.resolve({ items: [] });
    });
    render(<MantineProvider><PlayedEarlier screenId="livingroom-tv" /></MantineProvider>);
    await screen.findByTestId('played-earlier-9');
    fireEvent.click(screen.getByTestId('played-earlier-more'));
    expect(screen.getByTestId('played-earlier-9')).toBeInTheDocument();
    expect(screen.queryByTestId('played-earlier-loading')).toBeNull();
  });
});

describe('PlayedEarlier refresh (review)', () => {
  it('does not refetch on every track change; at most once a minute', async () => {
    const calls = () => apiMock.mock.calls.filter(c => String(c[0]).includes('/played-earlier')).length;
    const base = Date.now();
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(base);
    try {
      const { rerender } = render(<MantineProvider><PlayedEarlier screenId="livingroom-tv" currentContentId="plex:a" /></MantineProvider>);
      await screen.findByTestId('played-earlier-0');
      expect(calls()).toBe(1);
      for (const id of ['plex:b', 'plex:c', 'plex:d']) {
        rerender(<MantineProvider><PlayedEarlier screenId="livingroom-tv" currentContentId={id} /></MantineProvider>);
      }
      await new Promise(r => setTimeout(r, 50));
      expect(calls()).toBe(1);
      nowSpy.mockReturnValue(base + 61_000);
      rerender(<MantineProvider><PlayedEarlier screenId="livingroom-tv" currentContentId="plex:e" /></MantineProvider>);
      await waitFor(() => expect(calls()).toBe(2));
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('a change inside the throttle window is refreshed once the window ends, not dropped', async () => {
    const calls = () => apiMock.mock.calls.filter(c => String(c[0]).includes('/played-earlier')).length;
    const base = Date.now();
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(base);
    try {
      const { rerender } = render(<MantineProvider><PlayedEarlier screenId="livingroom-tv" currentContentId="plex:a" /></MantineProvider>);
      await screen.findByTestId('played-earlier-0');
      expect(calls()).toBe(1);
      nowSpy.mockReturnValue(base + 30_000);
      vi.useFakeTimers({ shouldAdvanceTime: true });
      rerender(<MantineProvider><PlayedEarlier screenId="livingroom-tv" currentContentId="plex:b" /></MantineProvider>);
      expect(calls()).toBe(1);
      await act(async () => { vi.advanceTimersByTime(29_000); });
      expect(calls()).toBe(1);
      nowSpy.mockReturnValue(base + 60_000);
      await act(async () => { vi.advanceTimersByTime(1_500); });
      await waitFor(() => expect(calls()).toBe(2));
    } finally {
      vi.useRealTimers();
      nowSpy.mockRestore();
    }
  });
  it('never shows an id as a title: a row titled with its own id reads as its show or a kind, else Untitled (peek UX 2026-11-27)', async () => {
    const at = new Date(Date.now() - 60_000).toISOString();
    apiMock.mockImplementation((path, body, method) => {
      if (method && method !== 'GET') return Promise.resolve({ ok: true });
      if (path.startsWith('api/v1/media/screens/livingroom-tv/played-earlier')) return Promise.resolve({ deviceId: 'fleet:livingroom-tv', items: [
        { contentId: 'plex:349220#11', startedAt: at, title: '349220#11', type: null },
        { contentId: 'plex:6944#21', startedAt: at, title: 'plex:6944#21', type: null, parentTitle: 'Brahms: Symphony No. 4' },
        { contentId: 'plex:77', startedAt: at, title: null, type: 'episode' },
        { contentId: 'plex:78', startedAt: at, title: '  ', type: 'track' },
      ] });
      if (path === 'api/v1/media/household/favourites') return Promise.resolve({ items: [] });
      return Promise.reject(new Error(path));
    });
    render(<MantineProvider><PlayedEarlier screenId="livingroom-tv" /></MantineProvider>);
    const name = async (i) => (await screen.findByTestId(`played-earlier-${i}`)).querySelector('.played-earlier-name').textContent;
    expect(await name(0)).toBe('Untitled');
    expect(await name(1)).toBe('Brahms: Symphony No. 4');
    expect(await name(2)).toBe('Untitled episode');
    expect(await name(3)).toBe('Untitled song');
    for (const i of [0, 1, 2, 3]) expect(screen.getByTestId(`played-earlier-${i}`)).not.toHaveTextContent(/\d+#\d+/);
  });
});

describe('PlayedEarlier access changes', () => {
  const page = id => <MantineProvider><PlayedEarlier screenId={id} /></MantineProvider>;
  const ten = Array.from({ length: 10 }, (_, i) => ({ ...rows[0], contentId: 'plex:' + i }));
  const read = fn => apiMock.mockImplementation(path => path.includes('/played-earlier') ? fn(path) : Promise.resolve({ items: [] }));

  it.each([401, 403])('withdraws rows, menu and more on %i through revalidation and remount', async status => {
    const next = Promise.withResolvers();
    read(async () => ({ items: ten }));
    const view = render(page('den'));
    await screen.findByTestId('played-earlier-9');
    read(async () => { throw Object.assign(new Error('refused'), { status }); });
    act(() => invalidateApiResources(path => path.includes('/played-earlier')));
    await screen.findByRole('alert');
    expect(screen.queryByRole('button', { name: /Open Song/ })).toBeNull();
    expect(screen.queryByTestId('played-earlier-0-more')).toBeNull();
    expect(screen.queryByTestId('played-earlier-more')).toBeNull();
    read(() => next.promise);
    act(() => invalidateApiResources(path => path.includes('/played-earlier')));
    expect(screen.queryByText('Song B')).toBeNull();
    view.unmount();
    render(page('den'));
    expect(screen.getByTestId('played-earlier-loading')).toBeVisible();
    await act(async () => next.resolve({ items: [rows[1]] }));
    expect(screen.getByTestId('played-earlier-0')).toHaveTextContent('Song A');
  });

  it('keeps Show more in place without skipping a page during a longer read or Retry', async () => {
    const more = Promise.withResolvers();
    const retry = Promise.withResolvers();
    const limits = [];
    read(path => {
      limits.push(path.split('limit=')[1]);
      if (limits.length === 1) return Promise.resolve({ items: ten });
      return limits.length === 2 ? more.promise : retry.promise;
    });
    render(page('den'));
    const button = await screen.findByTestId('played-earlier-more');
    fireEvent.click(button);
    expect(button).toBeDisabled();
    fireEvent.click(button);
    await act(async () => more.reject(new Error('unavailable')));
    expect(button).toBeInTheDocument();
    expect(button).toBeDisabled();
    expect(screen.getByTestId('played-earlier-9')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(button).toBeDisabled();
    await act(async () => retry.resolve({ items: [...ten, rows[1]] }));
    expect(screen.getByTestId('played-earlier-10')).toBeVisible();
    expect(screen.queryByTestId('played-earlier-more')).toBeNull();
    expect(limits).toEqual(['10', '30', '30']);
  });

  it('retires the shorter page when Show more is refused, including on return', async () => {
    const more = Promise.withResolvers();
    read(path => path.includes('limit=10') ? Promise.resolve({ items: ten }) : more.promise);
    const view = render(page('den'));
    fireEvent.click(await screen.findByTestId('played-earlier-more'));
    expect(screen.getByTestId('played-earlier-9')).toBeVisible();
    await act(async () => more.reject(Object.assign(new Error('refused'), { status: 403 })));
    expect(screen.queryByTestId('played-earlier-0')).toBeNull();
    expect(screen.getByRole('alert')).toBeVisible();
    view.unmount();
    read(() => new Promise(() => {}));
    render(page('den'));
    expect(screen.queryByTestId('played-earlier-0')).toBeNull();
  });

  it.each(['screen', 'person'])('conceals the previous %s and ignores its late answer', async change => {
    const { answersAreFor } = await import('./personsAnswers.js');
    answersAreFor('first');
    const late = Promise.withResolvers();
    const next = Promise.withResolvers();
    read(async () => ({ items: ten }));
    const view = render(page('den'));
    await screen.findByTestId('played-earlier-9');
    read(() => late.promise);
    fireEvent.click(screen.getByTestId('played-earlier-more'));
    read(() => next.promise);
    if (change === 'person') act(() => answersAreFor('second'));
    else view.rerender(page('other'));
    expect(screen.queryByTestId('played-earlier-0')).toBeNull();
    await act(async () => late.resolve({ items: ten }));
    expect(screen.queryByTestId('played-earlier-0')).toBeNull();
    await act(async () => next.resolve({ items: [] }));
    expect(screen.getByTestId('played-earlier-empty')).toBeVisible();
  });
});
