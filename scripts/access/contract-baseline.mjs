// The reviewed permissions, one file per service in api-contract-baseline/.
// Each operation is one line, so a diff shows exactly which one changed.
// `_gaps.json` exists only while some operation is allowed to lack a declaration.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BASELINE_DIR = 'scripts/access/api-contract-baseline';
const root = fileURLToPath(new URL('./api-contract-baseline', import.meta.url));
const GAPS = '_gaps.json';

function assemble(files) {
  const baseline = { gaps: [], permissions: [] };
  for (const [name, text] of files) {
    const entries = JSON.parse(text);
    if (name === GAPS) baseline.gaps = entries;
    else baseline.permissions.push(...entries);
  }
  return baseline;
}

export function readBaseline(directory = root) {
  return assemble(readdirSync(directory).filter(name => name.endsWith('.json')).sort()
    .map(name => [name, readFileSync(join(directory, name), 'utf8')]));
}

/** The baseline as committed at `ref`, or null when that commit has none in this form. */
export function readBaselineAt(ref) {
  const git = args => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const paths = git(['ls-tree', '--name-only', ref, '--', BASELINE_DIR + '/']).split('\n').filter(path => path.endsWith('.json'));
  return paths.length ? assemble(paths.map(path => [path.slice(BASELINE_DIR.length + 1), git(['show', `${ref}:${path}`])])) : null;
}

const lines = (rows, indent) => rows.length ? '[\n' + rows.map(row => indent + '  ' + row).join(',\n') + '\n' + indent + ']' : '[]';

function printPermission(permission) {
  const fields = Object.entries(permission).map(([key, value]) => '    ' + JSON.stringify(key) + ': '
    + (key === 'operations' ? lines(value.map(operation => JSON.stringify(operation)), '    ') : JSON.stringify(value)));
  return '{\n' + fields.join(',\n') + '\n  }';
}

export function writeBaseline({ gaps = [], permissions }, directory = root) {
  const services = new Map();
  for (const permission of permissions) {
    const { serviceId } = permission;
    if (!/^[a-z0-9][a-z0-9.-]*$/.test(serviceId ?? '')) throw new Error('No file name for the service of ' + permission.id);
    services.set(serviceId + '.json', [...services.get(serviceId + '.json') ?? [], permission]);
  }
  const files = new Map([...services].map(([name, rows]) => [name,
    lines(rows.sort((a, b) => a.id < b.id ? -1 : 1).map(printPermission), '') + '\n']));
  if (gaps.length) files.set(GAPS, lines(gaps.map(gap => JSON.stringify(gap)), '') + '\n');
  mkdirSync(directory, { recursive: true });
  for (const name of readdirSync(directory)) if (name.endsWith('.json') && !files.has(name)) unlinkSync(join(directory, name));
  for (const [name, text] of files) {
    const path = join(directory, name);
    if (!existsSync(path) || readFileSync(path, 'utf8') !== text) writeFileSync(path, text);
  }
}
