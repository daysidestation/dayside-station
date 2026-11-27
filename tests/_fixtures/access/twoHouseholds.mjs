export function makeTwoHouseholds() {
  const shared = { id: 'shared-adult' };
  return {
    shared,
    households: [
      {
        householdId: 'a',
        people: [
          { personId: 'sam', accountId: 'sam-a', alias: 'Sam', storageKey: 'sam', ageClass: 'adult', roles: ['member', 'media-viewer'] },
          { personId: 'owner-a', accountId: shared.id, alias: 'owner-a', storageKey: 'owner-a', ageClass: 'adult', roles: ['owner'] },
          { personId: 'kid', ageClass: 'child', roles: ['member'] },
          { personId: 'unknown', ageClass: 'unknown', roles: ['member'] },
        ],
        guests: ['lee'], rooms: ['garage', 'lounge'], devices: ['garage'],
      },
      {
        householdId: 'b',
        people: [
          { personId: 'sam', accountId: 'sam-b', alias: 'sam', ageClass: 'adult', roles: ['member'] },
          { personId: 'owner-b', accountId: shared.id, alias: 'owner-b', ageClass: 'adult', roles: ['member'] },
        ],
        guests: ['lee'], rooms: ['garage', 'lounge'], devices: ['garage'],
      },
    ],
  };
}

export function makeTwoHouseholdPolicy() {
  const filmLibrary = { type: 'library', id: 'films' };
  return {
    schema: 'household-access/v1', revision: 7,
    grants: [
      { id: 'admin-film-library', grantee: { kind: 'role', id: 'admin' }, action: 'media.read', scope: 'household', resource: filmLibrary, effect: 'allow' },
      { id: 'sam-media', grantee: { kind: 'person', id: 'sam' }, action: 'media.read', scope: 'household', resource: filmLibrary, effect: 'allow' },
      { id: 'media-viewer-film-library', grantee: { kind: 'role', id: 'media-viewer' }, action: 'media.read', scope: 'household', resource: filmLibrary, effect: 'allow' },
    ],
    bindings: [
      { id: 'family-default', action: 'media.play', target: { kind: 'household' }, profileId: 'family' },
      { id: 'admin-default', action: 'media.play', target: { kind: 'role', id: 'admin' }, profileId: 'adult' },
      { id: 'kids-default', action: 'media.play', target: { kind: 'age', id: 'child' }, profileId: 'kids' },
      { id: 'sam-viewer', action: 'media.play', target: { kind: 'person', id: 'sam' }, profileId: 'sam-custom' },
      { id: 'lounge-floor', action: 'media.play', target: { kind: 'room', id: 'lounge' }, floorProfileId: 'family' },
      { id: 'kids-game', action: 'game.startProtected', target: { kind: 'age', id: 'child' }, requiredEntitlement: 'piano.games' },
      { id: 'kid-game', action: 'game.startProtected', target: { kind: 'person', id: 'kid' }, requiredEntitlement: 'session.ready' },
    ],
    groupProfiles: [
      { profiles: ['family', 'sam-custom'], use: 'family-and-sam' },
      { profiles: ['family', 'kids'], use: 'family-and-child' },
    ],
  };
}
