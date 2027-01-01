import yaml from 'js-yaml';
import { isRecord } from './canonicalJson.mjs';

export class RecursiveAliasError extends Error {}

// Recursive YAML aliases cannot be expanded or returned as JSON. A shared
// sibling alias is valid and only needs to be checked once.
export function decodeConfigYaml(text) {
  const value = yaml.load(text);
  const active = new WeakSet();
  const checked = new WeakSet();
  function visit(node) {
    if ((!Array.isArray(node) && !isRecord(node)) || checked.has(node)) return;
    if (active.has(node)) throw new RecursiveAliasError('Remove the recursive YAML alias.');
    active.add(node);
    for (const child of Object.values(node)) visit(child);
    active.delete(node);
    checked.add(node);
  }
  visit(value);
  return value;
}

// Optional fields used during installation. Keep owner extensions intact and
// accept both string and object roster entries inside Fitness user groups.
const fields = {
  agenda: { enabled: 'boolean', program_jobs: 'boolean' },
  devices: { devices: 'mapping' },
  school: { 'gate.devices': 'list' },
  'party-games': { buzzers: 'list of mappings' },
  notifications: { quiet_hours: 'mapping', cooldowns: 'mapping' },
  fitness: { users: 'mapping', selectors: 'list', equipment: 'list' },
};
const checks = {
  mapping: isRecord,
  list: Array.isArray,
  'list of mappings': value => Array.isArray(value) && value.every(isRecord),
  boolean: value => typeof value === 'boolean',
};

function shapeError(key, type) {
  return { code: 'config.shape.invalid', key, remedy: `Use a YAML ${type} for ${key === '$' ? 'the document' : key}.` };
}

// Admin validates the original YAML without reading reference targets. Boot
// and reload validate the expanded values. Neither mutates the supplied tree.
export function appConfigProblem(app, value, { raw = false } = {}) {
  if (!isRecord(value)) return shapeError('$', 'mapping');
  for (const [key, type] of Object.entries(fields[app] ?? {})) {
    const item = key.split('.').reduce((node, part) => node?.[part], value);
    if (item == null) continue;
    if (raw && isRecord(item) && Object.keys(item).length === 1 && Object.hasOwn(item, '$ref')) continue;
    if (!checks[type](item)) return shapeError(key, type);
  }
  return null;
}
