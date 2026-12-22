import { expect, it, vi } from 'vitest';
import { ExplorerAssumption } from './ExplorerAssumption.mjs';

it('scope or revision changes invalidate assumption', async () => {
  const issuer = 'issuer';
  const subject = 'subject';
  let now = 100000;
  let revision = 1;
  let environment = 'production';
  let active = true;
  let approved = true;
  let auditAvailable = true;
  const audit = vi.fn(() => auditAvailable ? 'receipt' : false);
  const identity = { householdId: 'home', actor: { kind: 'account', id: issuer },
    membership: { active: true, householdId: 'home', revision: 1, ageClass: 'adult', accountId: issuer, personId: issuer },
    session: { id: 'browser', authMethod: 'passkey', proofAt: now },
    evidence: [{ kind: 'session', ref: 'browser', expiresAt: now + 600000 }] };
  const resource = { householdId: 'home', type: 'app', id: 'library' };
  const target = { householdId: 'home', active: true, ageClass: 'adult', accountId: subject, personId: subject, revision: 1 };
  const assumptions = new ExplorerAssumption({ clock: () => now, revision: () => revision,
    environment: () => environment, current: () => active, audit,
    authorize: async () => ({ subject: target, actions: ['library.read'], expiresAt: now + 60000,
      approver: approved ? subject : null }) });
  const issue = (overrides = {}) => assumptions.issue({ identity, roleId: 'reader', subjectId: subject,
    resource, reason: 'diagnostics', expiresAt: now + 500, ...overrides });
  const resolve = (handle, overrides = {}) => assumptions.resolve({ identity, handle, resource, ...overrides });
  const status = result => result ? 200 : 403;
  const handle = await issue();
  expect(typeof handle).toBe('string');
  expect(await resolve(handle)).toMatchObject({ actor: { kind: 'account', id: subject }, assumption: { roleId: 'reader', actions: ['library.read'] } });
  const auditRow = audit.mock.calls.at(-1)[0];
  expect(auditRow).toMatchObject({ realActor: issuer, effectiveActor: subject });
  assumptions.refuse(undefined, handle);
  expect(audit.mock.calls.at(-1)[0]).toMatchObject({ realActor: undefined, effectiveActor: subject, effect: 'deny' });
  expect(await resolve(handle, { identity: { ...identity, session: { ...identity.session, id: 'different' } } })).toBeNull();
  const other = status(await resolve(handle, { resource: { ...resource, householdId: 'other' } }));
  expect(await resolve(handle, { resource: { ...resource, id: 'foreign' } })).toBeNull();
  active = false;
  expect(await resolve(handle)).toBeNull();
  active = true;
  now += 501;
  const expired = status(await resolve(handle));
  const next = await issue();
  expect(await assumptions.revoke(next, identity)).toBe(true);
  const revoked = status(await resolve(next));
  const productionTestRole = status(await issue({ roleId: 'oculusDei' }));
  expect(await issue({ resource: { ...resource, type: 'device' } })).toBeNull();
  const beforeRevision = await issue();
  revision++;
  const stale = status(await resolve(beforeRevision));
  approved = false;
  const unapproved = status(await issue());
  expect([expired,revoked,other,productionTestRole,stale,unapproved]).toEqual(Array(6).fill(403));
  approved = true;
  const beforeEnvironment = await issue();
  environment = 'test';
  expect(await resolve(beforeEnvironment)).toBeNull();
  environment = 'production';
  expect(await issue({ expiresAt: now + 60001 })).toBeNull();
  expect(await issue({ identity: { ...identity, session: { ...identity.session, authMethod: 'password' } } })).toBeNull();
  const last = await issue();
  auditAvailable = false;
  let failedAuditEffects = 0;
  if (await resolve(last)) failedAuditEffects++;
  expect(failedAuditEffects).toBe(0);
  expect(await issue()).toBeNull();
});


it('retries the two-actor end audit and never restores an ended handle', async () => {
  let now = 100000;
  let endAuditAvailable = true;
  const identity = { householdId: 'home', actor: { kind: 'account', id: 'issuer' },
    membership: { active: true, householdId: 'home', revision: 1, ageClass: 'adult', accountId: 'issuer', personId: 'issuer' },
    session: { id: 'browser', authMethod: 'passkey', proofAt: now },
    evidence: [{ kind: 'session', ref: 'browser', expiresAt: now + 60000 }] };
  const resource = { householdId: 'home', type: 'app', id: 'library' };
  const subject = { householdId: 'home', active: true, ageClass: 'adult', accountId: 'subject', personId: 'subject', revision: 1 };
  const persisted = [];
  const audit = vi.fn(event => {
    if (event.effect === 'ended' && !endAuditAvailable) return false;
    persisted.push(event);
    return 'receipt';
  });
  const assumptions = new ExplorerAssumption({ clock: () => now, revision: () => 1,
    environment: () => 'production', current: () => true, audit,
    authorize: async () => ({ subject, actions: ['library.read'], approver: subject.accountId, expiresAt: now + 60000 }) });
  const issue = () => assumptions.issue({ identity, roleId: 'reader', subjectId: subject.accountId,
    resource, reason: 'diagnostics', expiresAt: now + 500 });
  const resolve = handle => assumptions.resolve({ identity, handle, resource });
  const expiredHandle = await issue();
  now += 501;
  endAuditAvailable = false;
  expect(await issue()).toBeNull();
  expect(audit).toHaveBeenCalledWith(expect.objectContaining({ realActor: 'issuer', effectiveActor: 'subject',
    effect: 'ended', reason: 'assumption_expired' }));
  // A backward clock movement cannot restore an expired handle whose end
  // receipt has not yet been persisted.
  now -= 501;
  expect(await resolve(expiredHandle)).toBeNull();
  endAuditAvailable = true;
  const next = await issue();
  expect(typeof next).toBe('string');
  expect(persisted.filter(row => row.reason === 'assumption_expired')).toEqual([
    expect.objectContaining({ realActor: 'issuer', effectiveActor: 'subject', effect: 'ended' }),
  ]);
  expect(await resolve(expiredHandle)).toBeNull();
  endAuditAvailable = false;
  expect(assumptions.revoke(next, identity)).toBe(false);
  expect(await resolve(next)).toBeNull();
  endAuditAvailable = true;
  expect(assumptions.revoke(next, identity)).toBe(true);
  expect(persisted.filter(row => row.reason === 'assumption_revoked')).toEqual([
    expect.objectContaining({ realActor: 'issuer', effectiveActor: 'subject', effect: 'ended' }),
  ]);
  expect(await resolve(next)).toBeNull();
});
