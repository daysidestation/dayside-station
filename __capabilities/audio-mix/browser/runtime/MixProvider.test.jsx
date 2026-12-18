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
    expect(legacyImport).toHaveBeenCalledWith({ previousVersion: null });
    expect(imported).toHaveBeenCalledTimes(1);
    expect(imported).toHaveBeenCalledWith({ channels: { master: { level: 30, muted: false } }, contentTrims: { 'plex:1': -3 } });
    expect(getMixStore().getView().channels.master.level).toBe(30);
  });

  it('a migrated mix from an older import version is imported once more by a newer importer, with its version and replaces', async () => {
    const data = { version: 2, channels: { video: { level: 90 } }, contentTrims: { 'plex:1': -3 }, replaces: { channels: { video: [{ level: 10 }] }, contentTrims: { 'plex:1': [12] } } };
    const legacyImport = Object.assign(vi.fn(() => data), { version: 2 });
    const imported = vi.fn(async () => ({ ok: true, seeded: true, view: serverView(7, {}, { importVersion: 2 }) }));
    routeApi({
      'GET api/v1/device/screen-a/mix': async () => serverView(4, {}, { importVersion: 1 }),
      'PUT api/v1/device/screen-a/mix/surface': async () => serverView(5, {}, { importVersion: 1 }),
      'POST api/v1/device/screen-a/mix/import': imported,
    });
    render(<MixProvider deviceId="screen-a" app="app-a" declaration={DECL} legacyImport={legacyImport}><Probe /></MixProvider>);
    await flush();
    expect(imported).toHaveBeenCalledTimes(1);
    expect(imported).toHaveBeenCalledWith(data);
    expect(legacyImport).toHaveBeenCalledWith({ previousVersion: 1 });
    expect(getMixStore().getView().revision).toBe(7);
  });

  it('a mix already at the importer\'s version (or a server with no importVersion) is not re-imported', async () => {
    for (const extra of [{ importVersion: 2 }, {}]) {
      __resetMixStoreForTests();
      api.DaysideAPI.mockReset();
      const legacyImport = Object.assign(vi.fn(() => ({ version: 2, channels: {}, contentTrims: {} })), { version: 2 });
      routeApi({
        'GET api/v1/device/screen-a/mix': async () => serverView(4, {}, extra),
        'PUT api/v1/device/screen-a/mix/surface': async () => serverView(5, {}, extra),
      });
      const { unmount } = render(<MixProvider deviceId="screen-a" app="app-a" declaration={DECL} legacyImport={legacyImport}><Probe /></MixProvider>);
      await flush();
      expect(legacyImport).not.toHaveBeenCalled();
      expect(api.DaysideAPI.mock.calls.some(([p]) => p.endsWith('/mix/import'))).toBe(false);
      unmount();
    }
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

  it('a system-origin local change is sent as local-touch (the server takes only remote|local-touch|local-key)', async () => {
    const put = vi.fn(async () => ({ ok: true, appliedAs: { channel: 'music', level: 65, muted: false, revision: 6 } }));
    routeApi({
      'GET api/v1/device/screen-a/mix': async () => serverView(5),
      'PUT api/v1/device/screen-a/mix/surface': async () => serverView(5),
      'PUT api/v1/device/screen-a/mix': put,
    });
    render(<MixProvider deviceId="screen-a" app="app-a" declaration={DECL}><Probe /></MixProvider>);
    await flush();
    await act(async () => { await captured.apply({ channel: 'music', step: 1 }, 'system'); });
    expect(put).toHaveBeenCalledWith({ channel: 'music', step: 1, origin: 'local-touch', revision: 5 });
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
    expect(put).toHaveBeenLastCalledWith({ channel: 'music', level: 65, muted: false, origin: 'local-touch' });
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

  it('setContentTrim lays the trim over the view at once, PUTs it, and takes the answered view', async () => {
    const put = deferred();
    const body = vi.fn(() => put.promise);
    routeApi({
      'GET api/v1/device/screen-a/mix': async () => serverView(5, {}, { contentTrims: { 'plex:show:9': -19.1 } }),
      'PUT api/v1/device/screen-a/mix/surface': async () => serverView(5, {}, { contentTrims: { 'plex:show:9': -19.1 } }),
      'PUT api/v1/device/screen-a/mix/content-trim': body,
    });
    render(<MixProvider deviceId="screen-a" app="app-a" declaration={DECL}><Probe /></MixProvider>);
    await flush();
    let ack;
    let done;
    act(() => { done = captured.setContentTrim('plex:show:9', 2.5).then((r) => { ack = r; }); });
    expect(getMixStore().getView().contentTrims['plex:show:9']).toBe(2.5);
    expect(body).toHaveBeenCalledWith({ selector: 'plex:show:9', db: 2.5, origin: 'local-touch' });
    // A frame from before the write must not take the trim back while it is in flight.
    await act(async () => { deliver({ topic: 'device-mix:screen-a', mix: serverView(5, {}, { contentTrims: { 'plex:show:9': -19.1 } }) }); });
    expect(getMixStore().getView().contentTrims['plex:show:9']).toBe(2.5);
    await act(async () => { put.resolve({ ok: true, selector: 'plex:show:9', db: 2.5, previous: -19.1, view: serverView(5, {}, { contentTrims: { 'plex:show:9': 2.5 } }) }); await done; });
    expect(ack).toEqual({ ok: true, selector: 'plex:show:9', db: 2.5, previous: -19.1 });
    expect(getMixStore().getPendingTrims()).toEqual({});
    expect(getMixStore().getView().contentTrims['plex:show:9']).toBe(2.5);
  });

  it('a refused content trim is dropped and the mix re-read; with no deviceId it applies locally', async () => {
    routeApi({
      'GET api/v1/device/screen-a/mix': async () => serverView(5, {}, { contentTrims: { 'plex:show:9': -19.1 } }),
      'PUT api/v1/device/screen-a/mix/surface': async () => serverView(5, {}, { contentTrims: { 'plex:show:9': -19.1 } }),
      'PUT api/v1/device/screen-a/mix/content-trim': async () => { throw Object.assign(new Error('HTTP 404'), { status: 404, body: { ok: false, code: 'NO_MIX' } }); },
    });
    const { unmount } = render(<MixProvider deviceId="screen-a" app="app-a" declaration={DECL}><Probe /></MixProvider>);
    await flush();
    let ack;
    await act(async () => { ack = await captured.setContentTrim('plex:show:9', 0); });
    await flush();
    expect(ack).toEqual({ ok: false, code: 'NO_MIX' });
    expect(getMixStore().getView().contentTrims['plex:show:9']).toBe(-19.1);
    unmount();

    __resetMixStoreForTests();
    render(<MixProvider app="app-b" declaration={DECL}><Probe /></MixProvider>);
    await act(async () => { ack = await captured.setContentTrim('plex:show:9', -3); });
    expect(ack).toMatchObject({ ok: true, db: -3 });
    expect(getMixStore().getView().contentTrims['plex:show:9']).toBe(-3);
  });

  it('a device with no mix yet (NO_MIX) declares its surface, which gives it one', async () => {
    const declared = vi.fn(async () => serverView(1, { music: 35 }));
    routeApi({
      'GET api/v1/device/screen-a/mix': async () => { throw Object.assign(new Error('HTTP 404'), { status: 404, body: { code: 'NO_MIX' } }); },
      'PUT api/v1/device/screen-a/mix/surface': declared,
    });
    render(<MixProvider deviceId="screen-a" app="app-a" declaration={DECL}><Probe /></MixProvider>);
    await flush();
    expect(declared).toHaveBeenCalledWith({ app: 'app-a', channels: ['music', 'effects'] });
    expect(getMixStore().getView().channels.music.level).toBe(35);
    expect(logger.warn).not.toHaveBeenCalledWith('audio-mix.device-unknown', expect.anything());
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

  it('seeds from `defaults` over the code defaults when there is no cache (a cache still wins)', () => {
    render(<MixProvider app="app-a" declaration={DECL} defaults={{ master: 45, music: 20 }}><Probe /></MixProvider>);
    expect(getMixStore().getView().channels).toMatchObject({ master: { level: 45 }, music: { level: 20 }, effects: { level: 70 } });
    cleanup(); __resetMixStoreForTests();
    localStorage.setItem('audio-mix:local:app-a', JSON.stringify(serverView(3, { master: 35 })));
    render(<MixProvider app="app-a" declaration={DECL} defaults={{ master: 45 }}><Probe /></MixProvider>);
    expect(getMixStore().getView().channels.master.level).toBe(35);
  });

  it('local `locks` refuse changes even when the server view reports none, and a locked Master reads 100', async () => {
    routeApi({
      'GET api/v1/device/screen-a/mix': async () => serverView(5, { master: 40 }),
      'PUT api/v1/device/screen-a/mix/surface': async () => serverView(5, { master: 40 }),
    });
    render(<MixProvider deviceId="screen-a" app="app-a" declaration={DECL} locks={['master']}><Probe /></MixProvider>);
    await flush();
    expect(getMixStore().getView().channels.master).toEqual({ level: 100, muted: false });
    expect(getMixStore().getView().locks).toEqual(['master']);
    let ack;
    await act(async () => { ack = await captured.apply({ channel: 'master', toggleMute: true }, 'local-key'); });
    expect(ack).toMatchObject({ ok: false, code: 'MIX_LOCKED' });
    await act(async () => { ack = await captured.apply({ channel: 'music', step: 1 }, 'local-key'); });
    expect(ack.ok).toBe(true);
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

  describe('fix round 1', () => {
    afterEach(() => vi.useRealTimers());
    const offline = () => Object.assign(new Error('Network error'), { transient: true });

    it('offline taps and a concurrent phone change are both reflected after reconnect', async () => {
      let up = true;
      let server = serverView(5);
      const put = vi.fn(async (body) => {
        if (!up) throw offline();
        const rev = server.revision + 1;
        server = { ...server, revision: rev, channels: { ...server.channels, [body.channel]: { level: body.level, muted: body.muted ?? false } } };
        return { ok: true, appliedAs: { channel: body.channel, level: body.level, muted: false, revision: rev } };
      });
      routeApi({
        'GET api/v1/device/screen-a/mix': async () => server,
        'PUT api/v1/device/screen-a/mix/surface': async () => server,
        'PUT api/v1/device/screen-a/mix': put,
      });
      render(<MixProvider deviceId="screen-a" app="app-a" declaration={DECL}><Probe /></MixProvider>);
      await flush();
      up = false;
      await act(async () => { await captured.apply({ channel: 'master', level: 40 }, 'local-key'); });
      await act(async () => { await captured.apply({ channel: 'master', level: 35 }, 'local-key'); });
      // The phone changed music on the server meanwhile (offline fallback); its frame arrives.
      server = { ...server, revision: 6, channels: { ...server.channels, music: { level: 25, muted: false } } };
      act(() => deliver({ topic: 'device-mix:screen-a', type: 'mix-changed', mix: server, change: { channel: 'music', origin: 'remote', revision: 6 } }));
      expect(getMixStore().getView().channels).toMatchObject({ master: { level: 35 }, music: { level: 25 } });
      up = true;
      await act(async () => { ws.state.statusListeners.forEach((fn) => fn({ connected: false })); });
      await act(async () => { ws.state.statusListeners.forEach((fn) => fn({ connected: true })); });
      await flush();
      expect(put).toHaveBeenLastCalledWith({ channel: 'master', level: 35, muted: false, origin: 'local-touch' });
      expect(getMixStore().getPending()).toEqual({});
      expect(getMixStore().getView().channels).toMatchObject({ master: { level: 35 }, music: { level: 25 } });
      expect(getMixStore().getView().revision).toBe(7);
    });

    it('a remote command forwards its commandId on the write and on the resend after a failure', async () => {
      let fail = true;
      const put = vi.fn(async (body) => {
        if (fail) throw offline();
        return { ok: true, appliedAs: { channel: body.channel, level: 65, muted: false, revision: 6 } };
      });
      routeApi({
        'GET api/v1/device/screen-a/mix': async () => serverView(5),
        'PUT api/v1/device/screen-a/mix/surface': async () => serverView(5),
        'PUT api/v1/device/screen-a/mix': put,
      });
      render(<MixProvider deviceId="screen-a" app="app-a" declaration={DECL}><Probe /></MixProvider>);
      await flush();
      await act(async () => { await handleMixConfig({ setting: 'mix', value: { channel: 'music', step: 1 }, commandId: 'cmd-7' }); });
      expect(put).toHaveBeenLastCalledWith({ channel: 'music', step: 1, origin: 'remote', revision: 5, commandId: 'cmd-7' });
      fail = false;
      await act(async () => { ws.state.statusListeners.forEach((fn) => fn({ connected: false })); });
      await act(async () => { ws.state.statusListeners.forEach((fn) => fn({ connected: true })); });
      await flush();
      expect(put).toHaveBeenLastCalledWith({ channel: 'music', level: 65, muted: false, origin: 'local-touch', commandId: 'cmd-7' });
      expect(getMixStore().getPending()).toEqual({});
    });

    it('a failed write is retried on a backoff timer with the socket up', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      let fail = true;
      const put = vi.fn(async (body) => {
        if (fail) throw offline();
        return { ok: true, appliedAs: { channel: body.channel, level: body.level ?? 65, muted: false, revision: 6 } };
      });
      routeApi({
        'GET api/v1/device/screen-a/mix': async () => serverView(5),
        'PUT api/v1/device/screen-a/mix/surface': async () => serverView(5),
        'PUT api/v1/device/screen-a/mix': put,
      });
      render(<MixProvider deviceId="screen-a" app="app-a" declaration={DECL}><Probe /></MixProvider>);
      await flush();
      await act(async () => { await captured.apply({ channel: 'music', step: 1 }, 'remote'); });
      expect(put).toHaveBeenCalledTimes(1);
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      expect(put).toHaveBeenCalledTimes(2); // retried, still failing
      fail = false;
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      await flush();
      expect(put).toHaveBeenLastCalledWith({ channel: 'music', level: 65, muted: false, origin: 'local-touch' });
      expect(getMixStore().getPending()).toEqual({});
    });

    it('a failed boot GET is retried on a timer: declare and import still happen', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      let gets = 0;
      const imported = vi.fn(async () => ({ ok: true, seeded: true, view: serverView(7, {}, { migrated: true }) }));
      routeApi({
        'GET api/v1/device/screen-a/mix': async () => {
          gets += 1;
          if (gets === 1) throw Object.assign(new Error('HTTP 502'), { status: 502, transient: true });
          return serverView(5, {}, { migrated: false });
        },
        'PUT api/v1/device/screen-a/mix/surface': async () => serverView(6, {}, { migrated: false }),
        'POST api/v1/device/screen-a/mix/import': imported,
      });
      render(<MixProvider deviceId="screen-a" app="app-a" declaration={DECL} legacyImport={() => null}><Probe /></MixProvider>);
      await flush();
      expect(gets).toBe(1);
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      await flush();
      expect(gets).toBe(2);
      expect(api.DaysideAPI).toHaveBeenCalledWith('api/v1/device/screen-a/mix/surface', expect.any(Object), 'PUT');
      expect(imported).toHaveBeenCalledTimes(1);
      expect(getMixStore().getView().revision).toBe(7);
    });

    it('a declared channel missing from the boot GET keeps its seeded level (never unity)', async () => {
      const pending = deferred();
      routeApi({
        'GET api/v1/device/screen-a/mix': async () => ({ ...serverView(4), channels: { master: { level: 50, muted: false } } }),
        'PUT api/v1/device/screen-a/mix/surface': () => pending.promise,
      });
      render(<MixProvider deviceId="screen-a" app="app-a" declaration={DECL}><Probe /></MixProvider>);
      await flush();
      expect(getMixStore().getView().channels.master.level).toBe(50);
      expect(getMixStore().getView().channels.music).toEqual({ level: 60, muted: false });
      expect(getMixStore().getView().channels.effects).toEqual({ level: 70, muted: false });
    });

    it('a boot GET older than a frame already taken is ignored', async () => {
      const get = deferred();
      routeApi({
        'GET api/v1/device/screen-a/mix': () => get.promise,
        'PUT api/v1/device/screen-a/mix/surface': async () => serverView(8, { music: 30 }),
      });
      render(<MixProvider deviceId="screen-a" app="app-a" declaration={DECL}><Probe /></MixProvider>);
      act(() => deliver({ topic: 'device-mix:screen-a', type: 'mix-changed', mix: serverView(8, { music: 30 }), change: { channel: 'music', origin: 'remote', revision: 8 } }));
      await act(async () => { get.resolve(serverView(7, { music: 90 })); });
      await flush();
      expect(getMixStore().getView().channels.music.level).toBe(30);
      expect(getMixStore().getView().revision).toBe(8);
    });

    it('a remount on another device never writes its view under the first key or sends the first one\'s pending values', async () => {
      const putsA = vi.fn(async () => { throw offline(); });
      const putsB = vi.fn(async () => ({ ok: true, appliedAs: {} }));
      routeApi({
        'GET api/v1/device/screen-a/mix': async () => serverView(5, { master: 20 }),
        'PUT api/v1/device/screen-a/mix/surface': async () => serverView(5, { master: 20 }),
        'PUT api/v1/device/screen-a/mix': putsA,
        'GET api/v1/device/screen-b/mix': async () => ({ ...serverView(3, { master: 90 }), deviceId: 'screen-b' }),
        'PUT api/v1/device/screen-b/mix/surface': async () => ({ ...serverView(3, { master: 90 }), deviceId: 'screen-b' }),
        'PUT api/v1/device/screen-b/mix': putsB,
      });
      const { rerender } = render(<MixProvider deviceId="screen-a" app="app-a" declaration={DECL}><Probe /></MixProvider>);
      await flush();
      await act(async () => { await captured.apply({ channel: 'master', level: 25 }, 'local-key'); });
      rerender(<MixProvider deviceId="screen-b" app="app-a" declaration={DECL}><Probe /></MixProvider>);
      await flush();
      expect(getMixStore().getView().channels.master.level).toBe(90);
      expect(JSON.parse(localStorage.getItem('audio-mix:screen-a')).channels.master.level).toBe(25);
      expect(JSON.parse(localStorage.getItem('audio-mix:screen-b')).channels.master.level).toBe(90);
      expect(putsB).not.toHaveBeenCalled();
      expect(getMixStore().getPending()).toEqual({});
    });
  });
});
