// Titles of a query are opened when their turn comes, and one may play nothing. Until 2026-12-30 a repeating queue
// where nothing played asked for ever, and Previous onto such a title came straight back.
import React, { createRef, useEffect, useRef } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const asked = [];
let dead = new Set();
vi.mock('./components/SinglePlayer.jsx', () => ({
  SinglePlayer: ({ contentId, onPlaysNothing, onResolvedMeta }) => {
    const tell = useRef(null);
    tell.current = { onPlaysNothing, onResolvedMeta };
    useEffect(() => {
      asked.push(contentId);
      if (asked.length > 40) throw new Error('it asks for ever');
      // The answer comes later, as from a server.
      void Promise.resolve().then(() => (dead.has(contentId)
        ? tell.current.onPlaysNothing?.()
        : tell.current.onResolvedMeta?.({ contentId, mediaUrl: '/v', mediaType: 'video' })));
    }, [contentId]);
    return <div data-testid="single-player" data-content-id={contentId} />;
  },
}));

let listed = [];
vi.mock('../../../../frontend/src/lib/api.mjs', () => ({
  DaysideAPI: vi.fn(async (path) => (String(path).startsWith('api/v1/queue/') ? { items: listed } : {})),
}));

import Player from './Player.jsx';

const titles = (...names) => names.map((name) => ({ contentId: `shelf:${name}`, title: name, unopened: true }));
const shown = () => screen.queryByTestId('single-player')?.dataset.contentId;
async function start(queue, { continuous = false } = {}) {
  const ref = createRef();
  const events = [];
  const completed = vi.fn();
  const clear = vi.fn();
  const items = titles(...queue);
  listed = items;
  render(<Player ref={ref} queue={continuous ? { contentId: 'query:shelf', continuous: true } : items} clear={clear}
    onPlaybackCompleted={completed} onResilienceEvent={(event) => events.push(event)} />);
  await waitFor(() => expect(asked.length).toBeGreaterThan(0));
  await act(async () => {});
  return { ref, events, completed, clear, held: () => events.filter(({ kind }) => kind === 'resilience-held') };
}

beforeEach(() => { asked.length = 0; dead = new Set(); });
afterEach(cleanup);

it('goes on to the next, and does not take the title for one that was watched', async () => {
  dead = new Set(['shelf:a', 'shelf:b']);
  const { completed, held } = await start(['a', 'b', 'c']);
  await waitFor(() => expect(shown()).toBe('shelf:c'));
  expect(asked).toEqual(['shelf:a', 'shelf:b', 'shelf:c']);
  expect(completed).not.toHaveBeenCalled();
  expect(held()).toEqual([]);
});

it('a queue that repeats and where nothing plays is asked once round, and then held', async () => {
  dead = new Set(['shelf:a', 'shelf:b', 'shelf:c']);
  const { held, clear, ref } = await start(['a', 'b', 'c'], { continuous: true });
  await waitFor(() => expect(held()).toHaveLength(1));
  expect(asked).toEqual(['shelf:a', 'shelf:b', 'shelf:c']);
  expect(held()[0]).toMatchObject({ reason: 'plays-nothing' });
  expect(clear).not.toHaveBeenCalled();
  expect(ref.current.getProblem()).toMatchObject({ kind: 'waiting', reason: 'plays-nothing' });
});

it('a queue that does not repeat ends after its last title', async () => {
  dead = new Set(['shelf:a', 'shelf:b']);
  const { held, clear } = await start(['a', 'b']);
  await waitFor(() => expect(clear).toHaveBeenCalled());
  expect(asked).toEqual(['shelf:a', 'shelf:b']);
  expect(held()).toEqual([]);
});

it('Previous onto such a title goes further back', async () => {
  const { ref } = await start(['a', 'b', 'c']);
  act(() => { ref.current.advance(2); });
  await waitFor(() => expect(shown()).toBe('shelf:c'));
  dead = new Set(['shelf:b']);
  act(() => { ref.current.advance(-1); });
  await waitFor(() => expect(shown()).toBe('shelf:a'));
});
