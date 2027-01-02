import React from 'react';
import { it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueuePanel } from "./QueuePanel.jsx";
import { LocalSessionContext } from "../session/LocalSessionContext.js";
import { createLocalSessionController } from "../session/LocalSessionController.js";
import { DispatchProvider } from "../cast/DispatchProvider.jsx";
import { DispatchProgressTray } from "../cast/DispatchProgressTray.jsx";
import { FleetContext } from "../fleet/FleetProvider.jsx";
import { createFleetStore } from "../fleet/fleetStore.js";
import { PeekContext } from "../peek/PeekContext.js";
import { NavContext } from "./navContext.js";

vi.mock("./NavProvider.jsx", () => ({ useNav: () => ({ push: vi.fn() }) }));
vi.mock("../household/PlayedEarlier.jsx", async () => {
  const { useState } = await import('react');
  return {
    PlayedEarlier: ({ screenId }) => {
      const [mountedFor] = useState(screenId);
      if (!screenId.startsWith('tv-')) return null;
      return <span data-testid="played-history-owner">{mountedFor}</span>;
    },
  };
});
vi.mock("../net/ws.js", () => ({ subscribeTopic: () => () => {}, parseDeviceTopic: () => null }));

it('resets played-history local state when QueuePanel changes remote screen owner', () => {
  const snapshots = {
    'tv-a': { state: 'ready', currentItem: { contentId: 'track:one' }, queue: { items: [] }, config: {} },
    'tv-b': { state: 'ready', currentItem: { contentId: 'track:one' }, queue: { items: [] }, config: {} },
  };
  const controllers = Object.fromEntries(Object.entries(snapshots).map(([id, snapshot]) => [id, {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    queue: {},
    config: {},
  }]));
  const peek = { getController: id => controllers[id] };
  const view = render(
    <MantineProvider>
      <PeekContext.Provider value={peek}>
        <FleetContext.Provider value={{ store: createFleetStore(), devices: [] }}>
          <DispatchProvider><QueuePanel target={{ deviceId: 'tv-a' }} /></DispatchProvider>
        </FleetContext.Provider>
      </PeekContext.Provider>
    </MantineProvider>,
  );
  expect(screen.getByTestId('played-history-owner')).toHaveTextContent('tv-a');
  view.rerender(
    <MantineProvider>
      <PeekContext.Provider value={peek}>
        <FleetContext.Provider value={{ store: createFleetStore(), devices: [] }}>
          <DispatchProvider><QueuePanel target={{ deviceId: 'tv-b' }} /></DispatchProvider>
        </FleetContext.Provider>
      </PeekContext.Provider>
    </MantineProvider>,
  );
  expect(screen.getByTestId('played-history-owner')).toHaveTextContent('tv-b');
});

it('removes a queue entry, reports it through the outcome tray, and restores it through ordinary Undo', async () => {
  const controller = createLocalSessionController({ clientId: 'queue-test' });
  controller.queue.playNow({ contentId: 'two-first', title: 'Two', format: 'video' });
  controller.queue.add({ contentId: 'two-second', title: 'Two', format: 'video' });
  const secondId = controller.getSnapshot().queue.items[1].queueItemId;
  render(
    <MantineProvider>
      <LocalSessionContext.Provider value={{ controller }}>
        <FleetContext.Provider value={{ store: createFleetStore(), devices: [] }}>
          <DispatchProvider><QueuePanel /><DispatchProgressTray /></DispatchProvider>
        </FleetContext.Provider>
      </LocalSessionContext.Provider>
    </MantineProvider>,
  );
  // A row's edits are in its ⋯ (the row itself opens the info view).
  fireEvent.click(screen.getByRole('button', { name: 'More for item 2, Two' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Remove from queue: item 2, Two' }));
  expect(controller.getSnapshot().queue.items).toHaveLength(1);
  expect(await screen.findByTestId('dispatch-tray')).toHaveTextContent('Removed Two from the queue here');
  fireEvent.click(await screen.findByTestId('item-action-undo'));
  await waitFor(() => expect(controller.getSnapshot().queue.items[1].queueItemId).toBe(secondId));
});

it('marks items "keep similar playing" added, and shows the end-of-queue choice at the bottom (STEER.13a)', async () => {
  const controller = createLocalSessionController({ clientId: 'queue-auto', sessionControls: { storage: null } });
  controller.queue.playNow({ contentId: 'one', title: 'One', format: 'audio' });
  controller.queue.add({ contentId: 'auto', title: 'Auto', format: 'audio', addedBy: 'auto-continue' });
  const [first, auto] = controller.getSnapshot().queue.items;
  render(
    <MantineProvider>
      <LocalSessionContext.Provider value={{ controller }}>
        <FleetContext.Provider value={{ store: createFleetStore(), devices: [] }}>
          <DispatchProvider><QueuePanel /></DispatchProvider>
        </FleetContext.Provider>
      </LocalSessionContext.Provider>
    </MantineProvider>,
  );
  expect(screen.getByTestId(`queue-auto-${auto.queueItemId}`)).toHaveTextContent('added automatically');
  expect(screen.queryByTestId(`queue-auto-${first.queueItemId}`)).toBeNull();
  const choice = screen.getByTestId('queue-end-choice');
  expect(screen.getByTestId('queue-panel').lastElementChild).toBe(choice);
  expect(screen.getByTestId('queue-end-stop').querySelector('input').checked).toBe(true);
});

it('shows no queue for a live channel (no Shuffle, Repeat or Clear), but keeps a live item that has a real queue behind it (STEER.7a/AC4)', () => {
  const live = createLocalSessionController({ clientId: 'queue-live' });
  live.queue.playNow({ contentId: 'live:news', title: 'News channel', format: 'video', isLive: true });
  const mount = (controller) => render(
    <MantineProvider>
      <LocalSessionContext.Provider value={{ controller }}>
        <FleetContext.Provider value={{ store: createFleetStore(), devices: [] }}>
          <DispatchProvider><QueuePanel /></DispatchProvider>
        </FleetContext.Provider>
      </LocalSessionContext.Provider>
    </MantineProvider>,
  );
  const first = mount(live);
  expect(live.getSnapshot().currentItem.isLive).toBe(true);
  expect(screen.queryByTestId('queue-panel')).toBeNull();
  expect(screen.queryByTestId('queue-shuffle')).toBeNull();
  expect(screen.queryByTestId('queue-clear')).toBeNull();
  first.unmount();
  live.queue.add({ contentId: 'two', title: 'Two', format: 'video' });
  mount(live);
  expect(screen.getByTestId('queue-panel')).toBeInTheDocument();
});

it('the whole play order: what played folds into "3 played", the current row reads Now, the next five, then More', () => {
  const items = Array.from({ length: 12 }, (_, i) => ({ queueItemId: `q${i}`, contentId: `c${i}`, title: `Song ${i}` }));
  const snapshot = { state: 'playing', currentItem: { contentId: 'c3' }, queue: { items, currentIndex: 3 }, config: {} };
  const controller = { getSnapshot: () => snapshot, subscribe: () => () => {}, queue: {}, config: {} };
  render(
    <MantineProvider>
      <PeekContext.Provider value={{ getController: () => controller }}>
        <FleetContext.Provider value={{ store: createFleetStore(), devices: [] }}>
          <DispatchProvider><QueuePanel target={{ deviceId: 'tv-a' }} /></DispatchProvider>
        </FleetContext.Provider>
      </PeekContext.Provider>
    </MantineProvider>,
  );
  const shown = () => screen.getAllByTestId(/^queue-item-q/).map((el) => el.dataset.testid.replace('queue-item-', ''));
  expect(shown()).toEqual(['q3', 'q4', 'q5', 'q6', 'q7', 'q8']);
  expect(screen.getByTestId('queue-item-q3')).toHaveAttribute('aria-current', 'true');
  expect(screen.getByTestId('queue-item-q3')).toHaveTextContent('Now');
  // Earlier items are not lost: one row says how many, and opens in place, in order.
  expect(screen.getByTestId('queue-earlier')).toHaveTextContent('3 played');
  fireEvent.click(screen.getByTestId('queue-earlier'));
  expect(screen.getByTestId('queue-earlier')).toHaveAttribute('aria-expanded', 'true');
  expect(shown()).toEqual(['q0', 'q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7', 'q8']);
  expect(screen.getByTestId('queue-more')).toHaveTextContent('More (3)');
  fireEvent.click(screen.getByTestId('queue-more'));
  expect(shown()).toEqual(items.map((it) => it.queueItemId));
});

it('a row opens its info view; its ⋯ holds Play Now and the edits from the one menu table', () => {
  const push = vi.fn();
  const items = Array.from({ length: 3 }, (_, i) => ({ queueItemId: `q${i}`, contentId: `c${i}`, title: `Song ${i}`, duration: 65 + i }));
  const snapshot = { state: 'playing', currentItem: { contentId: 'c0' }, queue: { items, currentIndex: 0 }, config: {} };
  const jump = vi.fn();
  const controller = { getSnapshot: () => snapshot, subscribe: () => () => {}, queue: { jump }, config: {} };
  render(
    <MantineProvider>
      <NavContext.Provider value={{ push }}>
        <PeekContext.Provider value={{ getController: () => controller }}>
          <FleetContext.Provider value={{ store: createFleetStore(), devices: [] }}>
            <DispatchProvider><QueuePanel target={{ deviceId: 'tv-a' }} /></DispatchProvider>
          </FleetContext.Provider>
        </PeekContext.Provider>
      </NavContext.Provider>
    </MantineProvider>,
  );
  // A waiting row shows its length; the current one says Now instead.
  expect(screen.getByTestId('queue-length-q1')).toHaveTextContent('1:06');
  expect(screen.queryByTestId('queue-length-q0')).toBeNull();
  expect(screen.getByRole('heading', { name: 'Queue' })).toBeInTheDocument();
  fireEvent.click(screen.getByTestId('queue-open-q1'));
  expect(push).toHaveBeenCalledWith('item', { contentId: 'c1' });
  fireEvent.click(screen.getByTestId('queue-menu-q1'));
  expect(screen.getAllByRole('menuitem').map((el) => el.textContent)).toEqual(['Play Now', 'Move up', 'Move down', 'Remove from queue', 'Open in a new window', 'Open detail']);
  fireEvent.click(screen.getByTestId('queue-jump-q1'));
  expect(jump).toHaveBeenCalledWith('q1');
});

const mountRemote = (snapshot, config = {}) => {
  const controller = { getSnapshot: () => snapshot, subscribe: () => () => {}, queue: {}, config };
  return render(
    <MantineProvider>
      <PeekContext.Provider value={{ getController: () => controller }}>
        <FleetContext.Provider value={{ store: createFleetStore(), devices: [] }}>
          <DispatchProvider><QueuePanel target={{ deviceId: 'tv-a' }} /></DispatchProvider>
        </FleetContext.Provider>
      </PeekContext.Provider>
    </MantineProvider>,
  );
};

it('a queue of only what plays now lists nothing: no count, no row, no Shuffle/Clear; Repeat, the end choice and history stay (peek UX 2026-11-27)', () => {
  const only = { queueItemId: 'q1', contentId: 'plex:purgatory', title: 'Purgatory' };
  mountRemote({ state: 'playing', currentItem: { contentId: 'plex:purgatory', title: 'Purgatory' }, queue: { items: [only], currentIndex: 0 }, config: {} });
  expect(screen.getByTestId('queue-panel')).toBeInTheDocument();
  expect(screen.queryByTestId('queue-item-q1')).toBeNull();
  expect(screen.queryByText('1 item')).toBeNull();
  expect(screen.queryByTestId('queue-now')).toBeNull();
  expect(screen.queryByTestId('queue-shuffle')).toBeNull();
  expect(screen.queryByTestId('queue-clear')).toBeNull();
  expect(screen.getByTestId('queue-end-choice')).toBeInTheDocument();
  expect(screen.getByTestId('played-history-owner')).toHaveTextContent('tv-a');
});

it.each([
  ['its own one-item queue', { items: [{ queueItemId: 'q1', contentId: 'plex:clip', title: 'Clip' }], currentIndex: 0 }],
  ['an empty queue', { items: [], currentIndex: -1 }],
])('one item playing alone with %s can be repeated, and turned off again', (_name, queue) => {
  for (const [reported, pressed, asked] of [['off', 'false', 'one'], ['one', 'true', 'off'], ['all', 'true', 'off']]) {
    const setRepeat = vi.fn();
    const view = mountRemote({ state: 'playing', currentItem: { contentId: 'plex:clip', title: 'Clip' }, queue, config: { repeat: reported } }, { setRepeat });
    const button = screen.getByRole('button', { name: 'Repeat this' });
    expect(button).toHaveAttribute('aria-pressed', pressed);
    // Repeating, it never ends: no choice of what happens then.
    expect(Boolean(screen.queryByTestId('queue-end-choice'))).toBe(reported === 'off');
    fireEvent.click(button);
    expect(setRepeat).toHaveBeenCalledWith(asked);
    view.unmount();
  }
});

it('offers no repeat for one item on a speaker that locks it, nor on a screen with nothing playing', () => {
  const locked = mountRemote({ state: 'playing', currentItem: { contentId: 'plex:clip' }, queue: { items: [], currentIndex: -1 }, config: { locked: ['repeat'] } });
  expect(screen.queryByTestId('queue-repeat')).toBeNull();
  locked.unmount();
  mountRemote({ state: 'idle', currentItem: null, queue: { items: [], currentIndex: -1 }, config: {} });
  expect(screen.queryByTestId('queue-repeat')).toBeNull();
});

it('a one-item queue that is not playing yet still lists its item', () => {
  const only = { queueItemId: 'q1', contentId: 'plex:purgatory', title: 'Purgatory' };
  mountRemote({ state: 'ready', currentItem: null, queue: { items: [only], currentIndex: -1 }, config: {} });
  expect(screen.getByTestId('queue-item-q1')).toBeInTheDocument();
});

it('two items list both, the current one reading Now', () => {
  const items = [{ queueItemId: 'q1', contentId: 'c1', title: 'One' }, { queueItemId: 'q2', contentId: 'c2', title: 'Two' }];
  mountRemote({ state: 'playing', currentItem: { contentId: 'c1' }, queue: { items, currentIndex: 0 }, config: {} });
  expect(screen.getByTestId('queue-item-q1')).toHaveTextContent('Now');
  expect(screen.getByTestId('queue-item-q2')).toBeInTheDocument();
});

it('a snapshot that locks shuffle, repeat and queue edits offers none of them (a playback-hub speaker)', async () => {
  const snapshot = {
    state: 'playing',
    currentItem: { contentId: 'plex:2', queueItemId: 'b', title: 'Song B' },
    queue: { items: [
      { queueItemId: 'a', contentId: 'plex:1', title: 'Song A' },
      { queueItemId: 'b', contentId: 'plex:2', title: 'Song B' },
      { queueItemId: 'c', contentId: 'plex:3', title: 'Song C' },
    ], currentIndex: 1 },
    config: { shuffle: false, repeat: 'off', locked: ['shuffle', 'repeat', 'queueEdit', 'rate', 'subtitles', 'input'] },
  };
  const controller = { getSnapshot: () => snapshot, subscribe: () => () => {}, queue: { jump: vi.fn() }, config: {} };
  render(
    <MantineProvider>
      <PeekContext.Provider value={{ getController: () => controller }}>
        <FleetContext.Provider value={{ store: createFleetStore(), devices: [] }}>
          <DispatchProvider><QueuePanel target={{ deviceId: 'speaker-grey' }} showPlayedEarlier={false} /></DispatchProvider>
        </FleetContext.Provider>
      </PeekContext.Provider>
    </MantineProvider>,
  );
  expect(screen.queryByTestId('queue-shuffle')).toBeNull();
  expect(screen.queryByTestId('queue-repeat')).toBeNull();
  expect(screen.queryByTestId('queue-clear')).toBeNull();
  fireEvent.click(screen.getByTestId('queue-menu-c'));
  await waitFor(() => expect(screen.getByTestId('queue-jump-c')).toBeInTheDocument());
  expect(screen.queryByTestId('queue-remove-c')).toBeNull();
  expect(screen.queryByTestId('queue-moveup-c')).toBeNull();
});

it('a row carries its whole title, and one without a title never shows its id', () => {
  const long = 'The Remarkably Long and Winding Chronicle of the Lighthouse Keepers of the Northern Shores';
  mountRemote({ state: 'playing', currentItem: { contentId: 'plex:1', queueItemId: 'a', title: 'Song A' },
    queue: { items: [
      { queueItemId: 'a', contentId: 'plex:1', title: 'Song A' },
      { queueItemId: 'b', contentId: 'plex:2', title: long },
      { queueItemId: 'c', contentId: 'plex:3', title: 'plex:3', type: 'movie' },
    ], currentIndex: 0 }, config: {} });
  expect(screen.getByText(long)).toHaveAttribute('title', long);
  expect(screen.getByTestId('queue-open-c')).toHaveTextContent('Untitled');
  expect(screen.queryByText('plex:3')).toBeNull();
});

it('a row whose title is still being read is drawn as loading, not as untitled', () => {
  mountRemote({ state: 'ready', currentItem: null,
    queue: { items: [{ queueItemId: 'c', contentId: 'plex:3', title: 'plex:3', naming: true }], currentIndex: -1 }, config: {} });
  const row = screen.getByTestId('queue-open-c');
  expect(row).toHaveTextContent(/^\u200b?$/);
  expect(row.querySelector('.ds-skeleton-line')).not.toBeNull();
  expect(row).toHaveAccessibleName('Open item 1, its name is being read');
});
