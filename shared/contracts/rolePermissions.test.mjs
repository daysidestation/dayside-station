import { describe, expect, it } from 'vitest';
import { ROLE_PERMISSIONS, profileRoles, rolesAllow } from './rolePermissions.mjs';

describe('role permissions', () => {
  it('allows a role that holds the permission and refuses everyone else', () => {
    expect(rolesAllow(['member', 'admin'], 'shows.run')).toBe(true);
    expect(rolesAllow(new Set(['gaming-host']), 'games.host')).toBe(true);
    for (const roles of [['member'], [], null, undefined, 'admin']) expect(rolesAllow(roles, 'shows.run')).toBe(false);
  });

  it('refuses to answer for a permission nobody declared', () => {
    expect(() => rolesAllow(['admin'], 'shows.fly')).toThrow('Unknown permission');
    expect(() => rolesAllow(['admin'], 'toString')).toThrow('Unknown permission');
  });

  it('keeps the old host, administration and attestation checks until a scoped sign-in', () => {
    for (const permission of ['participants.manage', 'state-gates.administer', 'state-gates.attest']) {
      expect(rolesAllow(['owner'], permission)).toBe(false);
      expect(rolesAllow(['owner'], permission, { scoped: true })).toBe(true);
      expect(rolesAllow(['member'], permission, { scoped: true })).toBe(false);
    }
    expect(rolesAllow(['admin'], 'participants.manage')).toBe(false);
    expect(rolesAllow(['admin'], 'participants.manage', { scoped: true })).toBe(true);
    expect(rolesAllow(['parent'], 'state-gates.attest')).toBe(true);
    expect(rolesAllow(['parent'], 'state-gates.administer')).toBe(false);
    expect(rolesAllow(['owner'], 'games.host', { scoped: true })).toBe(false);
  });

  it('never gives a kiosk or a plain member an administrator permission', () => {
    for (const permission of Object.keys(ROLE_PERMISSIONS)) {
      expect(rolesAllow(['member'], permission)).toBe(false);
      if (permission !== 'piano.attempts.write') expect(rolesAllow(['kiosk'], permission)).toBe(false);
    }
  });

  it('lets an owner or a parent start a member\'s game, and never a bare guardian', () => {
    for (const role of ['owner', 'parent']) expect(rolesAllow([role], 'games.start-for-member')).toBe(true);
    // A guardian is one of a named child. The bare word would allow every child.
    for (const role of ['guardian', 'guardian.child-a', 'admin', 'sysadmin', 'gaming-host']) {
      expect(rolesAllow([role], 'games.start-for-member')).toBe(false);
    }
  });

  it('reads the owner from the profile type', () => {
    expect(profileRoles({ type: 'owner', roles: ['x'] })).toEqual(['owner', 'x']);
    expect(profileRoles({ role: 'guardian' })).toEqual(['guardian']);
    expect(profileRoles(null)).toEqual([]);
  });
});
