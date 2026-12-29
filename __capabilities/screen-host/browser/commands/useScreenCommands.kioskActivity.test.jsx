import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useScreenCommands } from './useScreenCommands.js';
import { lastCommandAt, noteCommand } from '../refresh/lastCommand.js';

// Every command for this screen is activity for the Android kiosk's idle close
// (dayside.activity('command', true), kiosk.md). Elsewhere it does nothing.
let capturedCallback = null;
vi.mock('../../../../frontend/src/hooks/useWebSocket.js', () => ({
  useWebSocketSubscription: (_filter, callback) => { capturedCallback = callback; },
}));
vi.mock('../../../../frontend/src/services/WebSocketService.js', () => ({ wsService: { send: vi.fn() } }));

const env = (command, params, extra = {}) => ({ type: 'command', command, params, commandId: 'c1', targetDevice: 'tv-1', ...extra });

describe('useScreenCommands: kiosk activity', () => {
  let actionBus;
  beforeEach(() => { capturedCallback = null; actionBus = { emit: vi.fn() }; });
  afterEach(() => { delete global.dayside; });
  const mount = () => renderHook(() => useScreenCommands({ commands: true, guardrails: { device: 'tv-1' } }, actionBus, 'screen-a'));

  it('tells the bridge a command came in, for each command this screen takes', () => {
    global.dayside = { activity: vi.fn(() => true) };
    mount();
    act(() => capturedCallback(env('queue', { op: 'play-now', contentId: 'youtube:V-pMq-Grr0A', moveId: 'mv-1' })));
    act(() => capturedCallback(env('transport', { action: 'pause' }, { commandId: 'c2' })));
    expect(global.dayside.activity.mock.calls).toEqual([['command', true], ['command', true]]);
    expect(actionBus.emit).toHaveBeenCalledWith('media:queue-op', expect.objectContaining({ contentId: 'youtube:V-pMq-Grr0A' }));
  });

  it('counts as use of the page before it is carried out, so the page does not update itself under it', () => {
    noteCommand(0);
    let known = 0;
    actionBus.emit.mockImplementation(() => { known = lastCommandAt(); });
    mount();
    act(() => capturedCallback(env('queue', { op: 'play-now', contentId: 'plex:1' }, { targetScreen: 'screen-b' })));
    expect(lastCommandAt()).toBe(0);
    act(() => capturedCallback(env('queue', { op: 'play-now', contentId: 'plex:1' })));
    expect(known).toBeGreaterThan(0);
  });

  it('says nothing for an envelope it rejects or one for another screen', () => {
    global.dayside = { activity: vi.fn(() => true) };
    mount();
    act(() => capturedCallback({ playback: 'play' }));
    act(() => capturedCallback(env('queue', { op: 'play-now', contentId: 'plex:1' }, { targetScreen: 'screen-b' })));
    expect(global.dayside.activity).not.toHaveBeenCalled();
  });

  it('runs the command as before without the bridge, and when the bridge throws', () => {
    mount();
    act(() => capturedCallback(env('queue', { op: 'play-now', contentId: 'plex:1' })));
    global.dayside = { activity: vi.fn(() => { throw new Error('gone'); }) };
    act(() => capturedCallback(env('queue', { op: 'play-now', contentId: 'plex:2' }, { commandId: 'c2' })));
    const plays = actionBus.emit.mock.calls.filter(([name]) => name === 'media:queue-op').map(([, p]) => p.contentId);
    expect(plays).toEqual(['plex:1', 'plex:2']);
  });
});
