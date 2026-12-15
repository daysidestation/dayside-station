// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import request from '../../../../tests/_lib/memory-http/request.mjs';
import { errorHandlerMiddleware } from '#system/http/middleware/index.mjs';
import { createPlaybackSettingsRouter } from './playbackSettings.mjs';
import { ResolvePlaybackSettings } from '../application/usecases/ResolvePlaybackSettings.mjs';
import { RecordPlaybackChoice } from '../application/usecases/RecordPlaybackChoice.mjs';
import { DecideQualityStep } from '../application/usecases/DecideQualityStep.mjs';
import { YamlPlaybackPreferenceDatastore } from '../adapters/persistence/YamlPlaybackPreferenceDatastore.mjs';
import { PlayerConfigContextPolicy } from '../adapters/settings/PlayerConfigContextPolicy.mjs';
import { ConfigViewerDirectory } from '../adapters/settings/ConfigViewerDirectory.mjs';

const quiet = () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() });
const dirs = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

/** The real use cases and adapters; only the content catalog and config are fakes. */
function setup({ viewer = null, local = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'playback-settings-route-'));
  dirs.push(dir);
  const playerConfig = {
    playback_context: {
      intents: { default: {}, drive: { quality: '240', auto_adjust: 'down' } },
      classes: { libraries: { 'plex/9_lectures': 'spoken' } },
      defaults: { libraries: { 'plex/9_lectures': { playback_rate: 1.25 } } },
    },
  };
  const configService = {
    getHouseholdAppConfig: (_h, app) => (app === 'player' ? playerConfig : null),
    getDeviceConfig: (id) => (id === 'phone' ? { owner: 'viewer-a' } : null),
  };
  const items = { 'plex:501': { id: 'plex:501', source: 'plex', metadata: { type: 'episode', parentId: '500' } } };
  const contentCatalog = {
    resolveSource: (prefix) => (prefix === 'plex' ? { source: 'plex' } : null),
    progressNamespace: async () => 'plex/9_lectures',
    getItem: async (_r, id) => items[id] ?? null,
    qualityOptions: async () => [{ id: 'auto' }, { id: '1080' }, { id: '720' }, { id: '480' }, { id: '360' }, { id: '240' }, { id: 'audio' }],
  };
  const preferenceRepository = new YamlPlaybackPreferenceDatastore({ basePath: path.join(dir, 'preferences') });
  const resolvePlaybackSettings = new ResolvePlaybackSettings({
    contentCatalog,
    preferenceRepository,
    contextPolicy: new PlayerConfigContextPolicy({ configService, logger: quiet() }),
    viewerDirectory: new ConfigViewerDirectory({ configService }),
    logger: quiet(),
  });
  const recordPlaybackChoice = new RecordPlaybackChoice({ preferenceRepository, settingsResolver: resolvePlaybackSettings, logger: quiet() });
  const decideQualityStep = new DecideQualityStep({ settingsResolver: resolvePlaybackSettings, readLadderConfig: () => ({}), logger: quiet() });
  const app = express();
  app.use(express.json());
  // Stands in for the deviceResolver and networkTrustResolver middleware mounted on /api/v1.
  app.use((req, _res, next) => {
    const header = req.headers['x-dayside-device'];
    req.deviceId = header ?? req.headers['user-agent'] ?? null;
    req.deviceIdSource = header ? 'header' : 'user-agent';
    req.isLocal = local;
    next();
  });
  app.use('/api/v1/playback-settings', createPlaybackSettingsRouter({
    resolvePlaybackSettings, recordPlaybackChoice, decideQualityStep, viewerForRequest: () => viewer, logger: quiet(),
  }));
  app.use(errorHandlerMiddleware({ logger: quiet() }));
  return { app, dir, resolvePlaybackSettings, recordPlaybackChoice, preferenceRepository };
}

const get = (app, query, device) => {
  const r = request(app).get(`/api/v1/playback-settings?${new URLSearchParams(query)}`);
  return device ? r.set('X-Dayside-Device', device) : r;
};
const choose = (app, body, device) => {
  const r = request(app).post('/api/v1/playback-settings/choice');
  return (device ? r.set('X-Dayside-Device', device) : r).send(body);
};

describe('GET /api/v1/playback-settings', () => {
  it('400 without a contentId', async () => {
    const { app } = setup();
    const res = await get(app, {}).expect(400);
    expect(res.body.error).toMatch(/contentId/);
  });

  it('resolves from the library default and the item context', async () => {
    const { app } = setup();
    const res = await get(app, { contentId: 'plex:501' }).expect(200);
    expect(res.body.context).toMatchObject({ collectionKey: 'plex:500', contentClass: 'spoken', libraryId: 'plex/9_lectures', intent: 'default', resolved: true });
    expect(res.body.settings.playbackRate).toMatchObject({ value: 1.25 });
  });

  it('the device header finds the device owner on the house network', async () => {
    const { app, resolvePlaybackSettings } = setup({ local: true });
    const spy = vi.spyOn(resolvePlaybackSettings, 'execute');
    await get(app, { contentId: 'plex:501' }, 'fleet:phone').expect(200);
    expect(spy.mock.calls[0][0]).toMatchObject({ deviceId: 'fleet:phone' });
    expect((await spy.mock.results[0].value).context.personId).toBe('viewer-a');
  });

  it('off the house network the device header names no one', async () => {
    const { app, resolvePlaybackSettings } = setup({ local: false });
    const spy = vi.spyOn(resolvePlaybackSettings, 'execute');
    await get(app, { contentId: 'plex:501' }, 'fleet:phone').expect(200);
    expect(spy.mock.calls[0][0]).toMatchObject({ deviceId: null });
    expect((await spy.mock.results[0].value).context.personId).toBeNull();
  });

  it('a request whose locality is unknown is treated as off the network', async () => {
    const { app, resolvePlaybackSettings } = setup({ local: null });
    const spy = vi.spyOn(resolvePlaybackSettings, 'execute');
    await get(app, { contentId: 'plex:501' }, 'fleet:phone').expect(200);
    expect(spy.mock.calls[0][0]).toMatchObject({ deviceId: null });
  });

  it('the answer does not say who the person is', async () => {
    const { app } = setup();
    const res = await get(app, { contentId: 'plex:501' }, 'fleet:phone').expect(200);
    expect(res.body.context).not.toHaveProperty('personId');
    expect(res.body.context).toMatchObject({ collectionKey: 'plex:500', resolved: true });
  });

  it('a User-Agent is not a device identity', async () => {
    const { app, resolvePlaybackSettings } = setup();
    const spy = vi.spyOn(resolvePlaybackSettings, 'execute');
    await request(app).get('/api/v1/playback-settings?contentId=plex:501').set('User-Agent', 'phone').expect(200);
    expect(spy.mock.calls[0][0]).toMatchObject({ deviceId: null, participantId: null });
  });

  it('a signed-in participant wins over the device owner', async () => {
    const { app, resolvePlaybackSettings } = setup({ viewer: { participant_id: 'viewer-b' } });
    const spy = vi.spyOn(resolvePlaybackSettings, 'execute');
    await get(app, { contentId: 'plex:501' }, 'fleet:phone').expect(200);
    expect((await spy.mock.results[0].value).context.personId).toBe('viewer-b');
  });

  it('a declared screen is not a person: the device owner decides', async () => {
    const { app, resolvePlaybackSettings } = setup({ viewer: { participant_id: 'screen:phone' } });
    const spy = vi.spyOn(resolvePlaybackSettings, 'execute');
    await get(app, { contentId: 'plex:501' }, 'fleet:phone').expect(200);
    expect((await spy.mock.results[0].value).context.personId).toBe('viewer-a');
  });

  it('passes intent, network and listId through', async () => {
    const { app, resolvePlaybackSettings } = setup();
    const spy = vi.spyOn(resolvePlaybackSettings, 'execute');
    const res = await get(app, { contentId: 'plex:501', intent: 'drive', network: 'cellular', listId: 'commute' }).expect(200);
    expect(spy.mock.calls[0][0]).toMatchObject({ contentId: 'plex:501', intent: 'drive', network: 'cellular', listId: 'commute' });
    expect(res.body.context).toMatchObject({ intent: 'drive', collectionKey: 'list:commute' });
    expect(res.body.settings.quality).toMatchObject({ value: '240' });
  });

  it('a ValidationError from the use case is a 400', async () => {
    const { app } = setup();
    await get(app, { contentId: 'no-colon' }).expect(400);
    await get(app, { contentId: 'plex:__proto__' }).expect(400);
  });
});

describe('POST /api/v1/playback-settings/choice', () => {
  it('400 without contentId or choice', async () => {
    const { app } = setup();
    await choose(app, { contentId: 'plex:501' }).expect(400);
    await choose(app, { choice: { playbackRate: 2 } }).expect(400);
  });

  it('remembers the choice for the device owner, and the next GET reads it back', async () => {
    const { app, dir } = setup();
    const saved = await choose(app, { contentId: 'plex:501', choice: { playbackRate: 2 } }, 'fleet:phone').expect(200);
    expect(saved.body).toMatchObject({ saved: true, scope: 'collection', values: { playbackRate: 2 } });
    expect(fs.existsSync(path.join(dir, 'preferences', 'viewer-a.yml'))).toBe(true);
    const res = await get(app, { contentId: 'plex:501' }, 'fleet:phone').expect(200);
    expect(res.body.settings.playbackRate).toMatchObject({ value: 2 });
  });

  it('off the house network a device header cannot write its owner\'s preferences', async () => {
    const { app, dir } = setup({ local: false });
    const res = await choose(app, { contentId: 'plex:501', choice: { playbackRate: 2 } }, 'fleet:phone').expect(200);
    expect(res.body).toEqual({ saved: false, reason: 'no-person' });
    expect(fs.existsSync(path.join(dir, 'preferences'))).toBe(false);
  });

  it('a saved choice does not say who the person is', async () => {
    const { app } = setup();
    const res = await choose(app, { contentId: 'plex:501', choice: { playbackRate: 2 } }, 'fleet:phone').expect(200);
    expect(res.body.saved).toBe(true);
    expect(res.body.context).not.toHaveProperty('personId');
  });

  it('forwards scope', async () => {
    const { app } = setup();
    const res = await choose(app, { contentId: 'plex:501', scope: 'class', choice: { playbackRate: 1.5 } }, 'fleet:phone').expect(200);
    expect(res.body).toMatchObject({ saved: true, scope: 'class' });
  });

  it('no person: not saved, still 200', async () => {
    const { app } = setup();
    const res = await choose(app, { contentId: 'plex:501', choice: { playbackRate: 2 } }).expect(200);
    expect(res.body).toEqual({ saved: false, reason: 'no-person' });
  });

  it('a bad value is a 400 and writes nothing', async () => {
    const { app, dir } = setup();
    await choose(app, { contentId: 'plex:501', choice: { playbackRate: 9 } }, 'fleet:phone').expect(400);
    await choose(app, { contentId: 'plex:501', scope: 'everything', choice: { playbackRate: 2 } }, 'fleet:phone').expect(400);
    expect(fs.existsSync(path.join(dir, 'preferences'))).toBe(false);
  });
});

describe('POST /api/v1/playback-settings/step', () => {
  const now = 2_000_000;
  const stalling = {
    atMs: now, playbackRate: 2,
    stalls: [0, 10_000, 20_000].map((t) => ({ atMs: now - 30_000 + t, bufferAheadSec: 0.5, growthRate: 1.2 })),
    seeks: [{ atMs: now - 300_000, source: 'start' }],
  };
  const step = (app, body, device) => {
    const r = request(app).post('/api/v1/playback-settings/step');
    return (device ? r.set('X-Dayside-Device', device) : r).send(body);
  };

  it('a deficit at 2x steps down one rung, and no preference is read or written', async () => {
    const { app, preferenceRepository } = setup();
    const find = vi.spyOn(preferenceRepository, 'findPreferences');
    const save = vi.spyOn(preferenceRepository, 'savePreferences');
    const res = await step(app, { contentId: 'plex:501', autoAdjust: 'down', resolved: 'auto', current: '1080', evidence: stalling }, 'fleet:phone').expect(200);
    expect(res.body).toMatchObject({ action: 'step', to: '720', direction: 'down' });
    expect(find).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it('auto-adjust off holds', async () => {
    const { app } = setup();
    const res = await step(app, { contentId: 'plex:501', autoAdjust: 'off', current: '1080', evidence: stalling }).expect(200);
    expect(res.body).toEqual({ action: 'hold', reason: 'auto-adjust-off' });
  });

  it('a malformed request is 400', async () => {
    const { app } = setup();
    await step(app, { contentId: 'plex:501', current: 'tall', evidence: stalling }).expect(400);
    await step(app, { contentId: 'plex:501', current: '720' }).expect(400);
  });
});
