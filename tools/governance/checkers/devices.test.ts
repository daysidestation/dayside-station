import assert from 'node:assert/strict';
import { test } from 'node:test';
import { check } from './devices.ts';
import type { Context } from '../types.ts';

const registry = 'tools/device/registry.mjs';
const discovery = 'tools/device/discover.mjs';
const adapter = 'tools/device/adapters/macos.mjs';
const profile = '__capabilities/desk/device-profiles/macos/a.yml';
const entry = '__capabilities/desk/macos/Desktop/Module.swift';
const manifest = '__app_modules/home/panel/manifest.yaml';
const catalog = 'shared/registration/generated/catalog.mjs';
const launches = 'frontend/src/composition/generated/launches.mjs';

function fixture(changes: Record<string, string | null> = {}, full = true) {
  const files = new Map<string, string>(Object.entries({
    [registry]: `import { macos } from './adapters/macos.mjs';
      export const registry = new Map([
        ['macos', { status: 'supported', adapter: macos }],
        ['ios', { status: 'planned' }],
      ]);`,
    [discovery]: "const entries = { macos: 'Module.swift' };",
    [adapter]: 'export const macos = makeAdapter();',
    [profile]: 'schema: 1\nid: a\nmodule: Desktop\n',
    [entry]: '',
    [manifest]: `owner: panel
experiences:
  - id: panel
    kind: station
    launch:
      appContainer: true
      key: panel
      aliases: [old]
  - id: local
    launch:
      appContainer: false
      key: local
features: []
`,
    [catalog]: 'export const stationTypes = {"panel": {}}; export const launchDefinitions = {"panel": {}, "old": {}};',
    [launches]: 'export const launches = {"panel": {}, "old": {}};',
  }));
  for (const [path, value] of Object.entries(changes)) {
    if (value === null) files.delete(path);
    else files.set(path, value);
  }
  const ctx: Context = {
    root: '/unused', files: new Set(files.keys()), full,
    read(path) {
      assert.ok(files.has(path), path);
      return files.get(path)!;
    },
  };
  const results = check(ctx);
  assert.deepEqual(results.map(result => result.kind), ['device', 'screen']);
  for (const result of results) {
    for (const ids of [result.discovered, result.registered]) {
      assert.equal(new Set(ids).size, ids.length);
    }
  }
  return results;
}

test('shared modules, planned platforms, aliases and local launches have distinct semantics', () => {
  const results = fixture({
    [profile.replace('a.yml', 'b.yaml')]: 'schema: 1\nid: b\nmodule: Desktop\n',
    '__app_modules/home/panel/macos/Other/README.md': '',
  });
  for (const result of results) {
    assert.deepEqual(result.discovered, result.registered);
    assert.deepEqual(result.findings, []);
  }
  assert.ok(results[0].discovered.includes(entry));
  assert.ok(results[0].discovered.includes('profile:macos/capability/desk/a'));
  assert.ok(results[0].registered.includes('profile:macos/capability/desk/b'));
  assert.ok(results[1].discovered.includes('launch:old'));
  assert.ok(!results[1].discovered.includes('launch:local'));
});

test('missing and orphan entries and adapter drift remain visible to the runner', () => {
  const orphan = '__app_modules/home/panel/macos/Other/Module.swift';
  const [device] = fixture({ [entry]: null, [orphan]: '', [adapter]: null });
  assert.ok(device.registered.includes(entry));
  assert.ok(!device.discovered.includes(entry));
  assert.ok(device.discovered.includes(orphan));
  assert.ok(!device.registered.includes(orphan));
  assert.ok(device.registered.includes('adapter:macos'));
  assert.ok(!device.discovered.includes('adapter:macos'));
});

test('wrong adapter binding, profile identity, unsupported platform and collisions are reported', () => {
  const [device] = fixture({
    [adapter]: 'export const other = {};',
    [profile]: 'schema: 1\nid: wrong\nmodule: Desktop',
    [profile.replace('a.yml', 'A.yaml')]: 'schema: 1\nid: A\nmodule: Desktop',
    [profile.replace('macos', 'ios')]: 'schema: 1\nid: a\nmodule: Desktop',
  });
  for (const code of ['adapter-export', 'profile-id', 'profile-collision', 'unsupported-platform']) {
    assert.ok(device.findings.some(f => f.code === code && !f.advisory), code);
  }
});

test('profile identity is compared separately from its module entry', () => {
  const [device] = fixture({ [profile]: 'schema: 1\nid: other\nmodule: Desktop' });
  assert.ok(device.discovered.includes('profile:macos/capability/desk/a'));
  assert.ok(device.registered.includes('profile:macos/capability/desk/other'));
  assert.ok(device.registered.includes(entry));
});

test('an unreadable profile fails without producing a spurious orphan entry', () => {
  const [device] = fixture({ [profile]: 'id: [broken' });
  assert.deepEqual(device.discovered, device.registered);
  assert.ok(device.findings.some(f => !f.advisory && f.path === profile && f.code === 'profile-yaml'));
});

test('required device inputs cannot silently disappear in either scan', () => {
  const invalid = [
    [registry, null], [discovery, null], [adapter, 'export const ='],
    [registry, "export const registry = new Map([['macos', {status:'supported'}]]);"],
    [registry, "export const registry = new Map([['macos', {status:'supported', adapter:null}]]);"],
    [registry, "export const registry = new Map([['macos', {status:'supported', adapter:macos}]]);"],
    [adapter, 'export const macos = null;'], [profile, '[]'],
    [adapter, 'export { unrelated } from "./other.mjs";'],
    [profile.replace('a.yml', 'bad.name.yml'), 'schema: 1\nid: bad\nmodule: Desktop'],
  ] as const;
  for (const full of [false, true]) for (const [path, value] of invalid) {
    const [device] = fixture({ [path]: value }, full);
    assert.ok(device.findings.some(f => !f.advisory && f.path === path && f.remedy), path + ' ' + value);
  }
});

test('missing screen inputs fail even when the remaining inventory still matches', () => {
  const invalid = [
    [launches, null], [launches, 'export const launches = {'],
    [launches, 'export const launches = null;'],
    [launches, 'export const launches = undefined;'],
    [catalog, 'export const launchDefinitions = {panel:{}, old:{}};'],
    [catalog, 'export const stationTypes = {panel:{}};'],
    [manifest, 'experiences: ['], [manifest, 'experiences: [{id: panel, launch: {appContainer: true}}]'],
  ] as const;
  for (const full of [false, true]) for (const [path, value] of invalid) {
    const [, screen] = fixture({ [path]: value }, full);
    assert.ok(screen.findings.some(f => !f.advisory && f.path === path && f.remedy), path + ' ' + value);
  }
});

test('an indirect adapter or computed screen roster stays advisory', () => {
  const [device, screen] = fixture({
    [registry]: "export const registry = new Map([['macos', {status:'supported', adapter: resolve()}]]);",
    [adapter]: "export { macos } from './impl.mjs';",
    [catalog]: 'export const stationTypes = loadStations(); export const launchDefinitions = {panel:{}, old:{}};',
  });
  for (const result of [device, screen]) {
    assert.ok(result.findings.length);
    assert.ok(result.findings.every(f => f.advisory));
  }
});

test('station roster and portable launches compare independently of browser launch coverage', () => {
  const [, screen] = fixture({
    [catalog]: 'export const stationTypes = {"extra": {}}; export const launchDefinitions = {"panel": {}};',
    [launches]: 'export const launches = {"panel": {}, "unexpected": {}};',
  });
  assert.ok(screen.discovered.includes('station:panel'));
  assert.ok(screen.registered.includes('station:extra'));
  assert.ok(!screen.registered.includes('launch:old'));
  assert.ok(screen.findings.some(f => f.path === launches && f.subject === 'launch:old'));
  assert.ok(screen.findings.some(f => f.path === launches && f.subject === 'launch:unexpected'));
});

test('dynamic registry expressions are advisory and never evaluated', () => {
  const [device, screen] = fixture({
    [registry]: 'export const registry = loadRegistry();',
    [launches]: 'export const launches = { ...loadLaunches() };',
  });
  for (const result of [device, screen]) {
    assert.ok(result.findings.some(f => f.advisory));
    assert.ok(result.findings.every(f => f.advisory));
  }
});

test('quick and full checks cover the same tracked manifests', () => {
  assert.deepEqual(fixture({}, false), fixture({}));
});
