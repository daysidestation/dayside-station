import { householdResolver } from '#api/middleware/householdResolver.mjs';
import { describe, it, expect, vi } from 'vitest';
import { networkTrustResolver, networkEvidence } from '#api/middleware/networkTrustResolver.mjs';
import { tokenResolver } from '#api/middleware/tokenResolver.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { createDefaultAuthenticationConfiguration } from '#apps/auth/defaultAuthenticationConfiguration.mjs';
import { signToken } from '#system/auth/jwt.mjs';

const home = { revision: 1, lan: ['192.168.8.0/24'], vpn: ['fd42::/64'], excludedPeers: ['192.168.8.1'] };
const networkAccess = { home };
const peer = (remoteAddress, headers = {}) => ({ householdId: 'home', socket: { remoteAddress }, headers });

describe('networkTrustResolver', () => {
  it('classifies direct socket peers only for the verified household', () => {
    const evidence = ip => networkEvidence(peer(ip), networkAccess);
    expect(evidence('::ffff:192.168.8.9')).toEqual(evidence('192.168.8.9'));
    expect(evidence('192.168.8.9')).toEqual({ householdId: 'home', zone: 'lan', revision: 1 });
    expect(evidence('fd42::1').zone).toBe('vpn');
    for (const ip of ['10.0.0.1', '192.168.9.0', 'fd42:0:0:1::', '::ffff:c0a8:801', 'bad']) {
      expect(evidence(ip)).toBeNull();
    }
    expect(networkEvidence({ householdId: 'home', ip: '192.168.8.9' }, networkAccess)).toBeNull();
    expect(networkEvidence({ ...peer('192.168.8.9'), householdId: 'other' }, networkAccess)).toBeNull();
  });

  it.each(['forwarded', 'x-forwarded-for'])('rejects a trusted peer with %s', header => {
    expect(networkEvidence(peer('192.168.8.9', { [header]: '192.168.8.8' }), networkAccess)).toBeNull();
  });

  it.each(['192.168.8.0/33', '192.168.8.0/24x', 'fd42::/129', '192.168.8.1/24', 'fd42::/48', 'fd42::/96'])(
    'rejects invalid or overlapping %s at setup', range => {
      expect(() => networkTrustResolver({ networkAccess: { home: { ...home, lan: [range] } } })).toThrow();
    });

  it.each([false, true])('requires a verified household in observe mode (mapped = %s)', mapped => {
    const req = peer('192.168.8.9', { host: 'room.test' });
    const next = vi.fn();
    householdResolver({
      domainConfig: { domain_mapping: mapped ? { 'room.test': 'home' } : {} },
      householdContext: { resolve: () => 'home', exists: () => true, household: () => ({}) },
    })(req, {}, next);
    expect(req.householdId).toBe('home');
    expect(req.householdBinding.mapped).toBe(mapped);
    networkTrustResolver({ networkAccess })(req, {}, next);
    expect(req.network).toEqual(mapped ? { householdId: 'home', zone: 'lan', revision: 1 } : null);
    expect(req.isLocal).toBe(mapped);
    expect(next).toHaveBeenCalledTimes(2);
  });

  it('preserves the scoped unknown household response', () => {
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    networkTrustResolver({ networkAccess, scopedSessions: { boundFor: () => false } })(peer('192.168.8.9'), res, vi.fn());
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ code: 'unknown_household' });
  });

  it.each([false, true])('checks mapped Admin without liveBrowserAccess (owner signed in = %s)', signedIn => {
    const config = createDefaultAuthenticationConfiguration('secret');
    const req = { ...peer('192.168.8.9'), householdBinding: { designated: true }, path: '/admin/config', method: 'GET' };
    if (signedIn) req.headers.authorization = 'Bearer ' + signToken(
      { sub: 'owner', hid: 'home', roles: ['sysadmin'] }, 'secret', { issuer: config.jwt.issuer, expiresIn: '1h', algorithm: config.jwt.algorithm });
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    const next = vi.fn();
    networkTrustResolver({ networkAccess, householdRoles: { home: ['admin'] } })(req, res, next);
    expect(req.roles).toEqual([]);
    expect(req.network?.zone).toBe('lan');
    tokenResolver({ jwtSecret: 'secret', jwtConfig: config.jwt })(req, res, next);
    const allow = vi.fn();
    permissionGate({ roles: config.roles, appRoutes: config.app_routes })(req, res, allow);
    expect(allow).toHaveBeenCalledTimes(signedIn ? 1 : 0);
    if (!signedIn) expect(res.status).toHaveBeenCalledWith(401);
  });
});
