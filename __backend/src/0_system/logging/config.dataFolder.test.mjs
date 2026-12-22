import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadLoggingConfig, resetLoggingConfig, resolveLoggerLevel } from './config.mjs';

let root;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'logging-config-')); resetLoggingConfig(); });
afterEach(() => { resetLoggingConfig(); vi.unstubAllEnvs(); rmSync(root, { recursive: true, force: true }); });

it('uses the levels a household wrote in its own data folder', () => {
  mkdirSync(join(root, 'system/config'), { recursive: true });
  writeFileSync(join(root, 'system/config/logging.yml'), 'defaultLevel: error\nloggers:\n  websocket: warn\n');
  const config = loadLoggingConfig(join(root, 'system'));
  expect(config.defaultLevel).toBe('error');
  expect(resolveLoggerLevel('websocket', config)).toBe('warn');
  // Later callers name no folder and get the same settings.
  expect(loadLoggingConfig()).toBe(config);
});

it('falls back to a default level when the household has no logging file', () => {
  vi.stubEnv('NODE_ENV', 'production');
  expect(loadLoggingConfig(join(root, 'system')).defaultLevel).toBe('info');
});

it('is started with the data folder, not the code folder', () => {
  const source = readFileSync(new URL('../../5_composition/serverMain.mjs', import.meta.url), 'utf8');
  expect(source).toContain('loadLoggingConfig(path.dirname(configDir))');
});
