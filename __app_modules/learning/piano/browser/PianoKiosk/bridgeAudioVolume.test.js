// @vitest-environment dayside-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { checkBridgeMediaVolume } from './bridgeAudioVolume.js';

const tool = (body) => { const checkVolume = vi.fn(() => body); window.dayside = { deviceId: 'piano', piano: { checkVolume } }; return checkVolume; };
afterEach(() => { delete window.dayside; });

describe('checkBridgeMediaVolume', () => {
  it('asks the app audio guard through the checkVolume page tool', async () => {
    const checkVolume = tool({ ok: true, guard: { routeOk: true, musicIndex: 15, musicMax: 15 } });
    await checkBridgeMediaVolume();
    expect(checkVolume).toHaveBeenCalledTimes(1);
  });

  it('reports a raise the guard made', async () => {
    tool({ ok: true, guard: { routeOk: true, musicIndex: 15, musicMax: 15, raised: true } });
    expect(await checkBridgeMediaVolume()).toMatchObject({ available: true, raised: true, silent: false });
  });

  it('flags silent when A2DP is the route and the OS index is still below max', async () => {
    tool({ ok: true, guard: { routeOk: true, musicIndex: 0, musicMax: 15 } });
    expect((await checkBridgeMediaVolume()).silent).toBe(true);
  });

  it('is not silent while gated (the speaker index is meant to be 0)', async () => {
    tool({ ok: true, guard: { routeOk: false, musicIndex: 0, musicMax: 15 } });
    expect((await checkBridgeMediaVolume()).silent).toBe(false);
  });

  it('is unavailable off the tablet', async () => {
    expect(await checkBridgeMediaVolume()).toEqual({ available: false, error: 'unreachable' });
  });

  it('is unavailable when the guard refuses', async () => {
    tool({ ok: false, error: 'not_found' });
    expect((await checkBridgeMediaVolume()).available).toBe(false);
  });
});
