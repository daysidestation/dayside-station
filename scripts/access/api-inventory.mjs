#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const channels = ['http', 'ws', 'mqtt', 'job', 'cli', 'spa'];
import { inventory } from '../../__backend/src/5_composition/access/operationInventory.mjs';
export { inventory };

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
