// @vitest-environment dayside-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBluetoothClient } from './bluetoothClient.js';

const state = { ok: true, adapter: { supported: true, enabled: true, discovering: false }, devices: [], pairing: null, capabilities: {} };
const installPiano = (tools) => { window.dayside = { deviceId: 'piano', piano: tools }; };
afterEach(() => { vi.useRealTimers(); delete window.dayside; });

describe('Bluetooth client', () => {
  it('reads native state and sends role-specific commands through the piano page tools', async () => {
    const bluetoothState = vi.fn(() => state);
    const bluetoothCommand = vi.fn(() => ({ ok: true, accepted: true }));
    installPiano({ bluetoothState, bluetoothCommand });
    const client = createBluetoothClient();
    expect(await client.state()).toEqual(state);
    expect(await client.command('connect', { address: 'AA:BB:CC:DD:EE:FF', profile: 'midi' })).toEqual({ ok: true, accepted: true });
    expect(bluetoothCommand).toHaveBeenCalledWith('connect', { address: 'AA:BB:CC:DD:EE:FF', profile: 'midi' });
  });

  it.each([
    [{ ok: false, code: 'permission_denied', error: 'Bluetooth permission required' }, 'Bluetooth permission required'],
    [{ ok: false, code: 'unsupported', error: 'Audio unavailable' }, 'Audio unavailable'],
  ])('surfaces tool errors', async (reply, message) => {
    installPiano({ bluetoothState: () => reply });
    await expect(createBluetoothClient().state()).rejects.toThrow(message);
  });

  it('rejects an invalid state', async () => {
    installPiano({ bluetoothState: () => ({ ok: true, nonsense: true }) });
    await expect(createBluetoothClient().state()).rejects.toThrow('Invalid Bluetooth response');
  });

  it('rejects a command that was not accepted', async () => {
    installPiano({ bluetoothCommand: () => ({ ok: true, accepted: false }) });
    await expect(createBluetoothClient().command('pair', { address: 'AA:BB:CC:DD:EE:FF' })).rejects.toThrow(/not accepted/i);
  });

  it('is unreachable off the tablet', async () => {
    await expect(createBluetoothClient().state()).rejects.toMatchObject({ code: 'unreachable' });
  });

  it('times out a stalled request and clears its timer', async () => {
    vi.useFakeTimers();
    installPiano({ bluetoothState: () => new Promise(() => {}) });
    const pending = expect(createBluetoothClient({ timeoutMs: 100 }).state()).rejects.toThrow(/timed out/i);
    await vi.advanceTimersByTimeAsync(100);
    await pending;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('propagates cancellation from panel teardown', async () => {
    installPiano({ bluetoothState: () => new Promise(() => {}) });
    const controller = new AbortController();
    const pending = expect(createBluetoothClient().state({ signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort();
    await pending;
  });
});
