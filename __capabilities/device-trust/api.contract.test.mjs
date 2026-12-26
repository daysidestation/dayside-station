import { expect, it, vi } from 'vitest';
import { routerFixture } from '../../tests/_lib/api-contract/routerFixture.mjs';
import { attestedKey, makeAuthority } from './server/adapters/fixtures/attestationChain.mjs';
import { MemoryKeyStore } from './server/application/usecases/fixtures/testPorts.mjs';
import { createDeviceTrustModule } from './server/composition.mjs';

const base = '/api/v1/device-trust', mine = base + '/devices/phone/keys', challenges = base + '/devices/phone/challenges';
const key = mine + '/device-1', devices = base + '/devices/{deviceId}', route = devices + '/keys/{keyId}';
const logger = { debug() {}, info() {}, warn() {}, error() {} };
const packageName = 'dev.example.phone', signerDigest = Buffer.alloc(32, 0x5a), now = Date.parse('2026-01-01T12:00:00.000Z');
const authority = makeAuthority();

// The real module over an in-memory key store. The owner's push is a spy.
const mounted = async () => {
  const keys = new MemoryKeyStore(), save = vi.spyOn(keys, 'saveAll'), sendOwnerPush = vi.fn(async () => ({ ok: true })), endAccess = vi.fn();
  const fixture = await routerFixture({ owner: '__capabilities/device-trust', count: 9, owned: row => row.surfaceId === 'http.device-trust',
    people: { owner: ['owner'], admin: ['admin'], member: ['member'], other: ['member'] },
    mount: app => {
      // Sign-in resolves these roles from the membership.
      app.use((req, _res, next) => { if (req.authIdentity) req.roles = req.authIdentity.membership.roles; next(); });
      app.use(base, createDeviceTrustModule({ ownerOf: id => id === 'phone' ? 'owner' : null, endAccess,
        checkDeviceToken: (id, value) => id !== 'phone' || value !== 'fixture' ? 'wrong_token' : keys.lost(id) ? 'device_lost' : true,
        readConfig: () => ({ allowed_packages: [packageName], allowed_signers: [signerDigest.toString('hex')] }), sendOwnerPush, now: () => now, roots: [authority.rootPem], adapters: { keys }, logger }).router);
    } });
  const phone = request => request.set('X-Dayside-Device', 'fleet:phone').set('Authorization', 'Bearer fixture');
  const enroll = async (keyId = 'device-1') => {
    const { body } = await phone(fixture.as(null).post(challenges)).send({ context: 'enroll' }).expect(200);
    const made = attestedKey(authority, { description: { challenge: Buffer.from(body.nonce, 'base64url'), signerDigest, packageName } });
    return phone(fixture.as(null).post(mine)).send({ keyId, purpose: 'device', challengeId: body.id, publicKey: made.publicKey, attestationChain: made.chain });
  };
  return { ...fixture, keys, save, sendOwnerPush, endAccess, phone, enroll };
};

it('lets a granted household owner read and change device trust', async () => {
  const { as, grant, enroll } = await mounted();
  expect((await enroll()).status).toBe(202);
  grant('device.trust.read', 'owner');
  await as('owner').get(base + '/keys').expect(200);
  grant('device.trust.write', 'owner');
  await as('owner').put(mine.replace('/keys', '/lost')).send({ lost: true }).expect(200);
});

it('enrolls a key only for the device itself, holding its own credential', async () => {
  const { as, grant, valid, save, sendOwnerPush, phone, enroll } = await mounted();
  const anonymous = as(null), ask = { context: 'enroll' };
  for (const path of [challenges, mine]) {
    await anonymous.post(path).send(ask).expect(401);
    await anonymous.post(path).set('X-Dayside-Device', 'fleet:phone').set('Authorization', 'Bearer other').send(ask).expect(401);
    await anonymous.post(path).set('X-Dayside-Device', 'fleet:tablet').set('Authorization', 'Bearer fixture').send(ask).expect(401);
    // A saved grant does not turn an account into the device.
    grant('device.trust.write', 'member');
    await as('member').post(path).send(ask).expect(403);
    await phone(as('member').post(path)).send(ask).expect(403);
  }
  expect(save).not.toHaveBeenCalled();
  valid('post', devices + '/challenges', await phone(anonymous.post(challenges)).send(ask).expect(200));
  valid('post', devices + '/challenges', await phone(anonymous.post(challenges)).send({ context: 'approval:decide' }).expect(400));
  valid('post', devices + '/challenges', await anonymous.post(challenges).set('X-Dayside-Device', 'fleet:phone').set('Authorization', 'Bearer other').send(ask).expect(401));
  expect(valid('post', devices + '/keys', await enroll()).status).toBe('pending');
  expect(sendOwnerPush).toHaveBeenCalledTimes(1);
  const repeated = await enroll();
  expect(repeated.status).toBe(409);
  valid('post', devices + '/keys', repeated);
  valid('post', devices + '/keys', await phone(anonymous.post(mine)).send({ keyId: '!' }).expect(400));
  expect(save).toHaveBeenCalledTimes(1);
});

it('shows one device\'s keys to that device or an adult administrator, and all keys only to the latter', async () => {
  const { as, grant, valid, state, phone, enroll } = await mounted();
  expect((await enroll()).status).toBe(202);
  const all = base + '/keys', list = devices + '/keys';
  for (const path of [all, mine]) {
    await as(null).get(path).expect(401);
    grant('device.trust.read', 'member');
    expect((await as('member').get(path).expect(403)).body).not.toHaveProperty('keys');
  }
  expect(valid('get', list, await phone(as(null).get(mine)).expect(200)).keys).toHaveLength(1);
  await phone(as(null).head(mine)).expect(200);
  // The device credential reaches only its own keys.
  await phone(as(null).get(base + '/devices/tablet/keys')).expect(401);
  await phone(as(null).get(all)).expect(401);
  const admin = as('admin');
  expect(valid('get', all, await admin.get(all).expect(200)).keys).toHaveLength(1);
  valid('get', list, await admin.get(mine).expect(200));
  await admin.head(all).expect(200);
  await admin.head(mine).expect(200);
  state.current = false;
  await admin.get(all).expect(403);
  await admin.get(mine).expect(403);
});

it('confirms and revokes a key only for an adult administrator\'s session', async () => {
  const { as, grant, valid, state, keys, save, phone, enroll } = await mounted();
  expect((await enroll()).status).toBe(202);
  save.mockClear();
  for (const path of [key + '/confirm', key + '/revoke']) {
    await as(null).post(path).expect(401);
    await phone(as(null).post(path)).expect(401);
    grant('device.trust.write', 'member');
    await as('member').post(path).expect(403);
  }
  state.current = false;
  await as('admin').post(key + '/confirm').expect(403);
  state.current = true;
  expect(save).not.toHaveBeenCalled();
  const admin = as('admin');
  expect(valid('post', route + '/confirm', await admin.post(key + '/confirm').expect(200)).key).toMatchObject({ status: 'active', confirmedBy: 'admin' });
  valid('post', route + '/confirm', await admin.post(key + '/confirm').expect(409));
  valid('post', route + '/confirm', await admin.post(mine + '/missing/confirm').expect(404));
  expect(valid('post', route + '/revoke', await admin.post(key + '/revoke').send({ reason: 'lost phone' }).expect(200)).key.revokedReason).toBe('lost phone');
  valid('post', route + '/revoke', await admin.post(key + '/revoke').expect(409));
  valid('post', route + '/revoke', await admin.post(mine + '/missing/revoke').expect(404));
  expect((await keys.get('phone', 'device-1')).status).toBe('revoked');
});

it('marks a phone lost: its own token hears device_lost, its access ends, and only an administrator undoes it', async () => {
  const { as, grant, valid, state, keys, endAccess, phone, enroll } = await mounted();
  expect((await enroll()).status).toBe(202);
  const lost = mine.replace('/keys', '/lost'), route = devices + '/lost';
  await as(null).put(lost).send({ lost: true }).expect(401);
  grant('device.trust.write', 'member');
  await as('member').put(lost).send({ lost: true }).expect(403);
  await phone(as(null).put(lost)).send({ lost: true }).expect(401);
  expect(keys.lost('phone')).toBeNull();
  grant('device.trust.write', 'admin');
  const admin = as('admin');
  valid('put', route, await admin.put(lost).send({ lost: 'yes' }).expect(400));
  expect(valid('put', route, await admin.put(lost).send({ lost: true }).expect(200)).lost.at).toBe('2026-01-01T12:00:00.000Z');
  expect(endAccess).toHaveBeenCalledExactlyOnceWith('phone');
  expect(valid('post', devices + '/challenges', await phone(as(null).post(challenges)).send({ context: 'enroll' }).expect(403)).code).toBe('device_lost');
  await phone(as(null).post(challenges)).set('Authorization', 'Bearer other').send({ context: 'enroll' }).expect(401);
  expect(valid('get', devices + '/keys', await admin.get(mine).expect(200)).lost.by).toBeTruthy();
  state.current = false;
  await admin.put(lost).send({ lost: false }).expect(403);
  state.current = true;
  expect(valid('put', route, await admin.put(lost).send({ lost: false }).expect(200)).lost).toBeNull();
  await phone(as(null).post(challenges)).send({ context: 'enroll' }).expect(200);
  expect(endAccess).toHaveBeenCalledOnce();
});
