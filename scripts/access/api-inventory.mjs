#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const channels = ['http', 'ws', 'mqtt', 'job', 'cli', 'spa'];
const key = row => JSON.stringify([row.surfaceId, row.channel, row.operation, row.variant ?? '']);
const compare = (a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b), 'en');

export function inventory(capture) {
  if (!Array.isArray(capture?.mounted) || !capture.mounted.length) throw new Error('Empty operation capture');
  const registrations = capture.registrations?.surfaces;
  if (!Array.isArray(registrations)) throw new Error('Missing surface registrations');
  const issues = [];
  const rows = [];
  const report = (code, row) => issues.push({ code, source: row.source ?? null, operation: row.mountedOperation ?? row.operation ?? row.parentPath ?? null });
  const registered = new Map();
  for (const row of registrations) {
    if (registered.has(key(row))) report('duplicate', row);
    else registered.set(key(row), row);
  }
  const observed = new Set();
  const matched = new Set();
  for (const mount of capture.mounted) {
    const variants = mount.variants ?? [mount.variant ?? ''];
    if (!variants.length) report('opaque', mount);
    for (const variant of variants) {
      const row = { ...mount, variant };
      const identity = key({ ...row, operation: row.mountedOperation ?? row.operation });
      if (observed.has(identity)) { report('duplicate', row); continue; }
      observed.add(identity);
      const entry = registered.get(identity);
      if (entry) matched.add(identity);
      else report('unmapped', row);
      const owner = entry?.owner ?? row.owner ?? row.sourceOwner ?? null;
      if (!owner) report('missing-owner', row);
      rows.push({ owner, surfaceId: row.surfaceId, channel: row.channel, operation: row.mountedOperation ?? row.operation,
        variant, action: entry?.action ?? null, source: row.source ?? entry?.source ?? null });
    }
  }
  for (const [identity, entry] of registered) {
    if (matched.has(identity)) continue;
    report('unmounted', entry);
    if (!entry.owner) report('missing-owner', entry);
    rows.push({ owner: entry.owner ?? null, surfaceId: entry.surfaceId, channel: entry.channel, operation: entry.operation,
      variant: entry.variant ?? '', action: entry.action ?? null, source: entry.source ?? null });
  }
  for (const row of capture.opaque ?? []) report('opaque', row);
  for (const { route } of capture.sourceAudit?.added ?? []) {
    const [method, path] = route.split(' ');
    if (method === 'USE') continue;
    if (!capture.mounted.some(row => {
      const operation = row.mountedOperation ?? row.operation;
      return row.channel === 'http' && operation.startsWith(method + ' ') && operation.endsWith(path);
    })) {
      report('source-unmounted', { source: 'tools/scripts/audit-api-route-surface.mjs', operation: route });
    }
  }
  for (const { route } of capture.sourceAudit?.removed ?? []) {
    report('source-removed', { source: 'tools/scripts/audit-api-route-surface.mjs', operation: route });
  }
  rows.sort((a, b) => compare([a.channel, a.operation, a.variant, a.surfaceId, a.owner, a.source], [b.channel, b.operation, b.variant, b.surfaceId, b.owner, b.source]));
  issues.sort(compare);
  return { rows, issues };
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
    const result = inventory({ ...capture, sourceAudit: capture.sourceAudit ?? sourceAudit() });
    writeFileSync(values.out, JSON.stringify({ ...result, counts: counts(result.rows) }, null, 2) + '\n');
  } catch (error) {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  }
}
