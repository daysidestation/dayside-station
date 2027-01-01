import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ConfigService, ConfigValidationError, loadConfig, validateConfig } from '#system/config/index.mjs';
import { YamlAdminConfigStore } from '#adapters/persistence/yaml/YamlAdminConfigStore.mjs';
import { YamlConfigFileService } from '#apps/admin/YamlConfigFileService.mjs';
import { createRelayInputPolicy, readRelayInputConfig } from '#composition/modules/relayInputs.mjs';
import { AppsConfigService } from '#apps/admin/AppsConfigService.mjs';
import { createAdminConfigRouter } from '#api/v1/routers/admin/config.mjs';
import { backendArea } from './backendContractFixture.mjs';
import { validateApiPayload } from '#composition/access/openApiValidation.mjs';

let root;
const fitness = 'household/fitness/config.yml';
function put(name, text) {
  const file = join(root, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}
function boot() {
  const configService = new ConfigService(validateConfig(loadConfig(root), root));
  const configStore = new YamlAdminConfigStore({ dataRoot: root, configService });
  return {
    config: configService,
    files: new YamlConfigFileService({ configStore, logger: {} }),
    apps: new AppsConfigService({ configStore, logger: {} }),
  };
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'app-settings-'));
  put('users/member/profile.yml', '{}');
  put('household/household.yml', 'head: member\nusers: [member]');
  put('household/apps/fitness.yml', 'old: true');
  put('household/apps/triage.yml', 'old: true');
  put('household/piano/config.yml', 'extension: preserved');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('uses legacy settings only on genuine absence and respects colocated-only owners', () => {
  const { config, files } = boot();
  expect(config.getHouseholdAppConfig(null, 'fitness')).toEqual({ old: true });
  expect(config.getHouseholdAppConfig(null, 'triage')).toBeNull();
  expect(files.listFiles().warnings).toEqual([]);
});

it.each([
  ['private-value: [', 'config.yaml.invalid', '$'],
  ['', 'config.shape.invalid', '$'],
  ['null', 'config.shape.invalid', '$'],
  ['false', 'config.shape.invalid', '$'],
  ['[]', 'config.shape.invalid', '$'],
  ['2026-01-01', 'config.shape.invalid', '$'],
  ['!!binary YWJj', 'config.shape.invalid', '$'],
  ['users: 2026-01-01', 'config.shape.invalid', 'users'],
  ['selectors: {private-value: true}', 'config.shape.invalid', 'selectors'],
])('isolates invalid Fitness settings (%j) without overwriting or exposing input', (source, code, key) => {
  put(fitness, source);
  const file = join(root, fitness);
  const before = statSync(file);
  const { config, files } = boot();
  expect(config.getHouseholdAppConfig(null, 'fitness')).toBeNull();
  expect(config.getHouseholdAppConfig(null, 'piano')).toEqual({ extension: 'preserved' });
  const { warnings } = files.listFiles();
  expect(warnings).toEqual([expect.objectContaining({ path: fitness, app: 'fitness', code, key, remedy: expect.any(String) })]);
  expect(JSON.stringify(warnings)).not.toContain('private-value');
  expect(JSON.stringify(warnings)).not.toContain(root);
  expect(readFileSync(file, 'utf8')).toBe(source);
  expect(statSync(file).mtimeMs).toBe(before.mtimeMs);
});

it('distinguishes a broken parent path from an absent registered file', () => {
  put('household/fitness', 'not a directory');
  const { config, files } = boot();
  expect(config.getHouseholdAppConfig(null, 'fitness')).toBeNull();
  expect(files.listFiles().warnings).toMatchObject([{ path: fitness, code: 'config.read.failed' }]);
});

it('refreshes diagnostics, clears stale policy, and accepts repaired references on reload', () => {
  const path = 'household/fitness/config.yaml';
  put(path, 'selectors: []');
  const { config, files } = boot();
  put(path, 'private-value: [');
  for (let i = 0; i < 2; i++) {
    expect(() => config.reloadHouseholdAppConfig(null, 'fitness')).toThrow(/config.yaml.invalid/);
  }
  expect(config.getHouseholdAppConfig(null, 'fitness')).toBeNull();
  expect(config.getHouseholdAppNames(null)).toContain('fitness');
  expect(files.listFiles().warnings).toMatchObject([{ path, line: expect.any(Number) }]);

  const raw = 'users: { $ref: roster.yml }\nextension: preserved';
  put(path, raw);
  put('household/fitness/roster.yml', 'primary: [member]');
  expect(config.reloadHouseholdAppConfig(null, 'fitness')).toEqual({ users: { primary: ['member'] }, extension: 'preserved' });
  expect(files.listFiles().warnings).toEqual([]);
  expect(files.readFile(path).raw).toBe(raw);
});

it('reports broken references without returning targets or changing sibling settings', () => {
  put(fitness, 'policy: { $ref: private-name.yml }\nextension: preserved');
  const { config, files } = boot();
  expect(config.getHouseholdAppConfig(null, 'fitness')).toEqual({ policy: null, extension: 'preserved' });
  const { warnings } = files.listFiles();
  expect(warnings).toMatchObject([{ path: fitness, key: '$ref', code: 'config.ref.unreadable' }]);
  expect(JSON.stringify(warnings)).not.toContain('private-name');
  expect(() => files.readFile('household/fitness/private-name.yml')).toThrow();
});

it('keeps warnings scoped to one household without granting access to named paths', () => {
  put('household-other/household.yml', 'head: member\nusers: [member]');
  put('household-other/fitness/config.yml', 'users: broken');
  const { config, files } = boot();
  expect(config.getHouseholdAppConfig(null, 'fitness')).toEqual({ old: true });
  expect(config.getHouseholdAppConfig('other', 'fitness')).toBeNull();
  expect(files.listFiles().files.some(row => row.path.startsWith('household-other/'))).toBe(false);
  expect(() => files.readFile('household-other/fitness/config.yml')).toThrow();
  expect(() => files.writeFile('household-other/fitness/config.yml', { raw: '{}', expectedRevision: null })).toThrow();
  expect(files.listFiles().warnings).toMatchObject([{ app: 'fitness', key: 'users' }]);
  expect(JSON.stringify(files.listFiles().warnings)).not.toContain('household-other');
  expect(config.getSafeConfig()).not.toHaveProperty('configWarnings');
});

it.each(['yml', 'yaml'])('keeps OMR settings out of the file API even for the installation owner (.%s)', async ext => {
  const omr = `household/hardware/omr/readers.${ext}`;
  const scales = 'household/hardware/scales.yml';
  const original = 'relay_input: false\n';
  put(omr, original);
  put(scales, original);
  const { files, config } = boot();
  expect(readRelayInputConfig(config, null, 'omr-readers')).toMatchObject({ relay_input: false });

  const base = '/api/v1/admin/config/files';
  const { as, grant } = await backendArea({ paths: [base], count: 5, mount(app) {
    app.use('/api/v1/admin/config', createAdminConfigRouter({ yamlConfigFileService: files, logger: {} }));
  } });
  grant('installation.config.read', 'owner');
  grant('installation.config.write', 'owner');
  const owner = as('owner');
  const listed = await owner.get(base).expect(200);
  const paths = listed.body.files.map(row => row.path);
  expect(paths).toContain(scales);
  expect(paths).not.toContain(omr);
  const denied = await owner.get(base + '/' + omr).expect(403);
  expect(denied.text).not.toContain('relay_input');

  // The two files have identical bytes, so this revision is current for both.
  const { body } = await owner.get(base + '/' + scales).expect(200);
  expect(body.raw).toBe(original);
  const edit = { expectedRevision: body.revision, raw: 'relay_input: true\n' };
  await owner.put(base + '/' + omr).send(edit).expect(403);
  await owner.put(base + '/' + scales).send(edit).expect(200);
  expect(readFileSync(join(root, omr), 'utf8')).toBe(original);
  expect(readFileSync(join(root, scales), 'utf8')).toBe(edit.raw);
});

it('reports an opt-in typo on the existing protected Admin list contract', async () => {
  put('household/agendas/config.yml', 'enabled: "false"');
  const { files, config } = boot();
  const report = files.listFiles();
  expect(config.getHouseholdAppConfig(null, 'agenda')).toBeNull();
  expect(report.warnings).toMatchObject([{ path: 'household/agendas/config.yml', key: 'enabled', remedy: expect.stringMatching(/boolean/i) }]);
  // Compile the real router and its owner declarations without listening.
  const path = '/api/v1/admin/config/files';
  const { compiled } = await backendArea({ paths: [path], count: 5, mount(app) {
    app.use('/api/v1/admin/config', createAdminConfigRouter({ yamlConfigFileService: files, logger: {} }));
  } });
  expect(compiled.operations.find(row => row.operationId === 'config.files.list.get').action).toBe('installation.config.read');
  const schema = compiled.openApi.paths[path].get.responses['200'].content['application/json'].schema;
  expect(validateApiPayload(schema, report, compiled.openApi)).toEqual([]);
  expect(validateApiPayload(schema, { ...report, warnings: [{}] }, compiled.openApi)).not.toEqual([]);
});

it('refuses invalid app saves on either editor before replacing the current document', () => {
  const original = 'extension: keep\nusers: { $ref: roster.yml }';
  put(fitness, original);
  put('household/fitness/roster.yml', 'primary: [member]');
  const { files, apps } = boot();
  const expectedRevision = files.readFile(fitness).revision;
  expect(() => files.writeFile(fitness, { raw: '2026-01-01', expectedRevision })).toThrow();
  expect(() => apps.writeAppConfig('fitness', { parsed: { selectors: {} }, expectedRevision })).toThrow();
  expect(readFileSync(join(root, fitness), 'utf8')).toBe(original);
});

it('refuses invalid core documents before falling back to an older household or defaults', () => {
  put('household/config/household.yml', 'head: member\nusers: [member]');
  put('household/household.yml', 'head: [');
  expect(boot).toThrow(ConfigValidationError);
  put('household/household.yml', 'head: member\nusers: {}');
  expect(boot).toThrow(ConfigValidationError);
  put('household/household.yml', 'head: other\nusers: [member]');
  expect(boot).toThrow(/head/);
  put('household/household.yml', 'head: member\nusers: [member]');
  put('system/config/system.yml', '2026-01-01');
  expect(boot).toThrow(ConfigValidationError);
});

it('isolates a dangling file instead of activating older settings', () => {
  mkdirSync(join(root, 'household/fitness'));
  symlinkSync('missing-target', join(root, fitness));
  const { config, files } = boot();
  expect(config.getHouseholdAppConfig(null, 'fitness')).toBeNull();
  expect(files.listFiles().warnings).toMatchObject([{ code: 'config.read.failed' }]);
  expect(() => files.writeFile(fitness, { parsed: {}, expectedRevision: null })).toThrow();
});

it('accepts only an explicit raw repair of an unreadable document with its revision', () => {
  put(fitness, 'extension: [');
  const { files, apps, config } = boot();
  const expectedRevision = files.readFile(fitness).revision;
  expect(() => files.writeFile(fitness, { parsed: {}, expectedRevision })).toThrow();
  expect(() => apps.writeAppConfig('fitness', { parsed: {}, expectedRevision })).toThrow();
  expect(readFileSync(join(root, fitness), 'utf8')).toBe('extension: [');
  const raw = 'extension: [keep]';
  expect(files.writeFile(fitness, { raw, expectedRevision }).ok).toBe(true);
  expect(config.reloadHouseholdAppConfig(null, 'fitness')).toEqual({ extension: ['keep'] });
  expect(files.listFiles().warnings).toEqual([]);
});

it('never enables a broken relay on an upgrade that accepts omitted input policy', () => {
  put('household/hardware/scales.yml', 'relay_input: [');
  const { config } = boot();
  const accepts = createRelayInputPolicy(config);
  const relay = app => readRelayInputConfig(config, null, app);
  expect(accepts(relay('vehicles'))).toBe(true);
  expect(accepts(relay('scales'))).toBe(false);
});

it('rejects a scalar profile referenced by the household', () => {
  put('users/member/profile.yml', '2026-01-01');
  expect(boot).toThrow(ConfigValidationError);
});

it('rejects a malformed legacy subdirectory or system app instead of reusing lower-precedence settings', () => {
  put('household/apps/fitness/config.yml', 'users: [');
  put('system/apps/canvas.yml', 'old: true');
  put('system/config/canvas.yml', 'channels: [');
  const { config, files } = boot();
  expect(config.getHouseholdAppConfig(null, 'fitness')).toBeNull();
  expect(config.getAppConfig('canvas')).toBeNull();
  expect(files.listFiles().warnings.map(item => item.path).sort()).toEqual([
    'household/apps/fitness/config.yml', 'system/config/canvas.yml',
  ]);
});

it('does not inherit an integration from a different household after a failed read', () => {
  put('household-other/household.yml', 'head: member\nusers: [member]');
  put('household/integrations.yml', 'media: { enabled: true }');
  put('household-other/integrations.yml', 'media: [');
  put('system/config/services.yml', '2026-01-01');
  const { config, files } = boot();
  expect(config.getHouseholdIntegration(null, 'media')).toEqual({ enabled: true });
  expect(config.getHouseholdIntegration('other', 'media')).toBeNull();
  expect(config.getHouseholdAppNames('other')).not.toContain('integrations');
  expect(files.listFiles().warnings.map(item => item.app).sort()).toEqual(['integrations', 'services']);
});

it('keeps masked system settings out of runtime warnings and the app registry', () => {
  put('system/config/auth.yaml', 'private-value: [');
  expect(boot().files.listFiles().warnings).toEqual([]);
  put('system/config/auth.yaml', 'private-value: true');
  expect(boot().config.getAppConfig('auth.yaml')).toBeNull();
});

it.each(['2026-01-01', 'devices: []', 'devices: ['])('refuses to merge device edits into an invalid document (%j)', source => {
  const path = 'household/hardware/devices.yml';
  put(path, source);
  const { config, files } = boot();
  expect(config.getHouseholdDevices(null)).toEqual({});
  expect(files.listFiles().warnings).toMatchObject([{ path, app: 'devices' }]);
  const store = new YamlAdminConfigStore({ dataRoot: root, configService: config });
  expect(() => store.writeDevices({ example: {} })).toThrow();
  expect(readFileSync(join(root, path), 'utf8')).toBe(source);
});

it('clears an obsolete warning after removal without resurrecting a legacy policy on reload', () => {
  put(fitness, 'broken: [');
  const { config, files } = boot();
  expect(files.listFiles().warnings).toHaveLength(1);
  rmSync(join(root, fitness));
  expect(config.reloadHouseholdAppConfig(null, 'fitness')).toBeNull();
  expect(config.getHouseholdAppConfig(null, 'fitness')).toBeNull();
  expect(files.listFiles().warnings).toEqual([]);
});

it('does not fall back to flat settings when a legacy config.yaml is damaged', () => {
  const path = 'household/apps/fitness/config.yaml';
  put(path, 'users: [');
  const { config, files } = boot();
  expect(config.getHouseholdAppConfig(null, 'fitness')).toBeNull();
  expect(files.listFiles().warnings).toMatchObject([{ app: 'fitness', path, code: 'config.yaml.invalid' }]);
});

it('does not treat an unreadable legacy override as an absent file', () => {
  mkdirSync(join(root, 'household/apps/fitness'));
  symlinkSync('missing-target', join(root, 'household/apps/fitness/config.yml'));
  const { config, files } = boot();
  expect(config.getHouseholdAppConfig(null, 'fitness')).toBeNull();
  expect(files.listFiles().warnings).toMatchObject([{ path: 'household/apps/fitness/config.yml', code: 'config.read.failed' }]);
});

it('evicts a deleted registered policy and keeps a legacy-only snapshot until it is replaced', () => {
  const { config } = boot();
  rmSync(join(root, 'household/piano/config.yml'));
  expect(config.reloadHouseholdAppConfig(null, 'piano')).toBeNull();
  expect(config.getHouseholdAppConfig(null, 'piano')).toBeNull();

  expect(config.reloadHouseholdAppConfig(null, 'fitness')).toBeNull();
  expect(config.getHouseholdAppConfig(null, 'fitness')).toEqual({ old: true });
  put(fitness, 'registered: true');
  expect(config.reloadHouseholdAppConfig(null, 'fitness')).toEqual({ registered: true });
  rmSync(join(root, fitness));
  expect(config.reloadHouseholdAppConfig(null, 'fitness')).toBeNull();
  expect(config.getHouseholdAppConfig(null, 'fitness')).toBeNull();
});

it('rejects recursive aliases on read and save while allowing shared acyclic aliases', () => {
  const cycle = 'loop: &a { child: [*a] }';
  put(fitness, cycle);
  const { config, files } = boot();
  expect(config.getHouseholdAppConfig(null, 'fitness')).toBeNull();
  expect(files.listFiles().warnings).toMatchObject([{ path: fitness, code: 'config.yaml.invalid', remedy: expect.stringMatching(/alias/) }]);
  const { parsed, revision } = files.readFile(fitness);
  expect(parsed).toBeNull();
  expect(() => files.writeFile(fitness, { raw: cycle, expectedRevision: revision })).toThrow();
  const raw = 'extensions: &a { valid: true }\ncopy: *a';
  expect(files.writeFile(fitness, { raw, expectedRevision: revision }).ok).toBe(true);
  expect(config.reloadHouseholdAppConfig(null, 'fitness').copy).toEqual({ valid: true });
});

it('isolates invalid Party Games buzzers before startup maps the selectors', () => {
  const path = 'household/gaming/party-games/config.yml';
  put(path, 'buzzers: [null]');
  const { config, files } = boot();
  expect(config.getHouseholdAppConfig(null, 'party-games')).toBeNull();
  expect(files.listFiles().warnings).toMatchObject([{ path, key: 'buzzers', code: 'config.shape.invalid' }]);
  put(path, 'buzzers: [{ id: button }]');
  expect(config.reloadHouseholdAppConfig(null, 'party-games').buzzers).toEqual([{ id: 'button' }]);
});

it('isolates a non-list School gate device policy and accepts a repaired device list', () => {
  const path = 'household/school/school.yml';
  const raw = 'gate: { force: closed, devices: { headset: true } }\nextension: keep';
  put(path, raw);
  const { config, files } = boot();
  expect(files.listFiles().warnings).toMatchObject([{ path, app: 'school', key: 'gate.devices', code: 'config.shape.invalid' }]);
  const isolated = { gate: { force: 'closed' }, extension: 'keep' };
  expect(config.getHouseholdAppConfig(null, 'school')).toEqual(isolated);
  expect(config.reloadHouseholdAppConfig(null, 'school')).toEqual(isolated);
  expect(config.getHouseholdAppConfig(null, 'piano')).toEqual({ extension: 'preserved' });
  const expectedRevision = files.readFile(path).revision;
  expect(() => files.writeFile(path, { raw, expectedRevision })).toThrow();
  put(path, 'gate: { force: closed, devices: [{ role: headset }] }');
  expect(config.reloadHouseholdAppConfig(null, 'school').gate).toEqual({ force: 'closed', devices: [{ role: 'headset' }] });
  expect(files.listFiles().warnings).toEqual([]);
});

it('groups both suffixes by app name and prefers .yml inside each directory', () => {
  put('system/apps/canvas.yml', 'old: true');
  put('system/config/canvas.yaml', 'channels: [');
  put('household/apps/fitness.yaml', 'duplicate: [');
  put('household/apps/notes.yaml', 'valid: true');
  put('system/config/notes.yaml', 'duplicate: [');
  put('system/config/notes.yml', 'current: true');
  const { config, files } = boot();
  expect(config.getAppConfig('canvas')).toBeNull();
  expect(config.getAppConfig('notes')).toEqual({ current: true });
  expect(config.getHouseholdAppConfig(null, 'fitness')).toEqual({ old: true });
  expect(config.getHouseholdAppConfig(null, 'notes')).toEqual({ valid: true });
  expect(files.listFiles().warnings).toMatchObject([{ path: 'system/config/canvas.yaml', app: 'canvas' }]);
});

it.each(['auth.yml', 'auth.yaml', 'secrets.yml', 'secrets.yaml'])('keeps legacy %s out of system app settings', file => {
  put('system/apps/' + file, 'private-value: true');
  const { config } = boot();
  expect(config.getAppConfig(file.split('.')[0])).toBeNull();
  expect(config.getAppConfig(file)).toBeNull();
});

it.each(['household/integrations.yml', 'system/config/services.yml', 'system/config/jobs.yml'])(
  'requires a revision-matched raw repair after a failed decode of %s', path => {
    const source = 'unreadable: [';
    put(path, source);
    const { files } = boot();
    const { parsed, revision: expectedRevision } = files.readFile(path);
    expect(parsed).toBeNull();
    const jobs = path.endsWith('/jobs.yml');
    expect(() => files.writeFile(path, { parsed: jobs ? [] : {}, expectedRevision })).toThrow(/YAML editor/);
    const raw = jobs ? '[]' : '{}';
    expect(() => files.writeFile(path, { raw, expectedRevision: 'stale' })).toThrow(/changed/);
    expect(readFileSync(join(root, path), 'utf8')).toBe(source);
    const saved = files.writeFile(path, { raw, expectedRevision });
    expect(files.writeFile(path, { parsed: jobs ? [] : {}, expectedRevision: saved.revision }).ok).toBe(true);
  });

it.each(['household/integrations.yml', 'system/config/services.yml'])(
  'requires a mapping before and after form edits to %s', path => {
    put(path, '[]');
    const { files } = boot();
    const expectedRevision = files.readFile(path).revision;
    expect(() => files.writeFile(path, { parsed: {}, expectedRevision })).toThrow();
    expect(readFileSync(join(root, path), 'utf8')).toBe('[]');
    const { revision } = files.writeFile(path, { raw: 'provider: {}', expectedRevision });
    expect(() => files.writeFile(path, { parsed: [], expectedRevision: revision })).toThrow(/mapping/);
    expect(() => files.writeFile(path, { raw: 'null', expectedRevision: revision })).toThrow(/mapping/);
    expect(readFileSync(join(root, path), 'utf8')).toBe('provider: {}');
  });

it('prevents either form from deactivating a root reference with a sibling key', () => {
  const raw = '$ref: policy.yml';
  put(fitness, raw);
  put('household/fitness/policy.yml', 'enabled: true');
  const { files, apps } = boot();
  const { parsed, revision: expectedRevision } = files.readFile(fitness);
  const change = { parsed: { ...parsed, enabled: false }, expectedRevision };
  expect(() => files.writeFile(fitness, change)).toThrow(/YAML editor/);
  expect(() => apps.writeAppConfig('fitness', change)).toThrow(/YAML editor/);
  expect(readFileSync(join(root, fitness), 'utf8')).toBe(raw);
  expect(files.writeFile(fitness, { raw: 'enabled: false', expectedRevision }).ok).toBe(true);
});

it.each([
  ['household/fitness/config.yaml', fitness],
  [fitness, 'household/fitness/config.yaml'],
])('prevents creation of a second registered suffix beside %s', (existing, missing) => {
  put(existing, 'keep: true');
  const { files, apps } = boot();
  const create = { parsed: { replacement: true }, expectedRevision: null };
  expect(() => files.writeFile(missing, create)).toThrow(/changed/);
  if (missing === fitness) expect(() => apps.writeAppConfig('fitness', create)).toThrow(/changed/);
  expect(existsSync(join(root, missing))).toBe(false);
  expect(readFileSync(join(root, existing), 'utf8')).toBe('keep: true');
  const expectedRevision = files.readFile(existing).revision;
  expect(files.writeFile(existing, { parsed: { keep: false }, expectedRevision }).ok).toBe(true);
});
