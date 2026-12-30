import { describe, it, expect, vi } from 'vitest';

const signPhoneIn = vi.hoisted(() => vi.fn());
vi.mock("../../../../../frontend/src/lib/phoneSignIn.js", () => ({ signPhoneIn }));
const another = vi.hoisted(() => vi.fn(async () => false));
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({
  fromAnotherPerson: (response) => another(response),
  buildHeaders: (token) => ({ 'X-Dayside-Device': 'browser:abc', ...(token ? { Authorization: `Bearer ${token}` } : {}) }),
}));
const token = vi.hoisted(() => ({ value: null }));
vi.mock("../../../../../frontend/src/lib/auth.js", () => ({ getToken: () => token.value }));

import { createEmulatorFetch, requestDeviceHeaders } from "./emulatorFetch.js";

describe('createEmulatorFetch', () => {
  it('sends the host screen in place of the page id, plus the sign-in, keeping the caller\'s headers', async () => {
    token.value = 'tok';
    const fetchImpl = vi.fn(async () => ({ ok: true }));
    await createEmulatorFetch({ requestDevice: 'fleet:garage-tv', fetchImpl })('/api/v1/emulator/effects/x', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
    });
    expect(fetchImpl).toHaveBeenCalledWith('/api/v1/emulator/effects/x', {
      method: 'POST', keepalive: true,
      headers: { 'X-Dayside-Device': 'fleet:garage-tv', Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
    });
  });

  it('a save refused because somebody else is signed in now is told to the page', async () => {
    const refused = { ok: false, status: 409 };
    expect(await createEmulatorFetch({ fetchImpl: async () => refused })('/x', { method: 'PUT' })).toBe(refused);
    expect(another).toHaveBeenLastCalledWith(refused);
  });

  it('a refusal for want of a sign-in has the phone signed in again', async () => {
    await createEmulatorFetch({ fetchImpl: async () => ({ ok: true, status: 200 }) })('/x', { method: 'PUT' });
    expect(signPhoneIn).not.toHaveBeenCalled();
    await createEmulatorFetch({ fetchImpl: async () => ({ ok: false, status: 401 }) })('/x', { method: 'PUT' });
    expect(signPhoneIn).toHaveBeenCalledOnce();
  });

  it('without a host screen keeps the page\'s own id', async () => {
    token.value = null;
    const fetchImpl = vi.fn(async () => ({ ok: true }));
    await createEmulatorFetch({ fetchImpl })('/x');
    expect(fetchImpl.mock.calls[0][1].headers).toEqual({ 'X-Dayside-Device': 'browser:abc' });
    expect(requestDeviceHeaders(null)).toBeUndefined();
    expect(requestDeviceHeaders('fleet:a')).toEqual({ 'X-Dayside-Device': 'fleet:a' });
  });
});
