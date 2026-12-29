import { expect, it } from 'vitest';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { registerMqttProjections, mqttDeliveryTopics } from '#composition/access/householdMqttInputs.mjs';
import { createInstallationRollout } from '#composition/access/browserCutover.mjs';
import { releaseRevision } from '#adapters/auth/YamlAccessCutoverStore.mjs';
import { browserEntryResolvers } from '#composition/access/browserEntryContract.mjs';
import { compileContracts } from '#composition/access/contractCatalog.mjs';
import { inventory } from '#composition/access/operationInventory.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { createScopedSocketAccess } from '#composition/access/scopedSocketAccess.mjs';

it('authorizes each live broker projection against current membership and policy', async () => {
  const householdId = 'home';
  const member = { householdId, accountId: 'adult', personId: 'person', active: true, roles: ['member'], ageClass: 'adult', revision: 1 };
  const memberships = { forAccount: () => member, member: () => member };
  const catalog = createFoundationActionCatalog();
  registerMqttProjections(catalog);
  const session = { id: 'session', credentialRevision: 1 };
  const identity = { householdId, session, membership: member, actor: { kind: 'account', id: 'adult' }, surface: 'browser',
    evidence: [{ kind: 'session', ref: 'session', expiresAt: 200 }] };
  let revision = 1;
  let grants = [];
  const policies = { read: () => ({ householdId, revision, grants }) };
  const self = 'access.sessions.self';
  const baseline = [self, ...new Set(Object.values(mqttDeliveryTopics).map(([action]) => action))];
  const snapshot = { schema: 'dayside-iam/v1', build: 'a'.repeat(64), baseline, candidate: [...baseline] };
  snapshot.revision = releaseRevision(snapshot);
  const control = { enabled: true };
  const system = { readStrictEntry: key => ({ found: true, value: key === 'auth/iam-release' ? snapshot : control }) };
  const { selectPolicy } = createInstallationRollout({ dataService: { system }, ids: ['home'], runningBuild: snapshot.build,
    iam: { households: { home: { sessions: 'scoped' } }, release_revision: snapshot.revision } });
  const accessService = new AccessService({ catalog, memberships, policies, selectPolicy, clock: () => 100 });
  const tokenOptions = { memberships, credentialRevision: () => 1, enabledFor: () => true, boundFor: () => true,
    accountSessions: { authenticate: () => identity }, resolveScope: () => ({}) };
  const access = createScopedSocketAccess({ domainConfig: { domain_mapping: { 'home.test': householdId } },
    scopedAuth: { catalog, accessService, policies, tokenOptions, sessionStore: { resolve: () => session }, routes: { now: () => 100 } } });
  access.installProtocol('instruct.v1');
  access.installProtocol('instruct.activity.v1');
  access.installProtocol('instruct.participant.v1');
  access.installProtocol('instruct.media.v1');
  const [backend] = loadContractManifests(['__backend']);
  const operations = backend.operations.filter(row => row.channel === 'ws' && !row.operation.includes('media:'));
  const permissions = backend.permissions.filter(row => operations.some(op => op.action === row.id));
  const rows = inventory({ ...access.inventory('/ws'), registrations: catalog.inventory() }).rows;
  expect(compileContracts({ catalog, manifests: [{ version: 1, owner: backend.owner, operations, permissions }], rows, resolvers: browserEntryResolvers }).issues).toEqual([]);
  const headers = { host: 'home.test', origin: 'https://home.test', authorization: 'Bearer fixture' };
  for (const [topic, [action, projectionId, type]] of Object.entries(mqttDeliveryTopics)) {
    const frame = { topic, action, projectionId, householdId, resource: { type, id: 'bike', householdId } };
    grants = [self, action].map(id => ({ action: id, effect: 'allow', scope: 'household', grantee: { kind: 'role', id: 'member' } }));
    revision++;
    const principal = await access.connect({ headers });
    for (const enabled of [true, false, true]) {
      control.enabled = enabled;
      expect(await access.deliver(principal, frame, revision)).toBe(true);
      expect(await access.deliver(principal, { ...frame, householdId: 'other' }, revision)).toBe(false);
    }
    grants = [];
    revision++;
    for (const enabled of [false, true]) {
      control.enabled = enabled;
      expect(await access.deliver(principal, frame, revision - 1)).toBe(false);
      expect(await access.deliver(principal, frame, revision)).toBe(false);
    }
  }
});
