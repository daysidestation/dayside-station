import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { permissionGate } from '../../../middleware/permissionGate.mjs';
import { createAdminDeviceRemoteRouter } from './device-remote.mjs';

const SESSION = {
  rev: 1765300000000,
  for: 'kid-a',
  experience: { kind: 'game', ref: 'pokemon-red', title: 'Pokémon Red' },
  durationMs: 1_800_000,
  remainingMs: 1_800_000,
  reason: '',
};

function build(overrides = {}, { authorize = false } = {}) {
  const service = {
    getSession: vi.fn(async () => ({ ok: true, active: true, session: SESSION })),
    startSession: vi.fn(async () => ({ ok: true, session: SESSION })),
    endSession: vi.fn(async () => ({ ok: true, ended: true, rev: 1765300000001 })),
    ...overrides,
  };
  const logger = { warn: vi.fn(), error: vi.fn() };
  const app = express();
  app.use(express.json());
  const prefix = '/api/v1/admin/household/devices/:deviceId/console';
  if (authorize) {
    app.use('/api/v1', (req, _res, next) => {
      const role = req.get('x-test-role');
      if (role) {
        req.roles = [role];
        req.user = { id: 'test-user' };
      }
      next();
    });
    app.use('/api/v1', permissionGate({
      roles: { admin: { apps: ['admin'] }, parent: { apps: ['dashboard'] } },
      appRoutes: { admin: ['admin/*'] },
      logger,
    }));
  }
  app.use(prefix, createAdminDeviceRemoteRouter({ service, logger }));
  return { app, service, logger };
}

const route = (suffix = '') => `/api/v1/admin/household/devices/tablet/console/session${suffix}`;

describe('Admin device console router: sessions', () => {
  it('GET /session answers the device session', async () => {
    const { app, service } = build();
    const response = await request(app).get(route()).expect(200);
    expect(response.body).toEqual({ ok: true, active: true, session: SESSION });
    expect(service.getSession).toHaveBeenCalledWith('tablet');
  });

  it('POST /session forwards the body to the service as it came', async () => {
    const { app, service } = build();
    const body = { for: 'kid-a', experience: { kind: 'video', ref: 'plex:266151', title: 'Film' }, durationMs: 900_000, reason: 'Chores done' };
    const response = await request(app).post(route()).send(body).expect(200);
    expect(response.body).toEqual({ ok: true, session: SESSION });
    expect(service.startSession).toHaveBeenCalledWith('tablet', body);
  });

  it('POST /session/end ends with no body', async () => {
    const { app, service } = build();
    const response = await request(app).post(route('/end')).expect(200);
    expect(response.body).toMatchObject({ ok: true, ended: true });
    expect(service.endSession).toHaveBeenCalledWith('tablet');
  });

  it('a refused start answers 400 with the validation message', async () => {
    const error = Object.assign(new Error('Not a household member: stranger'), {
      name: 'ValidationError', code: 'INVALID_REMOTE_DEVICE_INPUT',
    });
    const { app } = build({ startSession: vi.fn(async () => { throw error; }) });
    const response = await request(app).post(route()).send({ for: 'stranger' }).expect(400);
    expect(response.body).toEqual({ ok: false, error: 'Not a household member: stranger', code: 'INVALID_REMOTE_DEVICE_INPUT' });
  });

  it('a device without the session player answers 501 with its reason', async () => {
    const error = Object.assign(new Error('private'), {
      code: 'DAYSIDE_ANDROID_UNSUPPORTED', reason: 'no session player on this build',
    });
    const { app } = build({ getSession: vi.fn(async () => { throw error; }) });
    const response = await request(app).get(route()).expect(501);
    expect(response.body).toEqual({
      ok: false,
      error: 'This device cannot perform that action: no session player on this build.',
      code: 'DAYSIDE_ANDROID_UNSUPPORTED',
    });
  });

  it('a device that is not on the Android app answers 422', async () => {
    const error = Object.assign(new Error('Device is not configured for DaysideStation Android administration'), { code: 'NOT_DAYSIDE_ANDROID' });
    const { app } = build({ endSession: vi.fn(async () => { throw error; }) });
    await request(app).post(route('/end')).expect(422);
  });

  it('requires Admin app permission', async () => {
    const { app, service } = build({}, { authorize: true });
    await request(app).post(route()).send({}).expect(401);
    await request(app).post(route()).set('x-test-role', 'parent').send({}).expect(403);
    await request(app).post(route('/end')).set('x-test-role', 'admin').expect(200);
    expect(service.startSession).not.toHaveBeenCalled();
    expect(service.endSession).toHaveBeenCalledTimes(1);
  });
});
