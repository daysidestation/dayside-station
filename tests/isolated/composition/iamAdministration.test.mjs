// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createAdminRouter } from '../../../__backend/src/4_api/v1/routers/admin/index.mjs';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { createAccessFoundation } from '#composition/access/foundation.mjs';
import { createPolicyAdministration } from '#composition/access/policyAdministration.mjs';
import { mountAdministration } from '../../../__capabilities/iam/server/public.mjs';

it('allows only the mounted policy writer', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dayside-iam-admin-'));
  try {
    const householdId = 'home';
    const configService = {
      getDataDir: () => root,
      getHouseholdPath: (path, id) => join(root, id, path),
      getAllHouseholdIds: () => [householdId],
      householdExists: id => id === householdId,
    };
    const dataService = new DataService({ configService });
    const foundation = createAccessFoundation({ configService, dataService });
    const members = ['alice', 'bob'].map(personId => ({
      householdId, personId, accountId: personId, storageKey: personId,
      ageClass: 'adult', active: true, revision: 1,
      roles: personId === 'alice' ? ['owner', 'admin'] : ['member'],
    }));
    foundation.memberships.write(householdId, {
      householdId, schema: 'household-memberships/v1', revision: 1, members,
    });
    const grants = ['admin.enter', 'grants.change'].map(action => ({
      id: action, action, scope: 'household', effect: 'allow', grantee: { kind: 'role', id: 'admin' },
    }));
    foundation.policies.activate(householdId, 0, { grants });
    const actor = {
      householdId, actor: { kind: 'account', id: 'alice' },
      membership: foundation.directory.member(householdId, 'alice'),
      session: { id: 'session', authMethod: 'passkey', proofAt: Date.now() },
      evidence: [{ kind: 'session', ref: 'session', expiresAt: Date.now() + 60000 }],
    };
    const runtime = {
      ...foundation, routes: { isCurrent: () => true }, eligibilityConflicts: () => false,
      sessionStore: { resolve: () => actor.session },
    };
    const api = createPolicyAdministration({ runtime, dataService,
      browserCutover: { surface: () => ({ enabledFor: () => true, revisionFor: () => 1 }) },
    });
    const logger = { info() {}, warn() {}, error() {}, debug() {}, child() { return this; } };
    const admin = createAdminRouter({
      logger, listManagementService: {}, yamlConfigFileService: {}, appsConfigService: {},
      schedulerAdminService: {}, integrationsQueryService: {}, householdAdminService: {},
      adminImageService: {}, adminArtService: { listWorks() {}, patchWork() {} },
    });
    mountAdministration(admin, api, { path: '/access' });
    expect(() => mountAdministration(admin, api, { path: '/access' })).toThrow(/duplicate/i);
    const activationMounts = admin.stack.filter(layer => layer.route?.path === '/access/activate' && layer.route.methods.post);
    expect(activationMounts).toHaveLength(1);
    const app = express();
    app.use(express.json(), (req, res, next) => {
      req.householdId = householdId;
      req.authIdentity = actor;
      next();
    });
    app.use('/api/v1/admin', admin);
    const path = '/api/v1/admin/access';
    const before = (await request(app).get(path).expect(200)).body;
    const candidate = { householdId, personId: 'bob', action: 'finance.enter', effect: 'allow' };
    expect(before.permissions).toContainEqual(expect.objectContaining({ personId: 'bob', action: 'finance.enter', effect: 'deny', editable: true }));
    const preview = await request(app).post(path + '/preview').send({ revision: before.revision, candidate }).expect(200);
    expect(preview.body.digest).toBeTruthy();
    expect(foundation.policies.read(householdId).revision).toBe(before.revision);
    for (const retiredPath of [path, `${path}/policy`, `${path}-policy`]) {
      const retired = await request(app).put(retiredPath).send({ revision: before.revision, candidate });
      expect([404,405]).toContain(retired.status);
    }
    expect(foundation.policies.read(householdId).revision).toBe(before.revision);
    const activate = { revision: before.revision, digest: preview.body.digest };
    await request(app).post(path + '/activate').send(activate).expect(200);
    const saved = foundation.policies.read(householdId);
    expect(saved.revision).toBe(before.revision+1);
    expect(saved.grants).toContainEqual(expect.objectContaining({ action: candidate.action, effect: 'allow', grantee: { kind: 'person', id: 'bob' } }));
    const replayed = await request(app).post(path + '/activate').send(activate);
    expect(replayed.status).not.toBe(200);
    expect(foundation.policies.read(householdId).revision).toBe(saved.revision);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
