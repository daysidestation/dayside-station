/**
 * A phone's play-now / play-next is answered by what the screen's Player did with it, not by its arrival
 * (remote-control protocol step 7): ok once the Player holds the item, a typed refusal when it could not, ok as
 * "accepted" when the Player is still resolving after the outcome wait. Real ActionBus, ack publisher and Player
 * registry, a fake playback owner.
 */
import { render, renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { wsService } from '../../../services/WebSocketService.js';
import { getActionBus, resetActionBus } from '../../../../../__capabilities/screen-host/browser/input/ActionBus.js';
import { ScreenOverlayProvider } from '../../../../../__capabilities/screen-host/browser/overlays/ScreenOverlayProvider.jsx';
import { useCommandAckPublisher } from '../../../../../__capabilities/screen-host/browser/publishers/useCommandAckPublisher.js';
import { ScreenActionHandler } from './ScreenActionHandler.jsx';
import { __resetPlayerQueueOpRegistryForTests, getPlayerQueueOpRegistry } from '../../../../../__capabilities/playback/browser/player/lib/queueOpRegistry.js';

vi.mock('../../../../../__app_modules/media/media-library/browser/menu.mjs', () => ({ default: () => <div data-testid="menu-stack" /> }));
vi.mock('../../../../../__capabilities/playback/browser/player/Player.jsx', () => ({
  default: React.forwardRef(function MockPlayer(_props, ref) { return <div ref={ref} data-testid="player">Player</div>; }),
}));

describe('play-now / play-next acks: what the Player did', () => {
  let send; let view; let publisher;
  const acks = () => send.mock.calls.map(([frame]) => frame).filter((frame) => frame?.topic === 'device-ack');
  const answersOf = (commandId) => acks().filter((a) => a.commandId === commandId);
  const emit = (payload) => act(() => { getActionBus().emit('media:queue-op', payload); });
  const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

  beforeEach(() => {
    resetActionBus(); __resetPlayerQueueOpRegistryForTests();
    send = vi.spyOn(wsService, 'send').mockImplementation(() => true);
    publisher = renderHook(() => useCommandAckPublisher({ deviceId: 'tv-1', actionBus: getActionBus() }));
    view = render(<ScreenOverlayProvider><ScreenActionHandler actions={{ playback: { when_idle: 'dispatch' } }} /></ScreenOverlayProvider>);
  });
  afterEach(() => { view.unmount(); publisher.unmount(); vi.restoreAllMocks(); vi.useRealTimers(); });

  it.each(['play-now', 'play-next'])('%s: nothing on arrival; ok once the owner says it holds the item', async (op) => {
    let finish;
    const owner = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    getPlayerQueueOpRegistry().register(owner);
    emit({ op, contentId: 'plex:1', commandId: 'c-ok' });
    await flush();
    expect(owner).toHaveBeenCalledWith(expect.objectContaining({ op, contentId: 'plex:1' }));
    expect(answersOf('c-ok')).toHaveLength(0);
    finish({ ok: true });
    await flush();
    expect(answersOf('c-ok')).toEqual([expect.objectContaining({ ok: true })]);
  });

  it.each(['play-now', 'play-next'])('%s the owner could not resolve is refused with its code, once', async (op) => {
    getPlayerQueueOpRegistry().register(vi.fn(async () => ({ ok: false, code: 'CONTENT_RESOLVE_FAILED', error: 'Content could not be resolved' })));
    emit({ op, contentId: 'plex:gone', commandId: 'c-bad' });
    await flush();
    expect(answersOf('c-bad')).toEqual([expect.objectContaining({ ok: false, code: 'CONTENT_RESOLVE_FAILED', error: 'Content could not be resolved' })]);
  });

  it('an owner that throws is refused PLAYBACK_OWNER_ERROR', async () => {
    getPlayerQueueOpRegistry().register(vi.fn(() => { throw new Error('boom'); }));
    emit({ op: 'play-now', contentId: 'plex:1', commandId: 'c-throw' });
    await flush();
    expect(answersOf('c-throw')).toEqual([expect.objectContaining({ ok: false, code: 'PLAYBACK_OWNER_ERROR', error: 'boom' })]);
  });

  it('an owner still resolving after the outcome wait has accepted it: ok, and its late failure is dropped', async () => {
    vi.useFakeTimers();
    getPlayerQueueOpRegistry().register(vi.fn(() => new Promise((resolve) => setTimeout(() => resolve({ ok: false, code: 'LATE' }), 10_000))));
    emit({ op: 'play-now', contentId: 'plex:slow', commandId: 'c-slow' });
    await act(async () => { await vi.advanceTimersByTimeAsync(2_900); });
    expect(answersOf('c-slow')).toHaveLength(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(answersOf('c-slow')).toEqual([expect.objectContaining({ ok: true })]);
  });

  it('with no Player mounted, a fresh Player is mounted holding the item and the load is acked ok', async () => {
    emit({ op: 'play-now', contentId: 'plex:fresh', commandId: 'c-fresh' });
    await flush();
    expect(view.queryByTestId('player')).not.toBeNull();
    expect(answersOf('c-fresh')).toEqual([expect.objectContaining({ ok: true })]);
  });

  it('with a media element but no registered owner, nothing is started and the load is refused PLAYBACK_OWNER_UNAVAILABLE', async () => {
    const orphan = document.createElement('audio');
    orphan.className = 'audio-player';
    document.body.appendChild(orphan);
    try {
      emit({ op: 'play-now', contentId: 'plex:x', commandId: 'c-orphan' });
      await flush();
      expect(view.queryByTestId('player')).toBeNull();
      expect(answersOf('c-orphan')).toEqual([expect.objectContaining({ ok: false, code: 'PLAYBACK_OWNER_UNAVAILABLE' })]);
    } finally { orphan.remove(); }
  });
});
