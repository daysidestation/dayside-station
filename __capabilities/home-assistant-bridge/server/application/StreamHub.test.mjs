import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { StreamHub } from './StreamHub.mjs';
import { NodeApplicationScheduler } from '#adapters/scheduling/NodeApplicationScheduler.mjs';

function fakeRes() {
  const listeners = {};
  return {
    head: null, chunks: [], ended: false, writableLength: 0, listeners,
    writeHead(status, headers) { this.head = { status, headers }; },
    write(chunk) { this.chunks.push(chunk); return true; },
    end() { this.ended = true; },
    on(event, fn) { listeners[event] = fn; },
    off(event, fn) { if (listeners[event] === fn) delete listeners[event]; },
    emit(event) { listeners[event]?.(); },
    text() { return this.chunks.join(''); },
  };
}
const H = { hid: 'home' };
const REFRESH = { type: 'refresh', scope: 'gates' };
const scheduler = new NodeApplicationScheduler();
/** The `n` of every message id written after the hello. */
const ns = res => [...res.text().matchAll(/^id: E\.(\d+)\nevent: (?!hello|resync)/gm)].map(m => Number(m[1]));

describe('StreamHub', () => {
  let hub;
  beforeEach(() => { vi.useFakeTimers(); hub = new StreamHub({ scheduler, epoch: 'E' }); });
  afterEach(() => { hub.close(); vi.useRealTimers(); });

  it('writes the SSE headers and a hello whose id is the current cursor', () => {
    hub.send(REFRESH, H);
    const res = fakeRes();
    hub.attach(res, { hid: 'home', pairingId: 'p1' });
    expect(res.head).toEqual({ status: 200, headers: {
      'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache',
      Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
    } });
    expect(res.text()).toBe('id: E.1\nevent: hello\ndata: {"cursor":"E.1"}\n\n');
  });

  it('assigns increasing ids and writes each message to every client of the household', () => {
    const a = fakeRes(); const b = fakeRes();
    hub.attach(a, { hid: 'home', pairingId: 'p1' });
    hub.attach(b, { hid: 'home', pairingId: 'p2' });
    expect(hub.send(REFRESH, H)).toBe('E.1');
    expect(hub.send({ type: 'trigger', uniqueId: 'trigger__livingroom__nfc__04a1' }, H)).toBe('E.2');
    expect(ns(a)).toEqual([1, 2]);
    expect(ns(b)).toEqual([1, 2]);
    expect(a.text()).toContain('id: E.2\nevent: trigger\ndata: {"type":"trigger","uniqueId":"trigger__livingroom__nfc__04a1"}\n\n');
  });

  it('writes a message only to the clients of its household, each with its own sequence', () => {
    const home = fakeRes(); const other = fakeRes();
    hub.attach(home, { hid: 'home', pairingId: 'p1' });
    hub.attach(other, { hid: 'home2', pairingId: 'p2' });
    hub.send(REFRESH, H);
    hub.send(REFRESH, H);
    expect(hub.send(REFRESH, { hid: 'home2' })).toBe('E.1');
    expect(ns(home)).toEqual([1, 2]);
    expect(ns(other)).toEqual([1]);
  });

  it('requires a scheduler', () => {
    expect(() => new StreamHub({ epoch: 'E' })).toThrow(TypeError);
  });

  it('refuses a message without a household or with an event type that could break the frame', () => {
    expect(() => hub.send(REFRESH)).toThrow(TypeError);
    expect(() => hub.send({ type: 'refresh\ndata: x' }, H)).toThrow(TypeError);
    expect(() => hub.send({ type: 'a\rb' }, H)).toThrow(TypeError);
    expect(() => hub.send({}, H)).toThrow(TypeError);
  });

  it('replays only the messages after a known Last-Event-ID, and hello resumes from it', () => {
    for (let i = 0; i < 5; i += 1) hub.send(REFRESH, H);
    const res = fakeRes();
    hub.attach(res, { hid: 'home', pairingId: 'p1', lastEventId: 'E.3' });
    expect(res.text().startsWith('id: E.3\nevent: hello\n')).toBe(true);
    expect(ns(res)).toEqual([4, 5]);
    expect(res.text()).not.toContain('event: resync');
  });

  it('sends resync, carrying the current cursor, when Last-Event-ID is older than the ring', () => {
    for (let i = 0; i < 205; i += 1) hub.send(REFRESH, H);
    const res = fakeRes();
    hub.attach(res, { hid: 'home', pairingId: 'p1', lastEventId: 'E.2' });
    expect(res.text()).toContain('id: E.205\nevent: resync\ndata: {}\n\n');
    expect(ns(res)).toEqual([]);
  });

  it('sends resync for an id from an earlier boot, even when that boot\'s count is lower', () => {
    const a = new StreamHub({ scheduler });
    for (let i = 0; i < 10; i += 1) a.send(REFRESH, H);
    const fromA = a.send(REFRESH, H);
    a.close();
    const b = new StreamHub({ scheduler });
    for (let i = 0; i < 60; i += 1) b.send(REFRESH, H);
    const res = fakeRes();
    b.attach(res, { hid: 'home', pairingId: 'p1', lastEventId: fromA });
    expect(res.text()).toContain('event: resync\n');
    expect(res.text()).not.toMatch(/event: refresh/);
    b.close();
  });

  it('sends resync for an id that is ahead, from another household\'s sequence, or unreadable', () => {
    hub.send(REFRESH, H);
    for (const lastEventId of ['E.900', 'abc', '7', 'E.x']) {
      const res = fakeRes();
      hub.attach(res, { hid: 'home', pairingId: 'p1', lastEventId });
      expect(res.text()).toContain('event: resync\n');
    }
  });

  it('pings every 25 s, and close stops the timer', () => {
    const res = fakeRes();
    hub.attach(res, { hid: 'home', pairingId: 'p1' });
    vi.advanceTimersByTime(24_999);
    expect(res.text()).not.toContain(': ping');
    vi.advanceTimersByTime(1);
    expect(res.text().endsWith(': ping\n\n')).toBe(true);
    hub.close();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('detach stops writes and removes its close listener', () => {
    const a = fakeRes(); const b = fakeRes();
    const detach = hub.attach(a, { hid: 'home', pairingId: 'p1' });
    hub.attach(b, { hid: 'home', pairingId: 'p2' });
    detach();
    expect(a.listeners.close).toBeUndefined();
    b.emit('close');
    hub.send(REFRESH, H);
    vi.advanceTimersByTime(25_000);
    expect(ns(a)).toEqual([]);
    expect(ns(b)).toEqual([]);
    expect(a.text()).not.toContain(': ping');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('drops a client whose write throws and keeps serving the others', () => {
    const bad = fakeRes(); const good = fakeRes();
    hub.attach(bad, { hid: 'home', pairingId: 'p1' });
    hub.attach(good, { hid: 'home', pairingId: 'p2' });
    bad.write = () => { throw new Error('socket gone'); };
    hub.send(REFRESH, H);
    hub.send(REFRESH, H);
    expect(ns(good)).toEqual([1, 2]);
  });

  it('drops and ends a client whose unsent buffer passes 1 MB', () => {
    const slow = fakeRes();
    hub.attach(slow, { hid: 'home', pairingId: 'p1' });
    hub.send(REFRESH, H);
    slow.writableLength = 1024 * 1024 + 1;
    hub.send(REFRESH, H);
    expect(slow.ended).toBe(true);
    expect(hub.isConnected('p1')).toBe(false);
    hub.send(REFRESH, H);
    expect(ns(slow)).toEqual([1, 2]);
  });

  it('stops a replay once a frame pushes the buffer past 1 MB, writing nothing to the ended response', () => {
    hub.send(REFRESH, H); hub.send(REFRESH, H); hub.send(REFRESH, H);
    const res = fakeRes();
    const afterEnd = [];
    // A real ServerResponse does not throw on a write after end: it emits an
    // 'error' later, which nothing handles and which takes the process down.
    res.write = function write(chunk) {
      if (this.ended) { afterEnd.push(chunk); return false; }
      this.chunks.push(chunk);
      if (chunk.includes('event: refresh')) this.writableLength = 2 * 1024 * 1024;
      return true;
    };
    hub.attach(res, { hid: 'home', pairingId: 'p1', lastEventId: 'E.0' });
    expect(ns(res)).toEqual([1]);
    expect(afterEnd).toEqual([]);
    expect(res.ended).toBe(true);
    expect(hub.isConnected('p1')).toBe(false);
  });

  it('disconnect ends and drops every client of one pairing', () => {
    const a = fakeRes(); const a2 = fakeRes(); const b = fakeRes();
    hub.attach(a, { hid: 'home', pairingId: 'p1' });
    hub.attach(a2, { hid: 'home', pairingId: 'p1' });
    hub.attach(b, { hid: 'home', pairingId: 'p2' });
    expect(hub.isConnected('p1')).toBe(true);
    expect(hub.disconnect('p1')).toBe(2);
    expect(a.ended && a2.ended).toBe(true);
    expect(b.ended).toBe(false);
    expect(hub.isConnected('p1')).toBe(false);
    expect(hub.isConnected('p2')).toBe(true);
    hub.send(REFRESH, H);
    expect(ns(a)).toEqual([]);
    expect(ns(b)).toEqual([1]);
  });

  it('close ends every response', () => {
    const a = fakeRes(); const b = fakeRes();
    hub.attach(a, { hid: 'home', pairingId: 'p1' });
    hub.attach(b, { hid: 'home2', pairingId: 'p2' });
    hub.close();
    expect(a.ended && b.ended).toBe(true);
  });

  it('hasClients answers per household', () => {
    expect(hub.hasClients('home')).toBe(false);
    const detach = hub.attach(fakeRes(), { hid: 'home', pairingId: 'p1' });
    expect(hub.hasClients('home')).toBe(true);
    expect(hub.hasClients('other')).toBe(false);
    detach();
    expect(hub.hasClients('home')).toBe(false);
  });
});
