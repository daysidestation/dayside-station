// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import yaml from 'js-yaml';
import { AuthService } from '#apps/auth/AuthService.mjs';
import { createDefaultAuthenticationConfiguration } from '#apps/auth/defaultAuthenticationConfiguration.mjs';
import { DataServiceAuthAccountRepository } from './DataServiceAuthAccountRepository.mjs';
import { getLinkStatsIfPresent } from '#system/utils/FileIO.mjs';

vi.mock('#system/utils/FileIO.mjs', () => ({ getLinkStatsIfPresent: vi.fn(), getFileStats: vi.fn() }));

// One in-memory document. Undefined means no file. The ordinary DataService
// read masks errors while the strict entry preserves both absence and failure.
const generated = 'fixture-only';
let text, system, accounts, service, logger, authentication;
beforeEach(() => {
  text = undefined;
  getLinkStatsIfPresent.mockReset().mockReturnValue(null);
  const entry = () => text === undefined ? { found: false, value: null } : { found: true, value: yaml.load(text) };
  system = {
    resolvePath: vi.fn(relative => 'memory/' + (relative.endsWith('.yaml') ? relative : relative + '.yml')),
    read: vi.fn(() => { try { return entry().value ?? null; } catch { return null; } }),
    readStrictEntry: vi.fn(entry),
    write: vi.fn((_path, data) => { text = yaml.dump(data); return true; }),
  };
  accounts = new DataServiceAuthAccountRepository({ dataService: { system }, configService: {} });
  authentication = {
    createJwtSecret: vi.fn(() => generated), verifySecret: vi.fn(), hashSecret: vi.fn(), createInviteToken: vi.fn(),
  };
  logger = { info: vi.fn(), error: vi.fn() };
  service = new AuthService({ accounts, authentication, logger });
});

describe('configuration preservation at startup', () => {
  it('creates unchanged defaults once on a fresh installation', () => {
    service.ensureAuthenticationConfiguration();
    service.ensureAuthenticationConfiguration();
    expect(system.write).toHaveBeenCalledExactlyOnceWith('config/auth', createDefaultAuthenticationConfiguration(generated));
    expect(authentication.createJwtSecret).toHaveBeenCalledTimes(1);
    expect(system.readStrictEntry).toHaveBeenCalledWith('config/auth');
  });

  it('fills missing blocks without changing authored settings and leaves a complete file alone', () => {
    const authored = { roles: { sample: { apps: [] } }, jwt: { secret: 'invented', extra: 'keep' }, extension: { flag: false } };
    text = yaml.dump(authored);
    service.ensureAuthenticationConfiguration();
    const defaults = createDefaultAuthenticationConfiguration('');
    expect(yaml.load(text)).toEqual({ ...authored, household_roles: defaults.household_roles, app_routes: defaults.app_routes });
    const complete = text;
    service.ensureAuthenticationConfiguration();
    expect(system.write).toHaveBeenCalledTimes(1);
    expect(text).toBe(complete);
    expect(authentication.createJwtSecret).not.toHaveBeenCalled();
  });

  it('retains default completion for an explicit mapping with missing settings', () => {
    for (const source of ['{}', 'jwt: {issuer: custom, secret: ""}']) {
      text = source;
      service.ensureAuthenticationConfiguration();
      expect(yaml.load(text).jwt.secret).toBe(generated);
    }
    expect(yaml.load(text).jwt.issuer).toBe('custom');
  });

  it('adopts a competing installation without using a locally generated replacement', () => {
    const installed = createDefaultAuthenticationConfiguration('other-fixture');
    system.readStrictEntry.mockImplementationOnce(() => {
      text = yaml.dump(installed);
      return { found: false, value: null };
    });
    expect(service.ensureAuthenticationConfiguration()).toEqual(installed);
    expect(system.write).not.toHaveBeenCalled();
    expect(logger.info).not.toHaveBeenCalled();
  });

  it('refuses a stale repair when authored settings change after the boot read', () => {
    const installed = createDefaultAuthenticationConfiguration('other-fixture');
    text = yaml.dump(installed);
    system.readStrictEntry.mockReturnValueOnce({ found: true, value: {} });
    expect(() => service.ensureAuthenticationConfiguration()).toThrow(expect.objectContaining({ code: 'store_unreadable' }));
    expect(system.write).not.toHaveBeenCalled();
    expect(yaml.load(text)).toEqual(installed);
    expect(logger.info).not.toHaveBeenCalled();
  });

  it('refuses to boot if the settings observed after a reported write differ from what was saved', () => {
    system.write.mockImplementationOnce(() => {
      text = yaml.dump(createDefaultAuthenticationConfiguration('other-fixture'));
      return true;
    });
    expect(() => service.ensureAuthenticationConfiguration()).toThrow(expect.objectContaining({ code: 'store_unreadable' }));
    expect(logger.info).not.toHaveBeenCalled();
  });

  it('does not infer absence from an adapter missing strict reads', () => {
    delete system.readStrictEntry;
    expect(() => service.ensureAuthenticationConfiguration()).toThrow(expect.objectContaining({ code: 'store_unreadable' }));
    expect(system.read).not.toHaveBeenCalled();
    expect(system.write).not.toHaveBeenCalled();
  });

  it.each([
    [undefined, 'ensureAuthenticationConfiguration', undefined],
    ['{}', 'saveAuthenticationConfiguration', undefined],
    ['{}', 'saveAuthenticationConfiguration', { jwt: { secret: 'fixture' } }],
  ])('stops startup when the repository returns no verified settings for %j from %s (%j)', (source, operation, result) => {
    text = source;
    vi.spyOn(accounts, operation).mockReturnValue(result);
    expect(() => service.ensureAuthenticationConfiguration()).toThrow(expect.objectContaining({ code: 'store_unreadable' }));
    expect(logger.info).not.toHaveBeenCalled();
    expect(system.write).not.toHaveBeenCalled();
  });

  it('stops creation and repair on invalid existing settings and preserves the source', () => {
    for (const source of ['private-fixture: [', '', '# blank', 'null', 'false', '0', 'text', '2026-01-01', '[]',
      'roles: []', 'household_roles: wrong', 'app_routes: false', 'jwt: []', 'jwt: {secret: false}']) {
      text = source;
      expect(() => service.ensureAuthenticationConfiguration(), source).toThrow(expect.objectContaining({ code: 'store_unreadable' }));
      expect(() => accounts.ensureAuthenticationConfiguration({}), source).toThrow();
      expect(() => accounts.saveAuthenticationConfiguration({}), source).toThrow();
      expect(text).toBe(source);
    }
    expect(system.write).not.toHaveBeenCalled();
    expect(authentication.createJwtSecret).not.toHaveBeenCalled();
    expect(logger.info).not.toHaveBeenCalled();
  });

  it('reports inaccessible settings without echoing private diagnostics or logging success', () => {
    system.readStrictEntry.mockImplementation(() => { throw Object.assign(new Error('private-fixture'), { code: 'EACCES' }); });
    expect(() => service.ensureAuthenticationConfiguration()).toThrow(expect.objectContaining({
      code: 'store_unreadable', message: expect.not.stringContaining('private-fixture'),
    }));
    expect(system.write).not.toHaveBeenCalled();
    expect(authentication.createJwtSecret).not.toHaveBeenCalled();
    expect(logger.info).not.toHaveBeenCalled();
  });

  it('rejects ambiguous absence and a dangling file link', () => {
    system.readStrictEntry.mockReturnValueOnce({}).mockReturnValueOnce({ found: false, value: {} });
    for (let attempt = 0; attempt < 2; attempt++) expect(() => service.ensureAuthenticationConfiguration()).toThrow();
    system.readStrictEntry.mockImplementationOnce(() => {
      throw Object.assign(new Error('missing target'), { code: 'YAML_DANGLING_LINK' });
    });
    expect(() => service.ensureAuthenticationConfiguration()).toThrow(expect.objectContaining({ code: 'store_unreadable' }));
    expect(system.write).not.toHaveBeenCalled();
  });

  it.each([undefined, '{}'])('does not report a failed creation or repair as successful for %j', source => {
    text = source;
    system.write.mockReturnValueOnce(false).mockImplementationOnce(() => { throw new Error('private-fixture'); });
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(() => service.ensureAuthenticationConfiguration()).toThrow(expect.objectContaining({
        code: 'store_unreadable', message: expect.not.stringContaining('private-fixture'),
      }));
      expect(text).toBe(source);
      expect(logger.info).not.toHaveBeenCalled();
    }
  });
});
