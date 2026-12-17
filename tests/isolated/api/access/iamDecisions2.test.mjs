import { installationRolesFor, transferHouseholdOwnership } from '../../../../__backend/src/2_domains/access/services/OwnerSuccession.mjs';
import { expect, test } from 'vitest';
import { Provisioning } from '../../../../__capabilities/iam/server/public.mjs';
import { HouseholdDelegation } from '../../../../__capabilities/household-identity/server/public.mjs';

test('Constrain delegated administration', async () => {
  let state = { revision: 1, homes: [
    { householdId: 'main', primary: true, personIds: ['ops', 'user'] },
    { householdId: 'solo', primary: false, personIds: ['solo'] },
  ] };
  const members = new Map(['ops','user','solo'].map(personId => [personId, {
    personId, accountId: personId, active: true, ageClass: 'adult', revision: 1,
    householdId: personId === 'solo' ? 'solo' : 'main',
    roles: personId === 'ops' ? ['installation-admin','owner'] : personId === 'solo' ? ['owner','installation-admin'] : ['member'],
  }]));
  const delegation = new HouseholdDelegation({
    store: { read: () => structuredClone(state), write(next, revision) { expect(state.revision).toBe(revision); state = next; } },
    directory: { member: (id, person) => members.get(person)?.householdId === id ? members.get(person) : null },
  });
  const runtime = () => new Provisioning({
    delegation, installationRolesFor: (member, id) => installationRolesFor(member, id, { personId: 'ops', accountId: 'ops' }), clock: () => 10, ceilings: () => ({ plex: ['shared','own'], radio: ['shared'] }),
    authenticate: id => members.has(id) && ({
      membership: members.get(id), actor: { kind: 'account', id },
      session: { authMethod: 'passkey', factorRevision: 1, proofAt: 5, id },
    }), factorRevision: async () => 1,
  });
  const service = runtime();
  expect((await service.assign('user', 'user', 'admin', 1)).ok).toBe(false);
  expect((await service.assign('solo', 'user', 'admin', 1)).ok).toBe(false);
  for (const actor of ['user','solo',{ id: 'ops' }]) {
    expect((await service.provision(actor,'solo','plex','own',1)).ok).toBe(false);
  }
  expect((await service.provision('ops','solo','unknown','own',1)).ok).toBe(false);
  expect((await service.provision('ops','solo','radio','own',1)).ok).toBe(false);
  expect(await service.provision('ops','solo','plex','own',1)).toEqual({ ok: true, revision: 2 });
  expect((await service.provision('ops','solo','plex','disabled',1)).ok).toBe(false);
  expect(await runtime().canConfigure('solo','solo','plex')).toBe(true);
  expect(await runtime().canConfigure('ops','solo','plex')).toBe(false);
  const grant = { personId: 'solo', hostId: 'main', action: 'use', resource: 'album', expiresAt: 20 };
  expect((await service.share('user',grant,2)).ok).toBe(false);
  expect((await service.share('ops',grant,2)).ok).toBe(true);
  expect(state.homes[0].personIds).toEqual(['ops','user']);
  expect(delegation.participationFor('solo','main','use',10,'album')).toMatchObject(grant);
  expect(delegation.participationFor('solo','main','curate',10,'album')).toBeNull();
  expect(delegation.participationFor('solo','main','use',20,'album')).toBeNull();
  expect((await service.revokeShare('ops', grant, 3)).ok).toBe(true);
  expect(delegation.participationFor('solo','main','use',10,'album')).toBeNull();
  expect((await service.share('ops',grant,4)).ok).toBe(true);
  expect((await service.setCeiling('ops','plex',['shared'],5)).ok).toBe(true);
  expect(await runtime().canConfigure('solo','solo','plex')).toBe(false);
  members.delete('solo');
  expect(delegation.participationFor('solo','main','use',10,'album')).toBeNull();
});

test('household succession preserves the named installation owner', () => {
  const current = { householdId: 'home', personId: 'a', accountId: 'acct-a', ageClass: 'adult', active: true, roles: ['owner'] };
  const next = { ...current, personId: 'b', accountId: 'acct-b', roles: ['member'] };
  const assignment = { personId: 'a', accountId: 'acct-a' };
  expect(installationRolesFor(current, 'home')).toEqual([]);
  const [previous, successor] = transferHouseholdOwnership([current, next], current, next, 2);
  expect(installationRolesFor(previous, 'home', assignment)).toContain('installation-owner');
  expect(installationRolesFor(successor, 'home', assignment)).toEqual([]);
  expect(installationRolesFor(previous, 'other', assignment)).toEqual([]);
});
