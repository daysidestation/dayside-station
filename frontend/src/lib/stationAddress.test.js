// @vitest-environment dayside-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let calls;
const load = async () => ({ station: await import('./stationAddress.js'), api: await import('./api.mjs'),
  ws: (await import('../services/WebSocketService.js')).wsService });
beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  calls = [];
  vi.stubGlobal('fetch', async (url, options) => { calls.push({ url, ...options }); return new Response('{}', { status: 200 }); });
});
afterEach(() => { vi.unstubAllGlobals(); delete window.__DAYSIDE_DEVICE_ID; });

describe('a page that the station serves', () => {
  it('asks the address it came from, with the sign-in it keeps', async () => {
    localStorage.setItem('ds_token', 'kept');
    localStorage.setItem('ds_device_id', 'abc');
    const { api, ws } = await load();
    await api.daysideApiResponse('/api/v1/notes', { method: 'POST', data: { a: 1 } });
    expect(calls).toEqual([{ url: `${location.origin}/api/v1/notes`, method: 'POST', signal: undefined, body: '{"a":1}',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer kept', 'X-Dayside-Device': 'browser:abc' } }]);
    expect(ws._getWsUrl()).toBe(`ws://${location.host}/ws`);
    expect(api.DaysideMediaPath('/media/img/a.png')).toBe(`${location.origin}/api/v1/static/img/a.png`);
  });

  it('names a kiosk in its header, and sends no sign-in it does not have', async () => {
    window.__DAYSIDE_DEVICE_ID = 'den-tv';
    const { api } = await load();
    await api.DaysideAPI('api/v1/device/config');
    expect(calls).toEqual([{ url: `${location.origin}/api/v1/device/config`, method: 'GET', signal: undefined,
      headers: { 'Content-Type': 'application/json', 'X-Dayside-Device': 'fleet:den-tv' } }]);
  });

  it('cannot be sent elsewhere by what it is given', async () => {
    history.replaceState(null, '', '/share?station=https://other.example#origin=https://other.example');
    localStorage.setItem('station', 'https://other.example');
    const { api, ws } = await load();
    window.postMessage({ station: 'https://other.example' }, '*');
    await api.daysideApiResponse('/api/v1/x', {});
    expect(calls[0].url).toBe(`${location.origin}/api/v1/x`);
    expect(ws._getWsUrl()).toBe(`ws://${location.host}/ws`);
    history.replaceState(null, '', '/');
  });
});

describe('a client with pages of its own', () => {
  it('sends every request and its own sign-in to its station only', async () => {
    localStorage.setItem('ds_token', 'another');
    const { station, api, ws } = await load();
    let token = null;
    station.talkTo({ origin: 'https://station.example', token: () => token });
    await api.daysideApiResponse('/api/v1/x', {});
    token = 'mine';
    await api.daysideApiResponse('/api/v1/x', {});
    expect(calls.map(({ url, headers }) => [url, headers.Authorization])).toEqual([
      ['https://station.example/api/v1/x', undefined], ['https://station.example/api/v1/x', 'Bearer mine']]);
    expect(ws._getWsUrl()).toBe('wss://station.example/ws');
  });

  it('names its station once, before anything is asked, over HTTPS', async () => {
    const { station, api } = await load();
    for (const origin of ['http://station.example', 'https://station.example/path', 'https://a:b@station.example']) expect(() => station.talkTo({ origin })).toThrow(/HTTPS/);
    await api.daysideApiResponse('/api/v1/x', {});
    expect(() => station.talkTo({ origin: 'https://station.example' })).toThrow(/already/);
    vi.resetModules();
    const again = await load();
    again.station.talkTo({ origin: 'https://station.example' });
    expect(() => again.station.talkTo({ origin: 'https://other.example' })).toThrow(/already/);
  });
});
