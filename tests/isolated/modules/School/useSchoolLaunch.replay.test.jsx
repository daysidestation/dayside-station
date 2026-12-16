// useSchoolLaunch — a launch broadcast while the Portal's socket was dead is
// asked for on reconnect, opened once, and ACKed (2026-12-16 incident).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

const subs = [];
vi.mock('#frontend/hooks/useWebSocket.js', () => ({
  useWebSocketSubscription: (topic, cb) => { subs.push({ topic, cb }); },
}));
vi.mock('#frontend/services/WebSocketService.js', () => ({ wsService: { onStatusChange: () => () => {} } }));
vi.mock('#frontend/lib/logging/Logger.js', () => {
  const l = { info() {}, warn() {}, debug() {}, error() {}, child() { return l; } };
  return { default: () => l };
});

import { useSchoolLaunch } from "../../../../__app_modules/learning/school/browser/useSchoolLaunch.js";

const TARGET = { kind: 'program', program: 'gratitude' };

function fakeWs() {
  const listeners = new Set();
  return {
    onStatusChange(l) { listeners.add(l); l({ connected: false }); return () => listeners.delete(l); },
    emit(status) { listeners.forEach((l) => l(status)); },
  };
}

describe('useSchoolLaunch — missed launch replay', () => {
  beforeEach(() => { subs.length = 0; });

  it('on reconnect, opens the pending launch and ACKs it', async () => {
    const ws = fakeWs();
    const api = { pending: vi.fn().mockResolvedValue({ learnerId: 'kid', target: TARGET, launchId: 'L1' }), ack: vi.fn().mockResolvedValue({ ok: true }) };
    const claim = vi.fn(); const onLaunch = vi.fn();
    renderHook(() => useSchoolLaunch({ claim, onLaunch, api, ws }));

    expect(api.pending).not.toHaveBeenCalled();           // socket still down
    await act(async () => { ws.emit({ connected: true }); });
    await waitFor(() => expect(onLaunch).toHaveBeenCalledWith(TARGET, 'kid'));
    expect(claim).toHaveBeenCalledWith('kid');
    await waitFor(() => expect(api.ack).toHaveBeenCalledWith('L1', 'replay'));
  });

  it('the same launch arriving by WS and by replay opens once', async () => {
    const ws = fakeWs();
    const api = { pending: vi.fn().mockResolvedValue({ learnerId: 'kid', target: TARGET, launchId: 'L2' }), ack: vi.fn().mockResolvedValue({}) };
    const onLaunch = vi.fn();
    renderHook(() => useSchoolLaunch({ claim: () => {}, onLaunch, api, ws }));

    const school = subs.filter((s) => s.topic === 'school').at(-1);
    act(() => school.cb({ type: 'school.launch', learnerId: 'kid', target: TARGET, launchId: 'L2' }));
    await act(async () => { ws.emit({ connected: true }); });
    await waitFor(() => expect(api.pending).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 10));
    expect(onLaunch).toHaveBeenCalledTimes(1);
    expect(api.ack).toHaveBeenCalledWith('L2', 'ws');
  });

  it('nothing pending: nothing opens', async () => {
    const ws = fakeWs();
    const api = { pending: vi.fn().mockResolvedValue(null), ack: vi.fn() };
    const onLaunch = vi.fn();
    renderHook(() => useSchoolLaunch({ claim: () => {}, onLaunch, api, ws }));
    await act(async () => { ws.emit({ connected: true }); });
    await waitFor(() => expect(api.pending).toHaveBeenCalled());
    expect(onLaunch).not.toHaveBeenCalled();
  });
});
