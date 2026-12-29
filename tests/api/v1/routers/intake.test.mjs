/**
 * tests/api/v1/routers/intake.test.mjs
 *
 * Exercises createIntakeRouter via Supertest (JSON routes) and a real HTTP
 * server (stream route: headers, bytes, mid-stream upstream failure, client
 * disconnect). Each use case is a stub with an `execute()`.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import http from 'node:http';
import { PassThrough } from 'node:stream';

import { createIntakeRouter, statusForError } from '../../../../__app_modules/media/media-library/server/api/intake.mjs';
import { ValidationError } from '../../../../__backend/src/2_domains/core/errors/ValidationError.mjs';
import { EntityNotFoundError } from '../../../../__backend/src/2_domains/core/errors/EntityNotFoundError.mjs';
import { InfrastructureError } from '../../../../__backend/src/0_system/utils/errors/InfrastructureError.mjs';

const SESSION = {
  sourceId: 'kc-s24', name: 'KC S24', status: 'playing', connected: true,
  track: { title: 'Song', artist: 'Band', album: 'LP', durationMs: 200000 },
};

function makeOps(overrides = {}) {
  return {
    listIntakeSessions: { execute: overrides.listIntakeSessions ?? vi.fn(() => [SESSION]) },
    getIntakeSession: { execute: overrides.getIntakeSession ?? vi.fn(() => SESSION) },
    sendIntakeCommand: { execute: overrides.sendIntakeCommand ?? vi.fn(async () => ({ ok: true })) },
    openIntakeStream: { execute: overrides.openIntakeStream ?? vi.fn() },
  };
}

function makeLogger() {
  return { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

function buildApp(ops, logger = makeLogger()) {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/intake', createIntakeRouter({ operations: ops, logger }));
  return app;
}

const servers = [];
async function listen(app) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
}

afterEach(async () => {
  while (servers.length) {
    const server = servers.pop();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

const waitFor = async (predicate, timeoutMs = 2000) => {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
};

// ---------------------------------------------------------------------------

describe('createIntakeRouter (construction)', () => {
  it('throws when operations are missing', () => {
    expect(() => createIntakeRouter({})).toThrow(/operations required/);
  });
});

describe('statusForError', () => {
  const infra = (code) => new InfrastructureError('x', { code });
  it('ValidationError → 400', () => expect(statusForError(new ValidationError('bad'))).toBe(400));
  it('EntityNotFoundError → 404', () => expect(statusForError(new EntityNotFoundError('IntakeSession', 'a'))).toBe(404));
  it('InfrastructureError INTAKE_TIMEOUT → 504', () => expect(statusForError(infra('INTAKE_TIMEOUT'))).toBe(504));
  it('InfrastructureError INTAKE_UNKNOWN_SOURCE → 404', () => expect(statusForError(infra('INTAKE_UNKNOWN_SOURCE'))).toBe(404));
  it('InfrastructureError INTAKE_NO_AUDIO → 503', () => expect(statusForError(infra('INTAKE_NO_AUDIO'))).toBe(503));
  it('InfrastructureError other → 502', () => expect(statusForError(infra('INTAKE_HTTP_ERROR'))).toBe(502));
  it('plain Error → 500', () => expect(statusForError(new Error('boom'))).toBe(500));
});

describe('GET /', () => {
  it('lists sessions', async () => {
    const ops = makeOps();
    const res = await request(buildApp(ops)).get('/api/v1/intake');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, sessions: [SESSION] });
  });
});

describe('GET /:id', () => {
  it('returns the session', async () => {
    const ops = makeOps();
    const res = await request(buildApp(ops)).get('/api/v1/intake/kc-s24');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, session: { ...SESSION, screen: null } });
    expect(ops.getIntakeSession.execute).toHaveBeenCalledWith('kc-s24');
  });

  it('includes the screen the phone is routed to', async () => {
    const ops = { ...makeOps(), screenOf: vi.fn(() => 'office-tv') };
    const res = await request(buildApp(ops)).get('/api/v1/intake/kc-s24');
    expect(res.body.session.screen).toBe('office-tv');
    expect(ops.screenOf).toHaveBeenCalledWith('kc-s24');
  });

  it('404 when there is no session', async () => {
    const ops = makeOps({ getIntakeSession: () => { throw new EntityNotFoundError('IntakeSession', 'gone'); } });
    const res = await request(buildApp(ops)).get('/api/v1/intake/gone');
    expect(res.status).toBe(404);
    expect(res.body.ok).toBe(false);
    expect(res.body.code).toBeDefined();
  });

  it('400 INVALID_ID on a malformed id, without reaching the use case', async () => {
    const ops = makeOps();
    const res = await request(buildApp(ops)).get('/api/v1/intake/KC_S24');
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ ok: false, code: 'INVALID_ID' });
    expect(ops.getIntakeSession.execute).not.toHaveBeenCalled();
  });
});

describe('POST /:id/command', () => {
  it('sends the command', async () => {
    const ops = makeOps();
    const res = await request(buildApp(ops)).post('/api/v1/intake/kc-s24/command').send({ command: 'pause' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(ops.sendIntakeCommand.execute).toHaveBeenCalledWith('kc-s24', 'pause');
  });

  it('400 on ValidationError', async () => {
    const ops = makeOps({ sendIntakeCommand: async () => { throw new ValidationError('bad command', { code: 'INVALID_COMMAND' }); } });
    const res = await request(buildApp(ops)).post('/api/v1/intake/kc-s24/command').send({ command: 'dance' });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ ok: false, error: 'bad command' });
  });

  it('404 on EntityNotFoundError', async () => {
    const ops = makeOps({ sendIntakeCommand: async () => { throw new EntityNotFoundError('IntakeSource', 'kc-s24'); } });
    const res = await request(buildApp(ops)).post('/api/v1/intake/kc-s24/command').send({ command: 'play' });
    expect(res.status).toBe(404);
  });

  it('502 on InfrastructureError, logged as intake.api.error', async () => {
    const logger = makeLogger();
    const ops = makeOps({ sendIntakeCommand: async () => { throw new InfrastructureError('phone refused', { code: 'INTAKE_HTTP_ERROR' }); } });
    const res = await request(buildApp(ops, logger)).post('/api/v1/intake/kc-s24/command').send({ command: 'play' });
    expect(res.status).toBe(502);
    expect(res.body).toEqual({ ok: false, error: 'phone refused', code: 'INTAKE_HTTP_ERROR' });
    expect(logger.error).toHaveBeenCalledWith('intake.api.error', expect.objectContaining({ code: 'INTAKE_HTTP_ERROR' }));
  });

  it('504 on INTAKE_TIMEOUT', async () => {
    const ops = makeOps({ sendIntakeCommand: async () => { throw new InfrastructureError('slow', { code: 'INTAKE_TIMEOUT' }); } });
    const res = await request(buildApp(ops)).post('/api/v1/intake/kc-s24/command').send({ command: 'play' });
    expect(res.status).toBe(504);
  });

  it('500 on an unexpected error', async () => {
    const logger = makeLogger();
    const ops = makeOps({ sendIntakeCommand: async () => { throw new Error('boom'); } });
    const res = await request(buildApp(ops, logger)).post('/api/v1/intake/kc-s24/command').send({ command: 'play' });
    expect(res.status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith('intake.api.error', expect.anything());
  });

  it('400 INVALID_ID on a malformed id', async () => {
    const ops = makeOps();
    const res = await request(buildApp(ops)).post('/api/v1/intake/..%2Fetc/command').send({ command: 'play' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_ID');
    expect(ops.sendIntakeCommand.execute).not.toHaveBeenCalled();
  });
});

describe('GET /:id/stream', () => {
  it('pipes the hub stream with live-audio headers', async () => {
    const upstream = new PassThrough();
    let abortedBeforeEnd = null;
    // Honors the signal as the real gateway does: an early abort would cut the body short.
    const ops = makeOps({
      openIntakeStream: vi.fn(async (_id, { signal }) => {
        signal.addEventListener('abort', () => upstream.destroy());
        upstream.on('finish', () => { abortedBeforeEnd = signal.aborted; });
        return { stream: upstream, contentType: 'audio/mpeg' };
      }),
    });
    const base = await listen(buildApp(ops));

    const resPromise = new Promise((resolve, reject) => {
      http.get(`${base}/api/v1/intake/kc-s24/stream`, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ res, body: Buffer.concat(chunks) }));
      }).on('error', reject);
    });
    // Bytes arrive after the request is underway: the route must not abort early.
    setTimeout(() => upstream.write(Buffer.from('ID3')), 30);
    setTimeout(() => upstream.end(Buffer.from('frame')), 80);

    const { res, body } = await resPromise;
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('audio/mpeg');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-accel-buffering']).toBe('no');
    expect(body.toString()).toBe('ID3frame');
    const [id, opts] = ops.openIntakeStream.execute.mock.calls[0];
    expect(id).toBe('kc-s24');
    expect(opts.signal).toBeInstanceOf(AbortSignal);
    expect(abortedBeforeEnd).toBe(false);
  });

  it('maps an open failure to its status (503 INTAKE_NO_AUDIO)', async () => {
    const ops = makeOps({ openIntakeStream: async () => { throw new InfrastructureError('no audio', { code: 'INTAKE_NO_AUDIO' }); } });
    const res = await request(buildApp(ops)).get('/api/v1/intake/kc-s24/stream');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ ok: false, error: 'no audio', code: 'INTAKE_NO_AUDIO' });
  });

  it('maps INTAKE_UNKNOWN_SOURCE to 404', async () => {
    const ops = makeOps({ openIntakeStream: async () => { throw new InfrastructureError('unknown', { code: 'INTAKE_UNKNOWN_SOURCE' }); } });
    const res = await request(buildApp(ops)).get('/api/v1/intake/kc-s24/stream');
    expect(res.status).toBe(404);
  });

  it('400 INVALID_ID on a malformed id', async () => {
    const ops = makeOps();
    const res = await request(buildApp(ops)).get('/api/v1/intake/Bad.Id/stream');
    expect(res.status).toBe(400);
    expect(ops.openIntakeStream.execute).not.toHaveBeenCalled();
  });

  it('an upstream error after headers ends the response without crashing', async () => {
    const logger = makeLogger();
    const upstream = new PassThrough();
    const ops = makeOps({ openIntakeStream: async () => ({ stream: upstream, contentType: 'audio/mpeg' }) });
    const base = await listen(buildApp(ops, logger));

    const outcome = await new Promise((resolve) => {
      http.get(`${base}/api/v1/intake/kc-s24/stream`, (res) => {
        const chunks = [];
        res.on('data', (c) => {
          chunks.push(c);
          upstream.destroy(new Error('hub went away'));
        });
        res.on('error', () => {});
        res.on('close', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString() }));
      }).on('error', () => resolve({ status: 'socket-error' }));
      setTimeout(() => upstream.write(Buffer.from('partial')), 20);
    });

    expect(outcome.status).toBe(200);
    expect(outcome.body).toBe('partial');
    await waitFor(() => logger.debug.mock.calls.some(([event]) => event === 'intake.stream.ended'));
    const [, detail] = logger.debug.mock.calls.find(([event]) => event === 'intake.stream.ended');
    expect(detail).toMatchObject({ sourceId: 'kc-s24' });
    expect(detail.reason).toMatch(/hub went away/);
  });

  it('a client disconnect aborts the signal and destroys the upstream', async () => {
    const upstream = new PassThrough();
    let signal;
    const ops = makeOps({
      openIntakeStream: async (_id, opts) => { signal = opts.signal; return { stream: upstream, contentType: 'audio/mpeg' }; },
    });
    const base = await listen(buildApp(ops));

    await new Promise((resolve, reject) => {
      const req = http.get(`${base}/api/v1/intake/kc-s24/stream`, (res) => {
        res.once('data', () => { req.destroy(); resolve(); });
      });
      req.on('error', () => {});
      setTimeout(() => upstream.write(Buffer.from('chunk')), 20);
      setTimeout(() => reject(new Error('no data')), 2000);
    });

    await waitFor(() => signal?.aborted === true);
    await waitFor(() => upstream.destroyed === true);
    expect(signal.aborted).toBe(true);
    expect(upstream.destroyed).toBe(true);
  });
});

describe('POST /:id/move', () => {
  const withMove = (execute) => ({ ...makeOps(), moveIntakeSession: { execute: vi.fn(execute) } });

  it('moves and answers the new screen', async () => {
    const ops = withMove(async () => ({ ok: true, screen: 'living-room', previous: 'office-tv' }));
    const res = await request(buildApp(ops)).post('/api/v1/intake/kc-s24/move').send({ screen: 'living-room' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, screen: 'living-room', previous: 'office-tv' });
    expect(ops.moveIntakeSession.execute).toHaveBeenCalledWith('kc-s24', 'living-room');
  });

  it('400 on a bad screen', async () => {
    const ops = withMove(async () => { throw new ValidationError('unknown screen: garage'); });
    const res = await request(buildApp(ops)).post('/api/v1/intake/kc-s24/move').send({ screen: 'garage' });
    expect(res.status).toBe(400);
  });

  it('404 on an unknown session', async () => {
    const ops = withMove(async () => { throw new EntityNotFoundError('IntakeSession', 'pixel'); });
    const res = await request(buildApp(ops)).post('/api/v1/intake/pixel/move').send({ screen: 'office-tv' });
    expect(res.status).toBe(404);
  });

  it('502 when the screen refuses the load', async () => {
    const ops = withMove(async () => ({ ok: false, screen: 'office-tv', previous: null, error: 'offline' }));
    const res = await request(buildApp(ops)).post('/api/v1/intake/kc-s24/move').send({ screen: 'office-tv' });
    expect(res.status).toBe(502);
    expect(res.body).toMatchObject({ ok: false, code: 'INTAKE_SCREEN_LOAD_FAILED', error: 'offline' });
  });

  it('503 without screens', async () => {
    const res = await request(buildApp(makeOps())).post('/api/v1/intake/kc-s24/move').send({ screen: 'office-tv' });
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('INTAKE_NO_SCREENS');
  });
});

describe('POST /:id/stop', () => {
  it('stops and answers what it did', async () => {
    const ops = { ...makeOps(), stopIntakeSession: { execute: vi.fn(async () => ({ ok: true, paused: true, screen: 'office-tv' })) } };
    const res = await request(buildApp(ops)).post('/api/v1/intake/kc-s24/stop');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, paused: true, screen: 'office-tv' });
    expect(ops.stopIntakeSession.execute).toHaveBeenCalledWith('kc-s24');
  });

  it('404 on an unknown session', async () => {
    const ops = { ...makeOps(), stopIntakeSession: { execute: vi.fn(async () => { throw new EntityNotFoundError('IntakeSession', 'pixel'); }) } };
    const res = await request(buildApp(ops)).post('/api/v1/intake/pixel/stop');
    expect(res.status).toBe(404);
  });

  it('503 without screens', async () => {
    const res = await request(buildApp(makeOps())).post('/api/v1/intake/kc-s24/stop');
    expect(res.status).toBe(503);
  });
});
