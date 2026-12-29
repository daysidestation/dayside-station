// @vitest-environment node
/**
 * tests/integration/intake-bootstrap.test.mjs
 *
 * Boots `createIntakeServices` (the production composition, imported from
 * the owner — bootstrap.mjs only re-exports it and pulls in the whole
 * backend) against a stub playback hub on a random port, with fake
 * configService / eventBus / content registry:
 *
 *   1. the observer starts and publishes `intake:session` on the bus
 *   2. the router lists and reads sessions from the real container
 *   3. the `intake` content source is registered (category media) and
 *      resolves `intake:<id>` to a playable pointing at the router's stream
 *   4. the stream route proxies the hub's audio
 *   5. no hub config → null, logged `intake.disabled`
 *   6. no content registry → still boots, logs the skipped registration
 *   8. screens: a phone already playing at boot is not auto-routed; move and
 *      stop go through createIntakeScreens to wake-and-load / session control
 *   7. push: a view pushed on /api/intake/events is published at once with no
 *      further /api/intake read (and polls far too slow to explain it)
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import http from 'node:http';

import { createIntakeServices, createIntakeScreens } from '../../__app_modules/media/media-library/server/composition/intake.mjs';

const SOURCE = {
  id: 'kc-s24',
  name: 'KC S24',
  connected: true,
  state: {
    status: 'playing',
    position_ms: 12000,
    track: { title: 'Song', artist: 'Band', album: 'LP', duration_ms: 200000 },
  },
  sampled_at: '2026-12-08T00:00:00Z',
};

function startStubHub() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      if (req.method === 'GET' && req.url === '/api/intake') {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ sources: [SOURCE] }));
        return;
      }
      if (req.method === 'GET' && req.url === '/api/intake/kc-s24/state') {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(SOURCE));
        return;
      }
      if (req.method === 'GET' && req.url === '/api/intake/kc-s24/stream.mp3') {
        res.setHeader('content-type', 'audio/mpeg');
        res.end(Buffer.from('ID3audio'));
        return;
      }
      res.statusCode = 404;
      res.end('{}');
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

const makeLogger = () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() });
const makeEventBus = () => {
  const broadcasts = [];
  return { broadcasts, broadcast: (topic, payload) => broadcasts.push({ topic, payload }) };
};
const makeRegistry = () => {
  const registered = [];
  return { registered, register: (adapter, meta) => registered.push({ adapter, meta }) };
};
const makeConfigService = (services) => ({ getAllServices: () => services });

const waitFor = async (predicate, timeoutMs = 3000) => {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
};

describe('createIntakeServices (bootstrap)', () => {
  let hub;
  let services;
  let eventBus;
  let registry;
  let app;

  beforeAll(async () => {
    hub = await startStubHub();
    eventBus = makeEventBus();
    registry = makeRegistry();
    services = await createIntakeServices({
      configService: makeConfigService({
        playback_hub: { docker: `http://127.0.0.1:${hub.address().port}` },
      }),
      eventBus,
      contentRegistry: registry,
      logger: makeLogger(),
    });
    app = express();
    app.use(express.json());
    app.use('/api/v1/intake', services.router);
  });

  afterAll(async () => {
    await services?.container.stop();
    await new Promise((resolve) => hub.close(resolve));
  });

  it('starts the observer, which publishes intake:session', async () => {
    await waitFor(() => eventBus.broadcasts.some((b) => b.topic === 'intake:session'));
    const started = eventBus.broadcasts.find((b) => b.topic === 'intake:session');
    expect(started.payload.type).toBe('intake.session.started');
    expect(started.payload.data.sourceId).toBe('kc-s24');
  });

  it('mounts a router that serves the live sessions', async () => {
    await waitFor(() => services.container.registry.list().length > 0);
    const list = await request(app).get('/api/v1/intake');
    expect(list.status).toBe(200);
    expect(list.body.sessions.map((s) => s.sourceId)).toEqual(['kc-s24']);
    const one = await request(app).get('/api/v1/intake/kc-s24');
    expect(one.status).toBe(200);
    expect(one.body.session.track.title).toBe('Song');
  });

  it('registers the intake content source with prefix intake', async () => {
    expect(registry.registered).toHaveLength(1);
    const [{ adapter, meta }] = registry.registered;
    expect(meta).toEqual({ category: 'media', provider: 'intake' });
    expect(adapter.source).toBe('intake');
    expect(adapter.prefixes).toEqual([{ prefix: 'intake' }]);
    const item = await adapter.getItem('intake:kc-s24');
    expect(item.id).toBe('intake:kc-s24');
    expect(item.mediaUrl).toBe('/api/v1/intake/kc-s24/stream');
  });

  it('proxies the hub stream', async () => {
    const res = await request(app)
      .get('/api/v1/intake/kc-s24/stream')
      .buffer(true)
      .parse((r, cb) => { const c = []; r.on('data', (d) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('audio/mpeg');
    expect(res.body.toString()).toBe('ID3audio');
  });
});

describe('createIntakeServices (push from /api/intake/events)', () => {
  let hub;
  let services;
  let eventBus;
  let sources;
  let listCalls;
  let sseClients;
  let logger;

  beforeAll(async () => {
    sources = [];
    listCalls = 0;
    sseClients = [];
    hub = await new Promise((resolve) => {
      const server = http.createServer((req, res) => {
        if (req.method === 'GET' && req.url === '/api/intake') {
          listCalls += 1;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify({ sources }));
          return;
        }
        if (req.method === 'GET' && req.url === '/api/intake/events') {
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          res.write('event: hello\ndata: {"sources":["kc-s24"]}\n\n');
          sseClients.push(res);
          return;
        }
        res.statusCode = 404;
        res.end('{}');
      });
      server.listen(0, '127.0.0.1', () => resolve(server));
    });
    eventBus = makeEventBus();
    logger = makeLogger();
    services = await createIntakeServices({
      configService: makeConfigService({
        playback_hub: { docker: `http://127.0.0.1:${hub.address().port}` },
      }),
      eventBus,
      contentRegistry: makeRegistry(),
      logger,
      // Polls this slow cannot explain a publish within the test.
      observerOptions: { intervalMs: 60000, resyncIntervalMs: 60000 },
    });
  });

  afterAll(async () => {
    await services?.container.stop();
    hub.closeAllConnections?.();
    await new Promise((resolve) => hub.close(resolve));
  });

  it('a pushed intake view publishes without another /api/intake read', async () => {
    await waitFor(() => listCalls === 1 && sseClients.length === 1);
    await waitFor(() => logger.info.mock.calls.some(([event]) => event === 'intake.push.connected'));
    expect(eventBus.broadcasts).toHaveLength(0);

    // /api/intake keeps answering no sources: only the pushed view can explain a publish.
    sseClients[0].write(`event: intake\ndata: ${JSON.stringify(SOURCE)}\n\n`);

    await waitFor(() => eventBus.broadcasts.some((b) => b.topic === 'intake:session'));
    const started = eventBus.broadcasts.find((b) => b.topic === 'intake:session');
    expect(started.payload.type).toBe('intake.session.started');
    expect(started.payload.data.sourceId).toBe('kc-s24');
    expect(listCalls).toBe(1);              // the boot poll only: the push was applied directly
  });

  it('stop() closes the push connection', async () => {
    const res = sseClients[0];
    const closed = new Promise((resolve) => res.once('close', resolve));
    await services.container.stop();
    await closed;
  });
});

describe('createIntakeScreens', () => {
  it('maps the port onto wake-and-load, session control and the device list', async () => {
    const wake = { execute: vi.fn(async () => ({ ok: true })) };
    const session = {
      transport: vi.fn(async () => ({ ok: true })),
      getSnapshot: vi.fn(() => ({ snapshot: { currentItem: { contentId: 'intake:kc-s24' } } })),
    };
    const devices = { has: vi.fn((id) => id === 'office-tv') };
    const screens = createIntakeScreens({
      wakeAndLoadService: () => wake, sessionControlService: () => session, deviceService: () => devices,
    });
    expect(screens.hasScreen('office-tv')).toBe(true);
    expect(screens.hasScreen('garage')).toBe(false);
    await screens.load('office-tv', 'intake:kc-s24');
    expect(wake.execute).toHaveBeenCalledWith('office-tv', { play: 'intake:kc-s24' });
    await screens.stop('office-tv');
    expect(session.transport).toHaveBeenCalledWith('office-tv', expect.objectContaining({ action: 'stop' }));
    expect(screens.showing('office-tv')).toBe('intake:kc-s24');
  });
});

describe('createIntakeServices (screens)', () => {
  let hub;
  let services;
  let app;
  let wake;
  let session;
  let logger;

  beforeAll(async () => {
    hub = await startStubHub();
    wake = { execute: vi.fn(async () => ({ ok: true })) };
    session = { transport: vi.fn(async () => ({ ok: true })), getSnapshot: vi.fn(() => null) };
    logger = makeLogger();
    services = await createIntakeServices({
      configService: {
        getAllServices: () => ({ playback_hub: { docker: `http://127.0.0.1:${hub.address().port}` } }),
        getHouseholdAppConfig: (_hid, app) => (app === 'intake'
          ? { sources: { 'kc-s24': { default_screen: 'office-tv' } } } : null),
      },
      eventBus: makeEventBus(),
      contentRegistry: makeRegistry(),
      screens: createIntakeScreens({
        wakeAndLoadService: () => wake,
        sessionControlService: () => session,
        deviceService: () => ({ has: (id) => ['office-tv', 'living-room'].includes(id) }),
      }),
      logger,
    });
    app = express();
    app.use(express.json());
    app.use('/api/v1/intake', services.router);
  });

  afterAll(async () => {
    await services?.container.stop();
    await new Promise((resolve) => hub.close(resolve));
  });

  it('a phone already playing at boot is not routed', async () => {
    await waitFor(() => services.container.observer.hasObserved);
    expect(logger.info).toHaveBeenCalledWith('intake.route.skipped', { sourceId: 'kc-s24', reason: 'present-at-boot' });
    expect(wake.execute).not.toHaveBeenCalled();
  });

  it('move loads the new screen and GET /:id reports it; stop clears it', async () => {
    const moved = await request(app).post('/api/v1/intake/kc-s24/move').send({ screen: 'living-room' });
    expect(moved.status).toBe(200);
    expect(moved.body).toEqual({ ok: true, screen: 'living-room', previous: null });
    expect(wake.execute).toHaveBeenCalledWith('living-room', { play: 'intake:kc-s24' });
    expect((await request(app).get('/api/v1/intake/kc-s24')).body.session.screen).toBe('living-room');

    const bad = await request(app).post('/api/v1/intake/kc-s24/move').send({ screen: 'garage' });
    expect(bad.status).toBe(400);
    const unknown = await request(app).post('/api/v1/intake/pixel/move').send({ screen: 'office-tv' });
    expect(unknown.status).toBe(404);

    const stopped = await request(app).post('/api/v1/intake/kc-s24/stop');
    expect(stopped.status).toBe(200);
    expect(stopped.body.screen).toBe('living-room');
    expect(session.transport).toHaveBeenCalledWith('living-room', expect.objectContaining({ action: 'stop' }));
  });
});

describe('createIntakeServices (disabled / degraded)', () => {
  it('returns null and logs intake.disabled when no hub is configured', async () => {
    const logger = makeLogger();
    const registry = makeRegistry();
    const out = await createIntakeServices({
      configService: makeConfigService({}),
      eventBus: makeEventBus(),
      contentRegistry: registry,
      logger,
    });
    expect(out).toBeNull();
    expect(logger.info).toHaveBeenCalledWith('intake.disabled', expect.any(Object));
    expect(registry.registered).toHaveLength(0);
  });

  it('boots without a content registry and logs the skipped registration', async () => {
    const logger = makeLogger();
    const out = await createIntakeServices({
      configService: makeConfigService({ playback_hub: { docker: 'http://127.0.0.1:9' } }),
      eventBus: makeEventBus(),
      logger,
    });
    try {
      expect(out.router).toBeTypeOf('function');
      expect(logger.warn).toHaveBeenCalledWith('intake.content_source.skipped', expect.any(Object));
    } finally {
      await out?.container.stop();
    }
  });
});
