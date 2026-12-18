import { describe, it, expect } from 'vitest';
import { createDefaultAuthenticationConfiguration, withStateGatesAuthenticationConfiguration, withLocationAuthenticationConfiguration, LOCATION_DEVICE_ROUTES, withDeviceTrustAuthenticationConfiguration, DEVICE_TRUST_DEVICE_ROUTES, withApprovalsAuthenticationConfiguration } from '#apps/auth/defaultAuthenticationConfiguration.mjs';

describe('createDefaultAuthenticationConfiguration', () => {
  it('defines the default application access policy with room sharing disabled', () => {
    const config = createDefaultAuthenticationConfiguration('test-secret');

    expect(config.roles.sysadmin.apps).toEqual(['*']);
    expect(config.roles.kiosk.apps).toContain('tv');
    expect(config.household_roles).toBeUndefined();
    expect(config.network_access.default).toEqual({ revision: 1, lan: [], vpn: [], excludedPeers: [], views: [] });
    expect(config.jwt).toEqual({
      issuer: 'dayside-station',
      expiry: '10y',
      algorithm: 'HS256',
      secret: 'test-secret',
    });
  });

  it('protects state-gate and entitlement routes for existing configurations', () => {
    const config = withStateGatesAuthenticationConfiguration({
      roles: { parent: { apps: ['fitness'] }, sysadmin: { apps: ['*'] } },
      app_routes: { fitness: ['fitness/*'] },
    });
    expect(config.roles.parent.apps).toEqual(['fitness', 'state-gates']);
    expect(config.roles.sysadmin.apps).toEqual(['*']);
    expect(config.app_routes['state-gates']).toEqual(['state-gates/*', 'entitlements/*']);
  });

  it('protects location routes for existing configurations', () => {
    const config = withLocationAuthenticationConfiguration(withStateGatesAuthenticationConfiguration({
      roles: { parent: { apps: ['fitness'] }, kiosk: { apps: ['tv'] }, guest: { apps: [] } },
      app_routes: { fitness: ['fitness/*'] },
    }));
    expect(config.roles.parent.apps).toEqual(['fitness', 'state-gates', 'location']);
    expect(config.roles.kiosk.apps).toEqual(['tv', 'state-gates', 'location']);
    expect(config.roles.guest.apps).toEqual([]);
    expect(config.app_routes.location).toEqual(['location/*']);
    expect(config.app_routes['state-gates']).toEqual(['state-gates/*', 'entitlements/*']);
  });

  it('lists the location phone routes as device-credential routes, keeping any already authored', () => {
    const config = withLocationAuthenticationConfiguration({ device_routes: ['GET other/thing'] });
    expect(config.device_routes).toEqual(['GET other/thing', ...LOCATION_DEVICE_ROUTES]);
    expect(LOCATION_DEVICE_ROUTES).toContain('POST location/points');
    expect(withLocationAuthenticationConfiguration(config).device_routes).toEqual(config.device_routes);
  });

  it('maps device-trust to admins only, keeping the location device routes beside its own', () => {
    const config = withDeviceTrustAuthenticationConfiguration(withLocationAuthenticationConfiguration({
      roles: { admin: { apps: ['admin'] }, parent: { apps: ['fitness'] }, kiosk: { apps: ['tv'] } },
    }));
    expect(config.roles.admin.apps).toContain('device-trust');
    expect(config.roles.parent.apps).not.toContain('device-trust');
    expect(config.roles.kiosk.apps).not.toContain('device-trust');
    expect(config.app_routes['device-trust']).toEqual(['device-trust/*']);
    expect(config.device_routes).toEqual([...LOCATION_DEVICE_ROUTES, ...DEVICE_TRUST_DEVICE_ROUTES]);
    expect(DEVICE_TRUST_DEVICE_ROUTES).toContain('POST device-trust/devices/*/keys');
  });

  it('maps approvals for the household roles, kiosks included', () => {
    const config = withApprovalsAuthenticationConfiguration({
      roles: { admin: { apps: ['admin'] }, parent: { apps: ['fitness'] }, kiosk: { apps: ['tv'] } },
    });
    expect(config.roles.kiosk.apps).toContain('approvals');
    expect(config.roles.parent.apps).toContain('approvals');
    expect(config.app_routes.approvals).toEqual(['approvals/*']);
  });
});

describe('withHomeAssistantBridgeAuthenticationConfiguration', () => {
  it('maps only the admin sub-tree, to admins, and adds no device routes', async () => {
    const { withHomeAssistantBridgeAuthenticationConfiguration } = await import('#apps/auth/defaultAuthenticationConfiguration.mjs');
    const config = withHomeAssistantBridgeAuthenticationConfiguration({
      roles: { admin: { apps: ['admin'] }, parent: { apps: ['fitness'] }, kiosk: { apps: ['tv'] } },
      device_routes: ['GET other/thing'],
    });
    expect(config.app_routes['home-assistant']).toEqual(['home-assistant/admin/*']);
    expect(config.roles.admin.apps).toContain('home-assistant');
    expect(config.roles.parent.apps).not.toContain('home-assistant');
    expect(config.roles.kiosk.apps).not.toContain('home-assistant');
    expect(config.device_routes).toEqual(['GET other/thing']);
  });
});
