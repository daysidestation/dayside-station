import { describe, it, expect, vi } from 'vitest';
import { signToken } from '#system/auth/jwt.mjs';
import { tokenResolver, SESSION_COOKIE } from './tokenResolver.mjs';

const SECRET = 'test-secret';
const CONFIG = { issuer: 'daylight-station', algorithm: 'HS256' };
const token = (roles = ['admin']) => signToken({ sub: 'kckern', hid: 'default', roles }, SECRET,
  { issuer: CONFIG.issuer, algorithm: CONFIG.algorithm, expiresIn: '1h' });

const run = (headers, priorRoles = []) => {
  const req = { headers, roles: [...priorRoles] };
  let nexted = false;
  tokenResolver({ jwtSecret: SECRET, jwtConfig: CONFIG })(req, {}, () => { nexted = true; });
  return { req, nexted };
};

describe('tokenResolver — cookie transport', () => {
  it('accepts the session cookie, which is what makes one sign-in cover every adult app', () => {
    // A browser cannot attach an Authorization header to an ordinary
    // navigation, so a bearer-only resolver left each app to store and send
    // the token itself — which is why there was no single login.
    const { req, nexted } = run({ cookie: `${SESSION_COOKIE}=${token()}` });
    expect(nexted).toBe(true);
    expect(req.user.sub).toBe('kckern');
    expect(req.roles).toContain('admin');
  });

  it('still prefers the Authorization header, for CLIs and the agent mounts', () => {
    const headerToken = token(['sysadmin']);
    const { req } = run({ authorization: `Bearer ${headerToken}`, cookie: `${SESSION_COOKIE}=${token(['member'])}` });
    expect(req.roles).toContain('sysadmin');
    expect(req.roles).not.toContain('member');
  });

  it('merges token roles onto whatever network trust already granted', () => {
    const { req } = run({ cookie: `${SESSION_COOKIE}=${token(['admin'])}` }, ['kiosk']);
    expect(req.roles.sort()).toEqual(['admin', 'kiosk']);
  });

  it('picks its own cookie out of a jar that holds others', () => {
    // The header carries anything else the browser holds for the origin.
    const { req } = run({ cookie: `another_session=abc; ${SESSION_COOKIE}=${token()}; other=1` });
    expect(req.user?.sub).toBe('kckern');
  });

  it('passes an anonymous request through untouched rather than refusing it', () => {
    // This middleware resolves identity; it does not gate. permissionGate
    // decides, and on a trusted LAN an anonymous request is still legitimate.
    const { req, nexted } = run({});
    expect(nexted).toBe(true);
    expect(req.user).toBeUndefined();
  });

  it('ignores a forged or expired cookie instead of trusting its claims', () => {
    const forged = signToken({ sub: 'attacker', roles: ['sysadmin'] }, 'wrong-secret',
      { issuer: CONFIG.issuer, algorithm: CONFIG.algorithm });
    const { req, nexted } = run({ cookie: `${SESSION_COOKIE}=${forged}` }, ['kiosk']);
    expect(nexted).toBe(true);
    expect(req.user).toBeUndefined();
    expect(req.roles).toEqual(['kiosk']);
  });
});

describe('tokenResolver scoped human identity', () => {
  const membership = {
    householdId: 'a', personId: 'sam', accountId: 'shared', active: true, ageClass: 'adult', roles: ['member'], revision: 2,
  };
  const scopedToken = signToken({ sub: 'sam', hid: 'a', aid: 'shared', sid: 'sid1', roles: ['owner'] }, SECRET,
    { issuer: CONFIG.issuer, algorithm: CONFIG.algorithm, expiresIn: '1h' });
  const verified = { accountId: 'shared', householdId: 'a', credentialRevision: 4, expiresAt: Date.now() + 3_600_000 };
  const scoped = ({ headers = {}, householdId = 'a', session = verified, currentMember = membership, revision = 4 } = {}) => {
    const req = { headers, householdId, roles: ['kiosk'] };
    const resolve = vi.fn(() => session);
    const next = vi.fn();
    tokenResolver({
      jwtSecret: SECRET, jwtConfig: CONFIG,
      sessionStore: { resolve },
      scopedSessions: {
        memberships: { forAccount: () => currentMember },
        credentialRevision: () => revision,
      },
    })(req, {}, next);
    return { req, resolve, next };
  };

  it('projects the current membership and the explicit account while ignoring signed role hints', () => {
    const { req, resolve, next } = scoped({ headers: { cookie: `${SESSION_COOKIE}=${scopedToken}` } });
    expect(next).toHaveBeenCalledWith();
    expect(resolve).toHaveBeenCalledWith({ sid: 'sid1', accountId: 'shared', householdId: 'a' });
    expect(req.user).toMatchObject({ sub: 'sam', accountId: 'shared', hid: 'a', sid: 'sid1', roles: ['member'] });
    expect(req.authIdentity.actor).toEqual({ kind: 'account', id: 'shared' });
    expect(req.roles).not.toContain('owner');
  });

  it('refuses revoked, foreign, stale-credential, unsupported bearer and malformed-cookie requests', () => {
    const headers = { cookie: `${SESSION_COOKIE}=${scopedToken}` };
    for (const outcome of [
      scoped({ headers, session: null }), scoped({ headers, householdId: 'b' }), scoped({ headers, revision: 5 }),
      scoped({ headers, currentMember: { ...membership, ageClass: 'teen' } }),
      scoped({ headers: { ...headers, authorization: 'Basic ZXhhbXBsZQ==' } }),
      scoped({ headers: { cookie: `${SESSION_COOKIE}=%E0%A4%A` } }),
      scoped({ headers: { cookie: `${SESSION_COOKIE}=${token()}` } }),
    ]) {
      expect(outcome.next).toHaveBeenCalledWith();
      expect(outcome.req.user).toBeUndefined();
    }
  });
});
