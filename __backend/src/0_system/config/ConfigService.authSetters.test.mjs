import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { ConfigService } from './ConfigService.mjs';
import { SecretsHandler } from '#system/secrets/SecretsHandler.mjs';
import { YamlSecretsProvider } from '#adapters/secrets/YamlSecretsProvider.mjs';

describe('ConfigService auth setters', () => {
  it('delegate to the secrets handler with (username, service, value) order', () => {
    const handler = {
      setUserAuth: vi.fn(), setHouseholdAuth: vi.fn(), setSystemAuth: vi.fn(), flush: vi.fn(async () => {}),
    };
    const svc = new ConfigService({ system: { defaultHouseholdId: 'default' } }, handler);
    svc.setUserAuth('strava', { refresh: 'r' }, 'alice');
    svc.setHouseholdAuth('plex', { token: 't' }, 'default');
    svc.setSystemAuth('openai', 'api_key', 'k');
    expect(handler.setUserAuth).toHaveBeenCalledWith('alice', 'strava', { refresh: 'r' });
    expect(handler.setHouseholdAuth).toHaveBeenCalledWith('default', 'plex', { token: 't' });
    expect(handler.setSystemAuth).toHaveBeenCalledWith('openai', 'api_key', 'k');
  });

  it('flushSecrets awaits the handler flush', async () => {
    let flushed = false;
    const handler = { flush: vi.fn(async () => { flushed = true; }) };
    const svc = new ConfigService({}, handler);
    await svc.flushSecrets();
    expect(flushed).toBe(true);
  });

  describe('with a real YAML provider', () => {
    let dir;
    beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg-setters-')); });
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    it('a saved token is what the getter returns next', async () => {
      const provider = new YamlSecretsProvider(dir);
      await provider.initialize();
      const svc = new ConfigService({}, new SecretsHandler(provider));
      svc.setUserAuth('strava', { refresh: 'new' }, 'alice');
      expect(svc.getUserAuth('strava', 'alice')).toEqual({ refresh: 'new' });
      expect(fs.existsSync(path.join(dir, 'users/alice/auth/strava.yml'))).toBe(true);
    });
  });
});
