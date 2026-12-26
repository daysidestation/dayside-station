import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createHomeAssistantAdminRouter } from './adminRouter.mjs';
import { HouseholdExposureStore } from '../adapters/HouseholdExposureStore.mjs';

const ADMIN = { sub: 'user_4', roles: ['admin'] };
const invalid = () => Object.assign(new Error('triggers[0].name is required'), {
  name: 'ValidationError', code: 'INVALID_EXPOSURE', status: 400, field: 'triggers[0].name',
});

function make({ user = ADMIN, overrides = {} } = {}) {
  const stores = {
    home: {
      list: vi.fn(async () => [{ id: 'p1', label: 'HA', createdAt: 1, lastSeenAt: 2 }, { id: 'p2', label: 'HA 2', createdAt: 3, lastSeenAt: null }]),
      createCode: vi.fn(async () => ({ code: 'ABCD-1234', expiresAt: 600_000 })),
      revoke: vi.fn(async id => id === 'p1'),
    },
  };
  const deps = {
    exposure: {
      load: vi.fn(async () => ({ gates: [], triggers: [] })),
      save: vi.fn(async (_hid, raw) => { if (!raw?.ok) throw invalid(); return { gates: [], triggers: [] }; }),
    },
    pairingsFor: vi.fn(hid => stores[hid] ?? (stores[hid] = { list: vi.fn(async () => []), createCode: vi.fn(), revoke: vi.fn(async () => false) })),
    hub: { send: vi.fn(() => 'E.1'), isConnected: vi.fn(id => id === 'p1'), disconnect: vi.fn(() => 1) },
    bridge: { manifest: vi.fn(async hid => ({ hid, entities: [] })) },
    gates: {
      getCurrentGates: vi.fn(async () => ({
        definitions: [{ id: 'school.homework_done', subjectKinds: ['learner'], periodKinds: ['local_day'], expression: {} }],
      })),
    },
    listTriggers: vi.fn(async () => [{ location: 'livingroom', type: 'nfc', value: '04a1', label: 'Story' }]),
    listSubjects: vi.fn(async hid => [{ kind: 'household', id: hid }, { kind: 'learner', id: 'user_4' }]),
    now: () => 5_000,
    ...overrides,
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.householdId = req.get('x-test-hid') ?? 'home'; if (user) req.user = user; next(); });
  app.use(createHomeAssistantAdminRouter(deps));
  deps.pairings = stores.home;
  return { app, deps, stores };
}

describe('HA admin router: access', () => {
  it('lets a household owner read exposure', async () => {
    const { app } = make({ user: { sub: 'owner', roles: ['owner'] } });
    await request(app).get('/admin/exposure').expect(200);
  });

  it('answers 403 to a signed-in non-admin and 401 to no session, and touches nothing', async () => {
    const { app, deps } = make({ user: { sub: 'user_4', roles: ['member'] } });
    expect((await request(app).get('/admin/exposure').expect(403)).body.code).toBe('ADMIN_REQUIRED');
    await request(app).delete('/admin/pairings/p1').expect(403);
    expect(deps.exposure.load).not.toHaveBeenCalled();
    expect(deps.pairings.revoke).not.toHaveBeenCalled();
    const anon = make({ user: null });
    await request(anon.app).post('/admin/pairings/code').expect(401);
    expect(anon.deps.pairings.createCode).not.toHaveBeenCalled();
  });
});

describe('HA admin router: exposure', () => {
  it('reads the household exposure', async () => {
    const { app, deps } = make();
    expect((await request(app).get('/admin/exposure').expect(200)).body).toEqual({ gates: [], triggers: [] });
    expect(deps.exposure.load).toHaveBeenCalledWith('home');
  });

  it('still reads a file with a bad hand edit, and lists what it skipped', async () => {
    const exposure = new HouseholdExposureStore({
      configService: {
        reloadHouseholdAppConfig: () => ({ triggers: [
          { location: 'hall', type: 'nfc', value: 1001, name: 'Tag' },
          { location: 'hall', type: 'barcode', name: 'No value' },
        ] }),
        getHouseholdAppConfigPath: () => null,
      },
    });
    const { app } = make({ overrides: { exposure } });
    const body = (await request(app).get('/admin/exposure').expect(200)).body;
    expect(body.triggers.map(t => t.value)).toEqual(['1001']);
    expect(body.invalid).toEqual([{ index: 1, kind: 'trigger', field: 'triggers[1].value', reason: 'triggers[1].value is required' }]);
  });

  it('answers 400 to invalid exposure and tells no one', async () => {
    const { app, deps } = make();
    const r = await request(app).put('/admin/exposure').send({ triggers: [{}] }).expect(400);
    expect(r.body).toEqual({ error: 'triggers[0].name is required', code: 'INVALID_EXPOSURE' });
    expect(deps.hub.send).not.toHaveBeenCalled();
  });

  it('saves valid exposure and sends manifest_changed to the household', async () => {
    const { app, deps } = make();
    const r = await request(app).put('/admin/exposure').send({ ok: true }).expect(200);
    expect(r.body).toEqual({ gates: [], triggers: [] });
    expect(deps.exposure.save).toHaveBeenCalledWith('home', { ok: true });
    expect(deps.hub.send).toHaveBeenCalledWith({ type: 'manifest_changed' }, { hid: 'home' });
  });

  it('previews the manifest HA would see', async () => {
    const { app } = make();
    expect((await request(app).get('/admin/preview').expect(200)).body).toEqual({ hid: 'home', entities: [] });
  });
});

describe('HA admin router: candidates', () => {
  it('lists gate definitions, subjects and triggers for the household', async () => {
    const { app, deps } = make();
    const r = await request(app).get('/admin/candidates').expect(200);
    expect(r.body).toEqual({
      gates: [{ id: 'school.homework_done', subjectKinds: ['learner'] }],
      subjects: [{ kind: 'household', id: 'home' }, { kind: 'learner', id: 'user_4' }],
      triggers: [{ location: 'livingroom', type: 'nfc', value: '04a1', label: 'Story' }],
    });
    expect(deps.gates.getCurrentGates).toHaveBeenCalledWith('home');
    expect(deps.listSubjects).toHaveBeenCalledWith('home');
    expect(deps.listTriggers).toHaveBeenCalledWith('home');
  });
});

describe('HA admin router: pairings', () => {
  it('lists pairings with whether each has a live stream', async () => {
    const { app } = make();
    const r = await request(app).get('/admin/pairings').expect(200);
    expect(r.body).toEqual([
      { id: 'p1', label: 'HA', createdAt: 1, lastSeenAt: 2, connected: true },
      { id: 'p2', label: 'HA 2', createdAt: 3, lastSeenAt: null, connected: false },
    ]);
  });

  it('lists, creates codes for and revokes only the request household\'s pairings', async () => {
    const { app, deps, stores } = make();
    expect((await request(app).get('/admin/pairings').set('x-test-hid', 'home2').expect(200)).body).toEqual([]);
    await request(app).delete('/admin/pairings/p1').set('x-test-hid', 'home2').expect(404);
    expect(stores.home.list).not.toHaveBeenCalled();
    expect(stores.home.revoke).not.toHaveBeenCalled();
    expect(deps.hub.disconnect).not.toHaveBeenCalled();
    expect(deps.pairingsFor).toHaveBeenCalledWith('home2');
  });

  it('creates a pairing code at the injected time, uncached', async () => {
    const { app, deps } = make();
    const r = await request(app).post('/admin/pairings/code').expect(200);
    expect(r.body).toEqual({ code: 'ABCD-1234', expiresAt: 600_000 });
    expect(r.headers['cache-control']).toBe('private, no-store');
    expect(deps.pairings.createCode).toHaveBeenCalledWith({ now: 5_000 });
  });

  it('revoke calls both revoke and disconnect', async () => {
    const { app, deps } = make();
    await request(app).delete('/admin/pairings/p1').expect(204);
    expect(deps.pairings.revoke).toHaveBeenCalledWith('p1');
    expect(deps.hub.disconnect).toHaveBeenCalledWith('p1');
  });

  it('answers 404 to an unknown pairing and disconnects nothing', async () => {
    const { app, deps } = make();
    expect((await request(app).delete('/admin/pairings/zz').expect(404)).body.code).toBe('PAIRING_UNKNOWN');
    expect(deps.hub.disconnect).not.toHaveBeenCalled();
  });
});

describe('HA admin router: partial failures', () => {
  it('returns the candidates that loaded and names the part that failed', async () => {
    const unavailable = Object.assign(new Error('State Gates policy is unavailable'), { code: 'POLICY_UNAVAILABLE', status: 503 });
    const { app } = make({ overrides: { gates: { getCurrentGates: vi.fn(async () => { throw unavailable; }) } } });
    const r = await request(app).get('/admin/candidates').expect(200);
    expect(r.body).toEqual({
      gates: [],
      subjects: [{ kind: 'household', id: 'home' }, { kind: 'learner', id: 'user_4' }],
      triggers: [{ location: 'livingroom', type: 'nfc', value: '04a1', label: 'Story' }],
      errors: [{ part: 'gates', code: 'POLICY_UNAVAILABLE' }],
    });
  });

  it('still answers 200 to a saved exposure when the manifest_changed notice fails', async () => {
    const logger = { warn: vi.fn() };
    const { app, deps } = make({ overrides: { logger, hub: { send: vi.fn(() => { throw new Error('boom'); }), isConnected: vi.fn(), disconnect: vi.fn() } } });
    await request(app).put('/admin/exposure').send({ ok: true }).expect(200);
    expect(deps.exposure.save).toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith('home-assistant.manifest_changed.send_failed', expect.objectContaining({ householdId: 'home' }));
  });
});
