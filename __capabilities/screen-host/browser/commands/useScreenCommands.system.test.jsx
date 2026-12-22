/**
 * A phone's `system` command (sleep, wake, reset, reload) is answered, by what the screen did: ok once the action is
 * initiated (reload and reset answered BEFORE they act, because the page may go with them), UNSUPPORTED when nothing
 * on the screen takes the action. Remote-control protocol step 7.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useScreenCommands } from './useScreenCommands.js';
import { wsService } from '../../../../frontend/src/services/WebSocketService.js';

let capturedCallback = null;
vi.mock('../../../../frontend/src/hooks/useWebSocket.js', () => ({
  useWebSocketSubscription: (_filter, callback) => { capturedCallback = callback; },
}));
vi.mock('../../../../frontend/src/services/WebSocketService.js', () => ({ wsService: { send: vi.fn() } }));

const system = (action, commandId = `s-${action}`) => ({ type: 'command', command: 'system', params: { action }, commandId, targetDevice: 'tv-1' });
const acks = () => wsService.send.mock.calls.map(([frame]) => frame).filter((f) => f?.topic === 'device-ack');
const answerOf = (id) => acks().find((a) => a.commandId === id);

describe('system commands are answered', () => {
  let bus; let subscribed;
  beforeEach(() => {
    wsService.send.mockClear();
    subscribed = new Set(['home', 'display:sleep', 'display:wake']);
    bus = { emit: vi.fn(), hasSubscribers: vi.fn((a) => subscribed.has(a)) };
    renderHook(() => useScreenCommands({ commands: true, guardrails: { device: 'tv-1' } }, bus, 'screen-a'));
  });
  afterEach(() => { vi.useRealTimers(); });

  it.each([['sleep', 'display:sleep'], ['wake', 'display:wake']])('%s: initiated on the bus, then acked ok', (action, event) => {
    act(() => capturedCallback(system(action)));
    expect(bus.emit).toHaveBeenCalledWith(event, {});
    expect(answerOf(`s-${action}`)).toMatchObject({ ok: true });
  });

  it('reset: acked ok BEFORE the unwind runs', () => {
    bus.emit.mockImplementation((event) => { if (event === 'home') expect(answerOf('s-reset')).toMatchObject({ ok: true }); });
    act(() => capturedCallback(system('reset')));
    expect(bus.emit).toHaveBeenCalledWith('home', { reason: 'reset' });
    expect(answerOf('s-reset')).toMatchObject({ ok: true });
  });

  it('reload: acked ok, then the page reloads a moment later (the answer has left first)', () => {
    vi.useFakeTimers();
    const reload = vi.fn();
    Object.defineProperty(window, 'location', { value: { ...window.location, reload }, writable: true, configurable: true });
    act(() => capturedCallback(system('reload')));
    expect(answerOf('s-reload')).toMatchObject({ ok: true });
    expect(reload).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(500); });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it.each([['sleep', 'display:sleep'], ['wake', 'display:wake'], ['reset', 'home']])('%s with nothing on the screen to take it is refused UNSUPPORTED, and nothing is emitted', (action, event) => {
    subscribed.delete(event);
    act(() => capturedCallback(system(action)));
    expect(answerOf(`s-${action}`)).toMatchObject({ ok: false, code: 'UNSUPPORTED' });
    expect(bus.emit).not.toHaveBeenCalledWith(event, expect.anything());
  });
});
