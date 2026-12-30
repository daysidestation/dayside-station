#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync, lstatSync, writeFileSync } from 'node:fs';
import { resolve, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { stringify } from 'yaml';
import { inventoryOwnerIndex } from './api-inventory.mjs';
import { expandContractManifest, documentationDecisions } from '#composition/access/contractManifest.mjs';

function containedDirectory(root, ownerDir) {
  const directory = realpathSync(resolve(root, ownerDir));
  if (!directory.startsWith(root + sep) || !statSync(directory).isDirectory()) {
    throw new Error(`Owner root is outside the checkout or is not a directory: ${ownerDir}`);
  }
  return directory;
}

function proposedId(owner, row) {
  const identity = JSON.stringify([owner, row.channel, row.operation, ...(row.channel === 'http' ? [] : [row.surfaceId])]);
  const digest = createHash('sha256').update(identity).digest('hex').slice(0, 24);
  // Owner roots can start with underscores (for example __backend), but
  // operation IDs must start with a letter or digit. The digest retains the
  // full owner path, so equal normalized labels remain distinct.
  const label = (owner.split('/').at(-1).replace(/^[^A-Za-z0-9]+/, '') || 'owner').slice(0, 45);
  return `${label}.${row.channel}.${digest}`;
}

function proposalOperation(owner, row, sharedActions) {
  const { surfaceId, channel, operation, variant = '', action, legacyAction } = row;
  const binding = action ?? legacyAction;
  return {
    surfaceId, channel, operation, variant, action: null,
    operationId: proposedId(owner, row), access: 'unresolved',
    reason: `Review permission (${binding ?? 'unresolved'}), resolver, scope, defaultRoles, effects and access: unresolved.${variant ? ' Selector location and field: unresolved.' : ''}`
      + ' Decide ' + documentationDecisions.join(', ') + ' for this variant.'
      + (sharedActions.has(binding) ? ' Observed across owner roots. Review one canonical permission, sharedWith and permissionRef with both owners.' : ''),
    ...(variant ? { selector: { in: channel === 'http' ? 'body' : 'payload', name: 'unresolved', value: variant } } : {}),
    ...(channel === 'http' ? { http: { responses: { default: { description: 'unresolved' } } } } : {}),
  };
}

function proposalTests(operations) {
  const cases = operations.flatMap(row => ['allow', 'deny'].map(decision => {
    const name = `${row.operationId} ${row.operation}${row.variant ? ` [${row.variant}]` : ''} ${decision}`;
    return `it.todo(${JSON.stringify(name)});`;
  }));
  return ['import { it } from \'vitest\';', '', '// Replace TODOs with isolated allow/deny integration tests after access review.', ...cases, ''].join('\n');
}

function exists(path) {
  try { lstatSync(path); return true; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

export function scaffoldApiContract({ owner, mode = 'dry-run', inventory, root = process.cwd() }) {
  if (!['dry-run', 'write'].includes(mode)) throw new Error(`Unknown scaffold mode: ${mode}`);
  if (!owner) throw new Error('An owner is required');
  if (!Array.isArray(inventory?.rows) || !inventory.rows.length) throw new Error('Empty API inventory');
  const checkout = realpathSync(root);
  const index = inventoryOwnerIndex(inventory.rows);
  const actionOwners = new Map();
  for (const row of inventory.rows) {
    if (row.observed !== true || !row.action || !row.mountedBinding || !row.sourceOwner) continue;
    const owners = actionOwners.get(row.action) ?? new Set();
    owners.add(row.sourceOwner);
    actionOwners.set(row.action, owners);
  }
  const sharedActions = new Set([...actionOwners].filter(([, owners]) => owners.size > 1).map(([action]) => action));
  const selectedRoots = new Set(index.filter(entry => entry.root && (entry.owner === owner || entry.root === owner)).map(entry => entry.root));
  const batches = new Map();
  const skipped = [];
  for (const row of inventory.rows) {
    const registered = index.find(entry => entry.owner === row.owner && entry.source === (row.source ?? null));
    const ownerDir = registered?.root;
    if (row.owner !== owner && !selectedRoots.has(ownerDir)) continue;
    const duplicate = inventory.issues?.some(issue => (issue.source == null || issue.source === row.source) && (
      issue.code === 'duplicate' && issue.operation === row.operation
      || issue.code === 'opaque' && row.channel === 'http' && issue.operation === row.operation.split(' ').slice(1).join(' ')
    ));
    if (row.observed !== true || row.ambiguous || duplicate || !ownerDir) {
      skipped.push({ source: row.source ?? null, operation: row.operation, variant: row.variant ?? '',
        reason: row.observed !== true ? 'unmounted' : row.ambiguous || duplicate ? 'ambiguous' : 'unknown owner root' });
      continue;
    }
    const entries = batches.get(ownerDir) ?? [];
    entries.push(row);
    batches.set(ownerDir, entries);
  }
  if (!batches.size) throw new Error(`No unambiguous observed operations with a registered root for ${owner}`);
  const proposals = [];
  const writes = [];
  const collisions = [];
  // Resolve all destinations before modifying any file.
  const directories = [...batches.keys()].sort().map(ownerDir => [ownerDir, containedDirectory(checkout, ownerDir)]);
  for (const [ownerDir, directory] of directories) {
    const rows = batches.get(ownerDir);
    const operations = rows.map(row => proposalOperation(ownerDir, row, sharedActions))
      .sort((a, b) => JSON.stringify([a.channel, a.operation, a.variant, a.surfaceId]).localeCompare(JSON.stringify([b.channel, b.operation, b.variant, b.surfaceId]), 'en'));
    const proposal = { version: 1, owner: ownerDir, permissions: [], operations };
    const { errors } = expandContractManifest(proposal);
    if (errors.length) throw new Error(`Invalid scaffold proposal for ${ownerDir}: ${errors.join(', ')}`);
    const files = {
      'api.contract.yml': '# Proposal only. Review unresolved decisions before registration.\n'
        + '# publication.visibility (published, internal or withheld). Explain exclusions with publication.reason.\n'
        + '# stability (stable, experimental or deprecated). Choose sandbox.support with an adapter or a reason.\n'
        + '# documentation needs resource, group, title and summary. Link guide and related IDs where applicable.\n'
        + stringify(proposal),
      'api.contract.test.mjs': proposalTests(operations),
    };
    const sources = [...new Set(rows.map(row => row.source ?? null))].sort();
    for (const [file, bytes] of Object.entries(files)) {
      const destination = resolve(directory, file);
      const path = relative(checkout, destination);
      proposals.push({ path, bytes, sources });
      const preserved = () => collisions.push({ path, sources, remediation: 'Merge the proposal manually into the existing file.' });
      if (exists(destination)) { preserved(); continue; }
      if (mode !== 'write') continue;
      try {
        writeFileSync(destination, bytes, { flag: 'wx' });
        writes.push(path);
      } catch (error) {
        if (error.code === 'EEXIST') preserved();
        else throw error;
      }
    }
  }
  return { owner, mode, proposals, writes, collisions, skipped };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values } = parseArgs({ options: {
      owner: { type: 'string' }, inventory: { type: 'string', default: '/tmp/api-inventory.json' },
      'dry-run': { type: 'boolean' }, write: { type: 'boolean' },
    } });
    if (values.write && values['dry-run']) throw new Error('Choose either --dry-run or --write');
    const inventory = JSON.parse(readFileSync(values.inventory, 'utf8'));
    const result = scaffoldApiContract({ owner: values.owner, mode: values.write ? 'write' : 'dry-run', inventory });
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  } catch (error) {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  }
}
