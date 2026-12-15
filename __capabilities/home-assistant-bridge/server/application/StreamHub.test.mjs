import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { StreamHub } from './StreamHub.mjs';

function fakeRes() {
  const listeners = {};
  return {
    head: null, chunks: [], ended: false,
    writeHead(status, headers) { this.head = { status, headers }; },
    write(chunk) { this.chunks.push(chunk); return true; },
    end() { this.ended = true; },
    on(event, fn) { listeners[event] = fn; },
    emit(event) { listeners[event]?.(); },
    text() { return this.chunks.join(''); },
  };
}
const ids = res => [...res.text().matchAll(/^id: (\d+)$/gm)].map(m => Number(m[1]));

describe('StreamHub', () => {
  let hub;
  beforeEach(() => { vi.useFakeTimers(); hub = new StreamHub(); });
  afterEach(() => { hub.close(); vi.useRealTimers(); });

  it('writes the SSE headers and a hello carrying the current sequence', () => {
    hub.send({ type: 'refresh', scope: 'gates' });
    const res = fakeRes();
    hub.attach(res, { pairingId: 'p1' });
    expect(res.head).toEqual({ status: 200, headers: {
      'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache',
      Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
    } });
    expect(res.text()).toBe('event: hello\ndata: {"seq":1}\n\n');
  });

  it('assigns increasing ids and writes each message to every client', () => {
    const a = fakeRes(); const b = fakeRes();
    hub.attach(a, { pairingId: 'p1' });
    hub.attach(b, { pairingId: 'p2' });
    expect(hub.send({ type: 'refresh', scope: 'gates' })).toBe(1);
    expect(hub.send({ type: 'trigger', uniqueId: 'trigger__livingroom__nfc__04a1' })).toBe(2);
    expect(ids(a)).toEqual([1, 2]);
    expect(ids(b)).toEqual([1, 2]);
    expect(a.text()).toContain('id: 2\nevent: trigger\ndata: {"type":"trigger","uniqueId":"trigger__livingroom__nfc__04a1"}\n\n');
  });

  it('replays only the messages after a known lastEventId', () => {
    for (let i = 0; i < 5; i += 1) hub.send({ type: 'refresh', scope: 'gates' });
    const res = fakeRes();
    hub.attach(res, { pairingId: 'p1', lastEventId: '3' });
    expect(ids(res)).toEqual([4, 5]);
    expect(res.text()).not.toContain('event: resync');
  });

  it('sends resync when lastEventId is older than the ring buffer', () => {
    for (let i = 0; i < 205; i += 1) hub.send({ type: 'refresh', scope: 'gates' });
    const res = fakeRes();
    hub.attach(res, { pairingId: 'p1', lastEventId: '2' });
    expect(res.text()).toContain('event: resync\n');
    expect(ids(res)).toEqual([]);
  });

  it('sends resync when lastEventId is ahead of the hub (the server restarted) or unreadable', () => {
    hub.send({ type: 'refresh', scope: 'gates' });
    const ahead = fakeRes();
    hub.attach(ahead, { pairingId: 'p1', lastEventId: '900' });
    expect(ahead.text()).toContain('event: resync\n');
    const junk = fakeRes();
    hub.attach(junk, { pairingId: 'p1', lastEventId: 'abc' });
    expect(junk.text()).toContain('event: resync\n');
  });

  it('pings every 25 s', () => {
    const res = fakeRes();
    hub.attach(res, { pairingId: 'p1' });
    vi.advanceTimersByTime(24_999);
    expect(res.text()).not.toContain(': ping');
    vi.advanceTimersByTime(1);
    expect(res.text().endsWith(': ping\n\n')).toBe(true);
  });

  it('stops writing to a detached or disconnected client', () => {
    const a = fakeRes(); const b = fakeRes();
    const detach = hub.attach(a, { pairingId: 'p1' });
    hub.attach(b, { pairingId: 'p2' });
    detach();
    b.emit('close');
    hub.send({ type: 'refresh', scope: 'gates' });
    vi.advanceTimersByTime(25_000);
    expect(ids(a)).toEqual([]);
    expect(ids(b)).toEqual([]);
    expect(a.text()).not.toContain(': ping');
  });

  it('drops a client whose write throws and keeps serving the others', () => {
    const bad = fakeRes(); const good = fakeRes();
    hub.attach(bad, { pairingId: 'p1' });
    hub.attach(good, { pairingId: 'p2' });
    bad.write = () => { throw new Error('socket gone'); };
    hub.send({ type: 'refresh', scope: 'gates' });
    hub.send({ type: 'refresh', scope: 'gates' });
    expect(ids(good)).toEqual([1, 2]);
  });

  it('close ends every response', () => {
    const a = fakeRes(); const b = fakeRes();
    hub.attach(a, { pairingId: 'p1' });
    hub.attach(b, { pairingId: 'p2' });
    hub.close();
    expect(a.ended && b.ended).toBe(true);
  });
});
