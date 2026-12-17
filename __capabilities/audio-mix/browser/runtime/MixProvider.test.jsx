import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, act, cleanup } from '@testing-library/react';

const api = vi.hoisted(() => ({ DaysideAPI: vi.fn() }));
const ws = vi.hoisted(() => {
  const state = { subscribers: [], statusListeners: [] };
  return {
    state,
    wsService: {
      subscribe: vi.fn((filter, cb) => { state.subscribers.push({ filter, cb }); return () => {}; }),
      onStatusChange: vi.fn((fn) => { state.statusListeners.push(fn); fn({ connected: true }); return () => {}; }),
    },
  };
});
vi.mock('../../../../frontend/src/lib/api.mjs', () => api);
vi.mock('../../../../frontend/src/services/WebSocketService.js', () => ({ wsService: ws.wsService, default: ws.wsService }));

const { MixProvider, useMix } = await import('./MixProvider.jsx');
const { getMixStore, __resetMixStoreForTests } = await import('./mixStore.js');
const { __setMixLoggerForTests } = await import('./mixLog.js');
const { handleMixConfig } = await import('./mixCommandHandler.js');

const DECL = { channels: ['music', 'effects'], defaultChannel: 'effects', assets: {}, safety: {}, errors: [], warnings: [] };

const serverView = (revision, levels = {}, extra = {}) => ({
  deviceId: 'screen-a',
  revision,
  curve: { kind: 'db', rangeDb: 40 },
  step: 5,
  locks: [],
  migrated: true,
  contentTrims: {},
  channels: {
    master: { level: levels.master ?? 70, muted: false },
    music: { level: levels.music ?? 60, muted: false },
    effects: { level: levels.effects ?? 70, muted: false },
  },
  ...extra,
});

const deferred = () => {
  let resolve; let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

const flush = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); };

let captured = null;
const Probe = () => { captured = useMix(); return null; };

const routeApi = (routes) => {
  api.DaysideAPI.mockImplementation((path, data, method = 'GET') => {
    const handler = routes[`${method} ${path}`];
    if (!handler) return Promise.reject(Object.assign(new Error(`unrouted ${method} ${path}`), { status: 500, transient: true }));
    return handler(data);
  });
};

const deliver = (msg) => {
  for (const { filter, cb } of ws.state.subscribers) {
    if (Array.isArray(filter) ? filter.includes(msg.topic) : true) cb(msg);
  }
};

describe('MixProvider', () => {
  let logger;
  beforeEach(() => {
    __resetMixStoreForTests();
    localStorage.clear();
    api.DaysideAPI.mockReset();
    ws.wsService.subscribe.mockClear();
    ws.wsService.onStatusChange.mockClear();
    ws.state.subscribers = [];
    ws.state.statusListeners = [];
    logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    __setMixLoggerForTests(logger);
    captured = null;
  });
  afterEach(() => cleanup());

  it('boots from the cache before the GET resolves', () => {
    localStorage.setItem('audio-mix:screen-a', JSON.stringify(serverView(3, { master: 40 })));
    const pending = deferred();
    routeApi({ 'GET api/v1/device/screen-a/mix': () => pending.promise });
    render(<MixProvider deviceId="screen-a" app="app-a" declaration={DECL}><Probe /></MixProvider>);
    expect(getMixStore().getView().channels.master.level).toBe(40);
    expect(captured.view.channels.master.level).toBe(40);
  });

  it('seeds code defaults when there is no cache', () => {
    routeApi({ 'GET api/v1/device/screen-a/mix': () => new Promise(() => {}) });
    render(<MixProvider deviceId="screen-a" app="app-a" declaration={DECL}><Probe /></MixProvider>);
    expect(getMixStore().getView().channels).toMatchObject({ master: { level: 70 }, music: { level: 60 }, effects: { level: 70 } });
  });

  it('declares the surface with the app channels and never imports a migrated mix', async () => {
    const legacyImport = vi.fn(() => ({ channels: { master: { level: 30, muted: false } } }));
    routeApi({
      'GET api/v1/device/screen-a/mix': async () => serverView(4),
      'PUT api/v1/device/screen-a/mix/surface': async () => serverView(5),
    });
    render(<MixProvider deviceId="screen-a" app="app-a" declaration={DECL} legacyImport={legacyImport}><Probe /></MixProvider>);
    await flush();
    expect(api.DaysideAPI).toHaveBeenCalledWith('api/v1/device/screen-a/mix/surface', { app: 'app-a', channels: ['music', 'effects'] }, 'PUT');
    expect(legacyImport).not.toHaveBeenCalled();
    expect(api.DaysideAPI.mock.calls.some(([p]) => p.endsWith('/mix/import'))).toBe(false);
    expect(getMixStore().getView().revision).toBe(5);
    expect(logger.info).toHaveBeenCalledWith('audio-mix.boot', expect.objectContaining({ deviceId: 'screen-a', app: 'app-a', migrated: true, fromCache: false }));
  });

  it('imports exactly once when the mix is not migrated', async () => {
    const legacyImport = vi.fn(() => ({ channels: { master: { level: 30, muted: false } }, contentTrims: { 'plex:1': -3 } }));
    const imported = vi.fn(async () => ({ ok: true, seeded: true, view: serverView(6, { master: 30 }) }));
    routeApi({
      'GET api/v1/device/screen-a/mix': async () => serverView(4, {}, { migrated: false }),
      'PUT api/v1/device/screen-a/mix/surface': async () => serverView(5, {}, { migrated: false }),
      'POST api/v1/device/screen-a/mix/import': imported,
    });
    render(<MixProvider deviceId="screen-a" app="app-a" declaration={DECL} legacyImport={legacyImport}><Probe /></MixProvider>);
    await flush();
    expect(legacyImport).toHaveBeenCalledTimes(1);
    expect(imported).toHaveBeenCalledTimes(1);
    expect(imported).toHaveBeenCalledWith({ channels: { master: { level: 30, muted: false } }, contentTrims: { 'plex:1': -3 } });
    expect(getMixStore().getView().channels.master.level).toBe(30);
  });

  it('ignores a device-mix frame older than the optimistic change (Review Focus 3)', async () => {
    routeApi({
      'GET api/v1/device/screen-a/mix': async () => serverView(5, { music: 60 }),
      'PUT api/v1/device/screen-a/mix/surface': async () => serverView(5, { music: 60 }),
      'PUT api/v1/device/screen-a/mix': () => new Promise(() => {}),
    });
    render(<MixProvider deviceId="screen-a" app="app-a" declaration={DECL}><Probe /></MixProvider>);
    await flush();
    expect(ws.wsService.subscribe).toHaveBeenCalledWith(['device-mix:screen-a'], expect.any(Function));
    act(() => { captured.apply({ channel: 'music', step: 1 }, 'remote'); });
    expect(getMixStore().getView().channels.music.level).toBe(65);
    act(() => deliver({ topic: 'device-mix:screen-a', type: 'mix-changed', mix: serverView(5, { music: 20 }), change: { channel: 'music', origin: 'remote', revision: 5 } }));
    expect(getMixStore().getView().channels.music.level).toBe(65);
    act(() => deliver({ topic: 'device-mix:screen-a', type: 'mix-changed', mix: serverView(6, { music: 65 }), change: { channel: 'music', origin: 'remote', revision: 6 } }));
    expect(getMixStore().getView().revision).toBe(6);
    expect(getMixStore().lastChange()).toMatchObject({ channel: 'music', level: 65, origin: 'remote', revision: 6 });
  });

  it('sends the local change with its origin and base revision', async () => {
    const put = vi.fn(async () => ({ ok: true, appliedAs: { channel: 'music', level: 65, muted: false, revision: 6 } }));
    routeApi({
      'GET api/v1/device/screen-a/mix': async () => serverView(5),
      'PUT api/v1/device/screen-a/mix/surface': async () => serverView(5),
      'PUT api/v1/device/screen-a/mix': put,
    });
    render(<MixProvider deviceId="screen-a" app="app-a" declaration={DECL}><Probe /></MixProvider>);
    await flush();
    let ack;
    await act(async () => { ack = await captured.apply({ channel: 'music', step: 1 }, 'local-key'); });
    expect(put).toHaveBeenCalledWith({ channel: 'music', step: 1, origin: 'local-key', revision: 5 });
    expect(ack).toEqual({ ok: true, appliedAs: { channel: 'music', level: 65, muted: false, revision: 6 } });
    expect(getMixStore().getPending()).toEqual({});
  });

  it('a failed PUT keeps the local level and retries the value on reconnect', async () => {
    let fail = true;
    const put = vi.fn(async () => {
      if (fail) throw Object.assign(new Error('Network error'), { transient: true });
      return { ok: true, appliedAs: { channel: 'music', level: 65, muted: false, revision: 7 } };
    });
    routeApi({
      'GET api/v1/device/screen-a/mix': async () => serverView(5),
      'PUT api/v1/device/screen-a/mix/surface': async () => serverView(5),
      'PUT api/v1/device/screen-a/mix': put,
    });
    render(<MixProvider deviceId="screen-a" app="app-a" declaration={DECL}><Probe /></MixProvider>);
    await flush();
    let ack;
    await act(async () => { ack = await captured.apply({ channel: 'music', step: 1 }, 'remote'); });
    expect(ack).toMatchObject({ ok: true, pending: true, appliedAs: { level: 65 } });
    expect(getMixStore().getView().channels.music.level).toBe(65);
    fail = false;
    await act(async () => { ws.state.statusListeners.forEach((fn) => fn({ connected: false })); });
    await act(async () => { ws.state.statusListeners.forEach((fn) => fn({ connected: true })); });
    await flush();
    expect(put).toHaveBeenLastCalledWith({ channel: 'music', level: 65, muted: false, origin: 'system' });
    expect(getMixStore().getPending()).toEqual({});
  });

  it('a server refusal answers the code and re-reads the mix', async () => {
    let reads = 0;
    routeApi({
      'GET api/v1/device/screen-a/mix': async () => { reads += 1; return serverView(5 + reads); },
      'PUT api/v1/device/screen-a/mix/surface': async () => serverView(6),
      'PUT api/v1/device/screen-a/mix': async () => { throw Object.assign(new Error('HTTP 409'), { status: 409, body: { ok: false, code: 'MIX_LOCKED' } }); },
    });
    render(<MixProvider deviceId="screen-a" app="app-a" declaration={DECL}><Probe /></MixProvider>);
    await flush();
    let ack;
    await act(async () => { ack = await captured.apply({ channel: 'master', step: 1 }, 'remote'); });
    await flush();
    expect(ack).toEqual({ ok: false, code: 'MIX_LOCKED' });
    expect(reads).toBe(2);
    expect(getMixStore().getView().channels.master.level).toBe(70);
    expect(getMixStore().getPending()).toEqual({});
  });

  it('an unknown device id falls back to local-only', async () => {
    routeApi({
      'GET api/v1/device/screen-a/mix': async () => { throw Object.assign(new Error('HTTP 404'), { status: 404, body: { code: 'DEVICE_NOT_FOUND' } }); },
    });
    render(<MixProvider deviceId="screen-a" app="app-a" declaration={DECL}><Probe /></MixProvider>);
    await flush();
    const calls = api.DaysideAPI.mock.calls.length;
    await act(async () => { await captured.apply({ channel: 'music', level: 40 }, 'local-touch'); });
    expect(api.DaysideAPI.mock.calls.length).toBe(calls);
    expect(getMixStore().getView().channels.music.level).toBe(40);
    expect(logger.warn).toHaveBeenCalledWith('audio-mix.device-unknown', expect.objectContaining({ deviceId: 'screen-a' }));
  });

  it('with no deviceId makes no network calls and still applies locally', async () => {
    render(<MixProvider app="app-a" declaration={{ channels: [], defaultChannel: 'effects', assets: {}, safety: {} }}><Probe /></MixProvider>);
    await flush();
    let ack;
    await act(async () => { ack = await captured.apply({ channel: 'master', level: 40 }, 'local-touch'); });
    expect(ack).toMatchObject({ ok: true, appliedAs: { channel: 'master', level: 40 } });
    expect(api.DaysideAPI).not.toHaveBeenCalled();
    expect(ws.wsService.subscribe).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem('audio-mix:local:app-a')).channels.master.level).toBe(40);
  });

  it('handleMixConfig reaches the mounted provider and is UNSUPPORTED after unmount', async () => {
    const { unmount } = render(<MixProvider app="app-a" declaration={DECL}><Probe /></MixProvider>);
    let ack;
    await act(async () => { ack = await handleMixConfig({ setting: 'volume', value: 42 }); });
    expect(ack).toMatchObject({ ok: true, appliedAs: { channel: 'master', level: 40 } });
    expect(getMixStore().lastChange()).toMatchObject({ origin: 'remote' });
    unmount();
    expect(await handleMixConfig({ setting: 'volume', value: 42 })).toMatchObject({ ok: false, code: 'UNSUPPORTED' });
  });
});
