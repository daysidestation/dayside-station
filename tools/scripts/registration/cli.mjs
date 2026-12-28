import { parse } from '@babel/parser';
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PUBLIC_OWNER_ENTRIES } from '../owner-entry-policy.mjs';
import { discover } from './read.mjs';
import { resolve } from './resolve.mjs';
import { emit } from './emit.mjs';
import { publish } from './write.mjs';

const cli = fileURLToPath(import.meta.url);
const repository = join(dirname(cli), '../../..');
const icons = '@tabler/icons-react';

function exportedNames(file) {
  const {program} = parse(readFileSync(file, 'utf8'), {sourceFilename:file, sourceType:'module', plugins:['jsx']});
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

function entryExports(root, records) {
  const allowed = new Map();
  for (const {path, manifest} of records) {
    for (const app of manifest.experiences) {
      for (const entry of [app.entry, app.icon, app.launch?.entry, app.launch?.participant, app.widget?.entry]) {
        if (!entry) continue;
        if (entry.file === icons) {
          if (entry !== app.icon || !/^Icon\w+$/.test(entry.exported)) throw new Error(path + ' invalid icon reference');
          if (!allowed.has(icons)) {
            const dir = join(repository, 'frontend/node_modules', icons);
            const {module} = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
            allowed.set(icons, exportedNames(join(dir, module)));
          }
          continue;
        }
        const target = posix.join(posix.dirname(path), entry.file);
        if (!PUBLIC_OWNER_ENTRIES.has(target) || !/\/(browser|portable)\//.test(target)) continue;
        if (allowed.has(target)) continue;
        const file = join(root, target);
        if (realpathSync(file) !== file) throw new Error(path + ' unexpected entry symlink ' + target);
        allowed.set(target, exportedNames(file));
      }
    }
  }
  return allowed;
}

export async function main(root, {check}) {
  root = realpathSync(root);
  const records = discover(root);
  const model = resolve(records, {reserved: [], exports: entryExports(root, records)});
  await publish(root, emit(model), {check});
}

if (process.argv[1] === cli) await main(repository, {check: process.argv.includes('--check')});
