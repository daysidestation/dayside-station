import { expect, it } from 'vitest';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { registerMqttProjections, mqttDeliveryTopics } from '#composition/access/householdMqttInputs.mjs';
import { createScopedSocketAccess } from '#composition/access/scopedSocketAccess.mjs';

it('authorizes each live broker projection against current membership and policy', async () => {
  const householdId = 'home';
  const member = { householdId, accountId: 'adult', personId: 'person', active: true, roles: ['member'], ageClass: 'adult', revision: 1 };
  const memberships = { forAccount: () => member, member: () => member };
  const catalog = createFoundationActionCatalog();
  registerMqttProjections(catalog);
  const identity = { householdId, actor: { kind: 'account', id: 'adult' }, surface: 'browser',
    evidence: [{ kind: 'session', ref: 'session', expiresAt: 200 }] };
  let revision = 1;
  let grants = [];
  const policies = { read: () => ({ householdId, revision, grants }) };
  const accessService = new AccessService({ catalog, memberships, policies, clock: () => 100 });
  const access = createScopedSocketAccess({ scopedAuth: { catalog, accessService, policies, routes: { now: () => 100 } } });
  for (const [topic, [action, projectionId, type]] of Object.entries(mqttDeliveryTopics)) {
    const frame = { topic, action, projectionId, householdId, resource: { type, id: 'bike', householdId } };
    grants = [{ action, effect: 'allow', scope: 'household', grantee: { kind: 'role', id: 'member' } }];
    revision++;
    expect(await access.deliver(identity, frame)).toBe(true);
    expect(await access.deliver(identity, { ...frame, householdId: 'other' })).toBe(false);
    grants = [];
    revision++;
    await expect(access.deliver(identity, frame)).rejects.toThrow();
  }
});
