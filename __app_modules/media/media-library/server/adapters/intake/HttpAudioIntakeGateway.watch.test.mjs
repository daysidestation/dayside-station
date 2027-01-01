// @vitest-environment node
/**
 * HttpAudioIntakeGateway.watch() against a local node:http hub serving
 * GET /api/intake/events as Server-Sent Events. Real sockets: the cases
 * check reconnects, chunk boundaries and that stop() closes the connection.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import http from 'node:http';
import { createSseParser } from '../hubEvents.mjs';
import { HttpAudioIntakeGateway } from './HttpAudioIntakeGateway.mjs';

const quietLogger = { debug() {}, info() {}, warn() {}, error() {} };
const NOW = 1_800_000_000_000;

class RecordingLogger {
  entries = [];
  #log(level) { return (event, data) => this.entries.push({ level, event, data }); }
  debug = this.#log('debug');
  info = this.#log('info');
  warn = this.#log('warn');
  error = this.#log('error');
}

const VIEW = {
  id: 'kc-s24', name: "KC's S24", connected: true,
  state: { status: 'playing', position_ms: 1, track: { title: 'T', artist: 'A', album: 'B', duration_ms: 2 } },
  sampled_at: 1796791496287,
};

const waitFor = async (predicate, timeoutMs = 3000) => {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

describe('createSseParser', () => {
  const collect = () => {
    const events = [];
    return { events, parser: createSseParser((e) => events.push(e)) };
  };

  it('parses named events, ignores comments, joins multi-line data', () => {
    const { events, parser } = collect();
    parser.push(': ping\n\nevent: hello\ndata: {"a":\ndata: 1}\n\n');
    expect(events).toEqual([{ event: 'hello', data: '{"a":\n1}' }]);
  });

  it('handles chunk boundaries anywhere, including inside \\r\\n', () => {
    const { events, parser } = collect();
    const text = 'event: intake\r\ndata: {"id":"x"}\r\n\r\nevent: intake\rdata:y\r\r';
    for (const ch of text) parser.push(ch);
    expect(events).toEqual([
      { event: 'intake', data: '{"id":"x"}' },
      { event: 'intake', data: 'y' },
    ]);
  });

  it('a CRLF split after its CR does not swallow the blank line that follows', () => {
    const { events, parser } = collect();
    for (const chunk of ['data: a\r', '\n', '\n', 'data: b\n', '\n']) parser.push(chunk);
    expect(events).toEqual([{ event: 'message', data: 'a' }, { event: 'message', data: 'b' }]);
  });

  it('throws SSE_OVERSIZE past maxPendingChars, for an unfinished line or accumulated data', () => {
    const line = createSseParser(() => {}, { maxPendingChars: 10 });
    line.push('data: 12');
    expect(() => line.push('345')).toThrow(expect.objectContaining({ code: 'SSE_OVERSIZE' }));
    const data = createSseParser(() => {}, { maxPendingChars: 10 });
    data.push('data: 1234\n');
    expect(() => data.push('data: 567890\n')).toThrow(expect.objectContaining({ code: 'SSE_OVERSIZE' }));
    const fine = createSseParser(() => {}, { maxPendingChars: 10 });
    for (let i = 0; i < 5; i += 1) fine.push('data: 12345\n\n');
  });

  it('defaults the event name to message and skips data-less blocks', () => {
    const { events, parser } = collect();
    parser.push('event: hello\n\ndata: z\n\n');
    expect(events).toEqual([{ event: 'message', data: 'z' }]);
  });
});

describe('HttpAudioIntakeGateway.watch', () => {
  let server;
  let baseUrl;
  let mode;            // 'sse' (hello, then whatever the test writes) | '404'
  let clients;         // live SSE responses
  let requests;        // count of /events requests
  let closedSockets;
  let arrived;         // when each of them came
  let gateway;
  let stopWatch;

  beforeEach(async () => {
    mode = 'sse';
    clients = [];
    requests = 0;
    closedSockets = 0;
    arrived = [];
    server = http.createServer((req, res) => {
      if (req.method === 'GET' && req.url === '/api/intake/events') {
        requests += 1;
        arrived.push(performance.now());
        if (mode === '404') { res.statusCode = 404; res.end('{}'); return; }
        expect(req.headers.accept).toBe('text/event-stream');
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.flushHeaders();
        req.socket.once('close', () => { closedSockets += 1; });
        clients.push(res);
        if (mode === 'sse') res.write('event: hello\ndata: {"sources":["kc-s24"]}\n\n');
        return;
      }
      res.statusCode = 404;
      res.end();
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
    gateway = new HttpAudioIntakeGateway({
      baseUrl, logger: quietLogger, clock: () => NOW,
      watchBackoff: { initialMs: 20, maxMs: 80 },
      watchIdleTimeoutMs: 2000,
    });
  });

  afterEach(async () => {
    stopWatch?.();
    stopWatch = null;
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  });

  const record = () => {
    const changes = [];
    const statuses = [];
    return {
      changes, statuses, sources: [],
      onChange(source) { this.sources.push(source); changes.push(source.id); },
      onStatus: (s) => statuses.push(s),
    };
  };

  it('advertises supportsWatch', () => {
    expect(gateway.supportsWatch).toBe(true);
  });

  it('hello → connected; an intake event → onSource(mapped source, stamped by the clock)', async () => {
    const r = record();
    stopWatch = gateway.watch((src) => r.onChange(src), { onStatus: r.onStatus });
    await waitFor(() => r.statuses.length === 1);
    expect(r.statuses).toEqual(['connected']);
    clients[0].write(`event: intake\ndata: ${JSON.stringify(VIEW)}\n\n`);
    await waitFor(() => r.changes.length === 1);
    expect(r.sources[0]).toEqual({
      id: 'kc-s24', name: "KC's S24", connected: true,
      observation: {
        status: 'playing', positionMs: 1,
        track: { title: 'T', artist: 'A', album: 'B', durationMs: 2 },
        sampledAt: NOW,
      },
    });
  });

  it('an event split across chunks, pings and malformed data are handled', async () => {
    const r = record();
    stopWatch = gateway.watch((src) => r.onChange(src), { onStatus: r.onStatus });
    await waitFor(() => r.statuses.length === 1);
    const res = clients[0];
    res.write(': ping\n\n');
    res.write('event: intake\ndata: not json\n\n');
    res.write('event: intake\ndata: {"no":"id"}\n\n');
    const payload = `event: intake\r\ndata: ${JSON.stringify(VIEW)}\r\n\r\n`;
    res.write(payload.slice(0, 7));
    await pause(20);
    res.write(payload.slice(7, 30));
    await pause(20);
    res.write(payload.slice(30));
    await waitFor(() => r.changes.length === 1);
    await pause(20);
    expect(r.changes).toEqual(['kc-s24']);
  });

  it('server closes → disconnected, then reconnects → connected again', async () => {
    const r = record();
    stopWatch = gateway.watch((src) => r.onChange(src), { onStatus: r.onStatus });
    await waitFor(() => r.statuses.length === 1);
    clients[0].end();
    await waitFor(() => r.statuses.length === 3);
    expect(r.statuses).toEqual(['connected', 'disconnected', 'connected']);
    expect(requests).toBe(2);
  });

  it('404 (an older hub) → disconnected once, retried with doubling backoff capped at max', async () => {
    mode = '404';
    const r = record();
    const logger = new RecordingLogger();
    const g = new HttpAudioIntakeGateway({
      baseUrl, logger, watchBackoff: { initialMs: 40, maxMs: 80 },
    });
    // A hub that never connected reports 'disconnected' once so the caller
    // knows push is not available.
    stopWatch = g.watch((src) => r.onChange(src), { onStatus: r.onStatus });
    // The pauses it chose, and that it kept to them: a busy machine makes them longer, never shorter.
    await waitFor(() => arrived.length >= 4);
    const pauses = logger.entries.filter(({ event }) => event === 'intake.watch.disconnected').map(({ data }) => data.nextAttemptMs);
    expect(pauses.slice(0, 3)).toEqual([40, 80, 80]);
    // A timer may fire up to a millisecond early.
    arrived.slice(1, 4).forEach((at, i) => expect(at - arrived[i]).toBeGreaterThanOrEqual(pauses[i] - 2));
    expect(r.statuses).toEqual(['disconnected']);

    mode = 'sse';
    await waitFor(() => r.statuses.length === 2);
    expect(r.statuses).toEqual(['disconnected', 'connected']);
  });

  it('a refused connection → disconnected and keeps retrying', async () => {
    const r = record();
    const g = new HttpAudioIntakeGateway({
      baseUrl: 'http://127.0.0.1:9', logger: quietLogger, watchBackoff: { initialMs: 10, maxMs: 20 },
    });
    stopWatch = g.watch((src) => r.onChange(src), { onStatus: r.onStatus });
    await waitFor(() => r.statuses.length === 1);
    await pause(60);
    expect(r.statuses).toEqual(['disconnected']);
  });

  it('stop() closes the socket, cancels reconnects and silences callbacks', async () => {
    const r = record();
    stopWatch = gateway.watch((src) => r.onChange(src), { onStatus: r.onStatus });
    await waitFor(() => r.statuses.length === 1);
    const res = clients[0];
    stopWatch();
    await waitFor(() => closedSockets === 1);
    res.write(`event: intake\ndata: ${JSON.stringify(VIEW)}\n\n`);
    await pause(100);
    expect(r.changes).toEqual([]);
    expect(r.statuses).toEqual(['connected']);
    expect(requests).toBe(1);
  });

  it('stop() during a backoff wait cancels the reconnect', async () => {
    mode = '404';
    const r = record();
    const g = new HttpAudioIntakeGateway({
      baseUrl, logger: quietLogger, watchBackoff: { initialMs: 50, maxMs: 50 },
    });
    const stop = g.watch((src) => r.onChange(src), { onStatus: r.onStatus });
    await waitFor(() => r.statuses.length === 1);
    stop();
    await pause(120);
    expect(requests).toBe(1);
  });

  it('idle watchdog: no bytes for watchIdleTimeoutMs → abort and reconnect', async () => {
    const r = record();
    // Long enough that a busy machine has connected before it ends.
    const g = new HttpAudioIntakeGateway({
      baseUrl, logger: quietLogger, watchBackoff: { initialMs: 10, maxMs: 10 }, watchIdleTimeoutMs: 400,
    });
    // Each connection says hello then goes quiet; the watchdog must cut it.
    stopWatch = g.watch((src) => r.onChange(src), { onStatus: r.onStatus });
    await waitFor(() => r.statuses.length >= 1);
    await waitFor(() => closedSockets >= 1);
    await waitFor(() => r.statuses.length >= 3);
    expect(requests).toBeGreaterThanOrEqual(2);
    expect(r.statuses.slice(0, 3)).toEqual(['connected', 'disconnected', 'connected']);
  });

  it('pings keep the watchdog from firing', async () => {
    const r = record();
    const g = new HttpAudioIntakeGateway({
      baseUrl, logger: quietLogger, watchBackoff: { initialMs: 10, maxMs: 10 }, watchIdleTimeoutMs: 600,
    });
    stopWatch = g.watch((src) => r.onChange(src), { onStatus: r.onStatus });
    await waitFor(() => r.statuses.length === 1);
    for (let i = 0; i < 8; i += 1) {
      await pause(100);
      clients[0].write(': ping\n\n');
    }
    expect(requests).toBe(1);
    expect(r.statuses).toEqual(['connected']);
  });

  it('an oversize event (> 1 MB pending) aborts the connection and reconnects', async () => {
    const r = record();
    const logger = new RecordingLogger();
    const g = new HttpAudioIntakeGateway({
      baseUrl, logger, watchBackoff: { initialMs: 10, maxMs: 10 },
    });
    stopWatch = g.watch((src) => r.onChange(src), { onStatus: r.onStatus });
    await waitFor(() => r.statuses.length === 1);
    const chunk = 'x'.repeat(64 * 1024);
    clients[0].write('event: intake\ndata: ');
    for (let i = 0; i < 17 && !clients[0].destroyed; i += 1) clients[0].write(chunk);
    await waitFor(() => r.statuses.length >= 3);
    expect(r.statuses.slice(0, 3)).toEqual(['connected', 'disconnected', 'connected']);
    expect(r.changes).toEqual([]);
    const lost = logger.entries.find((e) => e.event === 'intake.watch.disconnected');
    expect(lost.data.reason).toBe('oversize');
  });

  it('logs the first lost connection of a streak at warn, later ones at debug, reset by hello', async () => {
    mode = '404';
    const logger = new RecordingLogger();
    const g = new HttpAudioIntakeGateway({
      baseUrl, logger, watchBackoff: { initialMs: 10, maxMs: 10 },
    });
    const r = record();
    stopWatch = g.watch((src) => r.onChange(src), { onStatus: r.onStatus });
    await waitFor(() => requests >= 3);
    const lost = () => logger.entries.filter((e) => e.event === 'intake.watch.disconnected').map((e) => e.level);
    expect(lost()[0]).toBe('warn');
    expect(lost().slice(1).every((l) => l === 'debug')).toBe(true);
    mode = 'sse';
    await waitFor(() => r.statuses.includes('connected'));
    clients.at(-1).end();
    await waitFor(() => lost().filter((l) => l === 'warn').length === 2);
  });

  it('a throwing callback does not break the stream', async () => {
    const changes = [];
    stopWatch = gateway.watch((id) => { changes.push(id); throw new Error('boom'); }, {
      onStatus: () => { throw new Error('boom'); },
    });
    await waitFor(() => clients.length === 1);
    clients[0].write(`event: intake\ndata: ${JSON.stringify(VIEW)}\n\n`);
    clients[0].write(`event: intake\ndata: ${JSON.stringify(VIEW)}\n\n`);
    await waitFor(() => changes.length === 2);
    expect(requests).toBe(1);
  });
});
