/**
 * The installed capture is a union: a configured two-household server plus the
 * few routers that only a one-household server mounts. A row in it does not say
 * which server has it, so the capture keeps that beside the rows.
 */
import { isDeepStrictEqual } from 'node:util';

import { inventory, operationKey as mountKey } from '#composition/access/operationInventory.mjs';

export const operationKey = row => JSON.stringify([row.channel, row.operation, row.variant ?? '']);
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

const keysOf = report => report.mounted.length
  ? assemblyInventory(report).rows.filter(row => row.observed).map(mountKey).sort() : [];

// The native routes are mounted in all three boots. A receipt changes which
// contracts are registered for them. Compare before the union loses selectors.
export function checkDeviceReview({ disabled, starter, reviewed }, manifest) {
  const owner = '__capabilities/device-dispatch';
  if (manifest?.owner !== owner || manifest.invalid) throw new Error('Invalid device contract');
  const declared = manifest.operations.filter(row => row.channel === 'http');
  const zoom = declared.filter(row => row.operation.endsWith('/meetings/zoom'));
  if (!zoom.length || zoom.length === declared.length) throw new Error('Incomplete device contract');
  const operations = new Set(declared.map(row => row.operation));
  const mountKey = ({ surfaceId, operation, variant }) => JSON.stringify([surfaceId, operation, variant ?? '']);
  const expectedMounts = declared.map(mountKey).sort();
  const binding = row => [mountKey(row), row.owner, row.channel, row.operationId, row.access, row.action, row.selector ?? null];
  const byKey = ([a], [b]) => a.localeCompare(b, 'en');
  function check(name, capture, expected) {
    const mounts = capture.mounted.flatMap(row => {
      const operation = row.mountedOperation ?? row.operation;
      if (row.channel !== 'http') return [];
      if (!operations.has(operation) && row.sourceOwner !== owner && row.owner !== owner) return [];
      return (row.variants ?? [row.variant]).map(variant => mountKey({ ...row, operation, variant }));
    });
    if (!isDeepStrictEqual(mounts.sort(), expectedMounts)) throw new Error(name + ' device contract mounts differ');
    const registered = (capture.registrations.contracts ?? [])
      .filter(row => row.owner === owner || operations.has(row.operation));
    const bindings = expected.map(row => binding({ ...row, owner })).sort(byKey);
    if (!isDeepStrictEqual(registered.map(binding).sort(byKey), bindings)) {
      throw new Error(name + ' device contract registrations differ');
    }
    return registered.length;
  }
  return { disabled: check('disabled', disabled, []), starter: check('starter', starter, zoom),
    reviewed: check('reviewed', reviewed, declared) };
}

/**
 * Joins the one-household routers to the configured capture and records what each server mounted.
 * @param {{ disabled: object, starter: object, reviewed: object, configured: object, single: object }} captures
 */
export function joinAssemblies({ disabled, starter, reviewed, configured, single }) {
  const kept = new Set(keysOf(configured));
  const lost = keysOf(reviewed).filter(row => !kept.has(row));
  if (lost.length) throw new Error('Setting features up removed operations: ' + lost.slice(0, 5).join(', '));
  const actions = [...configured.registrations.actions];
  for (const action of single.registrations.actions) {
    const existing = actions.find(row => row.id === action.id);
    if (!existing) actions.push(action);
    else if (!isDeepStrictEqual(existing, action)) throw new Error('Conflicting access action ' + action.id);
  }
  const both = field => [...(configured.registrations[field] ?? []), ...(single.registrations[field] ?? [])];
  return {
    ...configured,
    captures: { disabled, starter, reviewed, configured, single },
    mounted: [...configured.mounted, ...single.mounted],
    opaque: [...configured.opaque, ...single.opaque],
    registrations: { ...configured.registrations, actions, surfaces: both('surfaces'), contracts: both('contracts') },
    assemblies: Object.fromEntries(Object.entries({ disabled, starter, reviewed, configured, single })
      .map(([name, report]) => [name, keysOf(report)])),
  };
}

/** The rows with the servers that mounted each, or the rows unchanged for a capture that did not record them. */
export function withAssemblies(rows, assemblies) {
  if (!assemblies) return rows;
  const sets = Object.entries(assemblies).map(([name, keys]) => [name, new Set(keys)]);
  return rows.map(row => ({ ...row, assemblies: sets.filter(([, keys]) => keys.has(mountKey(row))).map(([name]) => name) }));
}

/** Distinct totals. Each counts something else, so none of them can stand in for another. */
export function distinctCounts(rows) {
  const distinct = of => new Set(rows.map(of).filter(value => value != null)).size;
  return {
    operations: distinct(row => JSON.stringify([row.channel, row.operation])),
    variants: distinct(operationKey),
    owners: distinct(row => row.owner),
    mounts: distinct(row => JSON.stringify([row.channel, row.operation, row.variant ?? '', row.surfaceId, row.source])),
    onlySingleHousehold: distinct(row => row.assemblies?.length === 1 && row.assemblies[0] === 'single' ? operationKey(row) : null),
  };
}
