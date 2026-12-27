const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'TRACE', 'CONNECT'];

// The unabridged operation is the accessible name, search term and source of the
// address. Only a path at the default base gets a shorter visible label.
export function httpRequest(row) {
  const parts = row?.channel === 'http' && /^([A-Z][A-Z0-9-]*)\s+(\/.*)$/.exec(row.operation);
  if (!parts) return null;
  const [, method, address] = parts;
  return { method, path: address.replace(/^\/api\/v1(?=\/|$)/, '') || '/', address };
}

const priority = method => {
  const weight = METHODS.indexOf(method);
  return weight < 0 ? METHODS.length : weight;
};

/** Group the exact address within one service. Each operation keeps its id and permission. */
export function endpoints(items, rowOf = item => item) {
  const ordered = [];
  const addresses = new Map();
  for (const item of items) {
    const row = rowOf(item);
    const request = httpRequest(row);
    if (!request) { ordered.push([item]); continue; }
    const key = JSON.stringify([row.area ?? row.serviceId, request.address]);
    if (!addresses.has(key)) {
      const group = [];
      addresses.set(key, group);
      ordered.push(group);
    }
    addresses.get(key).push(item);
  }
  for (const group of ordered) {
    if (group.length < 2) continue;
    group.sort((a, b) => {
      const left = rowOf(a), right = rowOf(b);
      const first = httpRequest(left).method, second = httpRequest(right).method;
      return priority(first) - priority(second) || first.localeCompare(second) || left.id.localeCompare(right.id);
    });
  }
  return ordered;
}
