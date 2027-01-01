import { parse } from '@babel/parser';
import { getOuterBindingIdentifiers, type ObjectExpression, type Program, type VariableDeclaration } from '@babel/types';
import { parseDocument } from 'yaml';
import type { Context, Outcome, Finding } from '../types.ts';

const registryPath = 'tools/device/registry.mjs';
const discoveryPath = 'tools/device/discover.mjs';
const catalogPath = 'shared/registration/generated/catalog.mjs';
const launchesPath = 'frontend/src/composition/generated/launches.mjs';
const owner = '(__app_modules/[^/]+/[^/]+|__capabilities/[^/]+)';
const profilePath = new RegExp('^' + owner + '/device-profiles/([^/]+)/([\\w-]+)\\.ya?ml$');
const profileDirectory = new RegExp('^' + owner + '/device-profiles/([^/]+)/(.+)$');
const modulePath = new RegExp('^' + owner + '/([^/]+)/([^/]+)/([^/]+)$');
const validName = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;

function issue(out: Outcome, path: string, subject: string, code: string, message: string, remedy: string) {
  const finding: Finding = { path, subject, code, message, remedy };
  out.findings.push(finding);
}

function uncertain(out: Outcome, path: string, subject: string) {
  out.findings.push({
    path, subject, code: 'unverified', advisory: true,
    message: 'Unable to establish coverage from the tracked declarations.',
    remedy: 'Check the native registry and its inputs before treating this as a gap.',
  });
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function yaml(ctx: Context, path: string): Record<string, unknown> | undefined {
  try {
    const doc = parseDocument(ctx.read(path), { strict: true, stringKeys: true, uniqueKeys: true });
    if (doc.errors.length || doc.warnings.length) return;
    const value: unknown = doc.toJS({ maxAliasCount: 0 });
    if (record(value)) return value;
  } catch {
    return;
  }
}

function source(ctx: Context, path: string): Program | undefined {
  if (!ctx.files.has(path)) return;
  try {
    return parse(ctx.read(path), { sourceType: 'module' }).program;
  } catch {
    return;
  }
}

function declarations(program: Program, exported: boolean): VariableDeclaration[] {
  const result: VariableDeclaration[] = [];
  for (const node of program.body) {
    const declaration = node.type === 'ExportNamedDeclaration' ? node.declaration : exported ? null : node;
    if (declaration?.type === 'VariableDeclaration' && declaration.kind === 'const') result.push(declaration);
  }
  return result;
}

function initializer(program: Program, name: string, exported = true) {
  const items = declarations(program, exported).flatMap(node => node.declarations)
    .filter(item => item.id.type === 'Identifier' && item.id.name === name);
  return items.length === 1 ? items[0].init : undefined;
}

// Dynamic bindings need review. A missing value or a literal that cannot
// implement the required object interface is an objective failure.
function absent(value: { type: string; name?: string } | null | undefined) {
  return !value || /Literal$/.test(value.type) || value.type === 'ArrayExpression' ||
    (value.type === 'Identifier' && value.name === 'undefined');
}

// Only literal keys are comparable. Never execute an initializer or follow an import.
function properties(node: ObjectExpression) {
  const result = new Map<string, ObjectExpression['properties'][number]>();
  for (const prop of node.properties) {
    if (prop.type !== 'ObjectProperty' || prop.computed) return;
    const key = prop.key.type === 'Identifier' ? prop.key.name :
      prop.key.type === 'StringLiteral' ? prop.key.value : undefined;
    if (key === undefined || result.has(key)) return;
    result.set(key, prop);
  }
  return result;
}

function field(node: ObjectExpression, name: string) {
  const prop = properties(node)?.get(name);
  return prop?.type === 'ObjectProperty' ? prop.value : undefined;
}

function entryNames(ctx: Context, out: Outcome) {
  const program = source(ctx, discoveryPath);
  const table = program && initializer(program, 'entries', false);
  if (absent(table)) {
    issue(out, discoveryPath, 'entries', 'discovery-input', 'Cannot read the platform entry table.',
      'Restore the discovery module and its entries object with the entry filename for each supported platform.');
    return;
  }
  if (table?.type !== 'ObjectExpression') return;
  const fields = properties(table);
  if (!fields) return;
  const result = new Map<string, string>();
  for (const [key, prop] of fields) {
    if (prop.type !== 'ObjectProperty' || prop.value.type !== 'StringLiteral'
        || !/^[\w.-]+$/.test(prop.value.value) || ['.', '..'].includes(prop.value.value)) return;
    result.set(key, prop.value.value);
  }
  return result;
}

function supported(ctx: Context, out: Outcome) {
  const program = source(ctx, registryPath);
  const table = program && initializer(program, 'registry');
  if (!program || absent(table)) {
    issue(out, registryPath, 'registry', 'registry-input', 'Cannot read the device registry.',
      'Restore the registry module and export the platform registry Map.');
    return;
  }
  if (table?.type !== 'NewExpression' || table.callee.type !== 'Identifier' || table.callee.name !== 'Map'
      || table.arguments.length !== 1 || table.arguments[0].type !== 'ArrayExpression') return;
  const bindings = new Map<string, { path: string; name: string }>();
  const localNames = new Set(program.body.flatMap(node => Object.keys(getOuterBindingIdentifiers(node))));
  for (const node of program.body) {
    if (node.type !== 'ImportDeclaration') continue;
    for (const spec of node.specifiers) {
      if (spec.type === 'ImportSpecifier' && spec.imported.type === 'Identifier') {
        bindings.set(spec.local.name, { path: node.source.value, name: spec.imported.name });
      }
    }
  }
  const result = new Set<string>();
  const seen = new Set<string>();
  for (const item of table.arguments[0].elements) {
    if (item?.type !== 'ArrayExpression' || item.elements.length !== 2) return;
    const [key, row] = item.elements;
    if (key?.type !== 'StringLiteral' || row?.type !== 'ObjectExpression') return;
    const platform = key.value;
    const status = field(row, 'status');
    if (status?.type !== 'StringLiteral' || !['planned', 'supported'].includes(status.value)) return;
    if (seen.has(platform)) {
      issue(out, registryPath, platform, 'duplicate-platform', 'Platform record is repeated.', 'Keep one platform record.');
      return;
    }
    seen.add(platform);
    if (status.value === 'planned') continue;
    result.add(platform);
    const adapter = field(row, 'adapter');
    const binding = adapter?.type === 'Identifier' ? bindings.get(adapter.name) : undefined;
    if (absent(adapter) || (adapter?.type === 'Identifier' && !localNames.has(adapter.name))) {
      issue(out, registryPath, platform, 'adapter-binding', 'Supported platform has no usable adapter.',
        'Import the named platform adapter and bind it to the supported record.');
    } else if (!binding) {
      uncertain(out, registryPath, platform);
    } else if (binding.path !== './adapters/' + platform + '.mjs' || binding.name !== platform) {
      issue(out, registryPath, platform, 'adapter-binding', 'Supported record does not bind its conventional adapter export.',
        'Compare the platform record with its named import and adapter file.');
    }
  }
  return result;
}

function adapters(ctx: Context, out: Outcome, platforms: Set<string>, entries: Map<string, string>) {
  for (const platform of platforms) {
    out.registered.push('adapter:' + platform);
    if (!entries.has(platform)) {
      issue(out, discoveryPath, platform, 'missing-entry-rule', 'Supported platform has no discovery entry filename.',
        'Reconcile the platform record with the discovery entry table.');
    }
  }
  for (const platform of entries.keys()) {
    if (!platforms.has(platform)) {
      issue(out, discoveryPath, platform, 'unsupported-entry-rule', 'Discovery accepts a platform without supported dispatch.',
        'Reconcile discovery and dispatch support.');
    }
  }
  for (const path of ctx.files) {
    const match = /^tools\/device\/adapters\/([\w-]+)\.mjs$/.exec(path);
    if (!match) continue;
    const platform = match[1];
    out.discovered.push('adapter:' + platform);
    if (!platforms.has(platform)) continue;
    const program = source(ctx, path);
    if (!program) {
      issue(out, path, platform, 'adapter-source', 'The adapter module cannot be read or parsed.',
        'Restore a readable JavaScript module with the named platform export.');
      continue;
    }
    if (!absent(initializer(program, platform))) continue;
    const indirect = program.body.some(node => node.type === 'ExportAllDeclaration' ||
      (node.type === 'ExportNamedDeclaration' && node.specifiers.some(({ exported }) =>
        (exported.type === 'Identifier' ? exported.name : exported.value) === platform)));
    if (indirect) uncertain(out, path, platform);
    else issue(out, path, platform, 'adapter-export', 'Expected named adapter export is absent.',
      'Match the adapter export to the supported platform import.');
  }
}

function devices(ctx: Context, out: Outcome) {
  const platforms = supported(ctx, out);
  const entries = entryNames(ctx, out);
  if (!platforms && !out.findings.some(f => f.path === registryPath)) uncertain(out, registryPath, 'platforms');
  if (!entries && !out.findings.some(f => f.path === discoveryPath)) uncertain(out, discoveryPath, 'entry filenames');
  if (!platforms || !entries) return;
  adapters(ctx, out, platforms, entries);
  const ids = new Set<string>();
  const modules = new Map<string, string>();
  const uncertainOwners = new Set<string>();
  for (const path of [...ctx.files].sort()) {
    const match = profilePath.exec(path);
    if (!match) {
      const invalid = profileDirectory.exec(path);
      if (invalid && platforms.has(invalid[2]) && !/^README(?:\.md)?$/i.test(invalid[3])) {
        issue(out, path, invalid[3], 'profile-path', 'Invalid filename in a supported profile directory.',
          'Use a single ID followed by .yml or .yaml directly under the platform directory.');
      } else if (path.includes('/device-profiles/') && /\.ya?ml$/.test(path)) uncertain(out, path, 'profile path');
      continue;
    }
    const [, root, platform, stem] = match;
    const prefix = root.replace(/^__app_modules\//, 'app/').replace(/^__capabilities\//, 'capability/');
    const id = prefix + '/' + stem;
    if (!platforms.has(platform) || !entries.has(platform)) {
      issue(out, path, id, 'unsupported-platform', 'Profile platform is not supported by both discovery and dispatch.',
        'Check the profile directory against the supported platform records.');
      continue;
    }
    const folded = (platform + '/' + id).toLowerCase();
    if (ids.has(folded)) {
      issue(out, path, id, 'profile-collision', 'Profile identity collides within this platform.',
        'Use distinct case-insensitive profile IDs per platform.');
    }
    ids.add(folded);
    const data = yaml(ctx, path);
    if (!data) {
      issue(out, path, id, 'profile-yaml', 'Cannot read the device profile as a YAML mapping.',
        'Restore valid YAML with unique keys, schema 1, the profile ID and its module.');
      uncertainOwners.add(root + '/' + platform);
      continue;
    }
    out.discovered.push('profile:' + platform + '/' + id);
    if (typeof data.id === 'string' && validName.test(data.id)) {
      out.registered.push('profile:' + platform + '/' + prefix + '/' + data.id);
    }
    if (data.schema !== 1 || data.id !== stem || !validName.test(stem) || !/^[\w/-]+$/.test(prefix)) {
      issue(out, path, id, 'profile-id', 'Profile schema or identity does not match its owner and filename.',
        'Use schema 1 and an ID equal to the filename stem under a valid owner.');
    }
    if (typeof data.module !== 'string' || !validName.test(data.module)) {
      issue(out, path, id, 'profile-module', 'Profile lacks a valid module name.',
        'Name the owner-local module directory with a single valid name.');
      uncertainOwners.add(root + '/' + platform);
      continue;
    }
    const directory = root + '/' + platform + '/' + data.module;
    const key = platform + '/' + data.module.toLowerCase();
    if (modules.has(key) && modules.get(key) !== directory) {
      issue(out, path, id, 'module-collision', 'Module name resolves to multiple directories on this platform.',
        'Use distinct module names or reference the same owner-local directory.');
    }
    modules.set(key, directory);
    out.registered.push(directory + '/' + entries.get(platform));
  }
  for (const path of ctx.files) {
    const match = modulePath.exec(path);
    if (!match) continue;
    const [, root, platform, module, filename] = match;
    if (!platforms.has(platform) || entries.get(platform) !== filename || !validName.test(module)) continue;
    if (uncertainOwners.has(root + '/' + platform) && !out.registered.includes(path)) continue;
    out.discovered.push(path);
  }
}

function exportedKeys(out: Outcome, path: string, program: Program | undefined, name: string) {
  const value = program && initializer(program, name);
  if (absent(value)) {
    issue(out, path, name, 'screen-table', 'Missing or invalid generated ' + name + ' table.',
      'Check the owner manifests, run npm run registration:generate and review the generated exports.');
    return;
  }
  const fields = value?.type === 'ObjectExpression' && properties(value);
  if (fields) return new Set(fields.keys());
  uncertain(out, path, name);
}

function screens(ctx: Context, out: Outcome) {
  const catalog = source(ctx, catalogPath);
  const stations = exportedKeys(out, catalogPath, catalog, 'stationTypes');
  const launches = exportedKeys(out, catalogPath, catalog, 'launchDefinitions');
  const browser = exportedKeys(out, launchesPath, source(ctx, launchesPath), 'launches');
  const expected = new Set<string>();
  let complete = true;
  for (const path of [...ctx.files].sort()) {
    if (!/^__app_modules\/[^/]+\/[^/]+\/manifest\.yaml$/.test(path)
        && path !== 'frontend/src/composition/manifest.yaml'
        && path !== '__backend/src/5_composition/manifest.yaml') continue;
    const manifest = yaml(ctx, path);
    if (!Array.isArray(manifest?.experiences)) {
      issue(out, path, 'experiences', 'screen-manifest', 'Cannot read the manifest experience list.',
        'Restore a YAML mapping with an experiences array and rerun npm run registration:check.');
      complete = false;
      continue;
    }
    for (const app of manifest.experiences) {
      if (!record(app) || typeof app.id !== 'string') {
        issue(out, path, 'experience', 'screen-manifest', 'Manifest experience has no string ID.',
          'Give each experience a stable string ID before generating registration.');
        complete = false;
        continue;
      }
      if (app.kind === 'station') expected.add('station:' + app.id);
      if (!Object.hasOwn(app, 'launch')) continue;
      const launch = app.launch;
      if (!record(launch) || typeof launch.appContainer !== 'boolean') {
        issue(out, path, app.id, 'screen-launch', 'Cannot determine how this launch is mounted.',
          'Set launch.appContainer to the boolean true or false in the owner manifest.');
        complete = false;
        continue;
      }
      if (!launch.appContainer) continue;
      const { aliases = [], key } = launch;
      if (typeof key !== 'string' || !Array.isArray(aliases) || aliases.some(alias => typeof alias !== 'string')) {
        issue(out, path, app.id, 'screen-launch', 'Launch key or alias list is invalid.',
          'Declare a string launch key and, when needed, a list of string aliases.');
        complete = false;
        continue;
      }
      for (const name of [key, ...aliases]) expected.add('launch:' + name);
    }
  }
  for (const [prefix, keys] of [['station:', stations], ['launch:', launches]] as const) {
    if (!keys) continue;
    for (const id of expected) if (id.startsWith(prefix)) out.discovered.push(id);
    for (const key of keys) {
      const id = prefix + key;
      if (complete || expected.has(id)) out.registered.push(id);
    }
  }
  if (!browser) return;
  for (const id of expected) {
    if (id.startsWith('launch:') && !browser.has(id.slice(7))) {
      issue(out, launchesPath, id, 'missing-browser-launch', 'Manifest launch is absent from the browser table.',
        'Review the launch key and aliases, then regenerate registration.');
    }
  }
  if (complete) {
    for (const key of browser) {
      if (!expected.has('launch:' + key)) {
        issue(out, launchesPath, 'launch:' + key, 'extra-browser-launch', 'Browser launch has no manifest declaration.',
          'Review the owner manifest and regenerate registration.');
      }
    }
  }
}

export function check(ctx: Context): Outcome[] {
  const device: Outcome = {
    kind: 'device', discovered: [], registered: [], findings: [],
    limits: ['Static supported adapters and conventional module entries only. No target selection, builds, enrollment or grants.'],
  };
  const screen: Outcome = {
    kind: 'screen', discovered: [], registered: [], findings: [],
    limits: ['Manifest stations and AppContainer launches only. No household screens, pairing, runtime visibility or control rights.'],
  };
  devices(ctx, device);
  screens(ctx, screen);
  for (const outcome of [device, screen]) {
    outcome.discovered = [...new Set(outcome.discovered)].sort();
    outcome.registered = [...new Set(outcome.registered)].sort();
  }
  return [device, screen];
}
