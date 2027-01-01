import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

const apiMock = vi.fn();
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({
  DaysideAPI: (...args) => apiMock(...args),
}));

import { prefetchShelf } from './prefetchBrowse.js';
import { useListBrowse } from "./useListBrowse.js";
import { setToken } from '../../../../../frontend/src/lib/auth.js';
import { peekApiResource, primeApiResource, readApiResource, resetApiResourceCache } from "../../../../../frontend/src/lib/hooks/useApiResource.js";

const requestOptions = [{}, 'GET', { signal: expect.any(AbortSignal) }];

beforeEach(() => { apiMock.mockReset(); resetApiResourceCache(); });

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe('useListBrowse', () => {
  it('a page prefetched on hover paints at once, with no skeleton and no second request', () => {
    primeApiResource('api/v1/list/plex/457029/expand?take=50', { items: [{ id: 'plex:457030' }], total: 1 });
    const { result } = renderHook(() => useListBrowse('plex/457029', { modifiers: { expand: true } }));
    expect(result.current.loading).toBe(false);
    expect(result.current.items).toEqual([{ id: 'plex:457030' }]);
    expect(apiMock).not.toHaveBeenCalled();
  });

  it('another person signs in: the rows of the first go and are asked for again', async () => {
    const second = deferred();
    apiMock.mockResolvedValueOnce({ items: [{ id: 'first' }], total: 1 }).mockReturnValueOnce(second.promise);
    const { result } = renderHook(() => useListBrowse('plex/1'));
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    act(() => setToken('for-the-second'));
    expect(result.current).toMatchObject({ items: [], loading: true });
    await act(async () => second.resolve({ items: [{ id: 'second' }], total: 1 }));
    expect(result.current.items).toEqual([{ id: 'second' }]);
    localStorage.clear();
  });

  it('fetches on mount with take param and exposes items', async () => {
    apiMock.mockResolvedValueOnce({ items: [{ id: 'a' }, { id: 'b' }], total: 10 });
    const { result } = renderHook(() => useListBrowse('watchlist/TVApp', { take: 25 }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(apiMock).toHaveBeenCalledWith('api/v1/list/watchlist/TVApp?take=25', ...requestOptions);
    expect(result.current.items).toHaveLength(2);
    expect(result.current.total).toBe(10);
  });

  it('applies modifiers (playable + shuffle) as path segments', async () => {
    apiMock.mockResolvedValueOnce({ items: [], total: 0 });
    renderHook(() => useListBrowse('music/recent', { modifiers: { playable: true, shuffle: true }, take: 5 }));
    await waitFor(() => expect(apiMock).toHaveBeenCalled());
    expect(apiMock).toHaveBeenCalledWith('api/v1/list/music/recent/playable/shuffle?take=5', ...requestOptions);
  });

  it('passes the expand modifier so a Plex season lists its episodes, not itself', async () => {
    apiMock.mockResolvedValueOnce({ items: [], total: 0 });
    renderHook(() => useListBrowse('plex/70265', { modifiers: { expand: true }, take: 5 }));
    await waitFor(() => expect(apiMock).toHaveBeenCalled());
    expect(apiMock).toHaveBeenCalledWith('api/v1/list/plex/70265/expand?take=5', ...requestOptions);
  });

  it('loadMore appends the next page with skip', async () => {
    apiMock
      .mockResolvedValueOnce({ items: [{ id: '1' }], total: 2 })
      .mockResolvedValueOnce({ items: [{ id: '2' }], total: 2 });
    const { result } = renderHook(() => useListBrowse('x', { take: 1 }));
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    await act(async () => { await result.current.loadMore(); });
    expect(apiMock).toHaveBeenLastCalledWith('api/v1/list/x?take=1&skip=1', ...requestOptions);
    expect(result.current.items).toEqual([{ id: '1' }, { id: '2' }]);
  });

  it('ends automatic paging when the reported total exceeds the available rows', async () => {
    apiMock
      .mockResolvedValueOnce({ items: [{ id: '1' }], total: 2 })
      .mockResolvedValueOnce({ items: [], total: 2 });
    const { result } = renderHook(() => useListBrowse('x', { take: 1 }));
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    await act(async () => { await result.current.loadMore(); });
    expect(result.current.items).toEqual([{ id: '1' }]);
    expect(result.current.total).toBe(1);
    await act(async () => { await result.current.loadMore(); });
    expect(apiMock).toHaveBeenCalledTimes(2);
  });

  it('returning with a larger initialTake restores that many rows in one request, then pages by take', async () => {
    apiMock
      .mockResolvedValueOnce({ items: Array.from({ length: 150 }, (_, i) => ({ id: `r${i}` })), total: 400 })
      .mockResolvedValueOnce({ items: [{ id: 'r150' }], total: 400 });
    const { result } = renderHook(() => useListBrowse('x', { take: 50, initialTake: 150 }));
    await waitFor(() => expect(result.current.items).toHaveLength(150));
    expect(apiMock).toHaveBeenCalledWith('api/v1/list/x?take=150', ...requestOptions);
    await act(async () => { await result.current.loadMore(); });
    expect(apiMock).toHaveBeenLastCalledWith('api/v1/list/x?take=50&skip=150', ...requestOptions);
  });

  it('an initialTake smaller than take never shrinks the first page', async () => {
    apiMock.mockResolvedValueOnce({ items: [], total: 0 });
    renderHook(() => useListBrowse('x', { take: 50, initialTake: 10 }));
    await waitFor(() => expect(apiMock).toHaveBeenCalledWith('api/v1/list/x?take=50', ...requestOptions));
  });

  it('captures error and sets loading=false', async () => {
    apiMock.mockRejectedValueOnce(new Error('boom'));
    const { result } = renderHook(() => useListBrowse('x'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error?.message).toBe('boom');
    expect(result.current.items).toEqual([]);
  });

  it('says which sources of a shelf did not answer; with none of them left it is a failed read, not an empty shelf', async () => {
    apiMock.mockResolvedValueOnce({ items: [{ id: '1' }], total: 1, shelf: { key: 'films' }, unavailable: ['plex:7'] });
    const some = renderHook(() => useListBrowse('', { shelf: 'films' }));
    await waitFor(() => expect(some.result.current.items).toHaveLength(1));
    expect(some.result.current).toMatchObject({ incomplete: true, error: null });
    apiMock.mockResolvedValueOnce({ items: [], total: 0, shelf: { key: 'films' }, unavailable: ['plex:7'] });
    const none = renderHook(() => useListBrowse('', { shelf: 'films' }));
    await waitFor(() => expect(none.result.current.loading).toBe(false));
    expect(none.result.current.error).toBeTruthy();
    expect(none.result.current).toMatchObject({ answered: false, incomplete: false, shelf: { key: 'films' } });
  });

  it('does not append an old path page after navigation', async () => {
    const oldPageTwo = deferred();
    const newPageOne = deferred();
    apiMock.mockImplementation((url) => {
      if (url === 'api/v1/list/old?take=1') return Promise.resolve({ items: [{ id: 'old-1' }], total: 2 });
      if (url === 'api/v1/list/old?take=1&skip=1') return oldPageTwo.promise;
      if (url === 'api/v1/list/new?take=1') return newPageOne.promise;
      throw new Error(`Unexpected URL: ${url}`);
    });
    const { result, rerender } = renderHook(
      ({ path }) => useListBrowse(path, { take: 1 }),
      { initialProps: { path: 'old' } },
    );
    await waitFor(() => expect(result.current.items).toEqual([{ id: 'old-1' }]));
    let oldLoad;
    act(() => { oldLoad = result.current.loadMore(); });
    const appendSignal = apiMock.mock.lastCall[3].signal;
    rerender({ path: 'new' });
    expect(appendSignal.aborted).toBe(true);
    await act(async () => { newPageOne.resolve({ items: [{ id: 'new-1' }], total: 1 }); });
    await waitFor(() => expect(result.current.items).toEqual([{ id: 'new-1' }]));

    await act(async () => { oldPageTwo.resolve({ items: [{ id: 'old-2' }], total: 2 }); await oldLoad; });
    expect(result.current.items).toEqual([{ id: 'new-1' }]);
  });

  it('ignores a queued old observer callback until the new path first page owns its skip', async () => {
    const newPageOne = deferred();
    apiMock.mockImplementation((url) => {
      if (url === 'api/v1/list/old?take=1') return Promise.resolve({ items: [{ id: 'old-1' }], total: 2 });
      if (url === 'api/v1/list/new?take=1') return newPageOne.promise;
      if (url === 'api/v1/list/new?take=1&skip=0') return Promise.resolve({ items: [{ id: 'new-1' }], total: 1 });
      throw new Error(`Unexpected URL: ${url}`);
    });
    const { result, rerender } = renderHook(
      ({ path }) => useListBrowse(path, { take: 1 }),
      { initialProps: { path: 'old' } },
    );
    await waitFor(() => expect(result.current.items).toEqual([{ id: 'old-1' }]));
    const queuedObserverLoad = result.current.loadMore;

    rerender({ path: 'new' });
    await waitFor(() => expect(apiMock).toHaveBeenCalledWith('api/v1/list/new?take=1', ...requestOptions));
    await act(async () => { await queuedObserverLoad(); });
    expect(apiMock).not.toHaveBeenCalledWith('api/v1/list/new?take=1&skip=0', ...requestOptions);
    expect(apiMock).toHaveBeenCalledTimes(2);

    await act(async () => { newPageOne.resolve({ items: [{ id: 'new-1' }], total: 1 }); });
    await waitFor(() => expect(result.current.items).toEqual([{ id: 'new-1' }]));
  });

  it('a shelf is read by its own key, and says its name, its panels and the one it answered', async () => {
    const shelf = { key: 'plex:9', title: 'Radio Plays', from: ['plex:9'] };
    const panels = [{ key: 'all', title: 'All', count: 1 }];
    apiMock.mockResolvedValueOnce({ items: [{ id: 'a' }], total: 1, shelf, panels, panel: 'all' });
    const { result } = renderHook(() => useListBrowse('', { shelf: 'plex:9', panel: 'all' }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(apiMock).toHaveBeenCalledWith('api/v1/library/shelf/plex%3A9?panel=all&take=50', ...requestOptions);
    expect(result.current).toMatchObject({ shelf, panels, panel: 'all', total: 1 });
  });

  it('a shelf answers 200 rows at most: a longer way back is read in pieces, the row first, with no hole between them', async () => {
    const rows = Array.from({ length: 450 }, (_, i) => ({ id: `r${i}` }));
    apiMock.mockImplementation(async (url) => {
      const query = new URLSearchParams(url.split('?')[1]);
      const skip = Number(query.get('skip') ?? 0);
      return { items: rows.slice(skip, skip + Math.min(200, Number(query.get('take')))), total: 450, shelf: { key: 'films', title: 'Films', from: [] } };
    });
    const { result } = renderHook(() => useListBrowse('', { shelf: 'films', initialTake: 430, focusedAt: 320 }));
    await waitFor(() => expect(result.current).toMatchObject({ loading: false, start: 0 }));
    expect(result.current.items.map((row) => row.id)).toEqual(rows.slice(0, 420).map((row) => row.id));
    await act(async () => { result.current.loadMore(); });
    await waitFor(() => expect(result.current.items).toHaveLength(450));
  });

  describe('the way back to a row far down', () => {
    const TOTAL = 3656;
    let rows;
    const asked = () => apiMock.mock.calls.map(([url]) => { const q = new URLSearchParams(url.split('?')[1]); return [Number(q.get('skip') ?? 0), Number(q.get('take'))]; });
    beforeEach(() => {
      rows = Array.from({ length: TOTAL }, (_, i) => ({ id: `r${i}`, watched: false }));
      apiMock.mockImplementation(async (url) => {
        const q = new URLSearchParams(url.split('?')[1]);
        const skip = Number(q.get('skip') ?? 0);
        return { items: rows.slice(skip, skip + Math.min(200, Number(q.get('take')))), total: rows.length, shelf: { key: 'far', title: 'Far', from: [] } };
      });
    });
    const goDown = async (key, count) => {
      const first = renderHook(() => useListBrowse('', { shelf: key, initialTake: count, focusedAt: count - 100 }));
      await waitFor(() => expect(first.result.current).toMatchObject({ loading: false, start: 0 }));
      while (first.result.current.items.length < count) await act(async () => { first.result.current.loadMore(); });
      first.unmount();
      apiMock.mockClear();
    };
    const back = (key, count, focusedId) => renderHook(() => useListBrowse('', { shelf: key, initialTake: count, focusedId }));

    const cold = (key, count, at) => renderHook(() => useListBrowse('', { shelf: key, initialTake: count, focusedId: `r${at}`, focusedAt: at }));

    it('without the rows in memory the page around it is read and shown first, then those above it, a few at a time', async () => {
      const open = [];
      const read = apiMock.getMockImplementation();
      let most = 0;
      apiMock.mockImplementation(async (url) => { const d = deferred(); open.push(d); most = Math.max(most, open.length); await d.promise; open.splice(open.indexOf(d), 1); return read(url); });
      const { result } = cold('far-cold', 2650, 2600);
      await act(async () => { open[0].resolve(); });
      expect(asked()[0]).toEqual([2500, 200]);
      expect(result.current).toMatchObject({ loading: false, start: 2500, total: TOTAL });
      expect(result.current.items[100].id).toBe('r2600');
      while (open.length) await act(async () => { open.at(-1).resolve(); });
      expect(most).toBe(3);
      expect(result.current.start).toBe(0);
      expect(result.current.items.map((row) => row.id)).toEqual(rows.slice(0, 2700).map((row) => row.id));
    });

    it('one of them that fails is asked for again by itself, and the rows below go on meanwhile', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const read = apiMock.getMockImplementation();
        let failed = 0;
        apiMock.mockImplementation(async (url) => { if (url.includes('skip=300') && failed++ < 2) throw new Error('away'); return read(url); });
        const { result } = cold('far-retry', 650, 600);
        await waitFor(() => expect(result.current).toMatchObject({ loading: false, start: 500 }));
        await act(async () => { result.current.loadMore(); });
        await waitFor(() => expect(result.current.items.at(-1).id).toBe('r749'));
        await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
        expect(result.current).toMatchObject({ start: 0, error: null });
        expect(result.current.items.map((row) => row.id)).toEqual(rows.slice(0, 750).map((row) => row.id));
        expect(asked().filter(([skip]) => skip === 300)).toHaveLength(3);
        expect(asked().filter(([skip]) => skip === 500)).toHaveLength(1);
      } finally { vi.useRealTimers(); }
    });

    it('a place past the end of a shelf that became shorter opens at its end', async () => {
      rows = rows.slice(0, 300);
      const { result } = cold('far-shorter', 2650, 2600);
      await waitFor(() => expect(result.current).toMatchObject({ loading: false, start: 0 }));
      expect(result.current.items).toHaveLength(300);
    });

    it('the rows read a moment ago are there at once, and only those around the row are read again', async () => {
      await goDown('far', 2650);
      rows[2600] = { id: 'r2600', watched: true };
      const { result } = back('far', 2650, 'r2600');
      expect(result.current).toMatchObject({ loading: false, answered: true, total: TOTAL });
      expect(result.current.items).toHaveLength(2650);
      await waitFor(() => expect(result.current.items[2600].watched).toBe(true));
      expect(asked()).toEqual([[2500, 200]]);
      expect(result.current.items).toHaveLength(2700);
      await act(async () => { result.current.loadMore(); });
      await waitFor(() => expect(result.current.items).toHaveLength(2750));
      expect(new Set(result.current.items.map((row) => row.id)).size).toBe(2750);
    });

    it('rows added while those around the row are read again lose nothing, whichever comes first', async () => {
      for (const first of ['around', 'more']) {
        const key = `far-both-${first}`;
        apiMock.mockImplementation(async (url) => { const q = new URLSearchParams(url.split('?')[1]); const skip = Number(q.get('skip') ?? 0); return { items: rows.slice(skip, skip + Math.min(200, Number(q.get('take')))), total: TOTAL }; });
        await goDown(key, 2650);
        const answers = {};
        apiMock.mockImplementation((url) => { const q = new URLSearchParams(url.split('?')[1]); const d = deferred(); const skip = Number(q.get('skip')); answers[skip] = () => d.resolve({ items: rows.slice(skip, skip + Number(q.get('take'))).map((row) => ({ ...row, watched: true })), total: TOTAL }); return d.promise; });
        const { result, unmount } = back(key, 2650, 'r2550');
        await act(async () => { result.current.loadMore(); });
        for (const skip of first === 'around' ? [2450, 2650] : [2650, 2450]) await act(async () => { answers[skip](); });
        const ids = result.current.items.map((row) => row.id);
        expect(ids).toEqual(rows.slice(0, ids.length).map((row) => row.id));
        expect(ids.length).toBeGreaterThanOrEqual(2650);
        expect(result.current.items[2550].watched).toBe(true);
        unmount();
      }
    });

    it('a shelf that changed meanwhile is read afresh, behind the rows it had', async () => {
      await goDown('far-changed', 450);
      rows.unshift({ id: 'new' });
      // Fewer were there when the person left than are in memory: none of them goes.
      const { result } = back('far-changed', 400, 'r380');
      expect(result.current.loading).toBe(false);
      await waitFor(() => expect(result.current.items[0].id).toBe('new'));
      expect(result.current.items).toHaveLength(450);
      expect(result.current.total).toBe(TOTAL + 1);
    });

    it('a read that fails behind them leaves the rows', async () => {
      await goDown('far-failed', 450);
      apiMock.mockRejectedValue(new Error('away'));
      const { result } = back('far-failed', 450, 'r400');
      await waitFor(() => expect(apiMock).toHaveBeenCalled());
      await act(async () => {});
      expect(result.current).toMatchObject({ error: null, loading: false });
      expect(result.current.items).toHaveLength(450);
    });

    it.each([401, 403])('withdraws 450 rows on %i and ignores a late append through Retry and return', async status => {
      const key = 'far-denied-' + status;
      await goDown(key, 450);
      const around = deferred();
      const more = deferred();
      const next = deferred();
      apiMock.mockReturnValueOnce(around.promise).mockReturnValueOnce(more.promise).mockReturnValue(next.promise);
      const view = back(key, 450, 'r400');
      expect(view.result.current.items[400].id).toBe('r400');
      expect(asked()).toEqual([[300, 200]]);
      act(() => { view.result.current.loadMore(); });
      await act(async () => around.reject(Object.assign(new Error('denied'), { status })));
      expect(view.result.current).toMatchObject({ error: { status }, answered: false, items: [], loadingMore: false });
      await act(async () => more.resolve({ items: rows.slice(450, 500), total: TOTAL }));
      expect(view.result.current.items).toEqual([]);
      act(() => view.result.current.reload());
      expect(view.result.current).toMatchObject({ loading: true, items: [] });
      view.unmount();
      const again = back(key, 450, 'r400');
      expect(again.result.current).toMatchObject({ loading: true, items: [] });
      await act(async () => next.resolve({ items: [{ id: 'new' }], total: 1 }));
      expect(again.result.current.items).toEqual([{ id: 'new' }]);
    });

    it('an append refusal supersedes an outstanding refresh, including in another mounted list', async () => {
      const key = 'far-append-denied';
      await goDown(key, 450);
      const around = deferred();
      apiMock.mockReturnValue(around.promise);
      const first = back(key, 450, 'r400');
      const peer = back(key, 450, 'r400');
      apiMock.mockRejectedValueOnce(Object.assign(new Error('denied'), { status: 403 }));
      await act(async () => { await first.result.current.loadMore(); });
      await act(async () => around.resolve({ items: rows.slice(300, 500), total: TOTAL }));
      for (const view of [first, peer]) {
        expect(view.result.current).toMatchObject({ error: { status: 403 }, items: [], answered: false });
      }
    });

    it('a refused hover read retires the long list but not another panel, even after switching back', async () => {
      const key = 'far-preview';
      await goDown(key, 450);
      const around = deferred();
      apiMock.mockReturnValue(around.promise);
      const view = renderHook(panel => useListBrowse('', { shelf: key, panel, initialTake: 450, focusedId: 'r400' }));
      expect(view.result.current.items).toHaveLength(450);
      const other = 'api/v1/library/shelf/far-preview?panel=other&take=450';
      primeApiResource(other, { items: [{ id: 'other' }], total: 1 });
      apiMock.mockResolvedValueOnce({ ok: false, code: 'forbidden' });
      await act(async () => {
        await expect(readApiResource('api/v1/library/shelf/far-preview?take=50')).rejects.toThrow();
      });
      expect(view.result.current.items).toEqual([]);
      view.rerender('other');
      expect(view.result.current.items).toEqual([{ id: 'other' }]);
      view.rerender(null);
      expect(view.result.current).toMatchObject({ items: [], loading: true });
    });

    it.each([null, 'first'])('a refusal of the %s panel retires both names of the first panel only', async panel => {
      const key = panel ? 'deny-explicit' : 'deny-default';
      const alias = panel ? null : 'first';
      const page = { items: rows.slice(0, 100), total: TOTAL, shelf: { key }, panels: [{ key: 'first' }, { key: 'other' }], panel: 'first' };
      const mount = requested => renderHook(() => useListBrowse('', { shelf: key, panel: requested, initialTake: 100 }));
      apiMock.mockResolvedValueOnce(page).mockResolvedValueOnce({ ...page, panel: 'other' });
      const retained = mount(alias);
      const other = mount('other');
      await waitFor(() => expect(retained.result.current.items).toHaveLength(100));
      expect(other.result.current.items).toHaveLength(100);
      const cached = 'api/v1/library/shelf/' + key + '?' + (alias ? 'panel=first&' : '') + 'take=50';
      primeApiResource(cached, page);
      apiMock.mockRejectedValueOnce(Object.assign(new Error('denied'), { status: 403 })).mockReturnValue(new Promise(() => {}));
      const denied = mount(panel);
      await waitFor(() => expect(denied.result.current.error?.status).toBe(403));
      expect(retained.result.current).toMatchObject({ items: [], error: { status: 403 } });
      expect(other.result.current.items).toHaveLength(100);
      retained.unmount();
      expect(mount(alias).result.current.items).toEqual([]);
      const preview = renderHook(() => useListBrowse('', { shelf: key, panel: alias }));
      expect(preview.result.current.items).toEqual([]);
    });

    it('learns the alias on hover before any list has mounted', async () => {
      const key = 'hover-only';
      const url = 'api/v1/library/shelf/hover-only?take=50';
      apiMock.mockResolvedValueOnce({ panel: 'first', items: rows.slice(0, 50), total: TOTAL });
      expect(prefetchShelf(key)).toBe(true);
      await waitFor(() => expect(peekApiResource(url)?.panel).toBe('first'));
      apiMock.mockRejectedValueOnce(Object.assign(new Error('denied'), { status: 401 }));
      await expect(readApiResource('api/v1/library/shelf/hover-only?panel=first&take=50')).rejects.toMatchObject({ status: 401 });
      expect(peekApiResource(url)).toBeUndefined();
    });

    it('unavailable reassembly fails the refresh without removing 450 known rows', async () => {
      await goDown('far-unavailable', 450);
      apiMock.mockResolvedValue({ unavailable: ['source'], items: [], total: 0 });
      const view = back('far-unavailable', 450, 'r400');
      expect(view.result.current.refreshing).toBe(true);
      await waitFor(() => expect(view.result.current.refreshing).toBe(false));
      expect(view.result.current).toMatchObject({ refreshFailed: true, answered: true, error: null });
      expect(view.result.current.items).toHaveLength(450);
      expect(view.result.current.items[400].id).toBe('r400');
    });

    it('are for one person: after a sign-in they are read again', async () => {
      await goDown('far-person', 450);
      act(() => setToken('for-the-second'));
      const { result } = back('far-person', 450, 'r400');
      expect(result.current.loading).toBe(true);
      await waitFor(() => expect(result.current).toMatchObject({ start: 0, loading: false }));
      localStorage.clear();
    });
  });

  it('a short first page is taken as it is: the rest is for the next read', async () => {
    apiMock.mockResolvedValueOnce({ items: [{ id: 'a' }], total: 25 });
    const { result } = renderHook(() => useListBrowse('plex/1'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(apiMock).toHaveBeenCalledTimes(1);
    expect(result.current.items).toHaveLength(1);
  });
});
