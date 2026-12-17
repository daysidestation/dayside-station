import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  createRemoteMix, phoneRows, mixRefusalWords, refusalCodeOf, hasRemoteMix, SETTLE_MS,
} from './mixCommands.js';

const view = (revision, levels = {}, extra = {}) => ({
  deviceId: 'screen-a',
  revision,
  curve: { kind: 'db', rangeDb: 40 },
  step: 5,
  locks: [],
  channels: {
    master: { level: levels.master ?? 70, muted: levels.masterMuted ?? false },
    music: { level: levels.music ?? 60, muted: levels.musicMuted ?? false },
    effects: { level: levels.effects ?? 70, muted: false },
  },
  advertisement: { channels: ['master', 'music', 'effects'], step: 5, locks: [], phoneVolume: 'master' },
  ...extra,
});

const deferred = () => {
  let resolve; let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};
const flush = async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); };

function rig({ initial = view(10) } = {}) {
  const sent = [];
  const answers = [];
  const ws = { cb: null, status: null };
  const http = vi.fn((path, body, method = 'GET') => {
    if (method === 'GET') return Promise.resolve(typeof initial === 'function' ? initial() : initial);
    const d = deferred();
    sent.push({ path, body, d });
    answers.push(d);
    return d.promise;
  });
  const wsService = {
    subscribe: vi.fn((topics, cb) => { ws.topics = topics; ws.cb = cb; return () => { ws.cb = null; }; }),
    onStatusChange: vi.fn((fn) => { ws.status = fn; fn({ connected: true }); return () => {}; }),
  };
  let n = 0;
  const timers = [];
  const store = createRemoteMix({
    deviceId: 'screen-a', http, ws: wsService, randomUuid: () => `cmd-${++n}`,
    setTimeoutFn: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeoutFn: (id) => { if (timers[id - 1]) timers[id - 1].fn = null; },
  });
  return { store, http, sent, ws, timers, level: (c) => store.getState().view?.channels?.[c]?.level, st: () => store.getState() };
}

describe('mixCommands helpers', () => {
  it('rows are the advertised channels it knows, Master first, unknown ids dropped', () => {
    const v = view(1, {}, { advertisement: { channels: ['music', 'master', 'kazoo', 'effects', 'music'], phoneVolume: 'master' } });
    expect(phoneRows(v)).toEqual(['master', 'music', 'effects']);
    expect(phoneRows({ channels: {} })).toEqual([]);
  });

  it('a refusal code becomes plain words', () => {
    expect(mixRefusalWords('MIX_LOCKED')).toBe('Locked on this screen');
    expect(mixRefusalWords('WHATEVER')).toBe('The sound did not change');
    expect(refusalCodeOf({ body: { code: 'MIX_LOCKED' } })).toBe('MIX_LOCKED');
    expect(refusalCodeOf(new Error('x'))).toBeNull();
  });

  it('a browser acting as a screen has no mix', () => {
    expect(hasRemoteMix('screen-a')).toBe(true);
    expect(hasRemoteMix('browser:abcd')).toBe(false);
    expect(hasRemoteMix(null)).toBe(false);
  });
});

describe('createRemoteMix', () => {
  let r;
  beforeEach(async () => {
    r = rig();
    await r.store.start();
  });

  it('reads the view and follows device-mix:<id>', () => {
    expect(r.http).toHaveBeenCalledWith('api/v1/device/screen-a/mix');
    expect(r.ws.topics).toEqual(['device-mix:screen-a']);
    expect(r.st().status).toBe('ready');
    expect(r.level('music')).toBe(60);
    expect(r.st().advertisement.phoneVolume).toBe('master');
  });

  it('+ on Music sends PUT …/session/mix { channel, step: 1, commandId } and shows the asked level at once', async () => {
    r.store.step('music', 1);
    await flush();
    expect(r.sent).toHaveLength(1);
    expect(r.sent[0].path).toBe('api/v1/device/screen-a/session/mix');
    expect(r.sent[0].body).toEqual({ commandId: 'cmd-1', channel: 'music', step: 1 });
    expect(r.level('music')).toBe(65);
    expect(r.st().pending.music).toBe(true);
    r.sent[0].d.resolve({ ok: true, appliedAs: { channel: 'music', level: 65, muted: false, revision: 11 } });
    await flush();
    expect(r.level('music')).toBe(65);
    expect(r.st().pending.music).toBeUndefined();
  });

  it('presses wait behind the one in flight and go out in order; the row counts from what was asked', async () => {
    r.store.step('music', 1);
    r.store.step('music', 1);
    r.store.step('music', 1);
    await flush();
    expect(r.sent).toHaveLength(1);
    expect(r.level('music')).toBe(75);
    // The screen's own broadcast of the first press does not pull the row back.
    r.ws.cb({ topic: 'device-mix:screen-a', type: 'mix-changed', mix: view(11, { music: 65 }) });
    expect(r.level('music')).toBe(75);
    r.sent[0].d.resolve({ ok: true, appliedAs: { channel: 'music', level: 65, muted: false, revision: 11 } });
    await flush();
    expect(r.sent).toHaveLength(2);
    r.sent[1].d.resolve({ ok: true, appliedAs: { channel: 'music', level: 70, muted: false, revision: 12 } });
    await flush();
    r.sent[2].d.resolve({ ok: true, appliedAs: { channel: 'music', level: 75, muted: false, revision: 13 } });
    await flush();
    expect(r.sent.map((s) => s.body.step)).toEqual([1, 1, 1]);
    expect(r.level('music')).toBe(75);
    expect(r.st().view.revision).toBe(13);
  });

  it('a late broadcast with a lower revision is dropped (no jump back)', async () => {
    r.ws.cb({ topic: 'device-mix:screen-a', mix: view(20, { music: 40 }) });
    expect(r.level('music')).toBe(40);
    r.ws.cb({ topic: 'device-mix:screen-a', mix: view(19, { music: 90 }) });
    expect(r.level('music')).toBe(40);
    expect(r.st().view.revision).toBe(20);
  });

  it('MIX_LOCKED shows "Locked on this screen", drops the waiting presses and leaves the row at the screen\'s level', async () => {
    r.store.step('music', 1);
    r.store.step('music', 1);
    await flush();
    r.sent[0].d.reject(Object.assign(new Error('HTTP 502'), { status: 502, body: { code: 'MIX_LOCKED' } }));
    await flush();
    expect(r.sent).toHaveLength(1);
    expect(r.st().refusal).toEqual({ channel: 'music', code: 'MIX_LOCKED', words: 'Locked on this screen' });
    expect(r.level('music')).toBe(60);
    expect(r.st().pending.music).toBeUndefined();
    // The next press is a new question: the words go.
    r.store.step('music', -1);
    expect(r.st().refusal).toBeNull();
  });

  it('a refusal in the ack body (200 { ok: false }) is still a refusal', async () => {
    r.store.toggleMute('effects');
    await flush();
    r.sent[0].d.resolve({ ok: false, code: 'CHANNEL_NOT_DECLARED' });
    await flush();
    expect(r.st().refusal.words).toBe('This screen does not have that channel');
  });

  it('an absolute level snaps to the grid and unmutes; a run of levels collapses to the newest', async () => {
    r.store.toggleMute('master');
    r.store.setLevel('master', 33);
    r.store.setLevel('master', 52);
    await flush();
    expect(r.st().view.channels.master).toEqual({ level: 50, muted: false });
    r.sent[0].d.resolve({ ok: true, appliedAs: { channel: 'master', level: 70, muted: true, revision: 11 } });
    await flush();
    expect(r.sent.map((s) => s.body)).toEqual([
      { commandId: 'cmd-1', channel: 'master', toggleMute: true },
      { commandId: 'cmd-2', channel: 'master', level: 50 },
    ]);
  });

  it('a success with no level in the answer holds the asked value until a broadcast, or SETTLE_MS', async () => {
    r.store.step('music', -1);
    await flush();
    r.sent[0].d.resolve({ ok: true });
    await flush();
    expect(r.level('music')).toBe(55);
    const timer = r.timers.find((t) => t.ms === SETTLE_MS && t.fn);
    expect(timer).toBeTruthy();
    r.ws.cb({ topic: 'device-mix:screen-a', mix: view(11, { music: 55 }) });
    expect(r.level('music')).toBe(55);
    expect(r.st().pending.music).toBeUndefined();
  });

  it('re-reads the view after a socket reconnect', async () => {
    r.http.mockClear();
    r.ws.status({ connected: false });
    r.ws.status({ connected: true });
    await flush();
    expect(r.http).toHaveBeenCalledWith('api/v1/device/screen-a/mix');
  });
});

describe('createRemoteMix without a mix', () => {
  it('a 404 DEVICE_NOT_FOUND is "none": no rows, presses go nowhere', async () => {
    const r = rig({ initial: () => Promise.reject(Object.assign(new Error('HTTP 404'), { status: 404, body: { code: 'DEVICE_NOT_FOUND' } })) });
    await r.store.start();
    expect(r.st().status).toBe('none');
    expect(r.store.step('master', 1)).toBe(false);
    expect(r.sent).toHaveLength(0);
  });
});
