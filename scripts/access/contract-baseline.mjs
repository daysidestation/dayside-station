// The reviewed permissions, one file per service in api-contract-baseline/. A service
// too large for one file continues in `<service>~2.json`, `<service>~3.json` and so on.
// Each operation is one line, so a diff shows exactly which one changed.
// `_gaps.json` exists only while some operation is allowed to lack a declaration.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BASELINE_DIR = 'scripts/access/api-contract-baseline';
const root = fileURLToPath(new URL('./api-contract-baseline', import.meta.url));
const GAPS = '_gaps.json';
// Below the public tree's limit for a text file, with room for the next few routes.
const FILE_BYTES = 80 * 1024;

const optionalArrays = ['effects', 'defaultRoles', 'sharedWith', 'browserEntryOwners'];
function validPermission(row) {
  return typeof row?.id === 'string' && Array.isArray(row.operations)
    && optionalArrays.every(field => row[field] === undefined || Array.isArray(row[field]));
}

function validGap(row) {
  return Array.isArray(row?.key) && Number.isSafeInteger(row.count) && row.count > 0;
}

function assemble(names, read, historical = false) {
  const baseline = { gaps: [], permissions: [] };
  for (const name of names) {
    try {
      const entries = JSON.parse(read(name));
      if (!Array.isArray(entries) || !entries.every(name === GAPS ? validGap : validPermission)) {
        throw new Error('Invalid reviewed baseline file');
      }
      if (name === GAPS) baseline.gaps = entries;
      else baseline.permissions.push(...entries);
    } catch (error) {
      if (!historical) throw error;
      // Retain other files, especially an independently readable gap allowance.
      baseline.incomplete = true;
    }
  }
  return baseline;
}

export function readBaseline(directory = root) {
  const names = readdirSync(directory).filter(name => name.endsWith('.json')).sort();
  return assemble(names, name => readFileSync(join(directory, name), 'utf8'));
}

/** The baseline as committed at `ref`, or null when that commit has none in this form. */
export function readBaselineAt(ref, { historical = false } = {}) {
  const git = args => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const names = git(['ls-tree', '--name-only', ref, '--', BASELINE_DIR + '/']).split('\n')
    .filter(path => path.endsWith('.json')).map(path => path.slice(BASELINE_DIR.length + 1));
  return names.length ? assemble(names, name => git(['show', `${ref}:${BASELINE_DIR}/${name}`]), historical) : null;
}

const lines = (rows, indent) => rows.length ? '[\n' + rows.map(row => indent + '  ' + row).join(',\n') + '\n' + indent + ']' : '[]';

function printPermission(permission) {
  const fields = Object.entries(permission).map(([key, value]) => '    ' + JSON.stringify(key) + ': '
    + (key === 'operations' ? lines(value.map(operation => JSON.stringify(operation)), '    ') : JSON.stringify(value)));
  return '{\n' + fields.join(',\n') + '\n  }';
}

// Whole permissions per file, in order, so adding one moves as few lines as possible.
function printService(service, rows) {
  const parts = [[]];
  let size = 0;
  for (const text of rows.sort((a, b) => a.id < b.id ? -1 : 1).map(printPermission)) {
    if (size && size + text.length > FILE_BYTES) { parts.push([]); size = 0; }
    parts.at(-1).push(text);
    size += text.length;
  }
  return parts.map((part, index) => [`${service}${index ? '~' + (index + 1) : ''}.json`, lines(part, '') + '\n']);
}

export function writeBaseline({ gaps = [], permissions }, directory = root) {
  const services = new Map();
  for (const permission of permissions) {
    const { serviceId } = permission;
    if (!/^[a-z0-9][a-z0-9.-]*$/.test(serviceId ?? '')) throw new Error('No file name for the service of ' + permission.id);
    services.set(serviceId, [...services.get(serviceId) ?? [], permission]);
  }
  const files = new Map([...services].flatMap(([service, rows]) => printService(service, rows)));
  if (gaps.length) files.set(GAPS, lines(gaps.map(gap => JSON.stringify(gap)), '') + '\n');
  mkdirSync(directory, { recursive: true });
  for (const name of readdirSync(directory)) if (name.endsWith('.json') && !files.has(name)) unlinkSync(join(directory, name));
  for (const [name, text] of files) {
    const path = join(directory, name);
    if (!existsSync(path) || readFileSync(path, 'utf8') !== text) writeFileSync(path, text);
  }
}
