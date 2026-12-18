// @vitest-environment node
import { workloadScope } from '../../../../__capabilities/iam/server/public.mjs';
import { expect, it } from 'vitest';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ServiceCredentialRegistry } from '#apps/auth/ServiceCredentialRegistry.mjs';
import { YamlServiceCredentialStore, NodeServiceCredentialSecrets } from '#adapters/auth/YamlServiceCredentialStore.mjs';

import express from 'express';
import request from 'supertest';
import { phoneOfflineBinding, phoneProgress, stationRouter, workloadManagementRouter } from '#api/v1/routers/device.mjs';
import { workloadResolver } from '#api/middleware/deviceResolver.mjs';
import { createWorkloads } from '../../../../__backend/src/5_composition/access/workloads.mjs';

it('Enroll workload and phone identities', async ({ onTestFinished }) => {
  const root = mkdtempSync(join(tmpdir(), 'iam-station-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const householdId = 'home';
  const repository = new YamlServiceCredentialStore({ householdIds: () => [householdId],
    dataService: { household: { resolvePath: key => join(root, key) } } });
  let now = 1;
  let active = true;
  const audit = [];
  const registry = new ServiceCredentialRegistry({ repository, secrets: new NodeServiceCredentialSecrets(),
    runManagementAuthorized: (_, effect) => effect(), now: () => now, audit: (...args) => audit.push(args),
    resolveMembership: (_, personId) => ({ active, accountId: 'account-' + personId, personId }) });
  const target = { householdId, type: 'display', id: 'hall' };
  const operation = 'display.read';
  const issue = (id, kind, usage) => registry.issue({ ctx: { householdId }, householdId, credentialId: id,
    id, kind, usages: [usage], grants: [{ id: 'grant', action: operation, scope: 'resource',
      grantee: { kind, id }, resource: target }, ...(id === 'phone' ? [{
        id: 'progress', action: 'media.offline-progress', scope: 'resource', grantee: { kind, id },
        resource: { householdId, type: 'device', id },
      }] : [])] });
  const verify = (credential, overrides) => registry.verifyWorkload({ credential, operation, target, ...overrides });
  const service = await issue('job', 'service', operation);
  const rotated = await registry.rotate({ ctx: { householdId }, householdId, credentialId: 'job', expectedVersion: 1 });
  expect(await verify(service.credential)).toBeNull();
  expect(await verify(rotated.credential)).toMatchObject({ principalId: 'job' });
  expect(await verify(rotated.credential, { target: { ...target, id: 'other' } })).toBeNull();
  expect(await verify(undefined, { deviceId: 'job' })).toBeNull();
  const phone = await issue('phone', 'device', 'phone-inbox');
  expect(await verify(phone.credential)).toBeNull();
  const bind = (personId, expectedVersion) => registry.bindOwner({
    householdId, ctx: { householdId }, credentialId: 'phone', expectedVersion,
    expectedBindingRevision: expectedVersion - 1, personId,
  });
  const apiPhone = express().set('trust proxy', true);
  apiPhone.post('/:deviceId', (req, res, next) => { req.householdId = householdId; next(); }, phoneOfflineBinding(registry));
  const binding = (value, id = 'phone') => request(apiPhone).post('/' + id)
    .set('X-Forwarded-Proto', 'https').set('Authorization', 'Bearer ' + value);
  await binding(phone.credential).expect(401);
  const initial = await bind('owner', 1);
  const firstLease = (await binding(initial.credential).expect(200)).body;
  expect(firstLease.partition).toMatch(/^[a-f0-9]{64}$/);
  await binding(initial.credential, 'other').expect(401);
  expect(await verify(phone.credential)).toBeNull();
  expect((await verify(initial.credential)).owner.accountId).toBe('account-owner');
  const writes = [];
  let switchBeforeDispatch;
  apiPhone.post('/:deviceId/progress', express.json(), (req, res, next) => { req.householdId = householdId; next(); },
    phoneProgress({ registry, householdId, record: body => { writes.push(body); return { ok: true }; },
      runAuthorized: async ({ revalidate }, effect) => {
        expect(await revalidate()).toBe(true);
        await switchBeforeDispatch?.();
        return effect();
      },
    }));
  const replay = (credential, lease) => request(apiPhone).post('/phone/progress')
    .set('X-Forwarded-Proto', 'https').set('Authorization', 'Bearer ' + credential)
    .set('X-Dayside-Binding-Revision', String(lease.bindingRevision)).set('X-Dayside-Partition', lease.partition)
    .send({ type: 'plex', assetId: 'plex:1', seconds: 20, percent: 40, userId: 'other', deviceId: 'other' });
  await replay(initial.credential, { ...firstLease, bindingRevision: 99 }).expect(403);
  expect(writes).toHaveLength(0);
  await replay(initial.credential, firstLease).expect(200);
  expect(writes[0]).toMatchObject({ deviceId: 'fleet:phone', spotDeviceId: 'fleet:phone' });
  expect(writes[0]).not.toHaveProperty('userId');
  let attempts;
  switchBeforeDispatch = async () => { attempts = await Promise.allSettled([bind('second', 2), bind('third', 2)]); };
  await replay(initial.credential, firstLease).expect(403);
  expect(writes).toHaveLength(1);
  expect(attempts.filter(row => row.status === 'fulfilled')).toHaveLength(1);
  expect(attempts.find(row => row.status === 'rejected').reason.code).toBe('stale_revision');
  const reassigned = attempts.find(row => row.status === 'fulfilled').value;
  await binding(initial.credential).expect(401);
  await replay(reassigned.credential, firstLease).expect(403);
  expect(writes).toHaveLength(1);
  expect((await binding(reassigned.credential).expect(200)).body.partition).not.toBe(firstLease.partition);
  expect(await verify(initial.credential)).toBeNull();
  expect(await registry.verifyVersion({ householdId, credentialId: 'phone', version: 2, usage: 'phone-inbox' })).toBeNull();
  await expect(registry.rotate({ householdId, ctx: { householdId }, credentialId: 'phone', expectedVersion: 2 }))
    .rejects.toMatchObject({ code: 'stale_revision' });
  expect(await verify(reassigned.credential)).toMatchObject({
    version: 3, bindingRevision: 2, owner: reassigned.metadata.owner,
  });
  active = false;
  expect(await verify(reassigned.credential)).toBeNull();

  const { credential: claim } = await issue('hall', 'device', 'station');
  expect(await registry.verify({ credential: claim, usage: 'station' })).toBeNull();
  const keys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const publicKey = keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const redeem = () => registry.redeemStation({ householdId, claim, publicKey });
  const results = await Promise.all([redeem(), redeem()]);
  expect(results.filter(Boolean)).toHaveLength(1);
  const challengeFor = () => registry.stationChallenge({ householdId, credentialId: 'hall' });
  const session = challenge => registry.stationSession({ householdId, challenge,
    signature: sign('sha256', Buffer.from(challenge), keys.privateKey).toString('base64') });
  const first = await challengeFor();
  now = first.expiresAt;
  expect(await session(first.challenge)).toBeNull();
  const expiring = await session((await challengeFor()).challenge);
  now = expiring.expiresAt;
  expect(await verify(expiring.credential)).toBeNull();
  const { challenge } = await challengeFor();
  const { credential } = await session(challenge);
  expect(await session(challenge)).toBeNull();
  expect(await verify(credential)).toMatchObject({ principalId: 'hall' });
  expect(await verify(credential, { target: { ...target, householdId: 'other' } })).toBeNull();
  await registry.revoke({ householdId, ctx: { householdId }, credentialId: 'hall', expectedVersion: 2 });
  expect(await verify(credential)).toBeNull();
  const expired = await issue('other', 'device', 'station');
  now += 300_000;
  expect(await registry.redeemStation({ householdId, claim: expired.credential, publicKey })).toBeNull();
  expect(audit.some(([event]) => event === 'access.credential.paired')).toBe(true);
  for (const token of [claim, credential, phone.credential, initial.credential, reassigned.credential]) expect(JSON.stringify(audit)).not.toContain(token);
});

it('only an approved household can pair, rotate and address its own display', async ({ onTestFinished }) => {
  const root = mkdtempSync(join(tmpdir(), 'iam-http-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const householdId = 'a';
  const credentialId = 'screen';
  const target = { type: 'display', id: 'hall', householdId };
  const action = 'display.read';
  const entry = { kind: 'device', id: 'hall', credentialId, usages: ['station'],
    grants: [{ id: 'read', action, scope: 'resource', grantee: { kind: 'device', id: 'hall' }, resource: target }] };
  const runtime = {
    routes: { isCurrent: () => true }, eligibilityConflicts: () => false, sessionStore: { resolve: () => true },
    accessService: { runAuthorized({ revalidate }, effect) {
      if (!revalidate()) throw new Error('denied');
      return effect();
    } },
  };
  const registry = createWorkloads({ runtime, householdIds: () => ['a', 'b'],
    dataService: { household: { resolvePath: (key, id) => join(root, id, key),
      readStrictEntry: () => ({ value: { entries: [entry] } }) } } });
  const app = express();
  const ctx = { householdId, membership: { householdId, roles: ['admin'] }, actor: { kind: 'account', id: 'admin' },
    session: { id: 'sid', authMethod: 'passkey', proofAt: 0 } };
  app.use(express.json(), (req, res, next) => {
    req.householdId = req.get('house') ?? householdId;
    req.authIdentity = ctx;
    next();
  });
  app.use('/manage', workloadManagementRouter(registry));
  app.use('/station', stationRouter(registry));
  app.get('/display', workloadResolver(registry, workloadScope), async (req, res) => {
    res.sendStatus(await req.verifyWorkload(action, target) ? 200 : 403);
  });
  const api = request(app);
  await api.post('/manage/issue').send({ credentialId }).expect(403);
  ctx.session.proofAt = Date.now();
  const { body: { credential: claim } } = await api.post('/manage/issue').send({ credentialId }).expect(200);
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pair = { claim, householdId, publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') };
  await api.post('/station/redeem').set('house', 'b').send(pair).expect(401);
  await api.post('/station/redeem').send(pair).expect(200);
  const challengeFor = async () => (await api.post('/station/challenge').send({ credentialId }).expect(200)).body.challenge;
  await api.post('/station/session').send({ challenge: await challengeFor(), signature: 'invalid' }).expect(401);
  const challenge = await challengeFor();
  const signature = sign('sha256', Buffer.from(challenge), privateKey).toString('base64');
  const { body: { credential } } = await api.post('/station/session').send({ challenge, signature }).expect(200);
  const read = () => api.get('/display').set('Authorization', 'Bearer ' + credential);
  await read().expect(200);
  await read().set('house', 'b').expect(403);
  await api.post('/manage/metadata').set('house', 'b').send({ credentialId }).expect(403);
  const stale = await api.post('/manage/rotate').send({ credentialId, expectedVersion: 1 }).expect(409);
  expect(stale.body.credential).toBeUndefined();
  await read().expect(200);
  const rotated = await api.post('/manage/rotate').send({ credentialId, expectedVersion: 2 }).expect(200);
  await api.post('/manage/revoke').send({ credentialId, expectedVersion: 3 }).expect(200);
  await api.post('/station/redeem').send({ ...pair, claim: rotated.body.credential }).expect(401);
  await read().expect(403);
  await api.post('/station/redeem').send(pair).expect(401);
});
