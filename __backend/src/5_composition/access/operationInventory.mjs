import { matchesRegisteredDispatch } from './registeredDispatch.mjs';
import { matchesBrowserRegistration } from './browserEntryContract.mjs';

const key = row => JSON.stringify([row.surfaceId, row.channel, row.operation, row.variant ?? '']);
export { key as operationKey };
const compare = (a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b), 'en');

// Runtime inventory also expands a registered parent so legacy adapters
// can resolve a policy. For assembly membership only the survey can supply
// selectors. Keep explicit parents, duplicates and opaque selector lists.
export function assemblyInventory(report) {
  const mounted = report.mounted.flatMap(mount => {
    if (!mount.variants?.length) return [mount];
    const { variants, ...route } = mount;
    return variants.map(variant => ({ ...route, variant }));
  });
  return inventory({ ...report, mounted });
}

export function inventory(capture) {
  if (!Array.isArray(capture?.mounted) || !capture.mounted.length) throw new Error('Empty operation capture');
  const registrations = capture.registrations?.surfaces;
  if (!Array.isArray(registrations)) throw new Error('Missing surface registrations');
  const issues = [];
  const rows = [];
  const report = (code, row) => issues.push({ code, source: row.source ?? null, operation: row.mountedOperation ?? row.operation ?? row.parentPath ?? null,
    owner: row.owner ?? row.sourceOwner ?? null, surfaceId: row.surfaceId ?? null, channel: row.channel ?? null,
    variant: row.variant ?? '', action: row.action ?? row.inheritedPolicy?.action ?? null, ...(row.reason ? { reason: row.reason } : {}) });
  const registered = new Map();
  const surfaces = new Map();
  const duplicates = new Set();
  for (const row of registrations) {
    if (registered.has(key(row))) {
      report('duplicate', row);
      duplicates.add(key(row));
    } else {
      registered.set(key(row), row);
      surfaces.set(key(row), row);
    }
  }
  const contracts = new Set();
  for (const row of capture.registrations.contracts ?? []) {
    const identity = key(row);
    if (contracts.has(identity) || registered.has(identity) && !matchesRegisteredDispatch(row, surfaces.get(identity)) && !matchesBrowserRegistration(row, surfaces.get(identity))) {
      report('duplicate', row);
      duplicates.add(identity);
    } else registered.set(identity, row);
    contracts.add(identity);
  }
  const observed = new Map();
  const matched = new Set();
  for (const mount of capture.mounted) {
    const selectors = mount.variants ?? [mount.variant ?? ''];
    const hasParent = mount.variants && (registered.has(key({ ...mount, operation: mount.mountedOperation ?? mount.operation, variant: '' }))
      || registered.has(key({ ...mount, variant: '' })));
    const variants = hasParent ? ['', ...selectors] : selectors;
    if (!selectors.length) report('opaque', mount);
    for (const variant of variants) {
      const row = { ...mount, variant };
      const identity = key({ ...row, operation: row.mountedOperation ?? row.operation });
      if (observed.has(identity)) {
        observed.get(identity).ambiguous = true;
        report('duplicate', row);
        continue;
      }
      const entry = registered.get(identity);
      if (entry) matched.add(identity);
      else report('unmapped', row);
      // Capture explicitly records an old relative registration alongside a
      // concrete mount. Keep that registration available to existing adapters.
      const alias = row.mountedOperation && registered.get(key(row));
      const owner = entry?.owner ?? row.owner ?? row.sourceOwner ?? null;
      if (!owner) report('missing-owner', row);
      const registeredBinding = surfaces.get(identity);
      const observation = { owner, surfaceId: row.surfaceId, channel: row.channel, operation: row.mountedOperation ?? row.operation,
        variant, action: entry?.action ?? null, ...(row.status ? { status: row.status } : {}), ...(alias ? { legacyOperation: alias.operation, legacyAction: alias.action ?? null } : {}), source: row.source ?? entry?.source ?? null, observed: true, ...(row.channel === 'spa' ? { browserRender: row.browserRender, developmentOnly: row.developmentOnly, browserParent: row.browserParent } : {}), ...(row.sourceOwner ? { sourceOwner: row.sourceOwner } : {}), ...(row.stationIngress === true ? { stationIngress: true } : {}), ...(row.workloadAuthority ? { workloadAuthority: row.workloadAuthority, workloadOwner: row.workloadOwner, workloadAction: row.workloadAction, workloadKind: row.workloadKind, ...(row.channel === 'cli' ? { workloadListenerConfigured: row.workloadListenerConfigured, workloadListenerListening: row.workloadListenerListening } : {}), ...(Object.hasOwn(row, 'workloadExecutor') ? { workloadExecutor: row.workloadExecutor } : {}) } : {}), ...(row.channel === 'ws' ? { socketPolicy: row.socketPolicy, socketResourceType: row.socketResourceType } : {}), ...(registeredBinding ? { registeredBinding } : {}), ...(row.mountedBinding ? { mountedBinding: row.mountedBinding } : {}), ...(duplicates.has(identity) ? { ambiguous: true } : {}), ...(row.unboundTerminal ? { unboundTerminal: true } : {}), ...(row.unavailable === true ? { unavailable: true } : {}) };
      rows.push(observation);
      observed.set(identity, observation);
    }
  }
  for (const [identity, entry] of registered) {
    if (matched.has(identity)) continue;
    report('unmounted', entry);
    if (!entry.owner) report('missing-owner', entry);
    rows.push({ owner: entry.owner ?? null, surfaceId: entry.surfaceId, channel: entry.channel, operation: entry.operation,
      variant: entry.variant ?? '', action: entry.action ?? null, source: entry.source ?? null, observed: false });
  }
  for (const row of capture.opaque ?? []) report('opaque', row);
  // The static audit publishes deltas for literal call sites, while mounted
  // observations can contain several aliases of a single call site. Without
  // source locations for each delta there is no sound count-level join.
  for (const { route, count } of capture.sourceAudit?.added ?? []) {
    const [method, path] = route.split(' ');
    const hasMount = capture.mounted.some(row => {
      const operation = row.mountedOperation ?? row.operation;
      return row.channel === 'http' && operation.startsWith(method + ' ') && operation.endsWith(path);
    });
    issues.push({ code: method === 'USE' || hasMount ? 'source-unverified' : 'source-unmounted',
      source: 'tools/scripts/audit-api-route-surface.mjs', operation: route, count });
  }
  for (const { route, count } of capture.sourceAudit?.removed ?? []) {
    issues.push({ code: 'source-removed', source: 'tools/scripts/audit-api-route-surface.mjs', operation: route, count });
  }
  rows.sort((a, b) => compare([a.channel, a.operation, a.variant, a.surfaceId, a.owner, a.source], [b.channel, b.operation, b.variant, b.surfaceId, b.owner, b.source]));
  issues.sort(compare);
  return { rows, issues };
}
