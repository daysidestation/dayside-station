import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { expandContractManifest } from './contractManifest.mjs';
import { installedContracts } from './foundation.mjs';

/**
 * The operation id of a route, as the access model names it: the contract's
 * `operationId`, with the variant after a tilde. A warning carries it so that it
 * joins to the operation's page. Read once, on first use. An owner whose
 * contract cannot be read names none of its routes and hides no other owner's.
 */
export function routeOperationIds({ owners = () => [...new Set(installedContracts.owners)], load = loadContractManifests,
  expand = expandContractManifest } = {}) {
  let ids = null;
  function read() {
    const found = new Map();
    for (const owner of owners()) {
      try {
        const [manifest] = load([owner]);
        const rows = expand(manifest).declaration?.operations ?? manifest?.operations ?? [];
        for (const row of Array.isArray(rows) ? rows : []) {
          if (typeof row?.operation !== 'string' || typeof row.operationId !== 'string' || found.has(row.operation)) continue;
          found.set(row.operation, row.operationId + (row.variant ? '~' + row.variant : ''));
        }
      } catch { /* The model marks this owner invalid. Its routes have no id here. */ }
    }
    return found;
  }
  return route => {
    if (typeof route !== 'string') return null;
    try { ids ??= read(); } catch { return null; }
    return ids.get(route) ?? null;
  };
}
