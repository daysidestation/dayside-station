import { selectOperation } from './request.mjs';

const methods = ['get', 'head', 'post', 'put', 'patch', 'delete', 'options'];
const statusMounts = new Map([
  ['/healthz', 'platform.health.root'],
  ['/api/v1/health/live', 'platform.health.live'],
]);

// The filtered OpenAPI document determines discoverability. Unsupported
// transports stay visible as documentation without a send handle.
export function operationsOf(document) {
  const rows = [];
  const byId = new Map();
  for (const [path, item] of Object.entries(document?.paths ?? {})) {
    for (const [method, entry] of Object.entries(item ?? {})) {
      const extension = entry?.['x-dayside-iam'];
      if (typeof entry?.operationId !== 'string' || !entry.operationId || !extension?.variants) continue;
      const wildcard = method === 'x-dayside-any-method' && statusMounts.get(path) === entry.operationId;
      if (!wildcard && !methods.includes(method)) continue;
      for (const [variant, metadata] of Object.entries(extension.variants)) {
        if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) continue;
        if (wildcard && (variant || metadata.access !== 'public' || metadata.action !== null || extension.registeredOperationId)) continue;
        const id = entry.operationId + (variant ? '~' + variant : '');
        const key = JSON.stringify([path, method, variant]);
        let operation;
        let documentationOnly = false;
        try {
          operation = selectOperation(document, path, method, variant);
        } catch {
          documentationOnly = true;
          operation = { ...entry, path, method: wildcard ? '*' : method.toUpperCase(), variant };
        }
        const row = { id, key, operation, metadata, documentationOnly };
        rows.push(row);
        byId.set(id, byId.has(id) ? null : row);
      }
    }
  }
  // A whole ID may itself contain a tilde. Never guess where to split it.
  return { rows: rows.filter(row => byId.get(row.id) === row), byId };
}

/** The signed-in catalog is the only source of destinations. */
export function explorerDestination(row, match) {
  if (row.channel !== 'http' || !match || row.invalid || !['protected', 'public'].includes(row.access)
      || match.metadata.access !== row.access || row.id !== match.id
      || row.variant !== match.operation.variant || match.operation['x-dayside-iam']?.registeredOperationId
      || (!row.variant && (row.selector || match.metadata.selector))
      || row.id !== match.operation.operationId + (row.variant ? '~' + row.variant : '')
      || (row.access === 'protected' ? !row.action : row.action !== null)) return null;
  if (row.variant && (!row.selector || ['name', 'in', 'value'].some(key =>
    row.selector[key] !== match.metadata.selector?.[key]) || row.selector.value !== row.variant)) return null;
  const [method, address] = row.operation.split(' ');
  const path = address?.replace(/\{\/[:*]([A-Za-z_]\w*)\}$/, '/{$1}')
    .replace(/\/\*([A-Za-z_]\w*)$/, '/{$1}').replace(/\/\{\*([A-Za-z_]\w*)\}$/, '/{$1}')
    .replace(/:([A-Za-z_]\w*)/g, '{$1}');
  if (method !== match.operation.method || path !== match.operation.path || match.metadata.action !== row.action) return null;
  return `/admin/developer/api-explorer?operation=${encodeURIComponent(match.id)}`;
}
