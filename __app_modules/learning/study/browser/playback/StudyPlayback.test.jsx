import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StudyPlayback, StudyMediaActions, playInput } from './StudyPlayback.jsx';

vi.mock('@/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
const local = vi.hoisted(() => ({
  queue: { playNow: vi.fn() }, snapshot: null,
  transport: { stop: vi.fn(), play: vi.fn(), pause: vi.fn(), seekAbs: vi.fn() },
}));
vi.mock('../../../../media/media-library/browser/embedded.mjs', () => ({
  MediaPlaybackProvider: ({ children }) => children,
  useSessionController: () => local,
  usePlayerHost: vi.fn(),
  usePlaybackPosition: () => ({ seconds: 78 }),
  EmbeddedPlaybackStatus: ({ target }) => <span>{target}</span>,
  CastButton: ({ item, onAction }) => <button onClick={() => onAction({ targetIds: ['Screen'], mode: 'transfer' })}>{item.contentId}</button>,
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  local.snapshot = null;
});
const edition = { version: 'nirv', storageKey: 'readalong:study/1', duration: 312, playhead: 78 };
const chapter = { uid: 'u1', title: 'Matthew 1' };
const input = playInput('family', chapter, edition);
const scope = { owner: 'demo', household: 'home' };

it('retains the list, edition and resume point', () => {
  expect(input).toMatchObject({ listId: 'family', contentId: edition.storageKey, seconds: 78, resume: false });
  expect(playInput('course', { ...chapter, contentId: 'plex:2', actions: ['watch'], seconds: 78 }))
    .toMatchObject({ mediaType: 'video', seconds: 78, listId: 'course', contentId: 'plex:2' });
});

it('keeps one transport and delegates stopping on acknowledgement to the Media picker', () => {
  local.snapshot = { currentItem: input, state: 'playing' };
  render(<StudyPlayback scope={scope}>
    <StudyMediaActions input={input} />
    <StudyMediaActions input={input} />
  </StudyPlayback>);
  fireEvent.click(screen.getAllByText(edition.storageKey)[0]);
  expect(screen.getByText('Screen')).toBeTruthy();
  expect(local.transport.stop).not.toHaveBeenCalled();
  expect(screen.getAllByRole('button', { name: 'Stop' })).toHaveLength(1);
  fireEvent.change(screen.getByRole('slider'), { target: { value: '84' } });
  expect(local.transport.seekAbs).toHaveBeenCalledWith(84);
  fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
  expect(local.transport.pause).toHaveBeenCalledOnce();
});

it('offers explicit local playback after a blocked window', async () => {
  vi.spyOn(window, 'open').mockReturnValue(null);
  render(<StudyPlayback scope={scope}><StudyMediaActions input={input} target="popup" /></StudyPlayback>);
  fireEvent.click(screen.getByText('Listen'));
  const fallback = await screen.findByText('Play here');
  expect(local.queue.playNow).not.toHaveBeenCalled();
  fireEvent.click(fallback);
  expect(local.queue.playNow).toHaveBeenCalledWith(input, { clearRest: true });
});

it('starts the resolved edition once in the child and acknowledges playback', async () => {
  const { StudyPlayerWindow } = await import('./StudyPlayerWindow.jsx');
  const { DaysideAPI } = await import('@/lib/api.mjs');
  const { act, waitFor } = await import('@testing-library/react');
  const opener = { postMessage: vi.fn() };
  const original = window.opener;
  Object.defineProperty(window, 'opener', { value: opener, configurable: true });
  local.controller = { queue: local.queue, getSnapshot: () => local.snapshot };
  try {
    DaysideAPI.mockResolvedValue({ items: [{ ...chapter, editions: [{ ...edition, playable: true }] }] });
    const view = render(<StudyPlayerWindow scope={scope} />);
    const send = (type, selection) => act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        origin: window.location.origin, source: opener, data: { type, id: 'one', selection },
      }));
    });
    send('study:resolve', input);
    await waitFor(() => expect(opener.postMessage).toHaveBeenCalledWith(
      { type: 'study:ready', scope, id: 'one' }, window.location.origin,
    ));
    expect(DaysideAPI).toHaveBeenCalledWith('/api/v1/content/study/watchlists/family?medium=listen',
      {}, 'GET', expect.objectContaining({ signal: expect.anything() }));
    expect(local.queue.playNow).not.toHaveBeenCalled();
    send('study:start');
    send('study:start');
    expect(local.queue.playNow).toHaveBeenCalledOnce();
    expect(local.queue.playNow).toHaveBeenCalledWith(input, { clearRest: true });
    local.snapshot = { currentItem: input, state: 'playing' };
    view.rerender(<StudyPlayerWindow scope={scope} />);
    expect(opener.postMessage).toHaveBeenLastCalledWith(
      { type: 'study:started', scope, id: 'one' }, window.location.origin,
    );
  } finally {
    Object.defineProperty(window, 'opener', { value: original, configurable: true });
    delete local.controller;
  }
});
