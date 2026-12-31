// A title of a query is opened when its turn comes. From then on the entry is that part, by its id: whoever reads,
// hands over, repeats or goes back in the queue means the part that played, not the one that is next by then.
import React, { createRef, useEffect } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const media = vi.hoisted(() => ({ mounts: [] }));
vi.mock('./lib/registry.js', async (original) => {
  function Renderer({ contentId: id }) {
    useEffect(() => { media.mounts.push(id); return () => { media.mounts.push('gone'); }; }, [id]);
    return <div data-testid="renderer" data-id={id} />;
  }
  return { ...(await original()), getRenderer: () => Renderer };
});

const paths = [];
let next = {};
let listed = [];
vi.mock('../../../../frontend/src/lib/api.mjs', () => ({
  DaysideAPI: vi.fn(async (path) => {
    paths.push(String(path));
    if (String(path).includes('api/v1/queue/')) return { items: listed };
    const id = decodeURIComponent(/api\/v1\/play\/([^?]+)/.exec(path)?.[1] ?? '');
    if (!id) return {};
    const part = next[id] ?? id;
    return { id: part, contentId: part, title: `Title of ${part}`, format: 'test_card', mediaType: 'test_card', mediaUrl: '/v', duration: 100 };
  }),
}));

import Player from './Player.jsx';

const title = (name) => ({ contentId: `shelf:${name}`, id: `shelf:${name}`, title: name, unopened: true });
const plays = () => paths.filter((path) => path.includes('/play/') && !path.includes('/play/log')).map((path) => decodeURIComponent(/play\/([^?]+)/.exec(path)[1]));
const shown = () => screen.queryByTestId('renderer')?.dataset.id;
const queued = (ref) => ref.current.getQueueSnapshot().items.map(({ contentId, openedFrom = null }) => [contentId, openedFrom]);

beforeEach(() => { paths.length = 0; media.mounts.length = 0; next = { 'shelf:a': 'shelf:a-3', 'shelf:b': 'shelf:b-1' }; listed = []; });
afterEach(cleanup);

async function start(props) {
  const ref = createRef();
  const onTitleOpened = vi.fn();
  const view = render(<Player ref={ref} onTitleOpened={onTitleOpened} clear={() => {}} {...props} />);
  await waitFor(() => expect(shown()).toBeTruthy());
  await act(async () => {});
  return { ref, onTitleOpened, ...view };
}

it('is asked for once, and mounted once', async () => {
  const { ref } = await start({ queue: [title('a'), title('b')] });
  expect(shown()).toBe('shelf:a-3');
  expect(plays()).toEqual(['shelf:a']);
  expect(media.mounts).toEqual(['shelf:a-3']);
  expect(queued(ref)).toEqual([['shelf:a-3', 'shelf:a'], ['shelf:b', null]]);
});

it('Previous plays the part that played, also when another one is next by now', async () => {
  const { ref } = await start({ queue: [title('a'), title('b')] });
  act(() => { ref.current.advance(1); });
  await waitFor(() => expect(shown()).toBe('shelf:b-1'));
  next['shelf:a'] = 'shelf:a-4';
  act(() => { ref.current.advance(-1); });
  await waitFor(() => expect(shown()).toBe('shelf:a-3'));
  expect(plays()).toEqual(['shelf:a', 'shelf:b', 'shelf:a-3']);
});

it('a change of quality asks for the same part', async () => {
  const props = { queue: [title('a')] };
  const { rerender, ref } = await start(props);
  next['shelf:a'] = 'shelf:a-4';
  rerender(<Player ref={ref} clear={() => {}} {...props} maxVideoBitrate={4000} />);
  await waitFor(() => expect(plays().length).toBeGreaterThan(1));
  expect(plays()).toEqual(['shelf:a', 'shelf:a-3']);
});

it('one title that is played for itself says what it was opened to, once, and asks for nothing more', async () => {
  const { onTitleOpened } = await start({ play: title('a') });
  expect(plays()).toEqual(['shelf:a']);
  expect(paths.filter((path) => path.includes('/queue/'))).toEqual([]);
  expect(onTitleOpened).toHaveBeenCalledTimes(1);
  expect(onTitleOpened).toHaveBeenCalledWith('shelf:a', expect.objectContaining({ contentId: 'shelf:a-3', openedFrom: 'shelf:a', title: 'Title of shelf:a-3' }));
  expect(media.mounts).toEqual(['shelf:a-3']);
});

it('a title that is its own part stays what it is', async () => {
  next = {};
  const { onTitleOpened } = await start({ play: title('a') });
  expect(onTitleOpened).toHaveBeenCalledWith('shelf:a', expect.not.objectContaining({ openedFrom: expect.anything() }));
  expect(plays()).toEqual(['shelf:a']);
});
