import * as registry from './householdConfig.mjs';

const { HOUSEHOLD_APP_CONFIGS, appConfigRelPath, allAppNames } = registry;

describe('householdConfig registry', () => {
  it('maps an app to its grouped path under the household folder', () => {
    expect(appConfigRelPath('scales')).toBe('hardware/scales');
    expect(appConfigRelPath('lifelog')).toBe('lifelog/config');
    expect(appConfigRelPath('vehicles')).toBe('automotive/vehicles');
    expect(appConfigRelPath('concierge')).toBe('agents/concierge');
  });

  it('returns null for an app it does not know', () => {
    expect(appConfigRelPath('nope')).toBeNull();
  });

  // INVERTED in Phase E. This used to assert legacyAppConfigRelPath('scales')
  // === 'config/scales'. The flat path is gone, and the export with it — an
  // unregistered app must now resolve to NOTHING rather than degrading to a
  // flat file, because degrading is what silently recreated household/config/
  // on the write side. Asserting the export's absence keeps a well-meaning
  // "restore the fallback" from sneaking back in unnoticed.
  it('exposes NO legacy flat-path helper — the registry is the only lookup', () => {
    expect(registry.legacyAppConfigRelPath).toBeUndefined();
    expect(appConfigRelPath('nope')).toBeNull();
  });

  // No registry VALUE may point back into the retired flat directory.
  it('registers no path under the retired config/ directory', () => {
    const flat = Object.entries(HOUSEHOLD_APP_CONFIGS)
      .filter(([, rel]) => rel.startsWith('config/'));
    expect(flat).toEqual([]);
  });

  it('keeps the media domain/surface split honest', () => {
    // `media` is the DOMAIN (plex host, infinity board ids).
    // `media-app` is the SURFACE (browse menu, searchScopes).
    expect(appConfigRelPath('media')).toBe('media/config');
    expect(appConfigRelPath('media-app')).toBe('media/app');
  });

  it('names school explicitly rather than by convention', () => {
    expect(appConfigRelPath('school')).toBe('school/school');
  });

  it('has no duplicate destination paths', () => {
    const paths = Object.values(HOUSEHOLD_APP_CONFIGS);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('lists every registered app', () => {
    expect(allAppNames()).toContain('playback-hub');
    expect(allAppNames().length).toBe(Object.keys(HOUSEHOLD_APP_CONFIGS).length);
  });
});

it('registers work only at its explicit colocated config path',()=>{
 expect(registry.appConfigRelPath('work')).toBe('work/config');
 expect(registry.COLOCATED_ONLY_HOUSEHOLD_APPS).toContain('work');
});

it('registers triage only at its explicit colocated config path',()=>{
 expect(registry.appConfigRelPath('triage')).toBe('triage/config');
 expect(registry.COLOCATED_ONLY_HOUSEHOLD_APPS).toContain('triage');
});

it('registers the supervisor presence list beside the State Gates policy (Admin-editable)', () => {
  expect(registry.appConfigRelPath('supervisor-presence')).toBe('state-gates/supervisor-presence');
});

it('requires an explicit editor decision for each household path', () => {
  const access = registry.HOUSEHOLD_APP_CONFIG_ADMIN_ACCESS;
  expect(Object.isFrozen(access)).toBe(true);
  expect(Object.keys(access).sort()).toEqual(Object.values(HOUSEHOLD_APP_CONFIGS).sort());
  for (const [rel, level] of Object.entries(access)) {
    expect(rel).not.toMatch(/^auth\//);
    expect(['none', 'read', 'write']).toContain(level);
  }
  expect(appConfigRelPath('constructor')).toBeNull();
});

it('offers Config guidance only for exact writable setup file paths', () => {
  for (const extension of ['yml', 'yaml']) {
    expect(registry.canEditSetupFile(`household/school/school.${extension}`)).toBe(true);
    expect(registry.canEditSetupFile(`household/hardware/omr/readers.${extension}`)).toBe(false);
  }
  for (const path of [undefined, 'household/new/app.yml', 'school/school.yml', 'system/config/school.yml',
    'household/school/school.yml.bak', 'household/../household/school/school.yml']) {
    expect(registry.canEditSetupFile(path)).toBe(false);
  }
});
