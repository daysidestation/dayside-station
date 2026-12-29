/**
 * A phone's Clear / Remove on a screen whose playback owner is STOPPED (it keeps its queue): the ack is what the
 * edit did, on the wire, not that the command arrived. End to end over the real ActionBus and ack publisher.
 */
import { render, renderHook, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { wsService } from '../../../services/WebSocketService.js';
import { getActionBus, resetActionBus } from '../../../../../__capabilities/screen-host/browser/input/ActionBus.js';
import { ScreenOverlayProvider } from '../../../../../__capabilities/screen-host/browser/overlays/ScreenOverlayProvider.jsx';
import { useCommandAckPublisher } from '../../../../../__capabilities/screen-host/browser/publishers/useCommandAckPublisher.js';
import { SessionSourceProvider } from '../../../../../__capabilities/playback/browser/sessions/SessionSourceContext.jsx';
import { __resetPlayerQueueOpRegistryForTests } from '../../../../../__capabilities/playback/browser/player/lib/queueOpRegistry.js';
import { ScreenActionHandler } from './ScreenActionHandler.jsx';

vi.mock('../../../../../__app_modules/media/media-library/browser/menu.mjs', () => ({ default: () => <div data-testid="menu-stack" /> }));
vi.mock('../../../../../__capabilities/playback/browser/player/Player.jsx', () => ({
  default: React.forwardRef(function MockPlayer(_props, ref) { return <div ref={ref} data-testid="player">Player</div>; }),
}));

const ITEMS = Array.from({ length: 5 }, (_, i) => ({ contentId: `plex:${i + 1}`, queueItemId: `q${i + 1}`, format: 'video' }));

// A stopped owner: mounted, holding its queue, no current item. Each queue write bumps the revision like the real one.
function stoppedOwner(items = ITEMS) {
  let revision = 2;
  let snapshot = {
    sessionId: 's', state: 'ready', currentItem: null, position: 0,
    queue: { items: structuredClone(items), currentIndex: 0, upNextCount: 0, executionOrder: items.map((it) => it.queueItemId) },
    config: { shuffle: false, repeat: 'off', shader: null, volume: 50, playbackRate: 1 }, meta: { ownerId: 'tv', updatedAt: 'x' },
  };
  const identity = () => ({ ownerInstanceId: 'stopped', playbackRevision: 1, queueRevision: revision, stopRevision: 1 });
  const read = () => ({ ...structuredClone(snapshot), meta: { ...snapshot.meta, playbackOwner: identity() } });
  return {
    ownerId: 'tv', getActionOwner: identity, getBareSnapshot: read, getSnapshot: read,
    capture: () => ({ snapshot: read(), identity: identity() }),
    applyQueue: vi.fn((queue) => { revision += 1; snapshot = { ...snapshot, queue: structuredClone(queue) }; return { ok: true }; }),
    adopt: vi.fn((adopted) => { revision += 1; snapshot = { ...snapshot, ...structuredClone(adopted) }; return { ok: true }; }),
  };
}

describe('queue Clear / Remove on a stopped owner: the ack says what happened', () => {
  let send; let view; let publisher; let source;
  const acks = () => send.mock.calls.map(([frame]) => frame).filter((frame) => frame?.topic === 'device-ack');
  const answerOf = (commandId) => acks().find((a) => a.commandId === commandId);

  beforeEach(() => {
    resetActionBus(); __resetPlayerQueueOpRegistryForTests(); window.localStorage.clear();
    send = vi.spyOn(wsService, 'send').mockImplementation(() => true);
    source = stoppedOwner();
    publisher = renderHook(() => useCommandAckPublisher({ deviceId: 'tv-1', actionBus: getActionBus() }));
    view = render(<ScreenOverlayProvider><SessionSourceProvider source={source}><ScreenActionHandler /></SessionSourceProvider></ScreenOverlayProvider>);
  });
  afterEach(() => { view.unmount(); publisher.unmount(); vi.restoreAllMocks(); });

  it('Clear: nothing is said on arrival; ok follows once the held queue is empty', async () => {
    act(() => getActionBus().emit('media:queue-op', { op: 'clear', commandId: 'clear-1' }));
    expect(answerOf('clear-1')).toBeUndefined();
    await waitFor(() => expect(answerOf('clear-1')).toMatchObject({ ok: true }));
    expect(source.getBareSnapshot().queue.items).toHaveLength(0);
  });

  it('Remove: ok follows once the row is gone from the held queue', async () => {
    act(() => getActionBus().emit('media:queue-op', { op: 'remove', queueItemId: 'q2', commandId: 'remove-1' }));
    expect(answerOf('remove-1')).toBeUndefined();
    await waitFor(() => expect(answerOf('remove-1')).toMatchObject({ ok: true }));
    expect(source.getBareSnapshot().queue.items.map((it) => it.queueItemId)).not.toContain('q2');
  });

  it('Remove of a row that is not there is refused QUEUE_ITEM_NOT_FOUND, never acked ok, and the queue is untouched', async () => {
    act(() => getActionBus().emit('media:queue-op', { op: 'remove', queueItemId: 'nope', commandId: 'remove-2' }));
    await waitFor(() => expect(answerOf('remove-2')).toBeDefined());
    expect(answerOf('remove-2')).toMatchObject({ ok: false, code: 'QUEUE_ITEM_NOT_FOUND' });
    expect(source.getBareSnapshot().queue.items).toHaveLength(5);
  });
});
