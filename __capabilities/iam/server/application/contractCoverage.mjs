const dimensions = ['registration', 'implementation', 'identity', 'IAM', 'documentation', 'publication',
  'validation', 'sandbox', 'discoverability', 'compatibility', 'editorial'];
const states = new Set(['confirmed', 'missing', 'failing', 'exempt', 'expired', 'inapplicable']);

// A single authorized detail response never includes evidence, links,
// approvers, other IDs or arbitrary strings from the private audit.
export function contractCoverageFor(report, id, owner) {
  const entry = report?.byId?.[id];
  if (!owner || entry?.owner !== owner) return null;
  const result = {};
  for (const dimension of dimensions) {
    const status = entry.dimensions?.[dimension];
    result[dimension] = states.has(status) ? status : 'missing';
  }
  return { byId: { [id]: { owner, dimensions: result } } };
}
