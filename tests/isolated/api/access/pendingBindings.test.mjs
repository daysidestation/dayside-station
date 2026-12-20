import express from 'express';
import request from 'supertest';
import { it, expect, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { MembershipDirectory } from '#apps/auth/MembershipDirectory.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { workloadResolver } from '#api/middleware/deviceResolver.mjs';
import { createDeviceRouter } from '#api/v1/routers/device.mjs';
import { createAdminHouseholdRouter } from '#api/v1/routers/admin/household.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { installLearning } from '#composition/learning.mjs';
import { workloadScope } from '../../../../__capabilities/iam/server/public.mjs';

const members = ['lee', 'jo', 'adult'].map(personId => ({ householdId: 'home', personId, accountId: 'account-' + personId,
  storageKey: 'storage-' + personId, active: true, revision: 1, roles: [personId === 'adult' ? 'admin' : 'member'],
  ageClass: personId === 'adult' ? 'adult' : 'child' }));
const screen = { kind: 'device', id: 'screen-a' };
const resourceGrant = (grantee, action, type, id) => ({ id: action + '-' + grantee.id, action, effect: 'allow', scope: 'resource', grantee, resource: { type, id } });
const account = id => ({ kind: 'account', id: 'account-' + id });

async function fixture(mount, grants) {
  const catalog = createFoundationActionCatalog();
  const directory = new MembershipDirectory({ memberships: { read: () => ({ members }) } });
  let live = true;
  const runtime = { catalog, directory, routes: { enabledFor: () => true, isCurrent: () => true }, sessionStore: { resolve: () => live },
    accessService: new AccessService({ catalog, memberships: directory, clock: Date.now, audit: () => 'receipt',
      policies: { read: () => ({ householdId: 'home', revision: 1, grants }) } }) };
  const { result, mounted } = await captureExpressAssembly({ Router: express.Router, catalog,
    policyRuntime: () => ({ runtime, primary: 'home', enforce: true }), assemble() {
      const app = express();
      app.use(express.json(), (req, _res, next) => {
        req.householdId = req.get('test-home') || 'home';
        const member = members.find(row => row.personId === req.get('as'));
        if (member) {
          req.authIdentity = { householdId: 'home', membership: member, actor: account(member.personId),
            session: { id: 'session' }, evidence: [{ kind: 'session', expiresAt: Date.now() + 60000 }] };
          req.user = { sub: req.get('test-sub') || member.personId, hid: 'home', roles: member.roles };
        }
        next();
      }, workloadResolver({ verifyWorkload: async ({ credential }) => credential === 'proof' && live ? {
        ...screen, householdId: 'home', credentialId: 'key', version: 1, grants: grants.filter(row => row.grantee.kind === 'device'),
      } : null }, workloadScope));
      app.use('/api/v1', permissionGate({ requireAdmission: true, appRoutes: { device: ['device/*'], admin: ['admin/*'], learning: ['learning/*'] },
        inheritedAdmission: (...args) => runtime.inheritedAdmission(...args) }));
      app.use((req, _res, next) => { if (req.get('test-revoke')) live = false; next(); });
      mount(app);
      return app;
    } });
  return { app: result, mounted };
}

it('uses fleet discovery grants for the phone playing count, and refuses a device-only target grant', async () => {
  const playing = vi.fn(() => ['screen-a']);
  const grants = [resourceGrant(screen, 'device.read', 'device', 'screen-a')];
  const { app, mounted } = await fixture(app => app.use('/api/v1/device', createDeviceRouter({ sessionService: { configured: () => true, playing } })), grants);
  const path = '/api/v1/device/playing';
  expect(mounted.filter(row => row.operation.endsWith(' ' + path)).map(row => row.surfaceId)).toEqual(['http.device', 'http.device']);
  await request(app).get(path).set('Authorization', 'Bearer proof').expect(403);
  grants.push(resourceGrant(screen, 'device.read', 'fleet', 'home'));
  await request(app).get(path).expect(403);
  await request(app).get(path).set('Authorization', 'Bearer proof').set('test-home', 'east').expect(403);
  await request(app).get(path).set('Authorization', 'Bearer proof').expect(200, { ok: true, count: 1, devices: ['screen-a'] });
  await request(app).head(path).set('Authorization', 'Bearer proof').expect(200);
  await request(app).get(path).set('Authorization', 'Bearer proof').set('test-revoke', 'yes').expect(403);
  expect(playing).toHaveBeenCalledTimes(2);
});

it('checks the admin household read and exact release target before releasing a cooldown', async () => {
  const list = vi.fn(async () => [{ deviceId: 'screen-a', kind: 'break', lockedUntil: 1, hold: true, secret: 'hidden' }]);
  const release = vi.fn(async () => true);
  const grants = [resourceGrant(account('adult'), 'admin.shutdown.read', 'router', 'household'),
    resourceGrant(account('adult'), 'admin.shutdown.write', 'device', 'screen-a'), resourceGrant(account('lee'), 'admin.shutdown.write', 'device', 'screen-a')];
  const { app } = await fixture(app => app.use('/api/v1/admin/household', createAdminHouseholdRouter({ householdAdminService: {},
    shutdownDiagnostics: { householdId: 'home' }, kioskCooldowns: { list, release } })), grants);
  const path = '/api/v1/admin/household/shutdown/cooldowns';
  await request(app).get(path).set('as', 'lee').expect(403);
  await request(app).get(path).set('as', 'adult').expect(200, { cooldowns: [{ deviceId: 'screen-a', kind: 'break', lockedUntil: 1, hold: true }] });
  await request(app).head(path).set('as', 'adult').expect(200);
  const post = (id, as) => request(app).post(path + '/' + id + '/release').set('as', as);
  await post('screen-a', 'lee').expect(403);
  await post('other', 'adult').expect(403);
  await post('screen-a', 'adult').set('test-home', 'east').expect(403);
  await post('screen-a', 'adult').set('test-sub', 'lee').expect(403);
  await post('screen-a', 'adult').expect(200, { released: true });
  await post('screen-a', 'adult').set('test-revoke', 'yes').expect(403);
  expect(list).toHaveBeenCalledTimes(2);
  expect(release.mock.calls).toEqual([[{ deviceId: 'screen-a', actorId: 'adult' }]]);
});

it('requires a household content-trim grant in addition to the calling screen grant', async () => {
  const setContentTrim = vi.fn(async ({ selector, db }) => ({ ok: true, selector, db }));
  const { createMixRouter } = await import('../../../../__capabilities/audio-mix/server/api/mixRouter.mjs');
  const grants = [resourceGrant(screen, 'device.control.write', 'device', 'screen-a')];
  const { app } = await fixture(app => app.use('/api/v1/device', createMixRouter({ setContentTrim })), grants);
  const put = (id = 'screen-a') => request(app).put('/api/v1/device/' + id + '/mix/content-trim')
    .set('Authorization', 'Bearer proof').send({ selector: 'plex:show:9', db: 1, origin: 'local-touch' });
  await put().expect(403);
  const control = grants.pop();
  grants.push(resourceGrant(screen, 'device.content-trim.write', 'content-trims', 'home'));
  await put().expect(403);
  grants.push(control);
  await put('screen-b').expect(403);
  await put().set('test-home', 'east').expect(403);
  await put().expect(200, { ok: true, selector: 'plex:show:9', db: 1 });
  await put().set('test-revoke', 'yes').expect(403);
  expect(setContentTrim.mock.calls).toEqual([[{ deviceId: 'screen-a', selector: 'plex:show:9', db: 1, origin: 'local-touch' }]]);
});

it('uses live person ownership for preparation, and protects draft media until release', async ({ onTestFinished }) => {
  const root = mkdtempSync(join(tmpdir(), 'learning-access-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const learning = installLearning({ householdId: 'home', dataService: { content: { resolveDir: () => root } }, contentRegistry: { get: () => null },
    peopleDirectory: { list: () => ['lee', 'jo'].map(id => ({ active: true, person: { kind: 'user', id }, display: { name: id } })) },
    encyclopedia: { getArticle: async title => ({ title, text: 'Germination', canStore: true }) } });
  const initial = { id: 'garden', objective: 'Seeds', author: 'student', authorId: 'lee', assignment: { student: 'lee', shared: true, sources: [{ code: 'WP', query: 'Seed' }] },
    beats: [{ id: 'plant', use: 'text@1', with: { text: 'Plant' } }] };
  await learning.lessons.saveDraft(initial, 0, { id: 'adult', roles: ['admin'] });
  const grants = ['lee', 'jo'].flatMap(id => ['learning.preparation.read', 'learning.preparation.write'].map(action => ({
    id: action + id, action, scope: 'self', effect: 'allow', grantee: account(id),
  })));
  const { app, mounted } = await fixture(app => {
    app.use('/api/v1/learning/preparation', learning.preparation);
    app.use('/api/v1/learning/images', learning.images);
  }, grants);
  expect(mounted.filter(row => row.operation.includes('/api/v1/learning')).map(row => row.surfaceId)).toEqual(Array(13).fill('http.learning'));
  const prep = '/api/v1/learning/preparation';
  const path = prep + '/garden';
  const get = (path, as = 'lee') => request(app).get(path).set('as', as);
  await get(prep).expect(200);
  await get(path, 'jo').expect(403);
  await get(path, 'jo').set('test-sub', 'lee').expect(403);
  await get(path).set('test-home', 'east').expect(403);
  await request(app).get(path).expect(401);
  const before = (await get(path).expect(200)).body;
  await request(app).head(path).set('as', 'lee').expect(200);
  const post = (suffix, as, body) => request(app).post(path + '/' + suffix).set('as', as).send({ expectedRevision: 1, ...body });
  const data = 'data:image/jpeg;base64,' + createCanvas(4, 4).toBuffer('image/jpeg').toString('base64');
  for (const [suffix, body] of [['search', { term: 'germ' }], ['voice', { pcm: 'AAABAA==' }], ['image', { data }], ['submit', {}]]) {
    await post(suffix, 'jo', body).expect(403);
  }
  await request(app).put(path).set('as', 'jo').send({ draft: initial, expectedRevision: 1 }).expect(403);
  expect((await get(path)).body).toEqual(before);
  await post('search', 'lee', { term: 'germ' }).expect(200);
  const voice = (await post('voice', 'lee', { pcm: 'AAABAA==' }).expect(200)).body.src;
  const image = (await post('image', 'lee', { data }).expect(200)).body.src;
  for (const src of [voice, image]) {
    const id = src.split('/').at(-1);
    const url = src + '?draft=garden';
    await request(app).get(url).expect(404);
    await get(url, 'jo').expect(404);
    await get(url).expect(404); // the draft owner also needs the media permission
    grants.push(resourceGrant(account('lee'), 'learning.read', 'learning-asset', id), resourceGrant(account('jo'), 'learning.read', 'learning-asset', id));
    await get(url, 'jo').expect(404);
    await get(url).expect(200);
    await request(app).head(url).set('as', 'lee').expect(200);
  }
  const draft = { ...initial, beats: [{ id: 'plant', use: 'image@1', with: { src: image, alt: 'Seed' }, narration: voice }] };
  await request(app).put(path).set('as', 'lee').send({ draft, expectedRevision: 1 }).expect(200);
  await post('submit', 'lee', { expectedRevision: 2 }).expect(200);
  await learning.lessons.publish('garden', 3, { id: 'adult', roles: ['admin'] }, true);
  for (const src of [voice, image]) await request(app).get(src).expect(200);
});
