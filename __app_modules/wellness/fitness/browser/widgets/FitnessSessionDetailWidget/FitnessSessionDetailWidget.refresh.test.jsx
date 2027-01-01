import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, waitFor, fireEvent } from "@testing-library/react";

// Stub Mantine components so tests run without MantineProvider
vi.mock('@mantine/core', () => ({
  Text: ({ children, ...props }) => React.createElement('span', props, children),
  Skeleton: ({ children, ...props }) => React.createElement('div', props, children),
}));

const info = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ui/createAppLogger.js', () => ({ createAppLogger: () => ({ info }) }));
const outcomes = () => info.mock.calls.filter(([event]) => event === 'ui.loading.complete').map(([, d]) => [d.waitType, d.outcome]);
const restore = vi.fn(), refetch = vi.fn();
let sessionsValue = null;
vi.mock("../../../../../../__capabilities/screen-host/browser/data/useScreenData.js", () => ({
  useScreenData: (key) => (key === 'sessions' ? sessionsValue : null),
  useScreenDataRefetch: () => refetch
}));
// Stub the FitnessContext hook the widget uses (voice memo add path).
vi.mock("../../context/FitnessContext.jsx", () => ({
  useFitnessContext: () => ({ openVoiceMemoCapture: vi.fn() }),
  useFitness: () => ({ openVoiceMemoCapture: vi.fn() })
}));
// Stub FitnessScreenProvider (used for navigation)
vi.mock("../../useFitnessScreen.js", () => ({
  useFitnessScreen: () => ({ onNavigate: vi.fn() })
}));
// Stub useScreen (used for navigation)
vi.mock("../../../../../../__capabilities/screen-host/browser/providers/useScreen.js", () => ({
  useScreen: () => ({ restore })
}));
// Stub widget registry
vi.mock("../../../../../../__capabilities/screen-host/browser/widgets/registry.js", () => ({
  getWidgetRegistry: () => ({ get: vi.fn() })
}));

import FitnessSessionDetailWidget from "./FitnessSessionDetailWidget.jsx";
import { publishLiveMemos, resetLiveSessionStore, SESSION_SAVED_EVENT } from "../../lib/liveSessionStore.js";

const ID = '20260528194117';
let resolveFetch = null;

beforeEach(() => {
  resetLiveSessionStore();
  info.mockClear();
  restore.mockReset();
  refetch.mockReset();
  sessionsValue = null;
  resolveFetch = null;
  global.fetch = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ sessionId: ID, summary: { voiceMemos: [] }, timeline: {} })
  });
});

// The real store shape: { sessions: [...] } from /api/v1/fitness/sessions.
const list = (...rows) => ({ sessions: rows });

describe('FitnessSessionDetailWidget — refresh when its list row changes', () => {
  it('shows an elapsed clock range and measured participant time for a singleton detail', async () => {
    global.fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ session: {
          sessionId: ID,
          timezone: 'UTC',
          session: {
            date: '2026-05-28',
            start: '2026-05-28T13:00:00.000Z',
            end: '2026-05-28T15:45:00.000Z',
            duration_seconds: 80 * 60,
          },
          participants: { 'test-rider': { display_name: 'Test Rider' } },
          summary: {
            participants: { 'test-rider': { zone_minutes: { active: 41 } } },
            voiceMemos: [{ reviewReason: 'quiet', transcript: 'fixture' }],
          },
          timeline: {},
        } }),
    });

    const { container } = render(<FitnessSessionDetailWidget sessionId={ID} />);

    await waitFor(() => expect(container.querySelector('.session-detail__header')).not.toBeNull());
    expect(container.textContent).toContain('1:00pm – 3:45pm');
    expect(container.textContent).toContain('2h 45m elapsed');
    expect(container.textContent).toContain('Test Rider 41m');
    expect(container.textContent).toMatch(/Check the transcript.*fixture/);
  });

  it('re-fetches in the background when this session\'s row changes (final save, memo)', async () => {
    sessionsValue = list({ sessionId: ID, voiceMemos: [] });
    const { rerender, container } = render(<FitnessSessionDetailWidget sessionId={ID} />);
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(container.querySelector('.session-detail__header')).not.toBeNull());

    // Hold the refresh open so the in-flight state is observable.
    global.fetch.mockImplementationOnce(() => new Promise((resolve) => { resolveFetch = resolve; }));
    sessionsValue = list({ sessionId: ID, voiceMemos: [{ memoId: 'm1' }] });
    rerender(<FitnessSessionDetailWidget sessionId={ID} />);

    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2));
    // The rendered detail stays up while it refreshes — no skeleton swap.
    expect(container.querySelector('.session-detail__header')).not.toBeNull();
    resolveFetch({ ok: true, json: async () => ({ sessionId: ID, summary: { voiceMemos: [] }, timeline: {} }) });
  });

  it('re-fetches when the landing save lands, even though the list row did not change', async () => {
    sessionsValue = list({ sessionId: ID, voiceMemos: [] });
    render(<FitnessSessionDetailWidget sessionId={ID} />);
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));

    window.dispatchEvent(new CustomEvent(SESSION_SAVED_EVENT, { detail: { sessionId: 'another' } }));
    await new Promise((r) => setTimeout(r, 20));
    expect(global.fetch).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new CustomEvent(SESSION_SAVED_EVENT, { detail: { sessionId: ID } }));
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2));
  });

  it('shows a memo from the live session before the API has it, and only once after', async () => {
    sessionsValue = list({ sessionId: ID, voiceMemos: [] });
    const { container } = render(<FitnessSessionDetailWidget sessionId={ID} />);
    await waitFor(() => expect(container.querySelector('.session-detail__header')).not.toBeNull());
    expect(container.textContent).not.toContain('Legs were shaking');

    act(() => publishLiveMemos(ID, [{ memoId: 'm1', transcriptClean: 'Legs were shaking' }]));
    await waitFor(() => expect(container.textContent).toContain('Legs were shaking'));

    // The save arrives with the same words and no memo id, as buildSessionSummary writes it.
    global.fetch.mockResolvedValue({
      ok: true,
      json: async () => ({ sessionId: ID, summary: { voiceMemos: [{ transcript: 'Legs were shaking' }] }, timeline: {} })
    });
    act(() => { window.dispatchEvent(new CustomEvent(SESSION_SAVED_EVENT, { detail: { sessionId: ID } })); });
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2));
    await new Promise((r) => setTimeout(r, 20));
    expect(container.textContent.match(/Legs were shaking/g)).toHaveLength(1);
  });

  it('re-fetches when the session first appears in a refreshed list (post-session landing)', async () => {
    sessionsValue = list({ sessionId: 'older' });
    const { rerender } = render(<FitnessSessionDetailWidget sessionId={ID} />);
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));

    sessionsValue = list({ sessionId: ID }, { sessionId: 'older' });
    rerender(<FitnessSessionDetailWidget sessionId={ID} />);
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2));
  });

  it('does not re-fetch when a list refresh leaves its row unchanged', async () => {
    sessionsValue = list({ sessionId: ID, voiceMemos: [] });
    const { rerender } = render(<FitnessSessionDetailWidget sessionId={ID} />);
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));

    // The 5-minute poll: a new store object, another session added, this row identical.
    sessionsValue = list({ sessionId: 'newer' }, { sessionId: ID, voiceMemos: [] });
    rerender(<FitnessSessionDetailWidget sessionId={ID} />);
    await new Promise((r) => setTimeout(r, 50));
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('does not re-fetch when the list arrives after the detail on a cold load', async () => {
    const { rerender } = render(<FitnessSessionDetailWidget sessionId={ID} />);
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));

    sessionsValue = list({ sessionId: ID });
    rerender(<FitnessSessionDetailWidget sessionId={ID} />);
    await new Promise((r) => setTimeout(r, 50));
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('switching sessions drops focused and armed actions before the next detail loads', async () => {
    const { rerender, container } = render(<FitnessSessionDetailWidget sessionId={ID} />);
    await waitFor(() => expect(container.querySelector('.session-detail__header')).not.toBeNull());

    const del = container.querySelector('.session-detail__delete');
    del.focus();
    fireEvent.click(del);
    global.fetch.mockImplementationOnce(() => new Promise((resolve) => { resolveFetch = resolve; }));
    rerender(<FitnessSessionDetailWidget sessionId="20260601080000" />);
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2));

    expect(container.querySelector('.session-detail--skeleton')).not.toBeNull();
    expect(container.querySelector('.session-detail__delete, .session-detail__add-memo')).toBeNull();
    expect(container.textContent).not.toContain('Thu, May 28');
    expect(document.activeElement).not.toBe(del);
    for (const key of ['Tab', 'Enter', 'Enter']) fireEvent.keyDown(document.activeElement, { key });
    fireEvent.click(del);
    expect(global.fetch).toHaveBeenCalledTimes(2);

    resolveFetch({ ok: true, json: async () => ({ sessionId: '20260601080000', summary: { voiceMemos: [] }, timeline: {} }) });
    await waitFor(() => expect(container.querySelector('.session-detail__delete')).not.toBeNull());
    expect(container.textContent).toContain('Mon, Jun 1');
  });

  it('first load shows the layout skeleton (header, chart, lanes)', () => {
    global.fetch.mockImplementationOnce(() => new Promise(() => {}));
    const { container } = render(<FitnessSessionDetailWidget sessionId={ID} />);
    const skel = container.querySelector('.session-detail--skeleton');
    expect(skel).not.toBeNull();
    expect(skel.querySelector('.session-detail__header .session-detail__poster')).not.toBeNull();
    expect(skel.querySelector('.session-detail__chart')).not.toBeNull();
    expect(skel.querySelector('.session-detail__timeline')).not.toBeNull();
  });

  it('delete takes two taps: the first only arms it', async () => {
    const { container } = render(<FitnessSessionDetailWidget sessionId={ID} />);
    await waitFor(() => expect(container.querySelector('.session-detail__delete')).not.toBeNull());
    const del = () => container.querySelector('.session-detail__delete');

    del().click();
    await waitFor(() => expect(del().textContent).toBe('Delete?'));
    expect(global.fetch.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false);

    del().click();
    await waitFor(() => expect(global.fetch.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(true));
    await waitFor(() => expect(restore).toHaveBeenCalledWith('right-area'));
  });

  it('switching to a session in the list renders its header from the row at once; only the charts wait', async () => {
    const NEXT = '20261009153448';
    sessionsValue = list(
      { sessionId: ID, date: '2026-05-28' },
      {
        sessionId: NEXT, date: '2026-10-09', timezone: 'UTC',
        startTime: Date.parse('2026-10-09T15:34:00Z'), endTime: Date.parse('2026-10-09T16:17:00Z'), elapsedMs: 43 * 60_000,
        media: { primary: { title: 'Sonic & Sega All Stars Racing', showTitle: 'Game Cycling', contentId: 'plex:1', grandparentId: 'plex:2' } },
        participants: { 'test-rider': { displayName: 'Test Rider', measuredDurationMs: 39 * 60_000 } },
        totalRings: 2293, maxSufferScore: 8,
        voiceMemos: [{ transcript: 'We finished the egg cup.' }],
      },
    );
    const { rerender, container } = render(<FitnessSessionDetailWidget sessionId={ID} />);
    await waitFor(() => expect(container.querySelector('.session-detail__header')).not.toBeNull());

    global.fetch.mockImplementationOnce(() => new Promise((resolve) => { resolveFetch = resolve; }));
    rerender(<FitnessSessionDetailWidget sessionId={NEXT} />);

    const root = container.querySelector('.session-detail');
    expect(root.classList.contains('session-detail--pending')).toBe(true);
    expect(root.classList.contains('session-detail--stale')).toBe(false);
    expect(container.textContent).toContain('Sonic & Sega All Stars Racing');
    expect(container.textContent).toContain('2293');
    expect(container.textContent).toContain('We finished the egg cup.');
    expect(container.textContent).toContain('Test Rider 39m');
    expect(container.textContent).toContain('3:34pm – 4:17pm');
    expect(container.querySelector('.session-detail__chart .session-detail__skeleton-plot')).not.toBeNull();
    expect(container.querySelectorAll('.session-detail__skeleton-lane')).toHaveLength(1);

    resolveFetch({ ok: true, json: async () => ({ sessionId: NEXT, summary: { voiceMemos: [] }, timeline: {} }) });
    await waitFor(() => expect(container.querySelector('.session-detail--pending')).toBeNull());
  });
});


it('shows saved playback and resets selected evidence when loading another session', async () => {
  const size = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  const start = Date.parse('2027-01-15T08:00:00Z');
  const detail = (id, recorded) => ({ session: { sessionId: id, session: { start: '2027-01-15T08:00:00Z', end: '2027-01-15T08:05:00Z' }, summary: {}, timeline: { tick_count: 61, interval_seconds: 5, events: [
    { type: 'media', data: { contentId: 'video:1', title: 'Episode', start, end: start + 300000 } },
    ...(recorded ? [
      { type: 'playback_state', timestamp: start, data: { version: 1, contentId: 'video:1', playbackRunId: id, state: 'waiting', observation: 'begin' } },
      { type: 'playback_state', timestamp: start + 60000, data: { version: 1, contentId: 'video:1', playbackRunId: id, state: 'playing', observation: 'change', evidence: { zone: 'hot', reason: 'startup_gate', hrBpm: 165 } } },
      { type: 'playback_state', timestamp: start + 300000, data: { version: 1, contentId: 'video:1', playbackRunId: id, state: 'none', observation: 'end' } },
    ] : []),
  ] } } });
  global.fetch.mockResolvedValueOnce({ ok: true, json: async () => detail(ID, true) });
  const { container, rerender, unmount } = render(<FitnessSessionDetailWidget sessionId={ID} />);
  try {
    await waitFor(() => expect(container.querySelector('.playback-strip')).not.toBeNull());
    fireEvent.click(container.querySelector('button[aria-label^="Video started"]'));
    // The explanation opens in a modal (portalled to the body), not in the chart.
    const details = () => document.querySelector('[role="dialog"][aria-label="Playback details"]');
    expect(details().querySelector('[role="status"]').textContent).toContain('165 BPM');
    global.fetch.mockResolvedValueOnce({ ok: true, json: async () => detail('20270115080500', false) });
    rerender(<FitnessSessionDetailWidget sessionId="20270115080500" />);
    await waitFor(() => expect(container.querySelector('button[aria-label^="Playback not recorded"]')).not.toBeNull());
    expect(details()).toBeNull();
  } finally { unmount(); size.mockRestore(); }
});

it('settles a failed deep link, retries, and preserves the detail after a failed refresh', async () => {
  global.fetch.mockResolvedValueOnce({ ok: false, status: 503 });
  const view = render(<FitnessSessionDetailWidget sessionId={ID} />);
  await view.findByRole('alert');
  fireEvent.click(view.getByText('Retry'));
  await view.findByText('Thu, May 28');
  global.fetch.mockResolvedValueOnce({ ok: false, status: 503 });
  act(() => { window.dispatchEvent(new CustomEvent(SESSION_SAVED_EVENT, { detail: { sessionId: ID } })); });
  await view.findByText(/Couldn’t refresh/);
  expect(view.getByText('Thu, May 28')).toBeTruthy();
  expect(outcomes()).toEqual([['api', 'failed'], ['api', 'loaded'], ['refresh', 'failed']]);
});

it('ignores the first A arriving after B and a newer empty A', async () => {
  const first = Promise.withResolvers();
  global.fetch.mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce({ ok: true, json: async () => ({ sessionId: '20260601080000' }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ session: null }) });
  const view = render(<FitnessSessionDetailWidget sessionId={ID} />);
  view.rerender(<FitnessSessionDetailWidget sessionId="20260601080000" />);
  await view.findByText('Mon, Jun 1');
  view.rerender(<FitnessSessionDetailWidget sessionId={ID} />);
  await view.findByText('Session unavailable');
  await act(async () => first.resolve({ ok: true, json: async () => ({ sessionId: ID }) }));
  expect(view.getByText('Session unavailable')).toBeTruthy();
  expect(outcomes()).toEqual([['api', 'cancelled'], ['api', 'loaded'], ['api', 'empty']]);
});

it('holds a known preview through a failed chart read, retries and rejects a late refresh', async () => {
  sessionsValue = list({ sessionId: ID, date: '2026-05-28', media: { primary: { title: 'Preview' } } });
  global.fetch.mockResolvedValueOnce({ ok: false, status: 503 });
  const view = render(<FitnessSessionDetailWidget sessionId={ID} />);
  await view.findByRole('alert');
  const header = view.container.querySelector('.session-detail__header');
  expect(header.textContent).toContain('Preview');
  fireEvent.click(view.getByText('Retry'));
  await waitFor(() => expect(view.container.querySelector('.session-detail--pending')).toBeNull());
  expect(view.container.querySelector('.session-detail__header')).toBe(header);
  const stale = Promise.withResolvers();
  global.fetch.mockReturnValueOnce(stale.promise).mockResolvedValueOnce({ ok: true,
    json: async () => ({ sessionId: ID, summary: { voiceMemos: [{ transcript: 'Latest' }] } }) });
  const refresh = () => act(() => { window.dispatchEvent(new CustomEvent(SESSION_SAVED_EVENT, { detail: { sessionId: ID } })); });
  refresh();
  refresh();
  await view.findByText('Latest');
  await act(async () => stale.resolve({ ok: false, status: 503 }));
  expect(view.queryByText(/Couldn’t refresh/)).toBeNull();
  expect(view.getByText('Latest')).toBeTruthy();
});

it.each(['delete', 'refetch'])('does not close a new pane after the old %s completes', async step => {
  const held = Promise.withResolvers();
  const next = '20260601080000';
  global.fetch.mockImplementation(async (url, options) => {
    if (options?.method === 'DELETE') return step === 'delete' ? held.promise : { ok: true };
    return { ok: true, json: async () => ({ sessionId: url.split('/').pop() }) };
  });
  if (step === 'refetch') refetch.mockReturnValueOnce(held.promise);
  const view = render(<FitnessSessionDetailWidget sessionId={ID} />);
  fireEvent.click(await view.findByLabelText('Delete session'));
  fireEvent.click(view.getByLabelText('Confirm delete'));
  expect(global.fetch).toHaveBeenCalledWith('/api/v1/fitness/sessions/' + ID, { method: 'DELETE' });
  if (step === 'refetch') await waitFor(() => expect(refetch).toHaveBeenCalledWith('sessions'));
  view.rerender(<FitnessSessionDetailWidget sessionId={next} />);
  await view.findByText('Mon, Jun 1');
  await act(async () => held.resolve({ ok: true }));
  expect(restore).not.toHaveBeenCalled();
  expect(view.getByText('Mon, Jun 1')).toBeTruthy();
});

it('retains a confirmed empty session and Close through a failed refresh and retry', async () => {
  const retry = Promise.withResolvers();
  global.fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ session: null }) })
    .mockResolvedValueOnce({ ok: false, status: 503 })
    .mockReturnValueOnce(retry.promise);
  const view = render(<FitnessSessionDetailWidget sessionId={ID} />);
  const empty = await view.findByText('Session unavailable');
  const close = view.getByTitle('Close');
  act(() => { window.dispatchEvent(new CustomEvent(SESSION_SAVED_EVENT, { detail: { sessionId: ID } })); });
  await view.findByText(/Couldn’t refresh/);
  expect(view.getByText('Session unavailable')).toBe(empty);
  fireEvent.click(view.getByRole('button', { name: 'Retry' }));
  expect(view.getByTitle('Close')).toBe(close);
  expect(view.getByText('Session unavailable')).toBe(empty);
  expect(view.container.querySelector('.ds-slot--loading')).toBeNull();
  await act(async () => retry.resolve({ ok: true, json: async () => ({ sessionId: ID }) }));
  expect(view.queryByText(/Couldn’t refresh|Session unavailable/)).toBeNull();
  expect(view.getByText('Thu, May 28')).toBeTruthy();
  expect(outcomes()).toEqual([['api', 'empty'], ['refresh', 'failed'], ['refresh', 'loaded']]);
});
