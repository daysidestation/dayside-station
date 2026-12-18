import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeTwoHouseholdPolicy } from '../../../../tests/_fixtures/access/twoHouseholds.mjs';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { YamlAccessPolicyStore } from '#adapters/auth/YamlAccessPolicyStore.mjs';
import { createFoundationActionCatalog } from './ActionCatalog.mjs';
import { ScopedPolicyBindings } from './ScopedPolicyBindings.mjs';

const user = id => ({ person: { kind: 'user', id } });

function application() {
  const make = (householdId, personId, ageClass, roles) => ({ householdId, personId, ageClass, roles, active: true, revision: 1 });
  const rosters = new Map([
    ['a', { householdId: 'a', revision: 1, members: [make('a', 'sam', 'adult', ['member', 'media-viewer']), make('a', 'kid', 'child', ['member'])] }],
    ['b', { householdId: 'b', revision: 1, members: [make('b', 'sam', 'adult', ['member'])] }],
  ]);
  const policies = new Map([
    ['a', { ...makeTwoHouseholdPolicy(), householdId: 'a' }],
    ['b', { householdId: 'b', revision: 7, bindings: [], groupProfiles: [] }],
    [null, { householdId: null, revision: 0, bindings: [] }],
  ]);
  const catalogFor = (_householdId, roster) => ({
    action: id => ['media.play', 'game.startProtected'].includes(id),
    profile: id => ['adult', 'family', 'kids', 'sam-custom', 'family-and-sam', 'family-and-child'].includes(id),
    entitlement: id => ['piano.games', 'session.ready'].includes(id),
    target: ({ kind, id }) => (kind === 'role' && ['member', 'admin', 'media-viewer'].includes(id))
      || (kind === 'room' && id === 'lounge') || (kind === 'person' && roster.members.some(member => member.personId === id)),
    members: roster?.members ?? [],
  });
  const options = {
    policies: { read: id => policies.get(id) },
    memberships: { snapshot: id => rosters.get(id) },
    catalogFor,
  };
  return { rosters, policies, options, bindings: new ScopedPolicyBindings(options) };
}

describe('ScopedPolicyBindings', () => {
  it('selects using the canonical household roster, never the approver or supplied participant attributes', () => {
    const { bindings } = application();
    const ctx = { householdId: 'a', membership: { personId: 'owner', roles: ['owner'] },
      participants: [{ ...user('kid'), ageClass: 'adult', roles: ['admin'] }] };
    expect(bindings.resolve({ ctx, action: 'game.startProtected' }).requiredEntitlements).toEqual(['piano.games', 'session.ready']);
    expect(bindings.resolve({ ctx: { ...ctx, roomId: 'lounge' }, action: 'media.play' }).profileId).toBe('family-and-child');
    expect(bindings.resolve({ ctx: { ...ctx, participants: [user('sam')] }, action: 'media.play' }).profileId).toBe('sam-custom');
    expect(bindings.resolve({ ctx: { ...ctx, householdId: 'b', participants: [user('sam')] }, action: 'media.play' }).profileId).toBeNull();
    expect(bindings.resolve({ ctx: { ...ctx, householdId: 'b' }, action: 'media.play' }).reason).toBe('audience_unavailable');
    expect(bindings.resolve({ ctx: { ...ctx, participants: [{ ...user('kid'), householdId: 'b' }] }, action: 'media.play' }).reason)
      .toBe('audience_unavailable');
  });

  it('ceases to reuse results when the participant, action target, membership or either policy changes', () => {
    const { bindings, rosters, policies } = application();
    const ctx = { householdId: 'a', surface: 'room', roomId: 'lounge', deviceId: 'lounge-screen', activity: { id: 'viewing', revision: 1 },
      participants: [user('kid')] };
    const request = { ctx, action: 'media.play', resource: { type: 'library', id: 'films', householdId: 'a' } };
    const decision = bindings.resolve(request);
    expect(decision.profileId).toBe('family-and-child');
    expect(bindings.resolve(request)).toBe(decision);
    expect(bindings.resolve({ ...request, resource: { ...request.resource, id: 'series' } })).not.toBe(decision);
    expect(bindings.resolve({ ...request, ctx: { ...ctx, participants: [] } }).profileId).toBe('family');
    bindings.invalidate('a');
    expect(bindings.resolve(request)).not.toBe(decision);
    policies.set(null, { ...policies.get(null), revision: 1 });
    expect(bindings.resolve(request).installationRevision).toBe(1);
    const roster = rosters.get('a');
    rosters.set('a', { ...roster, revision: 2, members: roster.members.map(member => member.personId === 'kid'
      ? { ...member, active: false, revision: 2 } : member) });
    expect(bindings.resolve(request).reason).toBe('audience_unavailable');
  });

  it('resolves staged candidates against the canonical participant and current policy revision', () => {
    const { bindings } = application();
    const { members } = bindings.memberships.snapshot('a');
    const policy = bindings.policies.read('a');
    const candidate = { ...policy, bindings: policy.bindings.map(row => row.id === 'sam-viewer' ? { ...row, profileId: 'adult' } : row) };
    const [sam] = bindings.impact({ policy, candidate, members, scopes: [{ action: 'media.play' }] });
    expect(sam).toMatchObject({ personId: 'sam', before: { profileId: 'sam-custom', revision: 7 }, after: { profileId: 'adult', revision: 8 } });
    expect(bindings.resolve({ ctx: { householdId: 'a', participants: [user('sam')] }, action: 'media.play' }).profileId).toBe('sam-custom');
  });

  it('rejects ambiguous and stale activations and checks proposed roster overlaps before accepting a change', () => {
    const { bindings, options, rosters, policies } = application();
    const root = mkdtempSync(join(tmpdir(), 'dayside-bindings-'));
    try {
      const configService = { getDataDir: () => root, getHouseholdPath: (path, id) => join(root, id, path) };
      const catalog = createFoundationActionCatalog();
      const makeStore = () => new YamlAccessPolicyStore({ dataService: new DataService({ configService }), catalog,
        validateBindings: bindings.assertValidCandidate.bind(bindings) });
      const store = makeStore();
      const current = { grants: [], bindings: policies.get('a').bindings, groupProfiles: policies.get('a').groupProfiles };
      expect(store.activate('a', 0, current).revision).toBe(1);
      expect(makeStore().read('a').bindings).toEqual(current.bindings);
      const overlapping = { ...current, bindings: [...current.bindings,
        { id: 'views', action: 'media.play', target: { kind: 'role', id: 'media-viewer' }, profileId: 'adult' },
        { id: 'members', action: 'media.play', target: { kind: 'role', id: 'member' }, profileId: 'family' },
      ] };
      expect(() => store.activate('a', 1, overlapping)).toThrow(expect.objectContaining({ name: 'ValidationError', code: 'ambiguous_binding' }));
      expect(() => store.activate('a', 0, current)).toThrow(expect.objectContaining({ code: 'stale_revision' }));
      expect(store.read('a').revision).toBe(1);
      const now = rosters.get('a');
      const proposed = { ...now, revision: 2, members: [{ ...now.members[0], roles: ['member', 'media-viewer', 'admin'], revision: 2 }, now.members[1]] };
      const narrower = { ...current, bindings: [...current.bindings,
        { id: 'views', action: 'media.play', target: { kind: 'role', id: 'media-viewer' }, profileId: 'family' },
      ] };
      const saved = store.activate('a', 1, narrower);
      const checking = new ScopedPolicyBindings({ ...options, policies: store });
      expect(() => checking.assertValidMembership('a', proposed)).toThrow(expect.objectContaining({ code: 'ambiguous_binding' }));
      expect(store.read('a')).toEqual(saved);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
