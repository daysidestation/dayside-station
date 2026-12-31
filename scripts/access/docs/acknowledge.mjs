import { createHash } from 'node:crypto';

// Snapshots are JSON. Sort object keys recursively, preserving array order.
export function canonical(value) {
  return JSON.stringify(value, (_, node) => {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return node;
    return Object.fromEntries(Object.keys(node).sort().map(key => [key, node[key]]));
  });
}

export function reviewDigest(change) {
  return createHash('sha256').update(canonical(change)).digest('hex');
}

function utc(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)) return NaN;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value.replace(/(\d\d:\d\d:\d\d)Z$/, '$1.000Z')
    ? time : NaN;
}

const text = value => typeof value === 'string' && value.trim().length > 0;

// Identity, immutability, release policy and eligible guide IDs must come
// from trusted review/release inputs outside the candidate declarations.
export function matchingApproval(change, approvals, { policy, migrationIds = [] }) {
  const stable = change.phase === 'stable';
  if (stable && change.breaking) {
    if (policy?.allowBreaking !== true || !Number.isSafeInteger(policy.windowDays) || policy.windowDays <= 0) return false;
    const elapsed = utc(policy.releaseAt) - utc(policy.deprecatedSince?.[change.id]);
    if (!(elapsed >= policy.windowDays * 86_400_000)) return false;
    if (change.before.stability !== 'deprecated' && change.before.http?.deprecated !== true) return false;
  }
  return approvals.find(record => {
    if (record?.digest !== change.digest || !text(record.reviewer) || !Number.isFinite(utc(record.acknowledgedAt))) return false;
    if (stable && !text(record.explanation)) return false;
    if (record.migration == null) return !(stable && change.breaking);
    return text(record.migration) && Array.isArray(migrationIds) && migrationIds.includes(record.migration);
  });
}
