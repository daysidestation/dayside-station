import { expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { createInstallationRollout } from '#composition/access/browserCutover.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { networkTrustResolver } from '#api/middleware/networkTrustResolver.mjs';
import { publishRelease, setBrowserPolicy } from '../../../../tools/cli/iam-rollout.mjs';

it('Publish an isolation-preserving baseline', async ({ onTestFinished }) => {
  const root = mkdtempSync(join(tmpdir(), 'dayside-release-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const dataService = new DataService({ configService: { getDataDir: () => root } });
  const capture = { ready: true, build: 'a'.repeat(64), missing: [], duplicates: [], opaque: [] };
  const baseline = ['media.offline-progress', 'socket.read'];
  const candidate = [...baseline, 'new.action'];
  expect(() => publishRelease(root, { capture: { ...capture, ready: false }, baseline, candidate })).toThrow();
  const revision = publishRelease(root, { capture, baseline, candidate });
  const create = () => createInstallationRollout({ dataService, ids: ['home'], runningBuild: capture.build,
    iam: { households: { home: { sessions: 'scoped' } }, release_revision: revision } });
  const cutover = create();
  const catalog = new ActionCatalog(candidate.map(id => ({
    id, callerKinds: ['account'], proof: ['session'], surfaces: ['browser'], scope: 'household',
  })));
  catalog.registerProjection({ id: 'socket.read', action: 'socket.read', audience: 'actor' });
  const grants = candidate.map(action => ({ action, grantee: { kind: 'role', id: 'member' }, effect: 'allow', scope: 'household' }));
  const member = { householdId: 'home', accountId: 'adult', active: true, roles: ['member'], revision: 1 };
  const service = new AccessService({ catalog, clock: () => 1, selectPolicy: cutover.selectPolicy,
    memberships: { forAccount: () => member }, policies: { read: () => ({ revision: 1, householdId: 'home', grants }) } });
  const ctx = { householdId: 'home', surface: 'browser', actor: { kind: 'account', id: 'adult' }, evidence: [{ kind: 'session', expiresAt: 5 }] };
  const resource = { householdId: 'home', type: 'media', id: 'item' };
  const offline = () => service.runAuthorized({ ctx, resource, action: baseline[0] }, () => true);
  const socket = () => service.resolveDataContext(ctx, baseline[1], resource, baseline[1]);
  const check = () => service.authorize(ctx, 'new.action', resource);
  expect((await check()).effect).toBe('unavailable');
  setBrowserPolicy('on', root);
  expect((await check()).effect).toBe('allow');
  expect(await offline()).toBe(true);
  await socket();
  setBrowserPolicy('off', root);
  expect(await offline()).toBe(true);
  await socket();
  setBrowserPolicy('on', root);
  grants.push(...baseline.map(action => ({ action, scope: 'household', effect: 'deny', grantee: { kind: 'account', id: 'adult' } })));
  for (const command of ['off', 'on']) {
    setBrowserPolicy(command, root);
    expect((await check()).effect).toBe(command === 'off' ? 'unavailable' : 'allow');
    await expect(offline()).rejects.toMatchObject({ code: 'forbidden' });
    await expect(socket()).rejects.toMatchObject({ code: 'forbidden' });
    const req = { socket: { remoteAddress: '172.16.0.20' } };
    networkTrustResolver({ scopedSessions: { boundFor: () => true } })(req, {}, () => {});
    expect(req.roles).toEqual([]);
    const gate = permissionGate({ requireAdmission: true, roles: { sysadmin: { apps: ['*'] } }, appRoutes: { admin: ['admin/*'] } });
    const response = { status: status => ({ json: () => status }) };
    expect(gate({ ...req, roles: ['sysadmin'], path: '/admin' }, response, () => 200)).toBe(503);
  }
  member.active = false;
  setBrowserPolicy('off', root);
  expect((await service.authorize(ctx, baseline[0], resource)).effect).toBe('deny');
  expect(create().selectPolicy({ operation: baseline[0] }).evaluator).toBe('baseline');
  dataService.system.writeAtomic('auth/iam-release', { revision });
  expect((await check()).effect).toBe('unavailable');
});

it('holds secondary and pinned installations closed without a matching build, pin and scoped sessions', async () => {
  const { releaseRevision } = await import('#adapters/auth/YamlAccessCutoverStore.mjs');
  const operation = 'access.sessions.self';
  const build = 'a'.repeat(64);
  const snapshot = { schema: 'dayside-iam/v1', build, baseline: [operation], candidate: [operation] };
  snapshot.revision = releaseRevision(snapshot);
  const control = { enabled: true };
  const dataService = { system: { readStrictEntry: key => ({ found: true, value: key === 'auth/iam-release' ? snapshot : control }) } };
  const scoped = { sessions: 'scoped' };
  const create = (households, revision, runningBuild = build, ids = ['primary', 'secondary']) =>
    createInstallationRollout({ ids, iam: { households, release_revision: revision }, dataService, runningBuild });
  const both = { primary: scoped, secondary: scoped };
  for (const rollout of [create({}), create(both), create({ primary: scoped }, snapshot.revision),
    create({}, snapshot.revision, build, ['primary']), create(both, snapshot.revision, 'b'.repeat(64))]) {
    expect(rollout.required).toBe(true);
    expect(rollout.available()).toBe(false);
    expect(rollout.selectPolicy({ operation })).toBeNull();
    const req = { socket: { remoteAddress: '172.16.0.20' } };
    networkTrustResolver({ householdRoles: {}, requireIsolation: rollout.required })(req, {}, () => {});
    expect(req.roles).toEqual([]);
  }
  expect(create({}, undefined, build, ['primary']).required).toBe(false);
  const rollout = create(both, snapshot.revision);
  expect(rollout.available()).toBe(true);
  control.enabled = false;
  expect(rollout.selectPolicy({ operation }).evaluator).toBe('baseline');
  control.enabled = 'off';
  expect(rollout.available()).toBe(false);
});

it('binds the inventory to installed code and denies unscoped socket upgrades', async ({ onTestFinished }) => {
  const { installedBuild } = await import('#adapters/auth/InstalledBuild.mjs');
  const { createScopedSocketAccess } = await import('#composition/access/scopedSocketAccess.mjs');
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const root = mkdtempSync(join(tmpdir(), 'dayside-build-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ['__backend/src', '__app_modules', '__capabilities', 'shared', 'tools/cli']) {
    mkdirSync(join(root, dir), { recursive: true });
  }
  for (const file of ['package.json', 'package-lock.json', '__backend/index.js', '__backend/package.json', '__backend/package-lock.json']) {
    writeFileSync(join(root, file), '{}');
  }
  const source = join(root, '__backend/src/app.mjs');
  writeFileSync(source, 'export default 1');
  const build = installedBuild(root);
  expect(installedBuild(root)).toBe(build);
  writeFileSync(source, 'export default 2');
  expect(installedBuild(root)).not.toBe(build);
  const socket = createScopedSocketAccess({ requireIsolation: true });
  expect(await socket.connect({})).toBeNull();
  expect(socket.accepts('vibration')).toBe(false);
});
