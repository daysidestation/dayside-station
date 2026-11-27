import { describe, expect, it } from 'vitest';
import { makeTwoHouseholdPolicy } from '../../../../../tests/_fixtures/access/twoHouseholds.mjs';
import { resolveBindings, validateBindings } from './PolicyBindingResolver.mjs';

const householdId = 'a';
const sam = { householdId, personId: 'sam', ageClass: 'adult', roles: ['member', 'media-viewer'] };
const kid = { householdId, personId: 'kid', ageClass: 'child', roles: ['member'] };
const admin = { householdId, personId: 'owner', ageClass: 'adult', roles: ['owner', 'admin'] };
const profiles = new Set(['family', 'adult', 'kids', 'sam-custom', 'family-and-sam', 'family-and-child']);
const entitlements = new Set(['session.ready', 'piano.games']);
const actions = new Set(['media.play', 'game.startProtected', 'game.override']);
const catalog = {
  action: id => actions.has(id), profile: id => profiles.has(id), entitlement: id => entitlements.has(id),
  override: (action, operation) => action === 'game.startProtected' && operation === 'game.override',
  resource: ({ type, id }) => type === 'library' && (id === undefined || id === 'films'),
  target: ({ kind, id }) => ({
    role: ['owner', 'admin', 'member', 'media-viewer'],
    person: ['sam', 'kid', 'owner'],
    room: ['lounge'], device: ['lounge-screen'],
  })[kind]?.includes(id) === true,
  members: [sam, kid, admin],
};

function policy(changes = {}) {
  return { ...makeTwoHouseholdPolicy(), householdId, ...changes };
}

function select(current, { audience = [], roomId = null, action = 'media.play', resource = null, installationPolicy = null } = {}) {
  return resolveBindings({ ctx: { householdId, roomId }, action, resource, audience, policy: current, installationPolicy });
}

describe('policy bindings', () => {
  it('selects per-viewer defaults, retains floors and requires the exact approved set', () => {
    const current = policy();
    expect(select(current, { audience: [sam] }).profileId).toBe('sam-custom');
    expect(select(current, { roomId: 'lounge' }).profileId).toBe('family');
    expect(select(current, { roomId: 'lounge', audience: [kid] })).toMatchObject({
      profileId: 'family-and-child', matchedBindingIds: expect.arrayContaining(['kids-default', 'lounge-floor']),
    });
    expect(select(current, { roomId: 'lounge', audience: [kid, { guestKind: 'unnamed' }] }).profileId)
      .toBe('family-and-child');
    expect(select(current, { roomId: 'lounge', audience: [sam, kid] }).reason).toBe('audience_profile_conflict');
    expect(select({ ...current, groupProfiles: [] }, { roomId: 'lounge', audience: [kid] }).reason)
      .toBe('audience_profile_conflict');
  });

  it('resolves room, installation, station and unnamed guest defaults explicitly', () => {
    const installationPolicy = { householdId: null, revision: 2, bindings: [
      { id: 'global', action: 'media.play', target: { kind: 'system' }, profileId: 'family' },
    ] };
    const current = policy({ bindings: [
      { id: 'room', action: 'media.play', target: { kind: 'room', id: 'lounge' }, profileId: 'kids' },
      { id: 'anonymous', action: 'media.play', target: { kind: 'guestKind', id: 'unnamed' }, profileId: 'adult' },
      { id: 'station', action: 'media.play', target: { kind: 'device', id: 'lounge-screen' }, profileId: 'family' },
    ] });
    expect(select(current, { installationPolicy }).profileId).toBe('family');
    expect(select(current, { roomId: 'lounge', installationPolicy }).profileId).toBe('kids');
    expect(select(current, { roomId: 'lounge', installationPolicy, audience: [{ guestKind: 'unnamed' }] }).profileId).toBe('adult');
    expect(resolveBindings({ ctx: { householdId, roomId: 'lounge', deviceId: 'lounge-screen' }, action: 'media.play',
      policy: current, audience: [], installationPolicy }).profileId).toBe('family');
  });

  it('uses exact resource specificity within a target tier and rejects foreign resources', () => {
    const current = policy({ bindings: [
      { id: 'member', action: 'media.play', target: { kind: 'role', id: 'member' }, profileId: 'family' },
      { id: 'all-libraries', action: 'media.play', target: { kind: 'role', id: 'member' }, resource: { type: 'library' }, profileId: 'kids' },
      { id: 'films', action: 'media.play', target: { kind: 'role', id: 'media-viewer' }, resource: { type: 'library', id: 'films' }, profileId: 'sam-custom' },
    ] });
    expect(validateBindings(current, catalog)).toEqual([]);
    expect(select(current, { audience: [sam], resource: { householdId, type: 'library', id: 'films' } }).profileId)
      .toBe('sam-custom');
    expect(select(current, { audience: [sam], resource: { householdId: 'b', type: 'library', id: 'films' } }).reason)
      .toBe('foreign_resource');
  });

  it('deduplicates requirements and requires agreement to authorize a declared override', () => {
    const current = policy();
    const request = { action: 'game.startProtected', audience: [kid] };
    expect(select(current, request).requiredEntitlements).toEqual(['piano.games', 'session.ready']);
    current.bindings.find(row => row.id === 'kids-game').overridable = 'game.override';
    expect(select(current, request).overridable).toEqual({ 'piano.games': 'game.override' });
    current.bindings.push({ id: 'another-game-rule', action: 'game.startProtected', target: { kind: 'person', id: 'kid' },
      requiredEntitlement: 'piano.games' });
    expect(select(current, request)).toMatchObject({ requiredEntitlements: ['piano.games', 'session.ready'], overridable: {} });
  });

  it('reports overlapping roles and rejects foreign or malformed references on preview', () => {
    const current = policy();
    expect(validateBindings(current, catalog)).toEqual([]);
    current.bindings.push({ id: 'viewer-role', action: 'media.play', target: { kind: 'role', id: 'media-viewer' }, profileId: 'adult' },
      { id: 'member-role', action: 'media.play', target: { kind: 'role', id: 'member' }, profileId: 'kids' });
    expect(validateBindings(current, catalog)).toContainEqual(expect.objectContaining({
      code: 'ambiguous_binding', bindingIds: ['viewer-role', 'member-role'],
    }));
    expect(select({ ...current, bindings: current.bindings.filter(rule => rule.id !== 'sam-viewer') },
      { audience: [sam] }).reason).toBe('ambiguous_binding');
    expect(validateBindings(policy({ bindings: [
      { id: 'global', action: 'media.play', target: { kind: 'system' }, profileId: 'family' },
      { id: 'foreign', action: 'media.play', target: { kind: 'person', id: 'b-only' }, profileId: 'b-filter' },
      { id: 'wrong', action: 'game.startProtected', target: { kind: 'age', id: 'child' }, requiredEntitlement: 'piano.games',
        overridable: 'media.play' },
      { id: 'two-values', action: 'media.play', target: { kind: 'household' }, profileId: 'adult', floorProfileId: 'family' },
    ], groupProfiles: [{ profiles: ['kids', 'kids'], use: 'adult' }] }), catalog).map(error => error.field))
      .toEqual(expect.arrayContaining(['bindings[0].target', 'bindings[1].target', 'bindings[1].profileId',
        'bindings[2].overridable', 'bindings[3]', 'groupProfiles[0]']));
  });
});
