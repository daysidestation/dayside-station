/**
 * What a phone's command is told, and when, on a screen-framework screen: ScreenActionHandler (the screen's handlers) and
 * useCommandAckPublisher (the answers) over the real ActionBus and the real Player registry, with a fake playback
 * owner. Written before remote-control protocol step 7 as a characterization of the arrival-time acks (the commit before
 * this one), then moved to the contract it ends on: the handler's result is the ack.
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

vi.mock('../../../../../__app_modules/media/media/browser/menu.mjs', () => ({ default: () => <div data-testid="menu-stack" /> }));
vi.mock('../../../../../__capabilities/playback/browser/player/Player.jsx', () => ({
  default: React.forwardRef(function MockPlayer(_props, ref) { return <div ref={ref} data-testid="player">Player</div>; }),
}));

const DEVICE = 'tv-1';

describe('screen command acks: when a phone is told', () => {
  let send; let view; let publisher;
  const acks = () => send.mock.calls.map(([frame]) => frame).filter((frame) => frame?.topic === 'device-ack');
  const answerOf = (commandId) => acks().find((a) => a.commandId === commandId);
  const emit = (event, payload) => act(() => { getActionBus().emit(event, payload); });
  const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

  beforeEach(() => {
    resetActionBus(); __resetPlayerQueueOpRegistryForTests();
    send = vi.spyOn(wsService, 'send').mockImplementation(() => true);
    publisher = renderHook(() => useCommandAckPublisher({ deviceId: DEVICE, actionBus: getActionBus() }));
    view = render(<ScreenOverlayProvider><ScreenActionHandler actions={{ playback: { when_idle: 'dispatch' } }} /></ScreenOverlayProvider>);
  });
  afterEach(() => { view.unmount(); publisher.unmount(); vi.restoreAllMocks(); });

  describe.each([
    ['play', 'media:playback', { command: 'play' }],
    ['pause', 'media:playback', { command: 'pause' }],
    ['stop', 'media:playback', { command: 'stop' }],
    ['skipPrev', 'media:playback', { command: 'skipPrev' }],
    ['seekAbs', 'media:seek-abs', { value: 30 }],
    ['seekRel', 'media:seek-rel', { value: 10 }],
  ])('%s with a playback owner', (name, event, payload) => {
    it('is acked ok once the owner has run it', async () => {
      const owner = vi.fn();
      getPlayerQueueOpRegistry().register(owner);
      emit(event, { ...payload, commandId: `c-${name}` });
      await flush();
      expect(owner).toHaveBeenCalledTimes(1);
      expect(answerOf(`c-${name}`)).toMatchObject({ ok: true });
    });
  });

  it('a pause is answered by its owner: nothing on arrival, then the owner\'s failure as a refusal', async () => {
    const owner = vi.fn(() => Promise.reject(new Error('NotAllowedError')));
    getPlayerQueueOpRegistry().register(owner);
    emit('media:playback', { command: 'pause', commandId: 'c-fail' });
    expect(answerOf('c-fail')).toBeUndefined();
    await flush();
    expect(acks().filter((a) => a.commandId === 'c-fail')).toEqual([expect.objectContaining({ ok: false, code: 'PLAYBACK_OWNER_ERROR', error: 'NotAllowedError' })]);
  });

  it('an owner that returns an explicit refusal passes it on, code and words', async () => {
    getPlayerQueueOpRegistry().register(vi.fn(() => ({ ok: false, code: 'GOVERNED', error: 'The video is locked' })));
    emit('media:playback', { command: 'play', commandId: 'c-gov' });
    await flush();
    expect(answerOf('c-gov')).toMatchObject({ ok: false, code: 'GOVERNED', error: 'The video is locked' });
  });

  it('an owner that is slow is not reported as a refusal: it is answered ok once the wait is over, and its late result is dropped', async () => {
    vi.useFakeTimers();
    try {
      getPlayerQueueOpRegistry().register(vi.fn(() => new Promise((resolve) => setTimeout(() => resolve({ ok: false, code: 'LATE' }), 10_000))));
      emit('media:playback', { command: 'play', commandId: 'c-slow' });
      await act(async () => { await vi.advanceTimersByTimeAsync(2_900); });
      expect(answerOf('c-slow')).toBeUndefined();
      await act(async () => { await vi.advanceTimersByTimeAsync(200); });
      expect(answerOf('c-slow')).toMatchObject({ ok: true });
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      expect(acks().filter((a) => a.commandId === 'c-slow')).toHaveLength(1);
    } finally { vi.useRealTimers(); }
  });

  it('a pause with no playback owner and nothing playing is refused, not acked (a synthetic key goes nowhere)', async () => {
    emit('media:playback', { command: 'pause', commandId: 'c-none' });
    await flush();
    expect(answerOf('c-none')).toMatchObject({ ok: false, code: 'PLAYBACK_OWNER_UNAVAILABLE' });
  });

  it('a transport this screen has no key for is refused UNSUPPORTED', async () => {
    emit('media:playback', { command: 'levitate', commandId: 'c-lev' });
    await flush();
    expect(answerOf('c-lev')).toMatchObject({ ok: false, code: 'UNSUPPORTED' });
  });

  it('a stop, a skipPrev and a seek with no playback owner are refused PLAYBACK_OWNER_UNAVAILABLE: the refusal is the one answer', async () => {
    emit('media:playback', { command: 'stop', commandId: 'c-stop' });
    emit('media:playback', { command: 'skipPrev', commandId: 'c-prev' });
    emit('media:seek-abs', { value: 5, commandId: 'c-seek' });
    await flush();
    for (const id of ['c-stop', 'c-prev', 'c-seek']) expect(acks().filter((a) => a.commandId === id)).toEqual([expect.objectContaining({ ok: false, code: 'PLAYBACK_OWNER_UNAVAILABLE' })]);
  });

  it('a non-finite seek is refused INVALID_SEEK_VALUE, once', async () => {
    getPlayerQueueOpRegistry().register(vi.fn());
    emit('media:seek-abs', { value: 'soon', commandId: 'c-bad' });
    await flush();
    expect(acks().filter((a) => a.commandId === 'c-bad')).toEqual([expect.objectContaining({ ok: false, code: 'INVALID_SEEK_VALUE' })]);
  });

  it('a go-live the player refuses (not live) is refused once, by the player\'s own word', async () => {
    const bus = getActionBus();
    getPlayerQueueOpRegistry().register(vi.fn((request) => { bus.emit('command-handler-error', { commandId: request.commandId, code: 'NOT_LIVE', error: 'This is not a live stream' }); }));
    emit('media:go-live', { commandId: 'c-live' });
    await flush();
    expect(acks().filter((a) => a.commandId === 'c-live')).toEqual([expect.objectContaining({ ok: false, code: 'NOT_LIVE' })]);
  });

  it('a D-pad press that reached nothing is refused INPUT_NOT_HANDLED; one that went to a subscriber or as a key is ok', () => {
    emit('remote:input-delivered', { commandId: 'c-in', went: 'none' });
    emit('remote:input-delivered', { commandId: 'c-in2', went: 'keydown' });
    emit('remote:input-delivered', { commandId: 'c-in3', went: 'bus' });
    expect(answerOf('c-in')).toMatchObject({ ok: false, code: 'INPUT_NOT_HANDLED' });
    expect(answerOf('c-in2')).toMatchObject({ ok: true });
    expect(answerOf('c-in3')).toMatchObject({ ok: true });
  });

  it('a play-now / play-next is acked on receipt (the item resolves later; unchanged)', async () => {
    getPlayerQueueOpRegistry().register(vi.fn());
    emit('media:queue-op', { op: 'play-now', contentId: 'plex:1', commandId: 'c-load' });
    expect(answerOf('c-load')).toMatchObject({ ok: true });
  });
});
