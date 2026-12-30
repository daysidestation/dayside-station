import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { operationKey } from '#composition/access/operationInventory.mjs';
import { httpPath } from '#composition/access/contractCatalog.mjs';
import { assemblyInventory } from './preflight/assemblies.mjs';
import { contractTree, declarationsAt } from './contract-tree.mjs';
import audit from './audit-owner-counts.json' with { type: 'json' };

const names = ['disabled', 'starter', 'reviewed', 'configured', 'single'];
// Only these HTTP routes depend on includeCatalog in app.mjs and mountAdministration.
const catalogOnly = new Set([
  'explorer.assumption.issue', 'explorer.assumption.revoke', 'explorer.catalog.list', 'explorer.catalog.head',
  'explorer.operation.explain', 'iam.catalog.list', 'iam.catalog.head', 'iam.targets.list', 'iam.targets.head',
  'iam.effective.explain',
]);
const channels = ['http', 'ws', 'job', 'cli', 'spa'];
const idOf = row => row.operationId + (row.variant ? '~' + row.variant : '');
const identity = ({ owner, surfaceId, channel, operation, operationId, variant = '', selector, access, action,
  installed, http }) => ({
  owner, surfaceId, channel, operation, operationId, variant, selector, access, action: action ?? null,
  conditional: installed === 'when-configured', alias: http?.optionalPath?.operationId,
});
const flatten = manifests => manifests.flatMap(({ owner, operations }) =>
  (Array.isArray(operations) ? operations : []).filter(Boolean).map(row => identity({ ...row, owner })));

function publications(row) {
  const { method, path, optionalParameter } = httpPath(row.operation,
    { refused: row.access === 'refused', unprotected: row.access !== 'protected' });
  const main = { operationId: row.operationId, method, path, variant: row.variant,
    access: row.access, action: row.action, selector: row.selector };
  if (!row.alias) return [main];
  return [main, { ...main, operationId: row.alias, registeredOperationId: row.operationId,
    path: path.slice(0, -optionalParameter.length - 3) || '/' }];
}

// A single-household capture contains only its additional routers. There is
// no separate Admin server for it. Admin describes declarations even when
// compilation is off. The starter installs only meeting routes for this owner.
function active(name, row) {
  if (name === 'disabled') return false;
  return name !== 'starter' || row.owner !== '__capabilities/device-dispatch' || row.operation.endsWith('/meetings/zoom');
}

export function reconcile({ revision, captures, manifests, previous, baseline = audit }) {
  const differences = [];
  const add = (assembly, cause, row = {}, next = 'Review the owner contract and recapture the assembly') => {
    differences.push({ assembly, cause, owner: row.owner ?? 'platform', next, id: row.id ?? (row.operationId && idOf(row)),
      channel: row.channel, operation: row.operation, surfaceId: row.surfaceId, variant: row.variant });
  };
  const owners = new Map(Object.entries(baseline.counts).map(([owner, before]) => [owner, { before, declared: 0, assemblies: {} }]));
  const rows = new Map();
  const ids = new Map();
  if (!manifests?.length) add('all', 'unknown-declarations');
  for (const manifest of manifests ?? []) {
    const { owner, invalid } = manifest;
    if (!owners.has(owner)) owners.set(owner, { before: 0, declared: 0, assemblies: {} });
    if (invalid) add('all', 'invalid-manifest', { owner }, 'Repair the manifest and repeat expansion');
    for (const row of flatten([manifest])) {
      const key = operationKey(row);
      const id = idOf(row);
      if (rows.has(key) || ids.has(id)) {
        add('all', 'duplicate-declaration', row);
        continue;
      }
      const malformed = !row.operationId || !row.surfaceId || !row.operation || !channels.includes(row.channel)
          || !['public', 'protected', 'refused'].includes(row.access);
      if (malformed) add('all', 'invalid-declaration', row);
      const record = { ...row, id, validity: invalid || malformed ? 'invalid' : 'valid', assemblies: {} };
      rows.set(key, record);
      ids.set(id, record);
      owners.get(owner).declared++;
    }
  }
  const assemblies = {};
  for (const name of names) {
    const report = captures?.[name];
    const { capturedAt, registrations, admin, published, publishedNonHttp } = report ?? {};
    const valid = report?.revision === revision && /^[0-9a-f]{40}$/.test(revision)
      && typeof capturedAt === 'string' && capturedAt.endsWith('Z') && Number.isFinite(Date.parse(capturedAt))
      && Array.isArray(report.mounted) && report.mounted.length && Array.isArray(report.opaque) && Array.isArray(registrations?.surfaces)
      && Array.isArray(published) && Array.isArray(publishedNonHttp)
      && (name === 'disabled' && registrations.contracts == null || Array.isArray(registrations.contracts))
      && (name === 'single' || (Array.isArray(admin?.rows) && admin.surveyed === true));
    assemblies[name] = { revision: report?.revision, capturedAt, status: valid ? 'surveyed' : 'unknown' };
    if (!valid) {
      add(name, 'incomplete-capture', {}, 'Repeat the clean capture on this revision');
      for (const row of rows.values()) row.assemblies[name] = { installation: 'unknown' };
      continue;
    }
    const survey = assemblyInventory(report);
    const opaque = survey.issues.some(issue => issue.code === 'opaque');
    if (opaque) assemblies[name].status = 'unknown';
    for (const issue of survey.issues) {
      if (['opaque', 'duplicate'].includes(issue.code)) add(name, issue.code, issue);
    }
    const mounted = survey.rows.filter(row => row.observed && row.channel !== 'mqtt');
    if (name !== 'single') {
      for (const channel of channels) if (!mounted.some(row => row.channel === channel)) add(name, 'missing-channel', { channel });
    }
    const index = (list, key, kind) => {
      const result = new Map();
      for (const item of list) {
        if (result.has(key(item))) add(name, 'duplicate-' + kind, item);
        result.set(key(item), item);
      }
      return result;
    };
    const mounts = index(mounted, operationKey, 'mount');
    const bindings = index(registrations.contracts ?? [], operationKey, 'binding');
    const model = index(admin?.rows ?? [], item => item.id, 'admin');
    const openApi = index(published, idOf, 'publication');
    const catalog = index(publishedNonHttp, operationKey, 'publication');
    for (const [key, row] of rows) {
      const observed = mounts.get(key);
      const bound = bindings.get(key);
      const shown = model.get(row.id);
      const expected = Boolean(observed && active(name, row));
      const state = row.assemblies[name] = {
        installation: observed ? 'mounted' : opaque ? 'unknown' : 'absent',
        admin: name === 'single' ? 'not-applicable' : !shown ? 'unknown' : shown.unchecked ? 'unchecked' : shown.access,
        bound: Boolean(bound), published: [],
      };
      const totals = owners.get(row.owner).assemblies;
      const counts = totals[name] ??= { mounted: 0, bound: 0, admin: 0, published: 0 };
      if (observed) counts.mounted++;
      if (bound) counts.bound++;
      if (shown) counts.admin++;
      if (name !== 'single' && (!shown || shown.channel !== row.channel || shown.operation !== row.operation
          || shown.access !== row.access || (shown.action ?? null) !== row.action)) add(name, shown ? 'admin-mismatch' : 'missing-admin', row);
      if (expected !== Boolean(bound)) add(name, expected ? 'missing-binding' : 'unexpected-binding', row);
      if (bound && (bound.operationId !== row.operationId || bound.owner !== row.owner || bound.access !== row.access
          || (bound.action ?? null) !== row.action || !isDeepStrictEqual(bound.selector, row.selector))) add(name, 'binding-mismatch', row);
      if (row.channel === 'http' && expected && row.validity === 'valid') {
        for (const entry of publications(row)) {
          const actual = openApi.get(idOf(entry));
          if (!actual) add(name, 'missing-publication', { ...row, operationId: entry.operationId, id: idOf(entry) });
          else {
            if (['method', 'path', 'registeredOperationId', 'access', 'selector'].some(k => !isDeepStrictEqual(actual[k], entry[k]))
                || (actual.action ?? null) !== entry.action) add(name, 'publication-mismatch', { ...row, id: idOf(entry) });
            state.published.push(idOf(entry));
            counts.published++;
          }
          openApi.delete(idOf(entry));
        }
        state.publicationSource = 'openApi';
      } else if (row.channel !== 'http' && expected) {
        const actual = catalog.get(key);
        const source = row.access === 'protected' ? 'permissions' : 'contractOperation';
        state.publicationSource = source;
        if (!actual) add(name, 'missing-publication', row);
        else {
          if (idOf(actual) !== row.id || actual.source !== source || actual.access !== row.access
              || (actual.action ?? null) !== row.action) add(name, 'publication-mismatch', row);
          state.published.push(idOf(actual));
          counts.published++;
        }
        catalog.delete(key);
      }
      mounts.delete(key);
      bindings.delete(key);
      model.delete(row.id);
    }
    for (const value of catalog.values()) add(name, 'undeclared-publication', value);
    for (const [kind, leftovers] of Object.entries({ mount: mounts, binding: bindings, admin: model, publication: openApi })) {
      for (const value of leftovers.values()) add(name, 'undeclared-' + kind, value);
    }
  }
  for (const row of rows.values()) {
    if (!['configured', 'single'].some(name => row.assemblies[name].installation === 'mounted')) add('union', 'uncaptured-declaration', row);
    // Losing a mount and its registration together must still be visible.
    if (!row.conditional && row.assemblies.single.installation !== 'mounted') {
      const requiresCatalog = row.channel === 'http' && row.owner === '__capabilities/iam' && catalogOnly.has(row.id);
      if (requiresCatalog && row.assemblies.disabled.installation === 'mounted') add('disabled', 'unexpected-catalog-mount', row);
      for (const name of ['disabled', 'starter', 'reviewed']) {
        if (name === 'disabled' && requiresCatalog) continue;
        if (row.assemblies[name].installation === 'absent') add(name, 'missing-required-mount', row);
      }
    }
  }
  const changes = [];
  if (!previous) add('audit', 'unknown-history', {}, 'Fetch the audit revision and rerun reconciliation');
  else {
    const before = flatten(previous);
    const historical = new Map(before.map(row => [idOf(row), row]));
    const counts = Object.fromEntries(previous.map(({ owner, operations }) => [owner, operations.length]));
    if (!isDeepStrictEqual(counts, baseline.counts) || historical.size !== before.length) add('audit', 'invalid-baseline');
    for (const id of new Set([...historical.keys(), ...ids.keys()])) {
      const was = historical.get(id);
      const now = ids.get(id);
      const fields = was && now ? Object.keys(was).filter(field => !isDeepStrictEqual(was[field], now[field])) : [];
      if (was && now && !fields.length) continue;
      changes.push({ id, owner: (now ?? was).owner, cause: !was ? 'added' : !now ? 'retired' : 'changed', fields,
        before: was, next: 'Review the operation change against the installed evidence' });
    }
  }
  return { revision, baseline: baseline.revision, assemblies, owners: Object.fromEntries(owners), rows: [...rows.values()],
    changes, differences, complete: differences.length === 0 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values: { capture, out } } = parseArgs({ options: { capture: { type: 'string' }, out: { type: 'string' } } });
  if (!capture || !out) throw new Error('Expected --capture <capture.json> --out <report.json>');
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const { readContractManifests } = await import('#composition/access/accessModelSources.mjs');
  let previous;
  try {
    const { paths, read } = contractTree(audit.revision);
    previous = declarationsAt(paths, read);
  } catch { /* A shallow checkout still gets current totals and an explicit gap. */ }
  const { captures } = JSON.parse(readFileSync(capture, 'utf8'));
  const result = reconcile({ revision, captures, manifests: readContractManifests(), previous });
  writeFileSync(out, JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify({ revision, rows: result.rows.length, differences: result.differences.length, changes: result.changes.length }));
  if (!result.complete) process.exitCode = 1;
}
