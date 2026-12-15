/**
 * Wiring: /api/v1/playback-settings over the REAL content registry and the real
 * createApiRouters composition. Proves the router is composed, the device owner comes
 * from the device config, the policy reads player config `playback_context`, and a choice
 * lands in household/playback/preferences/<person>.yml. Temp data tree only; no backend.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { createContentRegistry } from '#composition/contentRegistry.mjs';
import { errorHandlerMiddleware } from '#system/http/middleware/index.mjs';
import { createApiRouters } from './contentApi.mjs';

const logger = () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), sampled: vi.fn(), child() { return this; } });

function write(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
}

let root;
let household;
let app;
let routers;

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'playback-settings-wiring-'));
  const data = path.join(root, 'data');
  const content = path.join(data, 'content');
  const media = path.join(root, 'media');
  write(path.join(content, 'singalong/hymn/0005-high-on-the-mountain-top.yml'),
    'title: High on the Mountain Top\nhymn_num: 5\nverses:\n  - - High on the mountain top\n');
  write(path.join(media, 'audio/singalong/hymn/0005-high-on-the-mountain-top.mp3'), 'x');
  household = path.join(data, 'household');
  fs.mkdirSync(household, { recursive: true });

  const playerConfig = { playback_context: { intents: { default: {} }, defaults: { collections: {} } } };
  const configService = {
    getHouseholdPath: (rel) => (rel ? `${household}/${rel}` : household),
    getHouseholdAppConfig: (_h, appName) => (appName === 'player' ? playerConfig : {}),
    getAppConfig: () => ({}),
    getDataDir: () => data,
    getDeviceConfig: (id) => (id === 'phone' ? { owner: 'viewer-a' } : null),
  };
  const { registry } = createContentRegistry({
    mediaBasePath: media,
    dataPath: content,
    listDataPath: data,
    singalong: { dataPath: path.join(content, 'singalong'), mediaPath: path.join(media, 'audio', 'singalong') },
  });
  ({ routers } = createApiRouters({ registry, dataPath: data, mediaBasePath: media, configService, mediaProgressMemory: null, menuMemoryRepository: { load: () => ({}), save: () => {} }, viewerForRequest: () => null, logger: logger() }));
  app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.deviceId = req.headers['x-dayside-device'] ?? null; req.deviceIdSource = req.deviceId ? 'header' : 'none'; req.isLocal = true; next(); });
  app.use('/api/v1/playback-settings', routers.playbackSettings);
  app.use(errorHandlerMiddleware({ logger: logger() }));
});

afterAll(() => { if (root) fs.rmSync(root, { recursive: true, force: true }); });

describe('/api/v1/playback-settings wiring', () => {
  it('is composed', () => {
    expect(routers.playbackSettings).toBeTypeOf('function');
  });

  it('resolves, remembers for the device owner, and reads the memory back', async () => {
    const first = await request(app).get('/api/v1/playback-settings?contentId=singalong:hymn/5').set('X-Dayside-Device', 'fleet:phone').expect(200);
    expect(first.body.context).toMatchObject({ resolved: true });
    expect(first.body.context).not.toHaveProperty('personId');
    expect(first.body.settings.playbackRate.value).toBe(1);

    const saved = await request(app).post('/api/v1/playback-settings/choice').set('X-Dayside-Device', 'fleet:phone')
      .send({ contentId: 'singalong:hymn/5', choice: { playbackRate: 1.5 } }).expect(200);
    expect(saved.body.saved).toBe(true);
    expect(fs.existsSync(path.join(household, 'playback/preferences/viewer-a.yml'))).toBe(true);

    const again = await request(app).get('/api/v1/playback-settings?contentId=singalong:hymn/5').set('X-Dayside-Device', 'fleet:phone').expect(200);
    expect(again.body.settings.playbackRate.value).toBe(1.5);
  });

  it('a malformed content id is a 400', async () => {
    await request(app).get('/api/v1/playback-settings?contentId=nocolon').expect(400);
  });
});
