import { createRequire } from 'node:module';
import { createDeviceRouter } from '#api/v1/routers/device.mjs';
import { compileMountedDevices } from '../../../_lib/api-contract/deviceFixture.mjs';
import express from 'express';
import request from 'supertest';
import { it, expect, vi } from 'vitest';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { ServiceCredentialRegistry } from '#apps/auth/ServiceCredentialRegistry.mjs';
import { YamlServiceCredentialStore, NodeServiceCredentialSecrets } from '#adapters/auth/YamlServiceCredentialStore.mjs';
import { roomAccess } from '#api/middleware/screenIdentityResolver.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { deviceResolver, workloadResolver } from '#api/middleware/deviceResolver.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { workloadScope } from '../../../../__capabilities/iam/server/public.mjs';
import { createMixRouter } from '../../../../__capabilities/audio-mix/server/api/mixRouter.mjs';
import * as sharedScreenPolicy from '#apps/auth/sharedScreen.mjs';

it('admits only current station cookies with both exact grants for the mounted trim effect', async ({ onTestFinished }) => {
  const root = mkdtempSync(join(tmpdir(), 'station-trim-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const householdId = 'home';
  const stationOrigin = 'https://station.example';
  const ctx = { householdId };
  const repository = new YamlServiceCredentialStore({ householdIds: () => [householdId],
    dataService: { household: { resolvePath: key => join(root, key) } } });
  let now = Date.now();
  const registry = new ServiceCredentialRegistry({ repository, secrets: new NodeServiceCredentialSecrets(),
    runManagementAuthorized: (_, effect) => effect(), now: () => now });
  const grantsFor = id => [
    { id: 'control-' + id, action: 'device.control.write', scope: 'resource', effect: 'allow',
      grantee: { kind: 'device', id }, resource: { type: 'device', id } },
    { id: 'trim-' + id, action: 'device.content-trim.write', scope: 'resource', effect: 'allow',
      grantee: { kind: 'device', id }, resource: { type: 'content-trims', id: householdId } },
  ];
  const keys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const publicKey = keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const issue = async (id, grants) => {
    const credentialId = 'key-' + id;
    const { credential: claim } = await registry.issue({ ctx, householdId, credentialId,
      id, kind: 'device', usages: ['station'], grants });
    expect(await registry.redeemStation({ householdId, claim, publicKey })).toMatchObject({ id, version: 2 });
    const { challenge } = await registry.stationChallenge({ householdId, credentialId });
    const { credential } = await registry.stationSession({ householdId, challenge,
      signature: sign('sha256', Buffer.from(challenge), keys.privateKey).toString('base64') });
    return '__Host-dayside_station=' + credential;
  };
  const good = await issue('screen-a', grantsFor('screen-a'));
  const noTrim = await issue('screen-b', grantsFor('screen-b').slice(0, 1));
  const noControl = await issue('screen-c', grantsFor('screen-c').slice(1));
  const expiring = await issue('screen-d', grantsFor('screen-d'));
  let grants = ['screen-a', 'screen-b', 'screen-c', 'screen-d'].flatMap(grantsFor);
  let readsBeforeExpiry = Infinity;
  const catalog = createFoundationActionCatalog();
  const runtime = { catalog, routes: { enabledFor: req => !req.get('test-disabled') },
    accessService: new AccessService({ catalog, memberships: {}, clock: Date.now, audit: () => 'receipt',
      policies: { read: () => {
        if (--readsBeforeExpiry === 0) now += 300_000;
        return { householdId, revision: 1, grants };
      } } }) };
  const setContentTrim = vi.fn(async ({ selector, db }) => ({ ok: true, selector, db }));
  const applyMixCommand = vi.fn();
  const { result: app, mounted } = await captureExpressAssembly({ Router: createRequire(new URL('../../../../__backend/package.json', import.meta.url))('express').Router, catalog,
    policyRuntime: () => ({ runtime, primary: householdId, enforce: true }), assemble() {
      const app = express();
      app.set('trust proxy', 'loopback');
      const appRoutes = { admin: ['device/*'] };
      app.use(express.json(), deviceResolver(), (req, res, next) => {
        req.householdId = req.get('test-household') ?? householdId;
        if (req.get('test-account')) {
          req.authIdentity = { householdId, actor: { kind: 'account', id: 'adult' }, session: { id: 'session' } };
          req.user = { sub: 'adult', roles: ['admin'] };
        }
        next();
      }, workloadResolver(registry, workloadScope));
      app.use('/api/v1', roomAccess({ sharedScreen: sharedScreenPolicy, registry, installationHousehold: householdId, scopedAuth: runtime, appRoutes }),
        permissionGate({ requireAdmission: true, appRoutes, inheritedAdmission: (...args) => runtime.inheritedAdmission(...args) }),
        async (req, res, next) => {
          if (req.get('test-rewrite')) req.url = '/device/screen-a/mix';
          if (req.get('test-revoke')) await registry.revoke({ ctx, householdId, credentialId: 'key-screen-a', expectedVersion: 2 });
          next();
        });
      app.use('/api/v1/device', createDeviceRouter({ audioMix: { router: createMixRouter({ setContentTrim, applyMixCommand }) } }));
      return app;
    } });
  expect(compileMountedDevices(catalog, mounted).compiled.operations).toHaveLength(56);
  const put = (id = 'screen-a', cookie = good, suffix = '/content-trim') => request(app).put('/api/v1/device/' + id + '/mix' + suffix)
    .set({ Host: 'station.example', 'X-Forwarded-Proto': 'https', Origin: stationOrigin,
      Cookie: cookie, 'X-Dayside-Device': 'fleet:' + id })
    .send({ selector: 'plex:show:9', db: 1, origin: 'local-touch' });
  await put().expect(200, { ok: true, selector: 'plex:show:9', db: 1 });
  await put('screen-b', noTrim).expect(403);
  await put('screen-c', noControl).expect(403);
  await put('screen-b').expect(403);
  await put().set('X-Dayside-Device', 'fleet:screen-b').expect(403);
  await put().set('Origin', 'https://other.example').expect(403);
  await put().unset('Origin').expect(403);
  await put().set('X-Forwarded-Proto', 'http').expect(403);
  await put().set('Host', 'other.example').expect(403);
  await put().unset('Cookie').expect(403);
  await put().set('Cookie', good + '; ' + good).expect(401);
  await put().set('test-household', 'east').expect(401);
  await put().set('test-disabled', 'yes').expect(403);
  await put().set('test-account', 'yes').expect(403);
  await put().unset('Cookie').set('Host', 'other.example').set('test-account', 'yes').expect(403);
  await put().set('test-rewrite', 'yes').expect(403);
  await put('screen-a', good, '').expect(403);
  await put().query({ deviceId: 'screen-b' }).expect(403);
  await put().send({ db: 'bad' }).expect(400);
  const saved = grants;
  for (const action of ['device.content-trim.write', 'device.control.write']) {
    grants = saved.filter(row => row.action !== action);
    await put().expect(403);
  }
  grants = saved;
  await put().set('test-revoke', 'yes').expect(403);
  await put().expect(401);
  // Expire the station during the trim policy decision, after the first
  // control check. The command's revalidation must prevent the effect.
  readsBeforeExpiry = 2;
  await put('screen-d', expiring).expect(401);
  await put('screen-d', expiring).expect(401);
  await put('screen-b', noTrim).expect(401);
  const lateExpiry = await issue('screen-e', grantsFor('screen-e'));
  grants.push(...grantsFor('screen-e'));
  // The final device-control policy evaluation can itself outlive the session.
  readsBeforeExpiry = 3;
  await put('screen-e', lateExpiry).expect(401);
  await put('screen-e', lateExpiry).expect(401);
  expect(setContentTrim.mock.calls).toEqual([[{ deviceId: 'screen-a', selector: 'plex:show:9', db: 1, origin: 'local-touch' }]]);
  expect(applyMixCommand).not.toHaveBeenCalled();
});
