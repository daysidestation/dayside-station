import { APP_CONFIGS, EDITABLE_CONFIG_FILES, READABLE_CONFIG_FILES } from '#adapters/persistence/yaml/YamlAdminConfigStore.mjs';
import { HOUSEHOLD_APP_CONFIGS, HOUSEHOLD_APP_CONFIG_ADMIN_ACCESS as access } from '#shared/contracts/householdConfig.mjs';

describe('admin YAML browser allowlist', () => {
  it('limits read and write to the separately approved file addresses', () => {
    const approved = mode => Object.values(HOUSEHOLD_APP_CONFIGS)
      .filter(rel => access[rel] === 'write' || (mode === 'read' && access[rel] === 'read'))
      .flatMap(rel => ['household/'+rel+'.yml', 'household/'+rel+'.yaml']);
    const extra = ['household/integrations.yml','household/media/content-prefixes.yml','household/triggers/bindings/keyboard.yml'];
    expect(EDITABLE_CONFIG_FILES).toEqual([...approved('write'), ...extra]);
    expect(READABLE_CONFIG_FILES).toEqual([...approved('read'), ...extra]);
    expect(Object.keys(APP_CONFIGS)).toHaveLength(9);
    for (const path of Object.values(APP_CONFIGS)) expect(EDITABLE_CONFIG_FILES).toContain(path);
  });

  it('still allows the root-level files that are not app configs', () => {
    expect(EDITABLE_CONFIG_FILES).toContain('household/integrations.yml');
  });

  it('keeps the Office Keypad bindings editable after they leave the app registry', () => {
    expect(EDITABLE_CONFIG_FILES).toContain('household/triggers/bindings/keyboard.yml');
  });

  it('never grants a whole domain directory (would expose log trees)', () => {
    for (const entry of EDITABLE_CONFIG_FILES) expect(entry).toMatch(/\.ya?ml$/);
  });

  it('has no duplicate entries — a collision between derived and hand-added', () => {
    expect(EDITABLE_CONFIG_FILES.length).toBe(new Set(EDITABLE_CONFIG_FILES).size);
  });

  it('never grants anything under a masked auth directory', () => {
    const masked = EDITABLE_CONFIG_FILES.filter(
      (f) => f.startsWith('household/auth/') || f.startsWith('system/auth/')
    );
    expect(masked).toEqual([]);
  });

  it('holds no entry that could escape the data root', () => {
    const escaping = EDITABLE_CONFIG_FILES.filter(
      (f) => f.includes('..') || f.startsWith('/') || f.includes('\\')
    );
    expect(escaping).toEqual([]);
  });
});
