#!/usr/bin/env node
// Bring api-contract-baseline.json in line with the declared contracts, and
// print every permission it adds or changes so a person can review the diff.
// A removed permission is left for the check to report.
//
//   node scripts/access/rehearse-installed.mjs --capture-only CAPTURE.json
//   node scripts/access/api-inventory.mjs --capture CAPTURE.json --out INVENTORY.json
//   node scripts/access/update-api-contract-baseline.mjs INVENTORY.json
import { readFileSync, writeFileSync } from 'node:fs';
import { compileInventory } from './check-api-contracts.mjs';
const path = new URL('./api-contract-baseline.json', import.meta.url);
if (!process.argv[2]) { console.error('Usage: update-api-contract-baseline.mjs INVENTORY.json'); process.exit(2); }
const text = readFileSync(path, 'utf8'), base = JSON.parse(text);
const print = b => '{\n  "version": 1,\n  "gaps": [\n' + b.gaps.map(g => '    ' + JSON.stringify(g)).join(',\n') + '\n  ],\n  "permissions": '
  + JSON.stringify(b.permissions, null, 2).replace(/\n/g, '\n  ') + '\n}\n';
if (print(base) !== text) { console.log('format differs; not writing', Object.keys(base)); process.exit(1); }
const c = compileInventory(JSON.parse(readFileSync(process.argv[2])));
if (c.issues.length) { console.log(JSON.stringify(c.issues).slice(0, 1500)); process.exit(1); }
const declared = new Set(c.operations.map(o => o.channel + ' ' + o.operation));
const gone = base.gaps.filter(g => g.key[0] === 'missing-declaration' && declared.has(g.key[3] + ' ' + g.key[4]));
base.gaps = base.gaps.filter(g => !gone.includes(g));
const byId = new Map(base.permissions.map(p => [p.id, p]));
const keys = Object.keys(base.permissions[0]);
for (const p of c.permissions) {
  const next = Object.fromEntries([...new Set([...keys, 'authority', 'owner', 'sharedWith', 'browserEntryOwners'])].filter(k => p[k] !== undefined && (k !== 'owner' || p.sharedWith || p.browserEntryOwners)).map(k => [k, p[k]]));
  const old = byId.get(p.id);
  const ops = x => new Set((x?.operations ?? []).map(o => o.operation));
  const a = ops(old), b = ops(next);
  const added = [...b].filter(x => !a.has(x)), removed = [...a].filter(x => !b.has(x));
  if (old && !added.length && !removed.length) continue;
  console.log(old ? 'changed' : 'new', p.id, 'roles', JSON.stringify(p.defaultRoles), 'added', added, 'removed', removed);
  if (old) base.permissions[base.permissions.indexOf(old)] = next; else base.permissions.push(next);
}
writeFileSync(path, print(base)); console.log('gaps', base.gaps.length, 'retired', gone.length);
