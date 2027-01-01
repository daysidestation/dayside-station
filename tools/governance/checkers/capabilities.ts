import { posix } from 'node:path';
import { getBindingIdentifiers, isTSInterfaceDeclaration, traverseFast,
  type ExportNamedDeclaration, type ImportDeclaration } from '@babel/types';
import { isMap, parseDocument } from 'yaml';
import type { Context, Finding, Outcome } from '../types.ts';
import { initializer, statements } from './pilot-source.ts';

const policy = 'tools/scripts/owner-entry-policy.mjs';
const capability = /^(__capabilities\/[^/]+)\/(browser|server|portable|shared|services|cli)\//;
const moduleOwner = /^(__capabilities\/[^/]+|__app_modules\/[^/]+\/[^/]+)\//;
const android = /^((?:__capabilities\/[^/]+|__app_modules\/[^/]+\/[^/]+)\/android\/([^/]+))\/(?:(?:shell|payload)\/build\.gradle|capability\.yml)$/;
const facade = /^__capabilities\/[^/]+\/(?:browser|server|portable)\/public\.[cm]?[jt]sx?$/;
const code = /\.[cm]?[jt]sx?$/;
const tests = /(?:\.(?:test|spec|case|stories)\.|\/(?:__tests__|fixtures|vendor|dist|build)\/)/;
const roles = new Set(['domain', 'application', 'adapters', 'rendering', 'api', 'composition', 'cli']);

export function readOwnerEntries(ctx: Context, findingsFor?: (file: string) => Finding[]) {
  const init = initializer(ctx, policy, 'OWNER_ENTRY_POLICY');
  const object = init.type === 'CallExpression' && init.callee.type === 'MemberExpression'
    && init.callee.object.type === 'Identifier' && init.callee.object.name === 'Object'
    && init.callee.property.type === 'Identifier' && init.callee.property.name === 'freeze'
    ? init.arguments[0] : init;
  if (object?.type !== 'ObjectExpression') throw new Error(`Expected literal owner entry map in ${policy}`);
  const entries = new Set<string>();
  for (const prop of object.properties) {
    if (prop.type !== 'ObjectProperty' || prop.computed || prop.key.type !== 'StringLiteral')
      throw new Error(`Expected literal owner entry in ${policy}`);
    const subject = prop.key.value;
    const add = (code: string, message: string, remedy: string) =>
      findingsFor?.(subject).push({subject, path: policy, code, message, remedy});
    if (entries.has(subject)) add('duplicate-entry', 'Repeated public entry.', 'Keep one reviewed entry with its intended role.');
    entries.add(subject);
    if (!ctx.files.has(subject)) add('stale-entry', 'The public entry file is missing.', 'Restore the file or retire the entry and its consumers.');
    if (prop.value.type !== 'NullLiteral' && (prop.value.type !== 'StringLiteral' || !roles.has(prop.value.value)))
      add('invalid-role', 'Unknown owner entry role.', 'Choose a role from the owner entry table in the DDD reference.');
  }
  return entries;
}

function exportedNames(body: ReturnType<typeof statements>) {
  const names = new Map<string, 'value' | 'type'>();
  // A type alias and a runtime binding can share a name in either order.
  function add(name: string, typeOnly: boolean) {
    if (!typeOnly || !names.has(name)) names.set(name, typeOnly ? 'type' : 'value');
  }
  for (const item of body) {
    if (item.type === 'ExportDefaultDeclaration')
      add('default', isTSInterfaceDeclaration(item.declaration) || item.declaration.type === 'TSDeclareFunction');
    if (item.type === 'ExportAllDeclaration') add('*', item.exportKind === 'type');
    if (item.type !== 'ExportNamedDeclaration') continue;
    const typeOnly = item.exportKind === 'type';
    for (const specifier of item.specifiers) {
      const {exported} = specifier;
      add(exported.type === 'Identifier' ? exported.name : exported.value,
        typeOnly || (specifier.type === 'ExportSpecifier' && specifier.exportKind === 'type'));
    }
    const declaration = item.declaration;
    if (declaration && 'id' in declaration && declaration.id?.type === 'Identifier') add(declaration.id.name, typeOnly);
    if (declaration?.type === 'VariableDeclaration')
      for (const name of Object.keys(getBindingIdentifiers(declaration))) add(name, typeOnly);
  }
  return names;
}

type Request = { request: string; declaration?: ImportDeclaration | ExportNamedDeclaration };

function moduleRequests(body: ReturnType<typeof statements>, source: string) {
  const requests: Request[] = [];
  const calls = /\b(?:import|require)\s*[.(\/]|\\u/.test(source);
  for (const statement of body) {
    if (statement.type === 'ImportDeclaration' || statement.type === 'ExportNamedDeclaration') {
      if (statement.source) requests.push({request: statement.source.value, declaration: statement});
    } else if (statement.type === 'ExportAllDeclaration') requests.push({request: statement.source.value});
    if (!calls) continue;
    traverseFast(statement, node => {
      let arg;
      if (node.type === 'ImportExpression') arg = node.source;
      else if (node.type === 'TSImportType') arg = node.argument;
      else if (node.type === 'TSExternalModuleReference') arg = node.expression;
      else if (node.type === 'CallExpression') {
        const target = node.callee;
        if (target.type === 'Import' || (target.type === 'Identifier' && target.name === 'require') ||
            (target.type === 'MemberExpression' && !target.computed && target.object.type === 'Identifier' &&
              target.object.name === 'require' && target.property.type === 'Identifier' && target.property.name === 'resolve'))
          arg = node.arguments[0];
      }
      if (arg?.type === 'StringLiteral') requests.push({request: arg.value});
      else if (arg?.type === 'TemplateLiteral' && !arg.expressions.length && arg.quasis[0].value.cooked)
        requests.push({request: arg.quasis[0].value.cooked});
    });
  }
  return requests;
}

// Read the candidate package, never the checkout's runtime resolver. A nested
// package starts a new scope even if it does not declare any imports.
export function packageResolver(ctx: Context) {
  const packages = new Map<string, Record<string, unknown>>();
  const directories = new Map<string, string>();
  return (file: string, request: string) => {
    const from = posix.dirname(file);
    let dir = directories.get(from) ?? from;
    while (dir !== '.' && !ctx.files.has(posix.join(dir, 'package.json'))) dir = posix.dirname(dir);
    directories.set(from, dir);
    const path = posix.join(dir, 'package.json');
    if (!ctx.files.has(path)) return;
    if (!packages.has(path)) packages.set(path, JSON.parse(ctx.read(path)).imports ?? {});
    const imports = packages.get(path)!;
    let target = imports[request];
    if (!Object.hasOwn(imports, request)) {
      const pattern = Object.keys(imports).filter(key => {
        const [prefix, suffix, more] = key.split('*');
        return suffix !== undefined && more === undefined && request.startsWith(prefix) &&
          request.endsWith(suffix) && request.length > prefix.length + suffix.length;
      }).sort((a, b) => b.indexOf('*') - a.indexOf('*') || b.length - a.length)[0];
      if (!pattern) return;
      const match = request.slice(pattern.indexOf('*'), request.length - pattern.split('*')[1].length);
      const template = imports[pattern];
      if (typeof template === 'string') target = template.replaceAll('*', () => match);
    }
    if (typeof target === 'string' && target.startsWith('./')) return posix.join(dir, target);
  };
}

function resolveBrowser(ctx: Context, file: string, path: string) {
  if (posix.extname(path) || !(file.includes('/browser/') || file.startsWith('frontend/src/'))) return path;
  for (const base of [path, path + '/index'])
    for (const ext of ['mjs', 'js', 'jsx', 'ts', 'tsx', 'cjs'])
      if (ctx.files.has(base + '.' + ext)) return base + '.' + ext;
  return path;
}

// Check requests for named exports and follow one hop through public facades.
// The native owner audit also handles bundler aliases and cycles.
function inspectImports(ctx: Context, entries: Set<string>, findingsFor: (file: string) => Finding[]) {
  const exports = new Map<string, ReturnType<typeof exportedNames>>();
  const packageImport = packageResolver(ctx);
  const resolve = (file: string, request: string) => {
    const clean = request[0] + request.slice(1).split(/[?#]/)[0];
    return clean.startsWith('.') ? posix.join(posix.dirname(file), clean) : packageImport(file, clean);
  };
  // Most sources never leave their own package. Only use the cheap literal scan
  // to skip parsing. Escaped specifiers and public facades always reach Babel.
  function mayCross(file: string, owner: string | undefined, source: string) {
    if (/['"`][.#\\][^'"`\r\n]*\\|['"`]\\/.test(source) ||
      source.includes('__capabilities/') || source.includes('__app_modules/')) return true;
    for (const [, request] of source.matchAll(/['"`]((?:#|\.\.?\/)[^'"`\r\n]*)/g)) {
      if (request.startsWith('#frontend/') && file.startsWith('frontend/src/')) return true;
      if (!owner && request.startsWith('.')) continue;
      const target = resolve(file, request);
      if (target && moduleOwner.test(target) && !target.startsWith(owner + '/')) return true;
    }
    return false;
  }
  for (const file of ctx.files) {
    if (!code.test(file) || tests.test(file)) continue;
    if (!/^(?:(?:__app_modules\/[^/]+\/[^/]+|__capabilities\/[^/]+)\/(?:browser|server|portable|shared|services|cli)\/|frontend\/src\/|__backend\/src\/)/.test(file)) continue;
    const owner = moduleOwner.exec(file)?.[1];
    const provider = owner?.startsWith('__capabilities/');
    const shell = file.startsWith('frontend/src/');
    if (!ctx.full && !ctx.changed?.has(file) && !shell && !/\/(?:browser|server|portable|src|src\/composition)\/[^/]+$/.test(file)
        && !(provider && entries.has(file) && file.includes('/browser/'))) continue;
    const source = ctx.read(file);
    if (!provider && !mayCross(file, owner, source)) continue;
    const body = statements(ctx, file, source);
    if (provider && entries.has(file)) {
      const names = exportedNames(body);
      exports.set(file, names);
      if (facade.test(file) && !names.size) findingsFor(file).push({
        subject: file, path: file, code: 'empty-entry', message: 'Public interface has no exports.',
        remedy: 'Export the reviewed public names explicitly.',
      });
    }
    for (const { request, declaration: node } of moduleRequests(body, source)) {
      if (!request.startsWith('.') && !request.startsWith('#')) continue;
      const resolved = resolve(file, request);
      if (shell && request.startsWith('#frontend/') && !resolved) {
        findingsFor(file).push({subject:request, path:file, code:'frontend-alias',
          message:'The root #frontend import alias is unavailable inside the frontend package.',
          remedy:'Use a relative path to the shared UI module inside frontend/src.'});
        continue;
      }
      if (!resolved) continue;
      const target = resolveBrowser(ctx, file, resolved);
      const other = moduleOwner.exec(target)?.[1];
      const add = (code: string, message: string, remedy: string, name = '') => findingsFor(other ? target : file)
        .push({subject: `${file} -> ${target}${name}`, path: file, code, message, remedy});
      if (provider && target.startsWith('__app_modules/')) {
        add('direction', `A capability depends on an application at ${target}.`, 'Move the binding to composition and inject it.');
        continue;
      }
      if (!other || (other === owner && !facade.test(file))) continue;
      if (other !== owner && !entries.has(target)) {
        add('private-entry', `Cross-owner import uses private file ${target}.`, 'Import a reviewed public entry in the provider’s owner entry policy.');
        continue;
      }
      if (!ctx.files.has(target)) {
        add('missing-target', `Missing target ${target}.`, 'Restore the implementation or fix the public interface.');
        continue;
      }
      if (!code.test(target) || !node || request.includes('?')) continue;
      if (!exports.has(target)) exports.set(target, exportedNames(statements(ctx, target)));
      const names = exports.get(target)!;
      const typeOnly = node.type === 'ImportDeclaration' ? node.importKind === 'type' : node.exportKind === 'type';
      for (const part of node.specifiers) {
        const key = part.type === 'ImportSpecifier' ? part.imported : part.type === 'ExportSpecifier' ? part.local : null;
        const name = part.type === 'ImportDefaultSpecifier' ? 'default' : key?.type === 'Identifier' ? key.name : key?.value;
        if (!name) continue;
        const needsType = typeOnly || (part.type === 'ImportSpecifier' && part.importKind === 'type')
          || (part.type === 'ExportSpecifier' && part.exportKind === 'type');
        const binding = names.get(name) ?? (name !== 'default' ? names.get('*') : undefined);
        if (!binding)
          add('missing-export', `${target} does not export ${name}.`, 'Use an exported name or restore the reviewed export.', `#${name}`);
        else if (binding === 'type' && !needsType)
          add('type-only-export', `${target} exposes ${name} only as a type.`,
            'Use import type or export type for a type reference, or provide a runtime export.', `#${name}`);
      }
    }
  }
}

export function check(ctx: Context): Outcome[] {
  const service: Outcome = {kind: 'capability', discovered: [], registered: [], findings: [], limits: [
    'Counts JS/TS providers and Android parts. Device profiles, installed permissions and builds are separate.',
  ]};
  const ui: Outcome = {kind: 'shared-ui', discovered: [], registered: [], findings: [], limits: [
    'Counts capability browser owners. Runtime placements, accessibility, props and data flow require review.',
  ]};
  const scope = ctx.full ? 'Application and capability browser, server, portable, shared, services and CLI sources plus frontend/src and __backend/src' : 'Changed sources, top-level owner sources, frontend/src and capability browser entries';
  for (const result of [service, ui]) result.limits!.push(
    `${scope}, relative and local package imports including literal lazy loads. Computed paths, conditional aliases and wildcard names need review. The owner audit covers bundler aliases and cycles.`,
  );
  const findingsFor = (file: string) => (file.startsWith('frontend/src/') || capability.exec(file)?.[2] === 'browser' ? ui : service).findings;
  const entries = readOwnerEntries(ctx, findingsFor);
  const discovered = new Set<string>(), registered = new Set<string>();
  const browsers = new Set<string>(), publicBrowsers = new Set<string>();
  const androidNames = new Set<string>();
  for (const path of ctx.files) {
    const part = android.exec(path);
    if (part) {
      const [, dir, name] = part;
      if (path.endsWith('build.gradle')) discovered.add(dir);
      else {
        registered.add(dir);
        if (androidNames.has(name)) service.findings.push({subject: name, path, code: 'duplicate-android',
          message: 'Multiple owners declare this Android capability.', remedy: 'Keep one owner per Android capability name.'});
        androidNames.add(name);
        const doc = parseDocument(ctx.read(path), {strict: true, stringKeys: true, uniqueKeys: true});
        const entry = doc.get('entry');
        const malformed = doc.errors.length || doc.warnings.length || !isMap(doc.contents);
        if (malformed || (entry !== undefined && (typeof entry !== 'string' || !entry.trim()))
            || !!entry !== ctx.files.has(dir + '/payload/build.gradle'))
          service.findings.push({subject: dir, path, code: 'android-entry',
            message: malformed ? 'Invalid Android capability YAML.' : 'Android declaration does not match the payload.',
            remedy: 'Use one YAML mapping. Declare an entry for a payload and omit it for a shell-only part.'});
      }
    }
    const owner = capability.exec(path);
    if (!owner || !code.test(path) || tests.test(path)) continue;
    discovered.add(owner[1]);
    if (owner[2] === 'browser') browsers.add(owner[1] + '/browser');
    if (facade.test(path) && !entries.has(path)) findingsFor(path).push({
      subject: path, path, code: 'missing-entry', message: 'Public interface is absent from owner entry policy.',
      remedy: `Review and list the intended entry in ${policy}, or use a private filename.`,
    });
  }
  for (const file of entries) {
    const owner = capability.exec(file);
    if (!owner) continue;
    registered.add(owner[1]);
    if (owner[2] === 'browser' && code.test(file)) publicBrowsers.add(owner[1] + '/browser');
  }
  service.discovered = [...discovered].sort();
  service.registered = [...registered].sort();
  ui.discovered = [...browsers].sort();
  ui.registered = [...publicBrowsers].sort();
  inspectImports(ctx, entries, findingsFor);
  return [service, ui];
}
