/**
 * What a phone's command is told, and when, on a screen-framework screen: ScreenActionHandler (the screen's handlers) and
 * useCommandAckPublisher (the answers) over the real ActionBus and the real Player registry, with a fake playback
 * owner. Written before remote-control protocol step 7 as a characterization of the arrival-time acks, then moved to
 * the contract it ends on: the handler's result is the ack.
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

  it('CHARACTERIZATION (arrival ack): pause is acked ok before its owner has answered, and even when the owner then fails', async () => {
    const owner = vi.fn(() => Promise.reject(new Error('NotAllowedError')));
    getPlayerQueueOpRegistry().register(owner);
    emit('media:playback', { command: 'pause', commandId: 'c-fail' });
    // acked synchronously, on arrival: before the owner's rejection was even observed
    expect(answerOf('c-fail')).toMatchObject({ ok: true });
    await flush();
    expect(acks().filter((a) => a.commandId === 'c-fail')).toHaveLength(1);
  });

  it('CHARACTERIZATION (arrival ack): a pause with no playback owner at all is acked ok (a synthetic key goes nowhere)', async () => {
    emit('media:playback', { command: 'pause', commandId: 'c-none' });
    await flush();
    expect(answerOf('c-none')).toMatchObject({ ok: true });
  });

  it('CHARACTERIZATION (arrival ack): a stop, a skipPrev and a seek with no playback owner are acked ok: the arrival ack lands before the handler\'s own refusal, which is then dropped as a second answer', async () => {
    emit('media:playback', { command: 'stop', commandId: 'c-stop' });
    emit('media:playback', { command: 'skipPrev', commandId: 'c-prev' });
    emit('media:seek-abs', { value: 5, commandId: 'c-seek' });
    await flush();
    for (const id of ['c-stop', 'c-prev', 'c-seek']) expect(acks().filter((a) => a.commandId === id)).toEqual([expect.objectContaining({ ok: true })]);
  });

  it('CHARACTERIZATION (arrival ack): a non-finite seek is acked ok, ahead of its INVALID_SEEK_VALUE refusal', async () => {
    getPlayerQueueOpRegistry().register(vi.fn());
    emit('media:seek-abs', { value: 'soon', commandId: 'c-bad' });
    await flush();
    expect(acks().filter((a) => a.commandId === 'c-bad')).toEqual([expect.objectContaining({ ok: true })]);
  });

  it('CHARACTERIZATION (arrival ack): a D-pad press that reached nothing is acked ok', () => {
    emit('remote:input-delivered', { commandId: 'c-in', went: 'none' });
    expect(answerOf('c-in')).toMatchObject({ ok: true });
  });

  it('a play-now / play-next is acked on receipt (the item resolves later; unchanged)', async () => {
    getPlayerQueueOpRegistry().register(vi.fn());
    emit('media:queue-op', { op: 'play-now', contentId: 'plex:1', commandId: 'c-load' });
    expect(answerOf('c-load')).toMatchObject({ ok: true });
  });
});
