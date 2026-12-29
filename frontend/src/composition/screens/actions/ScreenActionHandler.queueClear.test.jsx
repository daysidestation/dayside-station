// A remote's queue edits on a screen (`POST /device/:id/session/queue/:op` ->
// `queue` command -> `media:queue-op`). Clear and Remove go through the
// screen's item-action owner, the same owner a reorder uses, so they change
// the held queue (and its revision) whether the playback owner is playing or
// stopped. An op the screen cannot apply is answered as a failure, never as
// applied.
import { render, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { getActionBus, resetActionBus } from '../../../../../__capabilities/screen-host/browser/input/ActionBus.js';
import { ScreenOverlayProvider } from '../../../../../__capabilities/screen-host/browser/overlays/ScreenOverlayProvider.jsx';
import { ScreenActionHandler } from './ScreenActionHandler.jsx';
import { SessionSourceProvider } from '../../../../../__capabilities/playback/browser/sessions/SessionSourceContext.jsx';
import { __resetPlayerQueueOpRegistryForTests } from '../../../../../__capabilities/playback/browser/player/lib/queueOpRegistry.js';
import { savePersistedSession, loadPersistedSession } from '../../../../../__capabilities/screen-host/browser/session/sessionPersistence.js';

vi.mock("../../../../../__app_modules/media/media-library/browser/menu.mjs", () => ({ default: () => <div data-testid="menu-stack" /> }));
vi.mock('../../../../../__capabilities/playback/browser/player/Player.jsx', () => ({
  default: React.forwardRef(function MockPlayer(_props, ref) { return <div ref={ref} data-testid="player">Player</div>; }),
}));

const ITEMS = Array.from({ length: 317 }, (_, i) => ({ contentId: `plex:${i + 1}`, queueItemId: `q${i + 1}`, format: 'video' }));

// A playback owner that was stopped: it stays mounted and keeps its queue
// (Stop retains the queue), reports `ready` with no current item, and every
// queue write bumps its queue revision the way the Player's owner does.
function stoppedOwner({ state = 'ready', currentItem = null } = {}) {
  let queueRevision = 2;
  let snapshot = {
    sessionId: 's', state, currentItem, position: 0,
    queue: { items: structuredClone(ITEMS), currentIndex: 0, upNextCount: 0, executionOrder: ITEMS.map((it) => it.queueItemId) },
    config: { shuffle: false, repeat: 'off', shader: null, volume: 50, playbackRate: 1 },
    meta: { ownerId: 'tv', updatedAt: 'x' },
  };
  const identity = () => ({ ownerInstanceId: 'stopped-player', playbackRevision: 1, queueRevision, stopRevision: 1 });
  const withIdentity = () => ({ ...structuredClone(snapshot), meta: { ...snapshot.meta, playbackOwner: identity() } });
  return {
    ownerId: 'tv',
    getActionOwner: identity,
    getBareSnapshot: withIdentity,
    getSnapshot: withIdentity,
    capture: () => ({ snapshot: withIdentity(), identity: identity() }),
    applyQueue: vi.fn((queue) => { queueRevision += 1; snapshot = { ...snapshot, queue: structuredClone(queue) }; return { ok: true }; }),
    // The real owner commits what it adopts, so the queue is readable afterwards.
    adopt: vi.fn((adopted) => { queueRevision += 1; snapshot = { ...snapshot, ...structuredClone(adopted) }; return { ok: true }; }),
    get queueRevision() { return queueRevision; },
  };
}

// Nothing mounted: the registry session source's idle shape.
function idleSource() {
  const snapshot = {
    sessionId: 's', state: 'idle', currentItem: null, position: 0,
    queue: { items: [], currentIndex: -1, upNextCount: 0 },
    config: { shuffle: false, repeat: 'off', shader: null, volume: 50, playbackRate: 1 },
    meta: { ownerId: 'tv', updatedAt: 'x' },
  };
  return {
    ownerId: 'tv',
    getActionOwner: () => null,
    getBareSnapshot: () => structuredClone(snapshot),
    getSnapshot: () => structuredClone(snapshot),
    capture: () => ({ snapshot: structuredClone(snapshot), identity: null }),
    applyQueue: vi.fn(() => ({ ok: false, code: 'ITEM_ACTION_UNSUPPORTED' })),
    adopt: vi.fn(() => ({ ok: false, code: 'UNSUPPORTED' })),
  };
}

function setup(source) {
  const applied = vi.fn();
  const failed = vi.fn();
  getActionBus().subscribe('media:queue-op-applied', applied);
  getActionBus().subscribe('command-handler-error', failed);
  const view = render(
    <ScreenOverlayProvider>
      <SessionSourceProvider source={source}>
        <ScreenActionHandler />
      </SessionSourceProvider>
    </ScreenOverlayProvider>,
  );
  return { applied, failed, view };
}

describe('ScreenActionHandler — remote queue clear / remove', () => {
  beforeEach(() => { resetActionBus(); __resetPlayerQueueOpRegistryForTests(); window.localStorage.clear(); });

  it('clears the queue a stopped playback owner still holds, bumping its queue revision', async () => {
    const source = stoppedOwner();
    const { applied, failed, view } = setup(source);
    act(() => getActionBus().emit('media:queue-op', { op: 'clear', commandId: 'clear-1' }));
    await waitFor(() => expect(applied).toHaveBeenCalledWith(expect.objectContaining({ op: 'clear', commandId: 'clear-1', ok: true })));
    expect(failed).not.toHaveBeenCalled();
    expect(source.getBareSnapshot().queue.items).toHaveLength(0);
    expect(source.queueRevision).toBe(3);
    // A stopped screen is not woken: no Player is mounted to apply the clear.
    expect(view.queryByTestId('player')).toBeNull();
  });

  it('after a clear the power-cut record is dropped and a restore of the session finds nothing to re-adopt', async () => {
    // A paused session (restorable) so the record exists before the clear.
    const source = stoppedOwner({ state: 'paused', currentItem: { ...ITEMS[0] } });
    expect(savePersistedSession('tv', source.getBareSnapshot(), null)).toBe('saved');
    expect(loadPersistedSession('tv')?.snapshot?.queue?.items).toHaveLength(317);
    const { applied } = setup(source);
    act(() => getActionBus().emit('media:queue-op', { op: 'clear', commandId: 'clear-2' }));
    await waitFor(() => expect(applied).toHaveBeenCalled());
    // The host persists the owner's snapshot on every change (ScreenSessionControlsHost.writeFull).
    expect(savePersistedSession('tv', source.getBareSnapshot(), null)).toBe('cleared');
    expect(loadPersistedSession('tv')).toBeNull();
    const results = vi.fn();
    getActionBus().subscribe('media:restore-snapshot-result', results);
    act(() => getActionBus().emit('media:restore-snapshot', { snapshot: source.getBareSnapshot(), reason: 'power-restore', requestId: 'r1' }));
    await waitFor(() => expect(results).toHaveBeenCalledWith({ requestId: 'r1', ok: false, code: 'NOTHING_TO_RESTORE' }));
    expect(source.adopt).not.toHaveBeenCalled();
  });

  it('removes one queued item through the same owner', async () => {
    const source = stoppedOwner();
    const { applied } = setup(source);
    act(() => getActionBus().emit('media:queue-op', { op: 'remove', queueItemId: 'q5', commandId: 'remove-1' }));
    await waitFor(() => expect(applied).toHaveBeenCalledWith(expect.objectContaining({ op: 'remove', commandId: 'remove-1', ok: true })));
    const ids = source.getBareSnapshot().queue.items.map((it) => it.queueItemId);
    expect(ids).toHaveLength(316);
    expect(ids).not.toContain('q5');
  });

  it('removing the stopped (current) item shrinks the queue and bumps its revision, and nothing plays', async () => {
    const source = stoppedOwner();
    const { applied, view } = setup(source);
    act(() => getActionBus().emit('media:queue-op', { op: 'remove', queueItemId: 'q1', commandId: 'remove-current' }));
    await waitFor(() => expect(applied).toHaveBeenCalledWith(expect.objectContaining({ op: 'remove', commandId: 'remove-current', ok: true })));
    expect(source.adopt).not.toHaveBeenCalled();
    const queue = source.getBareSnapshot().queue;
    expect(queue.items).toHaveLength(316);
    expect(queue.items.map((it) => it.queueItemId)).not.toContain('q1');
    expect(queue.currentIndex).toBe(-1);
    expect(source.queueRevision).toBe(3);
    expect(view.queryByTestId('player')).toBeNull();
  });

  it('a clear on a screen with no playback owner and no queue is already done, and mounts nothing', async () => {
    const { applied, failed, view } = setup(idleSource());
    act(() => getActionBus().emit('media:queue-op', { op: 'clear', commandId: 'clear-idle' }));
    await waitFor(() => expect(applied).toHaveBeenCalledWith(expect.objectContaining({ op: 'clear', commandId: 'clear-idle', ok: true })));
    expect(failed).not.toHaveBeenCalled();
    expect(view.queryByTestId('player')).toBeNull();
  });

  it('a Jump starts the chosen row, even on a stopped screen', async () => {
    const source = stoppedOwner();
    const { applied, failed } = setup(source);
    act(() => getActionBus().emit('media:queue-op', { op: 'jump', queueItemId: 'q5', commandId: 'jump-1' }));
    await waitFor(() => expect(applied).toHaveBeenCalledWith(expect.objectContaining({ op: 'jump', commandId: 'jump-1', ok: true })));
    expect(failed).not.toHaveBeenCalled();
    expect(source.adopt).toHaveBeenCalledTimes(1);
    const [adopted, options] = source.adopt.mock.calls[0];
    expect(adopted.queue.items).toHaveLength(317);
    expect(adopted.queue.items[adopted.queue.currentIndex].queueItemId).toBe('q5');
    expect(options.autoplay).toBe(true);
  });

  it('a Jump to a row that is gone is refused, never acked', async () => {
    const { applied, failed } = setup(stoppedOwner());
    act(() => getActionBus().emit('media:queue-op', { op: 'jump', queueItemId: 'nope', commandId: 'jump-2' }));
    await waitFor(() => expect(failed).toHaveBeenCalledWith(expect.objectContaining({ commandId: 'jump-2', code: 'QUEUE_ITEM_NOT_FOUND' })));
    expect(applied).not.toHaveBeenCalled();
  });

  it('an Add up next puts the item right after the current one', async () => {
    const source = stoppedOwner({ state: 'paused', currentItem: { ...ITEMS[0] } });
    const { applied, failed } = setup(source);
    act(() => getActionBus().emit('media:queue-op', { op: 'add-up-next', contentId: 'plex:9000', commandId: 'upnext-1' }));
    await waitFor(() => expect(applied).toHaveBeenCalledWith(expect.objectContaining({ op: 'add-up-next', commandId: 'upnext-1', ok: true })));
    expect(failed).not.toHaveBeenCalled();
    const queue = source.getBareSnapshot().queue;
    expect(queue.items).toHaveLength(318);
    expect(queue.items[queue.currentIndex + 1].contentId).toBe('plex:9000');
  });

  it('a queue op the screen has no handler for is still answered as a failure, never as applied', async () => {
    const { applied, failed } = setup(stoppedOwner());
    act(() => getActionBus().emit('media:queue-op', { op: 'teleport', commandId: 'x-1' }));
    await waitFor(() => expect(failed).toHaveBeenCalledWith(expect.objectContaining({ commandId: 'x-1', code: 'QUEUE_OP_UNSUPPORTED' })));
    expect(applied).not.toHaveBeenCalled();
  });
});
