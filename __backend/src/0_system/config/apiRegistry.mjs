export const registryPath = '__contracts/api.manifest.yml';

export function isContractOwnerPath(owner) {
  return typeof owner === 'string' && /^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_.-]+)*$/.test(owner)
    && !owner.split('/').some(segment => ['.', '..'].includes(segment));
}

export function registryEntries(document) {
  if (document?.version !== 1 || !Array.isArray(document.contracts) || !document.contracts.length) {
    throw new Error('Expected version 1 and contracts in ' + registryPath);
  }
  for (const entry of document.contracts) {
    const owner = entry?.owner;
    if (!isContractOwnerPath(owner) ||
        !/^(?:__backend|frontend|tools|__capabilities\/[^/]+|__app_modules\/[^/]+\/[^/]+)$/.test(owner)) {
      throw new Error('Invalid contract owner root in ' + registryPath);
    }
  }
  return document.contracts;
}

/** Pass Station manifests through registryEntries first to check version and owner roots.
 * An installed subset can validate the index without discovering files.
 * Git callers provide the complete independent listing for reconciliation.
 */
export function registeredSources(entries, tracked) {
  const sources = new Map();
  for (const entry of entries) {
    if (!isContractOwnerPath(entry?.owner)) throw new Error('Invalid contract owner path');
    const { owner, source } = entry;
    if (Object.keys(entry).length !== 2 || source !== owner + '/api.contract.yml') {
      throw new Error('Invalid contract registration for ' + owner);
    }
    if (sources.has(owner)) throw new Error('Duplicate contract registration for ' + owner);
    sources.set(owner, source);
  }
  if (tracked !== undefined) {
    const remaining = new Set(sources.values());
    const seen = new Set();
    for (const path of tracked) {
      if (path !== 'api.contract.yml' && !path.endsWith('/api.contract.yml')) continue;
      if (seen.has(path)) throw new Error('Duplicate tracked contract ' + path);
      if (!remaining.delete(path)) throw new Error('Unregistered contract ' + path);
      seen.add(path);
    }
    if (remaining.size) throw new Error('Missing tracked contract ' + [...remaining].join(', '));
  }
  return sources;
}
