import { describe, expect, it } from 'vitest';
import { householdNfcAdmin } from '#api/v1/routers/admin/nfc.mjs';
import { hasMeetingGrant } from './deviceDispatch.mjs';

describe('meeting resource grants', () => {
  const membership = { personId: 'person', accountId: 'account' };
  const browser = { actor: { kind: 'account', id: 'account' }, membership };
  const phone = { actor: { kind: 'device', id: 'phone' }, membership };
  const action = 'device.meetings.join';
  const deviceId = 'room';
  const grant = {
    action, effect: 'allow', scope: 'resource', resource: { type: 'device', id: deviceId },
    grantee: { kind: 'person', id: membership.personId },
  };
  const accountGrant = { ...grant, grantee: browser.actor };
  const phoneGrant = { ...grant, grantee: phone.actor };
  const allowed = (identity, grants) => hasMeetingGrant({ grants, action, deviceId, identity });

  it('accepts a browser with a person or account grant', () => {
    expect(allowed(browser, [grant])).toBe(true);
    expect(allowed(browser, [accountGrant])).toBe(true);
    expect(allowed(browser, [phoneGrant])).toBe(false);
  });

  it('requires both the phone and its owner to have the grant', () => {
    expect(allowed(phone, [phoneGrant])).toBe(false);
    expect(allowed(phone, [grant])).toBe(false);
    expect(allowed(phone, [phoneGrant, grant])).toBe(true);
    expect(allowed(phone, [phoneGrant, accountGrant])).toBe(true);
  });

  it.each([
    { action: 'device.meetings.read' },
    { effect: 'deny' },
    { scope: 'household' },
    { resource: { type: 'device', id: 'other' } },
    { resource: { type: 'room', id: deviceId } },
    { grantee: { kind: 'person', id: 'other' } },
  ])('rejects a mismatched grant %j', override => {
    expect(allowed(browser, [{ ...grant, ...override }])).toBe(false);
  });
});

describe('household NFC administration', () => {
  it.each(['owner', 'admin'])('accepts an active %s and a legacy user with that role', role => {
    const roles = [role];
    expect(householdNfcAdmin({ authIdentity: { membership: { active: true, roles } } })).toBe(true);
    expect(householdNfcAdmin({ user: { roles } })).toBe(true);
  });

  it('requires active membership and uses identity roles when present', () => {
    const user = { roles: ['admin'] };
    expect(householdNfcAdmin({ user, authIdentity: {} })).toBe(false);
    expect(householdNfcAdmin({ user, authIdentity: { membership: { active: false, roles: user.roles } } })).toBe(false);
    expect(householdNfcAdmin({ user, authIdentity: { membership: { active: true, roles: ['member'] } } })).toBe(false);
    expect(householdNfcAdmin({})).toBe(false);
  });
});
