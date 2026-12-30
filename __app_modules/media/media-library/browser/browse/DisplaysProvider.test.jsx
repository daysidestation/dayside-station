// Whether the menu has On display, and whose answers this browser keeps.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../../../../frontend/src/lib/api.mjs', async (original) => ({ ...(await original()), DaysideAPI: api }));

import { PublicAuthContext } from '@/modules/Auth/PublicAuthContext.jsx';
import { resetApiResourceCache } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { ASK_AGAIN_MS, displaysPath, displaysVisit, localDay } from './displaysMemory.js';
import { DisplaysProvider, useDisplaysVisit } from './DisplaysProvider.jsx';

const page = (more = {}) => ({ date: '2026-01-05', pending: false, tab: 'one', tabs: [{ id: 'one', name: 'One' }], displays: [], ...more });
const nothing = page({ tab: null, tabs: [] });
const Shown = () => <output>{String(useDisplaysVisit().shown)}</output>;
const home = (owner = 'ada') => <PublicAuthContext.Provider value={{ owner }}><DisplaysProvider><Shown /></DisplaysProvider></PublicAuthContext.Provider>;
const says = (text) => waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(text));

beforeEach(() => { localStorage.clear(); resetApiResourceCache(); api.mockReset(); });
afterEach(() => vi.useRealTimers());

describe('the menu entry', () => {
  it('is not there while nothing is on display, and comes with the first tab', async () => {
    api.mockResolvedValue(nothing);
    const first = render(home());
    await waitFor(() => expect(api).toHaveBeenCalled());
    await says('false');
    first.unmount();
    resetApiResourceCache();
    api.mockResolvedValue(page());
    render(home());
    await says('true');
  });

  it('is there with nothing on display for who may arrange: they put up the first', async () => {
    api.mockResolvedValue({ ...nothing, mayArrange: true });
    render(home());
    await says('true');
    expect(displaysVisit(JSON.stringify(['ada', null])).mayArrange()).toBe(true);
  });

  it('holds its place from the first paint when it was there last time for this person, also when the read fails', async () => {
    api.mockResolvedValue(page());
    const first = render(home());
    await says('true');
    first.unmount();
    resetApiResourceCache();
    api.mockRejectedValue(new Error('down'));
    const second = render(home());
    expect(screen.getByRole('status')).toHaveTextContent('true');
    await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
    await says('true');
    second.unmount();
    render(home('ben'));
    expect(screen.getByRole('status')).toHaveTextContent('false');
  });

  it('goes, and is not remembered, when the server has no On display (an older version put back)', async () => {
    for (const status of [404, 501]) {
      displaysVisit(JSON.stringify(['ada', null])).keepOn(true);
      displaysVisit(JSON.stringify(['ada', null])).keepMayArrange(true);
      resetApiResourceCache();
      api.mockRejectedValue(Object.assign(new Error('no'), { status }));
      const { unmount } = render(home());
      expect(screen.getByRole('status')).toHaveTextContent('true');
      await says('false');
      expect(displaysVisit(JSON.stringify(['ada', null])).on()).toBe(false);
      expect(displaysVisit(JSON.stringify(['ada', null])).mayArrange()).toBe(false);
      unmount();
    }
  });

  it('asks again while the answer is pending, with growing pauses and an end', async () => {
    vi.useFakeTimers();
    api.mockResolvedValue(page({ pending: true, tab: null, tabs: [] }));
    render(home());
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(api).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(ASK_AGAIN_MS[0]));
    expect(api).toHaveBeenCalledTimes(2);
    await act(() => vi.advanceTimersByTimeAsync(ASK_AGAIN_MS[0]));
    expect(api).toHaveBeenCalledTimes(2);
    for (let i = 0; i < 20; i += 1) await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(api).toHaveBeenCalledTimes(1 + ASK_AGAIN_MS.length);
    expect(screen.getByRole('status')).toHaveTextContent('false');
  });
});

describe('what is kept', () => {
  it('another person signs in: the answers of the first are not used, and are asked again', async () => {
    api.mockResolvedValue(page());
    const first = render(home('ada'));
    await says('true');
    first.unmount();
    // Known from last time, so the entry is there before any answer; not for the next person.
    const { rerender } = render(home('ada'));
    expect(screen.getByRole('status')).toHaveTextContent('true');
    api.mockClear();
    api.mockResolvedValue(nothing);
    rerender(home('ben'));
    expect(screen.getByRole('status')).toHaveTextContent('false');
    await waitFor(() => expect(api).toHaveBeenCalledTimes(1));
    await says('false');
  });

  it('keeps the person and their place while the sign-in is only being read again', async () => {
    api.mockResolvedValue(page());
    const { rerender } = render(home('ada'));
    await says('true');
    rerender(home(undefined));
    expect(screen.getByRole('status')).toHaveTextContent('true');
    expect(api).toHaveBeenCalledTimes(1);
  });

  it('the last tab is kept for the day, for that person', () => {
    const now = new Date(2026, 0, 5, 23, 50);
    displaysVisit('ada').keepTab('films', now);
    expect(displaysVisit('ada').tab(now)).toBe('films');
    expect(displaysVisit('ben').tab(now)).toBeNull();
    expect(displaysVisit('ada').tab(new Date(2026, 0, 6, 0, 10))).toBeNull();
    expect(localDay(now)).toBe('2026-01-05');
  });

  it('a stored value that cannot be read counts as none', () => {
    for (const bad of ['{', 'null', '[]', '{"person":"ada","tab":5,"shapes":7}']) {
      localStorage.setItem('media.displays', bad);
      const visit = displaysVisit('ada');
      expect([visit.on(), visit.tab(), visit.shapesOf('films')]).toEqual([false, null, null]);
    }
  });
});
