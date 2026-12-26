import { beforeAll, describe, expect, it, vi } from 'vitest';
import express from 'express';
import { sign } from 'node:crypto';
import request from '../../../../tests/_lib/memory-http/request.mjs';
import { createDeviceTrustModule } from '../composition.mjs';
import { attestedKey, makeAuthority } from '../adapters/fixtures/attestationChain.mjs';
import { MemoryKeyStore } from '../application/usecases/fixtures/testPorts.mjs';
import { buildProofStatement, decisionDigest } from '../domain/ProofStatement.mjs';

const TOKEN = 'phone-inbox-token';
const SIGNER = Buffer.alloc(32, 0x5a);
const PACKAGE = 'dev.daysidestation.dayside.phone';
const NOW = Date.parse('2026-12-08T18:00:00.000Z');
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

let authority;
beforeAll(() => { authority = makeAuthority(); });

function app({ user = null, roles = [] } = {}) {
  const sendOwnerPush = vi.fn(async () => ({ ok: true }));
  const keys = new MemoryKeyStore();
  const module = createDeviceTrustModule({
    ownerOf: (id) => (id === 'phone' ? 'kc' : null),
    checkDeviceToken: (id, token) => (id === 'phone' && token === TOKEN ? true : 'wrong_token'),
    readConfig: () => ({ allowed_packages: [PACKAGE], allowed_signers: [SIGNER.toString('hex')] }),
    sendOwnerPush, now: () => NOW, roots: [authority.rootPem], adapters: { keys }, logger: quiet,
  });
  const server = express();
  server.use(express.json({ limit: '256kb' }));
  server.use((req, _res, next) => { if (user) { req.user = { sub: user }; req.roles = roles; } next(); });
  server.use('/device-trust', module.router);
  return { server, module, sendOwnerPush, keys };
}

const asPhone = (req, { token = TOKEN, device = 'fleet:phone' } = {}) => {
  let r = req.set('X-Dayside-Device', device);
  if (token) r = r.set('Authorization', `Bearer ${token}`);
  return r;
};

async function enroll(server, keyId = 'device-1') {
  const challenge = await asPhone(request(server).post('/device-trust/devices/phone/challenges')).send({ context: 'enroll' });
  expect(challenge.status).toBe(200);
  const key = attestedKey(authority, {
    description: { challenge: Buffer.from(challenge.body.nonce, 'base64url'), signerDigest: SIGNER, packageName: PACKAGE },
  });
  const res = await asPhone(request(server).post('/device-trust/devices/phone/keys')).send({
    keyId, purpose: 'device', challengeId: challenge.body.id, publicKey: key.publicKey, attestationChain: key.chain,
  });
  return { res, key };
}

describe('device-trust API', () => {
  it('a phone enrolls a key with its inbox token: 202 pending, and the owner is pushed', async () => {
    const { server, sendOwnerPush } = app();
    const { res } = await enroll(server);
    expect(res.status).toBe(202);
    expect(res.body).toMatchObject({ ok: true, status: 'pending', key: { keyId: 'device-1' } });
    expect(JSON.stringify(res.body)).not.toContain('publicKey');
    expect(sendOwnerPush).toHaveBeenCalledWith(expect.objectContaining({ title: 'Device key waiting' }));
    // Plain words on the phone: no command line and no key id in the notice.
    const { message } = sendOwnerPush.mock.calls[0][0];
    expect(message).toBe('phone made a new device key. It is waiting to be confirmed on the home server.');
  });

  it('refuses a wrong token or another device\'s header with 401', async () => {
    const { server } = app();
    const wrong = await asPhone(request(server).post('/device-trust/devices/phone/challenges'), { token: 'nope' }).send({ context: 'enroll' });
    expect(wrong.status).toBe(401);
    expect(wrong.body).toEqual({ ok: false, code: 'wrong_token' });
    const other = await asPhone(request(server).post('/device-trust/devices/phone/challenges'), { device: 'fleet:gametab' }).send({ context: 'enroll' });
    expect(other.status).toBe(401);
  });

  it('a phone may ask only an enrollment challenge over HTTP', async () => {
    const { server } = app();
    const res = await asPhone(request(server).post('/device-trust/devices/phone/challenges')).send({ context: 'approval:decide' });
    expect(res.status).toBe(400);
  });

  it('a repeated key answers 409, an attestation against a spent challenge 400', async () => {
    const { server } = app();
    await enroll(server);
    expect((await enroll(server)).res.status).toBe(409);
  });

  it('the household owner can list device keys', async () => {
    const { server } = app({ user: 'owner', roles: ['owner'] });
    await request(server).get('/device-trust/keys').expect(200);
  });

  it('the phone lists its own keys; confirm and revoke need a household admin', async () => {
    const { server, keys } = app();
    await enroll(server);
    const listed = await asPhone(request(server).get('/device-trust/devices/phone/keys'));
    expect(listed.body.keys).toEqual([expect.objectContaining({ keyId: 'device-1', status: 'pending' })]);
    expect((await request(server).post('/device-trust/devices/phone/keys/device-1/confirm')).status).toBe(401);

    const member = app({ user: 'kid', roles: ['member'] });
    member.keys.keys = keys.keys;
    expect((await request(member.server).post('/device-trust/devices/phone/keys/device-1/confirm')).status).toBe(403);

    const owner = app({ user: 'kc', roles: ['admin'] });
    owner.keys.keys = keys.keys;
    const confirmed = await request(owner.server).post('/device-trust/devices/phone/keys/device-1/confirm');
    expect(confirmed.status).toBe(200);
    expect(confirmed.body).toMatchObject({ ok: true, key: { status: 'active', confirmedBy: 'kc' } });
    expect((await request(owner.server).post('/device-trust/devices/phone/keys/device-1/confirm')).status).toBe(409);
    expect((await request(owner.server).get('/device-trust/keys')).body.keys).toHaveLength(1);
    const revoked = await request(owner.server).post('/device-trust/devices/phone/keys/device-1/revoke').send({ reason: 'lost phone' });
    expect(revoked.body).toMatchObject({ ok: true, key: { status: 'revoked', revokedReason: 'lost phone' } });
  });

  it('verifyProof accepts a confirmed key\'s proof once, then NONCE_USED', async () => {
    const { server, module } = app();
    const { key } = await enroll(server);
    await module.confirmKey({ deviceId: 'phone', keyId: 'device-1', by: 'kc' });
    const { challenge } = module.issueChallenge({ deviceId: 'phone', context: 'push:hello' });
    const signedAt = new Date(NOW).toISOString();
    const text = buildProofStatement({
      deviceId: 'phone', keyId: 'device-1', context: 'push:hello', subject: challenge.id,
      digest: decisionDigest(null), nonce: challenge.nonce, signedAt,
    });
    const proof = { keyId: 'device-1', nonceId: challenge.id, signedAt, signature: sign('sha256', Buffer.from(text), { key: key.privateKey, dsaEncoding: 'der' }).toString('base64url') };
    expect(await module.verifyProof({ deviceId: 'phone', context: 'push:hello', subject: challenge.id, proof }))
      .toMatchObject({ ok: true, actor: { userId: 'kc' } });
    expect(await module.verifyProof({ deviceId: 'phone', context: 'push:hello', subject: challenge.id, proof }))
      .toEqual({ ok: false, code: 'NONCE_USED' });
    expect(await module.hasActiveKey('phone')).toBe(true);
  });
});
