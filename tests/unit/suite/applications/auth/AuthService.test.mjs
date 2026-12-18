// tests/unit/suite/applications/auth/AuthService.test.mjs
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AuthService } from '#apps/auth/AuthService.mjs';
import { DataServiceAuthAccountRepository } from '#adapters/auth/DataServiceAuthAccountRepository.mjs';
import { NodeAuthenticationPrimitives } from '#adapters/auth/NodeAuthenticationPrimitives.mjs';

describe('AuthService', () => {
  let service;
  let mockDataService;
  let mockConfigService;

  beforeEach(() => {
    mockDataService = {
      user: {
        read: vi.fn().mockReturnValue(null),
        write: vi.fn(),
        resolvePath: vi.fn().mockReturnValue('/data/users/test/auth/login.yml')
      },
      system: {
        read: vi.fn().mockReturnValue(null),
        write: vi.fn()
      },
      household: {
        read: vi.fn().mockReturnValue(null),
        write: vi.fn()
      }
    };
    mockConfigService = {
      getHouseholdUsers: vi.fn().mockReturnValue([]),
      getAllUserProfiles: vi.fn().mockReturnValue(new Map()),
      getDefaultHouseholdId: vi.fn().mockReturnValue('default')
    };

    service = new AuthService({
      accounts: new DataServiceAuthAccountRepository({ dataService: mockDataService, configService: mockConfigService }),
      authentication: new NodeAuthenticationPrimitives(),
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
    });
  });

  describe('needsSetup', () => {
    it('returns true when no users have login.yml', () => {
      mockConfigService.getAllUserProfiles.mockReturnValue(new Map());
      expect(service.needsSetup()).toBe(true);
    });

    it('returns false when a user has a password_hash', () => {
      mockConfigService.getAllUserProfiles.mockReturnValue(
        new Map([['user_1', { username: 'user_1' }]])
      );
      mockDataService.user.read.mockReturnValue({ password_hash: '$2b$12$...' });
      expect(service.needsSetup()).toBe(false);
    });
  });

  describe('setup', () => {
    it('creates user profile, login.yml, household config, and auth config', async () => {
      const result = await service.setup({
        username: 'admin',
        password: 'test-password',
        householdName: 'Test Family'
      });

      // User profile written
      expect(mockDataService.user.write).toHaveBeenCalledWith(
        'profile',
        expect.objectContaining({
          username: 'admin',
          roles: ['sysadmin'],
          type: 'owner',
          household_id: 'default'
        }),
        'admin'
      );

      // Login written with bcrypt hash
      expect(mockDataService.user.write).toHaveBeenCalledWith(
        'account/login',
        expect.objectContaining({
          password_hash: expect.stringMatching(/^\$2[aby]\$/),
          invite_token: null,
          invited_by: null
        }),
        'admin'
      );

      // Household config written
      expect(mockDataService.household.write).toHaveBeenCalledWith(
        'household',
        expect.objectContaining({
          household_id: 'default',
          name: 'Test Family',
          head: 'admin',
          users: ['admin']
        })
      );

      // Auth config written
      expect(mockDataService.system.write).toHaveBeenCalledWith(
        'config/auth',
        expect.objectContaining({
          roles: expect.any(Object),
          jwt: expect.objectContaining({ secret: expect.any(String) })
        })
      );

      expect(result).toHaveProperty('username', 'admin');
      expect(result).toHaveProperty('roles', ['sysadmin']);
      expect(result).toHaveProperty('householdId', 'default');
    });
  });

  describe('ensureAuthenticationConfiguration (boot)', () => {
    it('writes the default role map with a non-empty signing secret when config/auth is missing', () => {
      mockDataService.system.read.mockReturnValue(null);
      service.ensureAuthenticationConfiguration();
      expect(mockDataService.system.write).toHaveBeenCalledTimes(1);
      const [path, written] = mockDataService.system.write.mock.calls[0];
      expect(path).toBe('config/auth');
      expect(written.roles.sysadmin.apps).toEqual(['*']);
      expect(written.app_routes.admin).toContain('admin/*');
      expect(typeof written.jwt.secret).toBe('string');
      expect(written.jwt.secret.length).toBeGreaterThanOrEqual(32);
    });

    it('leaves a complete config/auth untouched', () => {
      const complete = {
        roles: { sysadmin: { apps: ['*'] } },
        network_access: { default: { revision: 2, lan: [], vpn: [], excludedPeers: [], views: [] } },
        app_routes: { admin: ['admin/*'] },
        jwt: { issuer: 'dayside-station', expiry: '10y', algorithm: 'HS256', secret: 'existing-secret' },
      };
      mockDataService.system.read.mockReturnValue(complete);
      service.ensureAuthenticationConfiguration();
      expect(mockDataService.system.write).not.toHaveBeenCalled();
    });

    it('repairs an empty config/auth with the default role map and a new signing secret', () => {
      mockDataService.system.read.mockReturnValue({});
      service.ensureAuthenticationConfiguration();
      expect(mockDataService.system.write).toHaveBeenCalledTimes(1);
      const [path, written] = mockDataService.system.write.mock.calls[0];
      expect(path).toBe('config/auth');
      expect(written.roles.sysadmin.apps).toEqual(['*']);
      expect(written.app_routes.admin).toContain('admin/*');
      expect(written.household_roles).toBeUndefined();
      expect(written.network_access.default.lan).toEqual([]);
      expect(written.jwt.secret.length).toBeGreaterThanOrEqual(32);
      expect(written.jwt.algorithm).toBe('HS256');
    });

    it('adds the missing pieces to a partial config/auth and keeps the authored ones', () => {
      const authored = { roles: { sysadmin: { apps: ['*'] }, custom: { apps: ['x'] } } };
      const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
      service = new AuthService({
        accounts: new DataServiceAuthAccountRepository({ dataService: mockDataService, configService: mockConfigService }),
        authentication: new NodeAuthenticationPrimitives(),
        logger,
      });
      mockDataService.system.read.mockReturnValue(authored);
      service.ensureAuthenticationConfiguration();
      expect(mockDataService.system.write).toHaveBeenCalledTimes(1);
      const [, written] = mockDataService.system.write.mock.calls[0];
      expect(written.roles).toEqual(authored.roles);
      expect(written.app_routes.admin).toContain('admin/*');
      expect(written.household_roles).toBeUndefined();
      expect(written.network_access.default.lan).toEqual([]);
      expect(written.jwt.secret.length).toBeGreaterThanOrEqual(32);
      expect(logger.info).toHaveBeenCalledWith('auth.configuration.repaired', {
        added: ['network_access', 'app_routes', 'jwt'],
      });
    });

    it('generates a signing secret when jwt is present but its secret is empty', () => {
      mockDataService.system.read.mockReturnValue({
        roles: {}, household_roles: {}, app_routes: {}, jwt: { issuer: 'custom-issuer', secret: '' },
      });
      service.ensureAuthenticationConfiguration();
      const [, written] = mockDataService.system.write.mock.calls[0];
      expect(written.jwt.issuer).toBe('custom-issuer');
      expect(written.jwt.secret.length).toBeGreaterThanOrEqual(32);
    });
  });

  describe('setup on a store that already has config/auth', () => {
    it('keeps the signing secret, roles and routes the server booted with', async () => {
      const existing = {
        roles: { sysadmin: { apps: ['*'] }, custom: { apps: ['x'] } },
        app_routes: { admin: ['admin/*'], x: ['x/*'] },
        jwt: { issuer: 'dayside-station', expiry: '10y', algorithm: 'HS256', secret: 'boot-secret' },
      };
      mockDataService.system.read.mockImplementation((path) => (path === 'config/auth' ? existing : null));
      await service.setup({ username: 'admin', password: 'test-password', householdName: 'Test' });
      const authWrites = mockDataService.system.write.mock.calls.filter(([path]) => path === 'config/auth');
      for (const [, written] of authWrites) {
        expect(written.jwt.secret).toBe('boot-secret');
        expect(written.roles).toEqual(existing.roles);
        expect(written.app_routes).toEqual(existing.app_routes);
      }
    });
  });

  describe('setup on a store with a partial config/auth', () => {
    it('writes a complete configuration with a signing secret', async () => {
      const partial = { roles: { sysadmin: { apps: ['*'] }, custom: { apps: ['x'] } } };
      mockDataService.system.read.mockImplementation((path) => (path === 'config/auth' ? partial : null));
      await service.setup({ username: 'admin', password: 'test-password', householdName: 'Test' });
      const authWrites = mockDataService.system.write.mock.calls.filter(([path]) => path === 'config/auth');
      expect(authWrites).toHaveLength(1);
      const [, written] = authWrites[0];
      expect(written.roles).toEqual(partial.roles);
      expect(written.app_routes.admin).toContain('admin/*');
      expect(written.jwt.secret.length).toBeGreaterThanOrEqual(32);
    });
  });

  describe('claim on a store that already has config/auth', () => {
    it('keeps the signing secret the server booted with', async () => {
      const existing = { roles: {}, jwt: { secret: 'boot-secret' } };
      mockDataService.system.read.mockImplementation((path) => (path === 'config/auth' ? existing : null));
      mockConfigService.getAllUserProfiles.mockReturnValue(new Map([['user_1', { username: 'user_1', household_id: 'default', roles: ['sysadmin'] }]]));
      mockDataService.user.read.mockImplementation((path, username) => (
        path === 'profile' && username === 'user_1' ? { username: 'user_1', household_id: 'default', roles: ['sysadmin'] } : null
      ));
      const result = await service.claim('user_1', 'pw');
      expect(result).toHaveProperty('username', 'user_1');
      const authWrites = mockDataService.system.write.mock.calls.filter(([path]) => path === 'config/auth');
      expect(authWrites).toHaveLength(0);
    });
  });

  describe('login', () => {
    it('returns user data when credentials are valid', async () => {
      // Pre-hash a known password
      const bcrypt = await import('bcrypt');
      const hash = await bcrypt.default.hash('correct-password', 4);

      mockDataService.user.read
        .mockReturnValueOnce({ username: 'user_1', household_id: 'default', roles: ['sysadmin'] }) // profile
        .mockReturnValueOnce({ password_hash: hash }); // login

      const result = await service.login('user_1', 'correct-password');
      expect(result).toHaveProperty('username', 'user_1');
      expect(result).toHaveProperty('roles', ['sysadmin']);
    });

    it('returns null for wrong password', async () => {
      const bcrypt = await import('bcrypt');
      const hash = await bcrypt.default.hash('correct-password', 4);

      mockDataService.user.read
        .mockReturnValueOnce({ username: 'user_1', household_id: 'default', roles: ['sysadmin'] })
        .mockReturnValueOnce({ password_hash: hash });

      const result = await service.login('user_1', 'wrong-password');
      expect(result).toBeNull();
    });

    it('returns null for nonexistent user', async () => {
      mockDataService.user.read.mockReturnValue(null);
      const result = await service.login('nobody', 'password');
      expect(result).toBeNull();
    });
  });

  describe('generateInvite', () => {
    it('generates a token and writes login.yml', async () => {
      mockDataService.user.read.mockReturnValue({ username: 'user_9' });
      const result = await service.generateInvite('user_9', 'user_1');
      expect(result).toHaveProperty('token');
      expect(result.token).toHaveLength(64);
      expect(mockDataService.user.write).toHaveBeenCalledWith(
        'account/login',
        expect.objectContaining({
          invite_token: result.token,
          invited_by: 'user_1'
        }),
        'user_9'
      );
    });

    it('throws if user profile does not exist', async () => {
      mockDataService.user.read.mockReturnValue(null);
      await expect(service.generateInvite('nobody', 'user_1'))
        .rejects.toThrow();
    });
  });

  describe('acceptInvite', () => {
    it('sets password and clears invite token', async () => {
      // We need to mock the token lookup — implementation will scan users
      mockConfigService.getAllUserProfiles.mockReturnValue(
        new Map([['user_9', { username: 'user_9', household_id: 'default', roles: ['member'] }]])
      );
      // When scanning, read login.yml for user_9
      mockDataService.user.read.mockImplementation((path, username) => {
        if (path === 'account/login' && username === 'user_9') {
          return { invite_token: 'abc123', password_hash: null, invited_by: 'user_1' };
        }
        if (path === 'profile' && username === 'user_9') {
          return { username: 'user_9', household_id: 'default', roles: ['member'], display_name: 'Liz' };
        }
        return null;
      });

      const result = await service.acceptInvite('abc123', {
        password: 'new-password',
        displayName: 'User_9'
      });

      expect(result).toHaveProperty('username', 'user_9');
      expect(mockDataService.user.write).toHaveBeenCalledWith(
        'account/login',
        expect.objectContaining({
          password_hash: expect.stringMatching(/^\$2[aby]\$/),
          invite_token: null
        }),
        'user_9'
      );
    });
  });
});
