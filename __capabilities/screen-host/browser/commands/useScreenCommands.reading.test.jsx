import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useScreenCommands } from './useScreenCommands.js';

let capturedCallback = null;
vi.mock('../../../../frontend/src/hooks/useWebSocket.js', () => ({
  useWebSocketSubscription: (_filter, callback) => { capturedCallback = callback; },
}));
vi.mock('../../../../frontend/src/services/WebSocketService.js', () => ({ wsService: { send: vi.fn() } }));

const reading = (params, commandId = 'r1') => ({
  type: 'command', command: 'reading', params, commandId, targetDevice: 'tv-1',
  origin: { kind: 'device', id: 'fleet:phone', name: 'Phone' },
});

describe('useScreenCommands: reading (a remote turns the document on the screen)', () => {
  const mount = (readerOpen, controls = null) => {
    const actionBus = { emit: vi.fn(), hasSubscribers: vi.fn((action) => readerOpen && action === 'reading:command') };
    renderHook(() => useScreenCommands({ commands: true, guardrails: { device: 'tv-1' } }, actionBus, 'screen-a', controls));
    return actionBus;
  };

  it('hands the command to the open reader with its params and command id', () => {
    const bus = mount(true);
    act(() => capturedCallback(reading({ action: 'turn', to: 'next' })));
    act(() => capturedCallback(reading({ action: 'goTo', page: 5 }, 'r2')));
    expect(bus.emit).toHaveBeenCalledWith('reading:command', { action: 'turn', to: 'next', commandId: 'r1' });
    expect(bus.emit).toHaveBeenCalledWith('reading:command', { action: 'goTo', page: 5, commandId: 'r2' });
    expect(bus.emit).not.toHaveBeenCalledWith('command-handler-error', expect.anything());
  });

  it('refuses the command with NO_DOCUMENT when no reader is open', () => {
    const bus = mount(false);
    act(() => capturedCallback(reading({ action: 'turn', to: 'next' })));
    expect(bus.emit).not.toHaveBeenCalledWith('reading:command', expect.anything());
    expect(bus.emit).toHaveBeenCalledWith('command-handler-error', expect.objectContaining({ commandId: 'r1', code: 'NO_DOCUMENT' }));
  });

  it('is a person in the room, and not who is playing this: no origin stamp, no screen note', () => {
    const controls = { stampOrigin: vi.fn(), markHumanInput: vi.fn(), noteRemoteCommand: vi.fn() };
    mount(true, controls);
    act(() => capturedCallback(reading({ action: 'zoom', to: 'in' })));
    expect(controls.markHumanInput).toHaveBeenCalled();
    expect(controls.stampOrigin).not.toHaveBeenCalled();
    expect(controls.noteRemoteCommand).not.toHaveBeenCalled();
  });

  it('ignores a reading command that does not validate', () => {
    const bus = mount(true);
    act(() => capturedCallback(reading({ action: 'goTo' })));
    expect(bus.emit).not.toHaveBeenCalled();
  });
});
