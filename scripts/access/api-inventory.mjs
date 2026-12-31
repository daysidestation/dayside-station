#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { checkSurfaceCoverage, inventoryCatalog } from '../../__backend/src/5_composition/access/surfaceCatalog.mjs';
import { captureProvenance } from './preflight/provenance.mjs';
import { distinctCounts, withAssemblies } from './preflight/assemblies.mjs';
import { PUBLIC_OWNER_ENTRIES } from '../../tools/scripts/owner-entry-policy.mjs';

const channels = ['http', 'ws', 'mqtt', 'job', 'cli', 'spa'];
import { inventory } from '../../__backend/src/5_composition/access/operationInventory.mjs';
export { inventory };

// A canonical registered module owner takes precedence over its mounting
// source (which can be a composition adapter). Legacy labels are joined to
// their module root through the recorded router registration source.
function moduleRoot(path) {
  if (typeof path !== 'string' || !/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_.-]+)*$/.test(path)) return null;
  const parts = path.split('/');
  if (parts.some(part => part === '.' || part === '..')) return null;
  if (parts[0] === '__capabilities' && parts.length >= 2) return parts.slice(0, 2).join('/');
  if (parts[0] === '__app_modules' && parts.length >= 3) return parts.slice(0, 3).join('/');
  if (['__backend', 'frontend', 'shared', 'tools'].includes(parts[0])) return parts[0];
  return null;
}

// The same reviewed registry used by the owner boundary audit establishes
// which application and capability module roots exist. Core source trees
// are the explicit non-module roots recognized by runtime surface capture.
const registeredRoots = new Set([
  '__backend', 'frontend', 'shared', 'tools',
  ...[...PUBLIC_OWNER_ENTRIES].map(moduleRoot).filter(Boolean),
]);

export function inventoryOwnerIndex(rows) {
  const entries = new Map();
  for (const { owner, source = null } of rows) {
    if (!owner) continue;
    const explicit = moduleRoot(owner);
    const candidate = explicit === owner ? explicit : moduleRoot(source);
    const root = registeredRoots.has(candidate) ? candidate : null;
    const entry = { owner, source, root };
    entries.set(JSON.stringify(entry), entry);
  }
  return [...entries.values()].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b), 'en'));
}

function counts(rows) {
  const owners = [...new Set(rows.map(row => row.owner ?? '(missing)'))].sort();
  const count = entries => Object.fromEntries(channels.map(channel => [channel, entries.filter(row => row.channel === channel).length]));
  return { channels: count(rows), owners: Object.fromEntries(owners.map(owner => [owner, count(rows.filter(row => (row.owner ?? '(missing)') === owner))])) };
}

function sourceAudit() {
  try {
    return JSON.parse(execFileSync(process.execPath, ['tools/scripts/audit-api-route-surface.mjs'], { encoding: 'utf8' }));
  } catch (error) {
    if (error.status === 1 && error.stdout) return JSON.parse(error.stdout);
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values } = parseArgs({ options: { capture: { type: 'string' }, out: { type: 'string' } } });
    if (!values.capture || !values.out) throw new Error('Usage: api:inventory -- --capture <path> --out <file>');
    const capture = JSON.parse(readFileSync(values.capture, 'utf8'));
    const provenance = captureProvenance(capture);
    const result = inventory({ ...capture, sourceAudit: capture.sourceAudit ?? sourceAudit() });
    result.rows = withAssemblies(result.rows, capture.assemblies);
    const catalog = inventoryCatalog(capture.registrations);
    const coverage = checkSurfaceCoverage({ catalog, mounted: capture.mounted, opaque: capture.opaque });
    writeFileSync(values.out, JSON.stringify({ ...provenance, ...result, ownerIndex: inventoryOwnerIndex(result.rows), counts: { ...counts(result.rows), distinct: distinctCounts(result.rows) },
      bindings: capture.registrations.contracts ?? [], actions: capture.registrations.actions,
      registeredSurfaces: capture.registrations.surfaces, projections: capture.registrations.projections, coverage }, null, 2) + '\n');
  } catch (error) {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  }
}
