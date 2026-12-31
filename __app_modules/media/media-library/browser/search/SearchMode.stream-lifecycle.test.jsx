// Phone SearchMode with the real Content combobox transport lifecycle.
import React, { useState } from 'react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

vi.mock("../cast/useDispatch.js", () => ({ useDispatch: () => ({ dispatchToTarget: vi.fn(), dispatches: new Map(), retry: vi.fn() }) }));
vi.mock("../fleet/useFleetContext.js", () => ({ useFleetContext: () => ({ devices: [] }) }));
vi.mock("@/lib/ui/dismiss/useDismissLayer.js", () => ({ useDismissLayer: () => {} }));
vi.mock("../cast/DispatchTargetPicker.jsx", () => ({ DispatchTargetPicker: () => <div data-testid="picker-stub" /> }));
vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn() } }));
vi.mock("../logging/mediaLog.js", () => {
  const logger = new Proxy({}, { get: (target, key) => (target[key] ??= vi.fn()) });
  return { default: logger };
});
vi.mock("../../../../../frontend/src/lib/logging/Logger.js", () => {
  const getLogger = () => ({ child: () => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }) });
  return { default: getLogger, getLogger };
});
vi.mock("../../../../../frontend/src/lib/logging/singleton.js", () => ({ getChildLogger: () => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }) }));
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({
  normalizeImageUrl: (url) => url,
  DaysideAPI: vi.fn(async (path) => (path === 'api/v1/media/config'
    ? { searchScopes: [
      { key: 'all', label: 'All', params: 'capability=listable&scope=kids' },
      { key: 'family', label: 'Family', params: 'capability=listable&scope=family' },
    ] }
    : {})),
}));

class MockEventSource {
  constructor(url) { this.url = url; this.readyState = 0; MockEventSource.instances.push(this); }
  close() { this.readyState = 2; }
  simulateMessage(data) { this.onmessage?.({ data: JSON.stringify(data) }); }
  simulateError() { this.onerror?.(new Error('connection failed')); }
}
MockEventSource.instances = [];

import { createLocalSessionController } from "../session/LocalSessionController.js";
import { LocalSessionContext } from "../session/LocalSessionContext.js";
import { CastTargetProvider } from "../cast/CastTargetProvider.jsx";
import { NavProvider } from "../shell/NavProvider.jsx";
import { SearchProvider } from "./SearchProvider.jsx";
import { SearchMode } from "./SearchMode.jsx";

let controller;
function Harness() {
  const [open, setOpen] = useState(true);
  return (
    <MantineProvider><NavProvider><LocalSessionContext.Provider value={{ controller }}><CastTargetProvider><SearchProvider>
      {open && <SearchMode onClose={() => setOpen(false)} />}
    </SearchProvider></CastTargetProvider></LocalSessionContext.Provider></NavProvider></MantineProvider>
  );
}

async function issueSearch(text = 'arrival') {
  await screen.findByTestId('scope-chip-all');
  const input = await screen.findByTestId('search-mode-input');
  fireEvent.change(input, { target: { value: text } });
  await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));
}

beforeEach(() => {
  MockEventSource.instances = [];
  vi.stubGlobal('EventSource', MockEventSource);
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve({ sources: [], categories: [], providers: [] }) })));
  localStorage.clear();
  // Search opens with the last words: without this, a test's first stream can be for the words of the one before.
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  controller = createLocalSessionController({ clientId: 'search-mode-lifecycle', randomUuid: () => 'search-mode-session' });
});
afterEach(() => vi.unstubAllGlobals());

describe('SearchMode streaming lifecycle', () => {
  it.each([[401, 'Sign in to see search resultsSign in'], [403, 'This browser can’t see search results']])('a search refused with %i says so and has no Retry', async (status, words) => {
    render(<Harness />);
    await issueSearch();
    vi.stubGlobal('fetch', vi.fn(async () => ({ status })));
    const [stream] = MockEventSource.instances;
    stream.readyState = 2;
    await act(async () => { stream.simulateError(); });
    expect(screen.getByTestId('search-mode-stream-error')).toHaveTextContent(new RegExp(`^${words}$`));
    expect(screen.queryByTestId('search-mode-stream-retry')).toBeNull();
  });

  it('shows a global service failure and retry instead of the phone empty state', async () => {
    // Break caught: the phone consumer ignores streamError and claims no
    // matches after a transport failure.
    render(<Harness />);
    await issueSearch();
    act(() => { MockEventSource.instances[0].simulateError(); });

    expect(screen.getByTestId('search-mode-stream-error')).toHaveTextContent('Lost connection to the search service.');
    // The rows keep their room, unseen.
    expect(screen.getByTestId('search-mode-held').querySelectorAll('.ds-slot__held .result-row').length).toBeGreaterThan(1);
    expect(screen.queryByTestId('search-mode-empty')).toBeNull();
    fireEvent.click(screen.getByTestId('search-mode-stream-retry'));
    await waitFor(() => expect(MockEventSource.instances).toHaveLength(2));
    expect(MockEventSource.instances[1].url).toContain('capability=listable');
    expect(MockEventSource.instances[1].url).toContain('scope=kids');
  });

  it('keeps partial phone results and sends the source status retry to only that failed source', async () => {
    // Break caught: SearchMode's existing status callback feeds handleInput,
    // opening a whole-query retry that discards partial result ownership.
    render(<Harness />);
    await issueSearch();
    const primary = MockEventSource.instances[0];
    act(() => {
      primary.simulateMessage({ event: 'results', source: 'plex', items: [{ id: 'plex:arrival', title: 'Arrival', source: 'plex', type: 'movie' }], pending: ['abs'] });
      primary.simulateMessage({ event: 'source_error', source: 'abs', error: 'offline', pending: [] });
      primary.simulateMessage({ event: 'complete' });
    });

    expect(await screen.findByText('Arrival')).toBeInTheDocument();
    // All: no row per source, one quiet line after the results.
    expect(screen.queryByTestId('stream-status-retry-abs')).toBeNull();
    fireEvent.click(screen.getByTestId('search-failure-note-retry'));
    await waitFor(() => expect(MockEventSource.instances).toHaveLength(2));
    expect(MockEventSource.instances[1].url).toContain('source=abs');
    expect(MockEventSource.instances[1].url).toContain('scope=kids');
    expect(screen.getByText('Arrival')).toBeInTheDocument();
  });

  it('every cover is square from the first answer: a later source of another shape resizes none', async () => {
    render(<Harness />);
    await issueSearch();
    const stream = MockEventSource.instances[0];
    const row = (id, type, shape) => ({ id, title: `Arrival ${id}`, source: 'plex', type, thumbnail: `/${id}.jpg`, art: { url: `/${id}.jpg`, shape } });
    const frames = () => [...screen.getByTestId('search-mode-results').querySelectorAll('.art-frame')].map((el) => el.getAttribute('data-art-frame'));
    act(() => { stream.simulateMessage({ event: 'results', source: 'plex', items: [row('plex:1', 'movie', 'tall'), row('plex:2', 'movie', 'tall')], pending: ['abs'] }); });
    await screen.findByText('Arrival plex:1');
    expect(frames()).toEqual(['square', 'square']);
    act(() => {
      stream.simulateMessage({ event: 'results', source: 'abs', items: [row('plex:3', 'album', 'square')], pending: [] });
      stream.simulateMessage({ event: 'complete' });
    });
    await screen.findByText('Arrival plex:3');
    expect(frames()).toEqual(['square', 'square', 'square']);
  });

  it('shows what is found while the leading rows are awaited, then draws those first with the rest under headings', async () => {
    const film = { id: 'plex:f', title: 'Arrival', source: 'plex', type: 'movie', group: 'Movies', score: 2000 };
    const song = { id: 'plex:s', title: 'Arrival Song', source: 'plex', type: 'track', group: 'Songs', score: 1600 };
    const set = { id: 'plex:c', title: 'Arrivals', source: 'plex', type: 'collection', group: 'Collections and genres', score: 900, line: 'Movie collection · 9 films' };
    render(<Harness />);
    await issueSearch();
    const stream = MockEventSource.instances[0];
    act(() => {
      stream.simulateMessage({ event: 'pending', sources: ['plex', 'abs'], top: true });
      stream.simulateMessage({ event: 'results', source: 'plex', items: [film, song, set], pending: ['abs'] });
    });
    expect(await screen.findByText('Arrival')).toBeInTheDocument();
    expect(screen.getByText('Arrival Song')).toBeInTheDocument();
    expect(screen.queryByTestId('search-mode-loading')).toBeNull();
    expect(screen.queryByTestId('search-mode-section-heading')).toBeNull();

    act(() => stream.simulateMessage({ event: 'top', items: [set], groups: ['Songs', 'Movies'] }));
    const order = () => [...screen.getByTestId('search-mode-results').children].map((row) => row.textContent);
    await waitFor(() => expect(screen.getAllByTestId('search-mode-section-heading').map((h) => h.textContent)).toEqual(['Top results', 'Songs', 'Movies']));
    expect(order()[1]).toContain('Movie collection · 9 films');

    act(() => stream.simulateMessage({ event: 'results', source: 'abs', items: [{ ...film, id: 'abs:b', title: 'Arrival the Novel', source: 'abs', type: 'book', group: 'Books', score: 9000 }], pending: [] }));
    await waitFor(() => expect(screen.getAllByTestId('search-mode-section-heading').at(-1)).toHaveTextContent('Books'));
    expect(order()[1]).toContain('Arrivals');
  });

  it('what comes after a finger is on the list stands under the rows in sight, before Show all, with its heading', async () => {
    const row = (id, title) => ({ id: `plex:${id}`, title, source: 'plex', type: 'movie', group: 'Movies', score: 100 - id });
    render(<Harness />);
    await issueSearch();
    const stream = MockEventSource.instances[0];
    act(() => {
      stream.simulateMessage({ event: 'pending', sources: ['plex', 'abs'], top: true });
      stream.simulateMessage({ event: 'results', source: 'plex', items: Array.from({ length: 12 }, (_, i) => row(i + 1, `Arrival ${i + 1}`)), pending: ['abs'] });
    });
    const first = await screen.findByTestId('search-mode-result-plex:1');
    fireEvent.pointerDown(first, { pointerType: 'touch' });
    act(() => stream.simulateMessage({ event: 'top', items: [row(99, 'Arrival')], groups: ['Movies'] }));
    await screen.findByTestId('search-mode-result-plex:99');
    const drawn = [...screen.getByTestId('search-mode-results').children].map((el) => el.dataset.heldRow ?? el.textContent);
    expect(drawn.slice(7, 11)).toEqual(['plex:8', 'More results', 'plex:99', 'Show all 13']);
  });

  it('a source that failed with nothing found keeps the room of the results', async () => {
    render(<Harness />);
    await issueSearch();
    // The search asks a failed source once more by itself.
    for (const attempt of [0, 1]) {
      await waitFor(() => expect(MockEventSource.instances).toHaveLength(attempt + 1));
      const stream = MockEventSource.instances[attempt];
      act(() => {
        stream.simulateMessage({ event: 'pending', sources: ['plex'] });
        stream.simulateMessage({ event: 'source_error', source: 'plex', error: 'offline', pending: [] });
        stream.simulateMessage({ event: 'complete' });
      });
    }
    await waitFor(() => expect(screen.queryByTestId('search-mode-loading')).toBeNull());
    expect(screen.getByTestId('search-mode-held')).toBeInTheDocument();
    expect(screen.queryByTestId('search-mode-empty')).toBeNull();
  });

  it('keeps phone search visibly pending throughout text and scope debounce after revoking the old stream', async () => {
    // RED: unlike a dispatched SSE request, an intent waiting in the shared
    // debounce had no phone-visible pending state and fell through to empty.
    render(<Harness />);
    await screen.findByTestId('scope-chip-all');
    const input = await screen.findByTestId('search-mode-input');
    fireEvent.change(input, { target: { value: 'arrival' } });
    expect(screen.getByTestId('search-mode-loading')).toHaveTextContent('Searching…');
    // Addendum item 4: the pending list keeps its shape — skeleton rows.
    expect(screen.getAllByTestId('search-mode-skeleton-row').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('search-mode-empty')).toBeNull();

    await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));
    const oldStream = MockEventSource.instances[0];
    act(() => oldStream.simulateMessage({
      event: 'results', source: 'plex', pending: [],
      items: [{ id: 'plex:arrival', title: 'Arrival', source: 'plex', type: 'movie' }],
    }));
    expect(await screen.findByText('Arrival')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('scope-chip-family'));
    await waitFor(() => expect(oldStream.readyState).toBe(2));
    expect(screen.getByTestId('search-mode-loading')).toHaveTextContent('Searching…');
    expect(screen.queryByText('Arrival')).toBeNull();
    expect(screen.queryByTestId('search-mode-empty')).toBeNull();
  });

  it('says nothing was found, naming the words and that it looked in the whole library', async () => {
    render(<Harness />);
    await issueSearch('kites');
    act(() => {
      MockEventSource.instances[0].simulateMessage({ event: 'results', source: 'plex', items: [], pending: [] });
      MockEventSource.instances[0].simulateMessage({ event: 'complete' });
    });
    expect(await screen.findByTestId('search-mode-empty')).toHaveTextContent('Nothing for “kites” in the library');
  });

  it('an empty picked scope stays in that scope until the person taps Search everything', async () => {
    // RED (2026-11-27): Books › Scripture settled empty and the hook streamed
    // an unscoped search on its own; unrelated results appeared under the chip.
    render(<Harness />);
    await screen.findByTestId('scope-chip-family');
    fireEvent.click(screen.getByTestId('scope-chip-family'));
    await issueSearch('nephi');
    act(() => {
      MockEventSource.instances[0].simulateMessage({ event: 'results', source: 'plex', items: [], pending: [] });
      MockEventSource.instances[0].simulateMessage({ event: 'complete' });
    });

    expect(await screen.findByTestId('search-mode-scope-empty')).toHaveTextContent('Nothing for “nephi” in Family');
    // 2026-12-02: the only other stream is the background lookup, shown apart
    // under its own heading; the scope's list is not widened.
    await waitFor(() => expect(MockEventSource.instances).toHaveLength(2));
    const background = MockEventSource.instances[1];
    expect(background.url).toContain('scope=kids');
    expect(screen.queryByTestId('search-mode-widening-notice')).toBeNull();

    fireEvent.click(screen.getByTestId('search-mode-widen'));
    await waitFor(() => expect(MockEventSource.instances).toHaveLength(3));
    expect(background.readyState).toBe(2);
    expect(MockEventSource.instances[2].url).toContain('scope=kids');
    expect(MockEventSource.instances[2].url).not.toContain('scope=family');
  });

  it('does not tell phone users a failed widened search found nothing anywhere', async () => {
    // RED: D5's terminal wording was rendered after the widened request
    // failed, contradicting the retryable global service error.
    render(<Harness />);
    await screen.findByTestId('scope-chip-family');
    fireEvent.click(screen.getByTestId('scope-chip-family'));
    await issueSearch();
    act(() => {
      MockEventSource.instances[0].simulateMessage({ event: 'results', source: 'plex', items: [], pending: [] });
      MockEventSource.instances[0].simulateMessage({ event: 'complete' });
    });
    // A picked scope never widens on its own (2026-11-27): the person asks.
    // The background lookup (2026-12-02) is instances[1]; the widen is next.
    fireEvent.click(await screen.findByTestId('search-mode-widen'));
    await waitFor(() => expect(MockEventSource.instances).toHaveLength(3));
    act(() => MockEventSource.instances[2].simulateError());

    expect(screen.getByTestId('search-mode-stream-error')).toBeInTheDocument();
    expect(screen.queryByTestId('search-mode-widening-notice')).toBeNull();
    expect(screen.queryByText(/nothing found anywhere else either/i)).toBeNull();
    expect(screen.queryByTestId('search-mode-empty')).toBeNull();
  });

  it('keeps a twice-failed widened source retry incomplete on phone', async () => {
    // RED: named failures after a clean scoped empty took the automatic retry
    // path, yet the phone still announced a successful empty catalog search.
    render(<Harness />);
    await screen.findByTestId('scope-chip-family');
    fireEvent.click(screen.getByTestId('scope-chip-family'));
    await issueSearch();
    act(() => {
      MockEventSource.instances[0].simulateMessage({ event: 'results', source: 'plex', items: [], pending: [] });
      MockEventSource.instances[0].simulateMessage({ event: 'complete' });
    });
    // A picked scope never widens on its own (2026-11-27): the person asks.
    // The background lookup (2026-12-02) is instances[1]; the widen is next.
    fireEvent.click(await screen.findByTestId('search-mode-widen'));
    await waitFor(() => expect(MockEventSource.instances).toHaveLength(3));
    act(() => {
      MockEventSource.instances[2].simulateMessage({ event: 'source_error', source: 'plex', error: 'offline', pending: [] });
      MockEventSource.instances[2].simulateMessage({ event: 'complete' });
    });
    await waitFor(() => expect(MockEventSource.instances).toHaveLength(4));
    expect(MockEventSource.instances[3].url).toContain('source=plex');
    act(() => {
      MockEventSource.instances[3].simulateMessage({ event: 'source_error', source: 'plex', error: 'offline', pending: [] });
      MockEventSource.instances[3].simulateMessage({ event: 'complete' });
    });

    expect(await screen.findByTestId('search-failure-note-retry')).toBeInTheDocument();
    expect(screen.getByTestId('search-mode-widening-notice'))
      .toHaveTextContent('Not in Family — From everything: results may be incomplete.');
    expect(screen.queryByText(/nothing found anywhere else either/i)).toBeNull();
    expect(screen.queryByTestId('search-mode-empty')).toBeNull();
  });
});
