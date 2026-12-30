// Whether the menu has On display, and whose answers this browser keeps.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../../../../frontend/src/lib/api.mjs', async (original) => ({ ...(await original()), DaysideAPI: api }));

import { PublicAuthContext } from '@/modules/Auth/PublicAuthContext.jsx';
import { notifySessionChange } from '@/lib/auth.js';
import { resetApiResourceCache } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { ASK_AGAIN_MS, displaysPath, displaysVisit, localDay } from './displaysMemory.js';
import { DisplaysProvider, useDisplaysVisit } from './DisplaysProvider.jsx';
import { ArrangeNotices } from './ArrangeNotices.jsx';
import { addTab } from './arrangeEdits.js';
import { arrangeServer, refused } from './arrangeServer.fixture.mjs';
import { useArranging } from './useArrange.js';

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
    await waitFor(() => expect(displaysVisit(JSON.stringify(['ada', null])).mayArrange()).toBe(true));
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
      // Written just after it is drawn.
      await waitFor(() => expect(displaysVisit(JSON.stringify(['ada', null])).on()).toBe(false));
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

describe('a change not saved when its person signs out', () => {
  const Arrange = () => {
    const { visit } = useDisplaysVisit();
    const { run } = useArranging(visit);
    return <><button type="button" onClick={() => run(addTab('Rainy'))}>Add it</button><ArrangeNotices visit={visit} /></>;
  };
  const as = (owner) => <PublicAuthContext.Provider value={{ owner }}><DisplaysProvider><Arrange /></DisplaysProvider></PublicAuthContext.Provider>;
  const notices = () => screen.getByRole('region', { name: 'Changes to what is on display' }).textContent;
  const settle = () => act(async () => { await new Promise((done) => { setTimeout(done, 20); }); });
  let server; let hold;
  const start = (save) => {
    server = arrangeServer();
    api.mockImplementation((path, data, method = 'GET') => (path.includes('media/displays') ? Promise.resolve(page()) : method === 'PUT' ? save(path, data, method) : server.answer(path, data, method)));
  };

  it('is told to the same person when they are back, and to nobody else', async () => {
    start(() => Promise.reject(refused(500, {})));
    const { rerender } = render(as('cleo'));
    const signIn = (owner) => { act(() => notifySessionChange()); rerender(as(owner)); };
    fireEvent.click(screen.getByRole('button', { name: 'Add it' }));
    await screen.findByText(/^Not saved: Added Rainy/);
    for (const other of ['dan', null]) {
      signIn(other);
      await settle();
      expect(notices()).toBe('');
    }
    start((...sent) => server.answer(...sent));
    signIn('cleo');
    expect(await screen.findByText(/^Not saved: Added Rainy/)).toBeInTheDocument();
    expect(server.log).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText('Added Rainy');
  });

  it('what waits is not sent under another sign-in', async () => {
    start(async (...sent) => { await new Promise((done) => { hold = done; }); return server.answer(...sent); });
    const { rerender } = render(as('eve'));
    for (let i = 0; i < 2; i += 1) fireEvent.click(screen.getByRole('button', { name: 'Add it' }));
    await waitFor(() => expect(hold).toBeTruthy());
    rerender(as('dan'));
    hold();
    await settle();
    expect(server.log).toHaveLength(1);
    expect(notices()).toBe('');
    rerender(as('eve'));
    expect(await screen.findByText(/^Not saved: Added Rainy\. The sign-in changed before it was saved\./)).toBeInTheDocument();
    expect(server.log).toHaveLength(1);
  });

  it('nor when its person left while what it needs was still being read', async () => {
    start((...sent) => server.answer(...sent));
    const answer = api.getMockImplementation();
    api.mockImplementation(async (path, ...rest) => { if (path.includes('display-tabs')) await new Promise((done) => { hold = done; }); return answer(path, ...rest); });
    hold = null;
    const { rerender } = render(as('fay'));
    fireEvent.click(screen.getByRole('button', { name: 'Add it' }));
    await waitFor(() => expect(hold).toBeTruthy());
    rerender(as('dan'));
    hold();
    await settle();
    expect([server.log, notices()]).toEqual([[], '']);
    rerender(as('fay'));
    expect(await screen.findByText(/^Not saved: Added Rainy\. The sign-in changed/)).toBeInTheDocument();
  });

  it('is not kept for whoever comes next when nobody was signed in', async () => {
    start(() => Promise.reject(refused(401, {})));
    const { rerender } = render(as(null));
    fireEvent.click(screen.getByRole('button', { name: 'Add it' }));
    await screen.findByText(/^Not saved: Added Rainy/);
    rerender(as('dan'));
    act(() => notifySessionChange());
    rerender(as(null));
    await settle();
    expect(notices()).toBe('');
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

it('refused, the menu does not ask by the clock; coming back does, and an answer starts the clock again', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    api.mockRejectedValue(Object.assign(new Error('no'), { status: 401 }));
    render(home('eve'));
    await waitFor(() => expect(api).toHaveBeenCalledTimes(1));
    await act(async () => { await vi.advanceTimersByTimeAsync(2 * 3_600_000); });
    expect(api).toHaveBeenCalledTimes(1);
    api.mockResolvedValue(page());
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await says('true');
    api.mockClear();
    await act(async () => { await vi.advanceTimersByTimeAsync(3_600_000); });
    expect(api).toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});
