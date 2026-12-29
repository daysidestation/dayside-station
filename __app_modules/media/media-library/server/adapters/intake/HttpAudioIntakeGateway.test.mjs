// @vitest-environment node
/**
 * HttpAudioIntakeGateway against a local node:http hub on 127.0.0.1:<port 0>.
 * A real socket is needed: the stream case checks that aborting the caller's
 * signal closes the hub's endless response.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import http from 'node:http';
import { HttpAudioIntakeGateway } from './HttpAudioIntakeGateway.mjs';
import { IAudioIntakeGateway } from '../../application/intake/ports/IAudioIntakeGateway.mjs';
import { InfrastructureError } from '#system/utils/errors/InfrastructureError.mjs';
import { HttpClient } from '#system/services/HttpClient.mjs';

const quietLogger = { debug() {}, info() {}, warn() {}, error() {} };

const S24 = {
  id: 'kc-s24', name: "KC's S24", connected: true,
  state: {
    status: 'paused', position_ms: 1945716,
    track: { title: 'Endurance', artist: 'Alfred Lansing', album: 'Endurance', duration_ms: 37267805 },
  },
  sampled_at: 1796791496287,
};
const IDLE = { id: 'tablet', name: 'Tablet', connected: false, state: null, sampled_at: 1796791496287 };
const SPARSE = {
  id: 'sparse', name: 'Sparse', connected: true,
  state: { status: 'playing', position_ms: null, track: { title: null, artist: null, album: null, duration_ms: null } },
  sampled_at: 1,
};

const json = (res, status, body) => {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
};

describe('HttpAudioIntakeGateway', () => {
  let server;
  let baseUrl;
  let commands;
  let streamClosed;
  let gateway;
  const NOW = 1_800_000_000_000;

  beforeEach(async () => {
    commands = [];
    streamClosed = new Promise((resolve) => { server = http.createServer((req, res) => route(req, res, resolve)); });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
    gateway = new HttpAudioIntakeGateway({
      baseUrl, httpClient: new HttpClient({ logger: quietLogger }), clock: () => NOW, logger: quietLogger,
    });
  });

  afterEach(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  });

  function route(req, res, onStreamClosed) {
    const url = req.url;
    if (req.method === 'GET' && url === '/api/intake') return json(res, 200, { sources: [S24, IDLE, SPARSE] });
    if (req.method === 'GET' && url === '/api/intake/kc-s24/state') return json(res, 200, S24);
    if (req.method === 'GET' && url === '/api/intake/tablet/state') return json(res, 200, IDLE);
    if (req.method === 'GET' && url === '/api/intake/ghost/state') return json(res, 404, { ok: false, error: 'unknown intake source' });
    if (req.method === 'GET' && url === '/api/intake/broken/state') return json(res, 500, { ok: false });
    if (req.method === 'GET' && url === '/api/intake/garbled/state') { res.statusCode = 200; return res.end('not json'); }
    if (req.method === 'GET' && url === '/api/intake/slow/state') return undefined; // never answers
    const command = url.match(/^\/api\/intake\/([^/]+)\/command$/);
    if (req.method === 'POST' && command) {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        commands.push({ id: command[1], body: JSON.parse(body), type: req.headers['content-type'] });
        if (command[1] === 'refuse') return json(res, 502, { ok: false, error: 'phone refused' });
        if (command[1] === 'ghost') return json(res, 404, { ok: false, error: 'unknown intake source' });
        return json(res, 200, { ok: true });
      });
      return undefined;
    }
    if (req.method === 'GET' && url === '/api/intake/kc-s24/stream.mp3') {
      res.writeHead(200, { 'Content-Type': 'audio/mpeg' });
      res.write(Buffer.from('ID3'));
      res.write(Buffer.from('frame'));
      req.on('close', onStreamClosed);
      return undefined; // held open, like the live stream
    }
    if (req.method === 'GET' && url === '/api/intake/quiet/stream.mp3') return json(res, 503, { ok: false, error: 'no audio' });
    if (req.method === 'GET' && url === '/api/intake/ghost/stream.mp3') return json(res, 404, { ok: false, error: 'unknown intake source' });
    return json(res, 418, { ok: false });
  }

  const codeOf = (promise) => promise.then(() => null, (err) => err);

  it('is an IAudioIntakeGateway', () => {
    expect(gateway).toBeInstanceOf(IAudioIntakeGateway);
  });

  it('requires a baseUrl', () => {
    expect(() => new HttpAudioIntakeGateway({ httpClient: {} })).toThrow(InfrastructureError);
  });

  describe('listSources', () => {
    it('maps every source, stamping sampledAt with the backend clock', async () => {
      const sources = await gateway.listSources();
      expect(sources).toEqual([
        {
          id: 'kc-s24', name: "KC's S24", connected: true,
          observation: {
            status: 'paused', positionMs: 1945716,
            track: { title: 'Endurance', artist: 'Alfred Lansing', album: 'Endurance', durationMs: 37267805 },
            sampledAt: NOW,
          },
        },
        { id: 'tablet', name: 'Tablet', connected: false, observation: null },
        {
          id: 'sparse', name: 'Sparse', connected: true,
          observation: {
            status: 'playing', positionMs: null,
            track: { title: null, artist: null, album: null, durationMs: null },
            sampledAt: NOW,
          },
        },
      ]);
    });

    it('throws INTAKE_NETWORK_ERROR when the hub is unreachable', async () => {
      const closed = http.createServer();
      await new Promise((r) => closed.listen(0, '127.0.0.1', r));
      const port = closed.address().port;
      await new Promise((r) => closed.close(r));
      const offline = new HttpAudioIntakeGateway({
        baseUrl: `http://127.0.0.1:${port}`, httpClient: new HttpClient({ logger: quietLogger }), logger: quietLogger,
      });
      const err = await codeOf(offline.listSources());
      expect(err).toBeInstanceOf(InfrastructureError);
      expect(err.code).toBe('INTAKE_NETWORK_ERROR');
    });
  });

  describe('readSource', () => {
    it('maps one source', async () => {
      const source = await gateway.readSource('kc-s24');
      expect(source.id).toBe('kc-s24');
      expect(source.observation.sampledAt).toBe(NOW);
      expect(source.observation.track.durationMs).toBe(37267805);
    });

    it('maps a null state to a null observation', async () => {
      expect((await gateway.readSource('tablet')).observation).toBeNull();
    });

    it('answers null for an unknown source (404)', async () => {
      expect(await gateway.readSource('ghost')).toBeNull();
    });

    it('answers null for an id that cannot be put in a URL, without asking the hub', async () => {
      expect(await gateway.readSource('../admin')).toBeNull();
      expect(await gateway.readSource('KC S24')).toBeNull();
    });

    it('throws INTAKE_HTTP_ERROR with the status on a 5xx', async () => {
      const err = await codeOf(gateway.readSource('broken'));
      expect(err).toBeInstanceOf(InfrastructureError);
      expect(err.code).toBe('INTAKE_HTTP_ERROR');
      expect(err.context.status).toBe(500);
    });

    it('throws INTAKE_BAD_RESPONSE on an unparseable body', async () => {
      const err = await codeOf(gateway.readSource('garbled'));
      expect(err.code).toBe('INTAKE_BAD_RESPONSE');
    });

    it('throws INTAKE_TIMEOUT when the hub does not answer in time', async () => {
      const impatient = new HttpAudioIntakeGateway({
        baseUrl, httpClient: new HttpClient({ logger: quietLogger }), requestTimeoutSec: 0.1, logger: quietLogger,
      });
      const err = await codeOf(impatient.readSource('slow'));
      expect(err.code).toBe('INTAKE_TIMEOUT');
    });
  });

  describe('send', () => {
    it('posts the command as JSON', async () => {
      await gateway.send('kc-s24', 'pause');
      expect(commands).toEqual([{ id: 'kc-s24', body: { command: 'pause' }, type: 'application/json' }]);
    });

    it('throws INTAKE_HTTP_ERROR when the phone refuses (502)', async () => {
      const err = await codeOf(gateway.send('refuse', 'play'));
      expect(err).toBeInstanceOf(InfrastructureError);
      expect(err.code).toBe('INTAKE_HTTP_ERROR');
      expect(err.context.status).toBe(502);
    });

    it('throws INTAKE_HTTP_ERROR on 404', async () => {
      const err = await codeOf(gateway.send('ghost', 'play'));
      expect(err.code).toBe('INTAKE_HTTP_ERROR');
      expect(err.context.status).toBe(404);
    });

    it('throws INTAKE_BAD_ID without asking the hub', async () => {
      const err = await codeOf(gateway.send('a/b', 'play'));
      expect(err.code).toBe('INTAKE_BAD_ID');
      expect(commands).toEqual([]);
    });
  });

  describe('openStream', () => {
    it('returns the live audio as a Node Readable with its content type', async () => {
      const controller = new AbortController();
      const { stream, contentType } = await gateway.openStream('kc-s24', { signal: controller.signal });
      expect(contentType).toBe('audio/mpeg');
      const received = [];
      await new Promise((resolve) => {
        stream.on('data', (chunk) => {
          received.push(chunk);
          if (Buffer.concat(received).toString() === 'ID3frame') resolve();
        });
      });
      expect(Buffer.concat(received).toString()).toBe('ID3frame');
      controller.abort();
      await streamClosed; // the hub saw the connection go
      await new Promise((resolve) => (stream.destroyed ? resolve() : stream.once('close', resolve)));
      expect(stream.destroyed).toBe(true);
    });

    it('throws INTAKE_NO_AUDIO on 503', async () => {
      const err = await codeOf(gateway.openStream('quiet', {}));
      expect(err).toBeInstanceOf(InfrastructureError);
      expect(err.code).toBe('INTAKE_NO_AUDIO');
    });

    it('throws INTAKE_UNKNOWN_SOURCE on 404', async () => {
      const err = await codeOf(gateway.openStream('ghost', {}));
      expect(err.code).toBe('INTAKE_UNKNOWN_SOURCE');
    });

    it('throws INTAKE_BAD_ID for an id that cannot be put in a URL', async () => {
      const err = await codeOf(gateway.openStream('../etc', {}));
      expect(err.code).toBe('INTAKE_BAD_ID');
    });
  });
});
