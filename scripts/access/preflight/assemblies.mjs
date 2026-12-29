/**
 * The installed capture is a union: a configured two-household server plus the
 * few routers that only a one-household server mounts. A row in it does not say
 * which server has it, so the capture keeps that beside the rows.
 */
import { isDeepStrictEqual } from 'node:util';

export const operationKey = row => JSON.stringify([row.channel, row.operation, row.variant ?? '']);
const keysOf = report => [...new Set(report.mounted.map(operationKey))].sort();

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
  return rows.map(row => ({ ...row, assemblies: sets.filter(([, keys]) => keys.has(operationKey(row))).map(([name]) => name) }));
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
