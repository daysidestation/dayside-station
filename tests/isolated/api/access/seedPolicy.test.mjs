// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createJudgeRuntime, createWarningMode } from '#composition/access/accessWarningMode.mjs';
import { profileRolesOf, readAccessRules } from '#composition/access/accessModelSources.mjs';
import { createAccessFoundation } from '#composition/access/foundation.mjs';
import { createPolicySeeder, seedPolicyIfAbsent, SEED_NOTE } from '#composition/access/seedPolicy.mjs';
import { createAccessModel } from '../../../../__capabilities/iam/server/public.mjs';
import { unscopedHousehold } from './_unscopedHousehold.mjs';

let house;
afterEach(() => house?.remove());

// The judge's own rules, with every declared permission, as warning mode builds them.
function judgeRules(clock = Date.now) {
  const runtime = createJudgeRuntime({ configService: house.configService, dataService: house.dataService, clock });
  runtime.declarePermissions();
  return runtime;
}
const seedWith = runtime => seedPolicyIfAbsent({
  store: runtime.savedPolicies, householdId: 'home', propose: () => runtime.proposedPolicy('home'), clock: () => 1000 });

describe('seeding the saved policy', () => {
  it('saves the proposal as revision 1, with its history entry, and only once', () => {
    house = unscopedHousehold();
    const runtime = judgeRules();
    const proposal = runtime.proposedPolicy('home');
    expect(house.policyFile()).toBeNull();
    expect(seedWith(runtime)).toEqual({ seeded: true, revision: 1 });
    const saved = runtime.savedPolicies.read('home');
    expect(saved.revision).toBe(1);
    expect(saved.grants.map(row => ({ ...row }))).toEqual(proposal.grants.map(row => ({ ...row })));
    expect(saved.grants.length).toBeGreaterThan(100);
    expect(saved.changes).toEqual([expect.objectContaining({ oldRevision: 0, newRevision: 1, note: SEED_NOTE, realActor: 'system', at: 1000 })]);
    // Called again it leaves the file exactly as it is.
    const written = house.policyFile();
    expect(seedWith(runtime)).toEqual({ seeded: false, revision: 1 });
    expect(house.policyFile()).toBe(written);
    // The member list stays with the profiles, and the switches are untouched.
    expect(house.rosterFile()).toBeNull();
    expect(house.switchFile()).toBe('enabled: true\nwarn: true\n');
  });

  it('never replaces a policy that is already saved', () => {
    house = unscopedHousehold();
    const runtime = judgeRules();
    const only = [{ id: 'kept', action: 'admin.enter', scope: 'household', effect: 'allow', grantee: { kind: 'role', id: 'owner' } }];
    for (let revision = 0; revision < 4; revision += 1) runtime.savedPolicies.activate('home', revision, { grants: only });
    const written = house.policyFile();
    expect(seedWith(runtime)).toEqual({ seeded: false, revision: 4 });
    expect(house.policyFile()).toBe(written);
    expect(runtime.savedPolicies.read('home').grants.map(row => row.id)).toEqual(['kept']);
  });

  it('the judge decides the same after seeding as before, and then reads the saved policy', async () => {
    house = unscopedHousehold();
    let now = Date.now();
    const runtime = judgeRules(() => now);
    const people = ['adult-a', 'adult-b'].map(sub => runtime.identityFor({ user: { sub } }));
    expect(people.map(row => row.membership.roles)).toEqual([['member', 'owner'], ['member']]);
    const asked = [['admin.enter', { type: 'app', id: 'admin' }], ['grants.change', { type: 'policy', id: 'home' }],
      ['access.sessions.manage', { type: 'sessions', id: 'home' }], ['calendar.read', { type: 'router', id: 'calendar' }],
      ['finance.enter', { type: 'app', id: 'finance' }]];
    const verdicts = async () => {
      const rows = [];
      for (const identity of people) for (const [action, resource] of asked) {
        const { effect, reason } = await runtime.accessService.authorize({ ...identity, surface: 'browser' }, action, { ...resource, householdId: 'home' });
        rows.push([identity.membership.personId, action, effect, reason]);
      }
      return rows;
    };
    const before = await verdicts();
    expect(before.filter(([, , effect]) => effect === 'allow').length).toBeGreaterThan(2);
    expect(before.filter(([, , effect]) => effect !== 'allow').length).toBeGreaterThan(2);
    expect(runtime.policySaved('home')).toBe(false);
    expect(createPolicySeeder({ dataService: house.dataService, clock: () => now })(runtime)).toBe(true);
    now += 6000;
    expect(runtime.policySaved('home')).toBe(true);
    expect(runtime.policies.read('home').grants).toEqual(runtime.savedPolicies.readForDecision('home').grants);
    expect(await verdicts()).toEqual(before);
  });

  it('a house that cannot save a policy is judged by the proposal, and the seed is tried again', () => {
    house = unscopedHousehold();
    const runtime = judgeRules();
    const logger = { error: vi.fn(), warn: vi.fn() };
    const seed = createPolicySeeder({ dataService: house.dataService, logger });
    const activate = vi.spyOn(runtime.savedPolicies, 'activate').mockImplementation(() => { throw new Error('read-only volume'); });
    expect(seed(runtime)).toBe(false);
    expect(seed(runtime)).toBe(false);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith('iam.policy.seed_failed', { householdId: 'home', error: 'read-only volume' });
    expect(runtime.policies.read('home').grants.length).toBeGreaterThan(100);
    activate.mockRestore();
    expect(seed(runtime)).toBe(true);
    expect(logger.warn).toHaveBeenCalledWith('iam.policy.seeded', expect.objectContaining({ householdId: 'home', revision: 1 }));
  });

  it('a saved grant for a permission this build no longer declares is left out, and the rest is read', () => {
    house = unscopedHousehold();
    const runtime = judgeRules();
    seedWith(runtime);
    const entry = house.dataService.household.readStrictEntry('auth/access', 'home').value;
    const retired = { id: 'starter.owner.gone.read', action: 'gone.read', scope: 'household', effect: 'allow', grantee: { kind: 'role', id: 'owner' } };
    house.dataService.household.writeAtomic('auth/access', { ...entry, grants: [...entry.grants, retired] }, 'home');
    expect(runtime.savedPolicies.read('home').grants).toHaveLength(entry.grants.length);
    const logger = { warn: vi.fn(), error: vi.fn() };
    expect(createPolicySeeder({ dataService: house.dataService, logger })(runtime)).toBe(true);
    expect(logger.warn).toHaveBeenCalledWith('iam.policy.retired_grants_ignored', { householdId: 'home', grants: 1 });
    // A reader that decides requests still refuses the whole policy.
    const enforcing = createAccessFoundation({ configService: house.configService, dataService: house.dataService, catalog: runtime.catalog });
    expect(() => enforcing.policies.read('home')).toThrow('Access policy unavailable');
  });
});

describe('a build that declares new permissions', () => {
  it('adds their defaults to the saved policy once, and keeps everything the owner changed', () => {
    house = unscopedHousehold();
    const runtime = judgeRules();
    seedWith(runtime);
    const saved = runtime.savedPolicies.read('home');
    // As an earlier build saved it: without two of the grants, and with a role of the owner's.
    const older = saved.grants.filter(row => row.action !== 'calendar.read').map(row => ({ ...row }));
    const fresh = saved.grants.length - older.length;
    expect(fresh).toBeGreaterThan(0);
    const role = { id: 'helper', name: 'Helper', direct: ['calendar.read'], parents: [] };
    runtime.savedPolicies.activate('home', 1, { grants: older, roles: [role] });
    const logger = { warn: vi.fn(), error: vi.fn() };
    const seed = createPolicySeeder({ dataService: house.dataService, logger, clock: () => 2000 });
    expect(seed(runtime)).toBe(true);
    const topped = runtime.savedPolicies.read('home');
    expect(topped).toMatchObject({ revision: 3, roles: [role] });
    expect(topped.grants.map(row => row.id).sort()).toEqual(saved.grants.map(row => row.id).sort());
    expect(topped.changes[0]).toMatchObject({ note: 'added the defaults of newly declared permissions', actions: ['calendar.read'], oldRevision: 2 });
    expect(logger.warn).toHaveBeenCalledWith('iam.policy.defaults_added', { householdId: 'home', revision: 3, grants: fresh });
    const written = house.policyFile();
    expect(seed(runtime)).toBe(true);
    expect(house.policyFile()).toBe(written);
  });
});

describe('entering warn', () => {
  function warningMode(logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }) {
    const ticks = [];
    const seed = vi.fn(createPolicySeeder({ dataService: house.dataService, logger }));
    const mode = createWarningMode({
      configService: house.configService, dataService: house.dataService, clock: Date.now, logger, seed,
      advise: () => ({ routes: new Map(), rules: {} }), signedIn: () => null,
      setTimer: fn => { ticks.push(fn); return {}; }, clearTimer() {},
    });
    return { mode, seed, logger, check: () => ticks[0]() };
  }

  it('saves a policy at start-up in warn and on the change to warn, and never twice', () => {
    house = unscopedHousehold({ enabled: true, warn: false });
    const { mode, seed, check, logger } = warningMode();
    expect(mode.active()).toBe(false);
    expect(house.policyFile()).toBeNull();
    house.setSwitch({ enabled: true, warn: true });
    check();
    expect(mode.active()).toBe(true);
    const written = house.policyFile();
    expect(written).toContain(SEED_NOTE);
    // Later checks, leaving warn and entering it again all leave the file alone.
    check();
    house.setSwitch({ enabled: true, warn: false });
    check();
    expect(mode.active()).toBe(false);
    house.setSwitch({ enabled: true, warn: true });
    check();
    check();
    expect(mode.active()).toBe(true);
    expect(house.policyFile()).toBe(written);
    expect(seed).toHaveBeenCalledTimes(2);
    expect(logger.warn.mock.calls.filter(([event]) => event === 'iam.policy.seeded')).toHaveLength(1);
    expect(house.switchFile()).toBe('enabled: true\nwarn: true\n');
    expect(house.rosterFile()).toBeNull();
    mode.close();
    // A server that starts in warn finds the saved policy and keeps it.
    const again = warningMode();
    expect(again.mode.active()).toBe(true);
    expect(house.policyFile()).toBe(written);
    again.mode.close();
  });

  it('a policy the owner has edited survives leaving and entering warn', () => {
    house = unscopedHousehold();
    const first = warningMode();
    const runtime = judgeRules();
    const saved = runtime.savedPolicies.read('home');
    // What Admin writes: a role of the owner's, and one person's own refusal.
    const some = saved.grants.find(row => row.grantee.kind === 'role');
    runtime.savedPolicies.activate('home', 1, { ...saved,
      roles: [{ id: 'helper', name: 'Helper', direct: ['calendar.read'], parents: [] }],
      grants: [...saved.grants.map(row => ({ ...row })), { ...some, id: 'personal.adult-b.' + some.action, effect: 'deny', grantee: { kind: 'person', id: 'adult-b' } }] });
    const edited = house.policyFile();
    house.setSwitch({ enabled: true, warn: false });
    first.check();
    house.setSwitch({ enabled: true, warn: true });
    first.check();
    expect(house.policyFile()).toBe(edited);
    expect(runtime.savedPolicies.read('home').revision).toBe(2);
    first.mode.close();
  });

  it('in off nothing is saved, and a seed that fails leaves warning mode running', () => {
    house = unscopedHousehold({ enabled: true, warn: false });
    const off = warningMode();
    off.check();
    expect(house.policyFile()).toBeNull();
    expect(off.seed).not.toHaveBeenCalled();
    off.mode.close();
    house.setSwitch({ enabled: true, warn: true });
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const ticks = [];
    const seed = vi.fn(() => { throw new Error('seed broke'); });
    const mode = createWarningMode({ configService: house.configService, dataService: house.dataService, clock: Date.now, logger,
      seed,
      advise: () => ({ routes: new Map(), rules: {} }), signedIn: () => null, setTimer: fn => { ticks.push(fn); return {}; }, clearTimer() {} });
    expect(mode.active()).toBe(true);
    ticks[0]();
    expect(seed).toHaveBeenCalledTimes(2);
    expect(logger.error).not.toHaveBeenCalled();
    mode.close();
  });
});

describe('the roles on a profile', () => {
  it('are read for every member and shown on the person, apart from the roles of the policy', () => {
    house = unscopedHousehold();
    const { runtime, manifests } = readAccessRules({ configService: house.configService, dataService: house.dataService });
    const roster = runtime.directory.snapshot('home');
    const profileRoles = profileRolesOf(runtime, roster);
    expect(profileRoles).toEqual({ 'adult-a': ['sysadmin'], 'adult-b': ['member', 'parent'], 'child-c': [] });
    // The member list the judge and enforcement use gives nothing for a profile role.
    expect(roster.members.map(row => [row.personId, [...row.roles]])).toEqual([['adult-a', ['member', 'owner']], ['adult-b', ['member']], ['child-c', ['member']]]);
    const model = createAccessModel({ manifests, roster, policy: runtime.policies.read('home'), profileRoles, mode: 'warn' });
    expect(model.principal('person', 'adult-b')).toMatchObject({
      roles: [{ id: 'member', through: 'membership' }], profileRoles: ['member', 'parent'], decidedBy: 'profile' });
    expect(model.principal('person', 'adult-a')).toMatchObject({ profileRoles: ['sysadmin'], decidedBy: 'profile' });
    expect(model.role('parent')).toBeNull();
    expect(createAccessModel({ manifests, roster, policy: runtime.policies.read('home'), profileRoles, mode: 'enforce' })
      .principal('person', 'adult-b').decidedBy).toBe('policy');
    expect(createAccessModel({ manifests, roster, policy: runtime.policies.read('home') }).principal('person', 'adult-b').profileRoles).toBeNull();
  });
});
