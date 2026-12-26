// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { createJudgeRuntime } from '#composition/access/accessWarningMode.mjs';
import { createLiveBrowserPolicy } from '#composition/access/liveBrowserPolicy.mjs';
import { createPolicySeeder } from '#composition/access/seedPolicy.mjs';
import { decideAccess } from '#domains/access/services/AccessPolicy.mjs';
import { resolveGrants } from '../../../../__capabilities/iam/server/domain/resolveGrants.mjs';
import { expandRoleGrants, rolePermissions } from '../../../../__capabilities/iam/server/domain/roleGrants.mjs';
import { unscopedHousehold } from './_unscopedHousehold.mjs';

/**
 * Built-in roles moved from enumerated grants to a rule (owner `*`, administrator
 * `*` without the owner-only actions, member the declared defaults). This is the
 * proof that nobody's answer changed with it, on a house as one runs today: the
 * guard on, warn on, a policy saved at revision 1 by the seed, no custom roles.
 *
 * Every person against every permission, before and after, for the guards that
 * decide today and for the judge that warns.
 */
const year = new Date().getUTCFullYear();
const people = {
  'adult-a': { household_id: 'home', birthyear: 1980, type: 'owner', roles: ['sysadmin'] },
  'adult-b': { household_id: 'home', birthyear: 1982, type: 'family_member', roles: ['admin', 'household-admin', 'parent'] },
  'adult-e': { household_id: 'home', birthyear: 1990, type: 'family_member', roles: ['parent', 'member'] },
  'child-c': { household_id: 'home', birthyear: year - 9, type: 'family_member', roles: ['member'] },
  'child-f': { household_id: 'home', birthyear: year - 6, type: 'family_member' },
};

// Declared after the policy of the second fixture was saved, so its enumerated lists lack them.
// Each is sensitive or has no default, so before the rule nobody held it until an administrator
// saved the policy again. These are the only answers the rule may change, and only for the two
// roles named: the owner for all three, an administrator for the two that are not the owner's alone.
const DECLARED_LATER = ['admin.roster.write', 'calendar.read', 'camera.read'];
// Declared later too, and an ordinary default: held before and after, so no answer changes.
const DECLARED_LATER_DEFAULT = 'printer.read';
const EXPECTED_GAINS = [
  'adult-a admin.roster.write', 'adult-a calendar.read', 'adult-a camera.read',
  'adult-b calendar.read', 'adult-b camera.read',
];

let house;
afterEach(() => { house?.remove(); house = null; });

function seeded() {
  house ??= unscopedHousehold({ enabled: true, warn: true }, people);
  const runtime = createJudgeRuntime({ configService: house.configService, dataService: house.dataService, clock: Date.now });
  runtime.declarePermissions();
  createPolicySeeder({ dataService: house.dataService, clock: Date.now })(runtime);
  return runtime;
}

// The rule before: a built-in role gave its members the ordinary permissions that name it as a default.
const ordinaryEffects = ['read', 'write', 'execute'];
function grantsBefore(policy, permissions, { actor, membership }) {
  const roles = (membership?.roles ?? []).filter(id => ['owner', 'admin', 'member'].includes(id) && (id === 'member' || membership.ageClass === 'adult'));
  return roles.flatMap(roleId => permissions.filter(row => row.defaultRoles?.includes(roleId) && row.scope === 'household' && row.sensitive === false
    && row.effects?.length > 0 && row.effects.every(effect => ordinaryEffects.includes(effect))).map(row => ({
    id: `before.${roleId}.${row.id}`, action: row.id, grantee: { kind: actor.kind, id: actor.id }, scope: 'household', resource: null,
    resourceType: row.resourceType, effect: 'allow', mandatory: false, roleId, paths: [[roleId]], source: { kind: 'membership', id: roleId },
  })));
}

/** Every person against every declared permission, decided as the judge decides, with every proof shown. */
function judged(runtime, expand) {
  const policy = runtime.policies.read('home');
  expect(policy).toMatchObject({ revision: expect.any(Number), roles: [], assignments: [] });
  const permissions = rolePermissions(runtime.catalog);
  const verdicts = {};
  for (const member of runtime.directory.snapshot('home').members) {
    const base = { householdId: 'home', actor: { kind: 'account', id: member.accountId }, membership: member };
    const inherited = member.accountId ? expand(policy, permissions, base) : [];
    for (const row of permissions) {
      const key = member.personId + ' ' + row.id;
      if (!member.accountId) { verdicts[key] = 'cannot sign in'; continue; }
      const action = runtime.catalog.action(row.id);
      const system = action.scope === 'system';
      const ctx = { ...base, surface: action.surfaces.includes('browser') ? 'browser' : action.surfaces[0], membership: system ? null : member, now: 1,
        installationRoles: runtime.accessService.installationAuthority.rolesFor(member.accountId),
        evidence: ['session', ...action.proof].map(kind => ({ kind, expiresAt: 2 })) };
      const resource = { type: row.resourceType, householdId: system ? null : 'home', ownerId: member.personId };
      const decision = decideAccess(ctx, action, resource, system ? runtime.policies.read(null) : policy, 'candidate',
        (...args) => resolveGrants(...args, system ? [] : inherited));
      verdicts[key] = decision.effect === 'allow' ? 'allow' : `${decision.effect}: ${decision.reason}`;
    }
  }
  return verdicts;
}
const changed = (before, after) => Object.keys(after).filter(key => before[key] !== after[key]).sort();
const allowed = (verdicts, person) => Object.keys(verdicts).filter(key => key.startsWith(person + ' ') && verdicts[key] === 'allow').length;

describe('the judge, by the saved policy', () => {
  it('gives every person the same answer on every permission when the saved lists are current', () => {
    const runtime = seeded();
    const before = judged(runtime, grantsBefore);
    const after = judged(runtime, expandRoleGrants);
    expect(Object.keys(after).length).toBeGreaterThan(2000);
    expect(changed(before, after)).toEqual([]);
    // The fixture is a real one: the owner and the administrator hold most of it, the others little or nothing.
    expect(allowed(after, 'adult-a')).toBeGreaterThan(250);
    expect(allowed(after, 'adult-b')).toBeGreaterThan(250);
    expect(allowed(after, 'adult-a')).toBeGreaterThan(allowed(after, 'adult-b'));
    expect(allowed(after, 'adult-e')).toBeLessThan(40);
    expect([allowed(after, 'child-c'), allowed(after, 'child-f')]).toEqual([0, 0]);
  });

  it('changes only what a stale list lacked, for the owner and the administrator, each named', () => {
    const runtime = seeded();
    const current = runtime.savedPolicies.read('home');
    const stale = new Set([...DECLARED_LATER, DECLARED_LATER_DEFAULT]);
    // The policy as an earlier build would have saved it: without the permissions declared since.
    const lacking = current.grants.filter(row => !(row.id.startsWith('starter.') && stale.has(row.action)));
    expect(current.grants.length - lacking.length).toBe(2 * stale.size - 1);
    runtime.savedPolicies.activate('home', current.revision, { grants: lacking });
    const again = createJudgeRuntime({ configService: house.configService, dataService: house.dataService, clock: Date.now });
    again.declarePermissions();
    const before = judged(again, grantsBefore);
    const after = judged(again, expandRoleGrants);
    const differences = changed(before, after);
    expect(differences).toEqual(EXPECTED_GAINS);
    for (const key of differences) expect([key, before[key], after[key]]).toEqual([key, 'deny: forbidden', 'allow']);
    // Nobody lost an answer, and nobody but the owner and the administrator gained one.
    expect(Object.keys(after).filter(key => before[key] === 'allow' && after[key] !== 'allow')).toEqual([]);
    for (const person of ['adult-e', 'child-c', 'child-f']) expect(differences.filter(key => key.startsWith(person + ' '))).toEqual([]);
    expect(after['adult-b admin.roster.write']).toBe('deny: forbidden');
  });
});

describe('the guards that decide today', () => {
  const actions = createFoundationActionCatalog().inventory().actions.map(row => row.id).sort();

  async function guards() {
    const live = createLiveBrowserPolicy({ dataService: house.dataService, configService: house.configService, clock: Date.now,
      sessionStore: { list: () => Object.keys(people).map(id => ({ id: 'session-' + id, username: id })) } });
    expect(live.enabled()).toBe(true);
    const verdicts = {};
    for (const id of Object.keys(people)) for (const action of actions) {
      verdicts[id + ' ' + action] = await live.run({ action, householdId: 'home',
        user: { sub: id, sid: 'session-' + id, hid: 'home', expiresAt: Date.now() + 3_600_000 } }, () => 'allowed')
        .catch(error => 'refused: ' + (error.code ?? error.message));
    }
    return verdicts;
  }

  it('answer every person on every action exactly as before, whatever patterns the saved policy holds', async () => {
    house = unscopedHousehold({ enabled: true, warn: true }, people);
    const before = await guards();
    expect(actions.length).toBeGreaterThan(10);
    expect(before).toMatchObject({
      'adult-a admin.enter': 'allowed', 'adult-a finance.enter': 'allowed', 'adult-b admin.enter': 'allowed', 'adult-b finance.enter': 'allowed',
      'adult-e admin.enter': 'refused: forbidden', 'adult-e finance.enter': 'allowed',
    });
    for (const child of ['child-c', 'child-f']) expect(Object.keys(before).filter(key => key.startsWith(child + ' ') && before[key] === 'allowed')).toEqual([]);

    const runtime = seeded();
    expect(await guards()).toEqual(before);
    // A role holding `*`, given to the adult with no place: the guards read neither the role nor the policy.
    const saved = runtime.savedPolicies.read('home');
    const member = runtime.directory.snapshot('home').members.find(row => row.personId === 'adult-e');
    runtime.savedPolicies.activate('home', saved.revision, {
      grants: saved.grants,
      roles: [{ id: 'everything', name: 'Everything', direct: [], parents: [], patterns: ['*'] }],
      assignments: [{ id: 'give', roleId: 'everything', subject: { kind: 'account', id: member.accountId }, resource: null }],
    });
    expect(runtime.savedPolicies.read('home').roles[0].patterns).toEqual(['*']);
    expect(await guards()).toEqual(before);
    // Their own rules hold no declared permission at all, so there is nothing for a pattern to expand to.
    expect(rolePermissions(createFoundationActionCatalog())).toEqual([]);
  });
});
