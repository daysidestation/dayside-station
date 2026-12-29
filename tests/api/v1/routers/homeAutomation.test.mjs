/**
 * tests/api/v1/routers/homeAutomation.test.mjs
 *
 * Focused tests for the HA-call endpoints (`POST /ha/call`,
 * `GET|POST /ha/script/:scriptId`) after they were retrofitted to delegate
 * to the `CallHomeAssistantService` use case (Phase 5 of the playback-hub
 * admin plan).
 *
 * The intent is to assert layering, not exhaustive HA behaviour:
 *   - The router must NOT touch `haGateway.callService` directly.
 *   - Both endpoints invoke `callHomeAssistantService.execute(...)` with the
 *     correct args.
 *   - The use case's return value is reflected back in the response shape.
 */

import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

import { createHomeAutomationRouter } from "../../../../__app_modules/household/home/server/api/homeAutomation.mjs";
import { ReadHomeAssistantEntity } from "../../../../__capabilities/home-control/server/application/ReadHomeAssistantEntity.mjs";
import { LegacyHomeAutomationService } from "../../../../__app_modules/household/home/server/application/home-automation/LegacyHomeAutomationService.mjs";

const silentLogger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };

/**
 * Build a minimal Express app mounting the router with only the deps the
 * HA-call endpoints need. Other adapters left undefined; non-HA endpoints
 * just return 503 in that case (which is fine — we don't exercise them).
 */
function buildApp({ callHomeAssistantService, readHomeAssistantEntity, haGateway } = {}) {
  const app = express();
  app.use(express.json());
  app.use(['/api/v1/home', '/api/v1/home-automation'], createHomeAutomationRouter({
    homeAutomationService: new LegacyHomeAutomationService(),
    callHomeAssistantService,
    readHomeAssistantEntity,
    logger: silentLogger,
  }));
  return app;
}

describe('POST /api/v1/home/ha/call (delegates to CallHomeAssistantService)', () => {
  it('invokes use case with {domain, service, data} from request body', async () => {
    const execute = vi.fn().mockResolvedValue({
      domain: 'switch',
      service: 'turn_on',
      data: { entity_id: 'switch.kitchen' },
      result: { ok: true },
    });
    const app = buildApp({ callHomeAssistantService: { execute } });

    const res = await request(app)
      .post('/api/v1/home/ha/call')
      .send({ domain: 'switch', service: 'turn_on', data: { entity_id: 'switch.kitchen' } });

    expect(res.status).toBe(200);
    expect(execute).toHaveBeenCalledOnce();
    expect(execute).toHaveBeenCalledWith({
      domain: 'switch',
      service: 'turn_on',
      data: { entity_id: 'switch.kitchen' },
    });
    // Response shape preserves the prior contract: ok + the use case fields.
    expect(res.body.ok).toBe(true);
    expect(res.body.domain).toBe('switch');
    expect(res.body.service).toBe('turn_on');
    expect(res.body.data).toEqual({ entity_id: 'switch.kitchen' });
    expect(res.body.result).toEqual({ ok: true });
  });

  it('does NOT touch haGateway.callService directly (layering check)', async () => {
    const execute = vi.fn().mockResolvedValue({
      domain: 'switch', service: 'turn_on', data: {}, result: { ok: true }
    });
    const gatewayCallService = vi.fn();
    const app = buildApp({
      callHomeAssistantService: { execute },
      haGateway: { callService: gatewayCallService },
    });

    await request(app)
      .post('/api/v1/home/ha/call')
      .send({ domain: 'switch', service: 'turn_on', data: { entity_id: 'switch.fixture_plug' } });

    expect(gatewayCallService).not.toHaveBeenCalled();
    expect(execute).toHaveBeenCalledOnce();
  });
});

describe('POST /api/v1/home/ha/script/:scriptId (delegates to CallHomeAssistantService)', () => {
  it('invokes use case with domain=script, service=turn_on, entity_id prefixed', async () => {
    const execute = vi.fn().mockResolvedValue({
      domain: 'script',
      service: 'turn_on',
      data: { entity_id: 'script.notify_dinner' },
      result: { ok: true },
    });
    const app = buildApp({ callHomeAssistantService: { execute } });

    const res = await request(app)
      .post('/api/v1/home/ha/script/notify_dinner');

    expect(res.status).toBe(200);
    expect(execute).toHaveBeenCalledOnce();
    expect(execute).toHaveBeenCalledWith({
      domain: 'script',
      service: 'turn_on',
      data: { entity_id: 'script.notify_dinner' },
    });
    // Preserves the prior response shape: { ok, entityId, result }.
    expect(res.body.ok).toBe(true);
    expect(res.body.entityId).toBe('script.notify_dinner');
    expect(res.body.result).toEqual({ ok: true });
  });

  it('does not double-prefix when scriptId already starts with "script."', async () => {
    const execute = vi.fn().mockResolvedValue({
      domain: 'script',
      service: 'turn_on',
      data: { entity_id: 'script.notify_dinner' },
      result: { ok: true },
    });
    const app = buildApp({ callHomeAssistantService: { execute } });

    await request(app).post('/api/v1/home/ha/script/script.notify_dinner');

    expect(execute).toHaveBeenCalledWith({
      domain: 'script',
      service: 'turn_on',
      data: { entity_id: 'script.notify_dinner' },
    });
  });
});

// A caller holding `home.control` could ask Home Assistant for any service in
// any domain with any data. The two routes now pass on only what the house
// uses them for: one named entity switched or run, or a plain notification.
describe('what /ha/call and /ha/script pass on to Home Assistant', () => {
  const echo = () => vi.fn(async (input) => ({ ...input, result: { ok: true } }));
  const call = (app, body) => request(app).post('/api/v1/home/ha/call').send(body);

  it.each([
    ['switch', 'turn_on', { entity_id: 'switch.fixture_plug' }],
    ['switch', 'turn_off', { entity_id: 'switch.fixture_plug' }],
    ['light', 'turn_on', { entity_id: 'light.fixture_lamp', brightness_pct: 40, transition: 2 }],
    ['light', 'toggle', { entity_id: 'light.fixture_lamp' }],
    ['fan', 'turn_off', { entity_id: 'fan.fixture_fan' }],
    ['input_boolean', 'turn_on', { entity_id: 'input_boolean.fixture_flag' }],
    ['cover', 'open_cover', { entity_id: 'cover.fixture_door' }],
    ['script', 'turn_on', { entity_id: 'script.fixture_scene_1' }],
    ['notify', 'fixture_phone', { message: 'hello' }],
    ['notify', 'fixture_phone', { message: 'hello', title: 'Station' }],
  ])('passes %s.%s on', async (domain, service, data) => {
    const execute = echo();
    const res = await call(buildApp({ callHomeAssistantService: { execute } }), { domain, service, data });
    expect(res.status).toBe(200);
    expect(execute).toHaveBeenCalledWith({ domain, service, data });
  });

  it.each([
    ['a domain outside the list', { domain: 'lock', service: 'unlock', data: { entity_id: 'lock.fixture_door' } }],
    ['a service outside the list', { domain: 'switch', service: 'reload', data: { entity_id: 'switch.fixture_plug' } }],
    ['a system service', { domain: 'homeassistant', service: 'restart', data: {} }],
    ['a shell command', { domain: 'shell_command', service: 'fixture', data: {} }],
    ['no entity', { domain: 'light', service: 'turn_off', data: {} }],
    ['no data at all', { domain: 'switch', service: 'turn_on' }],
    ['data that is a list', { domain: 'switch', service: 'turn_on', data: ['switch.fixture_plug'] }],
    ['every entity', { domain: 'light', service: 'turn_off', data: { entity_id: 'all' } }],
    ['several entities in a list', { domain: 'light', service: 'turn_on', data: { entity_id: ['light.fixture_lamp', 'light.fixture_other'] } }],
    ['several entities in one string', { domain: 'light', service: 'turn_on', data: { entity_id: 'light.fixture_lamp,light.fixture_other' } }],
    ['an entity of another domain', { domain: 'switch', service: 'turn_on', data: { entity_id: 'lock.fixture_door' } }],
    ['an area instead of an entity', { domain: 'light', service: 'turn_on', data: { entity_id: 'light.fixture_lamp', area_id: 'fixture_area' } }],
    ['a field outside the list', { domain: 'script', service: 'turn_on', data: { entity_id: 'script.fixture_scene_1', variables: { any: 'thing' } } }],
    ['a notification with no message', { domain: 'notify', service: 'fixture_phone', data: { title: 'Station' } }],
    ['a notification with an empty message', { domain: 'notify', service: 'fixture_phone', data: { message: '  ' } }],
    ['a notification with extra data', { domain: 'notify', service: 'fixture_phone', data: { message: 'hello', data: { push: {} } } }],
    ['a notification service that is not a plain name', { domain: 'notify', service: 'fixture/phone', data: { message: 'hello' } }],
    ['a domain that is not text', { domain: { $ne: 1 }, service: 'turn_on', data: { entity_id: 'switch.fixture_plug' } }],
  ])('refuses %s and calls nothing', async (_what, body) => {
    const execute = echo();
    const res = await call(buildApp({ callHomeAssistantService: { execute } }), body);
    expect(res.status).toBe(403);
    expect(res.body.ok).toBe(false);
    expect(execute).not.toHaveBeenCalled();
  });

  it('still answers 400 when domain or service is missing', async () => {
    const execute = echo();
    const res = await call(buildApp({ callHomeAssistantService: { execute } }), { data: { entity_id: 'switch.fixture_plug' } });
    expect(res.status).toBe(400);
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ['get', 'fixture_scene_1'], ['post', 'fixture_scene_1'], ['post', 'script.fixture_scene_1'],
  ])('runs a script by its plain id (%s %s)', async (method, id) => {
    const execute = echo();
    const res = await request(buildApp({ callHomeAssistantService: { execute } }))[method](`/api/v1/home/ha/script/${id}`);
    expect(res.status).toBe(200);
    expect(execute).toHaveBeenCalledWith({ domain: 'script', service: 'turn_on', data: { entity_id: 'script.fixture_scene_1' } });
  });

  it.each([
    ['get', 'fixture_scene_1,fixture_scene_2'], ['post', 'fixture_scene_1,script.fixture_scene_2'],
    ['post', 'script.fixture.nested'], ['post', 'Fixture%20Scene'], ['get', 'script.'],
  ])('refuses a script id that is not one plain id (%s %s)', async (method, id) => {
    const execute = echo();
    const res = await request(buildApp({ callHomeAssistantService: { execute } }))[method](`/api/v1/home/ha/script/${id}`);
    expect(res.status).toBe(403);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe('GET /api/v1/home/ha/state/:entityId (delegates to ReadHomeAssistantEntity)', () => {
  it.each(['home', 'home-automation'])('returns the state and change time through %s', async (alias) => {
    const lastChanged = '2026-12-29T03:32:14.123456+00:00';
    const getState = vi.fn().mockResolvedValue({ entityId: 'switch.a', state: 'off', lastChanged });
    const app = buildApp({ readHomeAssistantEntity: new ReadHomeAssistantEntity({ haGateway: { getState } }) });
    const res = await request(app).get(`/api/v1/${alias}/ha/state/switch.a`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, entityId: 'switch.a', state: 'off', lastChanged });
    expect(getState).toHaveBeenCalledWith('switch.a');
  });

  it('answers 400 for an id that is not domain.object_id', async () => {
    const getState = vi.fn();
    const app = buildApp({ readHomeAssistantEntity: new ReadHomeAssistantEntity({ haGateway: { getState } }) });
    const res = await request(app).get('/api/v1/home/ha/state/bad%20id');
    expect(res.status).toBe(400);
    expect(res.body.ok).toBe(false);
    expect(res.body.error).toMatch(/entityId/);
    expect(getState).not.toHaveBeenCalled();
  });

  it('answers 503 when Home Assistant is not configured', async () => {
    const res = await request(buildApp()).get('/api/v1/home/ha/state/switch.a');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ ok: false, error: 'Home Assistant not configured' });
  });
});

describe('GET /api/v1/home/photo (collection param routes through ArtMode resolver)', () => {
  const viewable = (id) => ({ id, imageUrl: `/img/${id}`, metadata: {} });

  function buildPhotoApp({ immichAdapter, artAdapter } = {}) {
    const app = express();
    app.use('/api/v1/home', createHomeAutomationRouter({
      homeAutomationService: new LegacyHomeAutomationService({ gallerySource: immichAdapter, artSource: artAdapter }),
      logger: silentLogger,
    }));
    return app;
  }

  it('?collection=kids draws the pool from artAdapter, NOT immichAdapter.search', async () => {
    const search = vi.fn();
    const getViewable = vi.fn().mockResolvedValue(viewable('aaa'));
    const collectionAssetIds = vi.fn().mockResolvedValue(['aaa']);
    const app = buildPhotoApp({
      immichAdapter: { search, getViewable },
      artAdapter: { collectionAssetIds },
    });

    const res = await request(app).get('/api/v1/home/photo?collection=kids&holdHours=12');

    expect(res.status).toBe(200);
    expect(collectionAssetIds).toHaveBeenCalledWith('kids');
    expect(search).not.toHaveBeenCalled();
    expect(getViewable).toHaveBeenCalledWith('aaa');
    expect(res.body.id).toBe('aaa');
    expect(res.body.imageUrl).toBe('/img/aaa');
  });

  it('no collection → legacy immichAdapter.search path (artAdapter untouched)', async () => {
    const search = vi.fn().mockResolvedValue({ items: [{ id: 'fav1' }] });
    const getViewable = vi.fn().mockResolvedValue(viewable('fav1'));
    const collectionAssetIds = vi.fn();
    const app = buildPhotoApp({
      immichAdapter: { search, getViewable },
      artAdapter: { collectionAssetIds },
    });

    const res = await request(app).get('/api/v1/home/photo?favorites=true');

    expect(res.status).toBe(200);
    expect(search).toHaveBeenCalledWith({ favorites: true, mediaType: 'image', take: 1000 });
    expect(collectionAssetIds).not.toHaveBeenCalled();
  });

  it('an empty collection yields 404 (no widening, no fallback to search)', async () => {
    const search = vi.fn();
    const app = buildPhotoApp({
      immichAdapter: { search, getViewable: vi.fn() },
      artAdapter: { collectionAssetIds: vi.fn().mockResolvedValue([]) },
    });

    const res = await request(app).get('/api/v1/home/photo?collection=kids');

    expect(res.status).toBe(404);
    expect(search).not.toHaveBeenCalled();
  });

  it('503 when a collection is requested but no artAdapter is wired', async () => {
    const app = buildPhotoApp({
      immichAdapter: { search: vi.fn(), getViewable: vi.fn() },
      artAdapter: undefined,
    });

    const res = await request(app).get('/api/v1/home/photo?collection=kids');

    expect(res.status).toBe(503);
  });
});
