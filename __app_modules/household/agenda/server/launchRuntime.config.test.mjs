/**
 * Where launch records live (Phase 9, owner decision 9): the container temp dir, named by config
 * through the path resolver, never by a literal in code.
 */
import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAgendaLaunchRepository } from './composition.mjs';
import { loadConfig } from '../../../../__backend/src/0_system/config/configLoader.mjs';
import { ConfigService } from '../../../../__backend/src/0_system/config/ConfigService.mjs';
import { MemoryLaunchRepository } from '../../../../__capabilities/content-catalog/server/participant-launch.mjs';
import { RuntimeLaunchRepository } from '../../../../__capabilities/content-catalog/server/adapters/persistence/RuntimeLaunchRepository.mjs';

const HOUR = 60 * 60 * 1000;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

function configWith(settings, base = '/runtime-cache') {
  return {
    getDefaultHouseholdId: () => 'home',
    getHouseholdAppConfig: (id, app) => (app === 'agenda' ? settings : null),
    getRuntimeCachePath: (relative, id) => path.join(base, id, relative),
  };
}

describe('the launch runtime root', () => {
  it('the root comes from config', () => {
    const named = createAgendaLaunchRepository({ configService: configWith({ launch_runtime_dir: 'launches/agenda', launch_retention_min_hours: 48 }) });
    expect(named.repository).toBeInstanceOf(RuntimeLaunchRepository);
    expect(named.root).toBe(path.join('/runtime-cache', 'home', 'launches/agenda'));
    expect(named.retentionMinimumMs).toBe(48 * HOUR);
    const defaulted = createAgendaLaunchRepository({ configService: configWith({}) });
    expect(defaulted.root).toBe(path.join('/runtime-cache', 'home', 'agenda-launches'));
    expect(defaulted.retentionMinimumMs).toBe(7 * 24 * HOUR);
  });

  it('defaults under the machine temp dir through the real config service', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'agenda-launch-config-'));
    try {
      const household = path.join(root, 'household');
      mkdirSync(path.join(household, 'agendas'), { recursive: true });
      writeFileSync(path.join(household, 'household.yml'), 'name: Home\n');
      writeFileSync(path.join(household, 'agendas', 'config.yml'), 'enabled: true\n');
      const configService = new ConfigService(loadConfig(root));
      const { root: launches } = createAgendaLaunchRepository({ configService });
      expect(launches.startsWith(tmpdir())).toBe(true);
      expect(launches.endsWith('agenda-launches')).toBe(true);
      expect(launches.startsWith(root)).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('refuses a folder that is absolute or climbs out, and keeps the default', () => {
    for (const value of ['/elsewhere', '../escape', 'a/../../b', 7]) {
      const warned = [];
      const made = createAgendaLaunchRepository({ configService: configWith({ launch_runtime_dir: value }), logger: { warn: (event) => warned.push(event) } });
      expect(made.root).toBe(path.join('/runtime-cache', 'home', 'agenda-launches'));
      expect(warned).toEqual(['agenda.launch.runtime_dir_refused']);
    }
  });

  it('a config with no runtime cache path keeps launches in memory, and says so', () => {
    const warned = [];
    const made = createAgendaLaunchRepository({ configService: { getDefaultHouseholdId: () => 'home' }, logger: { warn: (event) => warned.push(event) } });
    expect(made.repository).toBeInstanceOf(MemoryLaunchRepository);
    expect(warned).toEqual(['agenda.launch.runtime_dir_unavailable']);
  });

  it('no launch code names a temp directory literally', () => {
    const roots = [
      '__capabilities/content-catalog/server/application/participants',
      '__capabilities/content-catalog/server/domain/launch',
      '__capabilities/content-catalog/server/adapters/persistence/RuntimeLaunchRepository.mjs',
      '__app_modules/household/agenda/server/composition.mjs',
      '__app_modules/household/agenda/server/adapters/launchActivity',
      '__backend/src/5_composition/participants/installedRuntime.mjs',
    ];
    const files = [];
    const walk = (entry) => {
      const full = path.join(repoRoot, entry);
      if (statSync(full).isDirectory()) { for (const name of readdirSync(full)) walk(path.join(entry, name)); return; }
      if (/\.m?js$/.test(entry) && !/\.test\.m?js$/.test(entry)) files.push(entry);
    };
    roots.forEach(walk);
    expect(files.length).toBeGreaterThan(5);
    const offenders = files.filter((file) => /['"`]\/(?:var\/)?tmp\b/.test(readFileSync(path.join(repoRoot, file), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
