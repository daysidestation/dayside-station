import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createAdminDeviceRemoteRouter } from './device-remote.mjs';

function build(error) {
  const service = { getStatus: vi.fn(async () => { throw error; }) };
  const app = express();
  app.use(express.json());
  app.use('/devices/:deviceId/console', createAdminDeviceRemoteRouter({
    service,
    logger: { warn: vi.fn(), error: vi.fn() },
  }));
  return app;
}

describe('admin device remote router: dayside-android gateway errors', () => {
  it.each([
    ['NOT_DAYSIDE_ANDROID', 422],
    ['DAYSIDE_ANDROID_UNSUPPORTED', 501],
    ['DAYSIDE_ANDROID_CONFIGURATION_ERROR', 503],
    ['DAYSIDE_ANDROID_TIMEOUT', 504],
    ['DAYSIDE_ANDROID_UNREACHABLE', 502],
    ['DAYSIDE_ANDROID_AUTH_REJECTED', 502],
    ['DAYSIDE_ANDROID_COMMAND_REJECTED', 502],
    ['DAYSIDE_ANDROID_INVALID_RESPONSE', 502],
    ['DAYSIDE_ANDROID_DEPENDENCY_FAILED', 502],
    ['DAYSIDE_ANDROID_DEVICE_TIMEOUT', 504],
  ])('maps %s to HTTP %i with a message of its own', async (code, status) => {
    const error = Object.assign(new Error('private upstream details'), { code });
    const response = await request(build(error))
      .get('/devices/tablet/console/status')
      .expect(status);

    expect(response.body).toMatchObject({ ok: false, code });
    if (status >= 500) {
      expect(response.body.error).not.toContain('private upstream details');
      expect(response.body.error).not.toBe('Internal server error');
    }
  });

  it('tells the operator why the device cannot do it, using the device reason and nothing else', async () => {
    const error = Object.assign(new Error('private upstream details'), {
      code: 'DAYSIDE_ANDROID_UNSUPPORTED', reason: 'device owner required',
    });
    const response = await request(build(error)).get('/devices/tablet/console/status').expect(501);
    expect(response.body.error).toBe('This device cannot perform that action: device owner required.');
    expect(response.body.error).not.toContain('private upstream details');
  });

  it.each([
    ['a long reason', 'x'.repeat(500)],
    ['a multi-line reason', 'device owner required\nstack trace here'],
    ['a non-string reason', { nested: true }],
  ])('ignores %s', async (_label, reason) => {
    const error = Object.assign(new Error('private upstream details'), { code: 'DAYSIDE_ANDROID_UNSUPPORTED', reason });
    const response = await request(build(error)).get('/devices/tablet/console/status').expect(501);
    expect(response.body.error).toBe('This device cannot perform that action.');
  });

  it('does not add a reason to any other code', async () => {
    const error = Object.assign(new Error('x'), { code: 'DAYSIDE_ANDROID_UNREACHABLE', reason: 'device owner required' });
    const response = await request(build(error)).get('/devices/tablet/console/status').expect(502);
    expect(response.body.error).toBe('The kiosk app is unreachable.');
  });

  it('answers 409 for a conflict and shows the operator the plain-word message', async () => {
    const error = Object.assign(new Error('The kiosk cannot do that right now: the kiosk window is not open'), { code: 'DAYSIDE_ANDROID_CONFLICT' });
    const response = await request(build(error)).get('/devices/tablet/console/status').expect(409);
    expect(response.body).toEqual({
      ok: false, code: 'DAYSIDE_ANDROID_CONFLICT', error: 'The kiosk cannot do that right now: the kiosk window is not open',
    });
  });

  it('gives the two device-side failures messages of their own', async () => {
    const messages = [];
    for (const code of ['DAYSIDE_ANDROID_DEPENDENCY_FAILED', 'DAYSIDE_ANDROID_DEVICE_TIMEOUT', 'DAYSIDE_ANDROID_UNREACHABLE', 'DAYSIDE_ANDROID_TIMEOUT']) {
      const response = await request(build(Object.assign(new Error('x'), { code }))).get('/devices/tablet/console/status');
      messages.push(response.body.error);
    }
    expect(new Set(messages).size).toBe(4);
  });
});
