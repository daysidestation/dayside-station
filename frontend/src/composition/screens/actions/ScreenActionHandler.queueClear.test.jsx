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

vi.mock("../../../../../__app_modules/media/media/browser/menu.mjs", () => ({ default: () => <div data-testid="menu-stack" /> }));
vi.mock('../../../../../__capabilities/playback/browser/player/Player.jsx', () => ({
  default: React.forwardRef(function MockPlayer(_props, ref) { return <div ref={ref} data-testid="player">Player</div>; }),
}));

const ITEMS = Array.from({ length: 317 }, (_, i) => ({ contentId: `plex:${i + 1}`, queueItemId: `q${i + 1}`, format: 'video' }));

// A playback owner that was stopped: it stays mounted and keeps its queue
// (Stop retains the queue), reports `ready` with no current item, and every
// queue write bumps its queue revision the way the Player's owner does.
function stoppedOwner() {
  let queueRevision = 2;
  let snapshot = {
    sessionId: 's', state: 'ready', currentItem: null, position: 0,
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
    adopt: vi.fn(() => ({ ok: true })),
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
  beforeEach(() => { resetActionBus(); __resetPlayerQueueOpRegistryForTests(); });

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

  it('a cleared session has nothing left for a later restore to re-adopt', async () => {
    const source = stoppedOwner();
    const { applied } = setup(source);
    act(() => getActionBus().emit('media:queue-op', { op: 'clear', commandId: 'clear-2' }));
    await waitFor(() => expect(applied).toHaveBeenCalled());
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

  it('a clear on a screen with no playback owner and no queue is already done, and mounts nothing', async () => {
    const { applied, failed, view } = setup(idleSource());
    act(() => getActionBus().emit('media:queue-op', { op: 'clear', commandId: 'clear-idle' }));
    await waitFor(() => expect(applied).toHaveBeenCalledWith(expect.objectContaining({ op: 'clear', commandId: 'clear-idle', ok: true })));
    expect(failed).not.toHaveBeenCalled();
    expect(view.queryByTestId('player')).toBeNull();
  });

  it.each(['jump', 'add-up-next'])('answers a %s it cannot apply as a failure, never as applied', async (op) => {
    const { applied, failed } = setup(stoppedOwner());
    act(() => getActionBus().emit('media:queue-op', { op, queueItemId: 'q2', contentId: 'plex:9', commandId: `${op}-1` }));
    await waitFor(() => expect(failed).toHaveBeenCalledWith(expect.objectContaining({ commandId: `${op}-1`, code: 'QUEUE_OP_UNSUPPORTED' })));
    expect(applied).not.toHaveBeenCalled();
  });
});
