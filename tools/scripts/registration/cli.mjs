import babelTraverse from '@babel/traverse';
import { load } from 'js-yaml';
import { parse } from '@babel/parser';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PUBLIC_OWNER_ENTRIES } from '../owner-entry-policy.mjs';
import { discover } from './read.mjs';
import { resolve, shellTarget } from './resolve.mjs';
import { emit, fitnessFacade } from './emit.mjs';
import { publish } from './write.mjs';

const traverse = typeof babelTraverse === 'function' ? babelTraverse : babelTraverse.default;
const cli = fileURLToPath(import.meta.url);
const repository = join(dirname(cli), '../../..');
const icons = '@tabler/icons-react';

// These references become static imports in the launcher.
const iconExports = new Map([
  ['__app_modules/household/homeline/browser/assets.mjs', 'videocallIcon'],
  ['__app_modules/personal/gratitude/browser/assets.mjs', 'gratitudeIcon'],
  ['__app_modules/household/home/browser/assets/wrap-up-icon.mjs', 'default'],
  ['__app_modules/household/home/browser/assets/office-off-icon.mjs', 'default'],
]);
const participantExports = new Map([
  ['__capabilities/learning/portable/participantConsumer.mjs', 'LESSON_PARTICIPANT_KEY'],
  ['__app_modules/games/party-games/portable/participantConsumer.mjs', 'PARTY_GAMES_PARTICIPANT_KEY'],
]);

function exportedNames(source, file) {
  const {program} = parse(source, {sourceFilename:file, sourceType:'module', plugins:['jsx']});
  const names = [];
  for (const node of program.body) {
    if (node.type === 'ExportDefaultDeclaration') names.push('default');
    if (node.type !== 'ExportNamedDeclaration') continue;
    for (const {exported} of node.specifiers) names.push(exported.name ?? exported.value);
    if (node.declaration?.id) names.push(node.declaration.id.name);
    for (const {id} of node.declaration?.declarations ?? []) {
      if (id.type === 'Identifier') names.push(id.name);
    }
  }
  return names;
}

function entryExports(records, read, publicEntries) {
  const allowed = new Map();
  for (const {path, manifest} of records) {
    for (const app of manifest.experiences) {
      for (const [role, entry] of Object.entries({
        entry: app.entry, icon: app.icon, 'launch.entry': app.launch?.entry,
        'launch.participant': app.launch?.participant, 'widget.entry': app.widget?.entry,
        'launch.placeholder': app.launch?.placeholder, 'widget.placeholder': app.widget?.placeholder,
      })) {
        if (!entry) continue;
        if (entry.file === icons) {
          if (role !== 'icon' || !/^Icon\w+$/.test(entry.exported)) throw new Error(path + ' invalid icon reference');
          if (!allowed.has(icons)) {
            const dir = join(repository, 'frontend/node_modules', icons);
            const {module} = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
            const file = join(dir, module);
            allowed.set(icons, exportedNames(readFileSync(file, 'utf8'), file));
          }
          continue;
        }
        const adapter = shellTarget(path, entry.file, role);
        const target = adapter ?? posix.join(posix.dirname(path), entry.file);
        // Authorization is per role, even when another role already cached this file.
        if (role === 'icon' && (adapter ? 'default' : iconExports.get(target)) !== entry.exported)
          throw new Error(path + ' icon unapproved entry ' + target + ' export ' + entry.exported);
        if (role === 'launch.participant' && participantExports.get(target) !== entry.exported)
          throw new Error(path + ' launch.participant unapproved entry ' + target + ' export ' + entry.exported);
        if (target === fitnessFacade) {
          const localLaunch = entry === app.launch?.entry && !app.launch.appContainer &&
            app.launch.modes.length === 1 && app.launch.modes[0] === 'fitness';
          if (manifest.owner !== 'fitness' || !app.id.startsWith('fitness:') ||
              (!localLaunch && entry !== app.widget?.entry && entry !== app.widget?.placeholder && entry !== app.launch?.placeholder))
            throw new Error(path + ' unapproved entry for Fitness facade');
        } else if (!adapter && (!publicEntries.has(target) || !/\/(browser|portable)\//.test(target))) continue;
        if (allowed.has(target)) continue;
        const source = read(target);
        allowed.set(target, adapter && target.endsWith('.svg') ? ['default'] : exportedNames(source, target));
      }
    }
  }
  return allowed;
}

// Reserve only routes still owned by the shell, never last generation's fragments.
function reservedRoutes(source) {
  const routes = [{path: '/pair'}];
  const ast = parse(source, {sourceType:'module', plugins:['jsx']});
  traverse(ast, {
    JSXOpeningElement(node) {
      if (node.node.name.name !== 'Route') return;
      const path = node.node.attributes.find(a => a.name?.name === 'path')?.value;
      if (!path) return;
      if (path.type === 'StringLiteral') routes.push({path: path.value});
      else {
        const map = node.findParent(p => p.isCallExpression())?.node;
        const paths = map?.callee?.object?.elements;
        if (map?.callee.property?.name !== 'map' || !paths?.every(p => p?.type === 'StringLiteral'))
          throw new Error('Unsupported shell route in frontend/src/main.jsx');
        routes.push(...paths.map(p => ({path:p.value})));
      }
    },
  });
  return routes;
}

// Snapshot callers supply policy sets from the same revision as their manifests.
// The native command defaults to the checkout's policy and loading exceptions.
/**
 * @param {string} [shell]
 * @param {unknown[]} [operations]
 * @param {{publicEntries?: ReadonlySet<string>, placeholderDebt?: ReadonlySet<string>}} [policies]
 */
export function compileRegistrations(records, read, shell, operations, policies = {}) {
  const reserved = shell === undefined ? [] : reservedRoutes(shell);
  const {publicEntries = PUBLIC_OWNER_ENTRIES, placeholderDebt} = policies;
  const model = resolve(records, {reserved, exports: entryExports(records, read, publicEntries), placeholderDebt});
  return emit(model, operations);
}

export async function main(root, {check}) {
  root = realpathSync(root);
  const records = discover(root);
  const shell = join(root, 'frontend/src/main.jsx');
  const contract = join(root, 'frontend/api.contract.yml');
  const source = existsSync(shell) ? readFileSync(shell, 'utf8') : undefined;
  const operations = existsSync(shell) || existsSync(contract) ? load(readFileSync(contract, 'utf8')).operations ?? [] : undefined;
  function read(target) {
    const file = join(root, target);
    if (realpathSync(file) !== file) throw new Error('Unexpected entry symlink ' + target);
    return readFileSync(file, 'utf8');
  }
  await publish(root, compileRegistrations(records, read, source, operations), {check});
}

if (process.argv[1] === cli) await main(repository, {check: process.argv.includes('--check')});
