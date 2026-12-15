import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createNotificationsRouter } from './notifications.mjs';

function app(result = { ok: true }) {
  const respond = { execute: vi.fn().mockResolvedValue(result) };
  const a = express();
  a.use(createNotificationsRouter({ respondToNotificationAction: respond }));
  return { a, respond };
}
const body = { notificationId: 'n1', actionId: 'DONOW_APPROVE_7', username: 'u' };

describe('POST /actions', () => {
  it('200 when the handler took it', async () => {
    const { a, respond } = app();
    const res = await request(a).post('/actions').send({ ...body, reply: 'ok' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(respond.execute).toHaveBeenCalledWith({ notificationId: 'n1', actionId: 'DONOW_APPROVE_7', reply: 'ok', username: 'u' });
  });
  it('400 when an id is missing', async () => {
    const res = await request(app().a).post('/actions').send({ actionId: 'A' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('BAD_REQUEST');
  });
  it('400 for a reply over 1000 characters', async () => {
    expect((await request(app().a).post('/actions').send({ ...body, reply: 'x'.repeat(1001) })).status).toBe(400);
  });
  it('400 for a reply with control characters', async () => {
    expect((await request(app().a).post('/actions').send({ ...body, reply: 'a\u0007b' })).status).toBe(400);
  });
  it('accepts a reply with a newline', async () => {
    expect((await request(app().a).post('/actions').send({ ...body, reply: 'line one\nline two' })).status).toBe(200);
  });
  it('404 ACTION_UNKNOWN when nobody claims the action', async () => {
    const res = await request(app({ ok: false, code: 'ACTION_UNKNOWN' }).a).post('/actions').send(body);
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('ACTION_UNKNOWN');
  });
  it('409 with the handler code when it refuses', async () => {
    const res = await request(app({ ok: false, code: 'ALREADY_DECIDED' }).a).post('/actions').send(body);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ALREADY_DECIDED');
  });
  it('500 never leaks: a throwing handler is a 502 with a code', async () => {
    const respond = { execute: vi.fn().mockRejectedValue(new Error('boom')) };
    const a = express(); a.use(createNotificationsRouter({ respondToNotificationAction: respond }));
    const res = await request(a).post('/actions').send(body);
    expect(res.status).toBe(502);
    expect(res.body.code).toBe('ACTION_FAILED');
  });
});

describe('POST /actions unauthorized device', () => {
  it('401 DEVICE_UNAUTHORIZED', async () => {
    const res = await request(app({ ok: false, code: 'DEVICE_UNAUTHORIZED' }).a).post('/actions').send(body);
    expect(res.status).toBe(401);
  });
});

describe('POST /actions device and proof', () => {
  const proof = { keyId: 'device-1', nonceId: 'c-abc', signedAt: '2026-12-08T10:00:00-08:00', signature: 'sig' };

  it('passes the header device and the proof to the use case', async () => {
    const { a, respond } = app();
    const res = await request(a).post('/actions').set('X-Dayside-Device', 'fleet:phone').send({ ...body, proof });
    expect(res.status).toBe(200);
    expect(respond.execute).toHaveBeenCalledWith({ ...body, reply: null, deviceId: 'phone', proof });
  });
  it('takes the body device when there is no header', async () => {
    const { a, respond } = app();
    await request(a).post('/actions').send({ ...body, deviceId: 'gametab', proof });
    expect(respond.execute.mock.calls[0][0].deviceId).toBe('gametab');
  });
  it('400 when the body device disagrees with the header', async () => {
    const { a, respond } = app();
    const res = await request(a).post('/actions').set('X-Dayside-Device', 'fleet:phone').send({ ...body, deviceId: 'gametab', proof });
    expect(res.status).toBe(400);
    expect(respond.execute).not.toHaveBeenCalled();
  });
  it('400 for a header that is not a fleet id, and for a proof that is not an object', async () => {
    expect((await request(app().a).post('/actions').set('X-Dayside-Device', 'phone').send(body)).status).toBe(400);
    expect((await request(app().a).post('/actions').send({ ...body, proof: 'sig' })).status).toBe(400);
    expect((await request(app().a).post('/actions').send({ ...body, proof: [proof] })).status).toBe(400);
  });
  it('401 carries the refusal reason', async () => {
    const res = await request(app({ ok: false, code: 'DEVICE_UNAUTHORIZED', reason: 'NONCE_USED' }).a).post('/actions').send({ ...body, proof });
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ ok: false, code: 'DEVICE_UNAUTHORIZED', reason: 'NONCE_USED' });
  });
});

describe('POST /actions approval decision', () => {
  const proof = { keyId: 'device-1', nonceId: 'c-abc', signedAt: '2026-12-08T10:00:00-08:00', signature: 'sig' };
  const press = { notificationId: 'n1', actionId: 'APPROVAL_apr-0123456789abcdef_APPROVE', deviceId: 'phone', proof };

  it('passes the signed decision to the use case', async () => {
    const { a, respond } = app();
    const decision = { decision: 'approve', terms: { minutes: 15 }, message: null };
    expect((await request(a).post('/actions').send({ ...press, decision })).status).toBe(200);
    expect(respond.execute.mock.calls[0][0].decision).toEqual(decision);
  });
  it('400 for a key the door does not know', async () => {
    const { a, respond } = app();
    expect((await request(a).post('/actions').send({ ...press, extra: 1 })).status).toBe(400);
    expect(respond.execute).not.toHaveBeenCalled();
  });
  it('400 for a malformed or oversized decision', async () => {
    const { a } = app();
    for (const decision of [{ decision: 'maybe' }, { decision: 'approve', terms: [] }, { decision: 'deny', why: 'x' },
      { decision: 'deny', message: 'a\u0007b' }, { decision: 'deny', message: 'x'.repeat(2100) }, 'approve']) {
      expect((await request(a).post('/actions').send({ ...press, decision })).status, JSON.stringify(decision)).toBe(400);
    }
  });
  it('409 with the approval code, 401 with the proof reason', async () => {
    const decision = { decision: 'approve', terms: { minutes: 15 }, message: null };
    const refused = await request(app({ ok: false, code: 'BIOMETRIC_REQUIRED' }).a).post('/actions').send({ ...press, decision });
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('BIOMETRIC_REQUIRED');
    const unproven = await request(app({ ok: false, code: 'DEVICE_UNAUTHORIZED', reason: 'NONCE_USED' }).a).post('/actions').send({ ...press, decision });
    expect(unproven.status).toBe(401);
    expect(unproven.body).toEqual({ ok: false, code: 'DEVICE_UNAUTHORIZED', reason: 'NONCE_USED' });
  });
});
